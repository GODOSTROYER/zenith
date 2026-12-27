/** Durable bindings and host claims, on PGlite and, when configured, real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import { bindManagedEnvironment, claimedManagedHost, claimManagedHost, drainManagedBinding, hasLiveManagedBinding, loadManagedBinding, releaseManagedBinding } from "@/lib/managed-aws/bindings";
import { createManagedAwsPort } from "@/lib/managed-aws/port";
import { reviewedTargetOf } from "@/lib/managed-aws/target";
import { LANES, openLane, uid } from "../controlplane/_support/harness";
import { ready, TARGET } from "./_support/config";

const scope = () => ({ workspaceId: uid("ws"), projectId: uid("proj"), environmentId: uid("env") });

describe.each(LANES)("managed AWS bindings on $name", lane => {
  let db: PlatformDbHandle, db2: PlatformDbHandle, close: () => Promise<void>;
  beforeAll(async () => { ({ db, db2, close } = await openLane(lane)); });
  afterAll(() => close());
  const host = (e: { environmentId: string }) => `shop-${e.environmentId.slice(-12)}.apps.example.net`;

  it("binds once, and only for the owning workspace and project", async () => {
    const s = scope();
    const [x, y] = await Promise.all([bindManagedEnvironment(db, s, ready()), bindManagedEnvironment(db2, s, ready())]);
    expect(x).toEqual(y);
    expect(x).toMatchObject({ bindingVersion: 1, state: "active" });
    for (const over of [{ workspaceId: uid("ws") }, { projectId: uid("proj") }]) {
      await expect(bindManagedEnvironment(db, { ...s, ...over }, ready())).rejects.toThrow("different managed AWS binding");
      expect(await loadManagedBinding(db, { ...s, ...over })).toBeNull();
    }
    await expect(bindManagedEnvironment(db, s, ready({ vpcId: "vpc-0fffffffffffffff0" }))).rejects.toThrow("different managed AWS binding");
  });

  it("drains, releases and moves its version, so an old review never matches again", async () => {
    const s = scope(), first = await bindManagedEnvironment(db, s, ready()), port = createManagedAwsPort({ db: async () => db, config: () => ready() });
    const reviewed = reviewedTargetOf(first);
    await expect(port.match({ scope: s, reviewed })).resolves.toMatchObject({ bindingVersion: 1 });
    await expect(releaseManagedBinding(db, s, 1)).rejects.toThrow("changed");
    await drainManagedBinding(db, s);
    await expect(port.match({ scope: s, reviewed })).rejects.toThrow("refused");
    await expect(port.match({ scope: s, reviewed, phase: "teardown" })).resolves.toMatchObject({ bindingVersion: 1 });
    await expect(bindManagedEnvironment(db, s, ready())).rejects.toThrow("different managed AWS binding");
    expect(await hasLiveManagedBinding(db, s)).toBe(true);
    await releaseManagedBinding(db, s, 1);
    expect(await hasLiveManagedBinding(db, s)).toBe(false);
    await expect(port.match({ scope: s, reviewed, phase: "teardown" })).rejects.toThrow("refused");
    const again = await bindManagedEnvironment(db, s, ready());
    expect(again.bindingVersion).toBeGreaterThan(1);
    await expect(port.match({ scope: s, reviewed })).rejects.toThrow("refused");
  });

  it("never hands a host to another environment, even after removal", async () => {
    const a = scope(), b = scope(), h = host(a);
    await bindManagedEnvironment(db, a, ready()); await bindManagedEnvironment(db, b, ready());
    await claimManagedHost(db, a, h); await claimManagedHost(db, a, h);
    await expect(claimManagedHost(db, a, host(b))).rejects.toThrow("already has a different host");
    await expect(claimManagedHost(db2, b, h)).rejects.toThrow("belongs to another environment");
    await drainManagedBinding(db, a);
    await expect(claimManagedHost(db, a, h)).rejects.toThrow("active");
    await releaseManagedBinding(db, a, 1);
    expect(await claimedManagedHost(db, a)).toBeNull();
    await expect(claimManagedHost(db, b, h)).rejects.toThrow("belongs to another environment");
    await bindManagedEnvironment(db, a, ready()); await claimManagedHost(db, a, h);
    expect(await claimedManagedHost(db, a)).toBe(h);
  });

  it("gives one of two racing environments the host", async () => {
    const a = scope(), b = scope(), h = host(a);
    await bindManagedEnvironment(db, a, ready()); await bindManagedEnvironment(db, b, ready());
    const r = await Promise.allSettled([claimManagedHost(db, a, h), claimManagedHost(db2, b, h)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
  });

  it("says why a match is refused when the mode is off or incomplete", async () => {
    const s = scope(), port = (state: ReturnType<Parameters<typeof createManagedAwsPort>[0]["config"] & object>) => createManagedAwsPort({ db: async () => db, config: () => state });
    await expect(port({ state: "off" }).match({ scope: s, reviewed: undefined })).rejects.toThrow("not available yet");
    await expect(port({ state: "incomplete", problems: ["x"] }).match({ scope: s, reviewed: undefined })).rejects.toThrow("not fully configured");
    expect(TARGET.managedTargetId).toBe("beta-1");
  });
});
