"use client";
/** When an AWS beta environment expires, and the admin control to change it. The write goes through `env.setExpiry`. */
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Environment } from "@/lib/domain/types";
import { environmentLifetime, lifetimeLength, MAX_LIFETIME_HOURS } from "@/lib/env-lifetime/lifetime";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";

const CHOICES = [24, 72, 168, MAX_LIFETIME_HOURS];

export function ExpiryControl({ env, gate, onChange }: { env: Environment; gate?: string; onChange: (hours: number) => void }) {
  const [hours, setHours] = useState(168);
  // Zero until mounted, so server and client render the same first text.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const read = () => setNow(Date.now());
    const first = window.setTimeout(read, 0);
    const timer = window.setInterval(read, 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
  const lifetime = environmentLifetime(env, now);
  const at = "at" in lifetime ? <time dateTime={lifetime.at}>{lifetime.at.slice(0, 16).replace("T", " ")} UTC</time> : null;
  const attention = lifetime.state !== "active" && now > 0;
  return (
    <div>
      <p className={attention ? "text-[13px] text-warn" : "text-[13px] text-ink"}>
        {lifetime.state === "none" ? "No expiry date yet. Zenith sets one within a few minutes."
          : lifetime.state === "invalid" ? "The expiry could not be read. New deploys are off until it is set again."
            : lifetime.state === "expired" ? <>Expired {at}. New deploys are off. <Link className="font-medium text-signal-text underline underline-offset-4" href={`/platform/environments/${encodeURIComponent(env.id)}#teardown`}>Tear it down</Link>, or extend it below.</>
              : <>Expires {at}</>}
      </p>
      <p className="mt-1 text-[12.5px] leading-5 text-ink-mute">Nothing is deleted automatically. AWS keeps charging until this environment is torn down.</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Select
          aria-label="Run for"
          className="w-[180px]"
          value={String(hours)}
          disabled={!!gate}
          onChange={(e) => setHours(Number(e.target.value))}
          options={CHOICES.map((value) => ({ value: String(value), label: `${lifetimeLength(value)} from now` }))}
        />
        <Button size="sm" variant="quiet" disabled={!!gate} disabledReason={gate} onClick={() => onChange(hours)}>
          Change expiry
        </Button>
      </div>
    </div>
  );
}
