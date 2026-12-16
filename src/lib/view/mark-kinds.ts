/**
 * The vocabulary of marks the design draws, as data.
 *
 * Defined here (in `lib`) rather than in `src/components/marks/` so that the
 * pure selectors can name a mark without importing a component: `lib` never
 * imports `components`. The mark components import these types and re-export
 * them, so a screen can take either path.
 */

/** Brand marks: drawn from a static asset under `/public/marks`. */
export const BRAND_SERVICE_MARKS = [
  "nextjs",
  "nodejs",
  "python",
  "postgres",
  "redis",
  "mongodb",
  "mysql",
  "supabase",
  "github",
  "docker",
  "object-storage",
] as const;
export type BrandServiceMarkKind = (typeof BRAND_SERVICE_MARKS)[number];

/** Generic glyphs (interface icons) for kinds without a brand. */
export const GENERIC_SERVICE_MARKS = [
  "web",
  "api",
  "static",
  "worker",
  "cron",
  "queue",
  "email",
  "volume",
  "external-database",
  "unknown",
] as const;
export type GenericServiceMarkKind = (typeof GENERIC_SERVICE_MARKS)[number];

/** Every mark `ServiceMark` can draw. Brand marks first, then generic glyphs. */
export const SERVICE_MARK_KINDS = [...BRAND_SERVICE_MARKS, ...GENERIC_SERVICE_MARKS] as const;
export type ServiceMarkKind = BrandServiceMarkKind | GenericServiceMarkKind;

export const isBrandServiceMark = (kind: ServiceMarkKind): kind is BrandServiceMarkKind =>
  (BRAND_SERVICE_MARKS as readonly string[]).includes(kind);

/** Human name of each mark — the accessible name a caller usually wants. */
export const SERVICE_MARK_NAME: Record<ServiceMarkKind, string> = {
  nextjs: "Next.js",
  nodejs: "Node.js",
  python: "Python",
  postgres: "PostgreSQL",
  redis: "Redis",
  mongodb: "MongoDB",
  mysql: "MySQL",
  supabase: "Supabase",
  github: "GitHub",
  docker: "Docker",
  "object-storage": "Object storage",
  web: "Web service",
  api: "API service",
  static: "Static site",
  worker: "Background worker",
  cron: "Scheduled job",
  queue: "Queue",
  email: "Email",
  volume: "Volume",
  "external-database": "External database",
  unknown: "Service",
};

/** Every provider `ProviderMark` can draw. */
export const PROVIDER_MARK_KINDS = [
  "zenith",
  "aws",
  "gcp",
  "azure",
  "oracle",
  "kubernetes",
  "localstack",
  "sandbox",
] as const;
export type ProviderMarkKind = (typeof PROVIDER_MARK_KINDS)[number];

export const PROVIDER_MARK_NAME: Record<ProviderMarkKind, string> = {
  zenith: "Zenith",
  aws: "AWS",
  gcp: "Google Cloud",
  azure: "Azure",
  oracle: "Oracle Cloud",
  kubernetes: "Kubernetes",
  localstack: "LocalStack",
  sandbox: "Sandbox",
};

/**
 * A provider id as the backend spells it — `ProviderId` (`domain/types.ts`),
 * `ConcreteProvider` (`resources/manifest-v2.ts`, which says `oci`), or
 * `EnvironmentTarget.provider` (free text) — to the mark that draws it.
 * Unknown ids return `null`: the caller shows the name as text, never a guess.
 */
export function providerMarkFor(provider: string | null | undefined): ProviderMarkKind | null {
  const id = (provider ?? "").trim().toLowerCase();
  if ((PROVIDER_MARK_KINDS as readonly string[]).includes(id)) return id as ProviderMarkKind;
  if (id === "oci" || id === "oracle-cloud") return "oracle";
  if (id === "google" || id === "google-cloud" || id === "googlecloud") return "gcp";
  if (id === "k8s") return "kubernetes";
  return null;
}
