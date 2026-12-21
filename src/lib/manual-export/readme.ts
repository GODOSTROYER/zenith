/**
 * README.md shipped inside the manual-mode archive. Everything in it is derived
 * from the compiled workspace and the environment record; no secret values,
 * no credentials, no connection identifiers.
 */
import type { Environment } from "@/lib/domain/types";
import type { ResourceGraph } from "@/lib/resources/types";
import { TOFU_VERSION, type TofuWorkspace } from "@/lib/tofu/types";
import { LOCAL_STATE_PATH, type ManualSource, type ManualTarget } from "./workspace";

export interface ReadmeInput {
  projectName: string;
  environment: Environment;
  source: ManualSource;
  target: ManualTarget;
  graph: ResourceGraph;
  ws: TofuWorkspace;
  generatedAt: string;
  dir: string;
}

const CREDENTIALS: Record<ManualTarget["provider"], string> = {
  aws: "AWS credentials in your shell (`AWS_PROFILE`, `aws sso login`, or `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`), for an identity allowed to create the resources below.",
  gcp: "Google Cloud credentials in your shell (`gcloud auth application-default login` or `GOOGLE_APPLICATION_CREDENTIALS`) and the project set for the provider (`GOOGLE_PROJECT`).",
  azure: "Azure credentials in your shell (`az login`, or `ARM_CLIENT_ID`/`ARM_TENANT_ID` with a secret or OIDC) and `ARM_SUBSCRIPTION_ID`.",
  oci: "OCI credentials in your shell (`~/.oci/config` with an API key, or the `TF_VAR_`/`OCI_` variables the oracle/oci provider reads).",
};

/** Escape a value for a Markdown inline code span / table cell. */
const code = (s: string): string => "`" + s.replace(/`/g, "'").replace(/[\r\n|]/g, " ") + "`";
const plain = (s: string): string => s.replace(/[\r\n]/g, " ").replace(/[<>|`]/g, "").slice(0, 200);

function variablesOf(ws: TofuWorkspace): { name: string; sensitive: boolean; hasDefault: boolean }[] {
  const main = ws.files.find((f) => f.path === "main.tf.json");
  if (!main) return [];
  const parsed = JSON.parse(main.content) as { variable?: Record<string, { sensitive?: boolean; default?: unknown }> };
  return Object.entries(parsed.variable ?? {}).map(([name, v]) => ({ name, sensitive: v.sensitive === true, hasDefault: Object.hasOwn(v, "default") }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function boundaryPolicies(ws: TofuWorkspace): string[] {
  const main = ws.files.find((f) => f.path === "main.tf.json")?.content ?? "";
  return [...new Set(main.match(/Zenith[A-Za-z]*Boundary/g) ?? [])].sort();
}

export function renderReadme(input: ReadmeInput): string {
  const { environment: env, target, graph, ws, source } = input;
  const sourceLine = source.kind === "revision"
    ? `revision **${source.number}** (\`${plain(source.revisionId)}\`) — the revision currently deployed to this environment`
    : "the project's **working copy** as it was at generation time — this environment has never been deployed, so there is no deployed revision to export";
  const compiled = Object.keys(ws.addressMap).sort();
  const referenced = graph.nodes.filter((n) => n.ownership === "referenced").map((n) => n.address).sort();
  const notCompiled = graph.nodes.filter((n) => n.ownership !== "external" && !Object.hasOwn(ws.addressMap, n.address)).map((n) => n.address).sort();
  const external = graph.nodes.filter((n) => n.ownership === "external").map((n) => n.address).sort();
  const secrets = graph.nodes.filter((n) => n.kind === "secret" && n.ownership !== "external").map((n) => n.address).sort();
  const variables = variablesOf(ws);
  const boundaries = target.provider === "aws" ? boundaryPolicies(ws) : [];
  const estimate = env.target?.monthlyUsd !== undefined
    ? `- **Catalog estimate:** about $${env.target.monthlyUsd.toFixed(2)}/month (USD, estimate${env.target.catalogVersion ? `, price catalog ${plain(env.target.catalogVersion)}` : ""}; your cloud bill is the authority)\n`
    : "";

  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);
  push(
    `# ${plain(input.projectName)} / ${plain(env.name)} — OpenTofu workspace`,
    "",
    "This directory is the **exact OpenTofu workspace Zenith would apply** for this environment, compiled by the same drivers and",
    "workspace assembler Zenith's own deploy worker uses. It is not a hand-written or simplified export. The environment is in",
    "**manual** management mode: you run it, with your own credentials, and Zenith never touches your cloud.",
    "",
    `- **Source:** ${sourceLine}`,
    `- **Target:** ${target.provider} / ${code(target.region)} — ${plain(target.reason).replace(/\.$/, "")}.`,
    `- **Generated:** ${input.generatedAt}`,
    `- **OpenTofu:** ${TOFU_VERSION} (pinned providers in \`versions.tf.json\` and \`.terraform.lock.hcl\`)`,
    `- **Configuration digest:** ${code(ws.configDigest)}`,
  );
  if (estimate) push(estimate.trimEnd());
  push(
    "",
    "## Files",
    "",
    "| File | What it is |",
    "| --- | --- |",
    "| `main.tf.json` | Every resource, data source, local and output, merged from the per-resource fragments |",
    "| `providers.tf.json` | Provider region and default tags (no credentials) |",
    "| `versions.tf.json` | `required_version` and exact provider pins |",
    `| \`backend.tf.json\` | **Local** state backend: state is written to \`${LOCAL_STATE_PATH}\` in this directory |`,
    "| `.terraform.lock.hcl` | Provider checksums for every supported platform (do not delete) |",
    "| `zenith-workspace.json` | Digests, source and the Zenith resource → OpenTofu address map (not read by OpenTofu) |",
    "",
    "## Prerequisites",
    "",
    `- OpenTofu **1.8 or newer** (Zenith compiles and tests against ${TOFU_VERSION}): <https://opentofu.org/docs/intro/install/>`,
    `- ${CREDENTIALS[target.provider]}`,
  );
  if (boundaries.length) {
    push(
      `- IAM roles in this workspace attach the Zenith permissions boundary polic${boundaries.length === 1 ? "y" : "ies"} ${boundaries.map(code).join(", ")}`,
      "  in the account your credentials belong to. Create them first (the Zenith AWS bootstrap template does), or the role creation will fail.",
    );
  }
  if (referenced.length) {
    push("- These resources are **referenced, not created**: they must already exist and are only read:", ...referenced.map((a) => `  - ${code(a)}`));
  }
  push(
    "",
    "## Run it",
    "",
    "```sh",
    `cd ${input.dir}`,
    "tofu init            # downloads the pinned providers, verified against .terraform.lock.hcl",
    "tofu plan -out=plan.tfplan",
    "tofu apply plan.tfplan",
    "```",
    "",
    "Review the plan before applying: it is the only approval step in manual mode.",
    "",
    "To tear everything down again:",
    "",
    "```sh",
    "tofu plan -destroy -out=destroy.tfplan",
    "tofu apply destroy.tfplan",
    "```",
    "",
  );
  push(
    "## State — read this",
    "",
    `- State lives in \`${LOCAL_STATE_PATH}\` **in this directory**. It is the only record of what OpenTofu created. Lose it and the next`,
    "  apply will try to create everything again (and collide with what already exists).",
    "- State can contain sensitive values (database endpoints, generated passwords). Keep it out of version control and out of shared drives.",
    "- For a team, move it to a remote backend with locking (S3 with `use_lockfile`, GCS, azurerm) by editing `backend.tf.json`, then `tofu init -migrate-state`.",
    "- Downloading this workspace again later produces a fresh directory without state. Copy your existing state file into it before applying.",
    "",
    "## Secrets",
    "",
    "- **No secret values are included** in these files, and no credentials of any kind. Environment variables backed by a secret reference",
    "  are wired to the secret store, never inlined. Plain (non-secret) environment values from your manifest are inlined, exactly as Zenith would apply them.",
  );
  if (secrets.length) {
    push("- These secret containers are created **empty**; Zenith would have written their values after apply. Set them yourself (e.g. with your cloud's CLI):", ...secrets.map((a) => `  - ${code(a)}`));
  }
  if (variables.length) {
    push("- Input variables you must or may supply (`-var`, a `*.auto.tfvars` file kept out of version control, or `TF_VAR_<name>`):", ...variables.map((v) => `  - ${code(v.name)}${v.sensitive ? " — **sensitive**, no default: supply it" : v.hasDefault ? " — has a default" : ""}`));
  } else {
    push("- This workspace declares no input variables.");
  }
  push(
    "",
    "## What Zenith will NOT do in manual mode",
    "",
    "- It will not plan, apply, approve or destroy anything, and it holds no credentials for your cloud.",
    "- It will not build container images or roll out releases: services reference the image in your manifest; push it yourself.",
    "- It will not write secret values, run migrations, or verify health after apply.",
    "- It will not observe drift, track state, or know what you actually applied. Deploy history in Zenith shows nothing for this environment.",
    "- It will not keep this download up to date: after changing the manifest, download the workspace again and re-plan (bring your state file along).",
    "",
    "## What is in this workspace",
    "",
    `Zenith resources compiled (${compiled.length}):`,
    "",
    ...compiled.map((a) => `- ${code(a)} → ${ws.addressMap[a].map(code).join(", ")}`),
  );
  if (notCompiled.length) push("", "Resources in the graph with no OpenTofu block of their own (realized through another resource, or referenced with nothing to read):", "", ...notCompiled.map((a) => `- ${code(a)}`));
  if (external.length) push("", "External resources (outside Zenith's management; never in this workspace):", "", ...external.map((a) => `- ${code(a)}`));
  push("");
  return lines.join("\n");
}
