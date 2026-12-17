"use client";
import { Boxes, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PanelSection } from "@/components/ui/panel";
import type { ManifestGraph } from "@/lib/view/manifest-shape";

interface Props {
  manifest: Pick<ManifestGraph, "services" | "resources">;
  environmentName: string;
  alert?: string;
  missingTarget: boolean;
  example: boolean;
  onChoose: (id: string) => void;
}

/** Choosing a target only updates the URL. Alerts are never assumed to identify a failed node. */
export function RecoveryTargetPicker({ manifest, environmentName, alert, missingTarget, example, onChoose }: Props) {
  const targets = [
    ...manifest.services.map(node => ({ node, type: "Service", Icon: Server })),
    ...manifest.resources.map(node => ({ node, type: "Resource", Icon: Boxes })),
  ];
  return (
    <PanelSection title="Choose a service or resource" description={`Choose a project node to review its options in ${environmentName}. Nothing will change until you review and confirm an action.`}>
      {alert && <p role="note" className="mb-4 text-sm text-ink-mute">
        {example ? "This is an example incident. No real service has been identified as unhealthy." : "This incident does not identify a service or resource."}
      </p>}
      {missingTarget && <p role="status" className="mb-4 text-sm text-ink-mute">The node in this link is no longer in the project.</p>}
      {targets.length ? (
        <ul aria-label="Available recovery targets" className="space-y-2">
          {targets.map(({node, type, Icon}) => <li key={type + ":" + node.id}>
            <Button className="w-full justify-start" icon={<Icon aria-hidden="true" />} onClick={() => onChoose(node.id)}>
              {node.name} <span className="text-xs text-ink-mute">{type} · {node.kind}</span>
            </Button>
          </li>)}
        </ul>
      ) : <p className="text-sm text-ink-mute">This project has no services or resources to review.</p>}
    </PanelSection>
  );
}
