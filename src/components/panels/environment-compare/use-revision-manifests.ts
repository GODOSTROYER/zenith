"use client";
/**
 * The deployed manifests of the two environments, from `GET /api/revisions/:id`.
 * Revisions are immutable, so a fetched one is kept for the panel's lifetime.
 * A side with no revision (never deployed) is the empty manifest.
 */
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { Revision } from "@/lib/domain/types";

export interface RevisionManifests {
  source?: Revision;
  target?: Revision;
  loading: boolean;
  error?: unknown;
  retry(): void;
}

export function useRevisionManifests(projectId: string, sourceId: string | undefined, targetId: string | undefined, enabled: boolean): RevisionManifests {
  const [cache, setCache] = useState<Record<string, Revision>>({});
  const [failed, setFailed] = useState<{ key: string; error: unknown }>();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([projectId, sourceId, targetId, attempt]);

  useEffect(() => {
    if (!enabled) return;
    const missing = [sourceId, targetId].filter((id): id is string => Boolean(id) && cache[id!]?.projectId !== projectId);
    if (missing.length === 0) return;
    let live = true;
    Promise.all(missing.map(async (id) => {
      const got = await api<{ revision: Revision }>(`/api/revisions/${encodeURIComponent(id)}`);
      if (got.revision?.id !== id || got.revision?.projectId !== projectId) throw new Error("The revision no longer matches this project and environment.");
      return got.revision;
    }))
      .then((got) => {
        if (!live) return;
        setCache((c) => ({ ...c, ...Object.fromEntries(got.map((g) => [g.id, g])) }));
      })
      .catch((error: unknown) => live && setFailed({ key, error }));
    return () => {
      live = false;
    };
  }, [enabled, projectId, sourceId, targetId, cache, key]);

  const source = sourceId && cache[sourceId]?.projectId === projectId ? cache[sourceId] : undefined;
  const target = targetId && cache[targetId]?.projectId === projectId ? cache[targetId] : undefined;
  const error = failed?.key === key ? failed.error : undefined;
  const loading = enabled && !error && ((Boolean(sourceId) && !source) || (Boolean(targetId) && !target));
  return { source, target, loading, error, retry: () => setAttempt((n) => n + 1) };
}
