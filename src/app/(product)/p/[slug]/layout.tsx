"use client";
import { use, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ErrorBoundary } from "@/components/shell/error-boundary";
import { ProjectProvider } from "@/components/shell/project-context";
import { ProjectFrame } from "@/components/shell/project-frame";
import { ProjectReadRecovery, RecoveredProjectFocus } from "@/components/shell/project-read-recovery";

export default function ProjectLayout({ children, params }: { children:ReactNode; params:Promise<{slug:string}> }) {
  const {slug}=use(params);
  const pathname=usePathname()??"";
  const settingsEntry=/^\/p\/[^/]+\/settings\/?$/.test(pathname);
  return <ProjectAdmission key={slug} slug={slug} settingsEntry={settingsEntry}>{children}</ProjectAdmission>;
}
function ProjectAdmission({slug, settingsEntry,children}:{slug:string;settingsEntry:boolean;children:ReactNode}){
  const requested=useRef(false);
  return <ProjectProvider slug={slug} settingsEntry={settingsEntry} fallback={state=>
    <ProjectReadRecovery key={state.source} state={state} onRetry={()=>{requested.current=settingsEntry;}}/>
  }>
    <ProjectFrame>
      <ErrorBoundary what="This project view">{settingsEntry ? <RecoveredProjectFocus wasRequested={requested}>{children}</RecoveredProjectFocus>:children}</ErrorBoundary>
    </ProjectFrame>
  </ProjectProvider>;
}
