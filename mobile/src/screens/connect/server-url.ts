/** The address a local Zenith server prints for other devices on the network. */
export const SERVER_URL_EXAMPLE = "http://192.168.1.20:3400";

export type ServerUrl = { ok: true; url: string } | { ok: false; reason: string };

const HOST = /^(\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/i;

/**
 * What the user typed → the base URL the session stores: scheme and host (and
 * port), lower-cased, nothing after it. `192.168.1.20:3400` becomes
 * `http://192.168.1.20:3400`. The port is never guessed.
 */
export function normaliseServerUrl(input: string): ServerUrl {
  const typed = input.trim();
  if (!typed) return { ok: false, reason: `Enter the server address, for example ${SERVER_URL_EXAMPLE}.` };

  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(typed);
  if (scheme && !/^https?$/i.test(scheme[1])) return { ok: false, reason: "Use an address that starts with http:// or https://." };

  const rest = scheme ? typed.slice(scheme[0].length) : typed;
  const authority = rest.split(/[/?#]/)[0];
  const match = HOST.exec(authority);
  if (!match || (match[2] !== undefined && Number(match[2]) > 65535)) {
    return { ok: false, reason: `That does not look like a server address. Try one like ${SERVER_URL_EXAMPLE}.` };
  }
  return { ok: true, url: `${scheme ? scheme[1].toLowerCase() : "http"}://${authority.toLowerCase()}` };
}

/** True for addresses that mean "this device" — on a phone that is the phone, not the computer running Zenith. */
export function isLoopback(url: string): boolean {
  return /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/i.test(url);
}
