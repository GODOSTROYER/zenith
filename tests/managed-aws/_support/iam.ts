/**
 * A small IAM evaluator: enough of the documented rules to decide the policies this stream writes. It throws on any
 * operator, variable or shape it does not implement, so a policy can never pass because the evaluator ignored something.
 */
type Doc = { Statement: Record<string, unknown>[] };
export type Context = Record<string, string | string[] | undefined>;
export interface Request { action: string; resource: string; context?: Context }

const list = (v: unknown): string[] => (Array.isArray(v) ? v : [v]) as string[];
const glob = (pattern: string, value: string, flags = ""): boolean =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, `s${flags}`).test(value);

/** `undefined` when a variable has no value: the statement then cannot match. */
function expand(pattern: string, context: Context): string | undefined {
  let missing = false;
  const out = pattern.replace(/\$\{([^}]+)\}/g, (_, name: string) => {
    const v = context[name];
    if (typeof v !== "string") { missing = true; return ""; }
    if (/[*?$]/.test(v)) throw new Error("A policy variable holds a wildcard; the evaluator does not model that.");
    return v;
  });
  return missing ? undefined : out;
}

function test(operator: string, wanted: string[], actual: string | string[] | undefined, context: Context): boolean {
  if (operator.startsWith("ForAllValues:")) {
    const inner = operator.slice(13);
    return actual === undefined || list(actual).every(v => test(inner, wanted, v, context));
  }
  if (operator === "Null") return wanted.some(w => (w === "true") === (actual === undefined));
  if (operator.endsWith("IfExists")) return actual === undefined || test(operator.slice(0, -8), wanted, actual, context);
  if (Array.isArray(actual)) throw new Error(`${operator} on a list value is not modelled.`);
  const values = wanted.map(w => expand(w, context)).filter((w): w is string => w !== undefined);
  switch (operator) {
    case "StringEquals": return actual !== undefined && values.includes(actual);
    case "StringLike": case "ArnLike": case "ArnEquals": return actual !== undefined && values.some(w => glob(w, actual));
    case "StringNotEquals": return actual === undefined || !values.includes(actual);
    case "StringNotLike": return actual === undefined || !values.some(w => glob(w, actual));
    case "Bool": return actual !== undefined && values.includes(actual);
    default: throw new Error(`Condition operator ${operator} is not modelled.`);
  }
}

function applies(s: Record<string, unknown>, r: Request): boolean {
  const known = ["Sid", "Effect", "Action", "Resource", "Condition"];
  if (Object.keys(s).some(k => !known.includes(k))) throw new Error("A statement uses an element that is not modelled.");
  const context = r.context ?? {};
  if (!list(s.Action).some(a => glob(a, r.action, "i"))) return false;
  if (!list(s.Resource).some(p => { const e = expand(p, context); return e !== undefined && glob(e, r.resource); })) return false;
  return Object.entries((s.Condition ?? {}) as Record<string, Record<string, unknown>>).every(([op, keys]) =>
    Object.entries(keys).every(([key, wanted]) => test(op, list(wanted), context[key], context)));
}

/** One identity policy set (or one session policy). */
export function decide(documents: Doc[], r: Request): "allow" | "deny" {
  const matched = documents.flatMap(d => d.Statement).filter(s => applies(s, r));
  if (matched.some(s => s.Effect === "Deny")) return "deny";
  return matched.some(s => s.Effect === "Allow") ? "allow" : "deny";
}
