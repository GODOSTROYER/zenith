"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { api } from "@/lib/client/api";
import { mfaReturnPath } from "@/lib/auth/mfa-navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { LINK_BUTTON_PRIMARY, LINK_BUTTON_QUIET, TEXT_LINK } from "../account-styles";

type Factor = { id: string; friendly_name?: string };
type Enrollment = { id: string; secret: string; qr: string };
const FAILURE = "Your authenticator could not be verified. Check the code and try again, or sign in again if your session ended.";

export function MfaFlow({ mode, returnTo }: { mode: "enrol" | "challenge"; returnTo?: string }) {
  const [factors, setFactors] = useState<Factor[]>([]);
  const [factorId, setFactorId] = useState("");
  const [enrollment, setEnrollment] = useState<Enrollment>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  // A synchronous latch covers two submit events in the same React commit.
  const pending = useRef(false);
  const destination = mfaReturnPath(returnTo);

  useEffect(() => {
    let active = true;
    if (!isSupabaseConfigured()) {
      setError("Authentication is unavailable. Privileged actions require a verified authenticator.");
      setBusy(false);
      return;
    }
    void (async () => {
      try {
        const client = createClient();
        const identity = await client.auth.getUser();
        if (identity.error || !identity.data.user) throw new Error();
        const answer = await client.auth.mfa.listFactors();
        if (answer.error) throw new Error();
        if (!active) return;
        const verified = answer.data.totp.filter((factor) => factor.status === "verified");
        setFactors(verified);
        setFactorId(verified[0]?.id ?? "");
        setReady(true);
      } catch { if (active) setError("We could not check your authenticators. Sign in again, then reload this page."); }
      finally { if (active) setBusy(false); }
    })();
    return () => { active = false; };
  }, []);
  useEffect(() => { if (error) alertRef.current?.focus(); }, [error]);
  useEffect(() => { if (success) successRef.current?.focus(); }, [success]);
  useEffect(() => { if (ready && (mode === "challenge" || enrollment)) codeRef.current?.focus(); }, [ready, mode, enrollment]);

  async function enrol() {
    if (pending.current || !ready) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const result = await createClient().auth.mfa.enroll({ factorType: "totp", issuer: "Zenith", friendlyName: `Zenith ${new Date().toISOString()}` });
      if (result.error) throw new Error();
      setEnrollment({ id: result.data.id, secret: result.data.totp.secret, qr: result.data.totp.qr_code });
      setFactorId(result.data.id);
    } catch { setError("Authenticator setup could not start. Reload and try again."); }
    finally { pending.current = false; setBusy(false); }
  }

  async function cancelEnrollment() {
    if (pending.current || !enrollment) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const result = await createClient().auth.mfa.unenroll({ factorId: enrollment.id });
      if (result.error) throw new Error();
      setEnrollment(undefined); setFactorId(factors[0]?.id ?? ""); setCode("");
    } catch { setError("Setup could not be cancelled. Reload to check your authenticators before trying again."); }
    finally { pending.current = false; setBusy(false); }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (pending.current || !ready || !factorId || !/^\d{6}$/.test(code)) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const result = await createClient().auth.mfa.challengeAndVerify({ factorId, code });
      setCode("");
      if (result.error) throw new Error();
      if (enrollment) {
        setFactors((existing) => [...existing, { id: enrollment.id, friendly_name: "Zenith authenticator" }]);
        setEnrollment(undefined);
      }
      // SDK writes the promoted session cookie; the server must independently accept it.
      const proof = await api<{ verified: boolean }>("/api/auth/mfa/verify", { method: "GET", credentials: "same-origin" });
      if (proof.verified !== true) throw new Error();
      setSuccess(true);
    } catch { setCode(""); setError(FAILURE); }
    finally { pending.current = false; setBusy(false); }
  }

  const label = "block text-[14px] font-medium text-ink";
  const help = "text-[13px] leading-relaxed text-ink-mute";
  const back = <Link href="/account" className={LINK_BUTTON_QUIET}>Back to account</Link>;

  // A focused flow (03): one narrow, left-aligned column under the minimal bar.
  // The provider's QR code stays an <img>; no icon is drawn here, so the only
  // SVG this screen could ever hold would be one injected from the provider.
  return <div className="h-full overflow-y-auto">
    <FocusedFlow
      title={mode === "enrol" ? "Set up an authenticator" : "Verify your authenticator"}
      titleId="mfa-title"
      subtitle="Privileged actions require a second factor. Verification lets you return to the review; you submit the action yourself."
      width="narrow"
      align="start"
      footer={success
        ? <FlowActions layout="spread" secondary={back} primary={<Link className={LINK_BUTTON_PRIMARY} href={destination}>Return to review</Link>} />
        : <FlowActions layout="spread" secondary={back} />}
    >
      <section aria-labelledby="mfa-title" className="space-y-5">
        {busy && <p role="status" className={help}>{ready ? "Verifying with the identity provider…" : "Checking your authenticators…"}</p>}
        {error && <p ref={alertRef} role="alert" tabIndex={-1} className="rounded-ctl border border-err/25 bg-err-dim px-3 py-2 text-[14px] leading-relaxed text-err outline-none">{error}</p>}
        {success ? <div className="rounded-card border border-line bg-bg2 p-5">
          <h2 ref={successRef} tabIndex={-1} className="text-[17px] font-semibold text-ink outline-none">Authenticator verified</h2>
          <p className={`mt-1 ${help}`}>Review the current plan and workspace before submitting your action.</p>
        </div> : <>
          {ready && mode === "enrol" && !enrollment && <>
            <Button variant="primary" busy={busy} onClick={() => void enrol()}>Set up authenticator</Button>
            {factors.length > 0 && <p className={help}>You already have an authenticator. <Link href={`/account/mfa/challenge?next=${encodeURIComponent(destination)}`} className={TEXT_LINK}>Verify an existing authenticator</Link>.</p>}
          </>}
          {enrollment && <div className="space-y-4">
            <p className={help}>Scan this code in your authenticator app, or enter the setup key manually. Keep the key private.</p>
            {/* Supabase returns an SVG data URL. Never inject provider markup as HTML. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={enrollment.qr} alt="Authenticator setup QR code. The setup key is also available below." width={220} height={220} className="rounded-card border border-line" />
            <div className="space-y-1.5">
              <label htmlFor="mfa-setup-key" className={label}>Setup key</label>
              <Input id="mfa-setup-key" readOnly autoComplete="off" value={enrollment.secret} mono className="w-full" />
            </div>
            <Button busy={busy} onClick={() => void cancelEnrollment()}>Cancel setup</Button>
          </div>}
          {ready && mode === "challenge" && factors.length === 0 && <p className={help}>No verified authenticator is enrolled. <Link href={`/account/mfa/enrol?next=${encodeURIComponent(destination)}`} className={TEXT_LINK}>Set up an authenticator</Link>.</p>}
          {ready && (enrollment || (mode === "challenge" && factors.length > 0)) && <form onSubmit={(event) => void verify(event)} className="space-y-4">
            {!enrollment && <div className="space-y-1.5"><label htmlFor="mfa-factor" className={label}>Authenticator</label><select id="mfa-factor" value={factorId} disabled={busy} onChange={(event) => setFactorId(event.target.value)} className="ui-select h-10 w-full rounded-ctl border border-control-line bg-bg2 px-3 text-[14px] text-ink disabled:opacity-60">
              {factors.map((factor, index) => <option key={factor.id} value={factor.id}>{factor.friendly_name || `Authenticator ${index + 1}`}</option>)}
            </select></div>}
            <div className="space-y-1.5">
              <label htmlFor="mfa-code" className={label}>Six-digit authenticator code</label>
              <p id="mfa-code-help" className={help}>Enter the current code from your authenticator app.</p>
              <Input ref={codeRef} id="mfa-code" aria-describedby="mfa-code-help" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={code} disabled={busy} onChange={(event) => setCode(event.target.value)} mono className="w-full" />
            </div>
            <Button type="submit" busy={busy} disabled={!/^\d{6}$/.test(code)} disabledReason="Enter the six-digit code from your authenticator." variant="primary">Verify authenticator</Button>
          </form>}
        </>}
      </section>
    </FocusedFlow>
  </div>;
}
