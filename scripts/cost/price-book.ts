import { publishAccountPrices } from "./account-prices";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { canonicalPath } from "../../src/lib/compute-catalog/paths";
import { ChargeSchema, OptionSchema, PriceBookSchema, priceBookPath } from "../../src/lib/compute-catalog/price-book";
import { readBoundedJson } from "../../src/lib/compute-catalog/store";
import { bindCharges } from "./service-prices/bind";

const MAX_BYTES = 128 * 1024 * 1024;
export async function publishPriceBook(args: string[]) {
  if (args[0] === "publish-account") return publishAccountPrices(args.slice(1));
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: {
    workspace: { type: "string" }, environment: { type: "string" }, dir: { type: "string" },
    options: { type: "string", multiple: true }, charges: { type: "string", multiple: true },
    bindings: { type: "string", multiple: true },
  } });
  if (positionals.length !== 1 || positionals[0] !== "publish" || !v.workspace || !v.environment || !v.dir || !(v.options?.length || v.charges?.length || v.bindings?.length)) {
    throw Error("Use publish --workspace ID --environment ID --dir PATH with one or more --options, --charges, or --bindings JSON paths.");
  }
  const book = PriceBookSchema.parse({ version: 1, workspaceId: v.workspace, environmentId: v.environment, options: [], charges: [] });
  const file = priceBookPath(v.dir, book.workspaceId, book.environmentId);
  const destination = await canonicalPath(file);
  async function checkInput(path: string) {
    if (await canonicalPath(path) === destination) throw Error("Price book output must be separate from all input files.");
  }
  for (const path of [...v.options ?? [], ...v.charges ?? [], ...v.bindings ?? []]) await checkInput(path);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + "." + randomUUID() + ".tmp";
  const lock = new DatabaseSync(file + ".lock.sqlite");
  let bytes = Buffer.byteLength(JSON.stringify(book));
  function append<T>(collection: T[], rows: T[], max: number) {
    if (collection.length + rows.length > max) throw Error("Price book exceeds the maximum number of rows.");
    for (const row of rows) {
      bytes += Buffer.byteLength(JSON.stringify(row)) + (collection.length ? 1 : 0);
      if (bytes > MAX_BYTES) throw Error("Price book exceeds the reader size limit.");
      collection.push(row);
    }
  }
  try {
    // A single active publisher assembles a complete book for this environment.
    // The OS releases the SQLite write lock if the process terminates.
    lock.exec("BEGIN IMMEDIATE");
    for (const path of v.options ?? []) {
      const rows = z.array(OptionSchema).max(500_000 - book.options.length).parse(await readBoundedJson(path, MAX_BYTES));
      append(book.options, rows, 500_000);
    }
    for (const path of v.charges ?? []) {
      const rows = z.array(ChargeSchema).max(100_000 - book.charges.length).parse(await readBoundedJson(path, MAX_BYTES));
      append(book.charges, rows, 100_000);
    }
    for (const path of v.bindings ?? []) {
      const bindings = await readBoundedJson(path, 4 * 1024 * 1024);
      if (Array.isArray(bindings)) {
        const databases = new Set(bindings.map(row => row?.db).filter((db): db is string => typeof db === "string"));
        for (const db of databases) await checkInput(db);
      }
      append(book.charges, bindCharges(bindings), 100_000);
    }
    // Cross-fragment uniqueness and validity windows are checked before publication.
    PriceBookSchema.parse(book);
    await writeFile(tmp, JSON.stringify(book), { mode: 0o600, flag: "wx" });
    await rename(tmp, file);
    return { file, options: book.options.length, charges: book.charges.length };
  } finally { lock.close(); await rm(tmp, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  publishPriceBook(process.argv.slice(2)).then(status => console.log(JSON.stringify(status))).catch(error => {
    console.error(error instanceof Error ? error.message : "Price book publication failed.");
    process.exitCode = 1;
  });
}
