import {z} from "zod";
import {digest} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import type {ExecutionMode} from "../execution-protocol/contracts";
import type {IngressPolicy} from "./types";
const arn=z.string().min(8).max(256);
const profile=z.strictObject({host:z.string().regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/),path:z.string().regex(/^\/[\w.~/-]{0,255}$/).refine(p=>!p.split("/").some(x=>x==="."||x==="..")),
 lbArn:arn,listenerArn:arn,ruleArn:arn,certificateArn:arn,targetGroupArn:arn,logBucket:z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
 logOwner:z.string().regex(/^[0-9]{12}$/),logPrefix:z.string().max(160).regex(/^[\w-]+(?:\/[\w-]+)*$/),region:z.string().regex(/^[a-z]{2}-[a-z]+-\d$/),
 observerRoleArn:z.string().regex(/^arn:aws:iam::[0-9]{12}:role\/[a-zA-Z0-9_+=,.@\/-]{1,220}$/),observerRoleId:z.string().regex(/^AROA[A-Z0-9]{12,31}$/)});
export type EnrollmentScope={workspaceId:string;projectId:string;environmentId:string;mode:ExecutionMode;providerPolicyDigest:string;targetDigest:string;region:string;accountId:string};
export async function readServingProfile(tx:Sql,s:EnrollmentScope):Promise<IngressPolicy|null>{
 const [q]=await tx.query<{version:number;policy:unknown;until:string}>(`select version,policy,valid_until::text as until from zenith_execution.ingress_enrollments where
 (workspace_id,project_id,environment_id,mode,provider_policy_digest,target_digest)=($1,$2,$3,$4,$5,$6) and enabled and valid_until>clock_timestamp() for share`,[s.workspaceId,s.projectId,s.environmentId,s.mode,s.providerPolicyDigest,s.targetDigest]);
 if(!q)return null;const p=profile.safeParse(q.policy);if(!p.success||p.data.region!==s.region||!Number.isSafeInteger(q.version)||q.version<1)return null;
 const i=p.data,account=i.observerRoleArn.split(":")[4],alb="arn:aws:elasticloadbalancing:"+s.region+":"+account+":";
 const lb=i.lbArn.slice(alb.length),li=i.listenerArn.slice(alb.length),rule=i.ruleArn.slice(alb.length);
 if(!/^[0-9]{12}$/.test(s.accountId)||account!==s.accountId||![i.lbArn,i.listenerArn,i.ruleArn,i.targetGroupArn].every(x=>x.startsWith(alb))||!/^loadbalancer\/app\/[\w-]{1,32}\/[a-f0-9]{16}$/.test(lb)||
 !li.startsWith(lb.replace("loadbalancer/","listener/")+"/")||!/^listener\/app\/[\w-]{1,32}\/[a-f0-9]{16}\/[a-f0-9]{16}$/.test(li)||
 !rule.startsWith(li.replace("listener/","listener-rule/")+"/")||!/^listener-rule\/app\/[\w-]{1,32}\/[a-f0-9]{16}\/[a-f0-9]{16}\/[a-f0-9]{16}$/.test(rule)||
 !/^targetgroup\/[a-zA-Z0-9-]{1,32}\/[0-9a-f]{16}$/.test(i.targetGroupArn.slice(alb.length))||!i.certificateArn.startsWith("arn:aws:acm:"+s.region+":"+account+":certificate/")||
 !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(i.certificateArn.split("/").at(-1)??""))return null;
 const at=Date.parse(q.until);return Number.isFinite(at)?{...i,generation:q.version,validUntil:new Date(at).toISOString()}:null;
}
export async function readServingEnrollment(tx:Sql,s:EnrollmentScope){const profile=await readServingProfile(tx,s);return profile?{digest:digest({v:"aws-ingress-enrollment-v1",scope:s,profile}),validUntil:profile.validUntil}:null;}
