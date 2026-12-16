import type { Metadata } from "next";
import { SetupDeployScreen } from "./setup-deploy-screen";

export const metadata: Metadata = { title: "Deploying service" };

/** 04c Deploy first service · 04d First service live · 04e First deployment stopped — one route, by status. */
export default async function Page({ params }: { params: Promise<{ slug: string; deploymentId: string }> }) {
  const { deploymentId } = await params;
  return <SetupDeployScreen deploymentId={decodeURIComponent(deploymentId)} />;
}
