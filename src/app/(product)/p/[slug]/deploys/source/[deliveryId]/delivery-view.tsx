"use client";

import Link from "next/link";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { useSelectedEnv } from "@/components/screens/project-data";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { EmptyState } from "@/components/ui/empty-state";
import { PUSHES_UNAVAILABLE } from "../source-shared";

/** A bookmarked URL never invents or retries a GitHub event. Demo details live in Source activity. */
export function DeliveryView() {
  const { slug, env } = useSelectedEnv();
  const backHref = buildProjectHref(slug, "deploys/source", { env: env?.id });
  return (
    <PageLayout width="narrow">
      <PageHeader back={{ href: backHref, label: "Source activity" }} title="Delivery details" />
      <EmptyState
        title="No live delivery to show"
        body={PUSHES_UNAVAILABLE}
        action={<Link href={backHref} className="font-medium text-signal-text hover:underline">Back to Source activity</Link>}
      />
    </PageLayout>
  );
}
