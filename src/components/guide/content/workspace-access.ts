import { roleLabel } from "@/lib/view/roles";

/** Same real workspace-level role and access guidance in the viewer drawer, tour and explain mode. */
export const workspaceAccessGuidance =
  `Ask a workspace owner or admin for ${roleLabel("editor")} access to create projects. An admin can connect GitHub for you.`;
