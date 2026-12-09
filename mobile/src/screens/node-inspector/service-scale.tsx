import { useRef, useState } from "react";
import { View } from "react-native";

import { Button, ErrorNote, Section, SegmentedControl, Stepper, Surface, Text } from "@/components/ui";
import type { ServicePatch } from "@/lib/client/contract";
import { useUpdateService } from "@/lib/queries";
import type { Role, Service, ServiceSize } from "@/lib/types";
import { useTheme } from "@/theme";

const SIZES: { value: ServiceSize; label: string }[] = [
  { value: "nano", label: "Nano" },
  { value: "small", label: "Small" },
  { value: "standard", label: "Standard" },
  { value: "performance", label: "Performance" },
];

/** The manifest allows 0–10 replicas; from a phone the floor is one, so a slip cannot scale a service to nothing. */
const MAX_REPLICAS = 10;

/** An edit on its way to the working manifest, with the value it replaced. */
interface Pending<T> {
  value: T;
  base: T;
}

export interface ServiceScaleProps {
  projectId: string;
  service: Service;
  /** the caller's workspace role; unknown reaches everything, as on the server */
  role: Role | null | undefined;
  /** how the service already differs from what the environment runs, in words */
  difference?: string;
  /** open the plan for the environment; absent when there is none to deploy to */
  onReviewPlan?: () => void;
}

/**
 * Replicas and size. Plan-first: an edit lands in the working manifest and
 * nowhere else, and the section then says so and offers the plan.
 */
export function ServiceScale({ projectId, service, role, difference, onReviewPlan }: ServiceScaleProps) {
  const t = useTheme();
  const update = useUpdateService(projectId);
  const [replicasEdit, setReplicasEdit] = useState<Pending<number> | null>(null);
  const [sizeEdit, setSizeEdit] = useState<Pending<ServiceSize> | null>(null);
  const [saved, setSaved] = useState(false);
  const latest = useRef(0);

  const blocked =
    service.ownership !== "managed"
      ? `This service is ${service.ownership}: Zenith does not operate it, so it cannot be scaled from here.`
      : role === "viewer"
        ? "Viewers can read the system but not change it. Ask an editor or an admin to scale this service."
        : undefined;

  // An edit shows until the manifest moves off the value it replaced — optimistic, and never ahead of a refusal.
  const live = <T,>(edit: Pending<T> | null, current: T): T => (edit && (update.isPending || current === edit.base) ? edit.value : current);
  const replicas = live(replicasEdit, service.replicas);
  const size = live(sizeEdit, service.size);

  const send = (patch: ServicePatch) => {
    const call = ++latest.current;
    update.mutate(
      { serviceId: service.id, patch },
      {
        onSuccess: () => setSaved(true),
        onError: () => {
          if (call !== latest.current) return;
          setReplicasEdit(null);
          setSizeEdit(null);
        },
      },
    );
  };

  const note = saved ? "Change saved to the working manifest. Nothing is applied until you deploy." : difference;

  return (
    <Section title="Scale" footnote={blocked}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.lg, minHeight: t.hit }}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" tone={blocked ? "mute" : "ink"}>
            Replicas
          </Text>
          <Text variant="meta" tone="faint">
            Copies running at once
          </Text>
        </View>
        <Stepper
          label="Replicas"
          value={replicas}
          min={Math.min(1, service.replicas)}
          max={MAX_REPLICAS}
          disabled={!!blocked}
          onChange={(next) => {
            setReplicasEdit({ value: next, base: service.replicas });
            send({ replicas: next });
          }}
        />
      </View>

      <View style={{ gap: t.space.sm }}>
        <Text variant="bodyStrong" tone={blocked ? "mute" : "ink"}>
          Size
        </Text>
        <SegmentedControl
          label="Size"
          options={SIZES}
          value={size}
          full={false}
          disabled={!!blocked}
          onChange={(next) => {
            setSizeEdit({ value: next, base: service.size });
            send({ size: next });
          }}
        />
      </View>

      {update.error ? <ErrorNote error={update.error} title="The change was not saved" /> : null}

      {note ? (
        <Surface proposed>
          <Text variant="secondary" selectable>
            {note}
          </Text>
          <Button title="Review plan" size="sm" full disabled={!onReviewPlan} disabledReason="This project has no environment to deploy to." onPress={onReviewPlan} />
        </Surface>
      ) : null}
    </Section>
  );
}
