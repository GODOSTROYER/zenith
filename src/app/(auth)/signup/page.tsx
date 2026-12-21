import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm, AuthFormSkeleton } from "@/components/auth/auth-form";
import { SignupWaitlistNotice } from "@/components/auth/signup-waitlist-notice";
import { waitlistRequired } from "@/lib/waitlist/access";

export async function generateMetadata(): Promise<Metadata> {
  return { title: await waitlistRequired() ? "Join the waitlist" : "Create account" };
}
export const dynamic = "force-dynamic";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  if (await waitlistRequired()) {
    const { next } = await searchParams;
    return <SignupWaitlistNotice next={typeof next === "string" ? next : undefined} />;
  }
  return (
    <Suspense fallback={<AuthFormSkeleton />}>
      <AuthForm mode="signup" />
    </Suspense>
  );
}
