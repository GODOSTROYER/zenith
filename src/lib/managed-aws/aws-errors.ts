/** Provider error names, compared exactly. Provider messages are never surfaced: they can name other resources. */
export const awsErrorName = (e: unknown): string => (e instanceof Error ? e.name : "");
export const isAwsError = (e: unknown, ...names: string[]): boolean => names.includes(awsErrorName(e));

/** `undefined` only for the listed "it does not exist" errors; anything else, access denied included, is thrown. */
export async function absentOn<T>(names: string[], read: () => Promise<T>): Promise<T | undefined> {
  try { return await read(); }
  catch (e) { if (isAwsError(e, ...names)) return undefined; throw e; }
}

export async function pause(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const done = () => { signal?.removeEventListener("abort", stop); resolve(); };
    const timer = setTimeout(done, ms);
    const stop = () => { clearTimeout(timer); reject(signal?.reason ?? new Error("aborted")); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}
