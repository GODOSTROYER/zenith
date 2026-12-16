import type { ReactNode } from "react";
import { FolderPlus, GitBranch, History, Wallet } from "lucide-react";
import { BackLink } from "@/components/flow/back-link";
import { DetailCard } from "@/components/flow/detail-card";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { StatusCard } from "@/components/flow/status-card";
import { ServiceMark } from "@/components/marks/service-mark";
import { PageHeader } from "@/components/screens/page-header";
import { Button } from "@/components/ui/button";
import { EstimateBlock } from "@/components/ui/estimate-block";
import { IconTile } from "@/components/ui/icon-tile";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { StatusBadge } from "@/components/ui/status-badge";
import { Demo, Section } from "./kit-parts";

/** A bordered box standing in for the page area below the shell's chrome. */
function PageArea({ children, height }: { children: ReactNode; height?: number }) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-bg0" style={height ? { height } : undefined}>
      {children}
    </div>
  );
}

/**
 * The page-level layouts of `src/components/flow` and the domain-aware
 * `PageHeader` (`src/components/screens/page-header.tsx`), with realistic content.
 */
export function KitFlow() {
  return (
    <Section name="Flow" screens="03, 04, 04b, 04c–04e, 08, 30, 33, 42, 43, 48, 50" wide>
      <div className="grid max-w-[1180px] gap-12">
        <Demo label="BackLink">
          <div className="flex flex-wrap gap-8">
            <BackLink href="#Flow" label="Projects" />
            <BackLink href="#Flow" label="Settings" />
          </div>
        </Demo>

        <Demo label="FocusedFlow · narrow, start, plain (03 New project)">
          <PageArea>
            <FocusedFlow
              width="narrow"
              align="start"
              illustration={<IconTile tone="signal" size={40}><FolderPlus /></IconTile>}
              title="New project"
              subtitle="You can add services after you create the project."
              footer={
                <FlowActions
                  layout="spread"
                  secondary={<Button variant="quiet">Cancel</Button>}
                  primary={
                    <Button variant="primary" disabled disabledReason="Enter a project name first">
                      Create project
                    </Button>
                  }
                />
              }
            >
              <label className="block text-[14px] font-medium text-ink" htmlFor="kit-flow-name">
                Project name
              </label>
              <input
                id="kit-flow-name"
                placeholder="Enter a project name"
                className="mt-2 h-11 w-full rounded-ctl border border-control-line bg-bg2 px-3 text-[14px] text-ink placeholder:text-ink-faint"
              />
            </FocusedFlow>
          </PageArea>
        </Demo>

        <Demo label="FocusedFlow · wide, centre, dots, back + top actions (04b Review changes)">
          <PageArea>
            <FocusedFlow
              ground="dots"
              back={{ href: "#Flow", label: "Projects" }}
              topActions={
                <Button variant="ghost" size="sm">
                  Explain
                </Button>
              }
              title="Review changes"
              subtitle="First deployment to Production"
              footer={
                <FlowActions
                  secondary={<Button variant="quiet" size="lg">Edit draft</Button>}
                  primary={<Button variant="primary" size="lg">Deploy service</Button>}
                />
              }
            >
              <DetailCard
                icon={<ServiceMark kind="github" size={24} />}
                title="Web service"
                trailing={<span className="text-signal-text">+$8/mo est.</span>}
                footer={
                  <Button variant="link" arrow>
                    View infrastructure plan
                  </Button>
                }
              >
                <KeyValueList>
                  <KeyValueRow label="Project" value="Meridian" />
                  <KeyValueRow label="Source" value="GitHub repository" />
                  <KeyValueRow label="Region" value="us-east-1" mono />
                </KeyValueList>
                <EstimateBlock className="mt-4" current="$0/mo" after="$8/mo" change="+$8/mo" note="Estimated." />
              </DetailCard>
            </FocusedFlow>
          </PageArea>
        </Demo>

        <Demo label="FocusedFlow · placement centre + StatusCard (04c deploying, 04d live, 04e stopped)">
          <PageArea>
            <FocusedFlow ground="dots" placement="center" title="Deploying service" subtitle="Checking your service before it goes live.">
              <StatusCard
                mark={<ServiceMark kind="github" size={26} />}
                title="Web service"
                source="GitHub repository"
                status={<StatusBadge tone="running">Deploying</StatusBadge>}
                price="$8/mo est."
              />
              <p className="mt-6 text-center text-[14px] text-ink-mute">Revision 1 · Production</p>
            </FocusedFlow>
          </PageArea>
        </Demo>

        <Demo label="StatusCard · live (04d), stopped (04e)">
          <div className="flex flex-wrap gap-6">
            <StatusCard
              className="mx-0"
              mark={<ServiceMark kind="github" size={26} />}
              title="Web service"
              source="GitHub repository"
              status={<StatusBadge tone="ok">Online</StatusBadge>}
              price="$8/mo est."
            />
            <StatusCard
              className="mx-0"
              mark={<ServiceMark kind="github" size={26} />}
              title="Web service"
              source="GitHub repository"
              status={<StatusBadge tone="err">Stopped</StatusBadge>}
              price="$0/mo est."
            />
          </div>
        </Demo>

        <Demo label="PageLayout document + PageHeader + TwoColumn + DetailCard (30, 48, 50)">
          <PageArea>
            <PageLayout width="document">
              <PageHeader
                back={{ href: "#Flow", label: "Deploys" }}
                secondaryActions={
                  <Button variant="quiet" size="sm" icon={<History className="h-4 w-4" />}>
                    Audit log
                  </Button>
                }
                title="Revision 3"
                status={
                  <StatusBadge variant="pill" tone="err">
                    Stopped
                  </StatusBadge>
                }
                meta={["Production", "Add object storage", "16 min ago"]}
                actions={
                  <>
                    <Button variant="quiet">View logs</Button>
                    <Button variant="primary">Roll back</Button>
                  </>
                }
              />
              <TwoColumn
                asideLabel="Release details"
                main={
                  <DetailCard title="What changed" headingLevel="h2" divided={false}>
                    <p className="text-[14px] leading-6 text-ink-mute">
                      Added object storage and connected it to api. Health checks timed out after 30 seconds, so traffic
                      stayed on revision 2.
                    </p>
                  </DetailCard>
                }
                aside={
                  <div className="grid gap-6">
                    <DetailCard icon={<GitBranch className="h-[18px] w-[18px]" />} title="Release details" divided={false}>
                      <KeyValueList>
                        <KeyValueRow label="Branch" value="main" mono />
                        <KeyValueRow label="Commit" value="a1b2c3d" mono />
                        <KeyValueRow label="Started by" value="Maya Chen" />
                      </KeyValueList>
                    </DetailCard>
                    <DetailCard
                      tone="inset"
                      icon={<Wallet className="h-[18px] w-[18px]" />}
                      title="Monthly estimate"
                      trailing="$71/mo"
                      divided={false}
                    >
                      <p className="text-[13px] text-ink-mute">Estimated. Example data until billing is connected.</p>
                    </DetailCard>
                  </div>
                }
              />
            </PageLayout>
          </PageArea>
        </Demo>

        <Demo label="PageHeader · meta with “/” (08), no back link">
          <PageArea>
            <PageLayout width="view">
              <PageHeader
                title="Deploys"
                metaSeparator="/"
                meta={["Production", "2 successful deployments"]}
                actions={<Button variant="quiet">Compare revisions</Button>}
              />
            </PageLayout>
          </PageArea>
        </Demo>
      </div>
    </Section>
  );
}
