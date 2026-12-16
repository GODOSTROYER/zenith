"use client";
/**
 * "Example data" — the one label a region carries when it renders a read stub
 * (PLAN §5 rule 1): once per card or section, never per number.
 *
 * Related to `SimulatedChip` (same chip, same size) but distinct in tone and
 * wording: "Simulated" means the Sandbox provider ran it and nothing is billed;
 * "Example data" means the figures are not from this workspace at all. The
 * dashed border marks a placeholder. The stub's honest label is the tooltip and
 * the accessible description; the chip is focusable so keyboard users can read
 * it too.
 */
import { useEffect, useState } from "react";
import { Chip } from "@/components/ui/chip";
import { Tooltip } from "@/components/ui/tooltip";

export const EXAMPLE_DATA_LABEL = "Example data";
/** Used when neither a label nor a known stub id is given. */
export const EXAMPLE_DATA_DESCRIPTION = "Not from this workspace — Zenith can't provide this yet.";

export interface ExampleDataChipProps {
  /** the stub's honest label; wins over `stubId` */
  label?: string;
  /** a stub id ("metrics.series"); its label is looked up from the ledger */
  stubId?: string;
  className?: string;
}

/** The label for a stub id, loaded lazily so the chip does not pull every example generator into the page. */
function useStubLabel(stubId: string | undefined, skip: boolean): string | undefined {
  const [found, setFound] = useState<{ id: string; label: string | undefined }>();
  useEffect(() => {
    if (skip || !stubId) return;
    let live = true;
    void import("@/lib/stubs/registry").then(({ stubById }) => {
      if (live) setFound({ id: stubId, label: stubById(stubId)?.label });
    });
    return () => {
      live = false;
    };
  }, [stubId, skip]);
  return found && found.id === stubId ? found.label : undefined;
}

export function ExampleDataChip({ label, stubId, className }: ExampleDataChipProps) {
  const looked = useStubLabel(stubId, Boolean(label));
  const description = label ?? looked ?? EXAMPLE_DATA_DESCRIPTION;
  return (
    <Tooltip label={description} className={className}>
      <span tabIndex={0} data-provenance="example" data-stub-id={stubId} className="inline-flex rounded-full">
        <Chip tone="neutral" className="border-dashed">
          {EXAMPLE_DATA_LABEL}
        </Chip>
      </span>
    </Tooltip>
  );
}
