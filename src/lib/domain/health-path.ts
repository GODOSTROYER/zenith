/** The provider action accepts a service-relative path, not a destination URL. */
export type HealthPathCheck = { ok: true; value: string } | { ok: false; error: string };

export function checkHealthPath(raw: string): HealthPathCheck {
  const value = raw.trim();
  if (!value.startsWith("/")) return { ok: false, error: "Start the path with /, such as /health." };
  if (value.length > 200) return { ok: false, error: "Keep the path to 200 characters or less." };
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return { ok: false, error: "Enter a valid URL path, such as /health." };
  }
  // Avoid protocol-relative targets, escapes that can become addresses on a
  // second decode, control characters, query strings and fragments.
  const forbidden = (part: string) => [...part].some(character =>
    character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ||
    /\s/u.test(character) || "\\?#".includes(character));
  if (decoded.startsWith("//") || decoded.includes("%") || forbidden(value) || forbidden(decoded))
    return { ok: false, error: "Enter only the service path, without another address, spaces, a query or a fragment." };
  return { ok: true, value };
}
