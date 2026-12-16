/**
 * Resource stubs — slice S7 (39 Service setup, state 2 "Testing connection").
 *
 * Adding a resource (version, size, ownership, bindTo) is real
 * (`system.addResource`). A not-yet-deployed managed resource cannot be
 * reached; an access test only means something for external or referenced
 * databases, and none exists.
 */
import { readStub, writeStub } from "./define";
import type { ProgressStep } from "./shared";

export type AccessTestStepKey = "details" | "connect" | "confirm";

export interface AccessTest {
  testId: string;
  resourceId: string;
  status: "running" | "passed" | "failed" | "cancelled";
  /** Connection details → Test connection → Confirm access */
  steps: ProgressStep<AccessTestStepKey>[];
  simulated: boolean;
}

const testAccess = writeStub<[environmentId: string, resourceId: string]>({
  id: "resources.testAccess",
  kind: "write",
  summary:
    "Test that an external or referenced database is reachable with the stored credentials before it is added (resolve, connect, authenticate, read-only query) and return { testId } to follow. Managed resources that are not deployed yet cannot be tested.",
  screens: ["39"],
  replaceWith: "none",
  label: "Connection tests aren't available yet",
});

const accessTest = readStub(
  {
    id: "resources.accessTest",
    kind: "read",
    summary: "Progress of one resource access test: Connection details → Test connection → Confirm access, with overall status.",
    screens: ["39"],
    replaceWith: "none",
    label: "Example test progress",
  },
  (_environmentId: string, testId: string, hints: { resourceId?: string } = {}): AccessTest => ({
    testId,
    resourceId: hints.resourceId ?? "",
    status: "running",
    steps: [
      { key: "details", label: "Connection details", detail: "The endpoint and database are set.", status: "done" },
      { key: "connect", label: "Test connection", detail: "Waiting for a response…", status: "running" },
      { key: "confirm", label: "Confirm access", detail: "Check that the service can connect.", status: "pending" },
    ],
    simulated: true,
  })
);

export const resources = { testAccess, accessTest } as const;
