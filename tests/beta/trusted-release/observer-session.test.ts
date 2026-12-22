import {expect,it,vi} from "vitest";
import {observerEndpoint,exactObserverSession} from "@/lib/beta/trusted-release/observer-session";
const r={roleArn:"arn:aws:iam::123456789012:role/zenith/ReviewObserver",roleId:"AROA1234567890123456",accountId:"123456789012",region:"ap-south-1"};
const session="zenith-observe-00000000-0000-0000-0000-000000000000",a={Account:r.accountId,UserId:r.roleId+":"+session,Arn:"arn:aws:sts::"+r.accountId+":assumed-role/ReviewObserver/"+session};
it("uses the enrolled ARN role name, exact role ID and the one claim-specific AWS session",()=>{
 expect(exactObserverSession(r,session,a)).toBe(true);
 for(const v of [{...a,UserId:a.UserId+"x"},{...a,Arn:a.Arn+"x"},{...a,Arn:a.Arn.replace("ReviewObserver","DifferentObserver")},{...a,Account:"000000000000"},{...a,UserId:"AROA12345678901234567:"+session},{}])expect(exactObserverSession(r,session,v)).toBe(false);
 expect(exactObserverSession({...r,roleArn:r.roleArn.replace(r.accountId,"000000000000")},session,a)).toBe(false);
});
it("pins official regional service endpoints regardless of a configured emulator or SDK environment URL",()=>{
 vi.stubEnv("AWS_ENDPOINT_URL","http://not-a-provider.invalid");try{
 for(const s of ["sts","ecs","elasticloadbalancing","api.ecr","logs","s3","secretsmanager"] as const)expect(observerEndpoint(r.region,s)).toMatchObject({region:r.region,ignoreConfiguredEndpointUrls:true,endpoint:"https://"+s+".ap-south-1.amazonaws.com"});
 for(const region of ["ap-south-1.invalid","ap-south-1/path","us-gov-west-1","ap-south-1@127.0.0.1"])expect(()=>observerEndpoint(region,"sts")).toThrow();
 }finally{vi.unstubAllEnvs();}
});
