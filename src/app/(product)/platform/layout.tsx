/**
 * Platform pages sit inside the product shell, which supplies the one main landmark, the
 * Settings sub-navigation (`SETTINGS_NAV`) and the scroll region. This layout only sets the
 * document column; each page renders its own header and the authenticator notice through
 * `PlatformPage`.
 */
import type { ReactNode } from "react";
import { PageLayout } from "@/components/flow/page-layout";
export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <PageLayout width="document">{children}</PageLayout>;
}
