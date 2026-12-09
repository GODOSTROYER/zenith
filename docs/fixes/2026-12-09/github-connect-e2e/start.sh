#!/usr/bin/env bash
# usage: start.sh <noapp|app>
set -e
S=/tmp/claude-0/s/218918631836/scratchpad/e2e
source $S/env.sh
unset ZENITH_GITHUB_APP_ID ZENITH_GITHUB_APP_PRIVATE_KEY_FILE ZENITH_GITHUB_APP_CLIENT_ID ZENITH_GITHUB_APP_CLIENT_SECRET_FILE ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE
if [ "$1" = app ]; then
  export ZENITH_GITHUB_APP_ID=12345 ZENITH_GITHUB_APP_PRIVATE_KEY_FILE=$S/secrets/app-key.pem ZENITH_GITHUB_APP_CLIENT_ID=Iv1.fake
  export ZENITH_GITHUB_APP_CLIENT_SECRET_FILE=$S/secrets/client-secret ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE=$S/secrets/webhook-secret
fi
export MOCK_GITHUB_LOG=$S/logs/mock-$1.jsonl MOCK_GITHUB_STATE=$S/mock-state.json MOCK_GITHUB_TARBALL=$S/fixture.tar.gz
export NODE_OPTIONS="--require $S/mock-github.cjs"
cd /home/user/zenith
exec npx next start -p 3401 > $S/logs/server-$1.log 2>&1
