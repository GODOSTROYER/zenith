/**
 * Manual management mode download: the compiled OpenTofu workspace Zenith
 * would apply, plus a README, as a deterministic `.tar.gz` under
 * `zenith-<project>-<environment>/`.
 *
 * Determinism: for the same input (including `generatedAt`) the archive bytes
 * are identical: workspace files are the assembler's stable JSON, entries are
 * written in a fixed order, and every entry carries the `generatedAt` mtime.
 */
import { stableJson } from "@/lib/tofu/stable";
import { renderReadme } from "./readme";
import { tarGz, type TarEntry } from "./tar";
import { compileManualWorkspace, ManualExportError, type ManualExportInput, type ManualTarget } from "./workspace";

export { ManualExportError, compileManualWorkspace, resolveManualTarget, TOFU_TARGETS, LOCAL_STATE_PATH } from "./workspace";
export type { ManualExportInput, ManualSource, ManualTarget, ManualWorkspace } from "./workspace";
export { tarGz, tarBytes, assertSafeArchivePath, TarPathError } from "./tar";

export interface ManualArchive {
  /** download file name, e.g. `zenith-atlas-staging.tar.gz` */
  filename: string;
  /** top-level directory inside the archive */
  dir: string;
  bytes: Buffer;
  /** archive paths in order (directories end with `/`) */
  paths: string[];
  target: ManualTarget;
  configDigest: string;
}

/** Lowercase letters, digits and dashes; never empty. */
export function slugPart(value: string, fallback: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  return slug || fallback;
}

export function buildManualArchive(input: ManualExportInput & { generatedAt: Date }): ManualArchive {
  const generated = input.generatedAt;
  if (!(generated instanceof Date) || Number.isNaN(generated.getTime())) throw new ManualExportError("Invalid generation time.", "Retry the download.", 500);
  const compiled = compileManualWorkspace(input);
  const { ws, target } = compiled;
  const dir = `zenith-${slugPart(input.project.slug || input.project.name, "project")}-${slugPart(input.environment.name, "env")}`;
  const generatedAt = generated.toISOString();

  const readme = renderReadme({
    projectName: input.project.name, environment: input.environment, source: input.source, target,
    graph: compiled.graph, ws, generatedAt, dir,
  });
  const metadata = stableJson({
    generator: "zenith manual export",
    generatedAt,
    project: { slug: input.project.slug, name: input.project.name },
    environment: { id: input.environment.id, name: input.environment.name, class: input.environment.class },
    source: input.source,
    target: { provider: target.provider, region: target.region },
    backend: ws.backend,
    configDigest: ws.configDigest,
    lockDigest: ws.lockDigest,
    addressMap: ws.addressMap,
  });

  const entries: TarEntry[] = [
    { path: `${dir}/` },
    { path: `${dir}/README.md`, content: readme },
    ...ws.files.map((f) => ({ path: `${dir}/${f.path}`, content: f.content })),
    { path: `${dir}/.terraform.lock.hcl`, content: ws.lockfile },
    { path: `${dir}/.gitignore`, content: "# OpenTofu state and plans can hold sensitive values; keep them out of version control.\n.terraform/\n*.tfstate\n*.tfstate.*\n*.tfplan\n*.auto.tfvars\n" },
    { path: `${dir}/zenith-workspace.json`, content: metadata },
  ];
  const bytes = tarGz(entries, Math.floor(generated.getTime() / 1000));
  return { filename: `${dir}.tar.gz`, dir, bytes, paths: entries.map((e) => e.path), target, configDigest: ws.configDigest };
}
