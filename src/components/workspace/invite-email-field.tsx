"use client";
/**
 * "Email addresses" for inviting people (31 Invite teammates, Share project):
 * several addresses as removable chips, typed or pasted (comma, semicolon,
 * space or new line separate them). Invalid addresses stay visible in red with
 * a sentence saying what to fix — nothing is silently dropped.
 *
 * The parent owns both the committed list and the text still being typed
 * (`draft`), so a Send button can include an address the person never pressed
 * Enter on.
 */
import { useId, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { User, X } from "lucide-react";
import { cx } from "@/lib/format";

/** A deliberately plain check: something@domain.tld, no spaces. The server validates again. */
export function isEmail(value: string): boolean {
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(value.trim());
}

/** "a@x.io, b@x.io; c@x.io" → ["a@x.io", "b@x.io", "c@x.io"], lower-cased, without blanks. */
export function splitEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((part) => part.trim().replace(/^<|>$/g, "").toLowerCase())
    .filter(Boolean);
}

/** Adds `incoming` to `list` without duplicates (case-insensitive), keeping order. */
export function addEmails(list: readonly string[], incoming: readonly string[]): string[] {
  const seen = new Set(list.map((e) => e.toLowerCase()));
  const next = [...list];
  for (const email of incoming) {
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(key);
  }
  return next;
}

/** Everything the person has entered: the chips plus whatever is still in the text box. */
export function allEmails(emails: readonly string[], draft: string): string[] {
  return addEmails(emails, splitEmails(draft));
}

/**
 * Why an address can't be invited, or undefined when it can.
 * `taken` maps lower-cased emails already in the workspace to a reason
 * ("already a member", "already invited").
 */
export function emailProblem(email: string, taken: ReadonlyMap<string, string> = new Map()): string | undefined {
  if (!isEmail(email)) return "isn't an email address";
  return taken.get(email.toLowerCase());
}

export interface InviteEmailFieldProps {
  emails: string[];
  onEmailsChange: (emails: string[]) => void;
  draft: string;
  onDraftChange: (draft: string) => void;
  /** lower-cased email → why it can't be invited ("is already a member") */
  taken?: ReadonlyMap<string, string>;
  /** per-address errors from the server after a send, shown under the field */
  serverErrors?: Readonly<Record<string, string>>;
  label?: string;
  disabled?: boolean;
  className?: string;
}

export function InviteEmailField({
  emails,
  onEmailsChange,
  draft,
  onDraftChange,
  taken,
  serverErrors,
  label = "Email addresses",
  disabled = false,
  className,
}: InviteEmailFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const problems = emails
    .map((email) => ({ email, problem: serverErrors?.[email] ?? emailProblem(email, taken) }))
    .filter((p): p is { email: string; problem: string } => Boolean(p.problem));

  const commit = (text: string) => {
    const parts = splitEmails(text);
    if (parts.length > 0) onEmailsChange(addEmails(emails, parts));
    onDraftChange("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "Enter" || e.key === "," || e.key === ";" || e.key === " ") && draft.trim()) {
      e.preventDefault();
      commit(draft);
    } else if (e.key === "Enter") {
      // An empty Enter must not submit the sheet's form half-filled.
      e.preventDefault();
    } else if (e.key === "Backspace" && !draft && emails.length > 0) {
      onEmailsChange(emails.slice(0, -1));
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!/[\s,;]/.test(text.trim())) return;
    e.preventDefault();
    commit(draft + " " + text);
  };

  const remove = (email: string) => {
    onEmailsChange(emails.filter((e) => e !== email));
    input.current?.focus();
  };

  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className="mb-2.5 block text-[15px] font-semibold text-ink">
        {label}
      </label>
      <div
        onClick={() => input.current?.focus()}
        className={cx(
          "ui-input flex min-h-12 min-w-0 flex-wrap items-center gap-1.5 rounded-ctl border bg-bg2 px-3.5 py-1.5",
          problems.length > 0 ? "border-err/60" : "border-control-line hover:border-line-strong",
          "focus-within:ring-2 focus-within:ring-focus",
          disabled && "opacity-55"
        )}
      >
        <User aria-hidden="true" className="mr-1 h-4 w-4 shrink-0 text-ink-mute" />
        <ul className="contents" aria-label="Addresses to invite">
          {emails.map((email) => {
            const problem = serverErrors?.[email] ?? emailProblem(email, taken);
            return (
              <li
                key={email}
                className={cx(
                  "inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1 text-[13px]",
                  problem ? "bg-err-dim text-err" : "bg-inset text-ink"
                )}
                title={problem ? `${email} ${problem}` : email}
              >
                <span className="min-w-0 truncate">{email}</span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(email);
                  }}
                  aria-label={`Remove ${email}`}
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-current hover:bg-bg2 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8"
                >
                  <X aria-hidden="true" className="h-3 w-3" />
                </button>
              </li>
            );
          })}
        </ul>
        <input
          ref={input}
          id={id}
          type="email"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          multiple
          disabled={disabled}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => draft.trim() && commit(draft)}
          placeholder={emails.length === 0 ? "Choose an email address" : "Add another"}
          aria-describedby={`${id}-help${problems.length > 0 ? ` ${id}-problems` : ""}`}
          aria-invalid={problems.length > 0 || undefined}
          className="h-8 min-w-[10rem] flex-1 bg-transparent text-[14.5px] text-ink outline-none placeholder:text-ink-mute"
        />
      </div>
      <p id={`${id}-help`} className="sr-only">
        Separate several addresses with commas or spaces.
      </p>
      {problems.length > 0 && (
        <ul id={`${id}-problems`} className="mt-2 space-y-0.5 text-[13px] leading-5 text-err" aria-live="polite">
          {problems.map(({ email, problem }) => (
            <li key={email}>
              {email} {problem}.
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
