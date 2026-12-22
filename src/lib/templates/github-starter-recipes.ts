/** First-party guidance for a repository the user already owns. This catalog
 * is not an inspection result, build recipe, release manifest or connector. */
import type { ExternalConnectionProfile } from "@/lib/beta/external-connections/families";
import { GITHUB_PROJECT_IMPORT_HREF } from "@/lib/view/setup-github";

export const GITHUB_STARTER_GUIDES_HREF = "/samples/starters";
export const starterImportHandoff = {
  href: GITHUB_PROJECT_IMPORT_HREF,
  source: "existing-github-app-repository",
  intendedProcess: "one-http-service",
  step: "review-before-adding-to-draft",
} as const;

type PgProfile = Extract<ExternalConnectionProfile, "postgres-direct" | "postgres-session-pooler">;
type DataDependency =
  | { readonly kind: "none-in-this-guide" }
  | { readonly kind: "existing-postgresql"; readonly owner: "customer"; readonly profilesToQualify: readonly PgProfile[] };
const pg: DataDependency = { kind: "existing-postgresql", owner: "customer", profilesToQualify: ["postgres-direct", "postgres-session-pooler"] };
const directPg: DataDependency = { kind: "existing-postgresql", owner: "customer", profilesToQualify: ["postgres-direct"] };
const noDb: DataDependency = { kind: "none-in-this-guide" };

export const starterGuideIds = ["express-postgres", "fastapi", "vite-react", "django-postgres", "nextjs-prisma"] as const;
export type StarterGuideId = typeof starterGuideIds[number];

type Guide = {
  readonly title: string;
  readonly shape: string;
  /** Illustrative repo-relative layout only. An existing attachment can have a
   * different context; only the selected commit and inspected bytes matter. */
  readonly exampleLayout: {readonly root:string; readonly dockerfile:string; readonly context:string};
  readonly data: DataDependency;
  /** Optional source included in the Zenith checkout; never a repo grant or import target. */
  readonly sourceExample?: {readonly folder:`examples/github/${string}`; readonly draftVariables:readonly ("NODE_ENV=production"|"PORT=8080")[]; readonly versionedSecret:"DATABASE_URL"|"POSTGRES_URL"};
  readonly buildCheck: string;
  readonly runtimeCheck: string;
  readonly limit: "separate-qualification" | "static-alone-not-supported" | "detected-migrations-held";
};
const definitions = {
  "express-postgres": {
    title: "Express + PostgreSQL", shape: "A read-only API example for an existing PostgreSQL database.",
    exampleLayout: { root: ".", dockerfile: "Dockerfile", context: "." }, data: directPg,
    sourceExample: { folder: "examples/github/express-postgres", draftVariables: ["NODE_ENV=production", "PORT=8080"], versionedSecret: "DATABASE_URL" },
    buildCheck: "The Dockerfile pins Node 22 Alpine. The approved build mirror must supply this base and the lockfile dependencies, including Express 5.3.0 and Postgres.js 3.4.7.",
    runtimeCheck: "On port 8080, /healthz only checks the process. Keep /db/sample private or behind authentication. Its fixed read-only identity query does not prove access to application tables.",
    limit: "separate-qualification",
  },
  fastapi: {
    title: "FastAPI", shape: "A Python JSON API with one web process.",
    exampleLayout: { root: "backend", dockerfile: "backend/Dockerfile", context: "." }, data: noDb,
    buildCheck: "Lock Python dependencies and run the ASGI app without development reload.",
    runtimeCheck: "Listen on the configured container port. Check liveness, readiness and graceful shutdown; no background worker is part of this guide.",
    limit: "separate-qualification",
  },
  "vite-react": {
    title: "Vite + React", shape: "A browser app served by one HTTP container, not a CDN.",
    exampleLayout: { root: "frontend", dockerfile: "frontend/Dockerfile", context: "." }, data: noDb,
    buildCheck: "Build the production assets into dist, then serve them from a production HTTP process. Never bundle secrets into client code.",
    runtimeCheck: "Check a direct visit to a client-side route, a missing asset and the health path. Do not use the development or preview server in production.",
    limit: "static-alone-not-supported",
  },
  "django-postgres": {
    title: "Django + PostgreSQL", shape: "A Django web service with packaged static assets and an existing database.",
    exampleLayout: { root: "backend", dockerfile: "backend/Dockerfile", context: "." }, data: pg,
    buildCheck: "Package the static files and run a production WSGI or ASGI server. This guide does not include user uploads or a worker.",
    runtimeCheck: "Keep the Django signing key in a runtime secret. Review database changes with the database owner; do not run migrations on app startup.",
    limit: "detected-migrations-held",
  },
  "nextjs-prisma": {
    title: "Next.js + Prisma", shape: "A server-rendered app that reads an existing PostgreSQL database at request time.",
    exampleLayout: { root: "apps/web", dockerfile: "apps/web/Dockerfile", context: "." }, data: pg,
    buildCheck: "Generate the Prisma client for the container from the pinned schema. Keep production database credentials out of the build and the browser.",
    runtimeCheck: "Check the server route, its assets and a database read. A separate migration identity, not the web service, should change the schema.",
    limit: "detected-migrations-held",
  },
} as const satisfies Readonly<Record<StarterGuideId, Guide>>;

export function githubStarterGuide(id: StarterGuideId): Guide {
  return definitions[id];
}

export const starterLimitCopy: Readonly<Record<Guide["limit"],string>> = {
  "separate-qualification": "A draft is not a tested release. The actual source, build inputs and hosting target still need verification.",
  "static-alone-not-supported": "A static-only result cannot be added by this GitHub flow. It must identify one Dockerfile-backed web service in the selected folder.",
  "detected-migrations-held": "The beta blocks release when inspection finds a migration in this app, even if its database exists. Import never runs migrations; rolling back app code does not restore database data.",
};
