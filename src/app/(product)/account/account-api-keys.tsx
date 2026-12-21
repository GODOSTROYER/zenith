"use client";
/**
 * Your API keys for the active workspace: list, create (secret shown once),
 * revoke. The workspace inventory reuses the pieces exported below.
 *
 * The secret only ever lives in the create dialog's state and is dropped the
 * moment the dialog closes — never in storage, never in the list.
 */
import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, Plus } from "lucide-react";
import { api, useJson } from "@/lib/client/api";
import { fmtDate } from "@/lib/format";
import { errorText } from "@/components/screens/use-run-action";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip } from "@/components/ui/chip";
import { CodeBlock } from "@/components/ui/code-block";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, type TableColumn } from "@/components/ui/table";
import { TimeAgo } from "@/components/ui/time-ago";
import { useToasts } from "@/components/ui/toast";
import {
  API_KEYS_PATH,
  DEFAULT_EXPIRY,
  EXPIRY_OPTIONS,
  NAME_MAX,
  SCOPE_ORDER,
  cappedScopes,
  curlExample,
  expiryDays,
  expiryLabel,
  orderScopes,
  scopeDescription,
  scopeDisabledReason,
  scopeLabel,
  sortKeys,
  statusLabel,
  statusTone,
  toggleScope,
  validateName,
  type ApiKeyScope,
  type ApiKeyView,
  type WorkspaceRole,
} from "./api-keys-format";

/* ------------------------------ shared pieces ----------------------------- */

const SAME_ORIGIN: RequestInit = { credentials: "same-origin" };

/** Message plus fix, as one sentence pair for a callout or field error. */
export function apiErrorText(e: unknown): string {
  const { message, fix } = errorText(e);
  return fix ? `${message} ${fix}` : message;
}

interface Loaded<T> {
  data?: T;
  error?: unknown;
  loading: boolean;
  reload: () => void;
}

/**
 * The shared JSON reader (same-origin, cookies included by default), with no
 * polling: the list changes only when someone acts, and acting reloads it.
 * Keeps the last good data visible while refetching.
 */
export function useApiKeys<T>(url: string): Loaded<T> {
  const { data, error, loading, refresh } = useJson<T>(url, 0);
  return { data, error, loading, reload: refresh };
}

export function KeysLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2">
      <Skeleton height={16} width="40%" />
      <Skeleton height={36} />
      <Skeleton height={36} />
      <Skeleton height={36} />
    </div>
  );
}

export function KeysError({
  error,
  onRetry,
  testId,
}: {
  error: unknown;
  onRetry: () => void;
  testId: string;
}) {
  const { message, fix } = errorText(error);
  return (
    <div data-testid={testId}>
      <Callout
        tone="err"
        title="API keys could not be loaded"
        actions={
          <Button size="sm" variant="quiet" onClick={onRetry}>
            Retry
          </Button>
        }
      >
        <p className="text-ink">{message}</p>
        {fix && <p className="mt-1 text-ink-mute">{fix}</p>}
      </Callout>
    </div>
  );
}

export function KeyStatusChip({ status }: { status: ApiKeyView["status"] }) {
  return <Chip tone={statusTone(status)}>{statusLabel(status)}</Chip>;
}

/** Scope chips; scopes the owner's current role no longer allows are struck through. */
export function KeyScopes({ apiKey, owner = "your" }: { apiKey: ApiKeyView; owner?: "your" | "their" }) {
  const capped = cappedScopes(apiKey);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-1">
        {orderScopes(apiKey.scopes).map((s) => {
          const lost = capped.includes(s);
          return (
            <Chip
              key={s}
              tone="neutral"
              title={lost ? `Not in effect: limited by ${owner} current role` : scopeDescription(s)}
              className={lost ? "line-through" : undefined}
            >
              {scopeLabel(s)}
            </Chip>
          );
        })}
      </div>
      {capped.length > 0 && apiKey.status === "active" && (
        <p className="text-[12px] text-ink-faint">Limited by {owner} role</p>
      )}
    </div>
  );
}

export function KeyLastUsed({ apiKey }: { apiKey: ApiKeyView }) {
  if (!apiKey.lastUsedAt) return <span className="text-ink-faint">Never used</span>;
  return (
    <span className="block">
      <TimeAgo iso={apiKey.lastUsedAt} />
      {apiKey.lastUsedIp && (
        <span className="block font-mono text-[12px] text-ink-faint">{apiKey.lastUsedIp}</span>
      )}
    </span>
  );
}

export function KeyExpiry({ apiKey }: { apiKey: ApiKeyView }) {
  // Read the clock once per render; the column is coarse (days), not live.
  const [now] = useState(() => Date.now());
  return (
    <span title={apiKey.expiresAt ? fmtDate(apiKey.expiresAt) : undefined} className="whitespace-nowrap">
      {expiryLabel(apiKey, now, (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" }))}
    </span>
  );
}

/** Revoked and expired rows read as history, not as live credentials. */
export const mutedRow = (k: ApiKeyView) =>
  k.status === "active" ? undefined : "[&>td]:text-ink-mute";

/**
 * Confirm-then-revoke. On success hands the
 * updated key back so the caller can refresh.
 */
export function RevokeKeyDialog({
  open,
  apiKey,
  onClose,
  onRevoked,
  confirmTestId,
  ownerNote,
}: {
  open: boolean;
  /** the key to revoke; kept by the caller after close so the exit animation has content */
  apiKey?: ApiKeyView;
  onClose: () => void;
  onRevoked: (key: ApiKeyView) => void;
  confirmTestId: string;
  /** extra sentence when revoking someone else's key */
  ownerNote?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const key = apiKey;

  useEffect(() => {
    if (open) setError(undefined);
  }, [open]);

  const revoke = async () => {
    if (!key) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ key: ApiKeyView }>(
        `${API_KEYS_PATH}/${encodeURIComponent(key.id)}/revoke`,
        { ...SAME_ORIGIN, method: "POST", body: "{}" }
      );
      onRevoked(res.key);
    } catch (e) {
      setError(apiErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open && Boolean(apiKey)}
      onClose={busy ? () => {} : onClose}
      tone="danger"
      title="Revoke API key"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            busy={busy}
            onClick={() => void revoke()}
            data-testid={confirmTestId}
          >
            Revoke key
          </Button>
        </>
      }
    >
      {key && (
        <div className="space-y-3 text-[13px] text-ink">
          <p>
            Revoke <strong className="font-medium">{key.name}</strong>{" "}
            (<span className="font-mono text-[12.5px]">{key.prefix}</span>)?
          </p>
          <p className="text-ink-mute">
            Any script or service using this key is refused on its next request. This cannot be
            undone; create a new key if you need access again.
          </p>
          {ownerNote && <p className="text-ink-mute">{ownerNote}</p>}
          {error && (
            <Callout tone="err" compact>
              {error}
            </Callout>
          )}
        </div>
      )}
    </Dialog>
  );
}

/* ------------------------------- create dialog ------------------------------ */

interface ListResponse {
  keys: ApiKeyView[];
  role: WorkspaceRole;
  allowedScopes: ApiKeyScope[];
}

function CreateKeyDialog({
  open,
  onClose,
  role,
  allowedScopes,
}: {
  open: boolean;
  /** `created` is true when a key was made, so the list should refresh */
  onClose: (created: boolean) => void;
  role?: WorkspaceRole;
  allowedScopes: ApiKeyScope[];
}) {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiKeyScope[]>(["read"]);
  const [expiry, setExpiry] = useState(DEFAULT_EXPIRY);
  const [nameError, setNameError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ key: ApiKeyView; secret: string }>();
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  // A fresh form every time it opens; the secret never survives a close.
  useEffect(() => {
    if (!open) {
      setCreated(undefined);
      return;
    }
    setName("");
    setScopes(["read"]);
    setExpiry(DEFAULT_EXPIRY);
    setNameError(undefined);
    setError(undefined);
    setBusy(false);
  }, [open]);

  const close = () => {
    if (busy) return;
    const made = Boolean(created);
    setCreated(undefined);
    onClose(made);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const checked = validateName(name);
    setNameError(checked.error);
    if (checked.error) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ key: ApiKeyView; secret: string }>(API_KEYS_PATH, {
        ...SAME_ORIGIN,
        method: "POST",
        body: JSON.stringify({
          name: checked.name,
          scopes: orderScopes(scopes.filter((s) => s === "read" || allowedScopes.includes(s))),
          expiresInDays: expiryDays(expiry),
        }),
      });
      setCreated(res);
    } catch (err) {
      setError(apiErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <Dialog
        open={open}
        onClose={close}
        width={560}
        title="Copy your API key"
        description={`“${created.key.name}” is ready. Use it as a bearer token.`}
        footer={
          <Button variant="primary" onClick={close} data-testid="api-key-done">
            Done
          </Button>
        }
      >
        <div className="space-y-4">
          <Callout tone="warn" title="This is the only time the secret is shown. Store it now.">
            Put it in your password manager or your CI secret store. If you lose it, revoke this key
            and create a new one.
          </Callout>
          <div className="flex items-start gap-2 rounded-card border border-line bg-bg1 px-3 py-2.5">
            <code
              data-testid="api-key-secret"
              className="min-w-0 flex-1 select-all break-all font-mono text-[12.5px] text-ink"
            >
              {created.secret}
            </code>
            <CopyButton value={created.secret} what="API key" />
          </div>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium text-ink">Try it</p>
            <CodeBlock title="shell" code={curlExample(origin, created.secret)} copy wrap />
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      width={520}
      title="Create API key"
      description="For scripts, CI and other tools that call Zenith on your behalf in this workspace."
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="api-key-create-form"
            busy={busy}
            data-testid="api-key-submit"
          >
            Create key
          </Button>
        </>
      }
    >
      <form id="api-key-create-form" className="space-y-5" onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label="Name"
          required
          error={nameError}
          help="Something that tells you where it is used, such as “GitHub Actions deploy”."
        >
          <Input
            data-testid="api-key-name"
            value={name}
            maxLength={NAME_MAX}
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
              if (nameError) setNameError(undefined);
            }}
          />
        </Field>

        <fieldset className="space-y-2.5">
          <legend className="mb-2 text-[13px] font-medium text-ink">Access</legend>
          {SCOPE_ORDER.map((s) => {
            const reason = scopeDisabledReason(s, allowedScopes, role);
            const disabled = s === "read" || Boolean(reason);
            return (
              <Checkbox
                key={s}
                className="flex"
                data-testid={s === "read" ? undefined : `api-key-scope-${s}`}
                label={scopeLabel(s)}
                help={
                  s !== "read" && reason ? `${scopeDescription(s)} ${reason}` : scopeDescription(s)
                }
                checked={s === "read" || scopes.includes(s)}
                disabled={disabled}
                disabledReason={reason}
                onChange={(on) => setScopes((cur) => toggleScope(cur, s, on))}
              />
            );
          })}
          <p className="text-[12px] text-ink-faint">
            A key never exceeds your role. If your role is lowered later, the key loses that access too.
          </p>
        </fieldset>

        <Field label="Expires" help="Shorter-lived keys limit the damage if one leaks.">
          <Select
            data-testid="api-key-expiry"
            options={[...EXPIRY_OPTIONS]}
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          />
        </Field>

        {error && (
          <Callout tone="err" compact>
            {error}
          </Callout>
        )}
      </form>
    </Dialog>
  );
}

/* ---------------------------------- card ---------------------------------- */

export function ApiKeysCard() {
  const { boot } = useShell();
  const toasts = useToasts();
  const { data, error, loading, reload } = useApiKeys<ListResponse>(API_KEYS_PATH);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyView>();
  const [revokeOpen, setRevokeOpen] = useState(false);

  const keys = data ? sortKeys(data.keys ?? []) : [];
  const workspace = boot?.workspace.name;

  const createButton = (
    <Button
      variant="primary"
      size="sm"
      icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
      onClick={() => setCreating(true)}
      disabled={!data}
      disabledReason={!data ? "Available once your keys have loaded." : undefined}
      data-testid="api-key-create"
    >
      Create API key
    </Button>
  );

  const columns: TableColumn<ApiKeyView>[] = [
    {
      key: "name",
      header: "Name",
      render: (k) => (
        <span className="block min-w-[10rem]">
          <span className="block break-words font-medium">{k.name}</span>
          <span className="block font-mono text-[12px] text-ink-mute">{k.prefix}</span>
        </span>
      ),
    },
    { key: "scopes", header: "Access", render: (k) => <KeyScopes apiKey={k} /> },
    {
      key: "created",
      header: "Created",
      render: (k) => <TimeAgo iso={k.createdAt} />,
    },
    { key: "used", header: "Last used", render: (k) => <KeyLastUsed apiKey={k} /> },
    { key: "expires", header: "Expires", render: (k) => <KeyExpiry apiKey={k} /> },
    { key: "status", header: "Status", render: (k) => <KeyStatusChip status={k.status} /> },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      render: (k) =>
        k.status === "active" ? (
          <Button
            size="sm"
            variant="quiet"
            onClick={() => {
              setRevoking(k);
              setRevokeOpen(true);
            }}
            aria-label={`Revoke ${k.name}`}
            data-testid="api-key-revoke"
          >
            Revoke
          </Button>
        ) : null,
    },
  ];

  return (
    <div data-testid="api-keys-card">
      <Card
        title="API keys"
        subtitle={
          workspace
            ? `Let scripts and CI call Zenith as you in ${workspace}.`
            : "Let scripts and CI call Zenith as you in this workspace."
        }
        actions={data && keys.length > 0 ? createButton : undefined}
        padded={!(data && keys.length > 0)}
      >
        {!data && loading ? (
          <KeysLoading label="Loading API keys" />
        ) : error && !data ? (
          <KeysError error={error} onRetry={reload} testId="api-keys-error" />
        ) : keys.length === 0 ? (
          <div data-testid="api-keys-empty">
            <EmptyState
              icon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
              title="No API keys yet"
              body="An API key lets a script, CI job or other tool use the Zenith API with up to your access in this workspace. You see the secret once, when you create it."
              action={createButton}
            />
          </div>
        ) : (
          <>
            {error && (
              <div className="border-b border-line p-4">
                <KeysError error={error} onRetry={reload} testId="api-keys-error" />
              </div>
            )}
            <Table
              caption="Your API keys"
              columns={columns}
              rows={keys}
              rowKey={(k) => k.id}
              rowClassName={mutedRow}
              rowData={(k) => ({
                "data-testid": "api-key-row",
                "data-key-id": k.id,
                "data-status": k.status,
              })}
              stickyHeader={false}
            />
          </>
        )}
      </Card>

      <CreateKeyDialog
        open={creating}
        role={data?.role}
        allowedScopes={data?.allowedScopes ?? ["read"]}
        onClose={(created) => {
          setCreating(false);
          if (created) reload();
        }}
      />

      <RevokeKeyDialog
        open={revokeOpen}
        apiKey={revoking}
        confirmTestId="api-key-revoke-confirm"
        onClose={() => setRevokeOpen(false)}
        onRevoked={(k) => {
          setRevokeOpen(false);
          toasts.push({
            kind: "ok",
            title: "API key revoked",
            body: `“${k.name}” stops working on its next request.`,
          });
          reload();
        }}
      />
    </div>
  );
}
