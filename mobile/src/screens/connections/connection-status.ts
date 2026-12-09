import type { StatusTone } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type { CloudConnection, ProviderId, ProviderInfo, Role } from "@/lib/types";

export interface ConnectionStatus {
  tone: StatusTone;
  label: string;
  /** true only while the connection is genuinely still connecting */
  pulse: boolean;
}

/** The status word and tone for a connection. A revoked connection says so, whatever it last reported. */
export function connectionStatus(connection: CloudConnection): ConnectionStatus {
  if (connection.revokedAt) return { tone: "neutral", label: "Revoked", pulse: false };
  switch (connection.status) {
    case "healthy":
      return { tone: "ok", label: "Healthy", pulse: false };
    case "degraded":
      return { tone: "warn", label: "Degraded", pulse: false };
    case "disconnected":
      return { tone: "err", label: "Disconnected", pulse: false };
    default:
      return { tone: "info", label: "Connecting", pulse: true };
  }
}

/** The worst tone across live connections, or undefined when every one is healthy. */
export function worstConnectionTone(connections: CloudConnection[]): StatusTone | undefined {
  const live = connections.filter((c) => !c.revokedAt);
  if (live.some((c) => c.status === "disconnected")) return "err";
  if (live.some((c) => c.status === "degraded")) return "warn";
  return undefined;
}

export const findProvider = (providers: ProviderInfo[], id: ProviderId) => providers.find((p) => p.id === id);

export const providerName = (providers: ProviderInfo[], id: ProviderId) => findProvider(providers, id)?.displayName ?? titleCase(id);

/**
 * What a provider that is not Available can and cannot do, said plainly.
 * Nothing but an Available provider is ever described as deployable.
 */
export function providerLimit(provider: ProviderInfo): string | undefined {
  switch (provider.availability) {
    case "available":
      return undefined;
    case "preview":
      return provider.id === "aws" ? "Preview: real Terraform export. No AWS API calls, no in-app apply." : "Preview: not deployable from Zenith yet.";
    case "planned":
      return "Planned: Zenith cannot connect or deploy to it yet.";
    default:
      return "Coming later: nothing is built for it yet.";
  }
}

/** Verifying is open to editors and admins. An unknown role (demo, local mode) is left to the server. */
export const canVerify = (role: Role | null) => role !== "viewer";
