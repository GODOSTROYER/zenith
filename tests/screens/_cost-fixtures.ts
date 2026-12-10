/** Real catalog-priced changesets for the cost UI tests (priced the way the project payload prices them). */
import { diffManifests } from "@/lib/domain/graph";
import { changesetPricerFor, type CostTarget } from "@/lib/cost/estimate";
import { emptyManifest, type Manifest, type Service } from "@/lib/domain/types";

const service = (id: string, over: Partial<Service> = {}): Service => ({
  id, name: id, kind: "web", source: { type: "image", image: `${id}:1` }, size: "small", replicas: 1, env: [], ownership: "managed", ...over,
});

export const deployedManifest: Manifest = {
  ...emptyManifest(),
  services: [service("web"), service("worker", { kind: "worker" })],
  resources: [{ id: "db", name: "db", kind: "postgres", config: {}, size: "small", ownership: "managed" }],
};

/** web doubles its replicas, worker is removed, a cache is added. */
export const workingManifest: Manifest = {
  ...emptyManifest(),
  services: [service("web", { replicas: 2 })],
  resources: [
    { id: "db", name: "db", kind: "postgres", config: {}, size: "small", ownership: "managed" },
    { id: "cache", name: "cache", kind: "redis", config: {}, size: "small", ownership: "managed" },
  ],
};

export const SANDBOX: CostTarget = { provider: "sandbox", region: "local", simulated: true, executesOn: "sandbox" };
export const AWS: CostTarget = { provider: "aws", region: "us-east-1", simulated: false, executesOn: "aws" };

export const pricedChangeset = (target: CostTarget, deployed: Manifest = deployedManifest, working: Manifest = workingManifest) =>
  diffManifests(deployed, working, changesetPricerFor(target));
