import { FlaskConical } from "lucide-react-native";

import { Chip } from "@/components/ui";

/** Marks sandbox output: computed by the simulated engine, not measured on a real cloud. */
export function SimulatedChip() {
  return <Chip label="Simulated" tone="neutral" outline icon={FlaskConical} />;
}
