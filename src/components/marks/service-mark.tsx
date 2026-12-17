import Image from "next/image";
import {
  Box,
  CalendarClock,
  Cog,
  DatabaseZap,
  FileCode2,
  Globe,
  HardDrive,
  ListOrdered,
  Mail,
  Server,
  type LucideIcon,
} from "lucide-react";
import { cx } from "@/lib/format";
import { isBrandServiceMark, type GenericServiceMarkKind, type ServiceMarkKind } from "@/lib/view/mark-kinds";
import { COLOR_INVERT_IN_DARK, markA11y, MONO_INVERT_IN_DARK } from "./mark-a11y";

export { SERVICE_MARK_KINDS, SERVICE_MARK_NAME, type ServiceMarkKind } from "@/lib/view/mark-kinds";

/** Generic kinds draw an interface icon in the mute ink, never a brand. */
const GLYPH: Record<GenericServiceMarkKind, LucideIcon> = {
  web: Globe,
  api: Server,
  static: FileCode2,
  worker: Cog,
  cron: CalendarClock,
  queue: ListOrdered,
  email: Mail,
  volume: HardDrive,
  "external-database": DatabaseZap,
  unknown: Box,
};

/** Single-colour brand marks drawn dark: inverted in Dark and AMOLED (see the dark frames). */
const MONO = new Set<ServiceMarkKind>(["nextjs", "github"]);

/** Coloured marks whose dark ink vanishes on Dark surfaces (MySQL's navy dolphin): lightness inverted, hue kept. */
const DARK_INK = new Set<ServiceMarkKind>(["mysql"]);

export interface ServiceMarkProps {
  kind: ServiceMarkKind;
  /** square edge in px; the marks are drawn for 16, 20, 24 and 40 */
  size?: number;
  /** accessible name; omit when a visible label sits beside the mark (it is then hidden) */
  title?: string;
  className?: string;
}

/**
 * The mark for a service or resource kind (brand sheet, screens 01, 05, 11,
 * 12). Brand marks are the static assets in `/public/marks` (their colours
 * belong to the asset, not to a theme token); generic kinds are lucide icons
 * on `ink-mute`. Use `serviceKind()` from `@/lib/view` to pick the kind.
 */
export function ServiceMark({ kind, size = 20, title, className }: ServiceMarkProps) {
  if (isBrandServiceMark(kind)) {
    return (
      <Image
        src={`/marks/${kind}.svg`}
        width={size}
        height={size}
        unoptimized
        draggable={false}
        {...markA11y(title, "img")}
        alt={title ?? ""}
        className={cx("block shrink-0 select-none object-contain", MONO.has(kind) && MONO_INVERT_IN_DARK, DARK_INK.has(kind) && COLOR_INVERT_IN_DARK, className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const Icon = GLYPH[kind] ?? Box;
  return (
    <Icon
      width={size}
      height={size}
      strokeWidth={size <= 16 ? 1.75 : 1.5}
      {...markA11y(title, "svg")}
      className={cx("block shrink-0 text-ink-mute", className)}
    />
  );
}
