/**
 * Pure view models: real payloads → what the redesign shows. No React, no
 * `node:`, no store (L0 — may import `domain/*`, `cost/pricing`, `format`).
 * A screen never re-derives these inline; slices add their own files here.
 */
export * from "./mark-kinds";
export * from "./manifest-shape";
export * from "./service-kind";
export * from "./service-status";
export * from "./host";
export * from "./binding";
export * from "./deploy-phases";
export * from "./changes";
export * from "./cost";
export * from "./roles";
