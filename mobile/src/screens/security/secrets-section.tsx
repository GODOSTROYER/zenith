import { KeyRound } from "lucide-react-native";

import { EmptyState, ErrorNote, RowGroup, Section, SkeletonRows } from "@/components/ui";
import { nodeName } from "@/lib/selection";
import type { Manifest, SecretRef } from "@/lib/types";

import { SecretRow } from "./secret-row";

export interface SecretsSectionProps {
  /** undefined until the first load resolves */
  secrets: SecretRef[] | undefined;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  /** names the services in `usedBy` */
  manifest: Manifest | undefined;
}

/** Secrets by name only. Values never leave the server, so there is nothing here to reveal or copy. */
export function SecretsSection({ secrets, loading, error, onRetry, manifest }: SecretsSectionProps) {
  const body = () => {
    if (secrets === undefined) return loading && !error ? <SkeletonRows count={2} /> : <ErrorNote error={error} title="Secrets did not load" onRetry={onRetry} />;
    if (secrets.length === 0) return <EmptyState icon={KeyRound} title="No secrets" body="When a service reads a value from a secret, the secret is listed here by name." />;
    return (
      <RowGroup>
        {[...secrets]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((secret) => (
            <SecretRow key={secret.name} secret={secret} usedBy={secret.usedBy.map((id) => nodeName(manifest, id))} />
          ))}
      </RowGroup>
    );
  };

  return (
    <Section title="Secrets" footnote="Names only. Secret values never leave the server, so this app cannot show, copy or store them.">
      {body()}
    </Section>
  );
}
