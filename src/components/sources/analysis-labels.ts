/** Display labels for analysis enums on the Source page. Unknown values fall back to title case. */

const titleCase = (s: string) => s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const SERVICE_KIND: Record<string, string> = { web: "Web service", worker: "Background worker", cron: "Scheduled job", static: "Static site" };
const STRATEGY: Record<string, string> = { dockerfile: "Dockerfile", buildpack: "Buildpack (needs a Dockerfile)", static: "Static site", unknown: "Build not detected" };
const DATASTORE: Record<string, string> = {
  postgres: "PostgreSQL", redis: "Redis", object_store: "Object storage", queue: "Queue", email: "Email",
  mysql: "MySQL", mongodb: "MongoDB", rabbitmq: "RabbitMQ", kafka: "Kafka", sqlite: "SQLite",
};
const TOOL: Record<string, string> = {
  prisma: "Prisma", knex: "Knex", typeorm: "TypeORM", sequelize: "Sequelize", drizzle: "Drizzle", "node-pg-migrate": "node-pg-migrate",
  "db-migrate": "db-migrate", alembic: "Alembic", django: "Django", rails: "Rails", flyway: "Flyway", liquibase: "Liquibase", goose: "goose", "golang-migrate": "golang-migrate",
};
const LANGUAGE: Record<string, string> = { node: "Node.js", php: "PHP", dotnet: ".NET", html: "HTML" };
const CONFIDENCE: Record<string, string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

export const serviceKindLabel = (k: string) => SERVICE_KIND[k] ?? titleCase(k);
export const strategyLabel = (k: string) => STRATEGY[k] ?? titleCase(k);
export const datastoreLabel = (k: string) => DATASTORE[k] ?? titleCase(k);
export const resourceKindLabel = datastoreLabel;
export const toolLabel = (k: string) => TOOL[k] ?? titleCase(k);
export const confidenceLabel = (k: string) => CONFIDENCE[k] ?? titleCase(k);
export const appRootLabel = (root: string) => (root === "" ? "Repository root" : root);
export const languageLabel = (k: string) => LANGUAGE[k] ?? titleCase(k);
