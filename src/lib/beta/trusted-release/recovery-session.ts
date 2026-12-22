import {ECSClient} from "@aws-sdk/client-ecs";
import {ECRClient} from "@aws-sdk/client-ecr";
import {SecretsManagerClient} from "@aws-sdk/client-secrets-manager";
import {digest} from "@/lib/controlplane/digest";
import type {ExecutionRef} from "../execution-protocol/contracts";
import {openObserverSession,observerEndpoint} from "./observer-session";
import type {RetainedObserver} from "./recovery";
/** Workers alone get this separately provisioned read-only identity. Never uses application/deployment credentials. */
export function retainedObserverFor(q:ExecutionRef):RetainedObserver{return async r=>{
 const credentials=await openObserverSession({roleArn:r.arn,roleId:r.id,region:r.region,accountId:r.accountId},"zenith-retain-"+digest(q).slice(0,20));if(!credentials)return null;
 const cfg={credentials,maxAttempts:2};const ecs=new ECSClient({...cfg,...observerEndpoint(r.region,"ecs")}),ecr=new ECRClient({...cfg,...observerEndpoint(r.region,"api.ecr")}),secrets=new SecretsManagerClient({...cfg,...observerEndpoint(r.region,"secretsmanager")});
 return {ecs,ecr,secrets,close(){ecs.destroy();ecr.destroy();secrets.destroy();}};
};}
