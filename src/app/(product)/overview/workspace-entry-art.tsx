import { ArrowRight, Cloud, GitBranch, Workflow } from "lucide-react";
import { StarterStackIllustration } from "@/components/marks/starter-stack";
import styles from "./workspace-entry.module.css";

/** An illustration, not the state of a deployment. The visible action lives in the hero. */
export function WorkspaceEntryArt({ repository = false }: { repository?: boolean }) {
  return <div className={styles.artboard} aria-hidden="true">
    <div className={styles.plot}>
      <span className={styles.sight} /><span className={styles.sight} />
      <span className={styles.sight} /><span className={styles.sight} />
      <StarterStackIllustration size="lg" />
    </div>
    {repository && <div className={styles.flow}>
      <span><GitBranch />Repository</span><ArrowRight />
      <span><Workflow />Plan</span><ArrowRight />
      <span><Cloud />Deploy</span>
    </div>}
  </div>;
}
