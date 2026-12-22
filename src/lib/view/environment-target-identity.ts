import type {CloudConnection} from "@/lib/domain/types";
import {safeCloudLabel} from "./cloud-label";
type Identity=Pick<CloudConnection,"label"|"region">;
export function targetDisplay(c:Identity):{label:string;region?:string} {
  const label=/(?:\w+:\/\/|^\s*(?:[a-f\d]{32,}|(?:AKIA|ASIA)[A-Z\d]{16}|(?:sk|gh[pousr])[-_][\w-]{12,})\s*$)/i.test(c.label) ? "Saved account" : safeCloudLabel(c.label,"Saved account");
  const region=/^[a-z][a-z0-9-]{0,38}$/.test(c.region) && !/(?:\d{8,}|^[a-f0-9]{24,}$)/.test(c.region) ? c.region : undefined;
  return {label,...(region ? {region} : {})};
}
export function indistinguishableTarget(a:Identity,b:Identity):boolean {
  const x=targetDisplay(a),y=targetDisplay(b);
  return x.label.toLowerCase()===y.label.toLowerCase() && x.region===y.region;
}
