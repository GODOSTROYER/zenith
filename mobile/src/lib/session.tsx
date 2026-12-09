/**
 * Session: where the app's data comes from, persisted across launches.
 *
 * `none` → the Welcome flow. `demo` → the bundled sample workspace (labelled
 * demo everywhere). `remote` → a Zenith server the user connected.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";

import type { ZenithClient } from "@/lib/client/contract";
import { createDemoClient } from "@/lib/client/demo";
import { createRemoteClient } from "@/lib/client/remote";

const STORAGE_KEY = "zenith-session";

export type SessionState =
  | { mode: "none" }
  | { mode: "demo" }
  | { mode: "remote"; serverUrl: string };

interface SessionContextValue {
  /** false until the persisted session has been read */
  ready: boolean;
  session: SessionState;
  /** null while `session.mode === "none"` */
  client: ZenithClient | null;
  startDemo: () => void;
  connect: (serverUrl: string) => void;
  /** back to the Welcome flow; clears cached data */
  signOut: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<SessionState>({ mode: "none" });

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (!alive || !raw) return;
        const parsed = JSON.parse(raw) as SessionState;
        if (parsed.mode === "demo" || (parsed.mode === "remote" && typeof parsed.serverUrl === "string")) setSession(parsed);
      })
      .catch(() => {
        /* unreadable session: start from Welcome */
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const client = useMemo<ZenithClient | null>(() => {
    if (session.mode === "demo") return createDemoClient();
    if (session.mode === "remote") return createRemoteClient({ baseUrl: session.serverUrl });
    return null;
  }, [session]);

  const value = useMemo<SessionContextValue>(() => {
    const apply = (next: SessionState) => {
      queryClient.clear();
      setSession(next);
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
    };
    return {
      ready,
      session,
      client,
      startDemo: () => apply({ mode: "demo" }),
      connect: (serverUrl) => apply({ mode: "remote", serverUrl }),
      signOut: () => apply({ mode: "none" }),
    };
  }, [ready, session, client, queryClient]);

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionContextValue {
  const value = use(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}

/** The active client. Only call from screens behind the session gate (everything except Welcome/Connect). */
export function useClient(): ZenithClient {
  const { client } = useSession();
  if (!client) throw new Error("No active session");
  return client;
}
