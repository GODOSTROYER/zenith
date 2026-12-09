import { useEffect, useState } from "react";

import { Text } from "@/components/ui";
import { duration } from "@/lib/format";

/**
 * How long something has taken. Ticks once a second while it has a start and
 * no end; a finished span is still. No animation: a timer that moves is state,
 * not motion.
 */
export function Elapsed({ startIso, endIso }: { startIso: string | undefined; endIso: string | undefined }) {
  const ticking = !!startIso && !endIso;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  // `now` is passed explicitly so the label is a function of state, not of the clock at render.
  const label = startIso ? duration(startIso, endIso ?? new Date(Math.max(now, new Date(startIso).getTime())).toISOString()) : "—";
  return (
    <Text variant="mono" tabular>
      {label}
    </Text>
  );
}
