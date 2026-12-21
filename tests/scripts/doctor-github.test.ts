/** `npm run doctor` GitHub App check against real temporary files. It must never read secret contents. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubAppCheck, originProblem } from "../../scripts/doctor-github";

const posix = process.platform !== "win32";
let dir: string;
let secrets: string;
const SECRET_MARKER = "do-not-print-this-secret-value-0123456789";
function write(name: string, body: string, mode = 0o600, where = secrets) {
  const file = path.join(where, name);
  fs.writeFileSync(file, body, { mode });
  fs.chmodSync(file, mode);
  return file;
}
function full(overrides: Record<string, string | undefined> = {}) {
  return {
    ZENITH_GITHUB_APP_ID: "123456",
    ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: write("app-key.pem", `-----BEGIN PRIVATE KEY-----\n${SECRET_MARKER}\n`),
    ZENITH_GITHUB_APP_CLIENT_ID: "Iv1.0123456789abcdef",
    ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: write("client-secret", SECRET_MARKER),
    ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: write("webhook-secret", "a".repeat(64)),
    ZENITH_PLATFORM_ORIGIN: "https://zenith.example.com",
    ...overrides,
  };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-doctor-gh-"));
  secrets = path.join(dir, "secrets");
  fs.mkdirSync(secrets, { mode: 0o700 });
  fs.chmodSync(secrets, 0o700);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("doctor GitHub App check", () => {
  it("reports an unconfigured App as information, not a problem", () => {
    const check = githubAppCheck({ env: { ZENITH_PLATFORM_ORIGIN: "https://zenith.example.com" } });
    expect(check.status).toBe("info");
    expect(check.detail).toContain("not configured");
    expect(check.fix).toContain("docs/platform/operations/GITHUB-APP-SETUP.md");
  });

  it.runIf(posix)("passes a complete, private configuration without printing file contents", () => {
    const check = githubAppCheck({ env: full() });
    expect(check).toMatchObject({ status: "ok" });
    expect(JSON.stringify(check)).not.toContain(SECRET_MARKER);
  });

  it("names every missing variable when the App is partially configured", () => {
    const check = githubAppCheck({ env: { ZENITH_GITHUB_APP_ID: "123456", ZENITH_PLATFORM_ORIGIN: "https://zenith.example.com" } });
    expect(check.status).toBe("warn");
    for (const key of ["ZENITH_GITHUB_APP_PRIVATE_KEY_FILE", "ZENITH_GITHUB_APP_CLIENT_ID", "ZENITH_GITHUB_APP_CLIENT_SECRET_FILE", "ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE"]) expect(check.detail).toContain(key);
    expect(check.detail).not.toContain("missing ZENITH_GITHUB_APP_ID");
  });

  it("refuses relative and missing paths", () => {
    const relative = githubAppCheck({ env: full({ ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: "secrets/app-key.pem" }) });
    expect(relative.status).toBe("warn"); expect(relative.detail).toContain("ZENITH_GITHUB_APP_PRIVATE_KEY_FILE must be an absolute path");
    const missing = githubAppCheck({ env: full({ ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: path.join(secrets, "absent") }) });
    expect(missing.status).toBe("warn"); expect(missing.detail).toContain("ZENITH_GITHUB_APP_CLIENT_SECRET_FILE names a file that does not exist");
  });

  it.runIf(posix)("flags group/other mode bits, a symlink, a short webhook secret and a non-0700 webhook directory", () => {
    const env = full();
    fs.chmodSync(env.ZENITH_GITHUB_APP_PRIVATE_KEY_FILE, 0o640);
    const loose = githubAppCheck({ env });
    expect(loose.status).toBe("warn"); expect(loose.detail).toContain("ZENITH_GITHUB_APP_PRIVATE_KEY_FILE has mode 0640");

    const link = path.join(secrets, "client-link");
    fs.symlinkSync(env.ZENITH_GITHUB_APP_CLIENT_SECRET_FILE, link);
    expect(githubAppCheck({ env: full({ ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: link }) }).detail).toContain("is a symlink");

    expect(githubAppCheck({ env: full({ ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: write("short", "abc") }) }).detail).toContain("is 3 bytes");

    const open = path.join(dir, "open"); fs.mkdirSync(open, { mode: 0o755 }); fs.chmodSync(open, 0o755);
    const exposed = githubAppCheck({ env: full({ ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: write("webhook-secret", "b".repeat(40), 0o600, open) }) });
    expect(exposed.detail).toContain("must sit in a directory with mode 0700");
  });

  it.runIf(posix)("requires the exact public origin once the App is configured", () => {
    for (const [origin, message] of [
      [undefined, "ZENITH_PLATFORM_ORIGIN is unset"],
      ["https://zenith.example.com/", "no path, query or trailing slash"],
      ["https://zenith.example.com/app", "no path, query or trailing slash"],
      ["http://zenith.example.com", "must use https"],
    ] as const) {
      const check = githubAppCheck({ env: full({ ZENITH_PLATFORM_ORIGIN: origin }) });
      expect(check.status, String(origin)).toBe("warn");
      expect(check.detail, String(origin)).toContain(message);
    }
    expect(originProblem("http://127.0.0.1:3400")).toBeUndefined();
    expect(originProblem("https://zenith.example.com:8443")).toBeUndefined();
  });
});
