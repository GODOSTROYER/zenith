import {parseRoleArn} from "./arn";

/** IAM role names are unique within an account. Compare names case-insensitively and ignore
 * user-supplied paths for collision detection. Role ARN/account/partition are validated
 * separately. Only the affected field is returned; never emit its ARN. */
export const AWS_ROLE_FIELDS = ["observeRoleArn","deployRoleArn","secretWriterRoleArn","codeBuildRoleArn"] as const;
type RoleField = (typeof AWS_ROLE_FIELDS)[number];
export function conflictingAwsRole(roles:Partial<Record<RoleField,string>>):RoleField|undefined {
  const seen=new Set<string>();
  for(const field of AWS_ROLE_FIELDS) {
    const role=parseRoleArn(roles[field]);
    if(!role)continue;
    const principal=[role.partition,role.accountId,role.name.toLowerCase()].join(":");
    if(seen.has(principal))return field;
    seen.add(principal);
  }
}
export const ROLE_SEPARATION_MESSAGE="Use separate AWS roles for observation, deployment, building and writing secrets.";

/** GetCallerIdentity returns an STS assumed-role ARN (without the IAM role path).
 * An account match alone can describe another principal entirely. Never return the ARN to callers. */
export function confirmsAssumedRole(reported:unknown,expectedRoleArn:string):boolean{
  const role=parseRoleArn(expectedRoleArn);
  if(!role||typeof reported!=="string"||reported.length>384)return false;
  const match=/^arn:(aws|aws-cn|aws-us-gov):sts::(\d{12}):assumed-role\/([A-Za-z0-9+=,.@_-]{1,64})\/([A-Za-z0-9+=,.@_-]{1,64})$/.exec(reported);
  return !!match&&match[0]===reported&&match[1]===role.partition&&match[2]===role.accountId&&match[3].toLowerCase()===role.name.toLowerCase();
}
