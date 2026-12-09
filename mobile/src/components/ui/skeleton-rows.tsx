import { View } from "react-native";

import { useTheme } from "@/theme";

import { a11yState } from "./a11y";
import { Divider } from "./divider";
import { Skeleton } from "./skeleton";
import { Surface } from "./surface";

/** Title / subtitle widths cycle so the block reads as content, not as a barcode. */
const WIDTHS: [`${number}%`, `${number}%`][] = [
  ["46%", "72%"],
  ["58%", "64%"],
  ["38%", "80%"],
  ["52%", "58%"],
];

export interface SkeletonRowsProps {
  count?: number;
  /** include a round leading placeholder (rows that will have an icon tile or avatar) */
  leading?: boolean;
}

/** Placeholder rows for a first load, in the shape of a `RowGroup`. Never show an empty state while loading. */
export function SkeletonRows({ count = 4, leading }: SkeletonRowsProps) {
  const t = useTheme();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading" {...a11yState({ busy: true })}>
      <Surface padded={false}>
        {Array.from({ length: count }, (_, index) => {
          const [title, subtitle] = WIDTHS[index % WIDTHS.length];
          return (
            <View key={index}>
              {index > 0 ? <Divider inset={leading ? t.space.lg + 36 + t.space.md : t.space.lg} /> : null}
              <View style={{ minHeight: 60, paddingHorizontal: t.space.lg, paddingVertical: t.space.md, flexDirection: "row", alignItems: "center", gap: t.space.md }}>
                {leading ? <Skeleton width={36} height={36} radius={18} /> : null}
                <View style={{ flex: 1, gap: t.space.sm }}>
                  <Skeleton width={title} height={14} />
                  <Skeleton width={subtitle} height={10} />
                </View>
              </View>
            </View>
          );
        })}
      </Surface>
    </View>
  );
}
