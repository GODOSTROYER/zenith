/**
 * Members stubs — slice S2 (30 Team & access).
 *
 * Members, roles, invites, removal and ownership transfer are real
 * (`GET /api/workspace/sharing`). Activity time is not recorded anywhere.
 */
import { readStub } from "./define";
import { EXAMPLE_NOW, minutesAgo, nameKey, seeded } from "./example";
import type { MemberRef } from "./shared";

/** member id → ISO time of their latest activity, or null when never seen */
export type LastActive = Record<string, string | null>;

/** The design's "Now / 8 min ago / 12 min ago / Yesterday" (30). */
const DESIGN_MINUTES: Record<string, number> = { arnavb: 0, leahchen: 8, mayarao: 12, samlee: 1440 };

const lastActive = readStub(
  {
    id: "members.lastActive",
    kind: "read",
    summary:
      "Latest activity time per workspace member. Derivable from the newest audit event per `actor.id` (readAuditPageAsync({ workspaceId })) or from session last-seen; null for members with no recorded activity.",
    screens: ["30"],
    replaceWith: "audit store readAuditPageAsync({ workspaceId }) (src/lib/db/store.ts), latest event per actor",
    label: "Last active isn't tracked yet",
  },
  (workspaceId: string, opts: { members: MemberRef[]; now?: string }): LastActive =>
    Object.fromEntries(
      opts.members.map((m) => {
        const minutes = DESIGN_MINUTES[nameKey(m.name)] ?? seeded("members.lastActive", workspaceId, m.id).int(3, 4000);
        return [m.id, minutesAgo(opts.now ?? EXAMPLE_NOW, minutes)];
      })
    )
);

export const members = { lastActive } as const;
