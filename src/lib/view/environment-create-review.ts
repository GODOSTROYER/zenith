import type {ActionPlan} from "@/lib/actions/core";

export function expectsCreateReview(actionId:string,input:unknown):boolean {
  return actionId==="env.create" && !!input && typeof input==="object" && "reviewCreate" in input && input.reviewCreate===true;
}

/** Bind only an environment create to the exact preview returned by its server.
 * Callers must still recheck eligibility and the server refuses stale snapshots. */
export function reviewedCreateInput(actionId:string,input:unknown,plan:ActionPlan|undefined):unknown {
  if(actionId!=="env.create" || !plan?.reviewedEnvironmentCreate?.token || !input || typeof input!=="object") return input;
  return {...input,expectedCreateToken:plan.reviewedEnvironmentCreate.token};
}

/** The API's bounded process-local request deduplication is useful on a
 * transient response loss. A fresh preview (new canonical name/target) is a
 * different intent, including in the guided creator. */
export function reviewedCreateKey(actionId:string,plan:ActionPlan|undefined):string|undefined {
  const token=actionId==="env.create" ? plan?.reviewedEnvironmentCreate?.token : undefined;
  return token && /^[A-Za-z0-9_-]{1,72}$/.test(token) ? "env-create-"+token : undefined;
}
