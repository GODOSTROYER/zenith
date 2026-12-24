/** Keyless AWS setup uses the existing human-only product actions. Only non-secret launch settings are serialized. */
import { loadPage } from "../../_lib/loaders";
import { PageState } from "../../_components/page-state";
import { PlatformPage } from "../../_components/platform-page";
import { loadCredentialsConfig } from "@/lib/credentials/config";
import { verifyPublishedTemplate } from "@/lib/credentials/aws/template-check";
import { AwsConnectionFlow, type AwsLaunchSettings } from "./aws-flow";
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
  const header = { back: { href: "/platform/connections", label: "Cloud connections" }, title: "Connect AWS", meta: "Set up keyless access to your AWS account." };
  if ("error" in result) return <PlatformPage {...header}><PageState {...result} /></PlatformPage>;
  return <PlatformPage {...header} evidence>
    <AwsConnectionFlow workspaceId={result.context.workspaceId} viewerRole={result.context.role} launch={await launchSettings()} />
  </PlatformPage>;
}
