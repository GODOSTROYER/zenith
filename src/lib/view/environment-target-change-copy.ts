import {safeCloudLabel} from "./cloud-label";

interface EnvironmentTargetChangeDescription {
  envName: string;
  currentLabel?: string;
  currentRegion?: string;
  nextLabel: string;
  nextRegion?: string;
  envRegion?: string;
  hasRecordedRevision: boolean;
}

// These are display labels, never action identifiers, account locators,
// provider evidence, or a substitute for the server's scoped eligibility check.
function label(value: string | undefined, fallback: string): string {
  if (!value || /(?:\w+:\/\/|^\s*(?:[a-f\d]{32,}|(?:AKIA|ASIA)[A-Z\d]{16}|(?:sk|gh[pousr])[-_][\w-]{12,})\s*$)/i.test(value)) return fallback;
  return safeCloudLabel(value, fallback);
}
const region = (value?: string) =>
  value && /^[a-z][a-z0-9-]{0,38}$/.test(value) &&
    !/(?:\d{8,}|^[a-f0-9]{24,}$)/u.test(value) ? value : undefined;

export function environmentTargetChangeCopy(input: EnvironmentTargetChangeDescription): {
  summary: string; details: string[]; receipt: string;
} {
  const env = label(input.envName, "this environment");
  const current = label(input.currentLabel, "Not confirmed"), next = label(input.nextLabel, "Selected connection");
  const currentRegion = region(input.currentRegion), nextRegion = region(input.nextRegion), envRegion = region(input.envRegion);
  const identify = (display: string, where?: string) => where ? `${display} · ${where}` : display;
  const details = [
    `Current saved target: ${identify(current, currentRegion)}.`,
    `Proposed target: ${identify(next, nextRegion)}.`,
    "Only the next deployment target changes. Running resources stay where they are; nothing is deployed or deleted.",
  ];
  if (envRegion && nextRegion && envRegion !== nextRegion)
    details.push(`The environment region stays ${envRegion}. Review the proposed target’s ${nextRegion} region before deploying.`);
  if (current.toLocaleLowerCase("en-US") === next.toLocaleLowerCase("en-US") && currentRegion === nextRegion)
    details.push("These connections have the same displayed name and region. Check the account details before confirming.");
  if (input.hasRecordedRevision)
    details.push("The recorded deployment stays in history. This change does not verify where it is serving.");
  return {
    summary: `Use ${next} for the next deployment to ${env}.`,
    details,
    receipt: `Saved ${next} as the next deploy target for ${env}. Nothing was deployed, moved, or deleted.`,
  };
}
