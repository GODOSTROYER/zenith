/** Content check of the published one-click template: digest in the key, bounded fetch, no redirects, fail closed. */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TEMPLATE_FAILURE_TTL_MS, TEMPLATE_MAX_BYTES, TEMPLATE_SUCCESS_TTL_MS,
  resetTemplateCheckCache, templateDigestFromUrl, verifyPublishedTemplate,
} from "@/lib/credentials/aws/template-check";

const BYTES = new TextEncoder().encode("AWSTemplateFormatVersion: '2010-09-09'\nDescription: test\n");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const DIGEST = sha(BYTES);
const URL_OK = `https://zenith-templates.s3.us-east-1.amazonaws.com/aws/connection/${DIGEST}.yaml`;
const noRepo = async () => undefined;
const noPin = () => undefined;
const ok200 = (bytes: Uint8Array<ArrayBuffer> = BYTES) => vi.fn(async (..._a: Parameters<typeof fetch>) => new Response(bytes, { status: 200 }));

beforeEach(() => resetTemplateCheckCache());

describe("digest in the key", () => {
  it("is read from the object key only", () => {
    expect(templateDigestFromUrl(URL_OK)).toBe(DIGEST);
    expect(templateDigestFromUrl(`https://s3.eu-west-1.amazonaws.com/b-ucket/aws/connection/${DIGEST.toUpperCase()}.yaml`)).toBe(DIGEST);
  });
  it.each([
    "https://zenith-templates.s3.us-east-1.amazonaws.com/aws/connection/9d9d799f.yaml",
    `https://zenith-templates.s3.us-east-1.amazonaws.com/aws/connection/${DIGEST}a.yaml`,
    `https://${DIGEST}.s3.us-east-1.amazonaws.com/aws/connection/template.yaml`,
    `https://zenith-templates.s3.us-east-1.amazonaws.com:8443/aws/connection/${DIGEST}.yaml`,
    `https://169.254.169.254/aws/connection/${DIGEST}.yaml`,
    `https://example.com/aws/connection/${DIGEST}.yaml`,
    `${URL_OK}?x=1`,
  ])("rejects %s", (url) => expect(templateDigestFromUrl(url)).toBeUndefined());
});

describe("verifyPublishedTemplate", () => {
  it("accepts bytes whose sha256 matches the key, fetching with no redirects and no credentials", async () => {
    const fetchMock = ok200();
    expect(await verifyPublishedTemplate(URL_OK, { fetch: fetchMock, repoTemplate: noRepo, pinnedSha256: noPin })).toEqual({ ok: true });
    const [target, init] = fetchMock.mock.calls[0];
    expect(target).toBe(URL_OK);
    expect(init).toMatchObject({ redirect: "manual", credentials: "omit", method: "GET" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("refuses when the bytes do not match the digest", async () => {
    const out = await verifyPublishedTemplate(URL_OK, { fetch: ok200(new TextEncoder().encode("swapped")), repoTemplate: noRepo, pinnedSha256: noPin });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toContain("manual setup");
  });

  it.each([301, 302, 307, 403, 404, 500])("refuses HTTP %i without following it", async (status) => {
    const fetchMock = vi.fn(async () => new Response(BYTES, { status, headers: { location: "http://169.254.169.254/latest" } }));
    expect((await verifyPublishedTemplate(URL_OK, { fetch: fetchMock, repoTemplate: noRepo, pinnedSha256: noPin })).ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses an oversized body, by declared length and by streamed length", async () => {
    const big = new Uint8Array(TEMPLATE_MAX_BYTES + 1);
    const declared = vi.fn(async () => new Response(BYTES, { status: 200, headers: { "content-length": String(TEMPLATE_MAX_BYTES + 1) } }));
    expect((await verifyPublishedTemplate(URL_OK, { fetch: declared, repoTemplate: noRepo, pinnedSha256: noPin })).ok).toBe(false);
    resetTemplateCheckCache();
    const bigUrl = `https://zenith-templates.s3.us-east-1.amazonaws.com/aws/connection/${sha(big)}.yaml`;
    expect((await verifyPublishedTemplate(bigUrl, { fetch: ok200(big), repoTemplate: noRepo, pinnedSha256: noPin })).ok).toBe(false);
  });

  it("refuses on network error and timeout without leaking the error", async () => {
    const boom = vi.fn(async () => { throw new Error("CANARY-socket"); });
    const out = await verifyPublishedTemplate(URL_OK, { fetch: boom, repoTemplate: noRepo, pinnedSha256: noPin });
    expect(out.ok).toBe(false);
    expect(JSON.stringify(out)).not.toContain("CANARY");
  });

  it("never fetches a URL whose key has no digest or whose host is not S3", async () => {
    const fetchMock = ok200();
    for (const url of ["https://zenith-templates.s3.us-east-1.amazonaws.com/aws/connection/latest.yaml", `https://example.com/${DIGEST}.yaml`]) {
      expect((await verifyPublishedTemplate(url, { fetch: fetchMock, repoTemplate: noRepo, pinnedSha256: noPin })).ok).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caches success for a bounded time, then fetches again", async () => {
    let now = 1_000;
    const fetchMock = ok200();
    const deps = { fetch: fetchMock, now: () => now, repoTemplate: noRepo, pinnedSha256: noPin };
    await verifyPublishedTemplate(URL_OK, deps);
    now += TEMPLATE_SUCCESS_TTL_MS - 1;
    await verifyPublishedTemplate(URL_OK, deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now += 2;
    await verifyPublishedTemplate(URL_OK, deps);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never turns a failure into a success: it is retried after the short failure window", async () => {
    let now = 1_000;
    let good = false;
    const fetchMock = vi.fn(async () => new Response(good ? BYTES : "bad", { status: 200 }));
    const deps = { fetch: fetchMock, now: () => now, repoTemplate: noRepo, pinnedSha256: noPin };
    expect((await verifyPublishedTemplate(URL_OK, deps)).ok).toBe(false);
    good = true;
    expect((await verifyPublishedTemplate(URL_OK, deps)).ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now += TEMPLATE_FAILURE_TTL_MS + 1;
    expect((await verifyPublishedTemplate(URL_OK, deps)).ok).toBe(true);
  });

  it("honours an operator pin: a different pinned digest fails before any fetch", async () => {
    const fetchMock = ok200();
    expect((await verifyPublishedTemplate(URL_OK, { fetch: fetchMock, repoTemplate: noRepo, pinnedSha256: () => "0".repeat(64) })).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    resetTemplateCheckCache();
    expect((await verifyPublishedTemplate(URL_OK, { fetch: fetchMock, repoTemplate: noRepo, pinnedSha256: () => DIGEST })).ok).toBe(true);
  });

  it("compares with the repository template when it is available and no pin is set", async () => {
    expect((await verifyPublishedTemplate(URL_OK, { fetch: ok200(), repoTemplate: async () => BYTES, pinnedSha256: noPin })).ok).toBe(true);
    resetTemplateCheckCache();
    expect((await verifyPublishedTemplate(URL_OK, { fetch: ok200(), repoTemplate: async () => new TextEncoder().encode("newer"), pinnedSha256: noPin })).ok).toBe(false);
  });
});
