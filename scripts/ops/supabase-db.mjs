/**
 * The one way the operator scripts open the Supabase database. The connection
 * string is read from SUPABASE_DB_URL and is never printed, and neither are
 * driver error messages (they can contain it).
 */
import postgres from "postgres";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function connect(url) {
  if (!url) throw new Error("Set SUPABASE_DB_URL to the project's Postgres connection string (direct or session pooler).");
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("SUPABASE_DB_URL is not a valid connection URL."); }
  // TLS for any remote host unless the URL itself chooses a mode.
  const chosen = parsed.searchParams.has("sslmode") || parsed.searchParams.has("ssl");
  return postgres(url, {
    max: 1, prepare: false, connect_timeout: 10, onnotice: () => {},
    ...(chosen ? {} : { ssl: LOOPBACK.has(parsed.hostname) ? false : "require" }),
  });
}

/** A short, non-secret reason: the SQLSTATE or network code only. */
export const reason = (error) => (typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : "unknown");
