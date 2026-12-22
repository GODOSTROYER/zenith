/** Read-only provider inspection; stores its short-lived private observation locally. Never starts a rollback, changes public routing, reads a secret value or moves budget. */
import {platformDb} from "../../src/lib/controlplane/db/open";
import {assertDefaultMcpProductTopology} from "../../src/lib/controlplane/db/repos/workflow-start-deploy-authority";

import {refreshRetainedRollbackEvidence} from "../../src/lib/beta/trusted-release/recovery";
import {retainedObserverFor} from "../../src/lib/beta/trusted-release/recovery-session";
async function main(){const [actorId,workspaceId,projectId,environmentId,deploymentId,revisionId,operationId]=process.argv.slice(2);
 if(process.argv.length!==9||process.env.ZENITH_EXECUTION_OBSERVER_BROKER!=="oidc-v1"||![actorId,workspaceId,projectId,environmentId,deploymentId,revisionId,operationId].every(s=>typeof s==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(s)))throw Error("Exact reference and independently provisioned observer required.");
 const q={workspaceId,projectId,environmentId,deploymentId,revisionId,operationId};const db=await platformDb();await assertDefaultMcpProductTopology(db);
 try{const status=await refreshRetainedRollbackEvidence(db,q,actorId,retainedObserverFor(q));console.log(JSON.stringify(status));}finally{await db.close();}}
main().catch(()=>{console.error("Retained release is not verified.");process.exitCode=1;});
