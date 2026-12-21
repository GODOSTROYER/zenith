/**
 * Synthetic GitHub HTTP for the user-installation proof (D6) and user OAuth token
 * revocation, layered over the shared `api()` mock. Nothing here contacts GitHub.
 */
import { api, json } from "./fixtures";

export const CLIENT_ID = "Iv1.synthetic";
export const CLIENT_SECRET = "synthetic-client-secret-canary";
export const REVOKE_URL = `https://api.github.com/applications/${CLIENT_ID}/token`;
export const BASIC = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`;

/**
 * `api()` plus `GET /user/installations` (listing `installations`, default [7]) and the
 * user-token revocation endpoint. One-shot mocks queued on the result still win.
 */
export function githubApi(options: { installations?: () => readonly number[]; revokeStatus?: () => number } = {}) {
  const fetchImpl = api(), delegate = fetchImpl.getMockImplementation()!;
  fetchImpl.mockImplementation(async (url, init) => {
    const value = String(url);
    if (value.startsWith("https://api.github.com/user/installations?")) {
      const ids = options.installations?.() ?? [7];
      return json({ total_count: ids.length, installations: ids.map(id => ({ id, app_id: 42, suspended_at: null })) });
    }
    if (value === REVOKE_URL && init?.method === "DELETE") {
      const status = options.revokeStatus?.() ?? 204;
      return new Response(status === 204 ? null : "{}", { status });
    }
    return delegate(url, init);
  });
  return fetchImpl;
}

export function revokeCalls(fetchImpl: ReturnType<typeof api>) {
  return fetchImpl.mock.calls.filter(([url, init]) => String(url) === REVOKE_URL && init?.method === "DELETE");
}
