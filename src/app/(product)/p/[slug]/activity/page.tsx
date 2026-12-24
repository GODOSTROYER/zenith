import { redirect } from "next/navigation";
import { activityRedirect } from "@/components/shell/legacy-redirects";

/** A project's activity is the workspace audit log filtered to it (PLAN §3a). */
export default async function ActivityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(activityRedirect(slug));
}
