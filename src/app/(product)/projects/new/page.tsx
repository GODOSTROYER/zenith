import type { Metadata } from "next";
import { NewProjectForm } from "./new-project-form";

export const metadata: Metadata = { title: "New project" };

/** 03 New project — a focused flow; the shell draws the bar (no Share: there is no project yet). */
export default async function Page({ searchParams }: { searchParams: Promise<{ source?: string | string[] }> }) {
  const { source } = await searchParams;
  return <NewProjectForm githubImport={source === "github"} />;
}
