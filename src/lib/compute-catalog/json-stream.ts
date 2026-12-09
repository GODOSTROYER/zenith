/**
 * Bounded-memory incremental JSON tokenizer plus an AWS EC2 price-file projector.
 *
 * AWS publishes single-document EC2 price lists that exceed V8's maximum string length
 * (us-east-1 is ~485 MB), so they cannot be buffered and passed to JSON.parse. The tokenizer
 * accepts arbitrary byte chunks (boundaries may fall inside strings, escapes, UTF-8 sequences,
 * numbers or literals) and emits SAX-style events. Memory is bounded by the deepest open
 * container and the largest single scalar, never by the document size.
 */
import { AWS_PRICE_PRODUCT_ATTRIBUTES, billingOs, isAwsComputePriceProduct } from "./normalize-aws";

export class JsonStreamError extends Error {
  constructor(message: string) { super(message); this.name = "JsonStreamError"; }
}

export type JsonScalar = string | number | boolean | null;

export interface JsonStreamHandler {
  startObject(): void;
  endObject(): void;
  startArray(): void;
  endArray(): void;
  key(name: string): void;
  value(value: JsonScalar): void;
}

export interface JsonStreamLimits {
  /** Maximum number of simultaneously open objects/arrays. */
  maxDepth: number;
  /** Maximum encoded size of a single string, key or number token. */
  maxValueBytes: number;
  /** Maximum size of the whole document. */
  maxTotalBytes: number;
}

export const DEFAULT_JSON_STREAM_LIMITS: JsonStreamLimits = { maxDepth: 64, maxValueBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 * 1024 };

// Grammar expectations.
const VALUE = 0, VALUE_OR_END_ARRAY = 1, KEY_OR_END_OBJECT = 2, KEY = 3, COLON = 4, COMMA_OR_END = 5, DONE = 6;
// Lexer states.
const NONE = 0, STRING = 1, ESCAPE = 2, UNICODE = 3, NUMBER = 4, LITERAL = 5;
const OBJECT = 1, ARRAY = 2;
const NUMBER_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const ESCAPES: Record<number, string> = { 0x22: "\"", 0x5c: "\\", 0x2f: "/", 0x62: "\b", 0x66: "\f", 0x6e: "\n", 0x72: "\r", 0x74: "\t" };

function hexValue(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  return -1;
}

export class JsonStreamTokenizer {
  /** Total bytes consumed so far. */
  position = 0;
  /** When set, string values and keys are validated but not decoded; handlers receive "". */
  skipStrings = false;

  private readonly limits: JsonStreamLimits;
  private readonly stack: Uint8Array;
  private depth = 0;
  private expect = VALUE;
  private lex = NONE;
  // String token state.
  private strIsKey = false;
  private strSkip = false;
  private strSize = 0;
  private strBytes = Buffer.alloc(1024);
  private strLen = 0;
  private strText = "";
  private unicodeCount = 0;
  private unicodeValue = 0;
  // Number / literal token state.
  private scalar = "";
  private ended = false;

  constructor(private readonly handler: JsonStreamHandler, limits: Partial<JsonStreamLimits> = {}) {
    this.limits = { ...DEFAULT_JSON_STREAM_LIMITS, ...limits };
    this.stack = new Uint8Array(this.limits.maxDepth + 1);
  }

  private fail(message: string): never {
    throw new JsonStreamError(`${message} at byte ${this.position}.`);
  }

  write(input: Uint8Array): void {
    if (this.ended) this.fail("JSON input continued after end");
    const chunk = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const n = chunk.length;
    if (this.position + n > this.limits.maxTotalBytes) this.fail("JSON document exceeds the total size bound");
    const base = this.position;
    let i = 0;
    try {
      while (i < n) {
        switch (this.lex) {
          case STRING: {
            let j = i;
            while (j < n) {
              const b = chunk[j]!;
              if (b === 0x22 || b === 0x5c || b < 0x20) break;
              j++;
            }
            this.addStringBytes(chunk, i, j);
            if (j === n) { i = n; break; }
            const b = chunk[j]!;
            this.position = base + j;
            if (b === 0x22) {
              this.lex = NONE;
              this.finishString(chunk, i, j);
            } else if (b === 0x5c) {
              this.lex = ESCAPE;
            } else this.fail("Unescaped control character in JSON string");
            i = j + 1;
            break;
          }
          case ESCAPE: {
            const b = chunk[i]!;
            this.position = base + i;
            if (b === 0x75) { this.lex = UNICODE; this.unicodeCount = 0; this.unicodeValue = 0; }
            else {
              const escaped = ESCAPES[b];
              if (escaped === undefined) this.fail("Invalid JSON string escape");
              this.addStringText(escaped, 1);
              this.lex = STRING;
            }
            i++;
            break;
          }
          case UNICODE: {
            const h = hexValue(chunk[i]!);
            this.position = base + i;
            if (h < 0) this.fail("Invalid JSON unicode escape");
            this.unicodeValue = this.unicodeValue * 16 + h;
            if (++this.unicodeCount === 4) {
              // UTF-16 code units concatenate, so surrogate pairs split across escapes recombine.
              this.addStringText(String.fromCharCode(this.unicodeValue), 3);
              this.lex = STRING;
            }
            i++;
            break;
          }
          case NUMBER: {
            let j = i;
            while (j < n) {
              const b = chunk[j]!;
              if (!((b >= 0x30 && b <= 0x39) || b === 0x2d || b === 0x2b || b === 0x2e || b === 0x45 || b === 0x65)) break;
              j++;
            }
            this.addScalar(chunk, i, j);
            this.position = base + j;
            if (j < n) this.finishNumber();
            i = j;
            break;
          }
          case LITERAL: {
            let j = i;
            while (j < n) {
              const b = chunk[j]!;
              if (b < 0x61 || b > 0x7a) break;
              j++;
            }
            this.addScalar(chunk, i, j);
            this.position = base + j;
            if (j < n) this.finishLiteral();
            i = j;
            break;
          }
          default: {
            const b = chunk[i]!;
            this.position = base + i;
            i++;
            if (b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09) continue;
            this.structural(b, i);
          }
        }
      }
    } finally {
      this.position = base + n;
    }
  }

  /** Signals end of input; throws unless exactly one complete JSON value was read. */
  end(): void {
    if (this.ended) return;
    if (this.lex === NUMBER) this.finishNumber();
    else if (this.lex === LITERAL) this.finishLiteral();
    this.ended = true;
    if (this.lex !== NONE) this.fail("Unterminated JSON string");
    if (this.expect !== DONE) this.fail("Unexpected end of JSON input");
  }

  private structural(b: number, next: number): void {
    switch (b) {
      case 0x7b: // {
        this.beginValue();
        this.push(OBJECT);
        this.expect = KEY_OR_END_OBJECT;
        this.handler.startObject();
        return;
      case 0x5b: // [
        this.beginValue();
        this.push(ARRAY);
        this.expect = VALUE_OR_END_ARRAY;
        this.handler.startArray();
        return;
      case 0x7d: // }
        if (!(this.expect === KEY_OR_END_OBJECT || (this.expect === COMMA_OR_END && this.stack[this.depth] === OBJECT))) this.fail("Unexpected '}' in JSON");
        this.depth--;
        this.handler.endObject();
        this.afterValue();
        return;
      case 0x5d: // ]
        if (!(this.expect === VALUE_OR_END_ARRAY || (this.expect === COMMA_OR_END && this.stack[this.depth] === ARRAY))) this.fail("Unexpected ']' in JSON");
        this.depth--;
        this.handler.endArray();
        this.afterValue();
        return;
      case 0x3a: // :
        if (this.expect !== COLON) this.fail("Unexpected ':' in JSON");
        this.expect = VALUE;
        return;
      case 0x2c: // ,
        if (this.expect !== COMMA_OR_END) this.fail("Unexpected ',' in JSON");
        this.expect = this.stack[this.depth] === OBJECT ? KEY : VALUE;
        return;
      case 0x22: // "
        if (this.expect === KEY || this.expect === KEY_OR_END_OBJECT) this.strIsKey = true;
        else { this.beginValue(); this.strIsKey = false; }
        this.lex = STRING;
        this.strSkip = this.skipStrings;
        this.strSize = 0;
        this.strLen = 0;
        this.strText = "";
        // Remember where the string started so a string that ends in this chunk decodes without copying.
        this.directStart = next;
        this.direct = true;
        return;
      default:
        if (b === 0x2d || (b >= 0x30 && b <= 0x39)) {
          this.beginValue();
          this.lex = NUMBER;
          this.scalar = String.fromCharCode(b);
          return;
        }
        if (b >= 0x61 && b <= 0x7a) {
          this.beginValue();
          this.lex = LITERAL;
          this.scalar = String.fromCharCode(b);
          return;
        }
        this.fail("Unexpected character in JSON");
    }
  }

  private directStart = 0;
  private direct = false;

  private beginValue(): void {
    if (this.expect !== VALUE && this.expect !== VALUE_OR_END_ARRAY) this.fail("Unexpected JSON value");
  }

  private afterValue(): void {
    this.expect = this.depth === 0 ? DONE : COMMA_OR_END;
  }

  private push(type: number): void {
    if (this.depth >= this.limits.maxDepth) this.fail("JSON nesting exceeds the depth bound");
    this.stack[++this.depth] = type;
  }

  private grow(size: number): void {
    if (size > this.limits.maxValueBytes) this.fail("JSON value exceeds the single-value size bound");
  }

  private addStringBytes(chunk: Buffer, start: number, end: number): void {
    const length = end - start;
    if (!length) return;
    this.strSize += length;
    this.grow(this.strSize);
    if (this.strSkip) return;
    if (this.direct && end < chunk.length && chunk[end] === 0x22 && start === this.directStart) return; // decoded in finishString
    this.direct = false;
    if (this.strLen + length > this.strBytes.length) {
      const next = Buffer.alloc(Math.max(this.strBytes.length * 2, this.strLen + length));
      this.strBytes.copy(next, 0, 0, this.strLen);
      this.strBytes = next;
    }
    chunk.copy(this.strBytes, this.strLen, start, end);
    this.strLen += length;
  }

  private flushStringBytes(): void {
    if (this.strLen) {
      this.strText += this.strBytes.toString("utf8", 0, this.strLen);
      this.strLen = 0;
    }
  }

  private addStringText(text: string, encodedBytes: number): void {
    this.direct = false;
    this.strSize += encodedBytes;
    this.grow(this.strSize);
    if (this.strSkip) return;
    this.flushStringBytes();
    this.strText += text;
  }

  private finishString(chunk: Buffer, start: number, end: number): void {
    let text = "";
    if (!this.strSkip) {
      if (this.direct && start === this.directStart) text = chunk.toString("utf8", start, end);
      else { this.flushStringBytes(); text = this.strText; }
    }
    this.direct = false;
    this.strText = "";
    if (this.strBytes.length > 64 * 1024) this.strBytes = Buffer.alloc(1024);
    if (this.strIsKey) {
      this.expect = COLON;
      this.handler.key(text);
    } else {
      this.afterValue();
      this.handler.value(text);
    }
  }

  private addScalar(chunk: Buffer, start: number, end: number): void {
    if (end === start) return;
    if (this.scalar.length + end - start > Math.min(this.limits.maxValueBytes, 4096)) this.fail("JSON number or literal exceeds the size bound");
    this.scalar += chunk.toString("latin1", start, end);
  }

  private finishNumber(): void {
    this.lex = NONE;
    if (!NUMBER_PATTERN.test(this.scalar)) this.fail("Invalid JSON number");
    const value = Number(this.scalar);
    this.scalar = "";
    this.afterValue();
    this.handler.value(value);
  }

  private finishLiteral(): void {
    this.lex = NONE;
    const literal = this.scalar;
    this.scalar = "";
    let value: boolean | null;
    if (literal === "true") value = true;
    else if (literal === "false") value = false;
    else if (literal === "null") value = null;
    else this.fail("Invalid JSON literal");
    this.afterValue();
    this.handler.value(value);
  }
}

/** Assign an own property, including "__proto__", without touching the prototype chain. */
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  else target[key] = value;
}

/** Materializes one subtree from tokenizer events. */
class ValueBuilder {
  private readonly stack: (Record<string, unknown> | unknown[])[] = [];
  private readonly keys: (string | undefined)[] = [];
  result: unknown;
  done = false;

  private add(value: unknown): void {
    const top = this.stack[this.stack.length - 1];
    if (!top) { this.result = value; this.done = true; return; }
    if (Array.isArray(top)) top.push(value);
    else setOwn(top, this.keys[this.keys.length - 1]!, value);
  }
  open(container: Record<string, unknown> | unknown[]): void { this.add(container); this.stack.push(container); this.keys.push(undefined); this.done = false; }
  close(): void {
    this.stack.pop(); this.keys.pop();
    if (!this.stack.length) this.done = true;
  }
  key(name: string): void { this.keys[this.keys.length - 1] = name; }
  value(value: JsonScalar): void { this.add(value); }
}

export interface AwsPriceStreamLimits extends JsonStreamLimits {
  /** Maximum number of retained compute products (each also bounds retained On-Demand terms). */
  maxRetainedProducts: number;
  /** Maximum encoded size of one product or one SKU's term record. */
  maxRecordBytes: number;
  /** Maximum number of top-level scalar metadata fields kept. */
  maxMetadataFields: number;
}

export const DEFAULT_AWS_PRICE_STREAM_LIMITS: AwsPriceStreamLimits = {
  ...DEFAULT_JSON_STREAM_LIMITS, maxRetainedProducts: 200_000, maxRecordBytes: 4 * 1024 * 1024, maxMetadataFields: 64,
};

export interface AwsPriceProjectionStats { products: number; retainedProducts: number; onDemandSkus: number; retainedOnDemandSkus: number }

type Section = "root" | "products" | "terms" | "onDemand";

/**
 * Projects a native AWS EC2 price list (`{..., products: {sku: product}, terms: {OnDemand: {sku: terms}, Reserved: ...}}`)
 * onto the subset the normalizer reads: Shared, NA-software, Used-capacity compute products (with only the
 * attributes in AWS_PRICE_PRODUCT_ATTRIBUTES), and the native On-Demand terms of those products whose operating
 * system and usage operation the normalizer prices. Reserved terms and all other products are never materialized.
 * AWS lists products before terms; terms that precede products are rejected rather than buffered.
 */
export class AwsPriceProjector implements JsonStreamHandler {
  readonly tokenizer: JsonStreamTokenizer;
  readonly stats: AwsPriceProjectionStats = { products: 0, retainedProducts: 0, onDemandSkus: 0, retainedOnDemandSkus: 0 };
  private readonly limits: AwsPriceStreamLimits;
  private readonly metadata: Record<string, unknown> = {};
  private metadataFields = 0;
  private products?: Record<string, unknown>;
  private productsComplete = false;
  private terms?: Record<string, unknown>;
  private onDemand?: Record<string, unknown>;
  /** SKUs whose On-Demand terms the normalizer reads. */
  private readonly pricedSkus = new Set<string>();
  private depth = 0;
  private section: Section = "root";
  private pendingKey: string | undefined;
  private rootKey: string | undefined;
  private recordKey: string | undefined;
  private skipDepth = -1;
  private builder: ValueBuilder | undefined;
  private builderDepth = 0;
  private recordStart = 0;
  private started = false;

  constructor(limits: Partial<AwsPriceStreamLimits> = {}) {
    this.limits = { ...DEFAULT_AWS_PRICE_STREAM_LIMITS, ...limits };
    this.tokenizer = new JsonStreamTokenizer(this, this.limits);
  }

  write(chunk: Uint8Array): void { this.tokenizer.write(chunk); }

  /** Completes parsing and returns the projected native document. */
  finish(): Record<string, unknown> {
    this.tokenizer.end();
    return {
      ...this.metadata,
      ...(this.products ? { products: this.products } : {}),
      ...(this.terms ? { terms: this.onDemand ? { ...this.terms, OnDemand: this.onDemand } : this.terms } : {}),
    };
  }

  private fail(message: string): never {
    throw new JsonStreamError(`${message} at byte ${this.tokenizer.position}.`);
  }

  private beginSkip(): void {
    this.skipDepth = this.depth;
    this.tokenizer.skipStrings = true;
  }

  private beginRecord(container: Record<string, unknown> | unknown[]): void {
    this.builder = new ValueBuilder();
    // Called after the record's container was counted; the record ends when depth returns below it.
    this.builderDepth = this.depth - 1;
    this.recordStart = this.tokenizer.position;
    this.builder.open(container);
  }

  private checkRecordSize(): void {
    if (this.tokenizer.position - this.recordStart > this.limits.maxRecordBytes) this.fail("AWS price record exceeds the record size bound");
  }

  /** Handles a completed value at the record level of the current section. */
  private record(key: string, value: unknown): void {
    if (this.section === "products") {
      this.stats.products++;
      if (!isAwsComputePriceProduct(value)) { delete this.products![key]; return; }
      const product = value as Record<string, unknown>;
      const attrs = product.attributes as Record<string, unknown>;
      const projected: Record<string, unknown> = {};
      for (const name of AWS_PRICE_PRODUCT_ATTRIBUTES) if (Object.hasOwn(attrs, name)) projected[name] = attrs[name];
      const kept: Record<string, unknown> = { productFamily: product.productFamily, attributes: projected };
      if (Object.hasOwn(product, "sku")) kept.sku = product.sku;
      if (!Object.hasOwn(this.products!, key)) {
        if (this.stats.retainedProducts >= this.limits.maxRetainedProducts) this.fail("AWS price file exceeds the retained product bound");
        this.stats.retainedProducts++;
      }
      setOwn(this.products!, key, kept);
      if (billingOs(projected.operatingSystem, projected.operation)) this.pricedSkus.add(typeof product.sku === "string" && product.sku ? product.sku : key);
    } else if (this.section === "onDemand") {
      setOwn(this.onDemand!, key, value);
      this.stats.retainedOnDemandSkus++;
    }
  }

  private enterContainer(isObject: boolean): void {
    if (this.skipDepth >= 0) { this.depth++; return; }
    if (this.builder) { this.depth++; this.builder.open(isObject ? {} : []); return; }
    const key = this.pendingKey;
    this.pendingKey = undefined;
    if (this.depth === 0) {
      if (!isObject) this.fail("AWS price file must be a JSON object");
      this.started = true;
      this.depth++;
      return;
    }
    if (this.depth === 1) {
      this.rootKey = key;
      if (key === "products") {
        if (!isObject) this.fail("AWS price file has an invalid products section");
        if (this.products) this.fail("AWS price file repeats its products section");
        this.products = {};
        this.section = "products";
        this.depth++;
        return;
      }
      if (key === "terms") {
        if (!isObject) this.fail("AWS price file has an invalid terms section");
        if (this.terms) this.fail("AWS price file repeats its terms section");
        if (this.products && !this.productsComplete) this.fail("AWS price file terms overlap its products");
        this.terms = {};
        this.section = "terms";
        this.depth++;
        return;
      }
      this.depth++;
      this.beginSkip();
      return;
    }
    if (this.depth === 2 && this.section === "terms") {
      if (key === "OnDemand") {
        if (!isObject) this.fail("AWS price file has an invalid OnDemand section");
        if (this.onDemand) this.fail("AWS price file repeats its OnDemand section");
        if (!this.productsComplete) this.fail("AWS price file lists On-Demand terms before its products");
        this.onDemand = {};
        this.section = "onDemand";
        this.depth++;
        return;
      }
      this.depth++;
      this.beginSkip();
      return;
    }
    // Record level: products.<sku> or terms.OnDemand.<sku>.
    this.recordKey = key;
    if (this.section === "onDemand") {
      this.stats.onDemandSkus++;
      if (!this.pricedSkus.has(key!)) { this.depth++; this.beginSkip(); return; }
    }
    this.depth++;
    this.beginRecord(isObject ? {} : []);
  }

  private leaveContainer(): void {
    this.depth--;
    if (this.skipDepth >= 0) {
      if (this.depth === this.skipDepth) { this.skipDepth = -1; this.tokenizer.skipStrings = false; }
      return;
    }
    if (this.builder) {
      this.checkRecordSize();
      this.builder.close();
      if (this.depth === this.builderDepth) {
        const value = this.builder.result;
        this.builder = undefined;
        this.record(this.recordKey!, value);
      }
      return;
    }
    if (this.depth === 1) {
      if (this.section === "products") this.productsComplete = true;
      this.section = "root";
      return;
    }
    if (this.depth === 2 && this.section === "onDemand") this.section = "terms";
  }

  startObject(): void { this.enterContainer(true); }
  startArray(): void { this.enterContainer(false); }
  endObject(): void { this.leaveContainer(); }
  endArray(): void { this.leaveContainer(); }

  key(name: string): void {
    if (this.skipDepth >= 0) return;
    if (this.builder) { this.checkRecordSize(); this.builder.key(name); return; }
    this.pendingKey = name;
  }

  value(value: JsonScalar): void {
    if (this.skipDepth >= 0) return;
    if (this.builder) { this.checkRecordSize(); this.builder.value(value); return; }
    const key = this.pendingKey;
    this.pendingKey = undefined;
    if (this.depth === 0) this.fail("AWS price file must be a JSON object");
    if (this.depth === 1) {
      if (key === "products" || key === "terms") this.fail(`AWS price file has an invalid ${key} section`);
      if (!Object.hasOwn(this.metadata, key!)) {
        if (++this.metadataFields > this.limits.maxMetadataFields) this.fail("AWS price file has too many top-level fields");
      }
      setOwn(this.metadata, key!, value);
      return;
    }
    if (this.depth === 2 && this.section === "terms") {
      if (key === "OnDemand") this.fail("AWS price file has an invalid OnDemand section");
      return;
    }
    // Scalar record: products.<sku> = scalar is not a product; an On-Demand scalar is kept only for priced SKUs.
    this.recordKey = key;
    if (this.section === "products") this.record(key!, value);
    else if (this.section === "onDemand") {
      this.stats.onDemandSkus++;
      if (this.pricedSkus.has(key!)) this.record(key!, value);
    }
  }

  /** True once the root object has started (for diagnostics). */
  get hasStarted(): boolean { return this.started; }
  /** Name of the top-level section currently being read (for diagnostics). */
  get currentSection(): string | undefined { return this.depth >= 1 ? this.rootKey : undefined; }
}
