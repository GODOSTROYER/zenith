"use client";
/**
 * Workspace API keys — every member's API keys in the active workspace, for admins.
 * Admins can revoke any active key; owners keep creating their own keys on
 * the Account screen.
 */
import { useState } from "react";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Table, type TableColumn } from "@/components/ui/table";
import { TimeAgo } from "@/components/ui/time-ago";
import { useToasts } from "@/components/ui/toast";
import {
  KeyExpiry,
  KeyLastUsed,
  KeyScopes,
  KeyStatusChip,
  KeysError,
  KeysLoading,
  RevokeKeyDialog,
  mutedRow,
  useApiKeys,
} from "../../account/account-api-keys";
import { API_KEYS_PATH, ownerLabel, sortKeys, type ApiKeyView } from "../../account/api-keys-format";

type Filter = "active" | "all";

export function WorkspaceKeysCard({ currentUserId }: { currentUserId?: string }) {
  const toasts = useToasts();
  const { data, error, loading, reload } = useApiKeys<{ keys: ApiKeyView[] }>(`${API_KEYS_PATH}?all=1`);
  const [filter, setFilter] = useState<Filter>("active");
  const [revoking, setRevoking] = useState<ApiKeyView>();
  const [revokeOpen, setRevokeOpen] = useState(false);

  const all = data ? sortKeys(data.keys ?? []) : [];
  const rows = filter === "active" ? all.filter((k) => k.status === "active") : all;
  const activeCount = all.filter((k) => k.status === "active").length;

  const columns: TableColumn<ApiKeyView>[] = [
    {
      key: "owner",
      header: "Owner",
      sortable: true,
      sortValue: (k) => ownerLabel(k).toLowerCase(),
      render: (k) => (
        <span className="block min-w-[9rem]">
          <span className="block break-words">
            {ownerLabel(k)}
            {k.ownerId === currentUserId && <span className="text-ink-mute"> (you)</span>}
          </span>
          {k.ownerName && k.ownerEmail && (
            <span className="block break-all text-[12px] text-ink-mute">{k.ownerEmail}</span>
          )}
        </span>
      ),
    },
    {
      key: "name",
      header: "Name",
      sortable: true,
      sortValue: (k) => k.name.toLowerCase(),
      render: (k) => (
        <span className="block min-w-[9rem]">
          <span className="block break-words font-medium">{k.name}</span>
          <span className="block font-mono text-[12px] text-ink-mute">{k.prefix}</span>
        </span>
      ),
    },
    { key: "scopes", header: "Access", render: (k) => <KeyScopes apiKey={k} owner="their" /> },
    {
      key: "created",
      header: "Created",
      sortable: true,
      sortValue: (k) => new Date(k.createdAt).getTime() || 0,
      render: (k) => <TimeAgo iso={k.createdAt} />,
    },
    {
      key: "used",
      header: "Last used",
      sortable: true,
      sortValue: (k) => (k.lastUsedAt ? new Date(k.lastUsedAt).getTime() || 0 : 0),
      render: (k) => <KeyLastUsed apiKey={k} />,
    },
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
            aria-label={`Revoke ${k.name} owned by ${ownerLabel(k)}`}
            data-testid="workspace-key-revoke"
          >
            Revoke
          </Button>
        ) : null,
    },
  ];

  const filterControl = data && all.length > 0 && (
    <SegmentedControl
      label="Show keys"
      size="sm"
      value={filter}
      onChange={(v) => setFilter(v as Filter)}
      options={[
        { value: "active", label: `Active (${activeCount})` },
        { value: "all", label: `All (${all.length})` },
      ]}
    />
  );

  return (
    <div data-testid="workspace-keys-card">
      <Card
        title="Workspace API keys"
        subtitle="Review every member's API keys in this workspace and revoke any you no longer trust."
        actions={filterControl || undefined}
        padded={!(data && all.length > 0)}
      >
        {!data && loading ? (
          <KeysLoading label="Loading workspace API keys" />
        ) : error && !data ? (
          <KeysError error={error} onRetry={reload} testId="workspace-keys-error" />
        ) : all.length === 0 ? (
          <div data-testid="workspace-keys-empty">
            <EmptyState
              icon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
              title="No API keys in this workspace"
              body="When members create API keys for scripts or CI, they appear here so you can review and revoke them."
              action={
                <Link href="/account#api-keys" className="text-[13px] font-medium text-signal-text hover:underline underline-offset-4">
                  Create your own key
                </Link>
              }
            />
          </div>
        ) : (
          <>
            {error && (
              <div className="border-b border-line p-4">
                <KeysError error={error} onRetry={reload} testId="workspace-keys-error" />
              </div>
            )}
            <Table
              caption="All API keys in this workspace"
              columns={columns}
              rows={rows}
              rowKey={(k) => k.id}
              rowClassName={mutedRow}
              rowData={(k) => ({
                "data-testid": "workspace-key-row",
                "data-key-id": k.id,
                "data-status": k.status,
              })}
              stickyHeader={false}
              empty={
                <p className="px-4 py-6 text-center text-[13px] text-ink-mute">
                  No active keys. Choose All to see revoked and expired keys.
                </p>
              }
            />
          </>
        )}
      </Card>

      <RevokeKeyDialog
        open={revokeOpen}
        apiKey={revoking}
        confirmTestId="workspace-key-revoke-confirm"
        ownerNote={
          revoking && revoking.ownerId !== currentUserId
            ? `This key belongs to ${ownerLabel(revoking)}. Let them know so they can replace it.`
            : undefined
        }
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
