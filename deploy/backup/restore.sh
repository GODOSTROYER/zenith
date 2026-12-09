#!/usr/bin/env bash
# Restore an encrypted platform backup written by backup.sh. See docs/hosted/BACKUP-RESTORE.md.
#
#   restore.sh [--force] [--no-privileges] <path/to/zenith-platform-<UTC>.dump.age | latest>
#
#   ZENITH_BACKUP_AGE_IDENTITY_FILE  the age PRIVATE identity (kept offline; brought to the restore host only)
#   ZENITH_RESTORE_DB_URL            postgres:// URL of the database to restore INTO (never printed)
#   ZENITH_BACKUP_DIR                where `latest` is looked up (default /backups)
#
# Order: verify the ciphertext's sha256 against its sidecar (and manifest) -> decrypt and list the archive (proves
# the identity works before the target is touched) -> refuse a target that already holds tables in the dumped
# schemas unless --force -> decrypt | pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error
# (streamed: plaintext never touches the disk) -> verification queries, printed.
#
# Exit codes: 0 restored and verified, 1 failed, 2 refused (configuration, integrity, non-empty target).
set -euo pipefail
umask 077

ZB_NAME=zenith-restore
SELF=$(readlink -f "${BASH_SOURCE[0]}")
HERE=$(dirname "$SELF")
# shellcheck source=deploy/backup/lib.sh
. "${ZENITH_BACKUP_LIB:-$HERE/lib.sh}"

FORCE=0
PRIVS=()
FILE=
while (($#)); do
  case "$1" in
    --force) FORCE=1 ;;
    --no-privileges) PRIVS=(--no-privileges) ;;
    -h | --help) sed -n '2,16p' "$SELF"; exit 0 ;;
    -*) zb_die "unknown option $1" 2 ;;
    *) [[ -z $FILE ]] || zb_die "name exactly one backup file" 2; FILE=$1 ;;
  esac
  shift
done
[[ -n $FILE ]] || zb_die "usage: restore.sh [--force] [--no-privileges] <backup.dump.age | latest>" 2

IDENTITY=${ZENITH_BACKUP_AGE_IDENTITY_FILE:-}
[[ -n $IDENTITY ]] || zb_die "Set ZENITH_BACKUP_AGE_IDENTITY_FILE to the age identity (private key) file the backup was encrypted for." 2
[[ -r $IDENTITY ]] || zb_die "ZENITH_BACKUP_AGE_IDENTITY_FILE is not readable." 2
URL=${ZENITH_RESTORE_DB_URL:-}
[[ -n $URL ]] || zb_die "Set ZENITH_RESTORE_DB_URL to the postgres:// URL of the database to restore into." 2

if [[ $FILE == latest ]]; then
  dir=${ZENITH_BACKUP_DIR:-/backups}
  FILE=$(for f in "$dir"/zenith-platform-*.dump.age; do printf '%s\n' "${f##*/}"; done | grep -E '^zenith-platform-[0-9]{8}T[0-9]{6}Z\.dump\.age$' | sort -r | head -n1 || true)
  [[ -n $FILE ]] || zb_die "No backup found in ZENITH_BACKUP_DIR." 2
  FILE=$dir/$FILE
fi
[[ -f $FILE ]] || zb_die "Backup file not found: $FILE" 2

# 1. integrity of the ciphertext
sidecar=$FILE.sha256
[[ -f $sidecar ]] || zb_die "The checksum sidecar ${sidecar##*/} is missing; refusing an unverifiable backup." 2
expected=$(cut -d' ' -f1 <"$sidecar")
actual=$(zb_sha256 "$FILE")
[[ $expected =~ ^[0-9a-f]{64}$ && $expected == "$actual" ]] || zb_die "sha256 mismatch for ${FILE##*/}: the backup is damaged or was altered." 2
manifest=${FILE%.dump.age}.manifest.json
if [[ -f $manifest ]]; then
  grep -q "\"sha256\": \"$actual\"" "$manifest" || zb_die "The manifest's sha256 does not match ${FILE##*/}." 2
fi
zb_log "verified sha256 ${actual:0:16}... of ${FILE##*/}"

# 2. decrypt and list: proves the identity before the target is touched. The listing holds names, not data.
toc=$(age --decrypt --identity "$IDENTITY" "$FILE" | pg_restore --list) || zb_die "Could not decrypt or read the archive with this identity." 2
mapfile -t schemas < <(awk '$4 == "TABLE" && $5 != "DATA" { print $5 }' <<<"$toc" | sort -u)
((${#schemas[@]} > 0)) || zb_die "The archive lists no tables." 2
zb_log "archive decrypts; tables in schema(s): ${schemas[*]}"

# 3. target
zb_pg_env_from_url "$URL"
unset URL ZENITH_RESTORE_DB_URL
psql -X -At -v ON_ERROR_STOP=1 -c "select 1" >/dev/null || zb_die "Cannot connect to the restore target $(zb_pg_label)." 1
# pg_dump/pg_restore here are major 17; a dump made by them emits settings (e.g. transaction_timeout)
# an older server rejects mid-restore. Refuse up front instead of failing half-way.
target_major=$(psql -X -At -c "select current_setting('server_version_num')::int / 10000")
client_major=$(pg_restore --version | sed -E 's/.* ([0-9]+)(\.[0-9]+)*.*/\1/')
if [[ -n "$target_major" && -n "$client_major" && "$target_major" -lt "$client_major" ]]; then
  zb_die "The restore target runs PostgreSQL $target_major but backups are written by pg_dump $client_major; restore into a PostgreSQL $client_major (or newer) server." 2
fi
schema_array="{$(IFS=,; echo "${schemas[*]}")}"
busy=$(psql -X -At -v ON_ERROR_STOP=1 -v schemas="$schema_array" <<'SQL'
select count(*) from information_schema.tables where table_schema = any(:'schemas'::text[]);
SQL
)
if ((busy > 0)); then
  ((FORCE == 1)) || zb_die "The target $(zb_pg_label) already holds ${busy} table(s) in ${schemas[*]}. Restore into an empty database, or pass --force to drop and replace those objects." 2
  zb_log "--force: replacing ${busy} existing table(s) in $(zb_pg_label)"
fi

# 4. restore (streamed)
zb_log "restoring into $(zb_pg_label)"
t0=$(date +%s)
set +e
age --decrypt --identity "$IDENTITY" "$FILE" |
  pg_restore --dbname="$PGDATABASE" --no-password --clean --if-exists --no-owner "${PRIVS[@]}" --single-transaction --exit-on-error
st=("${PIPESTATUS[@]}")
set -e
((st[0] == 0)) || zb_die "age decryption failed during restore (exit ${st[0]})." 1
((st[1] == 0)) || zb_die "pg_restore failed (exit ${st[1]}); the single transaction was rolled back." 1
t1=$(date +%s)
zb_log "pg_restore finished in $((t1 - t0)) s"

# 5. verification
echo "== verification: $(zb_pg_label)"
if [[ $(psql -X -At -c "select to_regclass('platform.schema_migrations') is not null") == t ]]; then
  psql -X -At -v ON_ERROR_STOP=1 -F ' ' -c "select 'platform.schema_migrations rows=' || count(*), 'max_version=' || coalesce(max(version)::text, 'none') from platform.schema_migrations"
else
  echo "platform.schema_migrations absent"
fi
echo "== row counts"
psql -X -At -v ON_ERROR_STOP=1 -F $'\t' -v schemas="$schema_array" <<'SQL'
select table_schema || '.' || table_name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables
 where table_schema = any(:'schemas'::text[]) and table_type = 'BASE TABLE'
 order by 1;
SQL
echo "restore_seconds=$((t1 - t0))"
