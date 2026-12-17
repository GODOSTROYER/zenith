import { isPointerKey, looksSecretKey, REDACTED, stripUrlCredentials } from "@/lib/resources/secrets";
import type { DriftItem } from "@/lib/drift";

/** Presentation only. Never replace the revision, inputs to an action, or editable source with this value. */
export function sensitiveReviewKey(field: string): boolean {
  return field.split(/[.:[\]]+/).some(key => looksSecretKey(key) && !isPointerKey(key));
}
export function reviewScalar(value: string, field = ""): string {
  return sensitiveReviewKey(field) && value ? REDACTED : stripUrlCredentials(value).value;
}
/** Nested resource settings and key/value environment entries can contain old imported inline values. */
export function reviewValue(value: unknown, field = ""): unknown {
  if (Array.isArray(value)) return value.map(item => reviewValue(item, field));
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries(obj).map(([key, val]) => {
      const context = key === "value" && typeof obj.key === "string" ? obj.key : key;
      // Preserve reference names, but remove credential-shaped data even if it is nested in config.
      if (key === "secretRef" && typeof val === "string") return [key, stripUrlCredentials(val).value];
      if (sensitiveReviewKey(field) && key !== "secretRef" && val != null) return [key, REDACTED];
      return [key, reviewValue(val, context)];
    }));
  }
  if (typeof value === "string") return reviewScalar(value, field);
  if (typeof value === "number" && sensitiveReviewKey(field)) return REDACTED;
  return value;
}
/** A server-composed drift sentence can repeat exactly the values masked in its field list. */
export function reviewDriftItem(item: DriftItem): DriftItem {
  if (!item.fields?.length) return item;
  let removed = false;
  const fields = item.fields.map(f => {
    const expected = reviewScalar(f.expected, f.field);
    const observed = reviewScalar(f.observed, f.field);
    removed ||= expected !== f.expected || observed !== f.observed;
    return { ...f, expected, observed };
  });
  return { ...item, fields, detail: removed ? `${item.nodeName} has settings that differ from its deployed revision. Credential values are hidden.` : item.detail };
}
