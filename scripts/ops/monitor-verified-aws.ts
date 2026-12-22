/** Operator-only one-pass reader. Disabled unless separately provisioned; no automatic installation or schedule. */
import {platformDb} from "../../src/lib/controlplane/db/open";
import {assertDefaultMcpProductTopology} from "../../src/lib/controlplane/db/repos/workflow-start-deploy-authority";
import {monitorVerifiedReleasesOnce,pruneExpiredOperationalTelemetry} from "../../src/lib/beta/trusted-release/monitor";
async function main(){const actor=process.env.ZENITH_EXECUTION_MONITOR_IDENTITY;if(process.argv.length!==3||!["--once","--prune-expired"].includes(process.argv[2])||!actor||!/^[A-Za-z0-9._:-]{1,128}$/.test(actor)||process.env.ZENITH_EXECUTION_OBSERVER_MONITOR!=="enabled"||process.env.ZENITH_EXECUTION_OBSERVER_BROKER!=="oidc-v1")throw Error("Monitor not explicitly configured.");
 const db=await platformDb();await assertDefaultMcpProductTopology(db);try{const result=process.argv[2]==="--once"?{samples:await monitorVerifiedReleasesOnce(db,actor)}:{pruned:await pruneExpiredOperationalTelemetry(db,actor)};console.log(JSON.stringify({...result,cloudMutations:0}));}finally{await db.close();}}
main().catch(()=>{console.error("Monitor incomplete; no serving or cleanup conclusion.");process.exitCode=1;});
