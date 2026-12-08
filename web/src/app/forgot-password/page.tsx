import type { Metadata } from "next";
import { AuthPageShell } from "@/components/AuthPageShell";
import { PasswordResetWorkspace } from "@/components/PasswordResetWorkspace";

export const metadata: Metadata = {
  title: "Forgot password | NairaBooks",
  robots: { index: false, follow: false },
};

export default function ForgotPasswordPage() {
  return (
    <AuthPageShell>
      <PasswordResetWorkspace mode="request" />
    </AuthPageShell>
  );
}
