import type { Metadata } from "next";
import { AuthPageShell } from "@/components/AuthPageShell";
import { PasswordResetWorkspace } from "@/components/PasswordResetWorkspace";

export const metadata: Metadata = {
  title: "Choose a password | NairaBooks",
  robots: { index: false, follow: false },
  // The link carries a one-time token: never leak it to other sites.
  referrer: "no-referrer",
};

export default function ResetPasswordPage() {
  return (
    <AuthPageShell>
      <PasswordResetWorkspace mode="complete" />
    </AuthPageShell>
  );
}
