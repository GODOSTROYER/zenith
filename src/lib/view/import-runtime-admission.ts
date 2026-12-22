/** Both the browser preview and the action admission apply this to a
 * server-inspected selected root. A Dockerfile alone doesn't identify a
 * worker as a web process. An unchosen sibling can never donate a port. */
export function importRuntimeAdmission(result: {
  truncated?:boolean;
  plan?:{needsAppChoice:boolean;root?:string;services: readonly {kind:string;root:string;port?:number}[]};
}, root:string|undefined, dockerfile:string|undefined) {
  if(!result.plan || root===undefined || result.plan.needsAppChoice || (result.plan.root!==undefined && result.plan.root!==root))
    return {issue:"Inspect one app folder before adding a web service."};
  if(result.truncated) return {issue:"Inspection is incomplete. Choose a smaller app folder or configure the service manually."};
  if(!dockerfile) return {issue:"Add a Dockerfile to this app folder and inspect again, or configure the service manually."};
  const scoped=result.plan.services.filter(s=>s.root===root);
  const web=scoped.filter(s=>s.kind==="web");
  if(!web.length) return {issue: scoped.length ? "No web process in this app. Choose a web app folder or add this process manually." : "No web process was identified. Choose a web app folder or configure the service manually."};
  if(web.length!==1) return {issue:"Multiple web processes were detected. Choose a folder with one web process, or configure the service manually."};
  const port=web[0].port;
  return {detectedPort: typeof port==="number" && Number.isInteger(port) && port>=1 && port<=65535 ? port:undefined};
}

export function isGithubRuntimeDraft(actionId:string,input:unknown):boolean {
  return actionId==="system.addService" && !!input && typeof input==="object" && Object.hasOwn(input,"githubImport");
}
