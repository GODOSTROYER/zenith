import { Redirect } from "expo-router";

import { routes } from "@/lib/routes";
import { useSession } from "@/lib/session";

/** The gate: a session goes to Overview, no session goes to Welcome. */
export default function Index() {
  const { session } = useSession();
  return <Redirect href={session.mode === "none" ? routes.welcome() : routes.overview()} />;
}
