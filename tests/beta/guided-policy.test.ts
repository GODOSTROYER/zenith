import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awsPrivateBetaEnabled, providerOperationBlock } from "@/lib/beta/profile";
import { enforceAuthBoot } from "@/lib/server/auth-boot";
import { membershipPolicy } from "@/lib/auth/policy";
import { isDemoMode } from "@/lib/supabase/env";
import { waitlistConfig } from "@/lib/waitlist/config";
import { getWaitlistAccess } from "@/lib/waitlist/access";

const { getUserById, admitted } = vi.hoisted(() => ({ getUserById: vi.fn(), admitted: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ auth: { admin: { getUserById } } }) }));
vi.mock("@/lib/waitlist/repository", () => ({ waitlistRepository: async () => ({ admitted }) }));

const member = { id: "10000000-0000-4000-8000-000000000001", email: "member@example.test" };
const operator = { ...member, id: "10000000-0000-4000-8000-000000000002" };
const boot = { supabaseConfigured: true, nodeEnv: "test", demoFlag: "0" };
const effects = { error: vi.fn(), warn: vi.fn(), exit: (code: number): never => { throw new Error(`exit(${code})`); } };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  vi.stubEnv("ZENITH_HOSTED_MODE", "1");
  vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", operator.id);
  vi.stubEnv("ZENITH_WAITLIST_ENABLED", undefined);
  vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", undefined);
  vi.stubEnv("ZENITH_WAITLIST_EXISTING_USERS_BEFORE", undefined);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-no-provider");
  getUserById.mockResolvedValue({ data: { user: { ...member, created_at: "2020-01-01T00:00:00Z", email_confirmed_at: "2020-01-01T01:00:00Z" } }, error: null });
  admitted.mockResolvedValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("guided AWS beta: admission", () => {
  it("can start configured without a grandfather cutoff or open public intake", () => {
    expect(enforceAuthBoot(boot, effects)).toEqual({ kind: "ok", mode: "supabase" });
    expect(waitlistConfig()).toMatchObject({ inviteOnly: true, enabled: false, gateEnabled: true });
    expect(isDemoMode({ ZENITH_BETA_PROFILE: "aws-private", ZENITH_DEMO_MODE: "1" })).toBe(false);
    expect(membershipPolicy()).toMatchObject({ claimsGrantRoles: false, emptyWorkspaceGrantsAdmin: false });
  });
  it("separates signed-out, waiting, admitted and configured operator", async () => {
    await expect(getWaitlistAccess(null)).resolves.toEqual({ allowed: false, reason: "waiting" });
    await expect(getWaitlistAccess(operator)).resolves.toEqual({ allowed: true, reason: "operator" });
    expect(getUserById).not.toHaveBeenCalled();
    vi.stubEnv("ZENITH_WAITLIST_EXISTING_USERS_BEFORE", "2025-01-01T00:00:00Z");
    await expect(getWaitlistAccess(member)).resolves.toEqual({ allowed: false, reason: "waiting" });
    admitted.mockResolvedValue(true);
    await expect(getWaitlistAccess(member)).resolves.toEqual({ allowed: true, reason: "admitted" });
    expect(admitted).toHaveBeenCalledWith(member.email);
  });
  it.each([
    ["ZENITH_BETA_PROFILE", "misspelt"], ["ZENITH_HOSTED_MODE", "0"],
    ["SUPABASE_SERVICE_ROLE_KEY", ""], ["ZENITH_WAITLIST_GATE_ENABLED", "0"],
    ["ZENITH_WAITLIST_ADMIN_IDS", ""], ["ZENITH_WAITLIST_ADMIN_IDS", "not-a-uuid"],
  ])("refuses startup with a conflicting or missing %s", (key, value) => {
    vi.stubEnv(key, value);
    expect(() => enforceAuthBoot(boot, effects)).toThrow("exit(1)");
    expect(effects.error).toHaveBeenCalledTimes(1);
  });
  it("refuses an auth-off user interface or a compiled image without Supabase sign-in", () => {
    expect(() => enforceAuthBoot({ ...boot, demoFlag: "1" }, effects)).toThrow("exit(1)");
    expect(() => enforceAuthBoot({ ...boot, supabaseConfigured: false }, effects)).toThrow("exit(1)");
  });
  it("preserves ordinary self-hosting and optional date-based admission off-profile", async () => {
    vi.stubEnv("ZENITH_BETA_PROFILE", undefined);
    vi.stubEnv("ZENITH_HOSTED_MODE", undefined);
    expect(awsPrivateBetaEnabled()).toBe(false);
    expect(awsPrivateBetaEnabled({ ZENITH_BETA_PROFILE: "off" })).toBe(false);
    expect(waitlistConfig().gateEnabled).toBe(false);
    expect(membershipPolicy().emptyWorkspaceGrantsAdmin).toBe(true);
    expect(isDemoMode({ ZENITH_DEMO_MODE: "1" })).toBe(true);
    vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", "1");
    vi.stubEnv("ZENITH_WAITLIST_EXISTING_USERS_BEFORE", "2025-01-01T00:00:00Z");
    await expect(getWaitlistAccess(member)).resolves.toEqual({ allowed: true, reason: "existing-account" });
  });
});

describe("guided AWS beta: cloud selection", () => {
  it.each(["aws", "sandbox", "localstack"])("preserves %s without conferring permissions", provider => {
    expect(providerOperationBlock(provider)).toBeUndefined();
  });
  it.each(["azure", "gcp", "oci", "kubernetes", "zenith", "future-cloud"])("does not offer new %s operations, without changing stock installs", provider => {
    expect(providerOperationBlock(provider)).toMatch(/only aws/i);
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    expect(providerOperationBlock(provider)).toBeUndefined();
  });
});
