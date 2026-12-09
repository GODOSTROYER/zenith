import { View } from "react-native";

import { Text } from "@/components/ui";
import { plural, titleCase } from "@/lib/format";
import type { Manifest, Ownership } from "@/lib/types";
import { useTheme } from "@/theme";

import { LedgerRow } from "./ledger-row";

/** Managed is the default and goes unsaid; anything Zenith does not operate says so. */
const ownershipNote = (ownership: Ownership) => (ownership === "managed" ? "" : ` · ${ownership}`);

function Figure({ children }: { children: string }) {
  return (
    <Text variant="mono" tone="mute" tabular>
      {children}
    </Text>
  );
}

/** What the manifest held at a revision: counts, then every service, resource and route in a ruled ledger. */
export function ManifestLedger({ manifest }: { manifest: Manifest }) {
  const t = useTheme();
  const { services, resources, routes, bindings } = manifest;
  const groups = [
    {
      title: "Services",
      rows: services.map((s) => ({ key: s.id, label: s.name, detail: `${s.kind}${ownershipNote(s.ownership)}`, mono: false, figure: `${s.size} ×${s.replicas}` })),
    },
    {
      title: "Resources",
      rows: resources.map((r) => ({ key: r.id, label: r.name, detail: `${titleCase(r.kind).toLowerCase()}${ownershipNote(r.ownership)}`, mono: false, figure: r.size })),
    },
    {
      title: "Routes",
      rows: routes.map((r) => ({ key: r.id, label: `${r.host}${r.pathPrefix === "/" ? "" : r.pathPrefix}`, detail: r.managedDns ? "managed DNS" : undefined, mono: true, figure: r.tls ? "TLS" : "no TLS" })),
    },
  ].filter((group) => group.rows.length > 0);

  return (
    <View style={{ gap: t.space.lg }}>
      <Text variant="secondary" tone="mute" tabular>
        {[plural(services.length, "service"), plural(resources.length, "resource"), plural(routes.length, "route"), plural(bindings.length, "binding")].join(" · ")}
      </Text>

      {groups.length === 0 ? (
        <Text variant="secondary" tone="mute">
          The manifest was empty at this revision.
        </Text>
      ) : (
        groups.map((group) => (
          <View key={group.title}>
            <View style={{ paddingBottom: t.space.xs, borderBottomWidth: 1, borderBottomColor: t.c.ruleStrong }}>
              <Text variant="meta" tone="faint">
                {group.title}
              </Text>
            </View>
            {group.rows.map((row, index) => (
              <LedgerRow key={row.key} label={row.label} detail={row.detail} mono={row.mono} first={index === 0}>
                <Figure>{row.figure}</Figure>
              </LedgerRow>
            ))}
          </View>
        ))
      )}
    </View>
  );
}
