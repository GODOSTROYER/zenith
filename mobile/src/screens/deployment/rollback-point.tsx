import { RotateCcw } from "lucide-react-native";
import { View } from "react-native";

import { RevisionTag } from "@/components/domain";
import { Button, Section, Text } from "@/components/ui";
import { rev, titleCase } from "@/lib/format";
import { useTheme } from "@/theme";

export interface RollbackPointProps {
  envName: string;
  /** number of the revision the environment ran before this deployment */
  previousNumber: number | undefined;
  /** opens the rollback plan; absent when this was the environment's first deployment */
  onRollBack: (() => void) | undefined;
}

/** Every deployment leaves a way back: the revision the environment ran before it. */
export function RollbackPoint({ envName, previousNumber, onRollBack }: RollbackPointProps) {
  const t = useTheme();

  if (!onRollBack)
    return (
      <Section title="Rollback point">
        <Text variant="secondary" tone="mute">
          {`This was the first deployment to ${envName}. There is no earlier revision to return to yet.`}
        </Text>
      </Section>
    );

  return (
    <Section title="Rollback point" footnote="Rolling back opens a plan first. Nothing changes until you confirm it.">
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
        <RevisionTag number={previousNumber} />
        <Text variant="secondary" tone="mute" style={{ flex: 1 }}>
          {`${titleCase(envName)} ran this revision before the deployment.`}
        </Text>
      </View>
      <Button title={previousNumber === undefined ? "Roll back" : `Roll back to ${rev(previousNumber)}`} icon={RotateCcw} variant="secondary" full onPress={onRollBack} />
    </Section>
  );
}
