"use client";

import { useEffect, useState } from "react";
import type { CloudConnection, Environment } from "@/lib/domain/types";
import { previewLifetime, storedPreviewReviewAt } from "@/lib/domain/preview-review";

/** Only a display clock. Nothing is persisted, scheduled server-side, or deleted
 * at the deadline; after a refresh the same saved deadline projects the same flag. */
export function PreviewLifetime({
  environment,
  connection,
  compact = false,
}: {
  environment: Environment;
  connection: CloudConnection | undefined;
  compact?: boolean;
}) {
  const at = storedPreviewReviewAt(environment);
  // Matching server/client initial text avoids a hydration mismatch if the
  // deadline crosses while this page is being opened.
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!at) return;
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const checkedAt = Date.now();
      setNow(checkedAt);
      const delay = Date.parse(at) - checkedAt;
      if (delay > 0) {
        // Bound the delay for older, imported data as well as new deadlines.
        timer = window.setTimeout(refresh, Math.min(delay, 2_147_483_647));
      }
    };
    timer = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [at]);

  const value = previewLifetime(environment, connection, now);
  if (value.state === "persistent") return compact ? null : <span>Persistent</span>;
  return (
    <span className={value.state === "review_due" ? "text-warn" : "text-ink-mute"}>
      {value.state === "review_due" ? "Expired · review needed" : "Preview review scheduled"}
      {!compact && <> · <time dateTime={value.at}>{value.at.slice(0, 16).replace("T", " ")} UTC</time></>}
    </span>
  );
}
