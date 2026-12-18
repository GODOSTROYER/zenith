/**
 * Pieces only 33 Connect GitHub draws: the GitHub ↔ Zenith illustration, the
 * account header of the card, the permission rows and the shield note.
 */
import { Code, Link2, ShieldCheck, Bell } from "lucide-react";
import { ServiceMark, ZenithMark } from "@/components/marks";
import { Chip } from "@/components/ui/chip";
import { IconTile } from "@/components/ui/icon-tile";
import type { SetupGithubAccount, SetupGithubPermission } from "@/lib/view/setup-github";

/** GitHub ↔ Zenith: two outlined tiles joined by a link glyph. */
export function LinkedMarks() {
  return (
    <div className="flex items-center justify-center gap-3" role="img" aria-label="GitHub linked to Zenith">
      <IconTile tone="outline" size={46}>
        <ServiceMark kind="github" size={28} />
      </IconTile>
      <Link2 aria-hidden="true" className="h-4 w-4 text-ink-mute" strokeWidth={1.75} />
      <IconTile tone="outline" size={46}>
        <ZenithMark size={26} />
      </IconTile>
    </div>
  );
}

export function AccountIcon() {
  return (
    <IconTile tone="neutral" size={40}>
      <ServiceMark kind="github" size={20} />
    </IconTile>
  );
}

/** Right end of the account row: the real workspace binding count. */
export function AccountTrailing({ account }: { account: SetupGithubAccount }) {
  return <Chip tone="neutral" className="font-semibold">{account.countLabel}</Chip>;
}

const PERMISSION_ICON = { read: Code, installation: Bell } as const;

export function PermissionRows({ permissions }: { permissions: SetupGithubPermission[] }) {
  return (
    <ul className="space-y-4" aria-label="What Zenith can do">
      {permissions.map((p) => {
        const Icon = PERMISSION_ICON[p.id];
        return (
          <li key={p.id} className="flex items-start gap-3">
            <Icon aria-hidden="true" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ink-mute" strokeWidth={1.75} />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-ink">{p.title}</p>
              <p className="mt-0.5 text-[13px] text-ink-mute [overflow-wrap:anywhere]">{p.detail}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ShieldNote({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-2.5 text-[13px] text-ink-mute">
      <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-ok" strokeWidth={1.75} />
      {children}
    </p>
  );
}
