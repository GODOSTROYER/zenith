import {describe,expect,it} from "vitest";
import {workspaceCloudInventory} from "@/lib/view/cloud-account-inventory";
import type {CloudConnection} from "@/lib/domain/types";
type C=Pick<CloudConnection,"id"|"workspaceId"|"provider"|"status"|"revokedAt">;
const saved=(id:string,provider:C["provider"]="aws",status:C["status"]="healthy",workspaceId="ours"):C=>({id,provider,status,workspaceId});
const input={workspaceId:"ours",providers:[{id:"aws",availability:"available"}]};
describe("workspace account inventory is descriptive and read-only",()=>{
  it("counts only scoped AWS records by recorded status and excludes rehearsal/other records",()=>{
    const result=workspaceCloudInventory({...input,connections:[
      saved("install-A"),saved("install-A"),saved("install-B"),saved("install-C","aws","connecting"),
      saved("old"),{...saved("old"),revokedAt:"2026-01-01T00:00:00Z"},saved("cached","aws","degraded"),
      saved("other-org","aws","healthy","someone-else"),saved("rehearsal","localstack"),saved("historical","gcp"),
    ]});
    expect(result).toEqual({state:"known",savedAws:5,selectableAws:2,needsAttentionAws:2,revokedAws:1,otherSaved:2});
    expect(JSON.stringify(result)).not.toMatch(/install|other-org|someone-else|localstack|gcp|permissions|region|role/);
  });
  it("distinguishes missing data from known empty, and unavailable/preview providers from selectable",()=>{
    expect(workspaceCloudInventory({}).state).toBe("unknown");
    expect(workspaceCloudInventory({...input}).state).toBe("unknown");
    expect(workspaceCloudInventory({...input,connections:[]})).toEqual({state:"known",savedAws:0,selectableAws:0,needsAttentionAws:0,revokedAws:0,otherSaved:0});
    for(const providers of [[],[{id:"aws",availability:"preview"}],[{id:"aws",availability:"planned"}]]){
      expect(workspaceCloudInventory({...input,providers,connections:[saved("one"),saved("local","sandbox")]}))
        .toMatchObject({state:"known",savedAws:1,selectableAws:0,needsAttentionAws:1,otherSaved:1});
    }
  });
  it("does not let duplicate healthy reads mask a degraded or inconsistent record",()=>{
    const old=saved("same");
    expect(workspaceCloudInventory({...input,connections:[{...old,status:"degraded"},old]})).toMatchObject({selectableAws:0,needsAttentionAws:1,savedAws:1});
    expect(workspaceCloudInventory({...input,connections:[old,{...old,provider:"gcp"}]}).state).toBe("unknown");
  });
});
