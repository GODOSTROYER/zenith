#!/usr/bin/env bash
# Certificates of the dedicated Temporal server: issue, renew and replace the CA with an overlap.
# Everything is written below ZENITH_TEMPORAL_PRIVATE_DIR and never into the repository. Runbook: TEMPORAL-SERVER.md
#   certs.sh init                 new CA, server certificate, and one client certificate each for api, worker and operator
#   certs.sh issue <name>         renew server|api|worker|operator from the current CA
#   certs.sh ca-begin             create the next CA and trust it beside the current one
#   certs.sh ca-switch            make it current and reissue every certificate from it (both CAs stay trusted)
#   certs.sh ca-finish            stop trusting the previous CA; its certificates are refused from then on
#   certs.sh untrusted <dir>      a client certificate from a throwaway CA, to prove refusal
#   certs.sh status               issuer check and expiry of every certificate
set -euo pipefail
umask 077
fail() { echo "certs: $*" >&2; exit 1; }
CA_DAYS="${ZENITH_TEMPORAL_CA_DAYS:-1825}" LEAF_DAYS="${ZENITH_TEMPORAL_CERT_DAYS:-365}"
NAMES=(server api worker operator)

new_ca() { # <key> <crt> [subject]: subjects are unique so two trusted CAs are never confused
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -sha256 -days "$CA_DAYS" \
    -subj "${3:-/CN=Zenith Temporal CA $(openssl rand -hex 4)}" -addext basicConstraints=critical,CA:TRUE,pathlen:0 \
    -addext keyUsage=critical,keyCertSign,cRLSign -keyout "$1" -out "$2" 2>/dev/null
}
leaf() { # <name> <ca key> <ca crt> <out key> <out crt>
  local usage=clientAuth san="DNS:$1.zenith-client.invalid"
  # The server certificate is also the server's own client certificate between its internal services.
  if [ "$1" = server ]; then usage=serverAuth,clientAuth san=DNS:temporal,DNS:localhost,IP:127.0.0.1; fi
  local work; work="$(mktemp -d)"
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -sha256 -subj "/CN=zenith-temporal-$1" -keyout "$work/key" -out "$work/csr" 2>/dev/null
  printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=%s\nsubjectAltName=%s\n' "$usage" "$san" > "$work/ext"
  openssl x509 -req -sha256 -days "$LEAF_DAYS" -in "$work/csr" -CA "$3" -CAkey "$2" -set_serial "0x$(openssl rand -hex 16)" -extfile "$work/ext" -out "$work/crt" 2>/dev/null
  openssl verify -CAfile "$3" "$work/crt" >/dev/null
  mv "$work/key" "$4"; mv "$work/crt" "$5"; rm -r "$work"
}

if [ "${1:-}" = untrusted ]; then
  out="${2:?usage: certs.sh untrusted <dir>}"; mkdir -p "$out"
  # Same subject as a real CA would have in the worst case; only the key differs.
  subject=/CN=untrusted
  if [ -n "${ZENITH_TEMPORAL_PRIVATE_DIR:-}" ] && [ -f "$ZENITH_TEMPORAL_PRIVATE_DIR/ca/ca.crt" ]; then
    subject="/$(openssl x509 -in "$ZENITH_TEMPORAL_PRIVATE_DIR/ca/ca.crt" -noout -subject -nameopt compat | sed 's/^subject= *\/*//')"
  fi
  new_ca "$out/ca.key" "$out/ca.crt" "$subject"
  leaf worker "$out/ca.key" "$out/ca.crt" "$out/client.key" "$out/client.crt"
  rm "$out/ca.key"; exit 0
fi

dir="${ZENITH_TEMPORAL_PRIVATE_DIR:?set ZENITH_TEMPORAL_PRIVATE_DIR}"
[[ "$dir" = /* ]] || fail "ZENITH_TEMPORAL_PRIVATE_DIR must be absolute"
[ "$(id -u)" = 0 ] || fail "run as root: each key is readable only by the container user that needs it"
ca="$dir/ca"
place() { case "$1" in server) echo "$dir/server server 1000" ;; api) echo "$dir/clients/api client 1001" ;; worker) echo "$dir/clients/worker client 10001" ;; operator) echo "$dir/clients/operator client 1000" ;; *) fail "unknown certificate: $1" ;; esac; }
issue() { # new files are complete before they replace the old ones
  local where base uid; read -r where base uid <<< "$(place "$1")"
  [ -f "$ca/ca.key" ] || fail "no CA key in $ca; bring it back from offline storage first"
  mkdir -p "$where"
  leaf "$1" "$ca/ca.key" "$ca/ca.crt" "$where/.key" "$where/.crt"
  chown "$uid:$uid" "$where" "$where/.key" "$where/.crt"; chmod 0500 "$where"; chmod 0400 "$where/.key" "$where/.crt"
  mv "$where/.key" "$where/$base.key"; mv "$where/.crt" "$where/$base.crt"
  echo "issued $1"
}
trust() { # publish the current trust bundle to the server and every client
  local name where base uid
  for name in "${NAMES[@]}"; do
    read -r where base uid <<< "$(place "$name")"; mkdir -p "$where"
    cat "$@" > "$where/.ca"; chown "$uid:$uid" "$where" "$where/.ca"; chmod 0500 "$where"; chmod 0400 "$where/.ca"; mv "$where/.ca" "$where/ca.crt"
  done
}
case "${1:-}" in
  init)
    [ ! -e "$ca" ] || fail "$ca already exists"
    mkdir -p "$ca"; new_ca "$ca/ca.key" "$ca/ca.crt"; trust "$ca/ca.crt"
    for name in "${NAMES[@]}"; do issue "$name"; done ;;
  issue) issue "${2:?usage: certs.sh issue <server|api|worker|operator>}" ;;
  ca-begin)
    [ ! -e "$ca/next.crt" ] && [ ! -e "$ca/previous.crt" ] || fail "a CA replacement is already in progress"
    new_ca "$ca/next.key" "$ca/next.crt"; trust "$ca/ca.crt" "$ca/next.crt"
    echo "both CAs are trusted; wait one minute for the server, restart api and worker, then run ca-switch" ;;
  ca-switch)
    [ -f "$ca/next.crt" ] || fail "run ca-begin first"
    mv "$ca/ca.crt" "$ca/previous.crt"; rm -f "$ca/ca.key"
    mv "$ca/next.key" "$ca/ca.key"; mv "$ca/next.crt" "$ca/ca.crt"
    for name in "${NAMES[@]}"; do issue "$name"; done
    echo "wait one minute for the server, restart api and worker, check them, then run ca-finish" ;;
  ca-finish)
    [ -f "$ca/previous.crt" ] || fail "run ca-switch first"
    for name in "${NAMES[@]}"; do
      read -r where base _ <<< "$(place "$name")"
      openssl verify -CAfile "$ca/ca.crt" "$where/$base.crt" >/dev/null || fail "$name is not issued by the current CA"
    done
    trust "$ca/ca.crt"; rm "$ca/previous.crt"
    echo "the server refuses the previous CA within one minute" ;;
  status)
    for name in "${NAMES[@]}"; do
      read -r where base _ <<< "$(place "$name")"
      state=current; openssl verify -CAfile "$ca/ca.crt" "$where/$base.crt" >/dev/null 2>&1 || state="not issued by the current CA"
      echo "$name: $state, $(openssl x509 -in "$where/$base.crt" -noout -enddate), trusts $(grep -c BEGIN "$where/ca.crt") CA(s)"
    done
    echo "ca: $(openssl x509 -in "$ca/ca.crt" -noout -enddate)" ;;
  *) sed -n '2,11p' "$0"; exit 2 ;;
esac
