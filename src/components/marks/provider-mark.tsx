import Image from "next/image";
import { FlaskConical } from "lucide-react";
import { cx } from "@/lib/format";
import type { ProviderMarkKind } from "@/lib/view/mark-kinds";
import { COLOR_INVERT_IN_DARK, markA11y } from "./mark-a11y";
import { ZenithMark } from "./zenith-mark";

export { PROVIDER_MARK_KINDS, PROVIDER_MARK_NAME, providerMarkFor, type ProviderMarkKind } from "@/lib/view/mark-kinds";

/** The existing assets in `/public/cloud-logos` (see its README and licence notes). */
const ASSET: Record<Exclude<ProviderMarkKind, "zenith" | "sandbox">, { src: string; darkClass?: string }> = {
  aws: { src: "/cloud-logos/aws.svg", darkClass: COLOR_INVERT_IN_DARK },
  gcp: { src: "/cloud-logos/google-cloud.svg" },
  azure: { src: "/cloud-logos/azure.svg" },
  oracle: { src: "/cloud-logos/oracle-mark.svg" },
  kubernetes: { src: "/cloud-logos/kubernetes.svg" },
  // LocalStack's notice forbids recolouring: never filtered.
  localstack: { src: "/cloud-logos/localstack.svg" },
};

export interface ProviderMarkProps {
  provider: ProviderMarkKind;
  size?: number;
  title?: string;
  className?: string;
}

/**
 * Where an environment runs: the hosting selector, project cards, cloud
 * accounts (01, 05, 34). Zenith is its own symbol on the signal token; Sandbox
 * has no brand and draws a flask on `ink-mute`. Map a backend provider id with
 * `providerMarkFor()` first — it returns null for ids with no mark.
 */
export function ProviderMark({ provider, size = 20, title, className }: ProviderMarkProps) {
  if (provider === "zenith") return <ZenithMark size={size} title={title} className={className} />;
  if (provider === "sandbox")
    return (
      <FlaskConical
        width={size}
        height={size}
        strokeWidth={size <= 16 ? 1.75 : 1.5}
        {...markA11y(title, "svg")}
        className={cx("block shrink-0 text-ink-mute", className)}
      />
    );
  const asset = ASSET[provider];
  return (
    <Image
      src={asset.src}
      width={size}
      height={size}
      unoptimized
      draggable={false}
      {...markA11y(title, "img")}
      alt={title ?? ""}
      className={cx("block shrink-0 select-none object-contain", asset.darkClass, className)}
      style={{ width: size, height: size }}
    />
  );
}
