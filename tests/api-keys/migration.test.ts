/** The API key migration must stay a plain expand, or the migrator refuses it when upgrading a live database. */
import { describe, expect, it } from "vitest";
import { PLATFORM_MIGRATIONS } from "@/lib/controlplane/db/migrations";
import { assessPlatformMigration, assertPendingMigrationsCompatible } from "@/lib/controlplane/db/compat";
import { renderSupabaseMigration } from "@/lib/controlplane/db/migrations/emit";

const apiKeys = PLATFORM_MIGRATIONS.find((m) => m.name === "api_keys")!;

describe("api_keys platform migration", () => {
  it("is registered, contiguous and expand-only", () => {
    expect(apiKeys).toBeDefined();
    expect(apiKeys.version).toBe(PLATFORM_MIGRATIONS.indexOf(apiKeys) + 1);
    const baseline = apiKeys.version - 1;
    expect(assessPlatformMigration(apiKeys, baseline).class).toBe("expand");
    expect(() => assertPendingMigrationsCompatible([apiKeys], { baseline, allowed: new Set() })).not.toThrow();
  });
  it("never grants DELETE to service_role in the emitted Supabase SQL", () => {
    const sql = renderSupabaseMigration();
    expect(sql).toContain("revoke all on table platform.api_keys from service_role;");
    expect(sql).toContain("grant select, insert, update on table platform.api_keys to service_role;");
  });
});
