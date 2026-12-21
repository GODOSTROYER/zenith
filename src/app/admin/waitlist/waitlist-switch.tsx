"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import styles from "../admin.module.css";

interface State { configurable: boolean; waitlistOn: boolean }
const ENDPOINT = "/api/admin/waitlist/settings";

async function read(response: Response, fallback: string): Promise<State> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : body?.error?.message ?? fallback);
  return body as State;
}

/** The global switch. Turning the waitlist off lets anyone in, so that direction asks first. */
export function WaitlistSwitch() {
  const [state, setState] = useState<State>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(ENDPOINT, { cache: "no-store", signal: controller.signal })
      .then((response) => read(response, "The waitlist setting could not be loaded."))
      .then((next) => { setState(next); setError(undefined); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "The waitlist setting could not be loaded."); });
    return () => controller.abort();
  }, [attempt]);

  async function change(waitlistOn: boolean) {
    setBusy(true); setError(undefined);
    try {
      setState(await read(await fetch(ENDPOINT, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ open: !waitlistOn }),
      }), "The waitlist setting could not be changed. Try again."));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The waitlist setting could not be changed. Try again.");
    } finally { setBusy(false); setConfirming(false); }
  }

  if (!state) {
    return error ? <div role="alert" className={`${styles.message} ${styles.error}`}><p>{error}</p><Button size="sm" variant="ghost" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></div> : null;
  }
  return <section aria-label="Waitlist setting" className={styles.message}>
    <div>
      <p>{state.waitlistOn ? "Waitlist is on" : "Waitlist is off"}</p>
      <p className={styles.muted} id="waitlist-switch-help">{!state.configurable
        ? "This server's settings control the waitlist, so it can't be changed here."
        : state.waitlistOn ? "New people wait for your approval before they can use Zenith." : "Anyone who signs in can use Zenith straight away."}</p>
      {error && <p role="alert">{error}</p>}
    </div>
    <Switch label="Waitlist" aria-describedby="waitlist-switch-help" checked={state.waitlistOn} disabled={busy || !state.configurable}
      disabledReason={state.configurable ? "Saving the change." : "Controlled by this server's settings."}
      onChange={(on) => { if (on) void change(true); else setConfirming(true); }} />
    <Dialog open={confirming} onClose={() => { if (!busy) setConfirming(false); }} title="Turn off the waitlist?"
      footer={<><Button variant="ghost" disabled={busy} disabledReason="Saving the change." onClick={() => setConfirming(false)}>Keep it on</Button><Button busy={busy} onClick={() => void change(false)}>Turn off waitlist</Button></>}>
      <p>Anyone who signs in will be able to create a workspace, including people still in the queue. If you turn it back on, only approved people keep access.</p>
    </Dialog>
  </section>;
}
