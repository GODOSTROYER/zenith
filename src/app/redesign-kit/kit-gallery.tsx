"use client";
import { useRef, useState, type ReactNode } from "react";
import {
  Activity,
  Box,
  Braces,
  Cpu,
  GitBranch,
  GitCommitHorizontal,
  Github,
  History,
  Layers,
  LineChart,
  Link2,
  List,
  Network,
  Plus,
  Rocket,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { ServiceMark } from "@/components/marks/service-mark";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { Button } from "@/components/ui/button";
import { Sparkline } from "@/components/ui/sparkline";
import { Tabs } from "@/components/ui/tabs";
import { AddressField } from "@/components/ui/address-field";
import { Avatar } from "@/components/ui/avatar";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice-card";
import { ChoiceList, ChoiceListItem } from "@/components/ui/choice-list";
import { CoachMark } from "@/components/ui/coach-mark";
import { EmptyHero } from "@/components/ui/empty-hero";
import { EstimateBlock } from "@/components/ui/estimate-block";
import { IconTile } from "@/components/ui/icon-tile";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { ListRow } from "@/components/ui/list-row";
import { Panel, PanelBody, PanelFooter, PanelHeader, PanelSection } from "@/components/ui/panel";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeader } from "@/components/ui/section-header";
import { StackBar } from "@/components/ui/stack-bar";
import { StatTile, StatTileGroup } from "@/components/ui/stat-tile";
import { StatusBadge } from "@/components/ui/status-badge";
import { Step, StepList } from "@/components/ui/step-list";
import { Stepper } from "@/components/ui/stepper";
import { TimeSeriesChart } from "@/components/ui/time-series-chart";
import { ToggleRow } from "@/components/ui/toggle-row";
import { SERIES_10, SERIES_27, SERIES_62_LIVE, SERIES_62_PROJECTED, clock } from "./kit-data";

function Section({ name, screens, children, wide = false }: { name: string; screens: string; children: ReactNode; wide?: boolean }) {
  return (
    <section id={name} aria-labelledby={`${name}-h`} className="border-t border-line py-10" data-kit-section={name}>
      <div className="mb-6 flex items-baseline gap-3">
        <h2 id={`${name}-h`} className="font-mono text-[15px] font-semibold text-ink">
          {name}
        </h2>
        <span className="text-[12.5px] text-ink-mute">screens {screens}</span>
      </div>
      <div className={wide ? "" : "max-w-[1180px]"}>{children}</div>
    </section>
  );
}

function Demo({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="mb-3 text-[12px] uppercase tracking-[0.06em] text-ink-faint">{label}</p>
      {children}
    </div>
  );
}

/** A canvas-like frame the demo panels float in, as the canvas host will place them. */
function PanelFrame({ children, height = 732 }: { children: ReactNode; height?: number }) {
  return (
    <div className="relative w-full overflow-hidden rounded-card border border-line bg-canvas lg:w-[500px]" style={{ height }}>
      {children}
    </div>
  );
}

const PANEL_PLACE = "absolute inset-0 lg:inset-auto lg:right-4 lg:top-4 lg:bottom-4";

export function KitGallery() {
  const [entityOpen, setEntityOpen] = useState(true);
  const [tab, setTab] = useState("summary");
  const [size, setSize] = useState<string | null>("1");
  const [fix, setFix] = useState<string | null>("scale");
  const [domain, setDomain] = useState<string | null>("root");
  const [instances, setInstances] = useState(3);
  const [autoscale, setAutoscale] = useState(false);
  const [autodeploy, setAutodeploy] = useState(true);
  const [metric, setMetric] = useState("p95");
  const [coachOpen, setCoachOpen] = useState(true);
  const coachAnchor = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");

  return (
    <main className="min-h-screen bg-bg0 px-5 pb-24 pt-10 text-ink sm:px-10">
      <header className="mb-8 max-w-[760px]">
        <h1 className="text-[28px] font-semibold tracking-[-0.01em]">Redesign kit</h1>
        <p className="mt-2 text-[14px] leading-6 text-ink-mute">
          The new domain-free primitives of PLAN §4.2, with their variants and states. Development only. Compare each
          against its reference frames in <code className="font-mono text-[13px]">docs/redesign/reference/screens</code>.
        </p>
      </header>

      <Section name="Panel" screens="11, 14, 21, 28, 40, 41" wide>
        <div className="flex flex-wrap gap-8">
          <Demo label="entity (11) — tabs, key-values, inset stat pair, connections, equal footer">
            <PanelFrame>
              {!entityOpen && (
                <div className="p-6">
                  <Button onClick={() => setEntityOpen(true)}>Open panel</Button>
                </div>
              )}
              <Panel open={entityOpen} onClose={() => setEntityOpen(false)} className={PANEL_PLACE}>
                <PanelHeader
                  variant="entity"
                  title="api"
                  mark={<ServiceMark kind="nodejs" size={24} />}
                  status={
                    <StatusBadge tone="ok" variant="soft" secondary="Slow responses" href="#StatusBadge">
                      Online
                    </StatusBadge>
                  }
                  subtitle="api.atlas.app"
                  action={<Button variant="link" arrow>Domains</Button>}
                >
                  <Tabs
                    spread
                    value={tab}
                    onChange={setTab}
                    items={[
                      { value: "summary", label: "Summary" },
                      { value: "configuration", label: "Configuration" },
                      { value: "variables", label: "Variables" },
                      { value: "scaling", label: "Scaling" },
                    ]}
                  />
                </PanelHeader>
                <PanelBody>
                  <KeyValueList className="pt-4">
                    <KeyValueRow label="Service" value="API service" />
                    <KeyValueRow label="Hosting" value="Zenith · us-east-1" />
                    <KeyValueRow label="Instances" value="3 running" />
                    <KeyValueRow label="Monthly cost" value="$24" />
                  </KeyValueList>
                  <StatTileGroup surface="inset" className="mt-4" label="Usage">
                    <StatTile size="compact" label="CPU" value="94%" href="#StatTile" />
                    <StatTile size="compact" label="Memory" value="430 MiB" href="#StatTile" />
                  </StatTileGroup>
                  <PanelSection
                    title="Connections"
                    action={<Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />}>Connect</Button>}
                  >
                    <KeyValueList divided>
                      <KeyValueRow
                        variant="action"
                        href="#KeyValueRow"
                        label={<span className="flex items-center gap-2 text-ink"><ServiceMark kind="nextjs" size={16} /> web → api</span>}
                        value=""
                      />
                      <KeyValueRow
                        variant="action"
                        href="#KeyValueRow"
                        label={<span className="flex items-center gap-2 text-ink"><ServiceMark kind="nodejs" size={16} /> api → Postgres</span>}
                        value=""
                      />
                      <KeyValueRow
                        variant="action"
                        onClick={() => undefined}
                        icon={<GitCommitHorizontal />}
                        label={<span className="text-ink">Revision 2</span>}
                        value=""
                        meta="16 min ago"
                      />
                    </KeyValueList>
                  </PanelSection>
                </PanelBody>
                <PanelFooter equal>
                  <Button size="lg" icon={<List className="h-4 w-4" />}>View logs</Button>
                  <Button size="lg" icon={<LineChart className="h-4 w-4" />}>View metrics</Button>
                </PanelFooter>
              </Panel>
            </PanelFrame>
          </Demo>

          <Demo label="page (14) — breadcrumb + action, estimate, start/secondary/primary footer">
            <PanelFrame>
              <Panel open onClose={() => undefined} className={PANEL_PLACE}>
                <PanelHeader
                  variant="page"
                  title="Review changes"
                  breadcrumb={["Atlas", "Production"]}
                  action={<Button variant="link">Simulate changes</Button>}
                />
                <PanelBody>
                  <PanelSection
                    title="Draft"
                    action={<Button variant="link" arrow>View plan</Button>}
                  >
                    <div className="flex items-center gap-3.5">
                      <IconTile size={40}>
                        <GitBranch />
                      </IconTile>
                      <div>
                        <p className="text-[15px] font-semibold">Add object storage</p>
                        <p className="text-[13.5px] text-ink-mute">Connect with api</p>
                      </div>
                    </div>
                  </PanelSection>
                  <PanelSection title="Hosting" divider>
                    <KeyValueList>
                      <KeyValueRow label="Provider" value="Zenith" />
                      <KeyValueRow label="Region" value="us-east-1" mono />
                    </KeyValueList>
                  </PanelSection>
                  <PanelSection title="Monthly estimate" divider>
                    <EstimateBlock current="$65/mo" after="$71/mo" change="+$6/mo" note="est. · Example data" />
                  </PanelSection>
                </PanelBody>
                <PanelFooter
                  start={<Button variant="ghost" size="lg">Discard</Button>}
                  secondary={<Button size="lg">Keep draft</Button>}
                  primary={<Button variant="primary" size="lg" icon={<Rocket className="h-4 w-4" />} className="min-w-[184px]">Deploy</Button>}
                />
              </Panel>
            </PanelFrame>
          </Demo>

          <Demo label="task (21) — back + title + breadcrumb; address fields, editable row">
            <PanelFrame>
              <Panel open onClose={() => undefined} className={PANEL_PLACE}>
                <PanelHeader variant="task" title="Domains & networking" breadcrumb={["web", "Production"]} onBack={() => undefined} />
                <PanelBody>
                  <PanelSection
                    title="Public address"
                    action={<StatusBadge tone="ok" variant="soft">HTTPS active</StatusBadge>}
                  >
                    <AddressField label="Public address" value="atlas.zenith.app" href="https://atlas.zenith.app" />
                  </PanelSection>
                  <PanelSection title="Private network" icon={<Network />} description="Only services in this project can use this address." divider>
                    <AddressField label="Private address" value="web.atlas.internal" icon={null} className="mt-2" />
                    <KeyValueList className="mt-3">
                      <KeyValueRow label="Service port" value="3000" variant="editable" mono onEdit={() => undefined} />
                    </KeyValueList>
                  </PanelSection>
                </PanelBody>
                <PanelFooter
                  start={<Button variant="ghost" size="lg" icon={<GimbalMark size={18} />}>Ask Gimbal</Button>}
                  primary={<Button variant="primary" size="lg" icon={<Plus className="h-4 w-4" />} className="min-w-[162px]">Add domain</Button>}
                />
              </Panel>
            </PanelFrame>
          </Demo>

          <Demo label="icon (40) — tile + title + subtitle; select rows">
            <PanelFrame>
              <Panel open onClose={() => undefined} className={PANEL_PLACE}>
                <PanelHeader variant="icon" title="Health checks" subtitle="api.atlas.app" mark={<Activity />} />
                <PanelBody>
                  <PanelSection title="Request" icon={<Activity />}>
                    <KeyValueList divided>
                      <KeyValueRow variant="select" mono label="Path" value="/health" onClick={() => undefined} />
                      <KeyValueRow variant="select" label="Expected status" value="200" onClick={() => undefined} />
                      <KeyValueRow variant="select" label="Check every" value="15 s" onClick={() => undefined} />
                    </KeyValueList>
                  </PanelSection>
                  <PanelSection title="Deployment protection" icon={<ShieldCheck />}>
                    <KeyValueList divided>
                      <KeyValueRow variant="select" label="Startup grace period" value="30 s" onClick={() => undefined} />
                    </KeyValueList>
                  </PanelSection>
                </PanelBody>
                <PanelFooter
                  secondary={<Button size="lg" icon={<Activity className="h-4 w-4" />} className="min-w-[160px]">Run test</Button>}
                  primary={<Button variant="primary" size="lg" className="min-w-[182px]">Save settings</Button>}
                />
              </Panel>
            </PanelFrame>
          </Demo>

          <Demo label="task, compact (28) — no breadcrumb">
            <PanelFrame height={420}>
              <Panel open onClose={() => undefined} className={PANEL_PLACE}>
                <PanelHeader variant="task" title="Incident details" onBack={() => undefined} />
                <PanelBody>
                  <div className="flex items-center justify-between pt-5">
                    <span className="flex items-center gap-2 text-[16px] font-medium">
                      <ServiceMark kind="nodejs" size={20} /> api
                    </span>
                    <StatusBadge tone="warn" variant="pill">Ongoing</StatusBadge>
                  </div>
                  <p className="mt-3 text-[22px] font-semibold">API responses are slow</p>
                </PanelBody>
              </Panel>
            </PanelFrame>
          </Demo>
        </div>
      </Section>

      <Section name="KeyValueRow" screens="11, 14, 16, 17, 21, 23, 40">
        <div className="grid gap-10 md:grid-cols-2">
          <Demo label="plain · mono · meta">
            <KeyValueList>
              <KeyValueRow label="Provider" value="Zenith" />
              <KeyValueRow label="Region" value="us-east-1" variant="mono" />
              <KeyValueRow label="Runtime" value="Node.js 20" mono />
              <KeyValueRow label="Monthly estimate" value="$71/mo" />
            </KeyValueList>
          </Demo>
          <Demo label="action · select · editable · icon (divided)">
            <KeyValueList divided>
              <KeyValueRow variant="action" label="Previous revision" value="Revision 2" href="#KeyValueRow" />
              <KeyValueRow variant="select" label="Repository" value="team/atlas-api" mono onClick={() => undefined} />
              <KeyValueRow variant="select" icon={<GitBranch />} label="Branch" value="main" mono onClick={() => undefined} />
              <KeyValueRow variant="editable" label="Service port" value="3000" mono onEdit={() => undefined} />
            </KeyValueList>
          </Demo>
        </div>
      </Section>

      <Section name="SectionHeader" screens="11, 17, 40">
        <div className="grid max-w-[420px] gap-6">
          <SectionHeader title="Connections" action={<Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />}>Connect</Button>} />
          <SectionHeader title="GitHub source" icon={<Github />} action={<Button size="sm" arrow>Change repository</Button>} />
          <SectionHeader title="Build and run" icon={<Braces />} />
          <SectionHeader size="sm" title="Custom domain" description="Use an address you own. Your Zenith address will keep working." />
        </div>
      </Section>

      <Section name="ToggleRow" screens="17, 19, 31">
        <div className="grid max-w-[420px] gap-1">
          <ToggleRow title="Automatic deploys" description="Deploy when this branch changes." checked={autodeploy} onChange={setAutodeploy} />
          <ToggleRow title="Autoscaling" description="Adjust capacity as traffic changes." checked={autoscale} onChange={setAutoscale} divider />
          <ToggleRow
            title="Can approve production"
            description="Approve deploys to Production."
            stateLabel="Locked"
            checked={false}
            onChange={() => undefined}
            disabled
            disabledReason="Owners always approve; set by the workspace role."
            divider
          />
        </div>
      </Section>

      <Section name="ChoiceCard" screens="19, 29, 41">
        <div className="grid gap-10 md:grid-cols-3">
          <Demo label="grid · check (19)">
            <p id="size-h" className="mb-2.5 text-[15px] font-semibold">Size per instance</p>
            <ChoiceGroup labelledBy="size-h" layout="grid" indicator="check" value={size} onChange={setSize}>
              <ChoiceCard value="1" title="1 vCPU" description="1 GB memory" />
              <ChoiceCard value="2" title="2 vCPU" description="2 GB memory" />
            </ChoiceGroup>
          </Demo>
          <Demo label="stack · radio · badge · icon · disabled (29)">
            <ChoiceGroup label="Choose a fix" value={fix} onChange={setFix}>
              <ChoiceCard value="scale" icon={<Cpu />} title="Scale the API" badge="Suggested" description="3 to 4 instances · +$8/mo" />
              <ChoiceCard value="restart" icon={<History />} title="Restart the API" description="Keep the current capacity" />
              <ChoiceCard value="restore" icon={<Undo2 />} title="Restore revision 1" description="Return to one instance" disabled disabledReason="Revision 1 has no saved image." />
            </ChoiceGroup>
          </Demo>
          <Demo label="list · radio (41)">
            <ChoiceGroup label="Choose an address" layout="list" value={domain} onChange={setDomain}>
              <ChoiceCard value="root" title="example.com" description="Root domain" />
              <ChoiceCard value="www" title="www.example.com" description="Website subdomain" />
              <ChoiceCard value="api" title="api.example.com" description="API subdomain" />
              <ChoiceCard value="wild" title="*.example.com" description="All subdomains" trailing="Pro" />
            </ChoiceGroup>
          </Demo>
        </div>
      </Section>

      <Section name="ChoiceList" screens="04, 34">
        <ChoiceList label="Ways to add a service" className="max-w-[520px]">
          <ChoiceListItem mark={<ServiceMark kind="github" size={24} />} title="Import from GitHub" description="Start with a repository" href="#ChoiceList" />
          <ChoiceListItem mark={<ServiceMark kind="postgres" size={24} />} title="Add PostgreSQL" description="Create a managed database" onClick={() => undefined} />
          <ChoiceListItem mark={<ServiceMark kind="supabase" size={24} />} title="Connect Supabase" description="Link an existing database" trailing="Preview" onClick={() => undefined} />
          <ChoiceListItem mark={<ServiceMark kind="docker" size={24} />} title="Use a Docker image" description="Run an existing container" disabled disabledReason="Needs a connected registry." />
        </ChoiceList>
      </Section>

      <Section name="Stepper" screens="19">
        <div className="flex flex-wrap items-center gap-8">
          <div className="flex w-[412px] items-center justify-between">
            <span id="inst" className="text-[14.5px] font-medium">Instances</span>
            <Stepper label="Instances" value={instances} onChange={setInstances} min={1} max={10} />
          </div>
          <Stepper label="Storage" value={20} onChange={() => undefined} step={10} format={(n) => `${n} GB`} disabled disabledReason="Storage only grows after a backup." />
        </div>
      </Section>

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

      <Section name="StatusBadge" screens="05, 07, 11, 27, 44, 50">
        <div className="grid gap-6">
          <Demo label="dot">
            <div className="flex flex-wrap items-center gap-6">
              <StatusBadge tone="ok">Online</StatusBadge>
              <StatusBadge tone="ok" toneWord>Online</StatusBadge>
              <StatusBadge tone="warn" toneWord href="#StatusBadge">Slow</StatusBadge>
              <StatusBadge tone="err">Crashed</StatusBadge>
              <StatusBadge tone="info">Linked</StatusBadge>
              <StatusBadge tone="idle">Not deployed</StatusBadge>
              <StatusBadge tone="running">Deploying</StatusBadge>
            </div>
          </Demo>
          <Demo label="soft (11)">
            <div className="flex flex-wrap items-center gap-4">
              <StatusBadge tone="ok" variant="soft" secondary="Slow responses" href="#StatusBadge">Online</StatusBadge>
              <StatusBadge tone="ok" variant="soft">Online</StatusBadge>
            </div>
          </Demo>
          <Demo label="pill (27, 44, 50)">
            <div className="flex flex-wrap items-center gap-4">
              <StatusBadge tone="ok" variant="pill">Ready</StatusBadge>
              <StatusBadge tone="err" variant="pill">Failed</StatusBadge>
              <StatusBadge tone="idle" variant="pill">Waiting</StatusBadge>
              <StatusBadge tone="warn" variant="pill">Ongoing</StatusBadge>
              <StatusBadge tone="info" variant="pill">Linked</StatusBadge>
              <StatusBadge tone="running" variant="pill">Deploying</StatusBadge>
              <StatusBadge tone="err" variant="pill">Stopped</StatusBadge>
            </div>
          </Demo>
        </div>
      </Section>

      <Section name="StepList" screens="15, 15b, 16, 23, 39, 40">
        <div className="grid gap-12 md:grid-cols-3">
          <Demo label="numbered + progress (15b)">
            <div className="max-w-[390px]">
              <p className="mb-5 text-[19px] font-semibold">Deployment steps</p>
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
          <Demo label="axis + marker (10)">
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
          <div className="grid gap-12 md:grid-cols-2">
            <Demo label="threshold + shaded breach, no y axis (27, 28)">
              <TimeSeriesChart
                label="API response time, last 15 minutes"
                data={SERIES_27}
                height={140}
                showYAxis={false}
                xTickCount={3}
                formatX={(x) => clock(x + 45)}
                formatY={(v) => `${v} s`}
                yDomain={[0, 2]}
                yTickCount={1}
                threshold={{ y: 1, label: "1 s limit" }}
                window={{ from: 8.6 }}
              />
            </Demo>
            <Demo label="projected (62)">
              <TimeSeriesChart
                label="Estimated CPU usage, live and projected"
                data={SERIES_62_LIVE}
                projected={SERIES_62_PROJECTED}
                tone="mute"
                height={150}
                yDomain={[0, 100]}
                formatY={(v) => `${v}%`}
                formatX={(x) => `minute ${x}`}
                window={{ from: 10, edge: true }}
                xRegionLabels={[
                  { from: 0, to: 10, label: "Live" },
                  { from: 10, to: 20, label: "Projected", tone: "signal" },
                ]}
              />
            </Demo>
          </div>
          <Demo label="empty">
            <TimeSeriesChart label="No samples yet" data={[]} height={120} />
          </Demo>
        </div>
      </Section>

      <Section name="SearchField" screens="01, 12, 30">
        <div className="flex flex-wrap items-center gap-6">
          <SearchField label="Search projects" showShortcut focusOnSlash value={query} onValueChange={setQuery} className="w-[222px]" />
          <SearchField label="Search services" showShortcut className="w-[281px]" />
          <SearchField label="Find a teammate" size="lg" className="w-[328px]" />
        </div>
      </Section>

      <Section name="Avatar" screens="30, top bar">
        <div className="flex items-center gap-5">
          <Avatar name="Arnav B." size="lg" />
          <Avatar name="Leah Chen" size="lg" />
          <Avatar name="maya@kepler.example" size="md" />
          <Avatar name="Sam Lee" size="sm" />
          <Avatar name="Broken image" src="/does-not-exist.png" size="md" />
        </div>
      </Section>

      <Section name="IconTile" screens="03, 11, 14, 40, 41">
        <div className="flex items-end gap-5">
          <IconTile size={28}><Box /></IconTile>
          <IconTile size={36}><Layers /></IconTile>
          <IconTile size={40} className="text-signal-text"><Activity /></IconTile>
          <IconTile size={40} className="text-signal-text"><Link2 /></IconTile>
          <IconTile size={46} tone="outline"><ServiceMark kind="nodejs" size={24} /></IconTile>
          <IconTile size={40} tone="signal" label="Proposed change"><Layers /></IconTile>
        </div>
      </Section>

      <Section name="ListRow" screens="01, 06, 30, 42, 44, 45">
        <div className="grid gap-10">
          <Demo label="recent deployments (01)">
            <div className="border-t border-line">
              {[
                ["Atlas", "Scaled api from 1 to 3 replicas", "Rev. 2", "16 min ago"],
                ["Orbit", "Updated service configuration", "Rev. 2", "16 min ago"],
                ["Atlas", "Initial deployment", "Rev. 1", "1 day ago"],
              ].map(([p, what, rev, when], i) => (
                <ListRow
                  key={i}
                  href="#ListRow"
                  template="minmax(0,1.6fr) minmax(0,3fr) minmax(0,1.4fr) minmax(0,1.2fr) auto"
                  leading={<StatusBadge tone="ok" variant="dot"><span className="sr-only">Succeeded</span></StatusBadge>}
                  title={p}
                  columns={[what, "Production", <span key="r" className="font-mono text-[13px] text-ink-mute">{rev}</span>]}
                  trailing={when}
                />
              ))}
            </div>
          </Demo>
          <Demo label="members (30)">
            <ul className="border-t border-line">
              <ListRow
                as="li"
                onClick={() => undefined}
                template="minmax(0,2.4fr) minmax(0,1fr) minmax(0,1.1fr) minmax(0,1.3fr) minmax(0,1.3fr) auto"
                leading={<Avatar name="Arnav B." size="lg" decorative />}
                title="Arnav B."
                titleNote="You"
                subtitle="arnav@kepler.example"
                columns={["Owner", "All projects", "Can approve", <span key="t" className="text-ink-mute">Now</span>]}
              />
              <ListRow
                as="li"
                onClick={() => undefined}
                template="minmax(0,2.4fr) minmax(0,1fr) minmax(0,1.1fr) minmax(0,1.3fr) minmax(0,1.3fr) auto"
                leading={<Avatar name="Noah Kim" size="lg" decorative />}
                title="Noah Kim"
                subtitle="noah@kepler.example"
                columns={["Viewer", "Atlas", <StatusBadge key="p" tone="warn" variant="pill">Pending</StatusBadge>, <span key="t" className="text-ink-mute">Yesterday</span>]}
              />
            </ul>
          </Demo>
          <Demo label="static, no chevron">
            <ListRow title="Meridian" subtitle="No services" trailing="$0/mo" />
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
          illustration={
            <div className="flex h-[160px] w-[360px] items-center justify-center rounded-card bg-inset text-[12px] text-ink-faint">
              illustration slot
            </div>
          }
          title="Create your first project"
          primary={<Button variant="primary" size="lg" icon={<Plus className="h-4 w-4" />} className="min-w-[164px]">New project</Button>}
          secondary={{ label: "Explore sample projects", href: "#EmptyHero" }}
        >
          Keep your app, database and services together in one place.
        </EmptyHero>
      </Section>

      <Section name="AddressField" screens="21, 22, 23">
        <div className="grid max-w-[412px] gap-5">
          <AddressField label="Public address" value="atlas.zenith.app" href="https://atlas.zenith.app" />
          <AddressField label="Private address" value="web.atlas.internal" icon={null} />
          <AddressField
            variant="hero"
            label="Custom domain"
            value="app.example.com"
            detail={<span className="inline-flex items-center gap-2">→ atlas.zenith.app</span>}
          />
        </div>
      </Section>

      <Section name="EstimateBlock" screens="14, 19, 35b, 48, 49">
        <div className="grid max-w-[412px] gap-8">
          <EstimateBlock current="$65/mo" after="$71/mo" change="+$6/mo" note="Estimated. Example data until billing is connected." />
          <EstimateBlock current="$65/mo" after="$57/mo" afterLabel="After change" change="−$8/mo" changeTone="decrease" />
        </div>
      </Section>
    </main>
  );
}
