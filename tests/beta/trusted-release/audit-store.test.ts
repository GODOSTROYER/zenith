import {expect,it} from "vitest";
import {Readable} from "node:stream";
import {gzipSync} from "node:zlib";
import type {S3Client} from "@aws-sdk/client-s3";
import {readAlbAudit} from "@/lib/beta/trusted-release/ingress-audit";
import {binding,now,ports} from "./fixtures";
import {startServingObservation} from "@/lib/beta/trusted-release/observer";
it.each(["ok","repeat","wrong-owner","no-deny","unbounded-page","short-object","long-object","bad-forward","no-match","unavailable"] as const)("bounded canonical private bucket delivery: %s",async mode=>{
 const b=binding(),p=(await startServingObservation(b,ports(b),now))!.probe,lb=b.ingress.lbArn.split(":loadbalancer/")[1],res="arn:aws:s3:::"+b.ingress.logBucket+"/"+b.ingress.logPrefix+"/AWSLogs/"+b.target.accountId+"/*",svc="logdelivery.elasticloadbalancing.amazonaws.com";
 const line='https '+p.at+' '+lb+' 1.1.1.1:123 10.0.12.55:8080 0.0 0.1 0.0 200 200 10 10 "GET https://site.example.test:443/health HTTP/1.1" "probe" TLS TLSv1.3 '+b.target.targetGroupArn+' "Root='+p.root+'" "'+b.ingress.host+'" "'+b.ingress.certificateArn+'" 15 '+p.at+' "forward" "-" "-" "10.0.12.55:8080" "200"';
 const data=gzipSync(mode==="repeat"?line+"\n"+line:mode==="bad-forward"?line.replace('"forward"','"redirect"'):mode==="no-match"?"not a row":line),calls:string[]=[];
 let lists=0;const client={send:async(c:{constructor:{name:string};input:{Bucket:string;ExpectedBucketOwner:string;Prefix?:string;MaxKeys?:number;IfMatch?:string}})=>{
 const k=c.constructor.name;calls.push(k);expect(c.input.Bucket).toBe(b.ingress.logBucket);expect(c.input.ExpectedBucketOwner).toBe(b.ingress.logOwner);if(mode==="wrong-owner"||mode==="unavailable")throw Error("Denied read");
 if(k==="GetBucketPolicyCommand"){const allow={Effect:"Allow",Principal:{Service:svc},Action:"s3:PutObject",Resource:res},deny={Effect:"Deny",Principal:"*",Resource:res,Action:"s3:PutObject",Condition:{StringNotEquals:{"aws:PrincipalServiceName":svc}}};
 return {Policy:JSON.stringify({Statement:mode==="no-deny"?[allow]:[allow,deny]})};}
 if(k==="ListObjectsV2Command"){expect(c.input.MaxKeys).toBe(17);expect(c.input.Prefix).toContain(b.target.accountId+"_elasticloadbalancing_"+b.target.region);return {IsTruncated:mode==="unbounded-page",Contents:lists++?[]:[{Key:c.input.Prefix+"1.2.3.4_a.log.gz",ETag:'"synthetic"',Size:data.length}]};}
 if(k==="GetObjectCommand"){expect(c.input.IfMatch).toBe('"synthetic"');return {ContentLength:data.length,Body:Readable.from([mode==="long-object"?Buffer.concat([data,data]):mode==="short-object"?data.subarray(1):data])};}throw Error("Unapproved transport");
 }} as unknown as S3Client;
 const got=await readAlbAudit(client,b,p);if(mode==="ok")expect(got).toEqual([{at:p.at,root:p.root,ip:"10.0.12.55",port:8080,rulePriority:15}]);else if(mode==="bad-forward"||mode==="no-match")expect(got).toEqual([]);else expect(got).toBeNull();expect(calls[0]).toBe("GetBucketPolicyCommand");});
