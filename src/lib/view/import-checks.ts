import type { GithubInspection } from "@/lib/client/setup-github";

/** A source check is advice on the draft, never a deploy gate or a provider test.
 * Titles and instructions are local copy. Untrusted free text and opaque detector
 * identifiers must never become instructions, labels, links or completion state. */
export interface ImportCheck { id: string; group: "draft" | "verify"; title: string; detail: string }
export type CheckedDraft = "new" | "existing" | "unknown";
const storeLabels = new Map(Object.entries({
  postgres:"PostgreSQL",redis:"Redis",object_store:"object storage",queue:"queue",email:"email",
  mysql:"MySQL",mongodb:"MongoDB",rabbitmq:"RabbitMQ",kafka:"Kafka",sqlite:"SQLite",
}));
const dbKinds = new Set(["postgres","mysql","mongodb","sqlite"]);
const safeServiceName = (s: string) => /^[a-z][a-z0-9_-]{0,47}$/i.test(s) ? s : undefined;

export function importChecks(
  result: Pick<GithubInspection,"plan"|"unknowns"|"reviewChecks"|"truncated">, selectedRoot?: string,
): {rows: ImportCheck[]; draftState: CheckedDraft; scope: string} {
  const plan = result.plan;
  const root = selectedRoot ?? plan?.root;
  if (plan?.root !== undefined && selectedRoot !== undefined && plan.root !== selectedRoot) {
    return {rows:[{id:"scope",group:"verify",title:"Inspect the selected app",detail:"The inspection belongs to another folder. Check this app before reviewing its setup."}],draftState:"unknown",scope:"Selected app"};
  }
  const evidence = result.reviewChecks;
  const draftState: CheckedDraft = evidence?.draftChecked && root !== undefined
    ? (evidence.service ? "existing" : "new") : "unknown";
  const current = draftState === "existing" ? evidence?.service : undefined;
  const web = plan?.services.filter(s=>s.kind === "web" && root !== undefined && s.root === root) ?? [];
  const service = web.length === 1 ? safeServiceName(web[0].name) : undefined;
  const scope = service ? `Service: ${service}` : root === undefined ? "Repository inspection" : "Selected app";
  const unique = new Map<string,ImportCheck>();
  const add = (id:string,group:ImportCheck["group"],title:string,detail:string) => {
    if (!unique.has(id)) unique.set(id,{id,group,title,detail});
  };
  const reasons = new Set<string>(evidence?.reasons ?? []);
  const group = draftState === "unknown" ? "verify" : "draft";
  if (!plan || plan.needsAppChoice || root === undefined) {
    // No selected service: never present repository-wide cross-app facts as
    // the requirements, or imply a comparison against a particular draft.
    if (plan?.needsAppChoice) add("scope","verify","Choose an app folder","Inspect one app before reviewing its setup.");
    else if (!plan || !evidence) add("scope","verify","Inspect the selected app","A service-specific check is not available.");
    return {rows:[...unique.values()],draftState:"unknown",scope:"Repository inspection"};
  }
  if (web.length > 1) {
    add("runtime","verify","Choose the web process","Several web processes were detected. Check which process this service should run.");
  } else if ((web.length === 1 && !web[0].healthPath || reasons.has("health")) && !current?.hasHealthPath) {
    add("health",group,"Health check",draftState === "unknown"
      ? "Check the service’s health endpoint in the current draft."
      : "Choose a health endpoint in service settings.");
  }
  if (current?.portMatchesDetected === false)
    add("port","draft","Review the listening port","The draft port differs from the detected web process. Confirm the port in service settings.");
  else if ((web.length === 1 && !web[0].port || reasons.has("port")) && !current?.hasPort)
    add("port",group,"Listening port",draftState === "unknown"
      ? "Compare the app’s listening port with the current draft." : "Set the port the web process listens on in service settings.");
  const scopedStores = new Map<string,boolean>();
  for (const store of plan.datastores.filter(d=>d.root===root)) {
    if (storeLabels.has(store.kind)) scopedStores.set(store.kind, (scopedStores.get(store.kind) ?? true) && store.supportedInV1);
    else add("unclassified-datastore","verify","Check the data dependency","The data service type was not identified. Check the app’s connection settings.");
  }
  const bound = new Set(current?.boundKinds ?? []);
  let ownerRepresented = false, externalRepresented = false;
  const wiredOwners: string[] = [];
  for (const [kind,supported] of scopedStores) {
    const label = storeLabels.get(kind)!;
    const ownership = dbKinds.has(kind) && reasons.has("database-owner");
    externalRepresented ||= !supported;
    if (bound.has(kind)) {
      // A wiring can satisfy the connection check, not the separate question
      // of ownership. Do not present a second task to add that same binding.
      if (ownership) wiredOwners.push(label);
      continue;
    }
    ownerRepresented ||= ownership;
    const type = supported ? group : "verify";
    const title = !supported ? `Connect external ${label}` : ownership ? `Who owns ${label}?` : `Connect ${label}`;
    const detail = !supported
      ? "Keep it external. Confirm the owner and connection."
      : draftState === "unknown" ? "Check the owner and current draft connection."
      : ownership ? "Confirm the owner and add the connection in service settings." : "Choose a provider and connect it in the draft.";
    add("data:"+kind,type,title,detail);
  }
  if (reasons.has("database-owner") && !ownerRepresented) {
    // A broad detector question is one review task even when several data
    // connections are staged, not one source-derived ownership claim per store.
    if (wiredOwners.length) add("owner","verify",wiredOwners.length === 1 ? `Who owns ${wiredOwners[0]}?` : "Confirm database ownership",
      `${wiredOwners.join(" and ")}: ${wiredOwners.length === 1 ? "a connection is" : "connections are"} staged. Confirm who operates ${wiredOwners.length === 1 ? "it" : "each database"}.`);
    else add("owner","verify","Who owns the database?","Confirm the database owner and the connection this service should use.");
  }
  if (reasons.has("external-data") && !externalRepresented && scopedStores.size===0)
    add("external","verify","Check the external dependency","Confirm who runs it and how the service connects.");
  if (reasons.has("build")) add("build","verify","Review the build path","Inspect the selected folder and its Dockerfile before building.");
  if (reasons.has("migration")) add("migration","verify","Plan database migrations","Decide who runs the migrations and when. Import does not run them.");
  // Old responses may carry free-form or anonymous signals. Count only real
  // displayed checks. Unknown strings are neither shown nor treated as gates.
  const risk = reasons.has("source-warning") || (!evidence && !!plan.risks.length);
  const unresolved = reasons.has("source-unknown") || reasons.has("proposal-unknown")
    || (!evidence && (!!result.unknowns.length || !!plan.unknowns.length || !!plan.proposal?.unresolved.length));
  if (risk) add("warning","verify","Review a source warning","The warning has no named category. Check this revision’s build and runtime configuration.");
  if (unresolved) add("unknown","verify","Check an unidentified requirement","The inspection could not name the requirement. Compare this revision’s setup instructions with your draft.");
  if (result.truncated) add("coverage","verify","Check uninspected files","The inspection reached its limit. Check the selected app for additional runtime requirements.");
  return {rows:[...unique.values()],draftState,scope};
}
export function importChecksSummary(rows: readonly ImportCheck[],state:CheckedDraft):string {
  return rows.length ? rows.length + (rows.length === 1 ? " check" : " checks")
    : state === "unknown" ? "Draft not checked" : "No open checks";
}
