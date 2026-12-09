/**
 * The project-name rule, the same one the server enforces
 * (`/^[a-z][a-z0-9-]{1,30}$/` in the web's domain types).
 */
export const NAME_MIN = 2;
export const NAME_MAX = 31;
export const NAME_RULE = `Lowercase letters, digits and dashes. ${NAME_MIN}–${NAME_MAX} characters, starting with a letter.`;

const VALID = /^[a-z][a-z0-9-]{1,30}$/;

export const isValidName = (name: string) => VALID.test(name);

/** As-you-type help: capitals become lowercase, spaces and underscores become dashes. */
export const normalizeName = (raw: string) => raw.toLowerCase().replace(/[\s_]+/g, "-");

/**
 * What is wrong with a name and how to fix it, or `undefined` when there is
 * nothing to say. `settled` is false while the field is still being typed in:
 * "too short" is not worth saying about a name someone is half-way through.
 */
export function nameProblem(name: string, settled: boolean): string | undefined {
  // An empty field is not an error to show; the action below says a name is needed.
  if (!name) return undefined;
  const stray = [...new Set(name.replace(/[a-z0-9-]/g, ""))];
  if (stray.length > 0) return `Lowercase letters, digits and dashes only. Remove ${stray.map((char) => `“${char}”`).join(" ")}.`;
  if (!/^[a-z]/.test(name)) return "Start the name with a letter.";
  if (name.length > NAME_MAX) return `${NAME_MAX} characters at most. Remove ${name.length - NAME_MAX}.`;
  if (name.length < NAME_MIN) return settled ? `Use at least ${NAME_MIN} characters.` : undefined;
  return undefined;
}
