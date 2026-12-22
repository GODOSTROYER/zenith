import { describe,it,expect } from "vitest";
import {conflictingAwsRole,AWS_ROLE_FIELDS} from "@/lib/credentials/aws/role-separation";
import {applyRotationPatch} from "@/lib/connections/schemas";
import {confirmsCustomerAwsIdentity} from "@/lib/connections/assignment-policy";
import type {ProviderConnection, AwsConnectionConfig} from "@/lib/credentials/types";
import type {CloudConnection} from "@/lib/domain/types";
const acct="123456789012", role=(r:string)=>"arn:aws:iam::"+acct+":role/"+r;
const good:AwsConnectionConfig={provider:"aws",mode:"aws_assume_role",region:"us-east-1",accountId:acct,externalId:"fixture-external-1",
  observeRoleArn:role("Observe"),deployRoleArn:role("Deploy"),secretWriterRoleArn:role("WriteSecrets"),codeBuildRoleArn:role("BuildSource")};
const product={id:"mirror",workspaceId:"ws",region:good.region,provider:"aws",status:"healthy",platformConnectionId:"native"} as CloudConnection;
const native={id:"native",workspaceId:"ws",legacyConnectionId:"mirror",status:"verified",config:good,verifiedAt:"2026-02-01T00:00:00.000Z"} as ProviderConnection;
describe("separate principals for direct customer AWS access",()=>{
  it("allows four distinct registered roles, allows omission of unused optional roles, and preserves unaltered configuration",()=>{
    expect(conflictingAwsRole(good)).toBeUndefined();expect(confirmsCustomerAwsIdentity("ws",product,native)).toBe(true);
    expect(conflictingAwsRole({observeRoleArn:good.observeRoleArn})).toBeUndefined();
    expect(applyRotationPatch(good,{observeRoleArn:role("v2/Observer")})).toMatchObject({observeRoleArn:role("v2/Observer"),deployRoleArn:good.deployRoleArn});
  });
  for(let a=0;a<AWS_ROLE_FIELDS.length;a++)for(let b=a+1;b<AWS_ROLE_FIELDS.length;b++){
    const first=AWS_ROLE_FIELDS[a],other=AWS_ROLE_FIELDS[b];
    it(`holds ${first} plus ${other} using one role name, including differently cased paths`,()=>{
      const base=good[first]!.split("/").pop()!;const next={...good,[other]:role("new/"+base.toUpperCase())};
      expect(conflictingAwsRole(next)).toBe(other);
      expect(()=>applyRotationPatch(good,{[other]:next[other]})).toThrow(/separate AWS roles/);
      expect(confirmsCustomerAwsIdentity("ws",product,{...native,config:next})).toBe(false);
    });
  }
});
