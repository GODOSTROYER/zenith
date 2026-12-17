"use client";
/**
 * Share project (sheet "project-sharing-header-and-invitations"; workspace map
 * "Sheet — Share project"). A 460px popover anchored under the Share button
 * on desktop, a full-screen sheet on phones.
 *
 * - `ShareProjectSheet` is controlled: the chrome passes `open` / `onClose` and,
 *   to anchor the popover, the Share button as `trigger`. Without a trigger it
 *   opens as a side sheet at every width.
 * - `ShareProjectButton` is the trigger-ready variant: the Share button and its
 *   sheet, with the open state kept here.
 *
 * Hiding Share on `/projects/new` (map open question 9) is the chrome's call.
 */
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Popover } from "@/components/ui/popover";
import { ShareProjectBody, type ShareProjectRef } from "./share-project-body";

export type { ShareProjectRef };

const PHONE = "(max-width: 639.98px)";

function subscribe(change: () => void) {
  const query = window.matchMedia?.(PHONE);
  query?.addEventListener("change", change);
  return () => query?.removeEventListener("change", change);
}

/** True below the `sm` breakpoint, where the sheet goes full screen. */
function usePhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(PHONE).matches ?? false,
    () => false
  );
}

export interface ShareProjectSheetProps {
  project: ShareProjectRef;
  open: boolean;
  onClose: () => void;
  /** the Share button; the popover anchors to it on desktop */
  trigger?: ReactNode;
}

function PhoneSheet({ project, open, onClose }: Omit<ShareProjectSheetProps, "trigger">) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={440}
      title={
        <span className="flex items-center gap-2.5">
          <UserPlus className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          Share project
        </span>
      }
    >
      <ShareProjectBody project={project} onClose={onClose} showHeader={false} />
    </Drawer>
  );
}

export function ShareProjectSheet({ project, open, onClose, trigger }: ShareProjectSheetProps) {
  const phone = usePhone();
  if (!trigger || phone) {
    return (
      <>
        {trigger}
        <PhoneSheet project={project} open={open} onClose={onClose} />
      </>
    );
  }
  return (
    <Popover open={open} onClose={onClose} trigger={trigger} label="Share project" role="dialog" align="end" width={460} className="!py-0">
      <ShareProjectBody project={project} onClose={onClose} />
    </Popover>
  );
}

/** The Share button and its sheet, ready to drop into the project top bar. */
export function ShareProjectButton({ project, className }: { project: ShareProjectRef; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <ShareProjectSheet
      project={project}
      open={open}
      onClose={() => setOpen(false)}
      trigger={
        <Button
          variant="quiet"
          className={className}
          data-tour="share"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          Share
        </Button>
      }
    />
  );
}
