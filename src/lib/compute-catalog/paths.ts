import { realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

/** Resolve existing aliases, including a destination whose final directories do not exist yet. */
export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try { return await realpath(absolute); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(absolute) === absolute) throw error;
    return join(await canonicalPath(dirname(absolute)), basename(absolute));
  }
}
