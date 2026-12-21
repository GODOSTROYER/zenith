#!/usr/bin/env bash
# Backup / restore drill for the encrypted platform-database backup job (deploy/backup). See
# docs/hosted/BACKUP-RESTORE.md, "Restore drill".
#
#   scripts/ops/backup-restore-drill.sh
#
# What it proves, end to end, against real PostgreSQL in Docker:
#   1. builds deploy/backup (the image the compose service and the k8s CronJob run);
#   2. starts a source database, applies the REAL platform migrations (scripts/platform/migrate.ts) and seeds a
#      canary table;
#   3. generates an age keypair; the job gets only the public recipient;
#   4. refuses to run without a recipient; runs `once` twice and `loop` once (health check included);
#   5. asserts the output is ciphertext: age header, no PGDMP magic, no table names, no canary value; sha256 sidecar
#      and manifest agree;
#   6. retention: fabricated 30-day-old backups are pruned, the keep-min newest are kept;
#   7. restore refuses a damaged file and a wrong identity, restores into a fresh database (timed: the measured
#      database RTO), refuses the now non-empty target without --force and accepts it with --force;
#   8. every restored table equals its source table row for row (count + md5 of the ordered rows).
#
# Needs docker, node/npx (repo dependencies installed) and psql on the host.
# Optional environment:
#   ZENITH_DRILL_PG_IMAGE      PostgreSQL server image (default postgres:17-alpine; must match the image's pg_dump major)
#   ZENITH_DRILL_BASE_IMAGE    --build-arg BASE_IMAGE for deploy/backup (e.g. a registry mirror of the pinned digest)
#   ZENITH_DRILL_BUILD_CA      CA bundle passed as the build_ca BuildKit secret (TLS-intercepting proxies)
#   ZENITH_DRILL_IMAGE         use this already-built backup image instead of building
#   ZENITH_DRILL_KEEP=1        keep containers and the work directory for inspection
# Exit 0 only when every check passed.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
RUN_ID=zdrill-$$-$(date +%s)
PG_IMAGE=${ZENITH_DRILL_PG_IMAGE:-postgres:17-alpine}
IMAGE=${ZENITH_DRILL_IMAGE:-}
WORK=$(mktemp -d "${TMPDIR:-/tmp}/zenith-backup-drill.XXXXXX")
NET=$RUN_ID-net
SRC=$RUN_ID-src
DST=$RUN_ID-dst
PGPW=drill-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
CANARY=canary-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
PASS=0

log() { printf '[drill %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$*"; }
fail() { printf '  FAIL %s\n' "$*" >&2; exit 1; }

cleanup() {
  local rc=$?
  if [[ ${ZENITH_DRILL_KEEP:-0} == 1 ]]; then
    log "kept: containers $SRC $DST, network $NET, work dir $WORK"
  else
    docker rm -f "$SRC" "$DST" "$RUN_ID-loop" >/dev/null 2>&1 || true
    docker network rm "$NET" >/dev/null 2>&1 || true
    # Files written by the container user; remove from a container if the host user cannot.
    rm -rf "$WORK" 2>/dev/null || docker run --rm -v "$WORK:/w" --entrypoint sh "${IMAGE:-$PG_IMAGE}" -c 'rm -rf /w/*' >/dev/null 2>&1 || true
    rm -rf "$WORK" 2>/dev/null || true
  fi
  ((rc == 0)) && log "DRILL PASSED ($PASS checks)" || log "DRILL FAILED (exit $rc)"
}
trap cleanup EXIT

for tool in docker npx psql; do command -v "$tool" >/dev/null || fail "$tool is required"; done

# ---------------------------------------------------------------------------------------------------- 1. image
if [[ -z $IMAGE ]]; then
  IMAGE=zenith-backup:$RUN_ID
  log "building deploy/backup as $IMAGE"
  build=(docker buildx build --load -t "$IMAGE")
  [[ -n ${ZENITH_DRILL_BASE_IMAGE:-} ]] && build+=(--build-arg "BASE_IMAGE=$ZENITH_DRILL_BASE_IMAGE")
  if [[ -n ${ZENITH_DRILL_BUILD_CA:-} ]]; then
    build+=(--network host --secret "id=build_ca,src=$ZENITH_DRILL_BUILD_CA")
    for v in HTTPS_PROXY https_proxy HTTP_PROXY http_proxy; do [[ -n ${!v:-} ]] && build+=(--build-arg "$v"); done
  fi
  "${build[@]}" "$ROOT/deploy/backup" >"$WORK/build.log" 2>&1 || { tail -20 "$WORK/build.log"; fail "image build"; }
  CLEAN_IMAGE=1
fi
ok "backup image $IMAGE ($(docker run --rm --entrypoint pg_dump "$IMAGE" --version), $(docker run --rm --entrypoint age "$IMAGE" --version))"

# ---------------------------------------------------------------------------------------------------- 2. databases
docker network create "$NET" >/dev/null
start_pg() {
  docker run -d --name "$1" --network "$NET" -e POSTGRES_USER=zenith -e POSTGRES_PASSWORD="$PGPW" -e POSTGRES_DB="$2" \
    -p 127.0.0.1::5432 "$PG_IMAGE" >/dev/null
}
start_pg "$SRC" zenith
start_pg "$DST" zenith_restored
wait_pg() {
  local i
  for i in $(seq 1 60); do
    docker exec "$1" pg_isready -U zenith -d "$2" -h 127.0.0.1 >/dev/null 2>&1 && return 0
    sleep 1
  done
  fail "postgres $1 did not become ready"
}
wait_pg "$SRC" zenith
wait_pg "$DST" zenith_restored
SRC_PORT=$(docker port "$SRC" 5432/tcp | head -n1 | sed 's/.*://')
DST_PORT=$(docker port "$DST" 5432/tcp | head -n1 | sed 's/.*://')
SRC_HOST_URL="postgres://zenith:$PGPW@127.0.0.1:$SRC_PORT/zenith"
DST_HOST_URL="postgres://zenith:$PGPW@127.0.0.1:$DST_PORT/zenith_restored"
ok "source and target PostgreSQL ($(docker exec "$SRC" postgres --version))"

log "applying the real platform migrations to the source"
(cd "$ROOT" && npx tsx scripts/platform/migrate.ts --url "$SRC_HOST_URL") >"$WORK/migrate.log" 2>&1 || { tail -20 "$WORK/migrate.log"; fail "platform migrations"; }
psql -X -q -v ON_ERROR_STOP=1 "$SRC_HOST_URL" <<SQL
create table public.drill_canary(id bigint primary key, secret text not null, payload jsonb not null, at timestamptz not null default now());
insert into public.drill_canary(id, secret, payload)
  select g, '$CANARY', jsonb_build_object('n', g, 'text', repeat('x', g % 50)) from generate_series(1, 5000) g;
SQL
read -r MIGRATIONS MAXV < <(psql -X -At -F ' ' "$SRC_HOST_URL" -c "select count(*), max(version) from platform.schema_migrations")
SRC_TABLES=$(psql -X -At "$SRC_HOST_URL" -c "select count(*) from information_schema.tables where table_schema in ('platform','agent','public','hosted') and table_type='BASE TABLE'")
ok "source migrated: $MIGRATIONS migrations (max version $MAXV), $SRC_TABLES tables, 5000 canary rows"

# ---------------------------------------------------------------------------------------------------- 3. keys
mkdir -p "$WORK/keys" "$WORK/backups"
# The job containers run as the invoking user so the host can inspect what they write (the image default is 10001).
AS_ME=(--user "$(id -u):$(id -g)")
docker run --rm --entrypoint age-keygen "$IMAGE" >"$WORK/keys/identity.txt" 2>/dev/null
chmod 0600 "$WORK/keys/identity.txt"
RECIPIENT=$(docker run --rm -i --entrypoint age-keygen "$IMAGE" -y <"$WORK/keys/identity.txt")
docker run --rm --entrypoint age-keygen "$IMAGE" >"$WORK/keys/wrong.txt" 2>/dev/null
chmod 0600 "$WORK/keys/wrong.txt"
[[ $RECIPIENT == age1* ]] || fail "age-keygen"
ok "age keypair generated; the job sees only the recipient ${RECIPIENT:0:12}..."

SRC_URL="postgres://zenith:$PGPW@$SRC:5432/zenith"
DST_URL="postgres://zenith:$PGPW@$DST:5432/zenith_restored"
job() { docker run --rm "${AS_ME[@]}" --network "$NET" -v "$WORK/backups:/backups" "$@"; }

# ---------------------------------------------------------------------------------------------------- 4. backup runs
set +e
out=$(job -e ZENITH_PLATFORM_DB_URL="$SRC_URL" "$IMAGE" once 2>&1); rc=$?
set -e
((rc == 2)) && grep -q "Refusing to write an unencrypted backup" <<<"$out" || fail "a run without a recipient must refuse (rc=$rc)"
[[ -z $(ls -A "$WORK/backups") ]] || fail "the refused run wrote something"
grep -q "$PGPW" <<<"$out" && fail "the password appeared in output"
ok "refuses without a recipient (exit 2), writes nothing"

T0=$(date +%s.%N)
job -e ZENITH_PLATFORM_DB_URL="$SRC_URL" -e ZENITH_BACKUP_AGE_RECIPIENTS="$RECIPIENT" "$IMAGE" once >"$WORK/run1.log" 2>&1 || { cat "$WORK/run1.log"; fail "backup run 1"; }
T1=$(date +%s.%N)
BACKUP_SECONDS=$(awk -v a="$T0" -v b="$T1" 'BEGIN{printf "%.2f", b-a}')
grep -q "$PGPW" "$WORK/run1.log" && fail "the password appeared in the job log"
sleep 1
# SUPABASE_DB_URL is the fallback when ZENITH_PLATFORM_DB_URL is unset (the application's precedence).
job -e SUPABASE_DB_URL="$SRC_URL" -e ZENITH_BACKUP_AGE_RECIPIENTS="$RECIPIENT" "$IMAGE" once >"$WORK/run2.log" 2>&1 || { cat "$WORK/run2.log"; fail "backup run 2 (SUPABASE_DB_URL)"; }
mapfile -t DUMPS < <(cd "$WORK/backups" && ls -1 zenith-platform-*.dump.age | sort -r)
((${#DUMPS[@]} == 2)) || fail "expected 2 backups, found ${#DUMPS[@]}"
ok "two backups written (${BACKUP_SECONDS} s wall clock for run 1, container start included); SUPABASE_DB_URL fallback works"
sed 's/^/    | /' "$WORK/run1.log"

log "loop mode (the compose service's default CMD)"
docker run -d "${AS_ME[@]}" --name "$RUN_ID-loop" --network "$NET" -v "$WORK/backups:/backups" -e ZENITH_PLATFORM_DB_URL="$SRC_URL" \
  -e ZENITH_BACKUP_AGE_RECIPIENTS="$RECIPIENT" -e ZENITH_BACKUP_INTERVAL_SECONDS=60 "$IMAGE" >/dev/null
for _ in $(seq 1 30); do
  [[ $(cd "$WORK/backups" && ls -1 zenith-platform-*.dump.age | wc -l) -ge 3 ]] && break
  sleep 1
done
sleep 1
docker exec "$RUN_ID-loop" zenith-backup health >"$WORK/health.log" 2>&1 || { cat "$WORK/health.log"; fail "health after a loop run"; }
docker stop -t 5 "$RUN_ID-loop" >/dev/null
[[ $(docker inspect -f '{{.State.ExitCode}}' "$RUN_ID-loop") == 0 ]] || fail "loop did not stop cleanly on SIGTERM"
docker rm "$RUN_ID-loop" >/dev/null
mapfile -t DUMPS < <(cd "$WORK/backups" && ls -1 zenith-platform-*.dump.age | sort -r)
((${#DUMPS[@]} == 3)) || fail "expected 3 backups after the loop run, found ${#DUMPS[@]}"
ok "loop mode wrote a backup, health passed ($(cat "$WORK/health.log")), SIGTERM exit 0"

# ---------------------------------------------------------------------------------------------------- 5. ciphertext checks
LATEST=$WORK/backups/${DUMPS[0]}
[[ ${DUMPS[0]} =~ ^zenith-platform-[0-9]{8}T[0-9]{6}Z\.dump\.age$ ]] || fail "file name ${DUMPS[0]}"
[[ $(head -c 21 "$LATEST") == "age-encryption.org/v1" ]] || fail "missing age header"
[[ $(head -c 5 "$LATEST") != PGDMP ]] || fail "PGDMP magic at the start"
for needle in PGDMP schema_migrations drill_canary "$CANARY" "$PGPW" operations; do
  if grep -aqF -- "$needle" "$LATEST"; then fail "ciphertext contains '$needle'"; fi
done
if find "$WORK/backups" -name '*.partial' | grep -q .; then fail "a .partial file was left behind"; fi
for f in "${DUMPS[@]}"; do
  (cd "$WORK/backups" && sha256sum -c "$f.sha256" >/dev/null) || fail "sha256 sidecar of $f"
  m=$WORK/backups/${f%.dump.age}.manifest.json
  node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const [f,h]=process.argv.slice(2); if(m.file!==f||m.sha256!==h||m.encryption.tool!=="age"||m.format!=="zenith-backup/v1") process.exit(1); if(JSON.stringify(m).includes(process.argv[4])) process.exit(2)' \
    "$m" "$f" "$(cut -d' ' -f1 <"$WORK/backups/$f.sha256")" "$PGPW" || fail "manifest of $f"
done
grep -rqF -- "$PGPW" "$WORK/backups" && fail "the password is in the backup directory"
ok "ciphertext only: age header, no PGDMP magic, no table names, no canary, no password; sidecars and manifests agree"
sed 's/^/    | /' "${LATEST%.dump.age}.manifest.json"

# ---------------------------------------------------------------------------------------------------- 6. retention
for d in 01 02 03 04 05; do
  b=zenith-platform-202601${d}T000000Z
  head -c 64 /dev/urandom >"$WORK/backups/$b.dump.age"
  echo "x  $b.dump.age" >"$WORK/backups/$b.dump.age.sha256"
  echo '{}' >"$WORK/backups/$b.manifest.json"
  touch -d '30 days ago' "$WORK/backups/$b.dump.age" "$WORK/backups/$b.dump.age.sha256" "$WORK/backups/$b.manifest.json"
done
touch -d '3 days ago' "$WORK/backups/zenith-platform-20260101T000000Z.dump.age" # inside retention, but not among the newest
head -c 10 /dev/urandom >"$WORK/backups/zenith-platform-20251231T000000Z.dump.age.partial"
touch -d '2 days ago' "$WORK/backups/zenith-platform-20251231T000000Z.dump.age.partial"
sleep 1
job -e ZENITH_PLATFORM_DB_URL="$SRC_URL" -e ZENITH_BACKUP_AGE_RECIPIENTS="$RECIPIENT" -e ZENITH_BACKUP_KEEP_MIN=3 -e ZENITH_BACKUP_RETENTION_DAYS=14 \
  "$IMAGE" once >"$WORK/run4.log" 2>&1 || { cat "$WORK/run4.log"; fail "backup run 4"; }
mapfile -t AFTER < <(cd "$WORK/backups" && ls -1 zenith-platform-*.dump.age | sort -r)
((${#AFTER[@]} == 5)) || fail "retention: expected 4 real + 1 in-window fake, found: ${AFTER[*]}"
[[ -e $WORK/backups/zenith-platform-20260101T000000Z.dump.age ]] || fail "retention removed a backup inside the window"
for d in 02 03 04 05; do [[ ! -e $WORK/backups/zenith-platform-202601${d}T000000Z.dump.age ]] || fail "retention kept an expired backup"; done
[[ ! -e $WORK/backups/zenith-platform-20260102T000000Z.manifest.json ]] || fail "retention left a sidecar"
[[ ! -e $WORK/backups/zenith-platform-20251231T000000Z.dump.age.partial ]] || fail "a stale .partial was not removed"
ok "retention: 4 expired fakes and their sidecars pruned, in-window and newest kept, stale .partial removed ($(grep retention "$WORK/run4.log" | sed 's/.*retention: //'))"

# keep-min protects old backups when nothing newer exists: only old files + a keep-min of 3 deletes nothing among the 3 newest.
mkdir -p "$WORK/keepmin"
for d in 01 02 03 04; do b=zenith-platform-202602${d}T000000Z; head -c 64 /dev/urandom >"$WORK/keepmin/$b.dump.age"; touch -d '90 days ago' "$WORK/keepmin/$b.dump.age"; done
docker run --rm "${AS_ME[@]}" -v "$WORK/keepmin:/backups" --entrypoint bash "$IMAGE" -c 'set -e; source /opt/zenith-backup/lib.sh; eval "$(sed -n "/^prune()/,/^}/p" /opt/zenith-backup/backup.sh)"; BACKUP_DIR=/backups PREFIX=zenith-platform- NAME_RE="^zenith-platform-[0-9]{8}T[0-9]{6}Z\\.dump\\.age\$" RETENTION_DAYS=14 KEEP_MIN=3; prune' >/dev/null 2>&1 || fail "keep-min prune"
[[ $(ls -1 "$WORK/keepmin" | tr '\n' ' ') == "zenith-platform-20260202T000000Z.dump.age zenith-platform-20260203T000000Z.dump.age zenith-platform-20260204T000000Z.dump.age " ]] || fail "keep-min: $(ls "$WORK/keepmin")"
ok "keep-min: with only 90-day-old backups, the 3 newest survive"

# ---------------------------------------------------------------------------------------------------- 7. restore
restore() { docker run --rm "${AS_ME[@]}" --network "$NET" -v "$WORK/backups:/backups:ro" -v "$WORK/keys:/keys:ro" -e ZENITH_RESTORE_DB_URL="$DST_URL" "$@"; }
LATEST_NAME=${AFTER[0]} # the newest real backup (the fabricated ones are dated January)

# a damaged copy is refused before anything is decrypted
mkdir -p "$WORK/damaged" && cp "$WORK/backups/$LATEST_NAME" "$WORK/backups/$LATEST_NAME.sha256" "$WORK/damaged/"
printf 'X' | dd of="$WORK/damaged/$LATEST_NAME" bs=1 seek=200 conv=notrunc status=none
set +e
out=$(docker run --rm "${AS_ME[@]}" --network "$NET" -v "$WORK/damaged:/backups:ro" -v "$WORK/keys:/keys:ro" -e ZENITH_RESTORE_DB_URL="$DST_URL" \
  -e ZENITH_BACKUP_AGE_IDENTITY_FILE=/keys/identity.txt "$IMAGE" restore "/backups/$LATEST_NAME" 2>&1); rc=$?
set -e
((rc == 2)) && grep -q "sha256 mismatch" <<<"$out" || fail "a damaged backup must be refused (rc=$rc): $out"
ok "damaged backup refused by its sha256 (exit 2)"

set +e
out=$(restore -e ZENITH_BACKUP_AGE_IDENTITY_FILE=/keys/wrong.txt "$IMAGE" restore "/backups/$LATEST_NAME" 2>&1); rc=$?
set -e
((rc == 2)) && grep -q "Could not decrypt" <<<"$out" || fail "a wrong identity must be refused (rc=$rc): $out"
ok "wrong identity refused before the target is touched (exit 2)"

log "restoring $LATEST_NAME into a fresh database"
R0=$(date +%s.%N)
restore -e ZENITH_BACKUP_AGE_IDENTITY_FILE=/keys/identity.txt "$IMAGE" restore "/backups/$LATEST_NAME" >"$WORK/restore.log" 2>&1 || { cat "$WORK/restore.log"; fail "restore"; }
R1=$(date +%s.%N)
RESTORE_SECONDS=$(awk -v a="$R0" -v b="$R1" 'BEGIN{printf "%.2f", b-a}')
grep -q "$PGPW" "$WORK/restore.log" && fail "the password appeared in the restore log"
grep -q "platform.schema_migrations rows=$MIGRATIONS max_version=$MAXV" "$WORK/restore.log" || { cat "$WORK/restore.log"; fail "verification query"; }
ok "restored into a fresh database in ${RESTORE_SECONDS} s wall clock (container start, sha256, decrypt, pg_restore, verification)"
sed 's/^/    | /' "$WORK/restore.log" | grep -v $'\t0$' | head -40

set +e
out=$(restore -e ZENITH_BACKUP_AGE_IDENTITY_FILE=/keys/identity.txt "$IMAGE" restore latest 2>&1); rc=$?
set -e
((rc == 2)) && grep -q "already holds" <<<"$out" || fail "restore into a non-empty target must refuse without --force (rc=$rc)"
ok "non-empty target refused without --force (exit 2)"
psql -X -q "$DST_HOST_URL" -c "delete from public.drill_canary where id <= 10"
restore -e ZENITH_BACKUP_AGE_IDENTITY_FILE=/keys/identity.txt "$IMAGE" restore --force latest >"$WORK/restore-force.log" 2>&1 || { cat "$WORK/restore-force.log"; fail "restore --force"; }
[[ $(psql -X -At "$DST_HOST_URL" -c "select count(*) from public.drill_canary") == 5000 ]] || fail "--force did not replace the drifted table"
ok "--force replaced the existing objects (drifted table back to 5000 rows)"

# ---------------------------------------------------------------------------------------------------- 8. equality
fingerprint() {
  psql -X -At -F ' ' "$1" <<'SQL'
select table_schema || '.' || table_name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) || '':'' || coalesce(md5(string_agg(t::text, ''|'' order by t::text)), ''-'') as c from %I.%I t', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables
 where table_schema in ('platform', 'agent', 'public', 'hosted') and table_type = 'BASE TABLE'
 order by 1;
SQL
}
fingerprint "$SRC_HOST_URL" >"$WORK/src.fp"
fingerprint "$DST_HOST_URL" >"$WORK/dst.fp"
diff -u "$WORK/src.fp" "$WORK/dst.fp" >"$WORK/fp.diff" || { head -40 "$WORK/fp.diff"; fail "restored data differs from the source"; }
NONEMPTY=$(awk '$2 !~ /^0:/' "$WORK/src.fp" | wc -l)
ok "row-for-row equal: $(wc -l <"$WORK/src.fp") tables compared ($NONEMPTY non-empty), count + md5 of ordered rows"

echo
echo "SUMMARY backups=$(cd "$WORK/backups" && ls -1 zenith-platform-*.dump.age | wc -l) backup_seconds=$BACKUP_SECONDS restore_seconds=$RESTORE_SECONDS tables=$(wc -l <"$WORK/src.fp") migrations=$MIGRATIONS max_version=$MAXV"
if [[ ${CLEAN_IMAGE:-0} == 1 && ${ZENITH_DRILL_KEEP:-0} != 1 ]]; then docker rmi "$IMAGE" >/dev/null 2>&1 || true; fi
