import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';

// Accept one service-owned direct PostgreSQL secret, never input from an HTTP request.
// Pass structured connection options to Postgres.js; never pass the raw URL or its parameters.
export function connectionSettings(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > 2048 || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) return;
    // Match the raw path too: URL parsing otherwise normalizes e.g. /one/../two.
    if (!/^postgres(?:ql)?:\/\/[^/?#@]+@[a-z0-9.-]+(?::5432)?\/[A-Za-z_][A-Za-z0-9_.-]{0,62}(?:\?sslmode=verify-full)?$/.test(raw)) return;
    const url = new URL(raw);
    const host = url.hostname;
    const database = decodeURIComponent(url.pathname.slice(1));
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const identifier = /^[a-zA-Z_][a-zA-Z0-9_.-]{0,62}$/;
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !host || host.length > 253 ||
        host !== host.toLowerCase() || isIP(host) || !host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
        /^\d+$/.test(host.split('.').at(-1)) || (url.port && url.port !== '5432') ||
        (url.search && url.search !== '?sslmode=verify-full') || url.hash ||
        !identifier.test(database) || !identifier.test(user) || !password ||
        /[\u0000-\u001f\u007f]/u.test(password)) return;
    return {host, port: 5432, database, user, password};
  } catch { return undefined; }
}

const unavailable = Object.freeze({status: 503, body: Object.freeze({database: 'unavailable'})});
const limited = Object.freeze({status: 429, body: Object.freeze({database: 'try_later'})});
const matched = Object.freeze({status: 200, body: Object.freeze({database: 'matched', sample: 1})});

// This application runs no background probes. One GET permits one bounded attempt, with
// a fresh single-connection client. The returned fields never contain literal database values.
export function createSampler(raw, postgres, now = () => performance.now()) {
  const config = connectionSettings(raw);
  let busy = false, nextTime = 0;
  return async function sample() {
    // Do not let ambient libpq/Postgres.js settings select extra operations, a credential,
    // connection flags or fallback targets. The explicit secret is the sole DB input.
    if (!config || Object.keys(process.env).some(k => /^PG[A-Z_]/.test(k))) return unavailable;
    if (busy || now() < nextTime) return limited;
    busy = true;
    let sql, timer;
    try {
      sql = postgres({
        ...config, ssl: {rejectUnauthorized: true, servername: config.host, minVersion: 'TLSv1.2'},
        max: 1, max_pipeline: 1, connect_timeout: 3, idle_timeout: 1, prepare: false,
        fetch_types: false, debug: false, onnotice: () => {},
        connection: {application_name: 'zenith_readonly_example', statement_timeout: '1800ms', default_transaction_read_only: 'on'},
      });
      const query = sql.begin('read only', async tx => {
        const rows = await tx`select pg_catalog.current_database()::text = ${config.database} as database_matches,
          current_user::text = ${config.user} and session_user::text = ${config.user} as role_matches,
          pg_catalog.current_setting('transaction_read_only') = 'on' as read_only,
          exists (select 1 from pg_catalog.pg_roles where rolname = current_user
            and not (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)) as ordinary_role,
          1::int as sample`;
        return rows.length === 1 && rows[0].database_matches === true && rows[0].role_matches === true &&
          rows[0].read_only === true && rows[0].ordinary_role === true && rows[0].sample === 1;
      });
      const deadline = new Promise((_, reject) => {timer = setTimeout(() => reject(new Error('sample timed out')), 4500);});
      return await Promise.race([query, deadline]) ? matched : unavailable;
    } catch { return unavailable; }
    finally {
      clearTimeout(timer);
      try { await sql?.end({timeout: 0}); } catch { /* No raw driver details cross this boundary. */ }
      nextTime = now() + 2000;
      busy = false;
    }
  };
}
