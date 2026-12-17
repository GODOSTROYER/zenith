"use client";
import { useState } from "react";
import { Check, ExternalLink, FolderPlus, GitBranch, LineChart, List, Plus, Search, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Meter } from "@/components/ui/meter";
import { MenuItem, MenuNote, Popover } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Sparkline } from "@/components/ui/sparkline";
import { StatusDot } from "@/components/ui/status-dot";
import { Table } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToastProvider, useToasts } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { Demo, Section } from "./kit-parts";

const VIEWS = ["Canvas", "Overview", "Deploys", "Logs", "Metrics"].map((v) => ({ value: v.toLowerCase(), label: v }));

interface ServiceRow {
  name: string;
  address: string;
  status: "ok" | "warn";
  word: string;
  instances: number;
  cost: string;
}

const SERVICES: ServiceRow[] = [
  { name: "web", address: "atlas.zenith.app", status: "ok", word: "Online", instances: 2, cost: "$12" },
  { name: "api", address: "api.atlas.app", status: "warn", word: "Slow", instances: 3, cost: "$24" },
  { name: "worker", address: "src/worker", status: "ok", word: "Online", instances: 1, cost: "$5" },
];

const TREND = [4, 5, 4.5, 6, 5.5, 7, 6.5, 8, 7.5, 9, 10, 9.5, 11];

function ButtonsDemo() {
  return (
    <div className="grid gap-8">
      <Demo label="variants (md) — top bar, page header, 03 form">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" icon={<Plus className="h-4 w-4" aria-hidden="true" />}>Add service</Button>
          <Button variant="quiet" icon={<UserPlus className="h-4 w-4" aria-hidden="true" />}>Share</Button>
          <Button variant="quiet" icon={<Users className="h-4 w-4" aria-hidden="true" />}>Team access</Button>
          <Button variant="soft">Suggest a name</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="danger">Delete project</Button>
          <Button variant="link" arrow>View log entry</Button>
        </div>
      </Demo>
      <Demo label="sizes sm / md / lg">
        <div className="flex flex-wrap items-center gap-3">
          {(["sm", "md", "lg"] as const).map((size) => (
            <Button key={size} size={size} variant="primary" icon={<Plus className="h-4 w-4" aria-hidden="true" />}>Add service</Button>
          ))}
          {(["sm", "md", "lg"] as const).map((size) => (
            <Button key={`q-${size}`} size={size} variant="quiet">View logs</Button>
          ))}
        </div>
      </Demo>
      <Demo label="states — disabled (with reason), busy, block">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled disabledReason="Name the project first." icon={<Plus className="h-4 w-4" aria-hidden="true" />}>Create project</Button>
          <Button variant="quiet" disabled disabledReason="Nothing to restore.">Restore revision</Button>
          <Button variant="primary" busy>Deploying</Button>
          <div className="w-[240px]"><Button variant="quiet" block icon={<List className="h-4 w-4" aria-hidden="true" />}>View logs</Button></div>
        </div>
      </Demo>
    </div>
  );
}

function TabsDemo() {
  const [tab, setTab] = useState("summary");
  const [ink, setInk] = useState("usage");
  return (
    <div className="grid gap-8">
      <Demo label="accent, spread — service panel (11)" className="max-w-[420px]">
        <Tabs
          spread
          value={tab}
          onChange={setTab}
          items={["Summary", "Configuration", "Variables", "Scaling"].map((t) => ({ value: t.toLowerCase(), label: t }))}
        />
      </Demo>
      <Demo label="ink — workspace tabs, legacy screens">
        <Tabs
          variant="ink"
          value={ink}
          onChange={setInk}
          items={[
            { value: "projects", label: "Projects" },
            { value: "usage", label: "Usage", badge: 3 },
            { value: "settings", label: "Settings" },
            { value: "audit", label: "Audit", disabled: true, disabledReason: "Owners only." },
          ]}
        />
      </Demo>
    </div>
  );
}

function SegmentsDemo() {
  const [view, setView] = useState("overview");
  const [plain, setPlain] = useState("1h");
  const [raised, setRaised] = useState("variables");
  const [block, setBlock] = useState("developer");
  return (
    <div className="grid gap-8">
      <Demo label="tinted, lg — project view tabs (05, 07)">
        <SegmentedControl appearance="tinted" size="lg" label="View" options={VIEWS} value={view} onChange={setView} />
      </Demo>
      <Demo label="outline (default) — ranges, filters (09, 10)">
        <SegmentedControl
          size="sm"
          label="Range"
          options={["1h", "6h", "24h", "7d"].map((v) => ({ value: v, label: v }))}
          value={plain}
          onChange={setPlain}
        />
      </Demo>
      <Demo label="raised — variables / secrets (18)">
        <SegmentedControl
          appearance="raised"
          label="Kind"
          options={[{ value: "variables", label: "Variables" }, { value: "secrets", label: "Secrets" }]}
          value={raised}
          onChange={setRaised}
        />
      </Demo>
      <Demo label="tinted, block — role picker (31)" className="max-w-[460px]">
        <SegmentedControl
          appearance="tinted"
          block
          label="Role"
          options={["Admin", "Developer", "Viewer"].map((v) => ({ value: v.toLowerCase(), label: v }))}
          value={block}
          onChange={setBlock}
        />
      </Demo>
    </div>
  );
}

function FormsDemo() {
  const [name, setName] = useState("");
  const [region, setRegion] = useState("us-east-1");
  const [notes, setNotes] = useState("");
  const [check, setCheck] = useState(true);
  const [check2, setCheck2] = useState(false);
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <div className="grid max-w-[480px] gap-5">
        <Field label="Project name">
          <Input placeholder="Enter a project name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email addresses" help="Separate several with commas.">
          <Input prefix={<Search className="h-4 w-4" aria-hidden="true" />} placeholder="name@company.com" />
        </Field>
        <Field label="Port" error="Use a port between 1 and 65535.">
          <Input mono defaultValue="70000" />
        </Field>
        <Field label="Disabled">
          <Input disabled defaultValue="atlas" />
        </Field>
      </div>
      <div className="grid max-w-[480px] content-start gap-5">
        <Field label="Region">
          <Select
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            options={[
              { value: "us-east-1", label: "US East (N. Virginia)" },
              { value: "eu-west-1", label: "EU (Ireland)" },
              { value: "ap-south-1", label: "Asia Pacific (Mumbai)", disabled: true },
            ]}
          />
        </Field>
        <Field label="Message" hint="optional">
          <Textarea rows={3} placeholder="Add a note for your teammates" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Checkbox checked={check} onChange={setCheck} label="Require approval for production" help="Owners and admins approve." />
        <Checkbox checked={check2} onChange={setCheck2} label="Send an email" />
        <Checkbox checked={false} onChange={() => {}} disabled disabledReason="Owners only." label="Transfer ownership" />
      </div>
    </div>
  );
}

function ChipsDemo() {
  return (
    <div className="grid gap-8">
      <Demo label="chip tones">
        <div className="flex flex-wrap items-center gap-2">
          <Chip>Preview</Chip>
          <Chip tone="ok" icon={<StatusDot status="ok" />}>Live</Chip>
          <Chip tone="warn">Planned</Chip>
          <Chip tone="err">Failed</Chip>
          <Chip tone="info">Available</Chip>
          <Chip tone="signal">Proposed</Chip>
          <Chip tone="prod">Production</Chip>
        </div>
      </Demo>
      <div className="grid gap-4 lg:grid-cols-2">
        <Callout tone="info" title="Simulated">Sandbox health and logs are example data.</Callout>
        <Callout tone="ok" title="Startup warning cleared">The API cache warmed up in one second.</Callout>
        <Callout tone="warn" title="Slow responses" actions={<Button size="sm" variant="quiet">View metrics</Button>}>
          p95 latency is above 1 s for the api service.
        </Callout>
        <Callout tone="err" title="Build failed">npm ci exited with code 1.</Callout>
      </div>
    </div>
  );
}

function CardsDemo() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card
        title="Latest deployment"
        subtitle="Revision 2 · 16 min ago"
        actions={<Button size="sm" variant="link" arrow>Details</Button>}
        footer="Scaled api from 1 to 3 instances."
      >
        <div className="grid gap-4">
          <Meter label="CPU" hint="94%" value={94} />
          <Meter label="Memory" hint="430 MiB of 1 GiB" value={42} />
          <Meter label="Build minutes" hint="12 of 100" value={12} tone="ok" />
        </div>
      </Card>
      <Card title="Production" prod subtitle="Changes need approval">
        <div className="flex flex-wrap items-end gap-6">
          <div>
            <p className="text-[13px] text-ink-mute">API requests / s</p>
            <p className="tnum mt-1 text-[24px] font-semibold">1,800</p>
          </div>
          <Sparkline points={TREND} width={132} height={40} label="requests trend" />
          <Sparkline points={TREND.map((v, i) => (i > 9 ? v * 2 : v))} width={132} height={40} fill={false} label="latency trend" />
        </div>
      </Card>
    </div>
  );
}

function TableDemo() {
  const [selected, setSelected] = useState("api");
  return (
    <Table<ServiceRow>
      caption="Services"
      captionVisible
      rows={SERVICES}
      rowKey={(r) => r.name}
      selectedKey={selected}
      onSelectRow={(r) => setSelected(r.name)}
      columns={[
        {
          key: "name",
          header: "Service",
          sortable: true,
          sortValue: (r) => r.name,
          render: (r) => (
            <div>
              <p className="font-medium text-ink">{r.name}</p>
              <p className="text-[13px] text-ink-mute">{r.address}</p>
            </div>
          ),
        },
        {
          key: "status",
          header: "Status",
          render: (r) => (
            <span className="inline-flex items-center gap-2">
              <StatusDot status={r.status} />
              <span className={r.status === "warn" ? "text-warn" : "text-ink"}>{r.word}</span>
            </span>
          ),
        },
        { key: "instances", header: "Instances", align: "right", sortable: true, sortValue: (r) => r.instances, render: (r) => <span className="tnum">{r.instances}</span> },
        { key: "cost", header: "Monthly cost", align: "right", render: (r) => <span className="tnum">{r.cost}</span> },
      ]}
    />
  );
}

function PopoverDemo() {
  const [open, setOpen] = useState(false);
  const [env, setEnv] = useState("production");
  return (
    <div className="flex flex-wrap items-start gap-10">
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        label="Environment"
        role="menu"
        width={280}
        trigger={
          <Button variant="soft" onClick={() => setOpen((v) => !v)} icon={<StatusDot status="ok" />}>
            Production
          </Button>
        }
      >
        <MenuNote>Atlas · 3 environments</MenuNote>
        {["production", "staging", "preview"].map((e) => (
          <MenuItem key={e} checked={env === e} onClick={() => { setEnv(e); setOpen(false); }} hint={e === "production" ? "$65/mo" : "$24/mo"}>
            {e[0].toUpperCase() + e.slice(1)}
          </MenuItem>
        ))}
        <MenuItem icon={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => setOpen(false)}>Create environment</MenuItem>
        <MenuItem disabled disabledReason="Owners only." icon={<GitBranch className="h-4 w-4" aria-hidden="true" />}>Promote</MenuItem>
      </Popover>
      {/* A static copy of the open menu so screenshots show the rows without a click. */}
      <div role="presentation" className="w-[280px] rounded-card border border-control-line bg-bg2 py-1 shadow-overlay">
        <MenuNote>Atlas · 3 environments</MenuNote>
        <MenuItem checked hint={<Check className="h-4 w-4 text-signal-text" aria-label="current" />} description="Zenith · 5 services · $65/mo">Production</MenuItem>
        <MenuItem checked={false} hint="$24/mo" className="bg-inset">Staging (hover)</MenuItem>
        <MenuItem checked={false} hint="$13/mo">Preview</MenuItem>
        <MenuItem icon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}>Create environment</MenuItem>
      </div>
      <div className="flex items-center gap-4 pt-10">
        <Tooltip label="Opens in a new tab">
          <Button variant="quiet" icon={<ExternalLink className="h-4 w-4" aria-hidden="true" />}>atlas.zenith.app</Button>
        </Tooltip>
        <span className="text-[12.5px] text-ink-faint">hover for the tooltip</span>
      </div>
    </div>
  );
}

function ToastButtons() {
  const { push } = useToasts();
  return (
    <div className="flex flex-wrap gap-3">
      <Button variant="quiet" icon={<LineChart className="h-4 w-4" aria-hidden="true" />} onClick={() => push({ title: "Deployed revision 2", body: "api is serving 3 instances.", kind: "ok" })}>
        Success toast
      </Button>
      <Button variant="quiet" onClick={() => push({ title: "Build failed", body: "npm ci exited with code 1.", kind: "err", action: { label: "View logs", onClick: () => {} } })}>
        Error toast
      </Button>
    </div>
  );
}

/** Gallery sections for the restyled existing primitives (worker group A). */
export function KitSectionsA() {
  return (
    <>
      <Section name="Button" screens="03, 05, 07, 08, 11 (every top bar and page header)">
        <ButtonsDemo />
      </Section>
      <Section name="Tabs" screens="06, 11">
        <TabsDemo />
      </Section>
      <Section name="SegmentedControl" screens="05, 07, 09, 10, 18, 31">
        <SegmentsDemo />
      </Section>
      <Section name="Inputs" screens="03, 22, 31">
        <FormsDemo />
      </Section>
      <Section name="Chip and Callout" screens="07, 08, 24">
        <ChipsDemo />
      </Section>
      <Section name="Card, Meter, Sparkline" screens="07, 08, 11">
        <CardsDemo />
      </Section>
      <Section name="Table" screens="06, 07, 30, 44">
        <TableDemo />
      </Section>
      <Section name="Popover and Tooltip" screens="24">
        <PopoverDemo />
      </Section>
      <Section name="Toast" screens="—">
        <ToastProvider>
          <ToastButtons />
        </ToastProvider>
      </Section>
    </>
  );
}
