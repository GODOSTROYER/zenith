import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { KitGallery } from "./kit-gallery";

export const metadata: Metadata = { title: "Redesign kit" };

/**
 * Development-only gallery of the redesign primitives (PLAN §4.2): every new
 * `src/components/ui` primitive with its variants and states, for side-by-side
 * comparison with docs/redesign/reference. Not reachable in production.
 */
export default function RedesignKitPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <KitGallery />;
}
