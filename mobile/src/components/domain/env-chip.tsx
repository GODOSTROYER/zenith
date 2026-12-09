import { Chip } from "@/components/ui";
import type { EnvironmentClass } from "@/lib/types";

/**
 * Environment name with its class. Production always carries the amber `prod`
 * ring — and says so even when the environment was given another name.
 */
export function EnvChip({ name, envClass }: { name: string; envClass: EnvironmentClass }) {
  if (envClass === "production") {
    return <Chip label={/prod/i.test(name) ? name : `${name} · prod`} tone="prod" outline />;
  }
  return <Chip label={name} tone="neutral" />;
}
