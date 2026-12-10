#!/usr/bin/env bash
# Run under the configured service identity inside the project checkout.
set -euo pipefail
umask 077

phase=${1:?expected tariffs or publish}
state=${STATE_DIRECTORY:?set STATE_DIRECTORY to a private local directory}
catalog=${ZENITH_COMPUTE_CATALOG_PATH:?set the active VM catalog path}
mkdir -p -- "$state"
generation=
spot_dir=
cleanup() {
  if [[ -n "$generation" && "$generation" != "$(readlink -f -- "$state/tariffs-current" || true)" ]]; then rm -rf -- "$generation"; fi
  if [[ -n "$spot_dir" ]]; then rm -rf -- "$spot_dir"; fi
}
trap cleanup EXIT
read -r -a sources <<< "${ZENITH_PRICE_SOURCES:-}"
read -r -a native <<< "${ZENITH_PRICE_OPTION_PROVIDERS:-}"
for provider in "${sources[@]}" "${native[@]}"; do
  case "$provider" in aws|gcp|azure) ;; *) echo "Unsupported price source: $provider" >&2; exit 2;; esac
done
for provider in "${native[@]}"; do
  if [[ " ${sources[*]} " != *" $provider "* ]]; then echo "Native option provider needs a tariff source: $provider" >&2; exit 2; fi
done
run() { npm run --silent "$1" -- "${@:2}"; }
current="$state/tariffs-current"
case "$phase" in
  tariffs)
    (("${#sources[@]}" > 0)) || { echo "No enabled tariff sources"; exit 0; }
    exec 9>"$state/tariffs.lock"
    flock -n 9 || { echo "Tariff refresh already running" >&2; exit 1; }
    generation=$(mktemp -d -- "$state/tariffs.XXXXXX")
    touch "$generation/.zenith-price-generation"
    for provider in "${sources[@]}"; do
      args=(sync --provider "$provider" --db "$generation/$provider.sqlite")
      case "$provider" in
        aws) service=${ZENITH_PRICE_AWS_SERVICE:-AmazonEC2} ;;
        gcp) service=${ZENITH_PRICE_GCP_SERVICE:-6F81-5844-456A}
             args+=(--gcp-project "${ZENITH_PRICE_GCP_PROJECT:?}" --gcp-token-file "${ZENITH_PRICE_GCP_TOKEN_FILE:?}") ;;
        azure) service=${ZENITH_PRICE_AZURE_SERVICE:-DZH313Z7MMC8} ;;
      esac
      if [[ "$service" != all ]]; then args+=(--service "$service"); fi
      run compute:prices "${args[@]}"
      if [[ " ${native[*]} " == *" $provider "* ]]; then
        command=compute:native-options
        if [[ "$provider" == aws ]]; then command=compute:reserved; fi
        run "$command" --db "$generation/$provider.sqlite" --catalog "$catalog" --out "$generation/$provider-options.json"
      fi
    done
    # A publisher holds the same lock while opening bindings and options.
    exec 8>"$state/generation.lock"; flock -x 8
    link="$state/.tariffs-current.$$"
    ln -s -- "$(basename -- "$generation")" "$link"
    mv -Tf -- "$link" "$current"
    keep="$generation"; generation=
    for old in "$state"/tariffs.??????; do
      if [[ "$old" != "$keep" && -d "$old" && ! -L "$old" && -f "$old/.zenith-price-generation" ]]; then rm -rf -- "$old"; fi
    done
    ;;
  publish)
    : "${ZENITH_PRICE_WORKSPACE_ID:?}" "${ZENITH_PRICE_ENVIRONMENT_ID:?}" "${ZENITH_COMPUTE_PRICE_BOOK_DIR:?}"
    exec 9>"$state/publish.lock"
    flock -n 9 || { echo "Price publication already running" >&2; exit 1; }
    args=(publish --workspace "$ZENITH_PRICE_WORKSPACE_ID" --environment "$ZENITH_PRICE_ENVIRONMENT_ID" --dir "$ZENITH_COMPUTE_PRICE_BOOK_DIR")
    if [[ -n "${ZENITH_PRICE_AWS_SPOT_REGIONS:-}" ]]; then
      spot_dir=$(mktemp -d -- "$state/spot.XXXXXX")
      run compute:spot --regions "$ZENITH_PRICE_AWS_SPOT_REGIONS" --catalog "$catalog" --out "$spot_dir/aws.json"
      args+=(--options "$spot_dir/aws.json")
    fi
    exec 8>"$state/generation.lock"; flock -s 8
    for provider in "${native[@]}"; do args+=(--options "$current/$provider-options.json"); done
    if [[ -n "${ZENITH_PRICE_BINDINGS:-}" ]]; then args+=(--bindings "$ZENITH_PRICE_BINDINGS"); fi
    if [[ -n "${ZENITH_PRICE_PRIVATE_OPTIONS:-}" ]]; then args+=(--options "$ZENITH_PRICE_PRIVATE_OPTIONS"); fi
    if [[ -n "${ZENITH_PRICE_CHARGES:-}" ]]; then args+=(--charges "$ZENITH_PRICE_CHARGES"); fi
    run compute:price-book "${args[@]}"
    ;;
  *) echo "Expected tariffs or publish" >&2; exit 2 ;;
esac
