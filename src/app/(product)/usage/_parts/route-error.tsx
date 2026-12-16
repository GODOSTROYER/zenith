"use client";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { PageLayout } from "@/components/flow/page-layout";

/** The Usage routes' error state: says what failed and offers a retry of the server read. */
export function RouteError({ what, reset }: { what: string; reset: () => void }) {
  return (
    <PageLayout width="document">
      <Callout tone="err" title={`Couldn’t load ${what}`} actions={<Button onClick={reset}>Try again</Button>}>
        <p>The cost estimate couldn’t be read. Try again; if it keeps failing, check the server log.</p>
      </Callout>
    </PageLayout>
  );
}
