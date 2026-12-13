"use client";

import React, { useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { MfaChallenge, MfaMethod } from "@/types/auth";
import { QrCode } from "@/components/auth/QrCode";

const METHOD_LABEL: Record<MfaMethod, string> = {
  totp: "Authenticator app",
  passkey: "Passkey",
  email: "E-mailed code",
  recovery: "Recovery code",
};

type Choice = MfaMethod | "setup-app" | "setup-passkey";

/**
 * The second sign-in step, shared by the sign-in page and Settings → Security.
 * `onSubmit` re-sends the sign-in with the extra fields (otp, passkey, emailCode…).
 */
export function MfaChallengePanel({
  challenge,
  email,
  password,
  submitting,
  onSubmit,
  inputClassName,
}: {
  readonly challenge: MfaChallenge;
  readonly email: string;
  readonly password: string;
  readonly submitting: boolean;
  readonly onSubmit: (extra: Record<string, unknown>) => void;
  readonly inputClassName: string;
}) {
  const setup = Boolean(challenge.setupSecret);
  const choices: Choice[] = setup ? ["setup-app", "setup-passkey"] : [...challenge.methods];
  const [choice, setChoice] = useState<Choice>(choices[0] ?? "totp");
  const [code, setCode] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passkeysSupported = typeof window !== "undefined" && "PublicKeyCredential" in window;

  async function preSignIn(action: string): Promise<Record<string, unknown> | null> {
    const res = await fetch("/api/auth/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, email, password }),
    });
    const body = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      setNote(typeof body.message === "string" ? body.message : "That didn't work. Try again.");
      return null;
    }
    return body;
  }

  async function usePasskey(register: boolean) {
    setNote(null);
    setBusy(true);
    try {
      const body = await preSignIn(register ? "passkey-setup" : "passkey-signin");
      if (!body) return;
      const options = body.options as Parameters<typeof startAuthentication>[0]["optionsJSON"] &
        Parameters<typeof startRegistration>[0]["optionsJSON"];
      const response = register
        ? await startRegistration({ optionsJSON: options })
        : await startAuthentication({ optionsJSON: options });
      onSubmit(register ? { passkeyRegistration: response } : { passkey: response });
    } catch (err) {
      setNote(
        err instanceof Error && err.name === "NotAllowedError"
          ? "The passkey prompt was cancelled or timed out."
          : `Passkey failed: ${err instanceof Error ? err.message : "unknown error"}`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function sendEmailCode() {
    setNote(null);
    setBusy(true);
    try {
      const body = await preSignIn("email-code");
      if (body && typeof body.message === "string") setNote(body.message);
    } finally {
      setBusy(false);
    }
  }

  function submitCode() {
    const value = code.trim();
    if (!value) return;
    if (choice === "totp") onSubmit({ otp: value });
    else if (choice === "setup-app") onSubmit({ otp: value, mfaSetupSecret: challenge.setupSecret });
    else if (choice === "email") onSubmit({ emailCode: value });
    else if (choice === "recovery") onSubmit({ recoveryCode: value });
  }

  const codeInput = (label: string, recovery = false) => (
    <div className="space-y-1.5">
      <label htmlFor="mfa-code" className="block text-xs font-semibold text-ink">
        {label}
      </label>
      <input
        id="mfa-code"
        inputMode={recovery ? "text" : "numeric"}
        autoComplete="one-time-code"
        maxLength={recovery ? 9 : 6}
        placeholder={recovery ? "ABCD-EFGH" : "123456"}
        value={code}
        onChange={(e) => setCode(recovery ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submitCode();
          }
        }}
        className={inputClassName}
        autoFocus
      />
      <button
        type="button"
        onClick={submitCode}
        disabled={submitting || code.trim().length < (recovery ? 8 : 6)}
        className="min-h-11 w-full rounded-lg bg-brand px-3 text-sm font-semibold text-white disabled:opacity-50"
      >
        {submitting ? "Checking…" : "Verify and sign in"}
      </button>
    </div>
  );

  return (
    <section aria-label="Second sign-in step" className="space-y-3 rounded-xl border border-borderSubtle bg-surfaceAlt p-3">
      {choices.length > 1 ? (
        <div role="tablist" aria-label="How to confirm it's you" className="flex flex-wrap gap-1.5">
          {choices.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={choice === c}
              onClick={() => {
                setChoice(c);
                setCode("");
                setNote(null);
              }}
              className={`min-h-9 rounded-full px-3 text-xs font-semibold ${
                choice === c ? "bg-ink text-surface" : "border border-borderInteractive text-ink"
              }`}
            >
              {c === "setup-app" ? "Authenticator app" : c === "setup-passkey" ? "Passkey" : METHOD_LABEL[c]}
            </button>
          ))}
        </div>
      ) : null}

      {choice === "setup-app" && challenge.setupSecret ? (
        <div className="space-y-3">
          <p className="text-xs text-mutedInk">
            Scan this with your authenticator app (Google Authenticator, Microsoft Authenticator, Authy…), or choose
            &ldquo;Enter a setup key&rdquo; and type the key below.
          </p>
          {challenge.setupUri ? <QrCode value={challenge.setupUri} label="QR code to add NairaBooks to your authenticator app" /> : null}
          <code className="block select-all break-all rounded-lg bg-surface px-2 py-1.5 font-mono text-sm font-semibold tracking-wider text-ink">
            {challenge.setupSecret.replace(/(.{4})/g, "$1 ").trim()}
          </code>
          {codeInput("6-digit code the app now shows")}
        </div>
      ) : null}

      {choice === "setup-passkey" || choice === "passkey" ? (
        <div className="space-y-2">
          <p className="text-xs text-mutedInk">
            {choice === "setup-passkey"
              ? "Create a passkey with your phone, computer (fingerprint, face or PIN) or a security key."
              : "Use the passkey you set up on this account."}
          </p>
          {passkeysSupported ? (
            <button
              type="button"
              onClick={() => void usePasskey(choice === "setup-passkey")}
              disabled={busy || submitting}
              className="min-h-11 w-full rounded-lg bg-brand px-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Waiting for your passkey…" : choice === "setup-passkey" ? "Create a passkey and sign in" : "Use passkey"}
            </button>
          ) : (
            <p className="text-xs text-destructiveSoftInk">This browser doesn&rsquo;t support passkeys. Choose another option.</p>
          )}
        </div>
      ) : null}

      {choice === "totp" ? codeInput("6-digit code from your authenticator app") : null}

      {choice === "email" ? (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void sendEmailCode()}
            disabled={busy}
            className="min-h-11 w-full rounded-lg border border-borderInteractive px-3 text-sm font-semibold text-ink disabled:opacity-50"
          >
            {busy ? "Sending…" : `E-mail a code to ${email}`}
          </button>
          {codeInput("6-digit code from the e-mail")}
        </div>
      ) : null}

      {choice === "recovery" ? codeInput("One of your recovery codes", true) : null}

      {note ? (
        <p role="status" className="text-xs text-mutedInk">
          {note}
        </p>
      ) : null}
    </section>
  );
}
