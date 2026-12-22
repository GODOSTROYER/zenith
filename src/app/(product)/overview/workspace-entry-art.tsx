import { Folder, GitBranch, ListChecks, ShieldCheck } from "lucide-react";
import styles from "./workspace-entry.module.css";

const steps = [
  { label: "Name a project", icon: Folder },
  { label: "Choose a repository and branch", icon: GitBranch },
  { label: "Review the draft", icon: ListChecks },
  { label: "Approve deployment", icon: ShieldCheck },
] as const;

/** A repository branch, layered draft and approval signature. The real sequence is the list below. */
function DraftStack() {
  return <svg className={styles.stack} viewBox="0 0 328 100" aria-hidden="true" focusable="false" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <g className={styles.wire} strokeWidth="1.6">
      <path d="M17 58h16c13 0 14-19 29-19h24M34 58h38c10 0 14-3 22-8"/>
      <circle cx="12" cy="58" r="4"/><circle cx="91" cy="39" r="3"/>
      <path d="M216 49h20c15 0 17 16 31 16h15"/>
    </g>
    <g className={styles.paper} strokeWidth="1.45">
      <path d="m95 61 56-35 74 20-56 38z"/>
      <path d="m95 54 56-35 74 20-56 38z"/>
      <path d="m95 47 56-35 74 20-56 38z"/>
    </g>
    <g className={styles.draftInk} strokeWidth="2">
      <path d="m122 42 25 7m-18-12 43 12m-34-17 33 9"/>
    </g>
    <g className={styles.seal} strokeWidth="1.7">
      <path d="m294 51 11 4v7c0 7-4 12-11 16-7-4-11-9-11-16v-7z"/>
      <path d="m289 63 4 4 7-8"/>
    </g>
  </svg>;
}

/** A static explanation, not current progress, a provider read, or another control. */
export function WorkspaceEntryArt({ repository = false }: { repository?: boolean }) {
  if (!repository) return null;
  return <div className={styles.artboard} data-workspace-entry-path="">
    <DraftStack/>
    <div aria-hidden="true" className={styles.legend}><span/>From GitHub to deployment</div>
    <ol role="list" aria-label="Steps from GitHub to deployment" className={styles.flow}>
      {steps.map(({label,icon:Icon}, i)=><li key={label} className={styles.step}>
        <span aria-hidden="true" className={styles.number}>{String(i + 1).padStart(2, "0")}</span>
        <span className={styles.stepName}>{label}</span>
        <Icon aria-hidden="true" focusable="false" className={styles.stepIcon} />
      </li>)}
    </ol>
  </div>;
}
