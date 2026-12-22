/**
 * Read-only catalog copy. Recipe IDs describe a customer's intended connection, not a live binding.
 * Nothing in this module accepts provider credentials/hosts, tests a connection, or authorizes a release.
 * Eligibility belongs to the native source/configuration/secret/target checks, never to these labels.
 */
import type { ExternalConnectionFamily, ExternalConnectionProfile } from "@/lib/beta/external-connections/families";

export type ExternalRecipeId = Exclude<ExternalConnectionProfile, "other">;
export type ExternalRecipeAvailability = "requires-qualification" | "not-supported-for-release";
export type ExternalRecipeStatusLabel = "Requires qualification" | "Not supported for release";
type RecipeDefinition = {
  readonly family: ExternalConnectionFamily;
  readonly title: string;
  readonly availability: ExternalRecipeAvailability;
  readonly requirements: readonly [string, ...string[]];
  readonly scopeNote: string;
};
export type ExternalConnectionRecipe = RecipeDefinition & { readonly id: ExternalRecipeId };
export type ExternalRecipePresentation = ExternalConnectionRecipe & {
  readonly source: "External service" | "Storage requirement";
  readonly statusLabel: ExternalRecipeStatusLabel;
};

const qualification = "requires-qualification" as const;
const unavailable = "not-supported-for-release" as const;
const definitions = {
  "postgres-direct": {
    family: "postgres", title: "PostgreSQL · direct", availability: qualification,
    requirements: [
      "A provider-issued direct endpoint on port 5432. TLS must verify the hostname against the provider’s trusted certificate chain.",
      "A least-privilege app login, stored as a versioned DATABASE_URL or POSTGRES_URL secret.",
      "Current secret-delivery and network-policy reviews for this environment and source.",
    ],
    scopeNote: "Zenith does not create, migrate or back up this database.",
  },
  "postgres-session-pooler": {
    family: "postgres", title: "PostgreSQL · session pooler", availability: qualification,
    requirements: [
      "A provider-issued session pooler on port 5432. TLS must verify the pooler hostname against the provider’s trusted certificate chain.",
      "Use its specific hostname and app login in a versioned DATABASE_URL or POSTGRES_URL secret.",
      "Qualify this pooler endpoint for the selected environment and source.",
    ],
    scopeNote: "A matching port alone does not establish compatibility or connectivity.",
  },
  "postgres-transaction-pooler": {
    family: "postgres", title: "PostgreSQL · transaction pooler", availability: unavailable,
    requirements: [
      "This recipe uses transaction mode on port 6543. The release profile only accepts port 5432.",
      "If your app supports another mode, obtain a separate direct or session endpoint from the provider.",
    ],
    scopeNote: "Changing the port in a connection string does not change its pooling mode.",
  },
  "supabase-auth": {
    family: "supabase-auth", title: "Supabase Auth", availability: qualification,
    requirements: [
      "A separately qualified HTTPS gateway on port 443, restricted to one Supabase project. The project URL alone is not enough.",
      "A publishable key or legacy anon key in a versioned runtime binding. Never use a service-role key.",
      "Use only password sign-in, session or user reads, token refresh, and sign-out.",
    ],
    scopeNote: "No bundled browser values, sign-up, social login, admin API, database, Storage or Realtime are provided by this recipe.",
  },
  "redis-valkey": {
    family: "redis", title: "Redis or Valkey", availability: unavailable,
    requirements: [
      "Identify the cache, its TLS endpoint, and the app’s least-privilege account.",
      "Plan how cached data may expire and how credentials will rotate.",
    ],
    scopeNote: "The AWS release profile does not supply a Redis or Valkey connection.",
  },
  mysql: {
    family: "mysql", title: "MySQL", availability: unavailable,
    requirements: [
      "Identify the database, TLS requirements and application-specific login.",
      "Keep schema migration and backup ownership with the database operator.",
    ],
    scopeNote: "A MySQL connection cannot use the PostgreSQL release profile.",
  },
  "mongodb-atlas": {
    family: "mongodb", title: "MongoDB Atlas", availability: unavailable,
    requirements: [
      "Identify the Atlas cluster, application database and least-privilege database user.",
      "Plan private access or a narrowly scoped network allowlist.",
    ],
    scopeNote: "Atlas topology, DNS discovery and database access are not qualified for this release.",
  },
  s3: {
    family: "object-store", title: "Amazon S3", availability: unavailable,
    requirements: [
      "Identify the existing bucket, region and permitted object prefix.",
      "Plan a narrowly scoped workload role. Do not supply long-lived AWS access keys.",
    ],
    scopeNote: "Connecting an AWS account for hosting does not grant the app access to a bucket.",
  },
  queue: {
    family: "queue", title: "External message queue", availability: unavailable,
    requirements: [
      "Identify the queue, message lifetime and producer or consumer role.",
      "Plan retries, duplicate handling and dead-letter ownership.",
    ],
    scopeNote: "No queue, consumer process or delivery permission is supplied.",
  },
  "external-oauth-http": {
    family: "http-api", title: "External OAuth or HTTP API", availability: unavailable,
    requirements: [
      "Identify the specific provider, approved origin, and permissions the app actually needs.",
      "For OAuth, identify the exact callback and who can revoke the application grant.",
    ],
    scopeNote: "A provider guide is not authorization for arbitrary outbound HTTP or a custom proxy.",
  },
  smtp: {
    family: "email", title: "External email delivery", availability: unavailable,
    requirements: [
      "Identify the mail provider, verified sender and permitted recipients.",
      "Plan a limited sending credential and a delivery-failure contact.",
    ],
    scopeNote: "Zenith does not configure SMTP or verify email delivery for this release.",
  },
  "local-volume": {
    family: "local-volume", title: "Persistent volume", availability: unavailable,
    requirements: [
      "Identify the mount path, expected capacity and backup ownership.",
      "Check whether the application can run without durable local files.",
    ],
    scopeNote: "A volume is a storage requirement, not a hosted connector. No mount is created.",
  },
} as const satisfies Readonly<Record<ExternalRecipeId, RecipeDefinition>>;

const ids = Object.keys(definitions) as ExternalRecipeId[];
export const externalConnectionRecipes: readonly ExternalConnectionRecipe[] = Object.freeze(
  ids.map(id => Object.freeze({ id, ...definitions[id], requirements: Object.freeze(definitions[id].requirements) })),
);
const byId: ReadonlyMap<string, ExternalConnectionRecipe> = new Map(externalConnectionRecipes.map(r => [r.id, r]));

/** Exact catalog lookup. Do not infer a provider, parse a DSN, or echo unknown input. */
export function externalConnectionRecipe(id: unknown): ExternalConnectionRecipe | undefined {
  return typeof id === "string" ? byId.get(id) : undefined;
}

/** Some families have several incompatible profiles; deliberately return all candidate recipes, not a default. */
export function externalRecipesForFamily(family: unknown): readonly ExternalConnectionRecipe[] {
  return Object.freeze(externalConnectionRecipes.filter(r => r.family === family));
}

export function externalRecipePresentation(id: unknown): ExternalRecipePresentation | undefined {
  const recipe = externalConnectionRecipe(id);
  if (!recipe) return undefined;
  return Object.freeze({
    ...recipe,
    source: recipe.id === "local-volume" ? "Storage requirement" : "External service",
    statusLabel: recipe.availability === qualification ? "Requires qualification" : "Not supported for release",
  });
}
