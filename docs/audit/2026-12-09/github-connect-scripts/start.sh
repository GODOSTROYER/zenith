#!/usr/bin/env bash
# usage: start.sh <master|pr74> <noapp|app>
set -e
S=/tmp/claude-0/s/500616193422/scratchpad/e2e
label=$1; phase=$2
if [ "$label" = master ]; then dir=/home/user/zenith; port=3401; else dir=/home/user/pr74-head; port=3402; fi
source $S/env.sh $label
unset ZENITH_GITHUB_APP_ID ZENITH_GITHUB_APP_PRIVATE_KEY_FILE ZENITH_GITHUB_APP_CLIENT_ID ZENITH_GITHUB_APP_CLIENT_SECRET_FILE ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE
if [ "$phase" = app ]; then
  export ZENITH_GITHUB_APP_ID=12345
  export ZENITH_GITHUB_APP_PRIVATE_KEY_FILE=$S/secrets/app-key.pem
  export ZENITH_GITHUB_APP_CLIENT_ID=Iv1.fake
  export ZENITH_GITHUB_APP_CLIENT_SECRET_FILE=$S/secrets/client-secret
  export ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE=$S/secrets/webhook-secret
  export MOCK_GITHUB_LOG=$S/logs/mock-$label.jsonl
  export NODE_OPTIONS="--require $S/mock-github.cjs"
fi
cd $dir
exec npx next start -p $port > $S/logs/server-$label-$phase.log 2>&1
