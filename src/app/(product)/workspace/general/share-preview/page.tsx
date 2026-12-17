"use client";
// TEMPORARY screenshot harness — delete before finishing.
import { useShell } from "@/components/shell/shell-context";
import { ShareProjectButton } from "@/components/workspace/share-project-sheet";

export default function Page() {
  const { boot } = useShell();
  const p = boot?.projects.find((x) => x.slug === "atlas") ?? boot?.projects[0];
  return (
    <div className="flex justify-end p-4">
      {p ? <ShareProjectButton project={{ id: p.id, slug: p.slug, name: p.name }} /> : "loading"}
    </div>
  );
}
