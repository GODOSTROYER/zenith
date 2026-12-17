import { describe, expect, it } from "vitest";
import { bindingAliasKind, bindingAliasSupport, bindingUrlKey, effectiveBindingUrlKey, validBindingAlias } from "@/lib/domain/binding-alias";
import { bindingAliasCollision, bindingEnv, validateManifest } from "@/lib/domain/graph";
import { Manifest, type Binding, type Environment, type Service } from "@/lib/domain/types";
import { containerEnv } from "@/lib/providers/aws/terraform/container-env";
import { renderEnv } from "@/lib/providers/kubernetes/renderers/workload";
import { managedDatabaseConnectionRef } from "@/lib/providers/zenith/database";
import { expandManifest } from "@/lib/resources/expand";
import type { ContainerServiceSpec } from "@/lib/resources/specs";

const app: Service = { id:"app-id", name:"app", kind:"web", port:3000, size:"small", replicas:1, env:[], ownership:"managed", source:{type:"image",image:"ghcr.io/example/app:1"} };
const dbAlias: Binding = { id:"edge",from:app.id,to:"pg",capability:"sql",envAlias:"DATABASE_URL" };
const serviceAlias: Binding = { id:"service-edge",from:app.id,to:"api-id",capability:"http",envAlias:"PEER_URL" };
const base = Manifest.parse({
  version:1,
  services:[app,{...app,id:"api-id",name:"api--v2",port:4001}],
  resources:[{id:"pg",name:"postgres",kind:"postgres"}],
  bindings:[dbAlias,serviceAlias],
});
const env: Environment = { id:"env-fixture",name:"Staging",class:"staging",region:"us-east-1",projectId:"demo",connectionId:"conn",baseDomain:"project.example.test",
  policies:{approvalRequired:false,allowStatefulDeletion:false},createdAt:"2026-01-01T00:00:00.000Z" };
const graphEnv = { id: env.id, name: env.name, class: env.class, region:env.region, baseDomain:env.baseDomain } as const;

describe("binding URL aliases", () => {
  it("keeps the name through a target rename and preserves all other canonical names",()=>{
    const changed={...base,resources:base.resources.map(r=>({...r,name:"postgres-new"}))};
    expect(bindingUrlKey(changed,dbAlias)).toBe("POSTGRES_NEW_URL");
    expect(effectiveBindingUrlKey(changed,dbAlias)).toBe("DATABASE_URL");
    expect(bindingEnv(changed,dbAlias).map(e=>e.key)).toEqual(["DATABASE_URL","POSTGRES_NEW_HOST","POSTGRES_NEW_PORT","POSTGRES_NEW_USER","POSTGRES_NEW_PASSWORD","POSTGRES_NEW_DATABASE"]);
  });
  it("refuses colliding aliases, unmanaged targets and reserved process variables",()=>{
    const withCollision={...base, services:base.services.map(s=>s.id===app.id?{...s,env:[{key:"DATABASE_URL",secretRef:"vault:fixture"}]}:s)};
    expect(bindingAliasCollision(withCollision,dbAlias,"DATABASE_URL")).toContain("already uses");
    expect(validateManifest(withCollision).some(e=>e.path==="bindings.0.envAlias" && e.level==="error")).toBe(true);
    expect(bindingAliasCollision(base,dbAlias,"PEER_URL")).toContain("already receives");
    expect(validBindingAlias("DATABASE_URL")).toBe(true);
    expect(validBindingAlias("PORT")).toBe(false);
    expect(validBindingAlias("NODE_OPTIONS")).toBe(false);
    const external={...base, resources:base.resources.map(r=>({...r,ownership:"referenced" as const}))};
    expect(bindingAliasKind(external,dbAlias)).toBeUndefined();
  });
  it("populates the managed runtime with a secret reference and a same-namespace DNS endpoint",()=>{
    const graph = expandManifest(base,{ ...graphEnv, provider:"zenith" });
    const service = graph.nodes.find(n=>n.address==="container_service/app")!;
    const spec = service.spec as unknown as ContainerServiceSpec;
    expect(spec.env).toContainEqual({key:"DATABASE_URL",secretRef:managedDatabaseConnectionRef(env.id,"postgres/postgres")});
    expect(spec.env).toContainEqual({key:"PEER_URL",value:expect.stringMatching(/^http:\/\/api-v2-[a-f0-9]{6}:4001$/)});
    const rendered=renderEnv(service,spec.env);
    expect(rendered.find(e=>e.name==="DATABASE_URL")).toEqual({name:"DATABASE_URL",valueFrom:{secretKeyRef:{name:expect.any(String),key:expect.any(String)}}});
    expect(rendered.find(e=>e.name==="PEER_URL")).toMatchObject({name:"PEER_URL",value:expect.stringContaining(":4001")});
  });
  it("stays metadata-only in Sandbox and fails closed on unsupported live runtime",()=>{
    const graph=expandManifest(base,{...graphEnv,provider:"sandbox"});
    const service=graph.nodes.find(n=>n.address==="container_service/app");
    expect(JSON.stringify(service?.spec)).not.toContain("DATABASE_URL");
    expect(()=>expandManifest(base,{...graphEnv,provider:"aws"})).toThrow(/cannot emit a binding URL alias/);
    expect(bindingAliasSupport(base,serviceAlias,"aws",true)).toContain("needs an existing route");
  });
  it("renames only the SSM-backed ECS variable in a legacy AWS Terraform export",()=>{
    const reduced={...base,bindings:[dbAlias]};
    const rendered=containerEnv(reduced,app,env);
    expect(rendered.secrets.find(e=>e.name==="DATABASE_URL")?.expr).toMatch(/^aws_ssm_parameter\./);
    expect(rendered.secrets.some(e=>e.name==="POSTGRES_URL")).toBe(false);
    expect(rendered.secrets.some(e=>e.name==="POSTGRES_PASSWORD")).toBe(true);
    expect(rendered.env.find(e=>e.name==="POSTGRES_PORT")).toBeDefined();
  });
});
