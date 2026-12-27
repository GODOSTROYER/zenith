"use client";
/** A deployment's journal, build output included: polled while it can still grow, with older pages on request. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, useJson, type ApiError } from "@/lib/client/api";
import { isTerminalStatus } from "@/lib/view/deploys-run";
import { mergeJournal, providerOutputNote, type DeploymentJournalLine, type DeploymentLogSnapshot, type DeploymentLogView } from "@/lib/view/deployment-log-journal";

const POLL_MS = 5000;

export interface DeploymentLog {
  /** the newest answer, for run status and `limited` */
  snapshot: DeploymentLogSnapshot | undefined;
  /** every line read so far, oldest first; render as text */
  lines: DeploymentJournalLine[];
  /** what to say about the cloud build output */
  note: string | undefined;
  loading: boolean;
  error: ApiError | undefined;
  refresh: () => void;
  /** undefined when there is nothing older */
  loadOlder: (() => void) | undefined;
  loadingOlder: boolean;
  olderFailed: boolean;
}

export function useDeploymentLog(deploymentId: string, view: DeploymentLogView): DeploymentLog {
  const url = `/api/deployments/${encodeURIComponent(deploymentId)}/logs?view=${view}`;
  const [growing, setGrowing] = useState(true);
  const { data, error, loading, refresh } = useJson<DeploymentLogSnapshot>(url, growing ? POLL_MS : 0);
  const snapshot = data?.deploymentId === deploymentId && data.view === view ? data : undefined;
  const [shown, setShown] = useState<{ url: string; lines: DeploymentJournalLine[]; older: number | null }>({ url: "", lines: [], older: null });
  const [older, setOlder] = useState<{ url: string; state: "idle" | "loading" | "failed" }>({ url, state: "idle" });
  const current = useRef(url);
  current.current = url;

  useEffect(() => {
    if (!snapshot) { setGrowing(true); return; }
    setGrowing(!isTerminalStatus(snapshot.runStatus) || snapshot.providerOutput === "collecting" || !!snapshot.providerReason?.retryable);
    // Access to logs that has ended also ends what is on screen.
    setShown((was) => ({ url, ...(was.url === url && snapshot.providerReason?.code !== "not_permitted" ? mergeJournal(was, snapshot) : { lines: snapshot.lines, older: snapshot.older ?? null }) }));
  }, [snapshot, url]);

  const mine = shown.url === url ? shown : undefined, state = older.url === url ? older.state : "idle", before = mine?.older ?? null;
  const loadOlder = useCallback(() => {
    if (before === null) return;
    setOlder({ url, state: "loading" });
    api<DeploymentLogSnapshot>(`${url}&before=${before}`).then((page) => {
      if (current.current !== url) return;
      setShown((was) => was.url === url && was.older === before ? { url, lines: [...page.lines, ...was.lines], older: page.older ?? null } : was);
      setOlder({ url, state: "idle" });
    }, () => { if (current.current === url) setOlder({ url, state: "failed" }); });
  }, [url, before]);

  return { snapshot, lines: mine?.lines ?? snapshot?.lines ?? [], note: snapshot && providerOutputNote(snapshot), loading, error, refresh,
    loadOlder: before === null || state === "loading" ? undefined : loadOlder, loadingOlder: state === "loading", olderFailed: state === "failed" };
}
