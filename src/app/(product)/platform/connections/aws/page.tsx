/** Keyless AWS setup uses the existing human-only product actions. Only non-secret launch settings are serialized. */
import { loadPage } from "../../_lib/loaders";
import { EvidenceNote, PageState } from "../../_components/page-state";
import { loadCredentialsConfig } from "@/lib/credentials/config";
import { verifyPublishedTemplate } from "@/lib/credentials/aws/template-check";
import { ScopedAwsConnectionFlow, type AwsLaunchSettings } from "./aws-flow";
export const dynamic = "force-dynamic";

/** The broker role ARN and whether a template is published are public facts (they appear in every customer's stack). */
async function launchSettings(): Promise<AwsLaunchSettings> {
  try {
    const config = loadCredentialsConfig();
    const broker = config.awsBrokerPrincipalArn ? { brokerPrincipalArn: config.awsBrokerPrincipalArn } : {};
    if (!config.awsConnectionTemplateUrl) return { ...broker, oneClickReady: false };
    // One-click is offered only when the published template's content matches the digest in its URL.
    const checked = await verifyPublishedTemplate(config.awsConnectionTemplateUrl);
    return { ...broker, oneClickReady: checked.ok, ...(checked.ok ? {} : { oneClickNotice: checked.message }) };
  } catch {
    return { oneClickReady: false };
  }
}

export default async function AwsConnectionPage() {
  const result = await loadPage(async () => null);
  if ("error" in result) return <PageState {...result} />;
  return <div className="space-y-5"><h1 className="app-page-title">Connect AWS</h1><EvidenceNote />
    <ScopedAwsConnectionFlow workspaceId={result.context.workspaceId} viewerRole={result.context.role} launch={await launchSettings()} />
  </div>;
}
