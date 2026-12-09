import { FilterChips, SegmentedControl } from "@/components/ui";
import type { Environment } from "@/lib/types";

/** Production is named as such even when the environment was called something else ("eu-main"). */
const labelFor = (environment: Environment) =>
  environment.class === "production" && !/prod/i.test(environment.name) ? `Production · ${environment.name}` : environment.name;

/**
 * Which environment everything below describes. Expects environments already
 * in sandbox → staging → production order. A single environment has nothing to
 * switch, so nothing renders — the hero's chip still names it.
 */
export function EnvironmentSwitcher({ environments, value, onChange }: { environments: Environment[]; value: string; onChange: (environmentId: string) => void }) {
  if (environments.length < 2) return null;
  const options = environments.map((environment) => ({ value: environment.id, label: labelFor(environment) }));
  return environments.length > 3 ? <FilterChips options={options} value={value} onChange={onChange} /> : <SegmentedControl options={options} value={value} onChange={onChange} />;
}
