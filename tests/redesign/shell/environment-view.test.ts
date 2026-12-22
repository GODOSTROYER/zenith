import { describe, expect, it } from "vitest";
import type { Changeset, Deployment, Environment } from "@/lib/domain/types";
import {
  deployedNodeCount,
  environmentHosting,
  environmentState,
  isProduction,
  runningMonthlyUsd,
  shortEnvironmentName,
} from "@/components/shell/environment-view";

type Env = Pick<Environment, "class" | "deployedRevisionId" | "activeDeploymentId">;
const env = (over: Partial<Env> = {}): Env => ({ class: "production", ...over }) as Env;
const cost = (c: Record<string, unknown>) => ({ cost: c }) as unknown as Pick<Changeset, "cost">;

describe("environmentState", () => {
  it("names the environment's state from the payload", () => {
    expect(environmentState(env({ deployedRevisionId: "rev_1" }))).toBe("Live");
    expect(environmentState(env({ class: "sandbox", deployedRevisionId: "rev_1" }))).toBe("Running");
    expect(environmentState(env({ class: "staging", deployedRevisionId: "rev_1" }))).toBe("Running");
    expect(environmentState(env())).toBe("Not deployed");
    expect(environmentState(env({ class: "sandbox" }))).toBe("Not deployed");
  });

  it("requires the exact recorded writer before saying Deploying; a writer alone is not evidence", () => {
    const active={...env(),id:"env",projectId:"p",activeDeploymentId:"dep_1"};
    const d:Deployment={id:"dep_1",projectId:"p",environmentId:"env",revisionId:"r1",status:"applying",steps:[],outputs:[],createdAt:"2026-12-20T12:00:00Z",actor:{type:"user",id:"u",name:"Fixture"},changeSummary:"",estCostDeltaUsd:0};
    expect(environmentState(active)).toBe("Status unconfirmed");
    expect(environmentState(active,[d])).toBe("Deploying");
    expect(environmentState({...active,deployedRevisionId:"rev_1"},[d])).toBe("Deploying");
    expect(environmentState(active,[{...d,guidedReviewHeld:true,executor:"workflow",status:"planning"}])).toBe("Held locally");
    expect(environmentState(active,[{...d,environmentId:"foreign"}])).toBe("Status unconfirmed");
    expect(environmentState(active,[d,d])).toBe("Status unconfirmed");
  });

  it("tells production apart", () => {
    expect(isProduction({ class: "production" })).toBe(true);
    expect(isProduction({ class: "sandbox" })).toBe(false);
    expect(isProduction(undefined)).toBe(false);
  });
});

describe("shortEnvironmentName", () => {
  it("shortens Production only", () => {
    expect(shortEnvironmentName("Production")).toBe("Prod");
    expect(shortEnvironmentName("production")).toBe("Prod");
    expect(shortEnvironmentName(" Production ")).toBe("Prod");
    expect(shortEnvironmentName("Production EU")).toBe("Production EU");
    expect(shortEnvironmentName("Staging")).toBe("Staging");
  });
});

describe("environmentHosting", () => {
  const connections = [
    { id: "c_aws", provider: "aws", region: "eu-west-1" },
    { id: "c_sbx", provider: "sandbox", region: "local" },
  ] as never;

  it("prefers the environment's target over its connection and the changeset's pricing", () => {
    const hosting = environmentHosting(
      { target: { provider: "gcp", region: "europe-west4" }, connectionId: "c_aws", region: "us-east-1" } as never,
      { connections, changeset: cost({ provider: "azure", region: "westeurope" }) }
    );
    expect(hosting).toEqual({ provider: "gcp", mark: "gcp", name: "Google Cloud", region: "europe-west4", simulated: false });
  });

  it("falls back to the connection, then the changeset", () => {
    expect(environmentHosting({ connectionId: "c_aws" } as never, { connections, changeset: cost({ provider: "azure" }) }))
      .toMatchObject({ provider: "aws", name: "AWS", region: "eu-west-1" });
    // The environment's own region beats the connection's.
    expect(environmentHosting({ connectionId: "c_aws", region: "us-east-2" } as never, { connections }).region).toBe("us-east-2");
    expect(environmentHosting({} as never, { changeset: cost({ provider: "zenith", region: "fra" }) }))
      .toMatchObject({ provider: "zenith", name: "Zenith", region: "fra", simulated: false });
  });

  it("marks the sandbox and LocalStack as simulated", () => {
    expect(environmentHosting({ connectionId: "c_sbx" } as never, { connections })).toMatchObject({
      provider: "sandbox", mark: "sandbox", name: "Sandbox", simulated: true,
    });
    expect(environmentHosting({ target: { provider: "localstack" } } as never).simulated).toBe(true);
  });

  it("names a provider without a mark from the provider list, else by its id", () => {
    const providers = [{ id: "hetzner", displayName: "Hetzner Cloud" }];
    expect(environmentHosting({ target: { provider: "hetzner" } } as never, { providers })).toMatchObject({
      provider: "hetzner", mark: null, name: "Hetzner Cloud", simulated: false,
    });
    expect(environmentHosting({ target: { provider: "hetzner" } } as never).name).toBe("hetzner");
  });

  it("says hosting is not chosen when nothing says where", () => {
    expect(environmentHosting(undefined)).toEqual({
      provider: undefined, mark: null, name: "Hosting not chosen", region: undefined, simulated: false,
    });
    expect(environmentHosting({ connectionId: "missing" } as never, { connections }).name).toBe("Hosting not chosen");
  });
});

describe("deployedNodeCount / runningMonthlyUsd", () => {
  const deployed = { deployedRevisionId: "rev_1" } as Pick<Environment, "deployedRevisionId">;
  const empty = {} as Pick<Environment, "deployedRevisionId">;
  const priced = cost({ currentMonthlyUsd: 65, deployedPerNodeMonthlyUsd: { api: 20, web: 15, db: 30 } });

  it("counts the deployed nodes the running estimate prices", () => {
    expect(deployedNodeCount(deployed, priced)).toBe(3);
    expect(deployedNodeCount(deployed, cost({ deployedPerNodeMonthlyUsd: {} }))).toBe(0);
    expect(deployedNodeCount(deployed, cost({}))).toBeUndefined();
    expect(deployedNodeCount(deployed, undefined)).toBeUndefined();
    expect(deployedNodeCount(empty, priced)).toBeUndefined();
  });

  it("reads the running estimate only when something runs", () => {
    expect(runningMonthlyUsd(deployed, priced)).toBe(65);
    expect(runningMonthlyUsd(deployed, cost({ currentMonthlyUsd: 0 }))).toBe(0);
    expect(runningMonthlyUsd(deployed, cost({ currentMonthlyUsd: Number.NaN }))).toBeUndefined();
    expect(runningMonthlyUsd(deployed, cost({}))).toBeUndefined();
    expect(runningMonthlyUsd(deployed, undefined)).toBeUndefined();
    expect(runningMonthlyUsd(empty, priced)).toBeUndefined();
  });
});
