import {describe,it,expect} from "vitest";
import {startServingObservation,observeServing,validBinding} from "@/lib/beta/trusted-release/observer";
import {matchAlbLog,protectedDeliveryPolicy} from "@/lib/beta/trusted-release/ingress-audit";
import {binding,ports,baseMs,now,view} from "./fixtures";
describe("independent ECS + TLS + ALB evidence",()=>{
 it.each(["customer-owned","zenith-managed"] as const)("binds the complete native read for %s",async m=>{
  const b=binding(m),p=ports(b);expect(validBinding(b,now())).toBe(true);const pending=await startServingObservation(b,p,now);expect(pending).not.toBeNull();
  const proof=await observeServing(b,p,pending!,now);expect(proof).toMatchObject({primaryDeploymentId:b.target.primaryDeploymentId,taskDefinitionArn:b.target.taskDefinitionArn,host:b.ingress.host,taskCount:1});
 });
 it("rejects generic HTTPS 200, redirect, foreign task, rotated rollout, wrong revision artifact and stale consent",async()=>{
 const b=binding(),p=ports(b),pending=(await startServingObservation(b,p,now))!;expect(await observeServing(b,{...p,audit:async()=>[]},pending,now)).toBeNull();
 for(const status of [204,302,401])expect(await observeServing(b,p,{...pending,probe:{...pending.probe,status}},now)).toBeNull();
 const hit=(await p.audit(b,pending.probe))![0];for(const h of [{...hit,ip:"10.0.0.2"},{...hit,port:8081},{...hit,rulePriority:99},{...hit,root:"forged"},{...hit,at:new Date(baseMs-60_000).toISOString()}]){
 expect(await observeServing(b,{...p,audit:async()=>[h]},pending,now)).toBeNull();}
 expect(await observeServing(b,{...p,audit:async()=>[hit,hit]},pending,now)).toBeNull();
 expect(await observeServing(b,{...p,native:async()=>({...view(b),deploymentId:"ecs-svc/old"})},pending,now)).toBeNull();
 expect(await observeServing(b,p,pending,()=>baseMs+16*60000)).toBeNull();
 for(const changed of [{revisionId:"other-revision"},{operationFence:b.claim.operationFence+1},{operationId:"other-operation"},{generation:b.claim.generation+1}]){
 expect(await observeServing({...b,claim:{...b.claim,...changed}},p,pending,now)).toBeNull();}
 expect(await observeServing(b,p,{...pending,bindingDigest:""},now)).toBeNull();
 expect(validBinding({...b,claim:{...b.claim,artifactDigest:"sha256:"+"0".repeat(64)}},baseMs)).toBe(false);
 });
 it("accepts only a log-delivery-written immutable prefix and corroborated native ingress fields",async()=>{
 const b=binding(),p=(await startServingObservation(b,ports(b),now))!.probe,lb=b.ingress.lbArn.split(":loadbalancer/")[1],tg=b.target.targetGroupArn;
 const line='https '+p.at+' '+lb+' 1.1.1.1:123 10.0.12.55:8080 0.0 0.1 0.0 200 200 10 10 "GET https://site.example.test:443/health HTTP/1.1" "probe" TLS TLSv1.3 '+tg+' "Root='+p.root+'" "'+b.ingress.host+'" "'+b.ingress.certificateArn+'" 15 '+p.at+' "forward" "-" "-" "10.0.12.55:8080" "200"';
 expect(matchAlbLog(line,b,p)?.root).toBe(p.root);for(const bad of [line.replace("200 200","200 503"),line.replace("GET","POST"),line.replace(tg,tg+"x"),line.replace("forward","redirect"),line.replace(p.root,"wrong")])expect(matchAlbLog(bad,b,p)).toBeNull();
 const pr="arn:aws:s3:::"+b.ingress.logBucket+"/"+b.ingress.logPrefix+"/AWSLogs/"+b.target.accountId+"/*",svc="logdelivery.elasticloadbalancing.amazonaws.com";
 const allow={Effect:"Allow",Principal:{Service:svc},Action:"s3:PutObject",Resource:pr},deny={Effect:"Deny",Principal:"*",Action:"s3:PutObject",Resource:pr,Condition:{StringNotEquals:{"aws:PrincipalServiceName":svc}}};
 expect(protectedDeliveryPolicy({Statement:[allow]},b)).toBe(false);expect(protectedDeliveryPolicy({Statement:[allow,deny]},b)).toBe(true);
 expect(protectedDeliveryPolicy({Statement:[allow,{...deny,Condition:{...deny.Condition,Bool:{Extra:"true"}}}]},b)).toBe(false);
 });
});
