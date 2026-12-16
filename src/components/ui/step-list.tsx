import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { Check, CircleCheck, CircleDashed, CircleX, Minus, X } from "lucide-react";
import { cx } from "@/lib/format";

export type StepState = "done" | "active" | "pending" | "failed" | "skipped";
export type StepListVariant = "numbered" | "check" | "checklist";

const STATE_WORD: Record<StepState, string> = {
  done: "Done",
  active: "In progress",
  pending: "Waiting",
  failed: "Failed",
  skipped: "Skipped",
};

export interface StepProps {
  state: StepState;
  /** "Build" */
  title: ReactNode;
  /** "Prepare the release" */
  description?: ReactNode;
  /**
   * trailing meta: a duration ("4s") or a word. Defaults to "In progress" /
   * "Waiting" on the numbered variant for active / pending steps.
   */
  meta?: ReactNode;
  /** extra content under the description (an error excerpt, a log link) */
  children?: ReactNode;
  /** @internal set by StepList */
  index?: number;
  /** @internal set by StepList */
  variant?: StepListVariant;
  /** @internal set by StepList */
  last?: boolean;
  /** @internal set by StepList: whether the step after this one has started */
  nextStarted?: boolean;
}

export interface StepListProps {
  /** `Step`s, in order */
  children: ReactNode;
  /**
   * `numbered` — numbered circles, done steps ticked, "In progress"/"Waiting" shown by default (15, 15b);
   * `check` — the same markers without default meta words, for finished runs with durations (16);
   * `checklist` — ruled rows with ✓ / spinner / pending and a trailing word (23, 39, 40).
   */
  variant?: StepListVariant;
  /** the thin segmented progress bar above the steps (15) */
  progress?: boolean;
  /** accessible name: "Deployment steps" */
  label?: string;
  className?: string;
}

/** Fraction of each segment filled for the progress header: done 1, active ½, else 0. */
export function segmentFill(state: StepState): number {
  return state === "done" || state === "skipped" ? 1 : state === "active" ? 0.5 : state === "failed" ? 1 : 0;
}

/** Vertical steps with state, description and trailing meta (15, 16, 23, 39, 40). */
export function StepList({ children, variant = "numbered", progress = false, label, className }: StepListProps) {
  const steps = Children.toArray(children).filter(isValidElement) as ReactElement<StepProps>[];
  const started = (s?: ReactElement<StepProps>) => Boolean(s && s.props.state !== "pending");
  return (
    <div className={cx("min-w-0", className)}>
      {progress && (
        <div aria-hidden="true" className="mb-8 flex gap-1.5">
          {steps.map((s, i) => (
            <span key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-line">
              <span
                className={cx(
                  "block h-full rounded-full transition-[width] duration-[var(--dur-slow)]",
                  { failed: "bg-err", active: "bg-signal", skipped: "bg-line-strong", done: "bg-ok", pending: "" }[s.props.state]
                )}
                style={{ width: `${segmentFill(s.props.state) * 100}%` }}
              />
            </span>
          ))}
        </div>
      )}
      <ol aria-label={label} className={cx("flex flex-col", variant === "checklist" && "[&>li+li]:border-t [&>li+li]:border-line")}>
        {steps.map((s, i) =>
          cloneElement(s, {
            key: s.key ?? i,
            index: i,
            variant,
            last: i === steps.length - 1,
            nextStarted: started(steps[i + 1]),
          })
        )}
      </ol>
    </div>
  );
}

/** `StepList variant="checklist"` under the name the plan uses (PLAN §4.2). */
export function ProgressChecklist(props: Omit<StepListProps, "variant" | "progress">) {
  return <StepList {...props} variant="checklist" />;
}

function Spinner({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={cx("motion-safe:animate-spin", className)}>
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.75" />
      <path d="M14.5 8a6.5 6.5 0 0 0-6.5-6.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function Marker({ state, index, variant }: { state: StepState; index: number; variant: StepListVariant }) {
  if (variant === "checklist") {
    const cls = "h-[18px] w-[18px]";
    if (state === "done") return <CircleCheck aria-hidden="true" className={cx(cls, "text-ok")} />;
    if (state === "active") return <Spinner className={cx(cls, "text-signal")} />;
    if (state === "failed") return <CircleX aria-hidden="true" className={cx(cls, "text-err")} />;
    if (state === "skipped") return <Minus aria-hidden="true" className={cx(cls, "text-ink-faint")} />;
    return <CircleDashed aria-hidden="true" className={cx(cls, "text-ink-faint")} />;
  }
  const ring = "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] bg-bg2 text-[11.5px] font-semibold tabular-nums";
  if (state === "done")
    return (
      <span aria-hidden="true" className={cx(ring, "border-ok text-ok")}>
        <Check className="h-3 w-3" strokeWidth={3} />
      </span>
    );
  if (state === "failed")
    return (
      <span aria-hidden="true" className={cx(ring, "border-err text-err")}>
        <X className="h-3 w-3" strokeWidth={3} />
      </span>
    );
  if (state === "skipped")
    return (
      <span aria-hidden="true" className={cx(ring, "border-dashed border-line-strong text-ink-faint")}>
        <Minus className="h-3 w-3" />
      </span>
    );
  return (
    <span
      aria-hidden="true"
      className={cx(ring, state === "active" ? "border-signal bg-signal-dim text-signal-text" : "border-line text-ink-mute")}
    >
      {index + 1}
    </span>
  );
}

/** One step. Render inside `StepList`. */
export function Step({
  state,
  title,
  description,
  meta,
  children,
  index = 0,
  variant = "numbered",
  last = true,
  nextStarted = false,
}: StepProps) {
  const word = STATE_WORD[state];
  const shownMeta =
    meta ??
    (variant === "numbered" && (state === "active" || state === "pending") ? word : undefined);
  const metaTone =
    state === "active" ? "text-signal-text" : state === "failed" ? "text-err" : "text-ink-mute";

  if (variant === "checklist") {
    return (
      <li aria-current={state === "active" ? "step" : undefined} className="flex min-h-[52px] items-center gap-3 py-3">
        <span className="inline-flex shrink-0">
          <Marker state={state} index={index} variant={variant} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-medium leading-5 text-ink">{title}</span>
          {description != null && <span className="mt-0.5 block text-[13px] leading-5 text-ink-mute">{description}</span>}
          {children}
        </span>
        <span className={cx("shrink-0 text-[14px]", state === "failed" ? "text-err" : "text-ink-mute")}>
          {meta ?? word}
        </span>
        {meta != null && <span className="sr-only">{word}</span>}
      </li>
    );
  }

  return (
    <li aria-current={state === "active" ? "step" : undefined} className="relative flex gap-[18px] pb-[38px] last:pb-0">
      {!last && (
        <span
          aria-hidden="true"
          className={cx(
            "absolute left-[10.5px] top-[26px] bottom-1 w-px",
            state === "done" && nextStarted ? "bg-ok" : "bg-line"
          )}
        />
      )}
      <span className="relative mt-px inline-flex shrink-0">
        <Marker state={state} index={index} variant={variant} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-4">
          <span className={cx("text-[17px] font-medium leading-6", state === "pending" || state === "skipped" ? "text-ink-mute" : "text-ink")}>
            {title}
          </span>
          {shownMeta != null && (
            <span className={cx("shrink-0 text-[12.5px] font-medium tabular-nums", metaTone)}>{shownMeta}</span>
          )}
        </span>
        {description != null && <span className="mt-1.5 block text-[13.5px] leading-5 text-ink-mute">{description}</span>}
        {children && <div className="mt-2">{children}</div>}
        {shownMeta !== word && <span className="sr-only">{word}</span>}
      </span>
    </li>
  );
}
