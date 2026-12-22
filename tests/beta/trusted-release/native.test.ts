import {describe,it,expect} from "vitest";
import type {ECSClient} from "@aws-sdk/client-ecs";import type {ElasticLoadBalancingV2Client} from "@aws-sdk/client-elastic-load-balancing-v2";
import {readAwsNativeView} from "@/lib/beta/trusted-release/aws-native";
import {binding} from "./fixtures";
import {nativeCommandRows} from "./provider.fixture";
function fixtures(){const b=binding();return {b,rows:nativeCommandRows(b)};}
describe("native read uses credential-scoped complete AWS resource results, not application assertions",()=>{
 it.each(["valid","extraTarget","wrongImage","staleTask","mixedService","wrongRule","unregisteredSink","missingPage","wrongCertificate","truncatedRules","containerGone","foreignTask","accessDenied"])("checks %s",async name=>{
 const {b,rows}=fixtures();const t=b.target;switch(name){
 case"extraTarget":rows.DescribeTargetHealthCommand.TargetHealthDescriptions.push({Target:{Id:"10.0.4.5",Port:8080},TargetHealth:{State:"healthy"}});break;
 case"wrongImage":rows.DescribeTasksCommand.tasks[0].containers[0].imageDigest="sha256:"+"b".repeat(64);break;
 case"staleTask":rows.DescribeTasksCommand.tasks[0].startedBy="ecs-svc/111";break;
 case"mixedService":rows.DescribeServicesCommand.services[0].deployments.push({...rows.DescribeServicesCommand.services[0].deployments[0],status:"ACTIVE"});break;
 case"wrongRule":rows.DescribeRulesCommand.Rules[0].Conditions![0].HostHeaderConfig.Values=["*.example.test"];break;
 case"unregisteredSink":rows.DescribeLoadBalancerAttributesCommand.Attributes[1].Value="other";break;
 case"missingPage":Object.assign(rows.ListTasksCommand,{nextToken:"additional-tasks"});break;
 case"truncatedRules":Object.assign(rows.DescribeRulesCommand,{NextMarker:"more-rules"});break;
 case"wrongCertificate":rows.DescribeListenersCommand.Listeners[0].Certificates[0].CertificateArn+="rotated";break;
 case"containerGone":rows.DescribeTasksCommand.tasks[0].containers[0].lastStatus="STOPPED";break;
 case"foreignTask":rows.DescribeTasksCommand.tasks[0].clusterArn=t.clusterArn+"other";break;
 }
 const fake={send:async(cmd:{constructor:{name:string}})=>{if(name==="accessDenied")throw Error("not available");return rows[cmd.constructor.name as keyof typeof rows];}};
 const view=await readAwsNativeView(fake as unknown as ECSClient,fake as unknown as ElasticLoadBalancingV2Client,b);
 if(name==="valid"){expect(view?.targets[0].stream).toMatchObject({group:"/test/site",name:"site/web/0123456789abcdef"});expect(view?.desired).toBe(1);}else expect(view).toBeNull();
 });
});
