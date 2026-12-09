import { Box, Cable, Server } from "lucide-react-native";

import { NodeIcon, ProviderBadge } from "@/components/domain";
import { IconTile, Row } from "@/components/ui";

import type { SearchEntry } from "./search-index";

const GLYPH_SIZE = 36;

/** One search result: what it is, its name, and where it lives. Tapping goes there. */
export function ResultRow({ entry, onPress }: { entry: SearchEntry; onPress: () => void }) {
  const { glyph } = entry;
  const leading =
    glyph.type === "node" ? (
      <NodeIcon kind={glyph.kind} size={GLYPH_SIZE} />
    ) : glyph.type === "environment" ? (
      // Production carries amber wherever it appears.
      <IconTile icon={Server} tone={glyph.envClass === "production" ? "prod" : "neutral"} size={GLYPH_SIZE} />
    ) : (
      <IconTile icon={glyph.type === "project" ? Box : Cable} size={GLYPH_SIZE} />
    );
  // A connection says how far its provider really goes: Available, Preview, Planned.
  const trailing = glyph.type === "connection" && glyph.availability ? <ProviderBadge availability={glyph.availability} /> : undefined;

  return <Row title={entry.name} subtitle={entry.where} leading={leading} trailing={trailing} onPress={onPress} />;
}
