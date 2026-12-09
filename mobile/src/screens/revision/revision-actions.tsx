import { Rocket, Undo2 } from "lucide-react-native";

import { Icon, Row, RowGroup, Section, Text } from "@/components/ui";
import { rev } from "@/lib/format";
import type { Environment, Revision, Role } from "@/lib/types";

export interface RevisionActionsProps {
  revision: Revision;
  /** project environments in listing order */
  environments: Environment[];
  /** the project's revisions, to name what each environment runs now */
  revisions: Revision[];
  role: Role | null | undefined;
  /** open the plan for moving `environmentId` to this revision — nothing executes here */
  onPlan: (environmentId: string) => void;
}

/**
 * One row per environment that runs something else: roll it back (it is on a
 * newer revision) or deploy this one (it is on an older one, or on nothing).
 * Every row opens the plan; applying is the deploy screen's decision.
 */
export function RevisionActions({ revision, environments, revisions, role, onPlan }: RevisionActionsProps) {
  const tag = rev(revision.number);
  const targets = environments.filter((e) => e.deployedRevisionId !== revision.id);
  const viewer = role === "viewer";

  if (environments.length === 0)
    return (
      <Section title="Deploy this revision">
        <Text variant="secondary" tone="mute">
          This project has no environment to deploy to.
        </Text>
      </Section>
    );

  if (targets.length === 0)
    return (
      <Section title="Deploy this revision">
        <Text variant="secondary" tone="mute">{`Every environment already runs ${tag}.`}</Text>
      </Section>
    );

  return (
    <Section
      title="Deploy this revision"
      footnote={viewer ? "Viewers can read history but cannot deploy or roll back. Ask an admin or editor of this workspace." : "Opens the plan first. Nothing applies until you confirm it there."}>
      <RowGroup>
        {targets.map((e) => {
          const running = e.deployedRevisionId ? revisions.find((r) => r.id === e.deployedRevisionId)?.number : undefined;
          const rollback = running !== undefined && running > revision.number;
          return (
            <Row
              key={e.id}
              title={rollback ? `Roll back ${e.name} to ${tag}` : `Deploy ${tag} to ${e.name}`}
              subtitle={!e.deployedRevisionId ? "Nothing deployed yet" : running === undefined ? "Running another revision now" : `Running ${rev(running)} now`}
              leading={<Icon icon={rollback ? Undo2 : Rocket} tone={e.class === "production" ? "prod" : "mute"} />}
              disabled={viewer}
              onPress={() => onPlan(e.id)}
            />
          );
        })}
      </RowGroup>
    </Section>
  );
}
