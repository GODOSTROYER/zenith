/** One offline-capable worker tick; this module imports no deploy/provider/Temporal adapter. */
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

export async function runHeldManifestPreflightOnce({ workspaceId, workerId, rpc }) {
  const claim = await rpc("claim", { workspaceId, workerId });
  if (claim?.outcome === "idle" || claim?.outcome === "retry_limit") return claim;
  if (claim?.outcome !== "claimed" || typeof claim.deploymentId !== "string" || ![1,2,3].includes(claim.attempt))
    throw new Error("The validation claim could not be confirmed. Do not infer dispatch or completion.");
  const result = await rpc("finish", { workspaceId, workerId, deploymentId: claim.deploymentId, attempt: claim.attempt });
  if (!["validated","needs_review","not_owned"].includes(result?.outcome))
    throw new Error("The validation receipt is unknown. The same lease may be replayed; do not dispatch.");
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const env=process.env;
    if (process.argv.length!==3 || process.argv[2]!=="--once" || env.ZENITH_REVIEWED_HOLDS!=="1" || env.ZENITH_BETA_PROFILE!=="aws-private")
      throw new Error("Requires --once and the explicit reviewed-holds opt-in under aws-private.");
    const url=new URL(env.SUPABASE_URL ?? "");
    if (!["localhost","127.0.0.1","[::1]"].includes(url.hostname) || !["http:","https:"].includes(url.protocol) || url.username || url.password || url.pathname!=="/" || url.search || url.hash)
      throw new Error("This validation worker accepts only a local Supabase fixture endpoint.");
    if (!env.ZENITH_PREFLIGHT_WORKSPACE || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Set the fixture workspace and local server credential.");
    const workerId="held-preflight:"+randomUUID();
    const rpc=async(action, request)=>{
      const response=await fetch(new URL("/rest/v1/rpc/zenith_held_manifest_preflight",url),{method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
        headers:{"content-type":"application/json",apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY},
        body:JSON.stringify({p_action:action,p_request:request})});
      if (!response.ok) throw new Error("The local database did not confirm the validation request.");
      return response.json();
    };
    const result=await runHeldManifestPreflightOnce({workspaceId:env.ZENITH_PREFLIGHT_WORKSPACE,workerId,rpc});
    console.log(JSON.stringify({stage:"held-manifest-preflight",outcome:result.outcome,dispatch:false}));
  } catch (error) {
    console.error(error instanceof TypeError ? "Invalid local fixture configuration or connection." : error.message);
    process.exitCode=1;
  }
}
