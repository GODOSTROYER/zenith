/**
 * The part of supabase-js the product store uses, answered by real SQL. Row
 * reads, inserts and upserts become one statement each; an RPC calls the real
 * function. No network, no PostgREST: privileges and HTTP mapping are not proven here.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type SqlQuery = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
const quoted = (value: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error(`Unexpected identifier in fixture: ${value}`);
  return `"${value}"`;
};
const bindable = (value: unknown): unknown => (value !== null && typeof value === "object" ? JSON.stringify(value) : value);
const failure = (error: unknown) => ({ data: null, error: { code: (error as { code?: string }).code ?? "XX000", message: (error as Error).message } });
type Rows = Record<string, unknown> | Record<string, unknown>[];
interface Answer { data: unknown; error: unknown }

export function productSqlClient(sql: SqlQuery, onRpc?: (fn: string, args: Record<string, unknown>) => void): SupabaseClient {
  const from = (table: string) => {
    const where: string[] = [];
    const params: unknown[] = [];
    let order = "";
    let limit = "";
    let write: { rows: Record<string, unknown>[]; conflict?: string } | undefined;
    const run = async (): Promise<Answer> => {
      try {
        if (!write) {
          const condition = where.length ? ` where ${where.join(" and ")}` : "";
          return { data: await sql(`select * from public.${quoted(table)}${condition}${order}${limit}`, params), error: null };
        }
        for (const row of write.rows) {
          const columns = Object.keys(row);
          const slots = columns.map((_, i) => `$${i + 1}`).join(", ");
          const set = columns.map((c) => `${quoted(c)} = excluded.${quoted(c)}`).join(", ");
          const conflict = write.conflict ? ` on conflict (${quoted(write.conflict)}) do update set ${set}` : "";
          await sql(`insert into public.${quoted(table)} (${columns.map(quoted).join(", ")}) values (${slots})${conflict}`, columns.map((c) => bindable(row[c])));
        }
        return { data: null, error: null };
      } catch (error) {
        return failure(error);
      }
    };
    const filter = (value: unknown, clause: (slot: string) => string) => {
      params.push(value);
      where.push(clause(`$${params.length}`));
      return query;
    };
    const query = {
      select: () => query,
      in: (column: string, values: string[]) => filter(values, (slot) => `${quoted(column)} = any(${slot}::text[])`),
      eq: (column: string, value: unknown) => filter(value, (slot) => `${quoted(column)} = ${slot}`),
      order: (column: string, options?: { ascending?: boolean }) => {
        order = ` order by ${quoted(column)}${options?.ascending === false ? " desc" : ""}`;
        return query;
      },
      limit: (n: number) => {
        limit = ` limit ${Number(n)}`;
        return query;
      },
      abortSignal: () => query,
      insert: (rows: Rows) => {
        write = { rows: [rows].flat() };
        return query;
      },
      upsert: (rows: Rows, options: { onConflict: string }) => {
        write = { rows: [rows].flat(), conflict: options.onConflict };
        return query;
      },
      maybeSingle: async () => {
        const { data, error } = await run();
        return { data: (data as unknown[] | null)?.[0] ?? null, error };
      },
      then: (resolve: (value: Answer) => unknown, reject?: (error: unknown) => unknown) => run().then(resolve, reject),
    };
    return query;
  };
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<Answer> => {
    onRpc?.(fn, args);
    const keys = Object.keys(args);
    const call = keys.map((k, i) => `${quoted(k)} => $${i + 1}::text::jsonb`).join(", ");
    try {
      const rows = await sql(`select public.${quoted(fn)}(${call}) as result`, keys.map((k) => JSON.stringify(args[k])));
      return { data: rows[0]?.result ?? null, error: null };
    } catch (error) {
      return failure(error);
    }
  };
  return { from, rpc } as unknown as SupabaseClient;
}
