import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "./page-header";

export interface ScreenPlaceholderProps {
  /** design screen numbers this route will show: ["30", "31", "32"] */
  screens: string[];
  /** the screen's title, as drawn: "Team & access" */
  title: string;
  /** the slice that fills it: "S2 team-access" */
  slice: string;
}

/**
 * What a scaffolded route shows until its slice lands. Deliberately plain and
 * obviously temporary; delete the import when the real screen replaces it.
 */
export function ScreenPlaceholder({ screens, title, slice }: ScreenPlaceholderProps) {
  return (
    <PageLayout width="document">
      <PageHeader title={title} meta="This screen is being rebuilt in the new design." />
      <p className="font-mono text-[12px] text-ink-faint">
        Design {screens.join(", ")} · {slice}
      </p>
    </PageLayout>
  );
}
