import type { ReactNode } from "react";
import { Avatar } from "@/components/ui/avatar";
import { cx } from "@/lib/format";

export type MemberIdentitySize = "sm" | "md";

export interface MemberIdentityProps {
  /** display name: "Leah Chen" — also the initials source */
  name: string;
  /** second line: "leah@kepler.example" (30) */
  email?: string;
  /** the signed-in person: adds a quiet "You" after the name */
  you?: boolean;
  /** extra line under the email: "All projects · Can approve" (30 phone), or in place of it ("All projects" on 43) */
  detail?: ReactNode;
  /** `md` 38px avatar, 15px name (30 member table); `sm` 34px avatar, 14px name (43 "Who can deploy") */
  size?: MemberIdentitySize;
  /** profile image, when the person has one */
  avatarSrc?: string | null;
  className?: string;
}

/** Initials avatar + name (+ "You") + email: one person in a member list (30, 32, 43). */
export function MemberIdentity({ name, email, you = false, detail, size = "md", avatarSrc, className }: MemberIdentityProps) {
  return (
    <div className={cx("flex min-w-0 items-center gap-3.5", className)}>
      <Avatar name={name} src={avatarSrc} size={size === "md" ? "lg" : "md"} decorative />
      <div className="min-w-0">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            className={cx(
              "min-w-0 truncate font-medium text-ink",
              size === "md" ? "text-[15px] leading-6" : "text-[14px] leading-5"
            )}
            title={name}
          >
            {name}
          </span>
          {you && <span className="shrink-0 text-[12.5px] text-ink-mute">You</span>}
        </div>
        {email && (
          <div className="truncate text-[13px] leading-5 text-ink-mute" title={email}>
            {email}
          </div>
        )}
        {detail && <div className="text-[13px] leading-5 text-ink-mute">{detail}</div>}
      </div>
    </div>
  );
}
