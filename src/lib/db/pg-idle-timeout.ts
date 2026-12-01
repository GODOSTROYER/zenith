import { isServerless } from "@/lib/serverless";

/**
 * Seconds an unused Postgres connection is kept before it is closed.
 *
 * Opening one costs a TLS handshake and the driver's type list, about 17 KB of
 * egress. A long-lived process that runs something every minute but closes at
 * 20 s pays that for nearly every pass, so it keeps them for five minutes. A
 * frozen serverless instance cannot close anything later, so there they go soon.
 */
export const pgIdleTimeoutSeconds = (): number => (isServerless() ? 20 : 300);
