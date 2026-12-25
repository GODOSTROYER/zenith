"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { WaitlistAccessAction, WaitlistAccessEvent } from "@/lib/waitlist/types";
import styles from "../admin.module.css";

const ENDPOINT = "/api/admin/waitlist/access";

async function responseBody(response: Response): Promise<Record<string, unknown>> {
  try { return await response.json(); } catch { return {}; }
}
function failure(body: Record<string, unknown>, fallback: string): string {
  const error = body.error as { message?: unknown } | undefined;
  return typeof error?.message === "string" ? error.message : fallback;
}
function outcome(body: Record<string, unknown>): string {
  const email = String(body.email);
  const earlier = body.replayed ? " This request had already been applied." : "";
  if (body.action === "admit")
    return `${body.changed ? `${email} is admitted.` : `${email} was already admitted.`}${earlier} No email is sent: tell them to sign in with this address.`;
  const note = body.inviteOnly ? "" : " This server is not invite-only, so another access rule may still let them in.";
  return `${body.changed ? `Access revoked for ${email}.` : `${email} was not admitted.`}${earlier}${note}`;
}

/** Admit or revoke one exact email address. */
export function WaitlistInvite() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<WaitlistAccessAction | null>(null);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [events, setEvents] = useState<WaitlistAccessEvent[]>([]);
  const [revision, setRevision] = useState(0);
  // A retry of an unconfirmed change keeps its request ID, so it cannot apply twice.
  const pending = useRef<{ key: string; requestId: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(ENDPOINT, { cache: "no-store", signal: controller.signal });
        const body = await responseBody(response);
        if (response.ok && Array.isArray(body.events)) setEvents(body.events as WaitlistAccessEvent[]);
      } catch { /* the record is informational; a change reports its own result */ }
    })();
    return () => controller.abort();
  }, [revision]);

  async function change(action: WaitlistAccessAction) {
    const address = email.trim().toLowerCase();
    if (!address || busy) return;
    const key = `${action}:${address}`;
    if (pending.current?.key !== key) pending.current = { key, requestId: crypto.randomUUID() };
    setBusy(action); setNotice(undefined); setError(undefined);
    try {
      const response = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, email: address, requestId: pending.current.requestId }) });
      const body = await responseBody(response);
      if (!response.ok) throw new Error(failure(body, "The change could not be confirmed. Try the same action again."));
      pending.current = null;
      setNotice(outcome(body));
      setEmail("");
      setRevision(value => value + 1);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "The change could not be confirmed. Try the same action again."); }
    finally { setBusy(null); }
  }

  const empty = !email.trim();
  return (
    <section id="invite" aria-labelledby="invite-heading" className={styles.section}>
      <div className={styles.sectionHeading}><div><h2 id="invite-heading">Invite by email</h2><p>Admit one exact address, or take its access away.</p></div></div>
      {notice && <div role="status" className={`${styles.message} ${styles.success}`}><p>{notice}</p></div>}
      {error && <div role="alert" className={`${styles.message} ${styles.error}`}><p>{error}</p></div>}
      <form className={styles.inviteForm} onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void change("admit"); }}>
        <Input aria-label="Email address to admit or revoke" type="email" required maxLength={254} placeholder="person@example.com" value={email} onChange={event => setEmail(event.target.value)} />
        <Button type="submit" size="sm" variant="primary" busy={busy === "admit"} disabled={empty || busy === "revoke"} disabledReason="Enter an email address first.">Admit</Button>
        <Button type="button" size="sm" busy={busy === "revoke"} disabled={empty || busy === "admit"} disabledReason="Enter an email address first." onClick={() => void change("revoke")}>Revoke access</Button>
      </form>
      {events.length > 0 && <ul className={styles.previewList} aria-label="Recent access changes">{events.map(event => <li key={event.requestId}><div><p>{event.email}</p><p>{event.action === "admit" ? (event.changed ? "Admitted" : "Already admitted") : (event.changed ? "Access revoked" : "Was not admitted")} · {new Date(event.createdAt).toLocaleString()}</p></div></li>)}</ul>}
    </section>
  );
}
