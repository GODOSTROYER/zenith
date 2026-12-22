/** Cloud-connection names can come from provider defaults (including account numbers)
 * or administrators. List/confirm surfaces should never echo locator-shaped labels. */
export function safeCloudLabel(raw: string | undefined, fallback: string): string {
  if (!raw || /(?:https?:\/\/|\barn:|vault:|@|[\u0000-\u001f\u007f])/iu.test(raw)) return fallback;
  const label = raw.trim().replace(/\d{12}/g, account => "•••• " + account.slice(-4)).replace(/\s+/g, " ");
  return label && label.length <= 100 ? label : fallback;
}
