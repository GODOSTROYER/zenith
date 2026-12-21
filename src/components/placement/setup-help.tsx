/**
 * Placement-specific explanations for installation gaps the user cannot fix
 * from the page. Wording names exactly what an operator sets; nothing here
 * weakens or skips signing.
 */
import { Callout } from "@/components/ui/callout";

const SIGNER = /control-plane signing key|signer_unavailable/i;

/** True when a failure is the missing control-plane signing key (audit finding 6). */
export function isSignerUnavailable(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${"code" in error ? String((error as { code?: unknown }).code) : ""}` : String(error ?? "");
  return SIGNER.test(text);
}

/** The one-line command that prints a fresh local Ed25519 JWK. For a local demo only. */
export const LOCAL_JWK_COMMAND =
  "node -e \"const {generateKeyPairSync}=require('crypto');const j=generateKeyPairSync('ed25519').privateKey.export({format:'jwk'});j.kid='local';j.alg='EdDSA';console.log(JSON.stringify(j))\"";

export function SignerUnavailableNote({ what = "Comparing placement" }: { what?: string }) {
  return (
    <Callout tone="err" title="This installation cannot sign capability grants yet">
      <p>
        {what} is authorised with a short-lived signed grant, and the control-plane signing key is not configured. Ask the operator to set{" "}
        <code className="font-mono">ZENITH_CONTROL_SIGNING_JWK</code> to a private Ed25519 JWK (or <code className="font-mono">ZENITH_CONTROL_KMS_KEY_ID</code>) and restart
        Zenith.
      </p>
      <p className="mt-2 text-ink-mute">For a local demo only, this prints a new key to put in that variable:</p>
      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded border border-line bg-bg2 p-2 font-mono text-[12px]">{LOCAL_JWK_COMMAND}</pre>
    </Callout>
  );
}
