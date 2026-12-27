"use client";
/** One short line in the environment menu, only when an environment expires soon or has expired. */
import { useEffect, useState } from "react";
import type { Environment } from "@/lib/domain/types";
import { lifetimeSummary } from "@/lib/env-lifetime/view";

export function ExpiryLine({ env }: { env: Pick<Environment, "expiresAt"> }) {
  // Zero until mounted, so server and client render the same first text.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const read = () => setNow(Date.now());
    const first = window.setTimeout(read, 0);
    const timer = window.setInterval(read, 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
  if (!env.expiresAt || now === 0) return null;
  const summary = lifetimeSummary(env, now);
  return summary.state === "expired" || summary.state === "expiring" ? <span className="text-warn">{summary.text.replace(/\.$/, "")}</span> : null;
}
