import type { CSSProperties } from "react";

/** Original 0:1 Figma SVGs, shown at their native geometry with the active theme's ink. */
const size = {
  terminal: 18, "drift-arrow": 20, disclosure: 16, check: 16,
  shield: 16, branch: 18, "estimate-arrow": 16, "request-arrow": 16, "count-dot": 6,
} as const;
export function ReferenceIcon({ name, className = "" }: {name: keyof typeof size; className?: string}) {
  const mask = `url("/redesign/views/${name}.svg") center / contain no-repeat`;
  const style: CSSProperties = { width: size[name], height: size[name], mask, WebkitMask: mask, backgroundColor: "currentColor" };
  return <span aria-hidden="true" className={`inline-block shrink-0 align-middle ${className}`} style={style} />;
}
