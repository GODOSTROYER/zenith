import type {ConnectionView} from "./service";
import type {AwsPickerView} from "@/lib/view/aws-ownership";
/** The ownership picker needs no full identity, role, verification detail, ARN or provider configuration. */
export function awsPickerViews(views:readonly ConnectionView[]):AwsPickerView[] {
  return views.filter(v=>v.provider==="aws").map(v=>{
    const raw=v.identity.accountId;
    const region=v.region && /^[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+$/.test(v.region) ? v.region : undefined;
    const verifiedAt=v.verifiedAt && Number.isFinite(Date.parse(v.verifiedAt)) ? new Date(v.verifiedAt).toISOString() : undefined;
    const accountSuffix=typeof raw==="string" && /^\d{12}$/.test(raw) ? raw.slice(-4) : undefined;
    const status=v.revokedAt?"revoked":(["verified","pending_verification","failed","revoked"].includes(v.status)?v.status:"unknown");
    return {id:v.id,productId:v.assignmentIdentityConfirmed===true ? v.assignmentProductId : undefined,status,region,accountSuffix,verifiedAt,
      eligible:status==="verified" && !!region && !!accountSuffix && !!verifiedAt && !!v.assignmentProductId && v.assignmentIdentityConfirmed===true};
  });
}
