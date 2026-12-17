export const BACKUP_VIEWS = ["list","schedule","progress","restore","copy","stopped","verify","switch","approval","verified"] as const;
export type BackupView = (typeof BACKUP_VIEWS)[number];

export function backupView(raw?: string): BackupView {
  return BACKUP_VIEWS.find(view=>view===raw)??"list";
}
export function priorBackupView(view: BackupView): BackupView {
  switch(view){
    case "copy":case "stopped": return "restore";
    case "verify": return "copy";
    case "switch": return "verify";
    case "approval": return "switch";
    case "verified": return "list";
    default: return "list";
  }
}
/** Strictly a local example flow. A read or write stub is never evidence of real protection. */
export function restorePreviewDestination(archived: boolean): BackupView {
  return archived ? "stopped":"copy";
}
export function backupUtc(iso?: string) {
  if (!iso) return "Not available";
  const dt = new Date(iso);
  return Number.isFinite(+dt) ? new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"UTC",hourCycle:"h23"}).format(dt)+" UTC" : "Not available";
}
