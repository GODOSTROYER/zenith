/**
 * N-of-M replica tiles. The health poll reports how many replicas are ready of
 * how many were asked for, and nothing per replica — so the tiles are numbered
 * by position and never given names.
 */
import { cx } from "@/lib/format";
import { replicaTiles } from "./latency-series";

export function ReplicaTileRow({ name, ready, desired }: { name: string; ready: number; desired: number }) {
  const t = replicaTiles(ready, desired);
  const complete = t.desired > 0 && t.ready === t.desired;
  return (
    <div className="rounded-ctrl border border-line bg-bg1 px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 break-all font-mono text-[13px] text-ink">{name}</span>
        <span className={cx("tnum shrink-0 font-mono text-[12px]", complete ? "text-ok" : "text-warn")}>
          {t.desired === 0 ? "none desired" : `${t.ready} of ${t.desired} ready`}
        </span>
      </div>
      {t.desired > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={`${name} replicas`}>
          {t.tiles.map((tile) => (
            <li
              key={tile.n}
              role="img"
              aria-label={`Replica ${tile.n} of ${t.desired}: ${tile.ready ? "ready" : "not ready"}`}
              title={`Replica ${tile.n} of ${t.desired}: ${tile.ready ? "ready" : "not ready"}`}
              className={cx("h-4 w-4 rounded-[3px] border", tile.ready ? "border-ok/40 bg-ok" : "border-warn bg-warn-dim")}
            />
          ))}
          {t.hidden > 0 && <li className="tnum self-center font-mono text-[11px] text-ink-faint">+{t.hidden} more</li>}
        </ul>
      )}
    </div>
  );
}
