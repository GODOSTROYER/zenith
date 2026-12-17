import type { Metadata } from "next";
import { DeploymentPage } from "./deployment-page";

export const metadata: Metadata = { title: "Deployment details" };

export default async function Page({ params }: { params: Promise<{ deploymentId: string }> }) {
  const { deploymentId } = await params;
  return <DeploymentPage key={deploymentId} deploymentId={deploymentId} />;
}
