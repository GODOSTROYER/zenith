import type { Metadata } from "next";
import { Suspense } from "react";
import { ConnectGithub } from "./connect-github";

export const metadata: Metadata = { title: "Connect GitHub" };

/** 33 Connect GitHub — the repository GitHub App, not GitHub sign-in (docs/github-auth.md). */
export default function Page() {
  return (
    <Suspense>
      <ConnectGithub />
    </Suspense>
  );
}
