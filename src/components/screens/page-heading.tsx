import type { ReactNode } from "react";
import { PageHeader } from "./page-header";

/**
 * Legacy routes keep their own layouts and functionality, but share the
 * dashboard's title, metadata and responsive actions with redesigned routes.
 */
export function PageHeading({ title, description, actions }: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <PageHeader
      title={title}
      meta={description ? <span className="block max-w-[70ch]">{description}</span> : undefined}
      actions={actions}
    />
  );
}
