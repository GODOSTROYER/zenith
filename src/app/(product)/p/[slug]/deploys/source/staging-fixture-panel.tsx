"use client";

import { useId, useRef, useState } from "react";
import { GitBranch, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { SectionHeader } from "@/components/ui/section-header";
import { ToggleRow } from "@/components/ui/toggle-row";
import {
  createGithubStagingFixture, GITHUB_FIXTURE_ADMIN, GITHUB_STAGING_FIXTURE, githubFixtureCommit, type FixtureDelivery,
} from "@/lib/sources/github/staging-fixture";
import { utcClock } from "@/lib/view/deploys-source";
import { PushStatusPill } from "./source-shared";

const scope = GITHUB_STAGING_FIXTURE;
const actor = GITHUB_FIXTURE_ADMIN;
type Fixture = ReturnType<typeof createGithubStagingFixture>;

function readFixture(fixture: Fixture) {
  return {
    installation: fixture.installation(actor),
    auto: fixture.autoDeploy(actor),
    recent: fixture.pushes(actor)?.pushes ?? [],
  };
}

const fixtureSha = (sha: string) => `…${sha.slice(-7)}`;

/** No API hook: all actions are isolated to this component's in-memory fixture. */
export function GithubStagingFixturePanel() {
  const headingId = useId();
  const detailId = useId();
  const [fixture, setFixture] = useState(createGithubStagingFixture);
  const [view, setView] = useState(() => readFixture(fixture));
  const [selected, setSelected] = useState<FixtureDelivery | null>(null);
  const [notice, setNotice] = useState("");
  const counter = useRef(0);
  const branchIndex = useRef(1);

  const authorize = () => {
    const result = fixture.beginAuthorization(actor);
    setView(readFixture(fixture));
    setNotice(result.ok ? "Fixture authorized without contacting GitHub." : "Fixture authorization was refused.");
  };

  const toggle = (enabled: boolean) => {
    const result = fixture.setAutoDeploy(actor, { enabled, branch: scope.branch, environmentId: scope.environmentId, environmentClass: "staging" });
    setView(readFixture(fixture));
    setNotice(result.ok ? (enabled ? "Automatic deploys on in the fixture only." : "Automatic deploys off in the fixture.") : "Fixture settings did not change.");
  };

  const push = (recorderUnavailable: boolean) => {
    const result = fixture.receiveFixturePush({
      appId: scope.appId, installationId: scope.installationId, repositoryId: scope.repositoryId,
      deliveryId: `fixture-${++counter.current}`, ref: `refs/heads/${scope.branch}`,
      commit: githubFixtureCommit(branchIndex.current), at: new Date().toISOString(),
      provenance: "verified-fixture",
    }, { recorderUnavailable });
    setView(readFixture(fixture));
    if (result.ok) setSelected(fixture.delivery(actor, result.delivery.deliveryId));
    setNotice(result.ok ? result.delivery.message : "Fixture could not record the push. Reset the rehearsal to start over.");
  };

  const advance = () => {
    const commit = githubFixtureCommit(++branchIndex.current);
    fixture.setFixtureBranchHead(commit);
    setNotice(`Fixture branch head moved to ${fixtureSha(commit)}.`);
  };

  const retry = (deliveryId: string) => {
    const result = fixture.retryDelivery(actor, deliveryId, new Date().toISOString());
    setView(readFixture(fixture));
    if (result.ok) setSelected(fixture.delivery(actor, deliveryId));
    setNotice(result.ok ? result.delivery.message : "This fixture delivery is not eligible for retry.");
  };

  const reset = () => {
    const next = createGithubStagingFixture();
    setFixture(next);
    setView(readFixture(next));
    branchIndex.current = 1;
    counter.current = 0;
    setSelected(null);
    setNotice("Local rehearsal reset.");
  };

  const installed = view.installation?.active === true;
  return (
    <section aria-labelledby={headingId} className="space-y-5">
      <SectionHeader id={headingId} as="h2" title="GitHub staging rehearsal" icon={<History />} />
      <Callout tone="info" title="Local fixture only">
        These controls never contact GitHub, change project settings, or start a deployment.
        Production auto-deploy is not available.
      </Callout>
      <div className="space-y-4 rounded-card border border-line bg-bg2 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[15px] font-semibold text-ink">{view.installation?.repository ?? "No fixture installation"}</p>
            <p className="mt-1 flex items-center gap-1.5 text-[13px] text-ink-mute">
              <GitBranch className="size-3.5" aria-hidden="true" />
              <code>{scope.branch}</code> → Staging
            </p>
          </div>
          <Button variant="quiet" onClick={installed ? reset : authorize}>
            {installed ? "Reset rehearsal" : "Simulate App authorization"}
          </Button>
        </div>
        <ToggleRow
          title="Simulate automatic deploys"
          description="Only this fixture branch can propose a staging deployment."
          checked={view.auto?.enabled ?? false}
          disabled={!installed}
          disabledReason="Simulate App authorization first."
          onChange={toggle}
        />
        {installed && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="quiet" onClick={() => push(false)}>Simulate push</Button>
            <Button
              size="sm"
              variant="quiet"
              disabled={!view.auto?.enabled}
              disabledReason="Turn on the fixture deploy setting first."
              onClick={() => push(true)}
            >
              Simulate recorder failure
            </Button>
            <Button size="sm" variant="quiet" onClick={advance}>Advance fixture branch</Button>
          </div>
        )}
        <p role="status" className="min-h-5 text-[13px] text-ink-mute">{notice}</p>
      </div>

      <h3 className="text-[15px] font-semibold text-ink">Fixture deliveries</h3>
      {view.recent.length === 0 ? <p className="text-sm text-ink-mute">No fixture deliveries yet.</p> : (
        <ul className="divide-y divide-line border-y border-line" aria-label="Fixture deliveries">
          {view.recent.map(({ deliveryId, commit, status, at }) => (
            <li key={deliveryId}>
              <button
                type="button"
                aria-controls={detailId}
                aria-pressed={selected?.deliveryId === deliveryId}
                onClick={() => setSelected(fixture.delivery(actor, deliveryId))}
                className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-2 py-1.5 text-left text-sm hover:bg-inset"
              >
                <span className="min-w-0 truncate font-mono">{deliveryId} · {commit ? fixtureSha(commit) : "deleted"}</span>
                <span className="whitespace-nowrap text-xs text-ink-mute">{utcClock(at)} UTC</span>
                <PushStatusPill status={status} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div id={detailId}>
        {selected && (
          <div aria-label="Fixture delivery details" className="space-y-3 rounded-card border border-line bg-bg2 px-4 py-3 text-sm">
            <h4 className="font-semibold text-ink">Attempt log for {selected.deliveryId}</h4>
            <ol className="list-decimal space-y-1 pl-5 text-ink-mute">
              {selected.attempts.map(({ at, message }, index) => <li key={index}>{utcClock(at)} UTC · {message}</li>)}
            </ol>
            {selected.status === "failed" && (
              <Button size="sm" variant="quiet" onClick={() => retry(selected.deliveryId)}>Retry fixture delivery</Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
