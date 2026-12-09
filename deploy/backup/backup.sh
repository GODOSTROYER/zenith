#!/usr/bin/env bash
# Scheduled, encrypted backup of the Zenith platform Postgres database. See docs/hosted/BACKUP-RESTORE.md.
#
#   backup.sh once      take one backup, prune, optionally upload, exit (Kubernetes CronJob)
#   backup.sh loop      take one every ZENITH_BACKUP_INTERVAL_SECONDS, forever (docker compose service; the image CMD)
#   backup.sh health    exit 0 when the last successful backup is recent enough (container HEALTHCHECK)
#   backup.sh restore … run restore.sh with the remaining arguments
#
# pg_dump --format=custom is streamed straight into `age` (public-key encryption): plaintext never touches the disk.
# Each run writes, atomically (.partial then rename):
#   zenith-platform-<UTC>.dump.age            the encrypted dump
#   zenith-platform-<UTC>.dump.age.sha256     sha256sum line for the ciphertext
#   zenith-platform-<UTC>.manifest.json       what, when, how big, which tool versions (no secrets)
#
# Environment (names are the contract with docker-compose.yml and deploy/k8s/zenith-backup-cronjob.yaml):
#   ZENITH_PLATFORM_DB_URL            direct (not transaction-pooled) postgres:// URL; SUPABASE_DB_URL is the fallback,
#                                     the same precedence as the application (platformDbConfigFromEnv)
#   ZENITH_BACKUP_AGE_RECIPIENTS      age public keys (age1…), comma or space separated
#   ZENITH_BACKUP_AGE_RECIPIENTS_FILE file of recipients (age -R format; also accepts ssh-ed25519 / ssh-rsa keys)
#   ZENITH_BACKUP_DIR                 output directory (default /backups)
#   ZENITH_BACKUP_RETENTION_DAYS      delete backups older than this (default 14) …
#   ZENITH_BACKUP_KEEP_MIN            … but always keep this many newest (default 3)
#   ZENITH_BACKUP_INTERVAL_SECONDS    loop mode period (default 600)
#   ZENITH_BACKUP_SCHEMAS             schemas to dump (default "platform agent public hosted"; "all" = whole database)
#   ZENITH_BACKUP_S3_URI              optional s3://bucket/prefix offsite copy (needs the aws CLI in the image)
#   ZENITH_BACKUP_S3_ENDPOINT         optional endpoint URL for S3-compatible storage
#   ZENITH_BACKUP_MAX_AGE_SECONDS     health: max age of the last success (default 2 x interval + 600)
#
# Exit codes: 0 ok, 1 backup failed, 2 configuration refused, 3 local backup ok but offsite upload failed.
set -euo pipefail
umask 077

ZB_NAME=zenith-backup
SELF=$(readlink -f "${BASH_SOURCE[0]}")
HERE=$(dirname "$SELF")
# shellcheck source=deploy/backup/lib.sh
. "${ZENITH_BACKUP_LIB:-$HERE/lib.sh}"

BACKUP_DIR=${ZENITH_BACKUP_DIR:-/backups}
RETENTION_DAYS=${ZENITH_BACKUP_RETENTION_DAYS:-14}
KEEP_MIN=${ZENITH_BACKUP_KEEP_MIN:-3}
INTERVAL=${ZENITH_BACKUP_INTERVAL_SECONDS:-600}
PREFIX=zenith-platform-
NAME_RE='^zenith-platform-[0-9]{8}T[0-9]{6}Z\.dump\.age$'

check_numbers() {
  zb_is_uint "$RETENTION_DAYS" || zb_die "ZENITH_BACKUP_RETENTION_DAYS must be a whole number of days." 2
  zb_is_uint "$KEEP_MIN" && ((KEEP_MIN >= 1)) || zb_die "ZENITH_BACKUP_KEEP_MIN must be a whole number >= 1." 2
  zb_is_uint "$INTERVAL" && ((INTERVAL >= 60)) || zb_die "ZENITH_BACKUP_INTERVAL_SECONDS must be a whole number >= 60." 2
}

# Fills the global AGE_ARGS array, or refuses. Never runs without a recipient: an unencrypted backup is not an option.
AGE_ARGS=()
RECIPIENT_COUNT=0
recipients() {
  local raw=${ZENITH_BACKUP_AGE_RECIPIENTS:-} file=${ZENITH_BACKUP_AGE_RECIPIENTS_FILE:-} r
  raw=${raw//,/ }
  for r in $raw; do
    [[ $r =~ ^age1[0-9a-z]{20,}$ ]] || zb_die "ZENITH_BACKUP_AGE_RECIPIENTS holds a value that is not an age public key (age1...). Put the PUBLIC key here; the private identity stays offline." 2
    AGE_ARGS+=(-r "$r")
    RECIPIENT_COUNT=$((RECIPIENT_COUNT + 1))
  done
  if [[ -n $file ]]; then
    [[ -r $file ]] || zb_die "ZENITH_BACKUP_AGE_RECIPIENTS_FILE is set but the file is not readable." 2
    local n
    n=$(grep -Evc '^[[:space:]]*(#|$)' "$file" || true)
    ((n > 0)) || zb_die "ZENITH_BACKUP_AGE_RECIPIENTS_FILE lists no recipients." 2
    if grep -q 'AGE-SECRET-KEY-' "$file"; then zb_die "ZENITH_BACKUP_AGE_RECIPIENTS_FILE contains a PRIVATE age key. Only public recipients belong next to the database; keep the identity offline." 2; fi
    AGE_ARGS+=(-R "$file")
    RECIPIENT_COUNT=$((RECIPIENT_COUNT + n))
  fi
  ((RECIPIENT_COUNT > 0)) || zb_die "No backup encryption recipient is configured. Set ZENITH_BACKUP_AGE_RECIPIENTS (age1... public key) or ZENITH_BACKUP_AGE_RECIPIENTS_FILE. Refusing to write an unencrypted backup." 2
}

database_url() {
  local url=${ZENITH_PLATFORM_DB_URL:-}
  url=${url#"${url%%[![:space:]]*}"}; url=${url%"${url##*[![:space:]]}"}
  if [[ -z $url ]]; then
    url=${SUPABASE_DB_URL:-}
    url=${url#"${url%%[![:space:]]*}"}; url=${url%"${url##*[![:space:]]}"}
  fi
  [[ -n $url ]] || zb_die "No database to back up: set ZENITH_PLATFORM_DB_URL (or SUPABASE_DB_URL) to a DIRECT postgres:// URL." 2
  printf '%s' "$url"
}

schema_args() {
  local schemas=${ZENITH_BACKUP_SCHEMAS:-platform agent public hosted} s
  SCHEMA_ARGS=()
  [[ $schemas == all ]] && return 0
  for s in ${schemas//,/ }; do
    [[ $s =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || zb_die "ZENITH_BACKUP_SCHEMAS holds an invalid schema name." 2
    SCHEMA_ARGS+=(--schema "$s")
  done
}

# Delete backups older than RETENTION_DAYS, always keeping the KEEP_MIN newest complete backups.
prune() {
  local now f base age i=0 kept=0 removed=0
  now=$(date +%s)
  local -a files=()
  # Names carry a sortable UTC stamp, so newest first is a reverse name sort. (BusyBox find has no -printf.)
  for f in "$BACKUP_DIR/$PREFIX"*.dump.age; do
    f=${f##*/}
    [[ $f =~ $NAME_RE && -f $BACKUP_DIR/$f ]] && files+=("$f")
  done
  ((${#files[@]} == 0)) || mapfile -t files < <(printf '%s\n' "${files[@]}" | sort -r)
  for f in "${files[@]}"; do
    i=$((i + 1))
    if ((i <= KEEP_MIN)); then kept=$((kept + 1)); continue; fi
    age=$((now - $(zb_mtime "$BACKUP_DIR/$f")))
    if ((age > RETENTION_DAYS * 86400)); then
      base=${f%.dump.age}
      rm -f -- "$BACKUP_DIR/$f" "$BACKUP_DIR/$f.sha256" "$BACKUP_DIR/$base.manifest.json"
      removed=$((removed + 1))
    else
      kept=$((kept + 1))
    fi
  done
  # Leftovers of interrupted runs and sidecars whose dump is gone, once they are a day old.
  while IFS= read -r f; do
    f=${f##*/}
    case "$f" in
      *.partial) ;;
      *.dump.age.sha256) [[ -e $BACKUP_DIR/${f%.sha256} ]] && continue ;;
      *.manifest.json) [[ -e $BACKUP_DIR/${f%.manifest.json}.dump.age ]] && continue ;;
      *) continue ;;
    esac
    rm -f -- "${BACKUP_DIR:?}/$f"
  done < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name "${PREFIX}*" -mmin +1440)
  zb_log "retention: kept ${kept}, removed ${removed} (older than ${RETENTION_DAYS} d, keep-min ${KEEP_MIN})"
}

upload() {
  local uri=${ZENITH_BACKUP_S3_URI%/} f
  command -v aws >/dev/null 2>&1 || { zb_log "ERROR: ZENITH_BACKUP_S3_URI is set but this image has no aws CLI (build with --build-arg INSTALL_AWS_CLI=true). The local backup is kept; it is NOT offsite."; return 3; }
  local -a endpoint=()
  [[ -n ${ZENITH_BACKUP_S3_ENDPOINT:-} ]] && endpoint=(--endpoint-url "$ZENITH_BACKUP_S3_ENDPOINT")
  for f in "$@"; do
    # Ciphertext and its sidecars only; the object store never sees plaintext or a key.
    aws "${endpoint[@]}" s3 cp --only-show-errors "$BACKUP_DIR/$f" "$uri/$f" || { zb_log "ERROR: upload of $f failed; the local backup is kept."; return 3; }
  done
  zb_log "uploaded $# object(s) to the offsite bucket"
}

PARTIALS=()
cleanup_partials() { local p; for p in "${PARTIALS[@]}"; do rm -f -- "$p"; done; }

run_once() {
  check_numbers
  recipients
  local url
  url=$(database_url)
  zb_pg_env_from_url "$url"
  unset url ZENITH_PLATFORM_DB_URL SUPABASE_DB_URL
  schema_args
  command -v pg_dump >/dev/null || zb_die "pg_dump is not installed." 2
  command -v age >/dev/null || zb_die "age is not installed." 2
  mkdir -p "$BACKUP_DIR"
  [[ -w $BACKUP_DIR ]] || zb_die "ZENITH_BACKUP_DIR is not writable by this user." 2

  local stamp started finished base dump sum manifest bytes digest server_version schema_version migrations t0 t1 rc
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  base=${PREFIX}${stamp}
  dump=$base.dump.age sum=$dump.sha256 manifest=$base.manifest.json
  [[ ! -e $BACKUP_DIR/$dump ]] || zb_die "A backup named $dump already exists; refusing to overwrite it." 1
  PARTIALS=("$BACKUP_DIR/$dump.partial" "$BACKUP_DIR/$sum.partial" "$BACKUP_DIR/$manifest.partial")
  trap cleanup_partials EXIT

  zb_log "backing up $(zb_pg_label) to $BACKUP_DIR/$dump (${RECIPIENT_COUNT} recipient(s))"
  # Facts recorded next to the dump for the restore drill; taken just before the dump, so they are informational.
  server_version=$(psql -X -At -v ON_ERROR_STOP=1 -c "show server_version" 2>/dev/null || echo unknown)
  schema_version=$(psql -X -At -v ON_ERROR_STOP=1 -c "select coalesce(max(version)::text,'') from platform.schema_migrations" 2>/dev/null || true)
  migrations=$(psql -X -At -v ON_ERROR_STOP=1 -c "select count(*) from platform.schema_migrations" 2>/dev/null || true)

  t0=$(date +%s)
  # The pipe IS the encryption boundary: pg_dump writes to stdout, age reads stdin and writes ciphertext.
  set +e
  pg_dump --format=custom --no-owner --no-password "${SCHEMA_ARGS[@]}" | age --encrypt "${AGE_ARGS[@]}" --output "$BACKUP_DIR/$dump.partial"
  local -a st=("${PIPESTATUS[@]}")
  set -e
  ((st[0] == 0)) || zb_die "pg_dump failed (exit ${st[0]}); no backup was written." 1
  ((st[1] == 0)) || zb_die "age encryption failed (exit ${st[1]}); no backup was written." 1
  t1=$(date +%s)
  finished=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  bytes=$(stat -c %s "$BACKUP_DIR/$dump.partial")
  ((bytes > 0)) || zb_die "The encrypted dump is empty." 1
  digest=$(zb_sha256 "$BACKUP_DIR/$dump.partial")
  printf '%s  %s\n' "$digest" "$dump" >"$BACKUP_DIR/$sum.partial"
  {
    printf '{\n'
    printf '  "format": "zenith-backup/v1",\n'
    printf '  "kind": "platform-postgres",\n'
    printf '  "file": %s,\n' "$(zb_json_str "$dump")"
    printf '  "bytes": %s,\n' "$bytes"
    printf '  "sha256": "%s",\n' "$digest"
    printf '  "encryption": {"tool": "age", "version": %s, "recipients": %s},\n' "$(zb_json_str "$(age --version 2>/dev/null || echo unknown)")" "$RECIPIENT_COUNT"
    printf '  "dump": {"tool": "pg_dump", "version": %s, "format": "custom", "schemas": %s},\n' "$(zb_json_str "$(pg_dump --version)")" "$(zb_json_str "${ZENITH_BACKUP_SCHEMAS:-platform agent public hosted}")"
    printf '  "source": {"label": %s, "serverVersion": %s},\n' "$(zb_json_str "$(zb_pg_label)")" "$(zb_json_str "$server_version")"
    printf '  "observedBeforeDump": {"schemaVersion": %s, "migrations": %s},\n' "${schema_version:-null}" "${migrations:-null}"
    printf '  "startedAt": "%s",\n' "$started"
    printf '  "finishedAt": "%s",\n' "$finished"
    printf '  "durationSeconds": %s\n' "$((t1 - t0))"
    printf '}\n'
  } >"$BACKUP_DIR/$manifest.partial"
  # Sidecars first, the dump last: a complete .dump.age always has its checksum and manifest beside it.
  mv -f -- "$BACKUP_DIR/$sum.partial" "$BACKUP_DIR/$sum"
  mv -f -- "$BACKUP_DIR/$manifest.partial" "$BACKUP_DIR/$manifest"
  mv -f -- "$BACKUP_DIR/$dump.partial" "$BACKUP_DIR/$dump"
  trap - EXIT
  zb_log "wrote $dump (${bytes} bytes, sha256 ${digest:0:16}..., ${t1}-${t0}=$((t1 - t0)) s)"

  prune

  if [[ -n ${ZENITH_BACKUP_S3_URI:-} ]]; then
    rc=0
    upload "$dump" "$sum" "$manifest" || rc=$?
    ((rc == 0)) || exit "$rc"
  fi
  : >"$BACKUP_DIR/.last-success"
}

run_loop() {
  check_numbers
  recipients # refuse at start-up, not one interval later
  zb_log "loop mode: one backup every ${INTERVAL} s into $BACKUP_DIR"
  trap 'zb_log "stopping"; exit 0' TERM INT
  local t0 elapsed rc
  while true; do
    t0=$(date +%s)
    rc=0
    "$SELF" once || rc=$?
    if ((rc == 2)); then zb_die "configuration refused; fix it and restart the service." 2; fi
    ((rc == 0)) || zb_log "backup run failed (exit $rc); next attempt in ${INTERVAL} s"
    elapsed=$(($(date +%s) - t0))
    if ((elapsed < INTERVAL)); then
      sleep "$((INTERVAL - elapsed))" &
      wait $! || true
    fi
  done
}

run_health() {
  local marker=$BACKUP_DIR/.last-success max=${ZENITH_BACKUP_MAX_AGE_SECONDS:-$((2 * INTERVAL + 600))} age
  [[ -e $marker ]] || { echo "no successful backup yet"; exit 1; }
  age=$(($(date +%s) - $(zb_mtime "$marker")))
  ((age <= max)) || { echo "last successful backup ${age} s ago (max ${max})"; exit 1; }
  echo "last successful backup ${age} s ago"
}

case "${1:-once}" in
  once) run_once ;;
  loop) run_loop ;;
  health) run_health ;;
  restore) shift; exec "$HERE/restore.sh" "$@" ;;
  -h | --help) sed -n '2,32p' "$SELF" ;;
  *) zb_die "unknown command '$1' (once | loop | health | restore)" 2 ;;
esac
