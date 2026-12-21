#!/usr/bin/env bash
# Run on the intended audience worker, with its operator-owned config and environment already installed.
set -euo pipefail
if [[ $# != 1 || ! $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$ ]]; then
  echo "Usage: sudo deploy/compute-latency/install.sh INSTANCE" >&2
  exit 2
fi
instance=$1
config="/etc/zenith/compute-latency/$instance.json"
test -r "/etc/zenith/compute-latency/$instance.env"
cd /opt/zenith
# Validate the destination inventory and the host identity before enabling any unit.
systemd-run --quiet --wait --pipe --collect --property=User=zenith --property=WorkingDirectory=/opt/zenith \
  --property="EnvironmentFile=/etc/zenith/compute-latency/$instance.env" \
  /usr/bin/env node --import tsx scripts/cost/compute-latency.ts check --config "$config"
install -m 0644 deploy/compute-latency/zenith-compute-latency@.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now "zenith-compute-latency@$instance.timer"
systemctl start "zenith-compute-latency@$instance.service"
