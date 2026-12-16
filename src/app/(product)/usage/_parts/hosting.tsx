import { ProviderMark } from "@/components/marks/provider-mark";
import { Chip } from "@/components/ui/chip";
import type { HostingView } from "@/lib/view/workspace-home-estimate";

const SIMULATED_TIP = "Sandbox and LocalStack run nothing billable. The figure is what the same system would cost on the priced cloud.";
const PREVIEW_TIP = "AWS is in Preview: Zenith plans and exports for AWS; see Limitations.";

/** The honesty marker beside a provider word: "Simulated" for Sandbox/LocalStack, "Preview" for AWS (PLAN D2). */
export function HostingMarker({ hosting, className }: { hosting: HostingView; className?: string }) {
  if (hosting.simulated)
    return (
      <Chip tone="info" title={SIMULATED_TIP} className={className}>
        Simulated
      </Chip>
    );
  if (hosting.availability)
    return (
      <Chip tone="neutral" title={PREVIEW_TIP} className={className}>
        {hosting.availability}
      </Chip>
    );
  return null;
}

/**
 * Provider mark + word + marker (06 Hosting column). The mark hides under 640px
 * so the phone sub-line reads "Sandbox · 5 services" as drawn; "—" when the
 * project has no environment.
 */
export function HostingCell({ hosting }: { hosting: HostingView | null }) {
  if (!hosting)
    return (
      <span className="text-ink-mute">
        <span className="sm:hidden">No hosting</span>
        <span className="hidden sm:inline" aria-label="No hosting">
          —
        </span>
      </span>
    );
  return (
    <span className="inline-flex min-w-0 items-center gap-2 align-middle">
      {hosting.mark && <ProviderMark provider={hosting.mark} size={18} className="hidden sm:block" />}
      <span className="truncate">{hosting.label}</span>
      <HostingMarker hosting={hosting} className="shrink-0" />
    </span>
  );
}
