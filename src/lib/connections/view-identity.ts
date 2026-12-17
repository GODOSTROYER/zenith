/** Access-control UIs receive a non-secret name, never the role ARN or path.
 * Guard the recorded identity and partition before projecting stored config. */
export function awsDeployRoleName(arn: unknown, accountId: string): string | undefined {
  if (typeof arn !== "string" || arn.length > 2048) return undefined;
  const match = /^arn:(?:aws|aws-cn|aws-us-gov):iam::([0-9]{12}):role\/([A-Za-z0-9_+=,.@\/-]+)$/.exec(arn);
  if (!match || match[1] !== accountId) return undefined;
  const role = match[2]?.split("/").at(-1);
  return role && /^[A-Za-z0-9_+=,.@-]{1,64}$/.test(role) ? role : undefined;
}
