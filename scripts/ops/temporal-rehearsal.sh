#!/usr/bin/env bash
# Rehearses the dedicated Temporal server on this machine with disposable data, then removes everything it made.
#   docker build -f docker/worker.Dockerfile --target acceptance -t zenith-worker:rehearsal .
#   sudo scripts/ops/temporal-rehearsal.sh zenith-worker:rehearsal
# Needs the ACCEPTANCE worker target: it seeds an isolated platform store. The worker itself is the production entry point.
# Steps: five checks; a waiting job survives a server, database and worker restart; backup, volume deletion and restore under
# a waiting job; CA replacement with overlap, ending with the old certificate refused. No cloud or live service is contacted.
set -euo pipefail
umask 077
image="${1:?usage: temporal-rehearsal.sh <acceptance worker image>}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
work="$(mktemp -d)"
export ZENITH_TEMPORAL_PROJECT="zenith-temporal-rehearsal-$$" ZENITH_TEMPORAL_PRIVATE_DIR="$work/private"
export ZENITH_TEMPORAL_NAMESPACE=zenith-beta ZENITH_TEMPORAL_RETENTION=168h
id="$ZENITH_TEMPORAL_PROJECT" t="$root/deploy/temporal/temporal.sh" certs="$root/deploy/temporal/certs.sh"
step() { echo "== $(date -u +%T) $*"; }
cleanup() {
  local code=$?
  if [ "$code" != 0 ]; then docker logs --tail 15 "$id-worker" 2>&1 || true; docker logs --tail 15 "$id-temporal-1" 2>&1 || true; fi
  docker rm --force "$id-worker" "$id-store" >/dev/null 2>&1 || true
  docker compose --file "$root/deploy/temporal/compose.yml" --profile maintenance down --volumes --timeout 20 >/dev/null 2>&1 || { echo "cleanup failed; remove the containers and volumes named $id" >&2; code=1; }
  docker network rm "$id-store" >/dev/null 2>&1 || true
  docker volume rm "$id-worker" >/dev/null 2>&1 || true
  rm -r "$work"
  [ "$code" = 0 ] && echo "REHEARSAL PASSED" || echo "REHEARSAL FAILED"
}
trap cleanup EXIT
quiet() { "$@" > "$work/out" 2>&1 || { tail -n 30 "$work/out" >&2; return 1; }; }

step "server, namespace and certificates"
quiet "$t" init; quiet "$t" up; quiet "$t" up
[ -z "$(docker port "$id-temporal-1")$(docker port "$id-postgres-1")" ] || { echo "a port is published" >&2; exit 1; }

step "isolated platform store and worker"
password="$(openssl rand -hex 32)"
docker network create --internal "$id-store" >/dev/null
docker run --detach --name "$id-store" --network "$id-store" --network-alias postgres --env POSTGRES_PASSWORD="$password" --env POSTGRES_DB=zenith_packaged \
  --tmpfs /var/lib/postgresql/data postgres:16.15-alpine@sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685 >/dev/null
jwk="$(docker run --rm --network none --entrypoint node "$image" -e "const c=require('node:crypto');console.log(JSON.stringify({...c.generateKeyPairSync('ed25519').privateKey.export({format:'jwk'}),alg:'EdDSA',kid:'rehearsal'}))")"
cat > "$work/worker.env" <<ENV
ZENITH_PACKAGED_ACCEPTANCE=1
ZENITH_STORE=file
ZENITH_DATA=/var/lib/zenith
ZENITH_WORKER_PLAN_DIR=/var/lib/zenith/platform-plans
ZENITH_PLATFORM_DB=postgres
ZENITH_PLATFORM_DB_URL=postgresql://postgres:$password@postgres:5432/zenith_packaged
ZENITH_SECRET_KEY=$(openssl rand -hex 32)
ZENITH_PLAN_ARTIFACT_KEY=$(openssl rand -hex 32)
ZENITH_CONTROL_SIGNING_JWK=$jwk
ZENITH_TEMPORAL_ADDRESS=temporal:7233
ZENITH_TEMPORAL_NAMESPACE=zenith-beta
ZENITH_TEMPORAL_TLS=true
ZENITH_TEMPORAL_TLS_CA_FILE=/run/zenith-temporal/ca.crt
ZENITH_TEMPORAL_TLS_CERT_FILE=/run/zenith-temporal/client.crt
ZENITH_TEMPORAL_TLS_KEY_FILE=/run/zenith-temporal/client.key
ZENITH_TEMPORAL_TLS_SERVER_NAME=temporal
ZENITH_WORKER_IDENTITY=rehearsal-worker
ZENITH_WORKER_RECONCILE_SCHEDULE_MODE=provision
ZENITH_WORKER_SHUTDOWN_GRACE_MS=5000
ZENITH_WORKER_LOG_LEVEL=WARN
ENV
worker=(--env-file "$work/worker.env" --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:rw,nosuid,size=128m,mode=1777
  --network "$id-store" --volume "$id-worker:/var/lib/zenith")
until docker exec "$id-store" pg_isready -q -h 127.0.0.1 -U postgres; do sleep 1; done
quiet docker run --rm "${worker[@]}" --entrypoint node "$image" dist/acceptance/packaged-client.cjs prepare
docker create --name "$id-worker" --restart unless-stopped "${worker[@]}" --volume "$ZENITH_TEMPORAL_PRIVATE_DIR/clients/worker:/run/zenith-temporal:ro" "$image" >/dev/null
docker network connect "$id-clients" "$id-worker"
ready() { # ready <seconds>
  local until=$((SECONDS + $1))
  until docker exec "$id-worker" node -e "fetch('http://127.0.0.1:9464/readyz',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; do
    [ "$SECONDS" -lt "$until" ] || { echo "the worker is not ready" >&2; return 1; }; sleep 1
  done
}
docker start "$id-worker" >/dev/null; ready 90

step "five checks"; "$t" check "$image"
# A waiting job started by the check itself; the check keeps following it while the server goes away.
held() { "$t" check "$image" --hold-seconds "$1" --timeout-seconds 120 > "$work/held" 2>&1 & job=$!
  until docker exec "$id-postgres-1" psql -U temporal -d temporal_visibility -tAc "select 1 from executions_visibility where workflow_type_name='smokeWorkflow' and status=1" | grep -q 1; do sleep 1; done; }
finished() { wait "$job" || { cat "$work/held"; return 1; }; tail -n 1 "$work/held"; }

step "an extra namespace is noticed"
docker run --rm --network "$id-clients" --user 1000:1000 --volume "$ZENITH_TEMPORAL_PRIVATE_DIR/clients/operator:/c:ro" --entrypoint temporal \
  "$(sed -n 's/^  image: \(temporalio.admin-tools:.*\)/\1/p' "$root/deploy/temporal/compose.yml")" operator namespace create --namespace extra --retention 24h \
  --address temporal:7233 --tls-ca-path /c/ca.crt --tls-cert-path /c/client.crt --tls-key-path /c/client.key --tls-server-name temporal
sleep 12; "$t" check "$image" > "$work/extra" && { echo "the check missed an extra namespace" >&2; exit 1; }
grep 'failed   wrong namespace refused' "$work/extra"
docker run --rm --network "$id-clients" --user 1000:1000 --volume "$ZENITH_TEMPORAL_PRIVATE_DIR/clients/operator:/c:ro" --entrypoint temporal \
  "$(sed -n 's/^  image: \(temporalio.admin-tools:.*\)/\1/p' "$root/deploy/temporal/compose.yml")" operator namespace delete --namespace extra --yes \
  --address temporal:7233 --tls-ca-path /c/ca.crt --tls-cert-path /c/client.crt --tls-key-path /c/client.key --tls-server-name temporal

step "a waiting job survives a restart of the server, its database and the worker"
held 20; docker restart --time 20 "$id-temporal-1" "$id-postgres-1" "$id-worker" >/dev/null; finished

step "backup under a waiting job, volume deleted, restore"
held 45; backup="$("$t" backup "$work/backups" 2>/dev/null | tail -n 1)"
quiet "$t" down; docker volume rm "${id}_postgres-data" >/dev/null
quiet "$t" restore "$backup"; finished
if "$t" restore "$backup" >/dev/null 2>&1; then echo "a second restore over live data was accepted" >&2; exit 1; fi
ready 90; "$t" check "$image"

step "CA replacement with overlap"
cp -r "$ZENITH_TEMPORAL_PRIVATE_DIR/clients/operator" "$work/old-client"
old() { # the operator certificate from before the replacement, trusting whatever CA the server uses now
  cp "$ZENITH_TEMPORAL_PRIVATE_DIR/clients/operator/ca.crt" "$work/old-client/ca.crt" 2>/dev/null || true
  chown -R 1000:1000 "$work/old-client"
  docker run --rm --network "$id-clients" --user 1000:1000 --volume "$work/old-client:/old:ro" --volume "$root/scripts/ops/temporal-check.mjs:/app/temporal-check.mjs:ro" --entrypoint node "$image" --input-type=module -e "
    import { probe } from '/app/temporal-check.mjs'; import { readFileSync as r } from 'node:fs';
    console.log((await probe({ host: 'temporal', port: 7233, servername: 'temporal', ca: r('/old/ca.crt'), cert: r('/old/client.crt'), key: r('/old/client.key') })).outcome);"
}
served() { # wait until the server presents a certificate from the current CA
  local until=$((SECONDS + 90)) want; want="$(openssl x509 -in "$ZENITH_TEMPORAL_PRIVATE_DIR/server/server.crt" -noout -serial)"
  until docker run --rm --network "$id-clients" --entrypoint node "$image" -e "const s=require('node:tls').connect({host:'temporal',port:7233,rejectUnauthorized:false,ALPNProtocols:['h2']},()=>{console.log('serial='+s.getPeerCertificate().serialNumber);process.exit()})" | grep -Fxq "$want"; do
    [ "$SECONDS" -lt "$until" ] || { echo "the server did not reload its certificate" >&2; return 1; }; sleep 5
  done
}
started="$(docker inspect --format '{{.State.StartedAt}}' "$id-temporal-1")"
"$certs" ca-begin; sleep 65; docker restart "$id-worker" >/dev/null; ready 90
"$certs" ca-switch; served
echo "old certificate during the overlap: $(old)"; [ "$(old)" = accepted ]
"$t" check "$image" # the worker still runs on its old certificate here
docker restart "$id-worker" >/dev/null; ready 90
"$certs" ca-finish
until="$((SECONDS + 90))"; until [ "$(old)" = refused ]; do [ "$SECONDS" -lt "$until" ] || { echo "the old certificate is still accepted" >&2; exit 1; }; sleep 5; done
echo "old certificate after the replacement: refused"
"$t" check "$image"; "$certs" status
[ "$(docker inspect --format '{{.State.StartedAt}}' "$id-temporal-1")" = "$started" ]; echo "the server was not restarted during the replacement"
