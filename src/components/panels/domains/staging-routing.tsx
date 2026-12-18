import type { StagingCnameRecord } from "@/lib/managed-serving/staging-cname";
import { CopyButton } from "@/components/ui/copy-button";
import { Group, Row } from "../service/panel-parts";

export function StagingRouting({ record }: { record: StagingCnameRecord | null }) {
  return (
    <Group title="DNS routing">
      {record ? (
        <>
          <p className="text-sm text-ink-mute">
            Staging CNAME settings only. This panel has not confirmed that the DNS record is published.
          </p>
          <Row name="Type">{record.type}</Row>
          <Row name="DNS zone"><code>{record.zone}</code></Row>
          <Row name="Record name"><code>{record.name}</code></Row>
          <Row name="Target">
            <span className="flex min-w-0 items-center gap-2">
              <code className="min-w-0 break-all">{record.target}</code>
              <CopyButton value={record.target} what="CNAME target" />
            </span>
          </Row>
        </>
      ) : (
        <p className="text-sm text-ink-mute">
          No CNAME settings are available for this claim. The pilot is limited to one separately configured and verified staging subdomain.
        </p>
      )}
    </Group>
  );
}
