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
echo "Staging catalog and reconciliation in $generation."
# Retention compares against the last publication. On the first upgrade only,
# seed from the legacy worker's atomically published SQLite file.
previous=
if [[ -e "$root/current" || -L "$root/current" ]]; then
  previous=$root/current/catalog.sqlite
elif [[ -e "$root/catalog.sqlite" || -L "$root/catalog.sqlite" ]]; then
  previous=$root/catalog.sqlite
fi
if [[ -n "$previous" ]]; then
  [[ -f "$previous" && ! -L "$previous" ]] || { echo "Invalid previous catalog: $previous" >&2; exit 1; }
  cp --reflink=auto -- "$previous" "$catalog"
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
