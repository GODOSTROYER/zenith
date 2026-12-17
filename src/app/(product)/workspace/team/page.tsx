import type { Metadata } from "next";
import { TeamAccessScreen } from "./team-access-screen";

export const metadata: Metadata = { title: "Team & access" };

export default function TeamPage() {
  return <TeamAccessScreen />;
}
