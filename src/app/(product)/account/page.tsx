"use client";
/**
 * Account — the screen for the things that are yours rather than the
 * workspace's.
 *
 * Settings → Team & access answers "who may do what here". This answers "who am I,
 * how do I get in, and how do I leave". Nothing on this page is role-gated:
 * every one of these is something a viewer may do to their own account, and
 * deletion is refused until workspace ownership and administration can continue.
 */
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { SectionNavigation } from "@/components/screens/section-navigation";
import { useShell } from "@/components/shell/shell-context";
import { Card } from "@/components/ui/card";
import { DOCUMENT_SCROLL_COLUMN, LINK_BUTTON_QUIET, TEXT_LINK } from "./account-styles";
import { DisplayNameCard, EmailCard, PasswordCard } from "./account-profile";
import { IdentitiesCard } from "./account-identities";
import { ExportCard, SessionsCard } from "./account-sessions";
import { ApiKeysCard } from "./account-api-keys";
import { DeleteAccountCard, ownershipBlock, soleAdminBlock } from "./account-delete";

const SECTIONS = [
  { id: "profile", label: "Profile" },
  { id: "sign-in", label: "Sign-in" },
  { id: "sessions", label: "Sessions" },
  { id: "api-keys", label: "API keys" },
  { id: "data", label: "Your data" },
  { id: "danger", label: "Danger zone" },
];

export default function AccountPage() {
  const { boot, loading, refresh } = useShell();

  if (!boot && loading)
    return (
      <div className="h-full overflow-y-auto">
        <PageLayout width="document">
          <div className="space-y-3" role="status" aria-label="Loading your account">
            <Skeleton height={32} width="30%" />
            <Skeleton height={16} width="45%" />
            <Skeleton height={220} />
          </div>
        </PageLayout>
      </div>
    );

  // Auth off is local demo mode: one local user who is in every workspace and
  // has no account anywhere to change. Saying that is more use than rendering
  // five controls that would all fail.
  if (!boot?.auth.configured || !boot.user)
    return (
      <div className="h-full overflow-y-auto">
        <PageLayout width="document">
          <PageHeader title="Account" meta="Your sign-in, your sessions and your data." />
          <Card title="This server has no accounts">
            <p className="max-w-[70ch] text-[14px] leading-relaxed text-ink-mute">
              Zenith is running in local demo mode: one local user, in every workspace, with nothing
              to sign in to. Set <span className="font-mono text-[13px] text-ink">NEXT_PUBLIC_SUPABASE_URL</span>{" "}
              and the publishable key to turn authentication on, and this screen becomes your account.
            </p>
          </Card>
        </PageLayout>
      </div>
    );

  const user = boot.user;
  // Only the current workspace has ownership and member details in the shell.
  // `/api/account` re-checks every workspace; its refusal is authoritative.
  const here = boot.members.filter((m) => m.role === "admin");
  const deletionBlock =
    boot.workspace.ownerId === user.id
      ? ownershipBlock(boot.workspace.name)
      : boot.role === "admin" && here.length === 1 && here[0]?.id === user.id
        ? soleAdminBlock(boot.workspace.name)
        : undefined;

  // The section navigation tracks the section being read with its parent as
  // the scroll root, so the scroll column is its parent: same width and
  // gutters as `PageLayout width="document"`, drawn on the scrolling element.
  return (
    <div className={DOCUMENT_SCROLL_COLUMN}>
      <PageHeader
        title="Account"
        meta="Your name, how you sign in, where you are signed in, and what happens if you leave."
      />

      <SectionNavigation sections={SECTIONS} label="Sections of your account" />

      <div className="space-y-10">
        <section id="profile" tabIndex={-1} className="space-y-4">
          <DisplayNameCard currentName={user.name} onSaved={refresh} />
        </section>

        <section id="sign-in" tabIndex={-1} className="space-y-4">
          <EmailCard currentEmail={user.email} />
          <PasswordCard email={user.email} />
          <IdentitiesCard />
          <Card
            title="Authenticator verification"
            subtitle="Approve changes and manage privileged workspace controls with a verified authenticator."
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <Link href="/account/mfa/enrol" className={LINK_BUTTON_QUIET}>
                <ShieldCheck aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                Set up an authenticator
              </Link>
              <Link href="/account/mfa/challenge" className={TEXT_LINK}>
                Verify your authenticator
              </Link>
            </div>
          </Card>
        </section>

        <section id="sessions" tabIndex={-1} className="space-y-4">
          <SessionsCard />
        </section>

        <section id="api-keys" tabIndex={-1} className="space-y-4">
          <ApiKeysCard key={boot.workspace.id} />
        </section>

        <section id="data" tabIndex={-1} className="space-y-4">
          <ExportCard />
        </section>

        <section id="danger" tabIndex={-1} className="space-y-4">
          <DeleteAccountCard
            email={user.email}
            workspaceCount={boot.workspaces.length || 1}
            blocked={deletionBlock}
          />
        </section>
      </div>
    </div>
  );
}
