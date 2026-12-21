"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { authPageUrl } from "@/lib/auth/oauth";
import { ArrowUpRight, Check, Plus } from "lucide-react";
import styles from "./waitlist.module.css";
import { ZenithLoader } from "@/components/brand/zenith-loader";

const PROFESSIONS = ["Developer", "Founder", "Designer", "Student", "Cloud engineer"];
const FEATURES = ["Deploy my app", "See my architecture", "Control cloud costs", "Build with AI agents", "Work across clouds"];

export interface WaitlistJoinFormProps {
  email?: string;
  name?: string;
  emailReadOnly?: boolean;
  next?: string;
  /** Set when signed in: where to look again for approval. */
  checkHref?: string;
  onDone?: () => void;
  onDismiss?: () => void;
}

interface WaitlistJoinedProps { heading?: "h1" | "h2"; email?: string; already?: boolean; checkHref?: string; next?: string; onDismiss?: () => void }

/** The one message for everyone who has joined, right after the form and on every later visit. */
export function WaitlistJoined({ heading: Heading = "h2", email, already = false, checkHref, next, onDismiss }: WaitlistJoinedProps) {
  return <div className={styles.joined} data-joined>
    <span className={styles.successMark}><Check size={27} strokeWidth={1.6} aria-hidden="true" /></span>
    <Heading>You’re on the list</Heading>
    <p>{already ? "You’ve already signed up." : "Thanks for signing up."} You can start using Zenith once you’re approved.</p>
    {checkHref ? <>
      {email && <p className={styles.successNote}>Signed in as {email}</p>}
      <a className={styles.submit} href={checkHref}>Check again <ArrowUpRight size={18} aria-hidden="true" /></a>
    </> : <>
      <p className={styles.successNote}>Then <Link href={authPageUrl("/login", next)}>sign in</Link> with the same email.</p>
      {onDismiss ? <button type="button" className={styles.submit} onClick={onDismiss}>Done</button> : <Link className={styles.submit} href="/">Back to home <ArrowUpRight size={18} aria-hidden="true" /></Link>}
    </>}
  </div>;
}

/** Email is the only required answer. Shared by the landing dialog and public page. */
export function WaitlistJoinForm({ email: initialEmail = "", name: initialName = "", emailReadOnly = false, next, checkHref, onDone, onDismiss }: WaitlistJoinFormProps) {
  const id = useId();
  const [email, setEmail] = useState(initialEmail);
  const [name, setName] = useState(initialName);
  const [profession, setProfession] = useState("");
  const [customProfession, setCustomProfession] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [customFeature, setCustomFeature] = useState("");
  const [customizingFeature, setCustomizingFeature] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  const success = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (done) success.current?.focus({ preventScroll: true }); }, [done]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !event.currentTarget.reportValidity()) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ email: email.trim(), name: name.trim(), occupation: profession === "Other" ? customProfession.trim() : profession, features: [...features, ...(customizingFeature && customFeature.trim() ? [customFeature.trim()] : [])] }),
      });
      if (!response.ok) {
        if (response.status === 429) throw new Error("A few too many requests. Please try again in an hour.");
        if (response.status === 404 || response.status === 503) throw new Error("New requests are paused for a moment. Please try again later.");
        if (response.status === 400) throw new Error("Please check your email and answers, then try again.");
        throw new Error("We couldn’t save your request. Please try again.");
      }
      setDone(true);
      onDone?.();
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "AbortError" ? "That took a little too long. Please check your connection and try again." : cause instanceof Error ? cause.message : "We couldn’t save your request. Please try again.");
    } finally {
      clearTimeout(timeout);
      request.current = null;
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (done) return <div className={styles.success} ref={success} tabIndex={-1} role="status" aria-live="polite">
    <WaitlistJoined email={email} checkHref={checkHref} next={next} onDismiss={onDismiss} />
  </div>;

  return <form className={styles.form} onSubmit={(event) => void submit(event)} aria-busy={busy || undefined}>
    <div className={styles.field}>
      <label htmlFor={`${id}-email`}>Email</label>
      <input id={`${id}-email`} type="email" name="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" maxLength={254} required readOnly={emailReadOnly} autoComplete="email" inputMode="email" spellCheck={false} disabled={busy} />
    </div>
    <div className={styles.field}>
      <label htmlFor={`${id}-name`}>Name <span>Optional</span></label>
      <input id={`${id}-name`} name="name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={120} disabled={busy} />
    </div>
    <fieldset className={styles.choices} disabled={busy}>
      <legend>What do you do? <span>Optional</span></legend>
      <div className={styles.chips}>{[...PROFESSIONS, "Other"].map((item) => <button key={item} type="button" aria-pressed={profession === item} onClick={() => setProfession(profession === item ? "" : item)}>{item}{profession === item && <Check size={12} aria-hidden="true" />}</button>)}</div>
      {profession === "Other" && <div className={`${styles.field} ${styles.customField}`}><label htmlFor={`${id}-profession`}>Your profession</label><input id={`${id}-profession`} name="occupation" value={customProfession} onChange={(event) => setCustomProfession(event.target.value)} maxLength={120} autoComplete="organization-title" /></div>}
    </fieldset>
    <fieldset className={styles.choices} disabled={busy}>
      <legend>What do you want to do? <span>Optional</span></legend>
      <div className={styles.featureGrid}>
        {FEATURES.map((item) => <label key={item} className={styles.feature}><input type="checkbox" checked={features.includes(item)} onChange={(event) => setFeatures(event.target.checked ? [...features, item] : features.filter((feature) => feature !== item))} /><span className={styles.checkbox}><Check size={12} aria-hidden="true" /></span><span>{item}</span></label>)}
        <button type="button" className={styles.customFeature} aria-expanded={customizingFeature} aria-controls={customizingFeature ? `${id}-custom-feature` : undefined} onClick={() => setCustomizingFeature(!customizingFeature)}><Plus size={15} aria-hidden="true" />Something else</button>
      </div>
      {customizingFeature && <div className={`${styles.field} ${styles.customField}`} id={`${id}-custom-feature`}><label htmlFor={`${id}-feature`}>Tell us more</label><input id={`${id}-feature`} name="customFeature" value={customFeature} onChange={(event) => setCustomFeature(event.target.value)} maxLength={120} /></div>}
    </fieldset>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <button type="submit" className={styles.submit} disabled={busy}>{busy ? <>Saving your place <ZenithLoader id={`${id}-saving`} size={22} tone="dark" /></> : <>Join the waitlist <ArrowUpRight size={18} aria-hidden="true" /></>}</button>
    <p className={styles.privacy}>By joining you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p>
  </form>;
}
