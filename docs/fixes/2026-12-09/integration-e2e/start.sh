#!/usr/bin/env bash
# usage: start.sh auth   -> next start :3400 with .env.local (auth-on) and the GitHub mock preloaded
#        start.sh refuse -> keyless next start :3401, no ZENITH_DEMO_MODE (expected: REFUSING TO START, exit 1)
#        start.sh demo   -> keyless next start :3401 with ZENITH_DEMO_MODE=1 (file store, seeded data)
set -u
REPO=/home/user/zenith; H=$REPO/docs/fixes/2026-12-09/integration-e2e; mkdir -p $H/logs
cd $REPO
export NEXT_TELEMETRY_DISABLED=1
case "$1" in
  auth)
    export MOCK_GITHUB_LOG=$H/logs/mock-github.jsonl
    export NODE_OPTIONS="--require $H/mock-github-int.cjs"
    exec npx next start -p 3400 > $H/logs/server-auth.log 2>&1 ;;
  refuse)
    env -u ZENITH_DEMO_MODE ZENITH_DATA=$REPO/.data-e2e-demo ZENITH_STORE=file ZENITH_PLATFORM_DB=pglite ZENITH_FAST=1 \
      timeout 60 npx next start -p 3401 > $H/logs/server-keyless-refuse.log 2>&1
    code=$?; echo "EXIT CODE $code" >> $H/logs/server-keyless-refuse.log; echo "exit $code"; exit 0 ;;
  demo)
    export ZENITH_DEMO_MODE=1 ZENITH_DATA=$REPO/.data-e2e-demo ZENITH_STORE=file ZENITH_PLATFORM_DB=pglite ZENITH_FAST=1
    exec npx next start -p 3401 > $H/logs/server-keyless-demo.log 2>&1 ;;
esac
