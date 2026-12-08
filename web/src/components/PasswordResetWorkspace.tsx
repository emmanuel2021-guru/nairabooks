"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authInputClass } from "@/components/onboarding/AuthSplitCard";

type Mode = "request" | "complete";

function Banner({ tone, children }: { readonly tone: "error" | "ok"; readonly children: React.ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={
        tone === "error"
          ? "rounded-xl border border-destructive/30 bg-destructiveSoft px-4 py-3 text-xs font-medium text-destructiveSoftInk"
          : "rounded-xl border border-ink/25 bg-positiveSoft px-4 py-3 text-xs font-medium text-positiveSoftInk"
      }
    >
      {children}
    </div>
  );
}

/**
 * Forgot-password (`mode="request"`: email a reset link) and the page the emailed link
 * opens (`mode="complete"`: choose a new password; also used by invite links).
 */
export function PasswordResetWorkspace({ mode }: { readonly mode: Mode }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [isInvite, setIsInvite] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // The token is read from the URL after mount (it is never rendered on the server).
  useEffect(() => {
    if (mode !== "complete") return;
    const params = new URLSearchParams(window.location.search);
    setToken(params.get("token"));
    setIsInvite(params.get("invite") === "1");
  }, [mode]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === "complete" && password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "request" ? { email } : { token, password }),
      });
      const body = (await res.json()) as { message?: string };
      if (!res.ok) {
        setError(body.message ?? "That did not work. Please try again.");
        return;
      }
      setDone(body.message ?? "Done.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const heading =
    mode === "request" ? "Forgot your password?" : isInvite ? "Choose your password" : "Choose a new password";
  const intro =
    mode === "request"
      ? "Enter the email you sign in with and we will send you a link to choose a new password."
      : isInvite
        ? "Set the password you will use to sign in to NairaBooks."
        : "Pick a new password of at least 8 characters.";

  return (
    <div className="mx-auto w-full max-w-md rounded-3xl border border-borderSubtle bg-surface p-6 shadow-window sm:p-8">
      <div className="space-y-5">
        <div className="space-y-1.5">
          <h1 id="reset-heading" className="font-heading text-2xl font-semibold tracking-tight text-ink">
            {heading}
          </h1>
          <p className="text-sm leading-relaxed text-mutedInk">{intro}</p>
        </div>

        {error ? <Banner tone="error">{error}</Banner> : null}

        {done ? (
          <div className="space-y-4">
            <Banner tone="ok">{done}</Banner>
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center font-semibold text-ink underline-offset-4 hover:underline"
            >
              Go to sign in &rarr;
            </Link>
          </div>
        ) : mode === "complete" && token === null ? (
          <p className="text-sm text-mutedInk">Checking your link…</p>
        ) : mode === "complete" && !token ? (
          <Banner tone="error">
            This link is incomplete. Open the link from your email again, or{" "}
            <Link href="/forgot-password" className="underline">
              ask for a new one
            </Link>
            .
          </Banner>
        ) : (
          <form onSubmit={submit} className="space-y-4" aria-labelledby="reset-heading">
            {mode === "request" ? (
              <div>
                <label htmlFor="reset-email" className="block text-xs font-semibold text-ink">
                  Email
                </label>
                <input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={authInputClass}
                  required
                />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="reset-password" className="block text-xs font-semibold text-ink">
                    New password
                  </label>
                  <div className="relative">
                    <input
                      id="reset-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`${authInputClass} pr-12`}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                      className="absolute right-1 top-[calc(50%+3px)] flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-mutedInk hover:text-ink"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="reset-confirm" className="block text-xs font-semibold text-ink">
                    Type it again
                  </label>
                  <input
                    id="reset-confirm"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    className={authInputClass}
                    required
                  />
                </div>
              </>
            )}
            <Button type="submit" variant="emerald" disabled={submitting} className="w-full">
              <span>
                {submitting
                  ? "Please wait…"
                  : mode === "request"
                    ? "Email me a reset link"
                    : isInvite
                      ? "Set password"
                      : "Change password"}
              </span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>
        )}

        <div className="border-t border-borderSubtle pt-4 text-xs">
          <Link href="/login" className="inline-flex min-h-[44px] items-center font-semibold text-ink underline-offset-4 hover:underline">
            &larr; Back to sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
