/**
 * First-service stubs — slice S3 (04 First service).
 *
 * GitHub import, managed PostgreSQL and Docker image all map to existing
 * actions (`system.addService`, `system.addResource`). Only the "Connect
 * Supabase" row has no one-step path.
 */
import { writeStub } from "./define";

export interface ExternalDatabaseInput {
  provider: "supabase" | "postgres";
  /** resource name in the manifest ("supabase") */
  name: string;
  /** the connection string; stored only in the secret store, never in the manifest */
  connectionString: string;
}

const connectExternalDatabase = writeStub<[projectId: string, input: ExternalDatabaseInput]>({
  id: "firstService.connectExternalDatabase",
  kind: "write",
  summary:
    "In one plan-first step, add an external PostgreSQL resource (`system.addResource` kind postgres, ownership external, externalRef = provider) and store its connection string as a secret (`system.setSecret`), returning { resourceId, secretRef }. Zenith never manages the database. Composable from the two existing actions; Supabase has no dedicated kind.",
  screens: ["04"],
  replaceWith: "system.addResource (ownership external) + system.setSecret (src/lib/actions/defs/system/{resources,secrets}.ts)",
  label: "Connecting Supabase in one step isn't available yet — add an external PostgreSQL database instead",
});

export const firstService = { connectExternalDatabase } as const;
