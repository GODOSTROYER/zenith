/**
 * Amazon SNS HTTPS messages, accepted only when AWS signed them for one of our topics.
 *
 * The signature covers the message id, topic and time, so none of them can be altered. The certificate is fetched only from
 * the regional SNS host of the topic itself; nothing in the message can point Zenith at another address.
 */
import { createVerify, X509Certificate } from "node:crypto";
import { z } from "zod";

export const SNS_BODY_BYTES = 300 * 1024;
/** SNS retries an HTTPS delivery for about an hour, so an older message is not a normal delivery. */
export const SNS_MAX_AGE_MS = 2 * 60 * 60_000;
const SNS_MAX_SKEW_MS = 5 * 60_000;

const TOPIC = /^arn:aws:sns:([a-z]{2}(?:-[a-z]+)+-[0-9]):[0-9]{12}:[A-Za-z0-9_-]{1,256}$/;
const CERTIFICATE_PATH = /^\/SimpleNotificationService-[A-Za-z0-9]{1,128}\.pem$/;
const text = (max: number) => z.string().min(1).max(max);
const Message = z.object({
  Type: z.enum(["Notification", "SubscriptionConfirmation", "UnsubscribeConfirmation"]),
  MessageId: z.string().regex(/^[A-Za-z0-9-]{8,128}$/),
  TopicArn: z.string().regex(TOPIC),
  Message: z.string().max(SNS_BODY_BYTES),
  Subject: z.string().max(1000).nullish(),
  Timestamp: z.iso.datetime(),
  SignatureVersion: z.literal("2"),
  Signature: text(2000),
  SigningCertURL: text(1000),
  SubscribeURL: text(4000).optional(),
  Token: text(2000).optional(),
});
export type SnsMessage = z.infer<typeof Message>;

export class SnsRefusedError extends Error {
  constructor(readonly reason: "malformed" | "topic" | "certificate" | "signature" | "stale") { super(`The message was refused (${reason}).`); this.name = "SnsRefusedError"; }
}
/** The signing certificate could not be fetched. Nothing was decided; SNS should deliver the message again. */
export class SnsUnavailableError extends Error {
  constructor() { super("The signing certificate could not be read."); this.name = "SnsUnavailableError"; }
}

export type SnsFetch = (url: string) => Promise<string>;

const fetchText: SnsFetch = async (url) => {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5_000), cache: "no-store" });
  if (!response.ok) throw new Error("not ok");
  const body = await response.text();
  if (body.length > 64 * 1024) throw new Error("too large");
  return body;
};

const hostFor = (topicArn: string): string => `sns.${TOPIC.exec(topicArn)![1]}.amazonaws.com`;

function signedText(m: SnsMessage): string {
  const keys = m.Type === "Notification" ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"] : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  return keys.map((k) => [k, m[k as keyof SnsMessage]] as const).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}\n${v}\n`).join("");
}

/** Returns the message only when it is well formed, for an allowed topic, recent, and signed by AWS. Throws otherwise. */
export async function verifySnsMessage(raw: string, options: { topicArns: readonly string[]; now: number; fetchCertificate?: SnsFetch }): Promise<SnsMessage> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new SnsRefusedError("malformed"); }
  const parsed = Message.safeParse(value);
  if (!parsed.success) throw new SnsRefusedError("malformed");
  const m = parsed.data;
  if (!options.topicArns.includes(m.TopicArn)) throw new SnsRefusedError("topic");
  const age = options.now - Date.parse(m.Timestamp);
  if (!(age <= SNS_MAX_AGE_MS && age >= -SNS_MAX_SKEW_MS)) throw new SnsRefusedError("stale");

  let url: URL;
  try { url = new URL(m.SigningCertURL); } catch { throw new SnsRefusedError("certificate"); }
  if (url.origin !== `https://${hostFor(m.TopicArn)}` || url.username || url.password || url.search || url.hash || !CERTIFICATE_PATH.test(url.pathname)) throw new SnsRefusedError("certificate");
  let pem: string;
  try { pem = await (options.fetchCertificate ?? fetchText)(url.href); } catch { throw new SnsUnavailableError(); }
  let certificate: X509Certificate;
  try { certificate = new X509Certificate(pem); } catch { throw new SnsRefusedError("certificate"); }
  if (!(options.now >= Date.parse(certificate.validFrom) && options.now <= Date.parse(certificate.validTo))) throw new SnsRefusedError("certificate");
  let good = false;
  try { good = createVerify("RSA-SHA256").update(signedText(m), "utf8").verify(certificate.publicKey, m.Signature, "base64"); } catch { /* refused below */ }
  if (!good) throw new SnsRefusedError("signature");
  return m;
}

/** Confirm the subscription for an already verified message. The address is built here, not taken from the message. */
export async function confirmSnsSubscription(m: SnsMessage, get: SnsFetch = fetchText): Promise<void> {
  if (m.Type !== "SubscriptionConfirmation" || !m.Token) throw new SnsRefusedError("malformed");
  const query = new URLSearchParams({ Action: "ConfirmSubscription", TopicArn: m.TopicArn, Token: m.Token, AuthenticateOnUnsubscribe: "true" });
  try { await get(`https://${hostFor(m.TopicArn)}/?${query}`); } catch { throw new SnsUnavailableError(); }
}
