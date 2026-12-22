import Link from "next/link";
import { useId, type ReactNode } from "react";
import { Cloud } from "lucide-react";
import type { EnvironmentTargetEvidenceModel } from "@/lib/view/environment-target-evidence";
import { providerTitle } from "@/lib/view/setup-connections";

const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC",
});

/** A dated connection check is evidence about a saved connection, never about a running service. */
export function EnvironmentTargetEvidence({ model, children }: { model: EnvironmentTargetEvidenceModel; children?: ReactNode }) {
  const heading = useId();
  const matched = model.state === "unproven" || model.state === "checked" || model.state === "attention" || model.state === "revoked";
  const parsed = model.checkedAt ? new Date(model.checkedAt) : undefined;
  const time = parsed && Number.isFinite(parsed.getTime()) ? parsed : undefined;
  const result = model.state === "revoked" ? "Connection revoked"
    : model.state === "attention" ? "Connection needs attention"
    : model.state === "checked" && time ? "Connection check passed"
    : "Linked · not checked";
  const observedTime = model.state === "checked" || model.state === "attention" ? time : undefined;
  const provider = model.providerId === "aws" ? "AWS" : model.providerId ? providerTitle(model.providerId) : undefined;
  const label = model.label || "Saved connection";
  // Most people name their account “Team AWS”; don't print “AWS” twice.
  const mentionsAws = model.providerId === "aws" && /\b(?:aws|amazon web services)\b/i.test(label);
  const showProvider = provider && !mentionsAws && !label.toLowerCase().includes(provider.toLowerCase());
  return <section aria-labelledby={heading} className="min-w-0 sm:pl-5">
    <h4 id={heading} className="flex items-center gap-2 text-[13px] font-medium text-ink-mute">
      <Cloud size={15} strokeWidth={1.65} aria-hidden="true"/>Next deployment target
    </h4>
    {matched ? <>
      <p className="mt-2 break-words text-[14px] font-medium leading-snug text-ink">
        {label}{showProvider && <span className="ml-2 text-xs font-normal text-ink-mute">{provider}</span>}
      </p>
      <p className={"mt-1 text-[13px] leading-relaxed " + (model.state === "revoked" || model.state === "attention" ? "text-warn" : "text-ink-mute")}>
        {result}{observedTime && <> · <time dateTime={observedTime.toISOString()}>{dateFormat.format(observedTime)} UTC</time></>}
      </p>
    </> : <p className="mt-2 text-[13px] leading-relaxed text-ink-mute">
      {model.state === "loading" ? "Reading saved target…" : model.state === "missing" ? "The saved target wasn’t found." : "Target details unavailable."}
    </p>}
    {(children || (matched && model.href)) && <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
      {children}
      {matched && model.href && <Link href={model.href} className="inline-flex min-h-8 items-center rounded-ctl text-[12.5px] font-medium text-signal-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">View connection health</Link>}
    </div>}
  </section>;
}
