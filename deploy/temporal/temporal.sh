#!/usr/bin/env bash
# Operates the Temporal server dedicated to Zenith. Runbook: docs/platform/operations/TEMPORAL-SERVER.md
#   temporal.sh init                       private directory, database password and certificates (once)
#   temporal.sh up                         schema, server, namespace; safe to run again
#   temporal.sh status                     containers and certificate expiry
#   temporal.sh backup <dir>               stop the server briefly and write a verified backup to a new directory in <dir>
#   temporal.sh restore <backup>           restore into an EMPTY database volume and start
#   temporal.sh check <worker image@sha256:digest>   the five access and smoke checks, from inside the private network
#   temporal.sh down                       stop everything and keep the data
# Settings (environment): ZENITH_TEMPORAL_PRIVATE_DIR (absolute, required), ZENITH_TEMPORAL_PROJECT (zenith-temporal),
#   ZENITH_TEMPORAL_NAMESPACE (zenith-beta), ZENITH_TEMPORAL_RETENTION (168h, at most 720h).
set -euo pipefail
shopt -s inherit_errexit
umask 077
fail() { echo "temporal: $*" >&2; exit 1; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export ZENITH_TEMPORAL_PRIVATE_DIR="${ZENITH_TEMPORAL_PRIVATE_DIR:-}"
export ZENITH_TEMPORAL_PROJECT="${ZENITH_TEMPORAL_PROJECT:-zenith-temporal}"
export ZENITH_TEMPORAL_NAMESPACE="${ZENITH_TEMPORAL_NAMESPACE:-zenith-beta}"
export ZENITH_TEMPORAL_RETENTION="${ZENITH_TEMPORAL_RETENTION:-168h}"
[[ "$ZENITH_TEMPORAL_PRIVATE_DIR" = /* ]] || fail "set ZENITH_TEMPORAL_PRIVATE_DIR to an absolute path"
case "$ZENITH_TEMPORAL_PRIVATE_DIR/" in "$(cd "$here/../.." && pwd)"/*) fail "the private directory must be outside the repository" ;; esac
[[ "$ZENITH_TEMPORAL_RETENTION" =~ ^([0-9]{2,3})h$ ]] && [ "$((10#${BASH_REMATCH[1]}))" -ge 24 ] && [ "$((10#${BASH_REMATCH[1]}))" -le 720 ] \
  || fail "ZENITH_TEMPORAL_RETENTION must be 24h to 720h"
[[ "$ZENITH_TEMPORAL_NAMESPACE" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$ ]] && [[ ! "$ZENITH_TEMPORAL_NAMESPACE" =~ ^(default|temporal-system)$ ]] \
  || fail "ZENITH_TEMPORAL_NAMESPACE must be a dedicated namespace name"
dc() { docker compose --file "$here/compose.yml" "$@"; }
sql() { dc exec -T postgres psql -X -v ON_ERROR_STOP=1 -U temporal -d "${2:-postgres}" -tAc "$1"; }
image() { dc --profile maintenance config --format json | sed -n "s/.*\"image\": \"\\(temporalio\/server[^\"]*\\)\".*/\\1/p"; }
start() { dc up --detach --wait --wait-timeout 180 postgres temporal; }

case "${1:-}" in
  init)
    [ "$(id -u)" = 0 ] || fail "run as root"
    mkdir -p "$ZENITH_TEMPORAL_PRIVATE_DIR"; chmod 0700 "$ZENITH_TEMPORAL_PRIVATE_DIR"
    [ ! -e "$ZENITH_TEMPORAL_PRIVATE_DIR/database.env" ] || fail "already initialised"
    "$here/certs.sh" init
    password="$(openssl rand -hex 32)"
    printf 'POSTGRES_PASSWORD=%s\nSQL_PASSWORD=%s\n' "$password" "$password" > "$ZENITH_TEMPORAL_PRIVATE_DIR/database.env" ;;
  up)
    dc up --detach --wait --wait-timeout 180 postgres
    log="$(dc run --rm --no-deps schema 2>&1)" || { printf '%s\n' "$log" | tail -n 40 >&2; fail "the schema step failed"; }
    start
    dc run --rm --no-deps namespace ;;
  status) dc ps --all; "$here/certs.sh" status ;;
  down) dc down --timeout 60 ;;
  backup)
    server_image="$(image)"; [[ "$server_image" = *@sha256:* ]] || fail "the server image is not pinned"
    parent="${2:?usage: temporal.sh backup <dir>}"; name="temporal-$(date -u +%Y%m%dT%H%M%SZ)"; work="$parent/.$name"
    mkdir -p "$parent"; mkdir "$work"
    # Both databases must describe the same moment, so nothing may write while they are read. Workflows resume by themselves.
    trap 'start >/dev/null 2>&1 || echo "temporal: the server did not start again; run temporal.sh up" >&2' EXIT
    dc stop --timeout 60 temporal
    for db in temporal temporal_visibility; do
      dc exec -T postgres pg_dump -U temporal --format=custom --no-owner "$db" > "$work/$db.dump"
      dc exec -T postgres pg_restore --list < "$work/$db.dump" | grep -q 'TABLE DATA' || fail "the $db dump is not readable"
    done
    printf 'server=%s\nnamespace=%s\ncreated=%s\n' "$server_image" "$ZENITH_TEMPORAL_NAMESPACE" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$work/backup.env"
    (cd "$work" && sha256sum temporal.dump temporal_visibility.dump backup.env > SHA256SUMS)
    mv "$work" "$parent/$name"
    trap - EXIT; start
    echo "$parent/$name" ;;
  restore)
    server_image="$(image)"; [[ "$server_image" = *@sha256:* ]] || fail "the server image is not pinned"
    from="${2:?usage: temporal.sh restore <backup>}"
    (cd "$from" && [ "$(wc -l < SHA256SUMS)" = 3 ] && sha256sum --check --strict --quiet SHA256SUMS) || fail "the backup is incomplete or damaged"
    grep -Fxq "server=$server_image" "$from/backup.env" || fail "the backup was made by another server version; restore with that version, then upgrade"
    grep -Fxq "namespace=$ZENITH_TEMPORAL_NAMESPACE" "$from/backup.env" || fail "the backup holds another namespace"
    [ -z "$(dc ps --quiet temporal)" ] || fail "stop the server first (temporal.sh down)"
    dc up --detach --wait --wait-timeout 180 postgres
    [ "$(sql "select count(*) from pg_database where datname like 'temporal%'")" = 0 ] || fail "this volume already holds Temporal data; restore only into an empty one"
    for db in temporal temporal_visibility; do
      sql "create database $db" >/dev/null
      dc exec -T postgres pg_restore -U temporal --dbname "$db" --no-owner --exit-on-error --single-transaction < "$from/$db.dump"
    done
    start; dc run --rm --no-deps namespace ;;
  check)
    worker="${2:?usage: temporal.sh check <worker image>}"; shift 2
    [ "$(id -u)" = 0 ] || fail "run as root"
    wrong="$(mktemp -d)"; trap 'rm -r "$wrong"' EXIT
    "$here/certs.sh" untrusted "$wrong"; chown -R 1000:1000 "$wrong"
    docker run --rm --network "$ZENITH_TEMPORAL_PROJECT-clients" --user 1000:1000 --read-only --cap-drop ALL --security-opt no-new-privileges \
      --memory 256m --pids-limit 64 --entrypoint node \
      --volume "$ZENITH_TEMPORAL_PRIVATE_DIR/clients/operator:/run/zenith-temporal:ro" --volume "$wrong:/run/zenith-wrong:ro" \
      --volume "$here/../../scripts/ops/temporal-check.mjs:/app/temporal-check.mjs:ro" \
      --env ZENITH_TEMPORAL_ADDRESS=temporal:7233 --env "ZENITH_TEMPORAL_NAMESPACE=$ZENITH_TEMPORAL_NAMESPACE" \
      --env ZENITH_TEMPORAL_TLS_CA_FILE=/run/zenith-temporal/ca.crt --env ZENITH_TEMPORAL_TLS_SERVER_NAME=temporal \
      --env ZENITH_TEMPORAL_TLS_CERT_FILE=/run/zenith-temporal/client.crt --env ZENITH_TEMPORAL_TLS_KEY_FILE=/run/zenith-temporal/client.key \
      --env ZENITH_TEMPORAL_WRONG_CERT_FILE=/run/zenith-wrong/client.crt --env ZENITH_TEMPORAL_WRONG_KEY_FILE=/run/zenith-wrong/client.key \
      "$worker" /app/temporal-check.mjs "$@" ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
