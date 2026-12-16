"use client";
import { useRef, useState } from "react";
import {
  GitCommitHorizontal,
  Plus,
} from "lucide-react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { StarterStackIllustration } from "@/components/marks/starter-stack";
import { Button } from "@/components/ui/button";
import { Sparkline } from "@/components/ui/sparkline";
import { CoachMark } from "@/components/ui/coach-mark";
import { EmptyHero } from "@/components/ui/empty-hero";
import { EstimateBlock } from "@/components/ui/estimate-block";
import { SectionHeader } from "@/components/ui/section-header";
import { StackBar } from "@/components/ui/stack-bar";
import { StatTile, StatTileGroup } from "@/components/ui/stat-tile";
import { Step, StepList } from "@/components/ui/step-list";
import { TimeSeriesChart } from "@/components/ui/time-series-chart";
import { SERIES_10, SERIES_27, SERIES_62_LIVE, SERIES_62_PROJECTED, clock } from "./kit-data";
import { KitFlow } from "./c-flow";
import { KitMarks } from "./c-marks";
import { Demo, Section } from "./kit-parts";

/** Gallery sections owned by worker group C. */
export function KitSectionsC() {
  const [metric, setMetric] = useState("p95");
  const [coachOpen, setCoachOpen] = useState(true);
  const coachAnchor = useRef<HTMLButtonElement>(null);

  return (
    <>
    <Section name="StatTile" screens="07, 10, 11, 27">
      <div className="grid gap-10">
        <Demo label="selectable (10)">
          <StatTileGroup columns={4} label="Metric">
            {[
              ["rps", "Requests / s", "1,800"],
              ["p95", "Response time · p95", "1.8 s"],
              ["cpu", "CPU", "94%"],
              ["mem", "Memory", "430 MiB"],
            ].map(([v, l, val]) => (
              <StatTile key={v} selectable selected={metric === v} onClick={() => setMetric(v)} label={l} value={val} />
            ))}
          </StatTileGroup>
        </Demo>
        <Demo label="sparkline (07)">
          <StatTileGroup columns={3} label="API metrics">
            <StatTile label="API requests / s" value="1,800" sparkline={<Sparkline points={[3, 4, 3, 5, 4, 6, 5, 7, 6, 8, 9]} width={134} height={40} />} />
            <StatTile label="API response time · p95" value="1.8 s" sparkline={<Sparkline points={[2, 2, 2, 2, 2, 2, 2, 2, 3, 8, 10]} width={134} height={40} />} />
            <StatTile label="API CPU" value="94%" sparkline={<Sparkline points={[4, 3, 4, 3, 4, 3, 4, 4, 5, 9, 10]} width={134} height={40} />} />
          </StatTileGroup>
        </Demo>
        <div className="grid gap-10 md:grid-cols-2">
          <Demo label="compact inset pair (11)">
            <StatTileGroup surface="inset" label="Usage" className="max-w-[412px]">
              <StatTile size="compact" label="CPU" value="94%" href="#StatTile" />
              <StatTile size="compact" label="Memory" value="430 MiB" href="#StatTile" />
            </StatTileGroup>
          </Demo>
          <Demo label="compact, inline chevron (27)">
            <StatTileGroup columns={3} label="API metrics" className="max-w-[400px] [&>*+*]:before:hidden">
              <StatTile size="compact" chevron="inline" label="Response" value="1.8 s" href="#StatTile" className="px-0" />
              <StatTile size="compact" chevron="inline" label="CPU" value="94%" href="#StatTile" className="px-0" />
              <StatTile size="compact" chevron="inline" label="Errors" value="1.2%" href="#StatTile" className="px-0" />
            </StatTileGroup>
          </Demo>
        </div>
      </div>
    </Section>

    <Section name="StepList" screens="15, 15b, 15c, 16, 23, 39, 40, 04c">
      <div className="grid gap-12 md:grid-cols-2 xl:grid-cols-4">
        <Demo label="numbered + progress (15b)">
          <div className="max-w-[390px]">
            <p className="mb-5 text-[18px] font-semibold">Deployment steps</p>
            <StepList progress label="Deployment steps">
              <Step state="done" title="Build" description="Release ready" meta="4s" />
              <Step state="active" title="Deploy" description="Start the new revision" />
              <Step state="pending" title="Verify" description="Check service health" />
            </StepList>
          </div>
        </Demo>
        <Demo label="check, all done (16) · failed">
          <div className="grid max-w-[460px] gap-10">
            <StepList variant="check" label="Deployment steps">
              <Step state="done" title="Build" description="Release ready" meta="4s" />
              <Step state="done" title="Deploy" description="New revision started" meta="9s" />
              <Step state="done" title="Verify" description="All health checks passed" meta="6s" />
            </StepList>
            <StepList variant="check" label="Failed run">
              <Step state="done" title="Build" meta="4s" />
              <Step state="failed" title="Deploy" description="PostgreSQL timed out" meta="30s" />
              <Step state="skipped" title="Verify" />
            </StepList>
          </div>
        </Demo>
        <Demo label="tile (39, 40)">
          <div className="max-w-[412px]">
            <p className="mb-1 text-[24px] font-semibold tracking-[-0.01em]">Checking access</p>
            <p className="mb-7 text-[13px] text-ink-mute">PostgreSQL 16</p>
            <StepList variant="tile" label="Access checks">
              <Step state="done" title="Connection details" description="The endpoint and database are set." />
              <Step state="active" title="Test connection" description="Waiting for a response…" />
              <Step state="pending" title="Confirm access" description="Check that the service can connect." />
            </StepList>
          </div>
        </Demo>
        <Demo label="checklist (23)">
          <div className="max-w-[412px]">
            <SectionHeader title="Connection checks" />
            <StepList variant="checklist" label="Connection checks" className="mt-2">
              <Step state="done" title="DNS record" meta="Verified" />
              <Step state="done" title="HTTPS certificate" meta="Active" />
              <Step state="active" title="Public access" meta="Checking" />
              <Step state="pending" title="Redirects" />
              <Step state="failed" title="Wildcard" meta="Not found" />
            </StepList>
          </div>
        </Demo>
      </div>
    </Section>

    <Section name="TimeSeriesChart" screens="10, 27, 28, 62">
      <div className="grid gap-12">
        <Demo label="axis + marker (10, 1176px column)">
          <TimeSeriesChart
            label="API response time, p95, last hour"
            data={SERIES_10}
            height={300}
            formatX={clock}
            formatY={(v) => (v === 0 ? "0 ms" : `${v} s`)}
            yDomain={[0, 2]}
            markers={[{ x: 45, label: "Revision 2", icon: <GitCommitHorizontal /> }]}
          />
        </Demo>
        <Demo label="threshold + shaded breach, no y axis (27 incident card, 700px)">
          <div className="max-w-[700px]">
            <TimeSeriesChart
              label="API response time, last 15 minutes"
              data={SERIES_27}
              height={120}
              showYAxis={false}
              xTickCount={3}
              formatX={(x) => clock(x + 45)}
              formatY={(v) => `${v} s`}
              yDomain={[0, 2]}
              yTickCount={1}
              threshold={{ y: 1, label: "1 s limit" }}
              window={{ from: 8.6 }}
            />
          </div>
        </Demo>
        <div className="grid gap-12 md:grid-cols-2">
          <Demo label="same, panel width (28, 412px)">
            <div className="max-w-[412px]">
              <TimeSeriesChart
                label="API response time, last 15 minutes"
                data={SERIES_27}
                height={120}
                showYAxis={false}
                xTickCount={3}
                formatX={(x) => clock(x + 45)}
                formatY={(v) => `${v} s`}
                yDomain={[0, 2]}
                yTickCount={1}
                threshold={{ y: 1, label: "1 s limit" }}
                window={{ from: 8.6 }}
              />
            </div>
          </Demo>
          <Demo label="projected (62, 412px)">
            <div className="max-w-[412px]">
              <TimeSeriesChart
                label="Estimated CPU usage, live and projected"
                data={SERIES_62_LIVE}
                projected={SERIES_62_PROJECTED}
                tone="mute"
                height={140}
                yDomain={[0, 100]}
                yTickCount={4}
                formatY={(v) => `${v}%`}
                formatX={(x) => `minute ${x}`}
                window={{ from: 10, edge: true }}
                xRegionLabels={[
                  { from: 0, to: 10, label: "Live" },
                  { from: 10, to: 20, label: "Projected", tone: "signal" },
                ]}
              />
            </div>
          </Demo>
        </div>
        <Demo label="empty">
          <TimeSeriesChart label="No samples yet" data={[]} height={120} />
        </Demo>
      </div>
    </Section>

    <Section name="StackBar" screens="06">
      <div className="grid max-w-[1072px] gap-8">
        <StackBar
          label="Estimated monthly cost by project"
          segments={[
            { label: "Atlas", value: 65, display: "$65" },
            { label: "Orbit", value: 36, display: "$36" },
            { label: "Meridian", value: 0, display: "$0" },
          ]}
        />
        <StackBar
          legend
          label="Monthly cost by category"
          segments={[
            { label: "Compute", value: 48, display: "$48", tone: "signal" },
            { label: "Databases", value: 36, display: "$36", tone: "mute" },
            { label: "Storage", value: 12, display: "$12", tone: "faint" },
            { label: "Network", value: 5, display: "$5", tone: "info" },
          ]}
        />
      </div>
    </Section>

    <Section name="CoachMark" screens="02, 54, 55, 56">
      <div className="flex min-h-[240px] items-center gap-6 pl-10">
        <Button ref={coachAnchor} variant="primary" size="lg" icon={<Plus className="h-4 w-4" />} onClick={() => setCoachOpen(true)}>
          New project
        </Button>
        {!coachOpen && <span className="text-[13px] text-ink-mute">Closed — press the button to reopen.</span>}
      </div>
      <CoachMark
        open={coachOpen}
        onClose={() => setCoachOpen(false)}
        anchor={coachAnchor}
        mark={<GimbalMark size={18} />}
        context="Workspace"
        step={{ current: 1, total: 4 }}
        title="Start your first project"
        secondary={{ label: "Skip tour", onClick: () => setCoachOpen(false) }}
        primary={{ label: "Show me around", onClick: () => setCoachOpen(false) }}
      >
        Choose a name, then add a service. You’ll see the estimated cost before anything goes live.
      </CoachMark>
    </Section>

    <Section name="EmptyHero" screens="02, 04">
      <EmptyHero
        illustration={<StarterStackIllustration />}
        title="Create your first project"
        primary={<Button variant="primary" size="lg" icon={<Plus className="h-4 w-4" />} className="min-w-[164px]">New project</Button>}
        secondary={{ label: "Explore sample projects", href: "#EmptyHero" }}
      >
        Keep your app, database and services together in one place.
      </EmptyHero>
    </Section>

    <Section name="EstimateBlock" screens="14, 19, 35b, 48, 49">
      <div className="grid max-w-[412px] gap-8">
        <EstimateBlock current="$65/mo" after="$71/mo" change="+$6/mo" note="Estimated. Example data until billing is connected." />
        <EstimateBlock current="$65/mo" after="$57/mo" afterLabel="After change" change="−$8/mo" changeTone="decrease" />
      </div>
    </Section>

    <KitMarks />
    <KitFlow />
    </>
  );
}
