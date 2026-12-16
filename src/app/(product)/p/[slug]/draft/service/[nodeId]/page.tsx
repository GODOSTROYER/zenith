import type { Metadata } from "next";
import { EditServiceScreen } from "./edit-service-screen";

export const metadata: Metadata = { title: "Edit service" };

/** 48 Release draft, state 2 — size and removal for one node of the draft. */
export default async function Page({ params }: { params: Promise<{ nodeId: string }> }) {
  const { nodeId } = await params;
  return <EditServiceScreen nodeId={decodeURIComponent(nodeId)} />;
}
