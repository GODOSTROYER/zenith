import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectComputeSnapshots, type ComputeCollectionDeps } from "@/lib/compute-catalog/collect";
import { AwsPriceProjector, JsonStreamError, JsonStreamTokenizer, type JsonScalar, type JsonStreamHandler, type JsonStreamLimits } from "@/lib/compute-catalog/json-stream";
import { normalizeAwsSnapshots } from "@/lib/compute-catalog/normalize-aws";
import { parseRawComputeSnapshots } from "@/lib/compute-catalog/store";
import type { RawComputeSnapshot } from "@/lib/compute-catalog/types";
import { writeComputeScopeFixture } from "./scope-fixture";

const NOW = "2026-11-27T00:00:00.000Z";
const PRICE_URL = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-south-1/index.json";
const encoder = new TextEncoder();

/** Rebuilds a value from tokenizer events (mirrors JSON.parse for comparison). */
class Collector implements JsonStreamHandler {
  private stack: (Record<string, unknown> | unknown[])[] = [];
  private keys: (string | undefined)[] = [];
  result: unknown;
  private add(value: unknown) {
    const top = this.stack.at(-1);
    if (!top) this.result = value;
    else if (Array.isArray(top)) top.push(value);
    else top[this.keys.at(-1)!] = value;
  }
  private open(container: Record<string, unknown> | unknown[]) { this.add(container); this.stack.push(container); this.keys.push(undefined); }
  startObject() { this.open({}); }
  startArray() { this.open([]); }
  endObject() { this.stack.pop(); this.keys.pop(); }
  endArray() { this.stack.pop(); this.keys.pop(); }
  key(name: string) { this.keys[this.keys.length - 1] = name; }
  value(value: JsonScalar) { this.add(value); }
}

function parseChunks(chunks: Uint8Array[], limits?: Partial<JsonStreamLimits>): unknown {
  const collector = new Collector();
  const tokenizer = new JsonStreamTokenizer(collector, limits);
  for (const chunk of chunks) tokenizer.write(chunk);
  tokenizer.end();
  return collector.result;
}

const TRICKY = JSON.stringify({
  esc: "quote\" backslash\\ slash/ \b\f\n\r\t ctrl\u0001 end",
  unicode: "é € 😀 𝄞 日本",
  "ключ 😀": [0, -0, 1, -1, 3.25, -0.5, 1e10, 2.5e-3, 12345678901234567890, 1.7976931348623157e308],
  nested: { a: [[], {}, [[[{ b: [true, false, null] }]]]], "": "" },
  literals: [true, false, null],
}) // JSON.stringify's own escapes, plus hand-written \u, surrogate-pair and \/ escapes in a key:
  .replace("\"unicode\":", "\"\\u0075nicode\\ud83d\\ude00\\u00E9\\/\":") + "  \n";

describe("incremental JSON tokenizer", () => {
  it("matches JSON.parse for tricky input split at every byte boundary", () => {
    const bytes = encoder.encode(TRICKY);
    const expected = JSON.parse(TRICKY);
    expect(parseChunks([bytes])).toEqual(expected);
    for (let split = 1; split < bytes.length; split++) {
      expect(parseChunks([bytes.subarray(0, split), bytes.subarray(split)])).toEqual(expected);
    }
    // One byte at a time crosses every UTF-8 sequence, escape, \u digit, number and literal.
    expect(parseChunks([...bytes].map(b => Uint8Array.of(b)))).toEqual(expected);
    // Three-way splits around the hand-written escape block.
    const at = TRICKY.indexOf("\\ud83d");
    for (let a = at - 4; a < at + 14; a++) for (let b = a + 1; b < at + 16; b++) {
      expect(parseChunks([bytes.subarray(0, a), bytes.subarray(a, b), bytes.subarray(b)])).toEqual(expected);
    }
  });

  it("parses top-level scalars, including numbers that end at end of input", () => {
    for (const text of ["0", "-12.5e+3", "true", "null", "\"x\"", " [ ] ", "{}", "1E2"]) {
      const bytes = encoder.encode(text);
      for (let split = 0; split <= bytes.length; split++) {
        expect(parseChunks([bytes.subarray(0, split), bytes.subarray(split)])).toEqual(JSON.parse(text));
      }
    }
  });

  it("rejects malformed JSON exactly where JSON.parse does", () => {
    const bad = [
      "", " ", "{", "[1,]", "{\"a\":1,}", "{\"a\" 1}", "{\"a\":}", "{,}", "[,1]", "01", "1.", ".5", "-", "+1", "1e", "1e+",
      "tru", "nul", "truex", "\"abc", "\"a\u0001b\"", "\"\\q\"", "\"\\u12G4\"", "\"\\u12\"", "{} {}", "[1 2]", "{\"a\":1}}", "]", "{1:2}",
      "\uFEFF{}", "[\"a\" \"b\"]", "{\"a\":1 \"b\":2}", "NaN", "Infinity", "[1]x",
    ];
    for (const text of bad) {
      expect(() => JSON.parse(text), text).toThrow();
      const bytes = encoder.encode(text);
      for (let split = 0; split <= bytes.length; split++) {
        expect(() => parseChunks([bytes.subarray(0, split), bytes.subarray(split)]), `${text} @${split}`).toThrow(JsonStreamError);
      }
    }
  });

  it("enforces depth, single-value and total-size limits", () => {
    expect(parseChunks([encoder.encode("[[[[[1]]]]]")], { maxDepth: 5 })).toEqual([[[[[1]]]]]);
    expect(() => parseChunks([encoder.encode("[[[[[[1]]]]]]")], { maxDepth: 5 })).toThrow(/depth bound/);
    expect(() => parseChunks([encoder.encode("{\"a\":{\"b\":{\"c\":{}}}}")], { maxDepth: 3 })).toThrow(/depth bound/);
    // An oversized string is rejected while streaming, even when it straddles chunks and is never materialized.
    const big = encoder.encode(`["${"x".repeat(17)}"]`);
    expect(parseChunks([encoder.encode(`["${"x".repeat(16)}"]`)], { maxValueBytes: 16 })).toEqual(["x".repeat(16)]);
    expect(() => parseChunks([big.subarray(0, 8), big.subarray(8)], { maxValueBytes: 16 })).toThrow(/single-value size/);
    expect(() => parseChunks([encoder.encode(`{"${"k".repeat(17)}":1}`)], { maxValueBytes: 16 })).toThrow(/single-value size/);
    expect(() => parseChunks([encoder.encode(`[${"1".repeat(5000)}]`)])).toThrow(/size bound/);
    expect(() => parseChunks([encoder.encode("[1,2,3"), encoder.encode(",4]")], { maxTotalBytes: 8 })).toThrow(/total size/);
  });
});

// ---- AWS-shaped fixtures ------------------------------------------------------------------------

type Variant = "linux" | "windows" | "sql" | "dedicated" | "storage" | "reservation" | "rhel-ha";
function product(sku: string, variant: Variant, instanceType = "zt.large"): string {
  const os = variant === "windows" || variant === "sql" ? "Windows" : variant === "rhel-ha" ? "Red Hat Enterprise Linux with HA" : "Linux";
  const operation = variant === "windows" ? "RunInstances:0002" : variant === "sql" ? "RunInstances:0006" : variant === "rhel-ha" ? "RunInstances:1010" : "RunInstances";
  const attributes: Record<string, string> = {
    servicecode: "AmazonEC2", location: "Asia Pacific (Mumbai)", locationType: "AWS Region", instanceType,
    currentGeneration: "Yes", instanceFamily: "General purpose", vcpu: "2", physicalProcessor: "Intel Xeon Platinum 8175",
    clockSpeed: "3.1 GHz", memory: "8 GiB", storage: "EBS only", networkPerformance: "Up to 10 Gigabit",
    processorArchitecture: "64-bit", tenancy: variant === "dedicated" ? "Dedicated" : "Shared", operatingSystem: os,
    licenseModel: "No License required", usagetype: "APS3-BoxUsage:" + instanceType, operation,
    capacitystatus: variant === "reservation" ? "UnusedCapacityReservation" : "Used", ecu: "10", gpuMemory: "NA",
    intelAvxAvailable: "Yes", intelAvx2Available: "Yes", intelTurboAvailable: "Yes", marketoption: "OnDemand",
    normalizationSizeFactor: "4", preInstalledSw: variant === "sql" ? "SQL Std" : "NA", processorFeatures: "Intel AVX; Intel AVX2; Intel AVX512; Intel Turbo",
    regionCode: "ap-south-1", servicename: "Amazon Elastic Compute Cloud", vpcnetworkingsupport: "true",
  };
  return JSON.stringify({ sku, productFamily: variant === "storage" ? "Storage" : "Compute Instance", attributes }, null, 6);
}
function onDemandTerm(sku: string, usd: string): string {
  const code = `${sku}.JRTCKXETXF`;
  return JSON.stringify({ [code]: {
    offerTermCode: "JRTCKXETXF", sku, effectiveDate: "2026-11-01T00:00:00Z",
    priceDimensions: { [`${code}.6YS6EN2CT7`]: { rateCode: `${code}.6YS6EN2CT7`, description: `$${usd} per On Demand Linux zt.large Instance Hour`, beginRange: "0", endRange: "Inf", unit: "Hrs", pricePerUnit: { USD: usd }, appliesTo: [] } },
    termAttributes: {},
  } }, null, 6);
}
function reservedTerms(sku: string): string {
  const terms: Record<string, unknown> = {};
  for (const code of ["4NA7Y494T4", "6QCMYABX3D", "7NE97W5U4E"]) {
    terms[`${sku}.${code}`] = {
      offerTermCode: code, sku, effectiveDate: "2026-11-01T00:00:00Z",
      priceDimensions: {
        [`${sku}.${code}.2TG2D8R56U`]: { rateCode: `${sku}.${code}.2TG2D8R56U`, description: "Upfront Fee", unit: "Quantity", pricePerUnit: { USD: "1234" }, appliesTo: [] },
        [`${sku}.${code}.6YS6EN2CT7`]: { rateCode: `${sku}.${code}.6YS6EN2CT7`, description: "Linux/UNIX (Amazon VPC), zt.large reserved instance applied", beginRange: "0", endRange: "Inf", unit: "Hrs", pricePerUnit: { USD: "0.0410000000" }, appliesTo: [] },
      },
      termAttributes: { LeaseContractLength: "3yr", OfferingClass: "standard", PurchaseOption: "Partial Upfront" },
    };
  }
  return JSON.stringify(terms, null, 6);
}

const IRRELEVANT: Variant[] = ["sql", "dedicated", "storage", "reservation", "rhel-ha"];
const RELEVANT = [
  { sku: "RELEVANTLINUX0001", variant: "linux" as const, type: "zt.large", usd: "0.0960000000" },
  { sku: "RELEVANTWINDOWS01", variant: "windows" as const, type: "zt.large", usd: "0.1880000000" },
  { sku: "RELEVANTLINUX0002", variant: "linux" as const, type: "zt.xlarge", usd: "0.1920000000" },
  { sku: "RELEVANTLINUX0003", variant: "linux" as const, type: "zt.2xlarge", usd: "0.3840000000" },
];

/** Yields an AWS-shaped price file in pieces; relevant SKUs are placed at the start, middle and end of products. */
function* awsPriceFile(irrelevantCount: number): Generator<string> {
  yield "{\n  \"formatVersion\" : \"v1.0\",\n  \"disclaimer\" : \"This pricing list is for informational purposes only.\",\n  \"offerCode\" : \"AmazonEC2\",\n  \"version\" : \"20261127000000\",\n  \"publicationDate\" : \"2026-11-27T00:00:00Z\",\n  \"products\" : {\n";
  const placed = new Map([[0, RELEVANT[0]!], [Math.floor(irrelevantCount / 2), RELEVANT[1]!], [Math.floor(irrelevantCount / 2) + 1, RELEVANT[2]!], [irrelevantCount, RELEVANT[3]!]]);
  const skus = (function* () {
    for (let i = 0; i <= irrelevantCount; i++) {
      const relevant = placed.get(i);
      if (relevant) yield { sku: relevant.sku, variant: relevant.variant as Variant, type: relevant.type, usd: relevant.usd };
      if (i < irrelevantCount) yield { sku: `IRRELEVANT${String(i).padStart(10, "0")}`, variant: IRRELEVANT[i % IRRELEVANT.length]!, type: "zt.large", usd: "0.5000000000" };
    }
  });
  let first = true;
  for (const p of skus()) { yield `${first ? "" : ",\n"}    "${p.sku}" : ${product(p.sku, p.variant, p.type)}`; first = false; }
  yield "\n  },\n  \"terms\" : {\n    \"OnDemand\" : {\n";
  first = true;
  for (const p of skus()) { yield `${first ? "" : ",\n"}      "${p.sku}" : ${onDemandTerm(p.sku, p.usd)}`; first = false; }
  yield "\n    },\n    \"Reserved\" : {\n";
  first = true;
  for (const p of skus()) { yield `${first ? "" : ",\n"}      "${p.sku}" : ${reservedTerms(p.sku)}`; first = false; }
  yield "\n    }\n  }\n}\n";
}

/** Bytes per irrelevant SKU across products, OnDemand and Reserved (for sizing the synthetic file). */
function bytesPerSku(): number {
  const sku = "IRRELEVANT0000000000";
  return Buffer.byteLength(`,\n    "${sku}" : ${product(sku, "sql")},\n      "${sku}" : ${onDemandTerm(sku, "0.5000000000")},\n      "${sku}" : ${reservedTerms(sku)}`);
}

/** A pull-based stream of ~1 MiB chunks; nothing is written to disk or retained. */
function generatedStream(pieces: Iterator<string>, onChunk?: (bytes: number) => void): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      let text = "";
      while (text.length < 1024 * 1024) {
        const next = pieces.next();
        if (next.done) break;
        text += next.value;
      }
      if (!text) { controller.close(); return; }
      const bytes = encoder.encode(text);
      onChunk?.(bytes.byteLength);
      controller.enqueue(bytes);
    },
  }, { highWaterMark: 0 });
}

function fullSnapshot(text: string): RawComputeSnapshot {
  return { kind: "aws_ec2_prices", url: PRICE_URL, region: "ap-south-1", retrievedAt: NOW, sha256: "0".repeat(64), data: JSON.parse(text) };
}

describe("AWS EC2 price-file projection", () => {
  it("keeps only the products and On-Demand terms the normalizer reads, and normalizes identically", () => {
    const text = [...awsPriceFile(25)].join("");
    const projector = new AwsPriceProjector();
    const bytes = encoder.encode(text);
    for (let at = 0; at < bytes.length; at += 997) projector.write(bytes.subarray(at, at + 997));
    const data = projector.finish();
    const products = data.products as Record<string, Record<string, unknown>>;
    // SQL, HA, dedicated, storage and capacity-reservation products are gone; RHEL-HA (unpriced OS) remains as a stub.
    expect(Object.keys(products).filter(sku => sku.startsWith("RELEVANT")).sort()).toEqual(RELEVANT.map(r => r.sku).sort());
    expect(Object.keys(products).every(sku => sku.startsWith("RELEVANT") || (products[sku]!.attributes as Record<string, unknown>).operatingSystem === "Red Hat Enterprise Linux with HA")).toBe(true);
    expect(Object.keys(products[RELEVANT[0]!.sku]!.attributes as object)).not.toContain("processorFeatures");
    const terms = data.terms as Record<string, Record<string, unknown>>;
    expect(Object.keys(terms)).toEqual(["OnDemand"]);
    expect(Object.keys(terms.OnDemand!).sort()).toEqual(RELEVANT.map(r => r.sku).sort());
    // Whole native records survive, including fields after nested objects (record boundaries track depth exactly).
    expect(terms.OnDemand![RELEVANT[0]!.sku]).toEqual(JSON.parse(onDemandTerm(RELEVANT[0]!.sku, RELEVANT[0]!.usd)));
    expect(data).toMatchObject({ formatVersion: "v1.0", offerCode: "AmazonEC2", version: "20261127000000" });
    expect(projector.stats).toMatchObject({ products: 29, onDemandSkus: 29, retainedOnDemandSkus: 4 });

    const full = normalizeAwsSnapshots([fullSnapshot(text)], NOW);
    const projected = normalizeAwsSnapshots([{ ...fullSnapshot(text), data }], NOW);
    expect(projected).toEqual(full);
    expect(full.offers.map(o => o.instanceType).sort()).toEqual(["zt.2xlarge", "zt.large", "zt.xlarge"]);
  });

  it("fails closed on non-object sections, terms before products and too many retained products", () => {
    const run = (text: string, limits = {}) => { const p = new AwsPriceProjector(limits); p.write(encoder.encode(text)); return p.finish(); };
    expect(() => run("[]")).toThrow(/must be a JSON object/);
    expect(() => run("{\"products\":[]}")).toThrow(/invalid products/);
    expect(() => run("{\"products\":{},\"terms\":{\"OnDemand\":[]}}")).toThrow(/invalid OnDemand/);
    expect(() => run("{\"terms\":{\"OnDemand\":{}},\"products\":{}}")).toThrow(/before its products/);
    expect(() => run("{\"products\":{},\"products\":{}}")).toThrow(/repeats/);
    expect(run("{\"products\":{},\"terms\":{}}")).toEqual({ products: {}, terms: {} });
    const many = `{"products":{${RELEVANT.map(r => `"${r.sku}":${product(r.sku, r.variant)}`).join(",")}}}`;
    expect(() => run(many, { maxRetainedProducts: 3 })).toThrow(/retained product bound/);
    expect(() => run(many, { maxRecordBytes: 200 })).toThrow(/record size bound/);
  });
});

// ---- Synthetic large stream ---------------------------------------------------------------------

// Larger than AWS's us-east-1 EC2 file (484,550,249 bytes). Runs in ~8 s; ZENITH_SMALL_STREAM_TEST=1 shrinks it to 64 MiB.
const SMALL = process.env.ZENITH_SMALL_STREAM_TEST === "1";
const TARGET_BYTES = SMALL ? 64 * 1024 * 1024 : 485 * 1000 * 1000;

describe("streamed AWS price file with bounded memory", () => {
  it(`extracts relevant offers from a ${SMALL ? "64 MiB" : "485 MB"} generated price file with bounded heap growth`, async () => {
    const count = Math.ceil(TARGET_BYTES / bytesPerSku());
    // Measure live (retained) heap: collect garbage before sampling so unswept chunk garbage is not counted.
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    gc();
    const baseline = process.memoryUsage().heapUsed;
    let peak = baseline;
    let rawPeak = baseline;
    let streamed = 0;
    let chunks = 0;
    const hash = createHash("sha256");
    const stream = generatedStream(awsPriceFile(count)[Symbol.iterator](), (bytes) => {
      streamed += bytes;
      if (++chunks % 8 === 0) rawPeak = Math.max(rawPeak, process.memoryUsage().heapUsed);
      if (chunks % 64 === 0) { gc(); peak = Math.max(peak, process.memoryUsage().heapUsed); }
    });
    const started = Date.now();
    const projector = new AwsPriceProjector();
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      projector.write(value);
    }
    const data = projector.finish();
    const seconds = (Date.now() - started) / 1000;
    gc();
    peak = Math.max(peak, process.memoryUsage().heapUsed);
    const growthMb = (peak - baseline) / 1024 / 1024;
    const rawGrowthMb = (rawPeak - baseline) / 1024 / 1024;
    console.info(`[collect-stream] streamed ${(streamed / 1e6).toFixed(1)} MB (${count} irrelevant SKUs) in ${seconds.toFixed(1)} s; peak live heap growth ${growthMb.toFixed(1)} MiB (un-collected peak ${rawGrowthMb.toFixed(1)} MiB); retained ${projector.stats.retainedProducts} products`);

    expect(streamed).toBeGreaterThanOrEqual(TARGET_BYTES);
    expect(growthMb).toBeLessThan(150);
    const offers = normalizeAwsSnapshots([{ kind: "aws_ec2_prices", url: PRICE_URL, region: "ap-south-1", retrievedAt: NOW, sha256: hash.digest("hex"), data }], NOW).offers;
    expect(offers.map(o => [o.instanceType, o.price?.hourlyUsd, o.platformRates?.map(r => r.platform.operatingSystem)]).sort()).toEqual([
      ["zt.2xlarge", "0.384", undefined],
      ["zt.large", "0.096", ["windows"]],
      ["zt.xlarge", "0.192", undefined],
    ]);
  }, 180_000);
});

// ---- Collector integration: streaming, retries, idle timeout ------------------------------------

let scopeDirectory: string;
let env: Record<string, string>;
beforeEach(() => { scopeDirectory = mkdtempSync(join(tmpdir(), "zenith-collect-stream-scope-")); env = writeComputeScopeFixture(scopeDirectory); });
afterEach(() => { rmSync(scopeDirectory, { recursive: true, force: true }); });

const INDEX = { regions: { "ap-south-1": { currentVersionUrl: "/offers/v1.0/aws/AmazonEC2/current/ap-south-1/index.json" } } };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
function deps(fetcher: typeof fetch, extra: Partial<ComputeCollectionDeps> = {}): ComputeCollectionDeps {
  return { env, fetch: fetcher, now: () => NOW, sleep: async () => {}, ...extra };
}
/** Emits the given chunks with a delay before each; `stallAfter` stops sending (without closing) after that many chunks. */
function pacedBody(chunks: Uint8Array[], delayMs: number, stallAfter = Infinity): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index >= stallAfter) { await new Promise(() => undefined); return; }
      await new Promise(done => setTimeout(done, delayMs));
      if (index >= chunks.length) { controller.close(); return; }
      controller.enqueue(chunks[index++]!);
    },
  }, { highWaterMark: 0 });
}

describe("AWS collection over the streaming path", () => {
  const text = [...awsPriceFile(10)].join("");
  const bytes = encoder.encode(text);
  const split = (size: number) => Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size));

  it("streams the price file, hashes the native bytes and yields a valid projected snapshot", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(new Response(pacedBody(split(4096), 0), { status: 200 }));
    const [snapshot] = await collectComputeSnapshots({ provider: "aws" }, deps(fetcher));
    expect(snapshot!.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(Object.keys((snapshot!.data as { products: object }).products)).toHaveLength(RELEVANT.length + 2);
    expect(() => parseRawComputeSnapshots({ schemaVersion: 1, snapshots: [snapshot] })).not.toThrow();
    expect(normalizeAwsSnapshots([snapshot!], NOW)).toEqual(normalizeAwsSnapshots([{ ...fullSnapshot(text), sha256: snapshot!.sha256 }], NOW));
    expect(fetcher.mock.calls[1]![1]).toMatchObject({ redirect: "error" });
  });

  it("retries 502 and 504 for the price file, then succeeds", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(json({ message: "bad gateway" }, 502))
      .mockResolvedValueOnce(json({ message: "timeout" }, 504))
      .mockResolvedValueOnce(new Response(bytes, { status: 200 }));
    const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    const output = await collectComputeSnapshots({ provider: "aws" }, deps(fetcher, { sleep }));
    expect(output).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
  });

  it("bounds 500 retries and does not retry other client errors", async () => {
    const failing = vi.fn<typeof fetch>().mockImplementation(async () => json({ error: "sensitive-body" }, 500));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(failing))).rejects.toThrow("HTTP 500");
    expect(failing).toHaveBeenCalledTimes(4);
    const forbidden = vi.fn<typeof fetch>().mockImplementation(async () => json({}, 403));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(forbidden))).rejects.toThrow("HTTP 403");
    expect(forbidden).toHaveBeenCalledTimes(1);
  });

  it("applies the timeout to inactivity, not to the whole body", async () => {
    // Twelve chunks 40 ms apart: ~480 ms in total, far beyond the 150 ms idle bound, but never idle that long.
    const slow = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(new Response(pacedBody(split(Math.ceil(bytes.length / 12)), 40), { status: 200 }));
    const started = Date.now();
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(slow, { timeouts: { idleMs: 150 } }))).resolves.toHaveLength(1);
    expect(Date.now() - started).toBeGreaterThan(300);

    // The body stops after two chunks without closing: the idle timer fails the run.
    const stalled = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(new Response(pacedBody(split(1024), 0, 2), { status: 200 }));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(stalled, { timeouts: { idleMs: 100 } }))).rejects.toThrow(/stopped sending data/);

    // Headers that never arrive are bounded by the same idle timer, even if fetch ignores the abort signal.
    const hung = vi.fn<typeof fetch>().mockImplementation(() => new Promise<Response>(() => undefined));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(hung, { timeouts: { idleMs: 50 } }))).rejects.toThrow(/could not be reached/);

    // The overall ceiling still bounds a steady trickle.
    const trickle = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(new Response(pacedBody(split(256), 10), { status: 200 }));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(trickle, { timeouts: { idleMs: 1000, totalMs: 120 } }))).rejects.toThrow(/time limit/);
  });

  it("rejects a malformed or over-deep price file without publishing a snapshot", async () => {
    const truncated = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(new Response(bytes.subarray(0, bytes.length - 3), { status: 200 }));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(truncated))).rejects.toThrow(/valid bounded EC2 price file/);
    const deep = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(new Response(`{"x":${"[".repeat(100)}${"]".repeat(100)}}`, { status: 200 }));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(deep))).rejects.toThrow(/depth bound/);
    const huge = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(INDEX))
      .mockResolvedValueOnce(new Response(bytes, { status: 200 }));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps(huge, { awsPriceStreamLimits: { maxValueBytes: 8 } }))).rejects.toThrow(/single-value size/);
  });
});
