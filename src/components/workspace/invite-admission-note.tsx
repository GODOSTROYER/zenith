/** A workspace grant does not add an email to the private-beta sign-up list. */
export function InviteAdmissionNote({ privateBeta }: { privateBeta?: boolean }) {
  if (!privateBeta) return null;
  return <p className="mt-2 text-sm text-ink-mute">This is a workspace invitation, not beta admission. For a new account, a beta operator must also admit this email before the person can sign up.</p>;
}
