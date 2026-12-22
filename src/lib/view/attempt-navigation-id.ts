import {reviewRecordId} from "./overview-record-scope";

/** A router may carry an opaque record key without exposing it as user-facing
 * copy. A display-label cap is not an authorization rule; the receiving route
 * must still verify the selected principal, workspace, project and exact run. */
export function attemptNavigationId(value:unknown):string|undefined {
  if(!reviewRecordId(value))return;
  if(/(?:^|[-_])(?:gh[pousr]_|github_pat_|sb_secret_|(?:sk|rk)[-_](?:live|test|proj)[-_]|(?:AKIA|ASIA)[A-Z0-9]{16})/i.test(value) ||
    /^(?:arn[-_]|vault[-_])|^\d{12}$/.test(value))return;
  return value;
}
