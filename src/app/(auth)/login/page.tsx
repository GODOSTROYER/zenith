import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm, AuthFormSkeleton } from "@/components/auth/auth-form";
import { waitlistRequired } from "@/lib/waitlist/access";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const required = await waitlistRequired();
  return (
    <Suspense fallback={<AuthFormSkeleton />}>
      <AuthForm mode="login" waitlistRequired={required} />
    </Suspense>
  );
}
