import { describe, expect, it } from "vitest";
import { managedPrivateAddress, networkStatus } from "@/lib/managed-serving/network-view";
import type { Service } from "@/lib/domain/types";
import { objectName } from "@/lib/providers/kubernetes/naming";

const s:Service = { id:"web", name:"public--api", kind:"web", source:{type:"image", image:"docker.io/example/app:1"}, ownership:"managed", port:3000, size:"small", replicas:1, env:[] };

describe("managed networking view", () => {
  it("uses the same short, namespaced name as the emitted Service", () => {
    expect(managedPrivateAddress(s)).toEqual({serviceId:"web",host:objectName({address:"service/public--api"}),port:3000,source:"deployed_config"});
    expect(managedPrivateAddress({...s,kind:"cron"})).toBeNull();
    expect(managedPrivateAddress({...s,ownership:"referenced"})).toBeNull();
    expect(managedPrivateAddress({...s,port:undefined})).toBeNull();
  });
  it("does not report unwitnessed certificates and excludes raw controller detail",()=>{
    const scope={workspaceId:"ws",environmentId:"env"};
    expect(networkStatus(scope,[],null,false)).toMatchObject({gateway:"unknown",wildcardCertificate:"unknown",certificates:[]});
    const answer=networkStatus(scope,[{object:"custom_certificate",host:"app.example.com",state:"ready",detail:"controller-message"}],null,true);
    expect(answer.certificates).toEqual([{hostname:"app.example.com",state:"ready"}]);
    expect(JSON.stringify(answer)).not.toContain("controller-message");
  });
});
