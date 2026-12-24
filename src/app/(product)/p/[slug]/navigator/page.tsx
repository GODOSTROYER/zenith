import { redirect } from "next/navigation";
import { navigatorRedirect, type RouteSearch } from "@/components/shell/legacy-redirects";

/** The Navigator screen is now the canvas's Gimbal panel (PLAN §3a). */
export default async function NavigatorPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<RouteSearch>;
}) {
  const { slug } = await params;
  redirect(navigatorRedirect(slug, await searchParams));
}
