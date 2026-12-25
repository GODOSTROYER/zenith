/**
 * A throwaway local PostgreSQL 16 with the Supabase roles stubbed and default
 * privileges like a Supabase project's, and every committed migration applied.
 * Stand-ins only: this is not a Supabase project.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const BIN = "/usr/lib/postgresql/16/bin";
export const postgresAvailable = existsSync(path.join(BIN, "initdb")) && existsSync("/usr/bin/psql");

const ROLES = `
create role service_role nologin noinherit bypassrls;
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role supabase_auth_admin nologin noinherit;
grant usage on schema public to anon, authenticated, service_role, supabase_auth_admin;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
  });
});

export interface Cluster {
  url(database: string): string;
  psql(database: string, ...args: string[]): void;
  /** Creates a database from the role stubs and migrations. */
  createDatabase(name: string, options?: { ledger?: boolean }): void;
  stop(): void;
}

export async function startCluster(): Promise<Cluster> {
  const directory = mkdtempSync(path.join(tmpdir(), "zenith-admission-pg-"));
  const root = process.getuid?.() === 0;
  // PostgreSQL refuses to run as root; hand the directory to the postgres user.
  if (root) { chmodSync(directory, 0o700); execFileSync("chown", ["postgres", directory]); }
  const run = (command: string) => root
    ? execFileSync("su", ["postgres", "-s", "/bin/sh", "-c", command], { stdio: "ignore" })
    : execFileSync("/bin/sh", ["-c", command], { stdio: "ignore" });
  const data = path.join(directory, "data");
  const port = await freePort();
  run(`${BIN}/initdb -D ${data} -U postgres -A trust --locale=C --encoding=UTF8`);
  run(`${BIN}/pg_ctl -D ${data} -l ${directory}/log -w -o "-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${directory} -c fsync=off" start`);
  const url = (database: string) => `postgresql://postgres@127.0.0.1:${port}/${database}`;
  const psql = (database: string, ...args: string[]) => {
    execFileSync("/usr/bin/psql", ["--quiet", "--set", "ON_ERROR_STOP=1", ...args, url(database)], { stdio: ["ignore", "ignore", "pipe"] });
  };
  let rolesCreated = false;
  return {
    url, psql,
    createDatabase(name, options = {}) {
      psql("postgres", "--command", `create database ${name}`);
      // Roles are cluster-wide; schema grants and default privileges are not.
      psql(name, "--command", rolesCreated ? ROLES.replace(/^create role .*$/gm, "") : ROLES);
      rolesCreated = true;
      const migrations = path.join(process.cwd(), "supabase", "migrations");
      for (const file of readdirSync(migrations).filter((entry) => entry.endsWith(".sql")).sort())
        psql(name, "--single-transaction", "--file", path.join(migrations, file));
      if (options.ledger !== false) {
        const versions = readdirSync(migrations).filter((entry) => entry.endsWith(".sql")).map((entry) => `('${entry.split("_")[0]}')`);
        psql(name, "--command", `create schema supabase_migrations; create table supabase_migrations.schema_migrations (version text primary key); insert into supabase_migrations.schema_migrations values ${versions.join(",")}`);
      }
    },
    stop() {
      try { run(`${BIN}/pg_ctl -D ${data} -m immediate -w stop`); } catch { /* already stopped */ }
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
