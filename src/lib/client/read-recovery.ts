/** Classify only the response status, never user-visible upstream error text. */
export function readDisposition(error?: { status?: number } | null): "sign-in"|"access"|"transient" {
  return error?.status === 401 ? "sign-in" : error?.status === 403 || error?.status === 404 ? "access" : "transient";
}
export const lostReadAccess = (error?: { status?: number } | null): boolean => Boolean(error) && readDisposition(error) !== "transient";
