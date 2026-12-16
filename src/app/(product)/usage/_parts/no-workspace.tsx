import Link from "next/link";
import { Boxes } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { PRIMARY_LINK } from "./link-styles";

/** Shown when the browser is in no workspace — same next step as the Projects home. */
export function NoWorkspace() {
  return (
    <div className="mx-auto max-w-[560px] py-24">
      <EmptyState
        icon={<Boxes className="h-5 w-5" />}
        title="No workspace yet"
        body="Zenith needs a workspace before it can estimate what your projects cost."
        action={
          <Link href="/onboarding" className={PRIMARY_LINK}>
            Set up Zenith
          </Link>
        }
      />
    </div>
  );
}
