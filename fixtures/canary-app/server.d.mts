/** Type declarations for the dependency-free ESM fixture used by Vitest. */
import type { Server } from "node:http";
export function readRevision(file?: URL | string): string;
export function createApp(revision: string): Server;
