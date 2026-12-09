/**
 * The link endpoints as wire contracts: the exact JSON, the exact status codes
 * and the exact error codes LINK-PROTOCOL §2 and §10 specify, because a plugin
 * in another repository is written against them and cannot be changed by
 * editing this one.
 *
 * The authority is a fake in-memory one here, deliberately. What these tests
 * are about is the transport: validation, ordering of the rechecks, which
 * refusal carries which status, and the two promises that are easy to break by
 * accident — that no secret ever reaches a URL, and that an agent's own
 * credential cannot approve anything.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.ZENITH_SECRET_KEY ??= Buffer.alloc(32, 3).toString("base64");
process.env.ZENITH_AGENT_CONTROL = "1";
process.env.ZENITH_AGENT_ORIGIN = "https://zenith.test";
const ORIGIN = "https://zenith.test";

const state = vi.hoisted(() => ({
  /** what the fake authority answers, per test */
  ready: true as boolean | string,
  started: [] as Record<string, unknown>[],
  link: undefined as Record<string, unknown> | undefined,
  exchange: { status: "authorization_pending", interval: 5 } as Record<string, unknown>,
  approved: undefined as Record<string, unknown> | undefined,
  denied: true,
  revoked: true,
  credentials: [] as Record<string, unknown>[],
  limited: false,
  /** every rate-limit scope asked about, in order */
  limits: [] as string[],
  approveInput: undefined as Record<string, unknown> | undefined,
  revokeInput: undefined as unknown[] | undefined,
  /** the signed-in browser */
  identity: { subject: "member_1", emailVerified: true },
  role: "editor" as "admin" | "editor" | "viewer",
  gateEnabled: false,
  admit: vi.fn(async (_user: { id: string; email: string }): Promise<void> => {}),
}));

vi.mock("@/lib/waitlist/access", () => ({
  waitlistGateEnabled: () => state.gateEnabled,
  requireWaitlistAccess: state.admit,
}));

vi.mock("@/lib/agent-access/authority", async () => {
  const { AgentError } = await import("../src/lib/agent-access/security");
  const authority = {
    kind: "file" as const,
    ready: async () => {},
    verify: async () => {
      throw new AgentError("unauthorized", "no", 401);
    },
    touch: async () => {},
    startLink: async (start: Record<string, unknown>) => {
      state.started.push(start);
    },
    linkByUserCode: async () => state.link,
    approveLink: async (input: Record<string, unknown>) => {
      state.approveInput = input;
      if (!state.approved) throw new AgentError("link_code_not_found", "gone", 404);
      return state.approved;
    },
    denyLink: async () => state.denied,
    exchange: async (_hash: string, _now?: number, admit?: (subject: string) => Promise<void>) => {
      if (state.exchange.status === "issued")
        await admit?.((state.exchange.credential as { subject: string }).subject);
      return state.exchange;
    },
    listCredentials: async () => state.credentials,
    revokeCredential: async (...args: unknown[]) => {
      state.revokeInput = args;
      return state.revoked;
    },
    expireLinks: async () => 0,
  };
  const require = async () => {
    if (state.ready !== true)
      throw new AgentError("link_unavailable", typeof state.ready === "string" ? state.ready : "off", 503);
    return authority;
  };
  return {
    credentialAuthority: () => authority,
    requireLinkAuthority: require,
    requireCredentialAuthority: require,
    linkRateLimit: async (scope: string) => {
      state.limits.push(scope);
      if (state.limited) throw new AgentError("rate_limited", "Request limit reached; retry later.", 429);
    },
  };
});

vi.mock("@/lib/server/request", () => ({
  route: (a: unknown, b?: unknown) => (typeof a === "function" ? a : b),
  currentRequest: () => ({
    user: { id: state.identity.subject },
    workspace: { id: "ws_1", name: "Acme" },
  }),
  intParam: () => 0,
}));

vi.mock("@/lib/hosted/access/identity", () => ({
  verifyRequestIdentity: async () => state.identity,
}));

vi.mock("@/lib/db/store", () => ({
  isPostgres: () => false,
  db: () => ({
    workspaces: [
      { id: "ws_1", name: "Acme" },
      { id: "ws_2", name: "Other" },
    ],
    members: [
      { id: "member_1", workspaceId: "ws_1", name: "Mika", email: "m@example.com", role: state.role },
      { id: "member_1", workspaceId: "ws_2", name: "Mika", email: "m@example.com", role: "admin" },
      { id: "member_2", workspaceId: "ws_1", name: "Ola", email: "o@example.com", role: "admin" },
    ],
    projects: [
      { id: "prj_a", workspaceId: "ws_1", name: "Storefront" },
      { id: "prj_z", workspaceId: "ws_2", name: "Elsewhere" },
    ],
    environments: [{ id: "env_x", projectId: "prj_a", name: "prod" }],
  }),
}));

vi.mock("@/lib/agent-access/control/runtime", () => ({
  control: () => ({ journal: { grants: () => [], reviewQueue: () => [] } }),
  requireControl: () => {},
  operationView: (op: unknown) => op,
  reviewOperation: async () => ({}),
  inAgentScope: async (_who: unknown, fn: () => Promise<unknown>) => fn(),
  resolveTarget: () => ({}),
}));

const { POST: start } = await import("../src/app/api/agent/link/start/route");
const { POST: token } = await import("../src/app/api/agent/link/token/route");
const handlers = await import("../src/lib/agent-access/control/browser");

/**
 * `route()` hands Next.js a `(request, context)` pair; the handlers under test
 * read only the request. One wrapper, so every call site below reads as the
 * HTTP call it is.
 */
const call =
  (handler: (req: never, ctx: never) => Promise<Response>) =>
  (request: Request): Promise<Response> =>
    handler(request as never, { params: Promise.resolve({}) } as never);
const browserGet = call(handlers.browserGet);
const browserLinkGet = call(handlers.browserLinkGet);
const browserLinkApprove = call(handlers.browserLinkApprove);
const browserLinkRevoke = call(handlers.browserLinkRevoke);

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

/** A signed-in browser request from the configured origin. */
const browserPost = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  post(url, body, { origin: ORIGIN, ...headers });

const get = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

const body = async (response: Response) => (await response.json()) as Record<string, never>;

const pending = {
  userCode: "",
  state: "pending",
  clientName: "Claude Code",
  clientVersion: "2.1.4",
  label: "laptop",
  requestedScopes: ["read", "plan", "write"],
  createdAt: "2026-09-16T09:12:03.114Z",
  expiresAt: "2026-09-16T09:22:03.114Z",
};

beforeEach(() => {
  state.ready = true;
  state.started = [];
  state.link = { ...pending };
  state.exchange = { status: "authorization_pending", interval: 5 };
  state.approved = { credentialId: "cred_1", expiresAt: "2026-10-16T09:14:40.000Z" };
  state.denied = true;
  state.revoked = true;
  state.credentials = [];
  state.limited = false;
  state.limits = [];
  state.approveInput = undefined;
  state.revokeInput = undefined;
  state.identity = { subject: "member_1", emailVerified: true };
  state.role = "editor";
  state.gateEnabled = false;
  state.admit.mockReset().mockResolvedValue(undefined);
});

describe("POST /api/agent/link/start", () => {
  it("answers the documented 201 and keeps every secret out of the URL", async () => {
    const response = await start(post(`${ORIGIN}/api/agent/link/start`, { clientName: "Claude Code", clientVersion: "2.1.4", label: "laptop", requestedScopes: ["read", "plan", "write"], protocolVersion: 1 }));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.has("set-cookie")).toBe(false);
    const data = await body(response);
    expect(data).toMatchObject({
      verificationUri: `${ORIGIN}/agent/link`,
      interval: 5,
      expiresIn: 600,
      protocolVersion: 1,
    });
    expect(String(data.deviceCode)).toMatch(/^zl_[A-Za-z0-9_-]{43}$/);
    expect(String(data.userCode)).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    // The user code may be in the verification URL; the device code may not.
    expect(String(data.verificationUriComplete)).toContain(encodeURIComponent(String(data.userCode)));
    expect(String(data.verificationUriComplete)).not.toContain(String(data.deviceCode));
    // What was stored is the digest of each, never either code.
    const stored = JSON.stringify(state.started[0]);
    expect(stored).not.toContain(String(data.deviceCode));
    expect(stored).not.toContain(String(data.userCode).replace("-", ""));
    expect(state.started[0]).toMatchObject({ clientName: "Claude Code", label: "laptop" });
  });

  it("refuses a body that is not JSON, is malformed, or names an impossible client", async () => {
    const wrongType = await start(
      new Request(`${ORIGIN}/api/agent/link/start`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "{}",
      })
    );
    expect(wrongType.status).toBe(415);
    expect((await body(wrongType)).error).toMatchObject({ code: "media_type" });
    for (const bad of [{}, { clientName: "" }, { clientName: "x".repeat(61) }, { clientName: "ok", protocolVersion: 2 }]) {
      const response = await start(post(`${ORIGIN}/api/agent/link/start`, bad));
      expect(response.status).toBe(400);
      expect((await body(response)).error).toMatchObject({ code: "invalid_request" });
    }
  });

  it("answers 503 link_unavailable when nothing can issue a credential", async () => {
    state.ready = "Agent linking is not enabled on this server.";
    const response = await start(post(`${ORIGIN}/api/agent/link/start`, { clientName: "Codex" }));
    expect(response.status).toBe(503);
    expect((await body(response)).error).toMatchObject({ code: "link_unavailable" });
  });

  // Per-address buckets need an address this server may believe. Before the
  // C3 fix every caller off Vercel was keyed "shared" and still landed in the
  // `link.start` scopes; now an untrusted caller is held by the anonymous
  // ceiling instead, and the per-address scopes appear only with a trusted
  // header configured. `agent-link-rate-limit.test.ts` covers the counts.
  it("throttles per trusted client address, on two windows, with retry-after", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-real-ip";
    try {
      state.limited = true;
      const response = await start(post(`${ORIGIN}/api/agent/link/start`, { clientName: "Codex" }, { "x-real-ip": "203.0.113.9" }));
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("60");
      expect((await body(response)).error).toMatchObject({ code: "rate_limited" });
      state.limited = false;
      await start(post(`${ORIGIN}/api/agent/link/start`, { clientName: "Codex" }, { "x-real-ip": "203.0.113.9" }));
      expect(state.limits).toContain("link.start");
      expect(state.limits).toContain("link.start.hour");
    } finally {
      delete process.env.ZENITH_TRUSTED_IP_HEADER;
    }
  });

  it("falls back to the anonymous ceiling, not one shared five-a-minute bucket, with no trusted address", async () => {
    await start(post(`${ORIGIN}/api/agent/link/start`, { clientName: "Codex" }, { "x-forwarded-for": "198.51.100.1" }));
    expect(state.limits).toEqual(["link.start.anonymous", "link.start.anonymous.hour"]);
  });
});

describe("POST /api/agent/link/token", () => {
  it.each([403, 503])("never exposes a token when admission refuses with %i", async (status) => {
    state.gateEnabled = true;
    state.admit.mockRejectedValueOnce(Object.assign(new Error("Provider secret detail"), { status }));
    const bearer = `za_${"W".repeat(43)}`;
    state.exchange = { status: "issued", token: bearer, credential: { subject: "member_1" } };
    const response = await token(post(`${ORIGIN}/api/agent/link/token`, { deviceCode: `zl_${"A".repeat(43)}` }));
    expect(response.status).toBe(status);
    expect(state.admit).toHaveBeenCalledWith({ id: "member_1", email: "" });
    const payload = await response.text();
    expect(payload).not.toContain(bearer);
    expect(payload).not.toContain("Provider secret detail");
  });

  const deviceCode = `zl_${"A".repeat(43)}`;

  it("keeps waiting and pacing inside a 200, so a poller never guesses", async () => {
    for (const status of ["authorization_pending", "slow_down"]) {
      state.exchange = { status, interval: status === "slow_down" ? 10 : 5 };
      const response = await token(post(`${ORIGIN}/api/agent/link/token`, { deviceCode, protocolVersion: 1 }));
      expect(response.status).toBe(200);
      expect(await body(response)).toEqual({ status, interval: status === "slow_down" ? 10 : 5 });
    }
  });

  it("hands the bearer over exactly once, with its whole scope", async () => {
    state.exchange = {
      status: "issued",
      token: `za_${"B".repeat(43)}`,
      credential: {
        id: "cred_1",
        workspaceId: "ws_1",
        projectIds: ["prj_a"],
        environmentIds: undefined,
        scopes: ["read", "plan", "write"],
        expiresAt: "2026-10-16T09:14:40.000Z",
        label: "laptop",
      },
    };
    const response = await token(post(`${ORIGIN}/api/agent/link/token`, { deviceCode }));
    expect(response.status).toBe(200);
    expect(await body(response)).toEqual({
      status: "issued",
      token: `za_${"B".repeat(43)}`,
      credentialId: "cred_1",
      origin: ORIGIN,
      workspaceId: "ws_1",
      projectIds: ["prj_a"],
      environmentIds: null,
      scopes: ["read", "plan", "write"],
      expiresAt: "2026-10-16T09:14:40.000Z",
      label: "laptop",
    });
  });

  it("gives denial, expiry and an unknown code their real statuses", async () => {
    for (const [status, code, http] of [
      ["denied", "access_denied", 403],
      ["expired", "expired_token", 410],
      ["unknown", "invalid_device_code", 404],
    ] as const) {
      state.exchange = { status };
      const response = await token(post(`${ORIGIN}/api/agent/link/token`, { deviceCode }));
      expect(response.status).toBe(http);
      expect((await body(response)).error).toMatchObject({ code });
    }
  });

  it("refuses anything that is not a device code this server issued", async () => {
    for (const bad of [{}, { deviceCode: "nope" }, { deviceCode }, { deviceCode, protocolVersion: 9 }]) {
      const response = await token(post(`${ORIGIN}/api/agent/link/token`, bad));
      if ("protocolVersion" in bad || !("deviceCode" in bad) || bad.deviceCode !== deviceCode)
        expect(response.status).toBe(400);
      else expect(response.status).toBe(200);
    }
  });
});

describe("GET /api/integrations/agent/link", () => {
  it("describes the request, marks the client's own words unverified, and lists what can be chosen", async () => {
    const response = await browserLinkGet(get(`${ORIGIN}/api/integrations/agent/link?code=AAAA-2222`));
    expect(response.status).toBe(200);
    const data = await body(response);
    expect(data).toMatchObject({
      userCode: "AAAA-2222",
      status: "pending",
      subject: "member_1",
      startedAt: pending.createdAt,
      expiresAt: pending.expiresAt,
      maxDays: 30,
    });
    expect(data.client).toEqual({ name: "Claude Code", version: "2.1.4", label: "laptop", unverified: true });
    // Every workspace this person is a live member of, the browser's own first.
    expect(data.workspaces).toEqual([
      { id: "ws_1", name: "Acme", role: "editor" },
      { id: "ws_2", name: "Other", role: "admin" },
    ]);
    expect(data.projects).toHaveLength(2);
    expect(state.limits).toContain("link.lookup");
  });

  it("answers the same 404 for a malformed, unknown, expired or consumed code", async () => {
    for (const setup of [
      () => undefined,
      () => ({ ...pending, state: "expired" }),
      () => ({ ...pending, state: "consumed" }),
      () => ({ ...pending, state: "denied" }),
    ]) {
      state.link = setup();
      const response = await browserLinkGet(get(`${ORIGIN}/api/integrations/agent/link?code=AAAA-2222`));
      expect(response.status).toBe(404);
      expect((await body(response)).error).toMatchObject({ code: "link_code_not_found" });
    }
    const malformed = await browserLinkGet(get(`${ORIGIN}/api/integrations/agent/link?code=nope`));
    expect(malformed.status).toBe(404);
  });

  it("refuses an agent credential outright, before anything else", async () => {
    const response = await browserLinkGet(
      get(`${ORIGIN}/api/integrations/agent/link?code=AAAA-2222`, { authorization: `Bearer za_${"C".repeat(43)}` })
    );
    expect(response.status).toBe(403);
    expect((await body(response)).error).toMatchObject({ code: "browser_required" });
  });

  it("requires a verified signed-in account", async () => {
    state.identity = { subject: "member_1", emailVerified: false };
    const response = await browserLinkGet(get(`${ORIGIN}/api/integrations/agent/link?code=AAAA-2222`));
    expect(response.status).toBe(401);
  });
});

describe("POST /api/integrations/agent/link/approve", () => {
  const approval = {
    userCode: "AAAA-2222",
    approve: true,
    workspaceId: "ws_1",
    projectIds: ["prj_a"],
    scopes: ["read", "plan", "write"],
    days: 30,
    label: "laptop",
  };

  it("issues on approval and says nothing about the secret", async () => {
    const response = await browserLinkApprove(browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, approval));
    expect(response.status).toBe(200);
    const data = await body(response);
    expect(data).toEqual({
      status: "approved",
      credentialId: "cred_1",
      expiresAt: "2026-10-16T09:14:40.000Z",
      workspaceId: "ws_1",
      projectIds: ["prj_a"],
      scopes: ["read", "plan", "write"],
    });
    // The bearer lives in the /token response and nowhere else.
    expect(JSON.stringify(data)).not.toMatch(/za_[A-Za-z0-9_-]{43}/);
    expect(state.approveInput).toMatchObject({ subject: "member_1", workspaceId: "ws_1", days: 30, label: "laptop" });
    // The hash travels, never the code.
    expect(String(state.approveInput?.userCodeHash)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("denies without issuing anything", async () => {
    const response = await browserLinkApprove(
      browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { userCode: "AAAA-2222", approve: false })
    );
    expect(await body(response)).toEqual({ status: "denied" });
    state.denied = false;
    const gone = await browserLinkApprove(
      browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { userCode: "AAAA-2222", approve: false })
    );
    expect(gone.status).toBe(404);
  });

  it("rechecks every decision the page made against live state", async () => {
    // A workspace this account is not a member of.
    const foreign = await browserLinkApprove(
      browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, workspaceId: "ws_9" })
    );
    expect(foreign.status).toBe(403);
    expect((await body(foreign)).error).toMatchObject({ code: "membership_denied" });

    // A project of another workspace.
    const project = await browserLinkApprove(
      browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, projectIds: ["prj_z"] })
    );
    expect((await body(project)).error).toMatchObject({ code: "scope_denied" });

    // An environment that is not in the chosen projects.
    const environment = await browserLinkApprove(
      browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, environmentIds: ["env_9"] })
    );
    expect((await body(environment)).error).toMatchObject({ code: "scope_denied" });

    // Beyond the ceiling, and without read.
    for (const bad of [{ ...approval, days: 31 }, { ...approval, scopes: ["plan"] }]) {
      const response = await browserLinkApprove(browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, bad));
      expect(response.status).toBe(400);
      expect((await body(response)).error).toMatchObject({ code: "invalid_request" });
    }
  });

  it("does not let a viewer grant write or publish", async () => {
    state.role = "viewer";
    for (const scope of ["write", "publish"]) {
      const response = await browserLinkApprove(
        browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, scopes: ["read", scope] })
      );
      expect(response.status).toBe(403);
      expect((await body(response)).error).toMatchObject({ code: "scope_denied" });
    }
    // …and can still link a read-only agent.
    const allowed = await browserLinkApprove(
      browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, scopes: ["read", "plan"] })
    );
    expect(allowed.status).toBe(200);
  });

  it("grants only what the program asked for: narrowing is allowed, widening is refused", async () => {
    // Audit M2: the terminal asked for read,plan; the page used to issue write too.
    state.link = { ...pending, requestedScopes: ["read", "plan"] };
    for (const scopes of [["read", "plan", "write"], ["read", "logs"], ["read", "plan", "publish", "export"]]) {
      const response = await browserLinkApprove(browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, scopes }));
      expect(response.status).toBe(403);
      expect((await body(response)).error).toMatchObject({ code: "scope_denied" });
    }
    expect(state.approveInput).toBeUndefined();
    const narrowed = await browserLinkApprove(browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, scopes: ["read"] }));
    expect(narrowed.status).toBe(200);
    expect(state.approveInput).toMatchObject({ scopes: ["read"] });
    // A request that named only `plan` still permits `read`, which every credential carries.
    state.link = { ...pending, requestedScopes: ["plan"] };
    expect((await browserLinkApprove(browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, { ...approval, scopes: ["read", "plan"] }))).status).toBe(200);
  });

  it("refuses a cross-origin submission and an agent credential", async () => {
    const csrf = await browserLinkApprove(
      post(`${ORIGIN}/api/integrations/agent/link/approve`, approval, { origin: "https://evil.test" })
    );
    expect(csrf.status).toBe(403);
    expect((await body(csrf)).error).toMatchObject({ code: "csrf_denied" });

    const agent = await browserLinkApprove(
      browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, approval, {
        authorization: `Bearer za_${"D".repeat(43)}`,
      })
    );
    expect(agent.status).toBe(403);
    expect((await body(agent)).error).toMatchObject({ code: "browser_required" });
  });

  it("passes a second approval's refusal through unchanged", async () => {
    state.approved = undefined;
    const response = await browserLinkApprove(browserPost(`${ORIGIN}/api/integrations/agent/link/approve`, approval));
    expect(response.status).toBe(404);
    expect((await body(response)).error).toMatchObject({ code: "link_code_not_found" });
  });
});

describe("POST /api/integrations/agent/link/revoke", () => {
  it("revokes the caller's own credential and says when it takes effect", async () => {
    const response = await browserLinkRevoke(
      browserPost(`${ORIGIN}/api/integrations/agent/link/revoke`, { credentialId: "cred_1" })
    );
    expect(response.status).toBe(200);
    const data = await body(response);
    expect(data).toMatchObject({ revoked: true, credentialId: "cred_1" });
    expect(String(data.effect)).toMatch(/next request/);
    // An editor is held to their own credentials.
    expect(state.revokeInput).toEqual(["member_1", "ws_1", "cred_1"]);
  });

  it("lets an admin withdraw another member's credential in the same workspace", async () => {
    state.role = "admin";
    await browserLinkRevoke(browserPost(`${ORIGIN}/api/integrations/agent/link/revoke`, { credentialId: "cred_2" }));
    expect(state.revokeInput).toEqual([null, "ws_1", "cred_2"]);
  });

  it("answers 404 for a credential this workspace cannot revoke", async () => {
    state.revoked = false;
    const response = await browserLinkRevoke(
      browserPost(`${ORIGIN}/api/integrations/agent/link/revoke`, { credentialId: "cred_9" })
    );
    expect(response.status).toBe(404);
    expect((await body(response)).error).toMatchObject({ code: "credential_not_found" });
  });

  it("refuses a body that names nothing", async () => {
    for (const bad of [{}, { credentialId: "" }, { credentialId: "cred_1", extra: 1 }]) {
      const response = await browserLinkRevoke(browserPost(`${ORIGIN}/api/integrations/agent/link/revoke`, bad));
      expect(response.status).toBe(400);
    }
  });
});

describe("GET /api/integrations/agent", () => {
  it("gains linkedAgents without losing a field, and never carries a hash", async () => {
    state.credentials = [
      {
        id: "cred_1",
        tokenHash: "",
        subject: "member_1",
        workspaceId: "ws_1",
        projectIds: ["prj_a"],
        scopes: ["read", "plan"],
        issuedAt: "2026-09-01T00:00:00.000Z",
        expiresAt: "2026-10-01T00:00:00.000Z",
        label: "laptop",
        clientName: "Claude Code",
      },
    ];
    const response = await browserGet(get(`${ORIGIN}/api/integrations/agent`));
    const data = await body(response);
    // Everything the screen already relied on is still there.
    for (const key of ["workspaceId", "subject", "role", "grants", "operations", "projects", "oauthConfigured", "resource"])
      expect(data).toHaveProperty(key);
    expect(data.linkedAgents).toEqual([
      {
        id: "cred_1",
        label: "laptop",
        clientName: "Claude Code",
        clientVersion: null,
        scopes: ["read", "plan"],
        projectIds: ["prj_a"],
        environmentIds: null,
        issuedAt: "2026-09-01T00:00:00.000Z",
        expiresAt: "2026-10-01T00:00:00.000Z",
        lastUsedAt: null,
        revokedAt: null,
      },
    ]);
    expect(JSON.stringify(data)).not.toContain("tokenHash");
  });

  it("says so rather than showing an empty list when the authority cannot be read", async () => {
    state.ready = "The agent credential file must live in a directory this server owns.";
    const response = await browserGet(get(`${ORIGIN}/api/integrations/agent`));
    expect(response.status).toBe(200);
    const data = await body(response);
    expect(data.linkedAgents).toEqual([]);
    expect(String(data.linkedAgentsUnavailable)).toMatch(/directory this server owns/);
  });
});
