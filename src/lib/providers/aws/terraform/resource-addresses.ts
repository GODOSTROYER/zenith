import { tf } from "./naming";
import type { Manifest } from "@/lib/domain/types";
import type { ExportFile } from "@/lib/providers/types";

/** Build this from native declarations, never from invented provider resource IDs. */
export function declaredAwsAddresses(manifest: Manifest, files: ExportFile[]): Record<string, string> {
  const declared = new Set(files.filter(file => file.path.endsWith(".tf")).flatMap(file =>
    [...file.content.matchAll(/^resource "([a-zA-Z0-9_]+)" "([a-zA-Z0-9_]+)" \{/gm)].map((match) => `${match[1]}.${match[2]}`)));
  const services = manifest.services.filter(node => node.ownership === "managed");
  const resources = manifest.resources.filter(node => node.ownership === "managed");
  const resourceType = { postgres: "aws_db_instance", redis: "aws_elasticache_cluster", object_store: "aws_s3_bucket", queue: "aws_sqs_queue", email: "aws_ses_domain_identity" };
  const candidates: [string, string][] = [
    ...services.map((node): [string, string] => [
      node.id,
      node.kind === "static" ? `aws_s3_bucket.site_${tf(node.name)}` :
        node.kind === "cron" ? `aws_cloudwatch_event_rule.${tf(node.name)}` : `aws_ecs_service.${tf(node.name)}`,
    ]),
    ...resources.filter(node => node.kind !== "email" || resources.filter(row => row.kind === "email").length === 1)
      .map((node): [string, string] => [node.id, `${resourceType[node.kind]}.${node.kind === "email" ? "main" : tf(node.name)}`]),
  ];
  const counts = new Map<string, number>();
  for (const [, address] of candidates) counts.set(address, (counts.get(address) ?? 0) + 1);
  return Object.fromEntries(candidates.filter(([, address]) => declared.has(address) && counts.get(address) === 1));
}
