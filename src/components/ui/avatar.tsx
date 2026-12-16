"use client";
import { useState } from "react";
import { cx } from "@/lib/format";

export type AvatarSize = "sm" | "md" | "lg";

export interface AvatarProps {
  /** the person's display name — the accessible name and the initials source */
  name: string;
  /** image URL; falls back to initials when absent or when it fails to load */
  src?: string | null;
  /** sm 24px (inline mentions), md 34px (top bar), lg 38px (member lists, 30) */
  size?: AvatarSize;
  /** hide from assistive tech when the name is already printed beside it */
  decorative?: boolean;
  className?: string;
}

const SIZES: Record<AvatarSize, string> = {
  sm: "h-6 w-6 text-[10px]",
  md: "h-[34px] w-[34px] text-[12px]",
  lg: "h-[38px] w-[38px] text-[12px]",
};

/** "Leah Chen" → "LC", "arnav@kepler.example" → "AR", "Sam" → "SA". */
export function initials(name: string): string {
  const clean = name.replace(/@.*$/, "").trim();
  const words = clean.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}

/** A person: their image, or their initials on a sunken disc (30, top bar). */
export function Avatar({ name, src, size = "md", decorative = false, className }: AvatarProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = Boolean(src) && failed !== src;
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      title={decorative ? undefined : name}
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-inset font-semibold text-ink",
        SIZES[size],
        className
      )}
    >
      {showImage ? (
        // A plain <img>: avatars come from arbitrary hosts the image optimiser is not configured for.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src!}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setFailed(src ?? null)}
        />
      ) : (
        <span aria-hidden="true">{initials(name)}</span>
      )}
    </span>
  );
}
