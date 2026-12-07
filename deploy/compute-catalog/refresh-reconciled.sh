#!/usr/bin/env bash
# Run inside the Zenith checkout as the catalog publisher. The API mounts current read-only.
set -euo pipefail
umask 077
if [[ $# != 2 ]]; then echo 'Usage: refresh-reconciled.sh /absolute/refresh.json /absolute/publication-root' >&2; exit 64; fi
config=$1
root=$2
[[ $config = /* && $root = /* ]] || { echo 'Configuration and publication root must be absolute paths.' >&2; exit 64; }
mkdir -p -- "$root/generations"
exec 9>"$root/publish.lock"
flock -n 9 || { echo 'A production catalog refresh is already in progress.' >&2; exit 1; }
generation=$(mktemp -d -- "$root/generations/run-XXXXXXXX")
catalog=$generation/catalog.sqlite
if [[ -f "$root/current/catalog.sqlite" ]]; then
  # Preserve refresh coverage-retention checks on the staged file.
  cp --reflink=auto -- "$root/current/catalog.sqlite" "$catalog"
fi
node --import tsx scripts/cost/compute-catalog.ts refresh --config "$config" --catalog "$catalog"
status=0
node --import tsx scripts/cost/reconcile-compute.ts --config "$config" --catalog "$catalog" --out "$generation/receipt" || status=$?
# Exit 2 reports strict coverage gaps. Serve only explicit admissions when at
# least one provider matched; a blocked run preserves the last publication.
if [[ $status -ne 0 && $status -ne 2 ]]; then exit "$status"; fi
node --input-type=module - "$generation/receipt/coverage.json" <<'JS'
import { readFileSync } from "node:fs";
const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (!["partial", "verified"].includes(report.state) || report.admissions.rows < 1) process.exit(2);
JS
name=$(basename -- "$generation")
link=$root/.current-$name
ln -s -- "generations/$name" "$link"
mv -Tf -- "$link" "$root/current"
echo "Published $generation; reconciliation exit $status."
# Signal partial coverage to service monitoring even though proven rows are available.
exit "$status"
