import { Stack } from "expo-router";
import { Check, Users } from "lucide-react-native";
import { ActivityIndicator, View } from "react-native";

import { RoleChip } from "@/components/domain";
import { Avatar, EmptyState, ErrorNote, Icon, Row, RowGroup, Screen, Section, Skeleton, SkeletonRows, Text, useToast } from "@/components/ui";
import type { ZenithError } from "@/lib/client/contract";
import { haptic } from "@/lib/haptics";
import { useBootstrap, useSelectWorkspace } from "@/lib/queries";
import type { Member, Role, WorkspaceRow } from "@/lib/types";
import { usePullRefresh } from "@/screens/account/use-pull-refresh";
import { useTheme } from "@/theme";

import { RoleGuide } from "./role-guide";

const RANK: Record<Role, number> = { admin: 0, editor: 1, viewer: 2 };

/** Owner first, then admins, editors, viewers; by name within a role. */
function sortMembers(members: Member[], ownerId: string | undefined): Member[] {
  return [...members].sort((a, b) => Number(b.id === ownerId) - Number(a.id === ownerId) || RANK[a.role] - RANK[b.role] || a.name.localeCompare(b.name));
}

/** The workspace you are in: its name, who is in it, and what each role may do. */
export function WorkspaceScreen() {
  const t = useTheme();
  const toast = useToast();
  const boot = useBootstrap();
  const select = useSelectWorkspace();
  const refresh = usePullRefresh(boot.refetch);
  const data = boot.data;

  const switchTo = (target: WorkspaceRow) => {
    if (select.isPending) return;
    haptic.select();
    select.mutate(target.id, {
      onSuccess: () => toast.show({ title: `Switched to ${target.name}`, tone: "neutral" }),
      onError: (error) => toast.show({ title: `Could not switch to ${target.name}`, body: [error.message, (error as ZenithError).fix].filter(Boolean).join(" "), tone: "err" }),
    });
  };

  if (!data) {
    return (
      <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
        <Stack.Screen options={{ title: "Workspace" }} />
        {boot.isPending ? (
          <>
            <View style={{ gap: t.space.sm }}>
              <Skeleton width="60%" height={32} />
              <Skeleton width="35%" height={14} />
            </View>
            <SkeletonRows count={4} />
          </>
        ) : (
          <ErrorNote error={boot.error} onRetry={() => void boot.refetch()} title="Could not load the workspace" />
        )}
      </Screen>
    );
  }

  const { workspace, workspaces, role, user } = data;
  const members = sortMembers(data.members, workspace.ownerId);
  const switchingTo = select.isPending ? select.variables : undefined;

  return (
    <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
      <Stack.Screen options={{ title: "Workspace" }} />

      <View style={{ gap: t.space.sm }}>
        <Text variant="title" selectable>
          {workspace.name}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md, flexWrap: "wrap" }}>
          <Text variant="mono" tone="mute" selectable>
            {workspace.slug}
          </Text>
          {role ? <RoleChip role={role} /> : null}
        </View>
      </View>

      {workspaces.length > 1 ? (
        <Section title="Switch workspace" footnote="Everything in the app follows the workspace you pick.">
          <RowGroup>
            {workspaces.map((row) => {
              const current = row.id === workspace.id;
              return (
                <Row
                  key={row.id}
                  title={row.name}
                  subtitle={current ? "Current workspace" : undefined}
                  chevron={false}
                  disabled={select.isPending && !current && switchingTo !== row.id}
                  onPress={current ? undefined : () => switchTo(row)}
                  trailing={
                    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
                      <RoleChip role={row.role} />
                      <View style={{ width: t.space.gutter, alignItems: "center" }}>
                        {switchingTo === row.id ? <ActivityIndicator size="small" color={t.c.inkMute} /> : current ? <Icon icon={Check} tone="signal" size={18} strokeWidth={2} /> : null}
                      </View>
                    </View>
                  }
                />
              );
            })}
          </RowGroup>
        </Section>
      ) : null}

      <Section title={members.length > 0 ? `Members · ${members.length}` : "Members"} footnote="Invite and manage members on the web.">
        {members.length > 0 ? (
          <RowGroup>
            {members.map((member) => {
              const owner = member.id === workspace.ownerId;
              return (
                <Row
                  key={member.id}
                  title={member.id === user?.id ? `${member.name} (you)` : member.name}
                  subtitle={owner ? `Owner · ${member.email}` : member.email}
                  leading={<Avatar name={member.name} />}
                  trailing={<RoleChip role={member.role} />}
                />
              );
            })}
          </RowGroup>
        ) : (
          <EmptyState
            icon={Users}
            title="No members listed"
            body={data.auth.configured ? "People appear here once they join this workspace." : "This data source runs without accounts, so there is one operator and nobody to list."}
          />
        )}
      </Section>

      <Section title="Roles">
        <RoleGuide yours={role} />
      </Section>
    </Screen>
  );
}
