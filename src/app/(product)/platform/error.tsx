"use client";
/** Unknown errors stay generic; the retry reruns the server loader. */
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { PageHeader } from "@/components/screens/page-header";
export default function PlatformError({ reset }: { reset: () => void }) {
  return <>
    <PageHeader title="Platform" />
    <Callout tone="err" title="Could not load platform" actions={<Button size="sm" onClick={reset}>Retry</Button>}><p>Platform data is unavailable. Retry once the services are restored.</p></Callout>
  </>;
}
