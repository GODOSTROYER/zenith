# shellcheck shell=bash
# Shared helpers for deploy/backup/backup.sh and deploy/backup/restore.sh.
#
# Rules every function here keeps:
#   * a connection string or password is never printed, logged, written to disk or put on a command line:
#     zb_pg_env_from_url splits the URL into the standard libpq variables (PGHOST, PGPORT, PGUSER, PGPASSWORD,
#     PGDATABASE, PGSSLMODE, ...) in the calling shell's environment, and only host:port/database is ever shown;
#   * failures say what to fix and exit non-zero.

zb_log() { printf '%s %s: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${ZB_NAME:-zenith-backup}" "$*" >&2; }
zb_die() { local code=${2:-1}; zb_log "ERROR: $1"; exit "$code"; }

# Percent-decode one URL component. Backslashes are escaped first so printf %b only sees our \x escapes.
zb_urldecode() {
  local s=${1//\\/\\\\}
  printf '%b' "${s//%/\\x}"
}

zb_is_uint() { [[ $1 =~ ^[0-9]+$ ]]; }

# Export libpq variables from a postgres:// URL. Prints nothing; refuses with a message that never contains the URL.
# Usage: zb_pg_env_from_url "$url"
zb_pg_env_from_url() {
  local url=$1 rest query userinfo after hostport db user pass host port pair key value
  case "$url" in
    postgres://* | postgresql://*) ;;
    *) zb_die "The database URL is not a postgres:// (or postgresql://) URL." 2 ;;
  esac
  unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGSSLROOTCERT PGSSLCERT PGSSLKEY PGOPTIONS PGAPPNAME PGCONNECT_TIMEOUT PGTARGETSESSIONATTRS PGSERVICE
  rest=${url#*://}
  query=
  if [[ $rest == *\?* ]]; then query=${rest#*\?}; rest=${rest%%\?*}; fi
  userinfo=
  after=$rest
  # The LAST @ ends the userinfo, so an unescaped @ or / in a password still parses.
  if [[ $rest == *@* ]]; then userinfo=${rest%@*}; after=${rest##*@}; fi
  hostport=${after%%/*}
  db=
  if [[ $after == */* ]]; then db=${after#*/}; fi
  user=$userinfo pass=
  if [[ $userinfo == *:* ]]; then user=${userinfo%%:*}; pass=${userinfo#*:}; fi
  if [[ $hostport == \[* ]]; then
    host=${hostport%%]*}; host=${host#\[}
    port=${hostport#*]}; port=${port#:}
  else
    host=${hostport%%:*}
    port=
    if [[ $hostport == *:* ]]; then port=${hostport#*:}; fi
  fi
  [[ -n $host ]] || zb_die "The database URL names no host." 2
  [[ -n $db ]] || zb_die "The database URL names no database." 2
  [[ -z $port ]] || zb_is_uint "$port" || zb_die "The database URL has a non-numeric port." 2
  export PGHOST PGPORT PGDATABASE
  PGHOST=$(zb_urldecode "$host")
  PGPORT=${port:-5432}
  PGDATABASE=$(zb_urldecode "$db")
  if [[ -n $user ]]; then export PGUSER; PGUSER=$(zb_urldecode "$user"); fi
  if [[ -n $pass ]]; then export PGPASSWORD; PGPASSWORD=$(zb_urldecode "$pass"); fi
  if [[ -n $query ]]; then
    local IFS='&'
    for pair in $query; do
      key=${pair%%=*}; value=$(zb_urldecode "${pair#*=}")
      case "$key" in
        sslmode) export PGSSLMODE=$value ;;
        sslrootcert) export PGSSLROOTCERT=$value ;;
        sslcert) export PGSSLCERT=$value ;;
        sslkey) export PGSSLKEY=$value ;;
        options) export PGOPTIONS=$value ;;
        application_name) export PGAPPNAME=$value ;;
        connect_timeout) export PGCONNECT_TIMEOUT=$value ;;
        target_session_attrs) export PGTARGETSESSIONATTRS=$value ;;
        # pgbouncer/supavisor hints are not libpq parameters; anything else is named (never its value) and ignored.
        pgbouncer | "") ;;
        *) zb_log "ignoring unsupported URL parameter '${key}'" ;;
      esac
    done
  fi
  # A password file or service file must not silently override the URL.
  export PGPASSFILE=/dev/null
}

# Safe label for logs: host:port/database (no user, no password).
zb_pg_label() { printf '%s:%s/%s' "${PGHOST:-?}" "${PGPORT:-?}" "${PGDATABASE:-?}"; }

zb_sha256() { sha256sum "$1" | cut -d' ' -f1; }

zb_mtime() { stat -c %Y "$1"; }

# JSON string escaping for the small, controlled values written to manifests.
zb_json_str() {
  local s=$1
  s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/\\n}; s=${s//$'\r'/\\r}; s=${s//$'\t'/\\t}
  printf '"%s"' "$s"
}
