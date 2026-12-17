import type { Metadata } from "next";
import { SettingsIndex } from "./settings-index";

export const metadata: Metadata = { title: "Settings" };

export default async function WorkspacePage({ searchParams }: {
  searchParams: Promise<{ workspace?: string | string[] }>;
}) {
  const params = await searchParams;
  const requestedWorkspaceId = typeof params.workspace === "string" ? params.workspace : undefined;
  return <SettingsIndex requestedWorkspaceId={requestedWorkspaceId} />;
}
