/** The durable relay may send a retained reviewed deployment only with its reservation, read from the store at that moment. */
import { expect, it, vi } from "vitest";
import type { StartRecoveryDeps } from "@/lib/workflows/start-intent";

const mocks = vi.hoisted(() => ({ recover: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/workflows/start-intent", () => ({ recoverWorkflowStartIntent: mocks.recover }));
vi.mock("@/lib/db/pg/reviewed-deployment", () => ({ deploymentReservation: mocks.read }));
const { createTemporalIntentHandlers } = await import("@/lib/controlplane/outbox/temporal");

const sql = { query: async () => [] } as never;
const intent = { id: "i", workspaceId: "w", operationId: "op", payload: {} } as never;
const args = { workspaceId: "w", deploymentId: "d" };

it("reads the reservation from the store by default", async () => {
  const reservation = { workspaceId: "w", projectId: "p", environmentId: "e", deploymentId: "d", revisionId: "r" };
  mocks.read.mockResolvedValue(reservation);
  mocks.recover.mockResolvedValue("retry");
  expect(await createTemporalIntentHandlers({ sql }).workflow_start(intent)).toMatchObject({ status: "retry" });
  const deps = mocks.recover.mock.calls[0][3] as StartRecoveryDeps;
  expect(await deps.reservation!(args)).toBe(reservation);
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith(args);
});

it("keeps a caller's own recovery seams", async () => {
  mocks.recover.mockClear().mockResolvedValue("retry");
  const now = () => 7;
  await createTemporalIntentHandlers({ sql, recovery: { now } }).workflow_start(intent);
  expect(mocks.recover.mock.calls[0][3]).toMatchObject({ now, reservation: expect.any(Function) });
});
