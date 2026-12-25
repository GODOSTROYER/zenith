#!/usr/bin/env node
/**
 * Admit (or revoke) one exact email address for the private beta, from a trusted
 * operator shell. Same database function as the /admin/waitlist control.
 *
 *   SUPABASE_DB_URL=... node scripts/ops/admit-email.mjs \
 *     --email person@example.com --operator <your Auth user ID> [--revoke] [--request-id <uuid>]
 *
 * Exit: 0 applied or already in that state, 1 failed, 2 bad arguments.
 */
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { connect, reason } from "./supabase-db.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USAGE = "Usage: node scripts/ops/admit-email.mjs --email <address> --operator <Auth user ID> [--revoke] [--request-id <uuid>]";

/** @param {string[]} argv @param {Record<string, string | undefined>} env @param {{ log(line: string): void, error(line: string): void }} [out] */
export async function main(argv = process.argv.slice(2), env = process.env, out = console) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: {
      email: { type: "string" }, operator: { type: "string" }, "request-id": { type: "string" }, revoke: { type: "boolean" },
    } }));
  } catch { out.error(USAGE); return 2; }
  const email = values.email?.trim().toLowerCase() ?? "";
  const operator = values.operator?.trim().toLowerCase() ?? "";
  const requestId = values["request-id"]?.trim().toLowerCase() ?? randomUUID();
  if (!EMAIL.test(email) || email.length > 254 || !UUID.test(operator) || !UUID.test(requestId)) { out.error(USAGE); return 2; }
  const action = values.revoke ? "revoke" : "admit";

  let sql;
  try { sql = connect(env.SUPABASE_DB_URL); }
  catch (error) { out.error(error.message); return 2; }
  try {
    const result = await sql.begin(async (tx) => {
      // The application's own role, so this proves and uses only its grants.
      await tx`set local role service_role`;
      const [row] = await tx`select public.zenith_waitlist_set_access(${action}, ${email}, ${operator}, ${requestId}) as result`;
      return row.result;
    });
    const what = action === "admit"
      ? (result.changed ? "admitted" : "was already admitted")
      : (result.changed ? "access revoked" : "was not admitted");
    out.log(`${result.email}: ${what}.${result.replayed ? " (This request had already been applied; nothing changed now.)" : ""}`);
    out.log(`Request ID: ${requestId}. Recorded operator: ${operator}.`);
    return 0;
  } catch (error) {
    out.error(`Not confirmed (database code ${reason(error)}). Check SUPABASE_DB_URL and that migration 0039 is applied, then retry with --request-id ${requestId}.`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
