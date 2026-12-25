export type WaitlistStatus = "queued" | "admitted";

export interface WaitlistEntry {
  id: string;
  email: string;
  name: string;
  features: string[];
  occupation: string;
  useCase: string;
  /** Immutable FIFO sequence; gaps are harmless. */
  position: number;
  status: WaitlistStatus;
  createdAt: string;
  admittedAt: string | null;
  admittedBy: string | null;
}

export interface WaitlistPage {
  entries: WaitlistEntry[];
  total: number;
  queued: number;
  admitted: number;
  /** Total matching the status and search filters, before applying the cursor. */
  matched?: number;
  nextCursor: number | null;
}

export interface WaitlistSubmission {
  email: string;
  name?: string;
  occupation?: string;
  features?: string[];
  useCase?: string;
}

export type WaitlistAdmissionSelection =
  | { mode: "selected"; entryIds: string[] }
  | { mode: "next"; count: number }
  | { mode: "all" };

export interface WaitlistAdmissionPreview {
  id: string;
  mode: WaitlistAdmissionSelection["mode"];
  /** Exact number of queued people captured by this immutable preview. */
  count: number;
  /** First 100 captured people in queue order. */
  entries: WaitlistEntry[];
  createdAt: string;
  expiresAt: string;
}

export interface WaitlistAdmissionBatch {
  requestId: string;
  actorId: string;
  requestedCount: number;
  admittedCount: number;
  createdAt: string;
  mode: WaitlistAdmissionSelection["mode"];
}

export interface WaitlistAdmissionResult {
  count: number;
  requestId: string;
}

export interface WaitlistAdmissionHistoryDetail {
  batch: WaitlistAdmissionBatch;
  entries: WaitlistEntry[];
  nextOffset: number | null;
}

export interface WaitlistAdmissionHistory {
  batches: WaitlistAdmissionBatch[];
}

/** The global switch. `open` admits everyone; the default keeps the waitlist on. */
export interface WaitlistSettings {
  open: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type WaitlistAccessAction = "admit" | "revoke";

export interface WaitlistAccessChange {
  action: WaitlistAccessAction;
  email: string;
  /** False when the address was already in the requested state. */
  changed: boolean;
  /** True when this request ID had already been applied; nothing changed this time. */
  replayed: boolean;
  createdAt: string;
}

export interface WaitlistAccessEvent {
  requestId: string;
  action: WaitlistAccessAction;
  email: string;
  actorId: string;
  changed: boolean;
  createdAt: string;
}

export interface WaitlistRepository {
  /** Admits or revokes one exact email, recording the operator. A request ID applies once. */
  setAccess(action: WaitlistAccessAction, email: string, actorId: string, requestId: string): Promise<WaitlistAccessChange>;
  accessEvents(options: { limit: number }): Promise<WaitlistAccessEvent[]>;
  /** Duplicate addresses preserve the original answers, queue position and grant. */
  join(input: WaitlistSubmission): Promise<void>;
  list(options: { status?: WaitlistStatus; after?: number; limit: number; q?: string }): Promise<WaitlistPage>;
  /** One atomic FIFO operation. The request ID makes a network retry safe. */
  admit(count: number, actorId: string, requestId: string): Promise<WaitlistEntry[]>;
  /** Captures queued IDs now, including a complete snapshot for approve-all. */
  preview(selection: WaitlistAdmissionSelection, actorId: string): Promise<WaitlistAdmissionPreview>;
  /** Applies the saved selection once; retries must keep the same request ID. */
  admitPreview(previewId: string, actorId: string, requestId: string): Promise<WaitlistAdmissionResult>;
  history(options: { limit: number }): Promise<WaitlistAdmissionHistory>;
  historyDetail(requestId: string, options?: { offset?: number; limit?: number }): Promise<WaitlistAdmissionHistoryDetail>;
  admitted(email: string): Promise<boolean>;
  /** Whether this address is in the queue at all. Only for the signed-in owner of the address. */
  joined(email: string): Promise<boolean>;
  settings(): Promise<WaitlistSettings>;
  setOpen(open: boolean, actorId: string): Promise<WaitlistSettings>;
  consumeRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}
