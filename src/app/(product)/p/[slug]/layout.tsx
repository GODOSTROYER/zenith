"use client";
import { use, type ReactNode } from "react";
import { ErrorBoundary } from "@/components/shell/error-boundary";
import { ProjectProvider } from "@/components/shell/project-context";
import { ProjectFrame, ProjectFrameFallback } from "@/components/shell/project-frame";

export default function ProjectLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);

  return (
    <ProjectProvider
      key={slug}
      slug={slug}
      fallback={({ loading, error }) => (
        <ProjectFrameFallback loading={loading && !error} message={error?.message} fix={error?.fix} />
      )}
    >
      <ProjectFrame>
        <ErrorBoundary what="This project view">{children}</ErrorBoundary>
      </ProjectFrame>
    </ProjectProvider>
  );
}
