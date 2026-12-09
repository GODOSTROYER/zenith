import { Text, type Tone } from "@/components/ui";
import type { Environment, Project } from "@/lib/types";

interface PlaceLineProps {
  project: Project | undefined;
  environment: Environment | undefined;
  variant?: "bodyStrong" | "secondary" | "meta";
  tone?: Tone;
}

/** "Checkout · production" on one line. A production environment's name always carries the amber `prod` tone. */
export function PlaceLine({ project, environment, variant = "secondary", tone = "mute" }: PlaceLineProps) {
  return (
    <Text variant={variant} tone={tone} numberOfLines={1} style={{ flexShrink: 1 }}>
      {project?.name ?? "Workspace"}
      {environment ? (
        <>
          {" · "}
          <Text variant={variant} tone={environment.class === "production" ? "prod" : tone}>
            {environment.name}
          </Text>
        </>
      ) : null}
    </Text>
  );
}
