"use client";
import { useState } from "react";
import {
  Activity,
  ArrowRight,
  ChevronRight,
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
import { Tabs } from "@/components/ui/tabs";
import { AddressField } from "@/components/ui/address-field";
import { Avatar } from "@/components/ui/avatar";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice-card";
import { ChoiceList, ChoiceListItem } from "@/components/ui/choice-list";
import { EstimateBlock } from "@/components/ui/estimate-block";
import { IconTile } from "@/components/ui/icon-tile";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { ListRow } from "@/components/ui/list-row";
import { Panel, PanelBody, PanelFooter, PanelHeader, PanelSection } from "@/components/ui/panel";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeader } from "@/components/ui/section-header";
import { StatTile, StatTileGroup } from "@/components/ui/stat-tile";
import { StatusBadge } from "@/components/ui/status-badge";
import { Stepper } from "@/components/ui/stepper";
import { ToggleRow } from "@/components/ui/toggle-row";
import { Demo, PANEL_PLACE, PanelFrame, Section } from "./kit-parts";

function Conn({ from, fromKind, to, toKind }: { from: string; fromKind: "nextjs" | "nodejs"; to: string; toKind: "nodejs" | "postgres" }) {
  return (
    <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
      <ServiceMark kind={fromKind} size={18} /> {from}
      <ArrowRight aria-hidden="true" className="mx-1.5 h-4 w-4 text-ink-mute" />
      <ServiceMark kind={toKind} size={18} /> {to}
    </span>
  );
}

/** Gallery sections owned by worker group B. */
export function KitSectionsB() {
  const [entityOpen, setEntityOpen] = useState(true);
  const [tab, setTab] = useState("summary");
  const [size, setSize] = useState<string | null>("1");
  const [fix, setFix] = useState<string | null>("scale");
  const [domain, setDomain] = useState<string | null>("root");
  const [instances, setInstances] = useState(3);
  const [autoscale, setAutoscale] = useState(false);
  const [autodeploy, setAutodeploy] = useState(true);
  const [query, setQuery] = useState("");

  return (
    <>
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
                action={<Button variant="link">Domains <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" /></Button>}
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
                  className="pt-6"
                  title="Connections"
                  action={<Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />}>Connect</Button>}
                >
                  <KeyValueList divided>
                    <KeyValueRow
                      variant="action"
                      href="#KeyValueRow"
                      label={<Conn from="web" fromKind="nextjs" to="api" toKind="nodejs" />}
                      value=""
                    />
                    <KeyValueRow
                      variant="action"
                      href="#KeyValueRow"
                      label={<Conn from="api" fromKind="nodejs" to="Postgres" toKind="postgres" />}
                      value=""
                    />
                    <KeyValueRow
                      variant="action"
                      onClick={() => undefined}
                      icon={<GitCommitHorizontal />}
                      label={<span className="text-[15px] font-medium text-ink">Revision 2</span>}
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
                  <KeyValueList dense>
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
                  size="sm"
                  title="Public address"
                  action={<StatusBadge tone="ok" variant="soft" icon={<ShieldCheck />}>HTTPS active</StatusBadge>}
                >
                  <AddressField label="Public address" value="atlas.zenith.app" href="https://atlas.zenith.app" />
                </PanelSection>
                <PanelSection
                  size="sm"
                  title="Private network"
                  action={<Network aria-hidden="true" className="h-4 w-4 text-ink-mute" />}
                  description="Only services in this project can use this address."
                  divider
                >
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
    </>
  );
}
