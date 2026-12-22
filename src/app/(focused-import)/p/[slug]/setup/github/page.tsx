import type { Metadata } from "next";
import { Suspense } from "react";
import { ConnectGithub } from "@/app/(product)/p/[slug]/setup/github/connect-github";
import { GithubImportScopeFrame } from "@/components/shell/github-import-scope";
import { ErrorBoundary } from "@/components/shell/error-boundary";
import { ToastProvider } from "@/components/ui/toast";
import { requireProductPageAccess } from "@/lib/waitlist/enforcement";

export const metadata: Metadata = { title: "Connect GitHub" };

/** A separate route group is intentional: the full product and project layouts
 * subscribe to workspaces' manifests and events. Source import needs neither. */
export default async function Page({ params }: { params: Promise<{slug: string}> }) {
  await requireProductPageAccess();
  const { slug } = await params;
  return <ToastProvider><Suspense><ErrorBoundary what="GitHub source import">
    <GithubImportScopeFrame key={slug} slug={slug}><ConnectGithub/></GithubImportScopeFrame>
  </ErrorBoundary></Suspense></ToastProvider>;
}
