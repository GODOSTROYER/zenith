import { describe, expect, it } from "vitest";
import { releaseLinks } from "@/components/deploy/run/release-links";

describe("deployment destinations", () => {
  it("preserves the run's own environment in metrics and passes the numeric selector that Logs understands", () => {
    const links = releaseLinks("my app", "env/a", "d/1", 7);
    expect(links.logs).toBe("/p/my%20app/logs?env=env%2Fa&revision=7");
    expect(links.logsLabel).toBe("View revision logs");
    expect(links.metrics).toBe("/p/my%20app/metrics?env=env%2Fa");
    expect(links.details).toBe("/p/my%20app/deploys/d%2F1?env=env%2Fa&view=details");
    expect(links.journal).toBe("/p/my%20app/deploys/d%2F1?env=env%2Fa&view=details&section=log#deployment-log");
  });
  it.each([undefined, 0, NaN, -1, 0.5])("falls back to the exact deployment's log for unknown revision %s, never the live one", n => {
    const links = releaseLinks("project", "env/a", "d/1", n);
    expect(links.logs).toBe("/p/project/deploys/d%2F1?env=env%2Fa&view=details&section=log#deployment-log");
    expect(links.logs).toBe(links.runLog);
    expect(links.logs).toBe(links.journal);
    expect(links.logsLabel).toBe("Open recorded run journal");
  });
});
