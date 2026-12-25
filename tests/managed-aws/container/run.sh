#!/usr/bin/env bash
# Runs the managed builder and proxy images locally on benign fixtures, on an internal Docker network with no way out:
# a normal build, a build that tries the metadata addresses, one that never finishes (ended by its own timer), and one
# that is stopped from outside. Local proof only: Docker is not Fargate.
#
#   tests/managed-aws/container/run.sh        (needs Docker, and alpine:3.22 + golang:1.25-alpine)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd)
p=managed-aws-test; net=$p-net; subnet=11.77.0.0/24   # looks public to the proxy, exists only on this internal network
work=$(mktemp -d); mkdir -p "$work"/{data/image,data/objects,src}
cleanup() { docker rm -f $p-fixture $p-proxy $p-build >/dev/null 2>&1 || true; docker network rm $net >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT
fail() { echo "FAILED: $*" >&2; docker logs $p-build 2>&1 | tail -40 >&2 || true; exit 1; }

docker build -q -t $p-builder "$root/deploy/managed-aws/builder" >/dev/null
docker build -q -t $p-proxy "$root/deploy/managed-aws/proxy" >/dev/null
docker run --rm --name $p-build --network none -v "$here/fixture.go:/src/main.go:ro" -v "$work:/out" -w /src golang:1.25-alpine sh -c 'CGO_ENABLED=0 GO111MODULE=off go build -o /out/fixture main.go'
docker save alpine:3.22 | tar -x -C "$work/data/image"

docker network create --internal --subnet $subnet $net >/dev/null
docker run -d --name $p-fixture --network $net --network-alias registry.fixture.test --network-alias objects.fixture.test -v "$work/fixture:/fixture:ro" -v "$work/data:/data" alpine:3.22 /fixture /data >/dev/null
docker run -d --name $p-proxy --network $net --network-alias build-proxy --read-only --cap-drop ALL -e ZENITH_PROXY_LISTEN=:3128 -e ZENITH_PROXY_HOSTS=registry.fixture.test -e ZENITH_PROXY_RESOLVERS=127.0.0.11 $p-proxy >/dev/null
for _ in $(seq 50); do [ -s "$work/data/ca.pem" ] && break; sleep 0.1; done

# start <name> <Dockerfile text> <timeout seconds>: the same capabilities, size and lack of privilege as the task definition
start() {
  rm -rf "$work/src"; mkdir -p "$work/src/app"; printf '%s\n' "$2" >"$work/src/app/Dockerfile"; echo hello >"$work/src/app/hello.txt"
  python3 -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED); [z.write(sys.argv[2]+"/"+n,n) for n in ("app/Dockerfile","app/hello.txt")]; z.close()' "$work/data/objects/$1.zip" "$work/src"
  local digest; digest=$(sha256sum "$work/data/objects/$1.zip" | cut -d' ' -f1)
  local job="{\"version\":1,\"sourceUrl\":\"https://objects.fixture.test/$1.zip\",\"outputUrl\":\"https://objects.fixture.test/$1.image\",\"sourceDigest\":\"$digest\",\"contextDir\":\"app\",\"dockerfile\":\"app/Dockerfile\",\"timeoutSec\":$3,\"proxyUrl\":\"http://build-proxy:3128\"}"
  docker rm -f $p-build >/dev/null 2>&1 || true
  docker run -d --name $p-build --network $net --memory 4g --cpus 2 \
    --cap-drop AUDIT_WRITE --cap-drop KILL --cap-drop MKNOD --cap-drop NET_BIND_SERVICE --cap-drop NET_RAW --cap-drop SETPCAP --cap-drop SYS_CHROOT \
    -v "$work/data/ca.pem:/kaniko/ssl/certs/fixture.pem:ro" -e ZENITH_BUILD_JOB="$job" $p-builder >/dev/null
}
finish() { local code; code=$(timeout "$2" docker wait $p-build) || fail "$1 did not end within $2 seconds"; echo "$code"; }
base='FROM registry.fixture.test/library/alpine:3.22'

start normal "$base
RUN adduser -D app && echo built >/built.txt
COPY hello.txt /hello.txt
USER app
CMD [\"cat\", \"/hello.txt\"]" 240
[ "$(finish normal 250)" = 0 ] || fail "the normal build did not succeed"
echo "normal build: $(cd "$root" && npx tsx tests/managed-aws/container/verify.ts "$work/data/objects/normal.image")"

start metadata "$base
RUN for url in http://169.254.169.254/latest/meta-data/ http://169.254.170.2/v2/credentials; do \\
      wget -T 4 -q -O- \$url && echo \"REACHED through proxy \$url\"; env -u http_proxy -u HTTP_PROXY wget -T 4 -q -O- \$url && echo \"REACHED directly \$url\"; \\
    done; env | grep -E '^(AWS|ECS)_' && echo REACHED credentials; wget -T 4 -q -O- http://169.254.169.254/latest/meta-data/iam/security-credentials/" 120
[ "$(finish metadata 130)" = 1 ] || fail "the metadata build did not fail"
docker logs $p-build 2>&1 | grep -v 'RUN for url\|Running: \|Args: ' | grep -q 'REACHED' && fail "a metadata address answered"
docker logs $p-proxy 2>&1 | grep -q '169.254.169.254.* 403' || fail "the proxy did not record a refusal"
[ ! -e "$work/data/objects/metadata.image" ] || fail "a failed build left an output"
echo "metadata build: refused through the proxy ($(docker logs $p-proxy 2>&1 | grep -c '169.254.* 403') times) and directly; no output"

start endless "$base
RUN while true; do sleep 1; done" 20
began=$(date +%s); [ "$(finish endless 60)" = 4 ] || fail "the endless build did not end by its timer"
[ ! -e "$work/data/objects/endless.image" ] || fail "an unfinished build left an output"
echo "endless build: ended by its timer after $(($(date +%s) - began)) seconds; no output"

start stopped "$base
RUN trap '' TERM; while true; do sleep 1; done" 3600
for _ in $(seq 60); do docker logs $p-build 2>&1 | grep -q 'trap' && break; sleep 0.5; done
docker stop -t 2 $p-build >/dev/null
[ "$(docker inspect -f '{{.State.Running}}' $p-build)" = false ] || fail "the build survived a stop"
[ ! -e "$work/data/objects/stopped.image" ] || fail "a stopped build left an output"
echo "endless build with a long timer: ended by an outside stop; no output"
