# usage: source env.sh <master|pr74>
S=/tmp/claude-0/s/500616193422/scratchpad/e2e
export ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite
export NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY= NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
export ZENITH_DATA=$S/data-$1
export NEXT_TELEMETRY_DISABLED=1
# auth mode (fake local GoTrue on :54399) when ZE2E_AUTH=1
if [ "${ZE2E_AUTH:-0}" = 1 ]; then
  export NEXT_PUBLIC_SUPABASE_URL=http://localhost:54399 NEXT_PUBLIC_SUPABASE_ANON_KEY=fake-local-anon-key NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fake-local-anon-key
  export ZENITH_DATA=$S/data-$1-auth
fi
