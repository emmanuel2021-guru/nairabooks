"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useReducedMotion } from "framer-motion";
import { ArrowRight, Check, ChevronDown, Eye, EyeOff, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NairaBooksLoader } from "@/components/NairaBooksLoader";
import {
  AuthSplitCard,
  authInputClass,
  onboardItem,
  PreviewWindow,
  SkeletonLine,
} from "@/components/onboarding/AuthSplitCard";
import { MfaChallengePanel } from "@/components/auth/MfaChallengePanel";
import { RecoveryCodesNotice } from "@/components/auth/RecoveryCodesNotice";
import type { MfaChallenge } from "@/types/auth";

const DEMO_PERSONAS: readonly {
  readonly label: string;
  readonly email: string;
  readonly badge: string;
}[] = [
  {
    label: "Owner / MD",
    email: "owner@lagostrading.ng",
    badge: "Full control + multi-company",
  },
  {
    label: "Chartered Accountant CFO",
    email: "cfo@lagostrading.ng",
    badge: "Post, reverse & CAMA sign-off",
  },
  {
    label: "Bookkeeper",
    email: "clerk@lagostrading.ng",
    badge: "Post vouchers & tax entries",
  },
  {
    label: "Branch Cashier",
    email: "cashier@lagostrading.ng",
    badge: "POS & daily receipts",
  },
  {
    label: "External Auditor (Read-Only)",
    email: "auditor@icanaudit.ng",
    badge: "FRCN statements & audit log",
  },
];

/** `demoPassword` is null when the server has no demo accounts; the demo drawer is then hidden. */
export function LoginWorkspace({ demoPassword = null }: { readonly demoPassword?: string | null } = {}) {
  const prefersReduced = useReducedMotion();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showDemoDrawer, setShowDemoDrawer] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [redirectingOverlay, setRedirectingOverlay] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  // Second step: shown when this person has an authenticator app / passkey, or their company requires one.
  const [mfa, setMfa] = useState<MfaChallenge | null>(null);
  // Recovery codes issued on first setup: shown once before going to the workspace.
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void signIn({});
  }

  async function signIn(extra: Record<string, unknown>) {
    const startedAt = Date.now();
    let redirecting = false;
    setSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, ...extra }),
      });
      const body = (await res.json()) as Partial<MfaChallenge> & {
        __typename?: string;
        code?: string;
        message?: string;
        recoveryCodes?: string[];
        user?: { fullName: string };
        workspace?: { legalName: string };
      };
      if (!res.ok) {
        if (body.__typename === "MfaChallenge") {
          const challenge = body as MfaChallenge;
          // A wrong code keeps the current step (and the same setup key) on screen.
          setMfa((prev) => (challenge.code === "INVALID_MFA_CODE" && prev ? prev : challenge));
          if (challenge.code === "INVALID_MFA_CODE") {
            setErrorMessage(challenge.message);
          } else {
            setStatusMessage(challenge.message);
          }
          return;
        }
        setErrorMessage(body.message ?? "Invalid email or password.");
        return;
      }

      if (body.recoveryCodes?.length) {
        setMfa(null);
        setRecoveryCodes(body.recoveryCodes);
        setStatusMessage(`Signed in as ${body.user?.fullName ?? email}. Save your recovery codes before you continue.`);
        return;
      }

      redirecting = true;
      setRedirectingOverlay(true);
      setStatusMessage(
        `Signed in as ${body.user?.fullName ?? email} (${body.workspace?.legalName ?? "Workspace"}).`,
      );
      const minDuration = prefersReduced ? 350 : 1400;
      const remaining = Math.max(0, minDuration - (Date.now() - startedAt));
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining));
      }
      window.location.assign("/overview");
    } catch {
      setErrorMessage("Network error while authenticating. Please try again.");
    } finally {
      if (!redirecting) {
        setSubmitting(false);
      }
    }
  }

  async function continueToWorkspace() {
    setRecoveryCodes(null);
    setRedirectingOverlay(true);
    window.location.assign("/overview");
  }

  function handleSelectDemoPersona(persona: (typeof DEMO_PERSONAS)[number]) {
    if (!demoPassword) return;
    setEmail(persona.email);
    setPassword(demoPassword);
    setErrorMessage(null);
    setStatusMessage(`Filled ${persona.label} credentials — ready to sign in.`);
  }

  const emailName = email.includes("@") ? email.split("@")[0]!.replace(/[._-]+/g, " ") : email;
  const avatar = emailName.trim() ? emailName.trim()[0]!.toUpperCase() : "₦";

  const form = (
    <>
      <div {...onboardItem(0)}>
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-brand text-lg font-semibold text-white">
          ₦
        </span>
      </div>
      <div {...onboardItem(1, "space-y-1.5")}>
        <h1 id="login-heading" className="font-heading text-2xl font-semibold tracking-tight text-ink">
          Sign in to NairaBooks
        </h1>
        <p className="text-sm leading-relaxed text-mutedInk">Clean bookkeeping for your Nigerian business.</p>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-xl border border-destructive/30 bg-destructiveSoft px-4 py-3 text-xs font-medium text-destructiveSoftInk"
        >
          {errorMessage}
        </div>
      ) : null}

      {statusMessage && !errorMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-ink/25 bg-positiveSoft px-4 py-3 text-xs font-medium text-positiveSoftInk"
        >
          {statusMessage}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" aria-labelledby="login-heading">
        <div {...onboardItem(2)}>
          <label htmlFor="login-email" className="block text-xs font-semibold text-ink">
            Work Email
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            placeholder="you@company.ng"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setMfa(null);
            }}
            className={authInputClass}
            required
          />
        </div>

        <div {...onboardItem(3)}>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="login-password" className="block text-xs font-semibold text-ink">
              Password
            </label>
            <Link href="/forgot-password" className="text-xs font-medium text-mutedInk underline-offset-4 hover:text-ink hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setMfa(null);
              }}
              className={`${authInputClass} pr-12`}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute right-1 top-[calc(50%+3px)] flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-mutedInk transition-colors duration-nb-fast hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mfa ? (
          <MfaChallengePanel
            key={mfa.setupSecret ?? mfa.methods.join(",")}
            challenge={mfa}
            email={email}
            password={password}
            submitting={submitting}
            onSubmit={(extra) => void signIn(extra)}
            inputClassName={authInputClass}
          />
        ) : null}

        {recoveryCodes ? (
          <RecoveryCodesNotice codes={recoveryCodes} onDone={() => void continueToWorkspace()} doneLabel="I've saved them, continue" />
        ) : null}

        {mfa || recoveryCodes ? null : (
          <div {...onboardItem(4, "pt-2")}>
            <Button type="submit" variant="emerald" disabled={submitting} className="w-full">
              <span>{submitting ? "Verifying Credentials..." : "Sign In to Workspace"}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <p className="mt-2 text-center text-xs text-mutedInk">
              Two-step sign-in on? You&rsquo;ll enter your code or use your passkey next.
            </p>
          </div>
        )}
      </form>

      <div {...onboardItem(5, "mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-borderSubtle pt-5 text-xs")}>
        <span className="text-mutedInk">New Nigerian company?</span>
        <Link
          href="/signup"
          className="inline-flex min-h-[44px] items-center font-semibold text-ink underline-offset-4 hover:underline"
        >
          Create a new account &rarr;
        </Link>
      </div>

      {/* Quiet collapsible demo role drawer — only when the server has demo accounts */}
      {demoPassword ? (
        <div {...onboardItem(6)}>
          <button
            type="button"
            aria-expanded={showDemoDrawer}
            aria-controls="demo-role-drawer"
            onClick={() => setShowDemoDrawer((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full px-1 text-sm font-medium text-mutedInk transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Try a demo role (5 Nigerian accounts)</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-nb-fast motion-reduce:transition-none ${
                showDemoDrawer ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          {showDemoDrawer && (
            <div
              id="demo-role-drawer"
              className="mt-2 w-full animate-nb-drop overflow-hidden rounded-2xl border border-borderSubtle bg-surface shadow-card motion-reduce:animate-none"
            >
              <div className="border-b border-borderSubtle bg-surfaceAlt px-4 py-2.5 text-left">
                <p className="text-xs font-medium text-mutedInk">
                  Tap any role to auto-fill credentials (password:{" "}
                  <code className="tabular-nums font-semibold text-ink">{demoPassword}</code>)
                </p>
              </div>
              <div className="divide-y divide-borderSubtle">
                {DEMO_PERSONAS.map((persona) => {
                  const selected = email === persona.email;
                  return (
                    <button
                      key={persona.email}
                      type="button"
                      onClick={() => handleSelectDemoPersona(persona)}
                      className={`flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                        selected ? "bg-positiveSoft/80" : "bg-surface hover:bg-surfaceAlt"
                      }`}
                    >
                      <div>
                        <p className="text-xs font-semibold text-ink">{persona.label}</p>
                        <p className="text-xs text-mutedInk">{persona.badge}</p>
                      </div>
                      {selected ? (
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surfaceSubtle text-ink">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      ) : (
                        <span className="tabular-nums text-xs font-medium text-mutedInk">Fill</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </>
  );

  const preview = (
    <PreviewWindow title="Overview">
      <div className="space-y-3">
        <SkeletonLine className="w-1/3" />
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-xl border border-borderSubtle bg-surfaceAlt p-3">
              <SkeletonLine className="w-2/3" />
              <SkeletonLine className="mt-2 h-3.5 w-1/2 bg-secondarySoft" />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-5 max-w-[320px] rounded-2xl border border-borderSubtle bg-surface p-4 shadow-window">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-accentYellow text-sm font-semibold text-night">
          {avatar}
        </span>
        <div className="mt-4 rounded-xl border border-borderSubtle p-3">
          <p className="text-[11px] text-mutedInk">Welcome back</p>
          <p className="truncate text-lg font-semibold capitalize text-ink">{emailName.trim() || "Your workspace"}</p>
          <p className="truncate text-[11px] text-mutedInk">{email || "you@company.ng"}</p>
        </div>
      </div>
    </PreviewWindow>
  );

  return (
    <>
      {redirectingOverlay && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-surfaceAlt">
          <NairaBooksLoader heading="Opening your NairaBooks workspace..." />
        </div>
      )}

      <main
        id="main-content"
        className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-5xl items-center px-4 py-10 sm:px-6"
      >
        <AuthSplitCard stepKey="login" tone="blue" form={form} preview={preview} />
      </main>
    </>
  );
}
