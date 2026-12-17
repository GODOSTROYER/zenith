import type { ReactNode } from "react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { PROVIDER_MARK_KINDS, PROVIDER_MARK_NAME, ProviderMark } from "@/components/marks/provider-mark";
import { SERVICE_MARK_KINDS, SERVICE_MARK_NAME, ServiceMark } from "@/components/marks/service-mark";
import { StarterStackIllustration } from "@/components/marks/starter-stack";
import { ZenithMark } from "@/components/marks/zenith-mark";
import { Button } from "@/components/ui/button";
import { Demo, Section } from "./kit-parts";

const SIZES = [16, 20, 24, 40] as const;

function MarkRow({ name, children }: { name: string; children: (size: number) => ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col items-center gap-2.5 rounded-card border border-line px-2 py-3">
      <span className="flex h-10 items-end gap-3">
        {SIZES.map((size) => (
          <span key={size} className="inline-flex items-end">
            {children(size)}
          </span>
        ))}
      </span>
      <span className="max-w-full truncate text-[12.5px] text-ink-mute">{name}</span>
    </li>
  );
}

/** Every mark at 16 / 20 / 24 / 40px (brand sheet, 01, 03, 05, 11, 12, 54). */
export function KitMarks() {
  return (
    <Section name="Marks" screens="sheet brand-services-tools, 01, 02, 03, 05, 11, 12, 54">
      <div className="grid gap-10">
        <Demo label="ServiceMark · 16 / 20 / 24 / 40">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {SERVICE_MARK_KINDS.map((kind) => (
              <MarkRow key={kind} name={SERVICE_MARK_NAME[kind]}>
                {(size) => <ServiceMark kind={kind} size={size} />}
              </MarkRow>
            ))}
          </ul>
        </Demo>
        <Demo label="ProviderMark · 16 / 20 / 24 / 40">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {PROVIDER_MARK_KINDS.map((kind) => (
              <MarkRow key={kind} name={PROVIDER_MARK_NAME[kind]}>
                {(size) => <ProviderMark provider={kind} size={size} />}
              </MarkRow>
            ))}
          </ul>
        </Demo>
        <div className="grid gap-10 md:grid-cols-[auto_auto_1fr]">
          <Demo label="GimbalMark · ZenithMark">
            <ul className="grid grid-cols-2 gap-3">
              <MarkRow name="Gimbal">{(size) => <GimbalMark size={size} />}</MarkRow>
              <MarkRow name="Zenith">{(size) => <ZenithMark size={size} />}</MarkRow>
            </ul>
          </Demo>
          <Demo label="Ask Gimbal (top bar, 01, 05)">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="quiet" icon={<GimbalMark size={26} className="-my-1" />}>
                Ask Gimbal
              </Button>
              <Button variant="quiet" size="sm" icon={<GimbalMark size={22} className="-my-1" />}>
                Ask Gimbal
              </Button>
            </div>
          </Demo>
        </div>
        <Demo label="StarterStackIllustration · lg (02, 04) · sm (01 Meridian)">
          <div className="flex flex-wrap items-end gap-10">
            <div className="rounded-card bg-canvas p-4">
              <StarterStackIllustration size="lg" />
            </div>
            <div className="rounded-card bg-canvas p-4">
              <StarterStackIllustration size="sm" />
            </div>
            <div className="rounded-card border border-line p-4">
              <StarterStackIllustration size="sm" ground={false} />
            </div>
          </div>
        </Demo>
      </div>
    </Section>
  );
}
