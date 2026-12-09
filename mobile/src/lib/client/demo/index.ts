import type { ZenithClient } from "../contract";

/** Replaced by the demo-client work package. Must stay a synchronous factory returning a singleton. */
export function createDemoClient(): ZenithClient {
  throw new Error("DemoClient not implemented yet");
}
