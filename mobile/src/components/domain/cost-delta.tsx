import { Text } from "@/components/ui";
import { usd, usdDelta } from "@/lib/format";

/**
 * "+$8/mo est." — a signed monthly cost change. An increase reads in amber
 * with its "+", a saving in ok, zero as a muted "no change". Every delta is an
 * estimate and says so; pass `bare` only where the surrounding label already does.
 */
export function CostDelta({ usd: value, size = "meta", bare = false }: { usd: number; size?: "meta" | "secondary" | "mono"; /** drop the trailing "est." */ bare?: boolean }) {
  const zero = Math.abs(value) < 0.005;
  const variant = size === "mono" ? "mono" : size;
  const spoken = zero ? "No change to the monthly estimate" : value > 0 ? `Estimated increase of ${usd(value)} per month` : `Estimated saving of ${usd(value)} per month`;
  return (
    <Text variant={variant} tone={zero ? "mute" : value > 0 ? "warn" : "ok"} tabular numberOfLines={1} accessibilityLabel={spoken}>
      {usdDelta(value)}
      {zero || bare ? null : (
        <Text variant={variant} tone="faint">
          {" est."}
        </Text>
      )}
    </Text>
  );
}
