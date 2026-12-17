import { contentHash, emptyManifest, type AnyManifest } from "@/lib/domain/types";
import { parseManifest } from "@/lib/resources/manifest-v2";

/** A single-node revert doesn't mutate either input, silently delete dependencies, or overwrite unrelated changes. */
export function revertDraftNode(working: AnyManifest, baseline: AnyManifest, nodeId: string): AnyManifest {
  if (working.version !== baseline.version) throw new Error("Review manifest-version differences in Source before reverting one node.");
  const next = structuredClone(working);
  const priorService = baseline.services.find(n => n.id === nodeId);
  const priorResource = baseline.resources.find(n => n.id === nodeId);
  if (!priorService && !priorResource)
    throw new Error("This node was not in the selected deployed revision. Use the draft remove action for newly added nodes.");
  if (next.routes.some(n => n.id === nodeId)
    || (priorService && next.resources.some(n => n.id === nodeId))
    || (priorResource && next.services.some(n => n.id === nodeId)))
    throw new Error("The node's kind changed in this draft. Review that graph change in Source first.");
  if (priorService) {
    const at = next.services.findIndex(s => s.id === nodeId);
    if (at < 0) next.services.push(structuredClone(priorService));
    else next.services[at] = structuredClone(priorService);
  } else if (priorResource) {
    const at = next.resources.findIndex(r => r.id === nodeId);
    if (at < 0) next.resources.push(structuredClone(priorResource));
    else next.resources[at] = structuredClone(priorResource);
  }
  const relevant = (binding: { from: string; to: string }) => binding.to === nodeId || binding.from === nodeId;
  const keep = next.bindings.filter(b => !relevant(b));
  const restore = baseline.bindings.filter(relevant);
  const known = new Set([...next.services, ...next.resources, ...next.routes].map(n => n.id));
  if (restore.some(b => !known.has(b.from) || !known.has(b.to) || keep.some(other => other.id === b.id)))
    throw new Error("A deployed connection also needs a different node or route that isn't in this draft. Restore its dependency first; nothing was changed.");
  // A one-node undo cannot partially discard V2-only placement pins.
  if (working.version === 2 && baseline.version === 2 &&
    JSON.stringify(working.nodePlacement?.[nodeId]) !== JSON.stringify(baseline.nodePlacement?.[nodeId]))
    throw new Error("This node's placement also changed. Review placement in Source before undoing it.");
  next.bindings = [...keep, ...structuredClone(restore)];
  return next;
}

export function emptyDraftOf(working: AnyManifest): AnyManifest {
  if (working.version === 1) return emptyManifest();
  const blank = parseManifest({ version: 2, services: [], resources: [], bindings: [], routes: [] });
  if (!blank.ok) throw new Error("Unavailable empty revision.");
  return blank.manifest;
}

/** The dashboard's discard review knows top-level graph rows, not every V2 setting or function diff. */
export function v2DraftMetadataChanged(before: AnyManifest, next: AnyManifest): boolean {
  const metadata = (manifest: AnyManifest) => {
    const { services: _s, resources: _r, routes: _g, bindings: _b, ...remaining } = manifest;
    return remaining;
  };
  return (before.version === 2 || next.version === 2) && contentHash(metadata(before)) !== contentHash(metadata(next));
}
