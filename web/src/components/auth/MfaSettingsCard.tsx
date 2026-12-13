"use client";

import React, { useCallback, useEffect, useState } from "react";
import { startRegistration } from "@simplewebauthn/browser";
import type { MfaStatus } from "@/types/auth";
import { QrCode } from "@/components/auth/QrCode";
import { RecoveryCodesNotice } from "@/components/auth/RecoveryCodesNotice";

const inputClass = "mt-1 min-h-11 w-full rounded-lg border border-borderInteractive bg-surface px-3 text-sm text-ink";
const buttonClass = "min-h-11 rounded-lg border border-borderInteractive px-3 text-xs font-semibold text-ink disabled:opacity-50";
const primaryClass = "min-h-11 rounded-lg bg-brand px-3 text-xs font-semibold text-white disabled:opacity-50";

type Status = MfaStatus & { signedIn: true };

/**
 * The signed-in person's own second sign-in step: authenticator app (QR), passkeys and
 * recovery codes. `refreshKey` reloads it after signing in on the same page.
 */
export function MfaSettingsCard({ refreshKey = 0 }: { readonly refreshKey?: number }) {
  const [status, setStatus] = useState<Status | null | "signed-out">(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{ setupSecret: string; setupUri: string } | null>(null);
  const [otp, setOtp] = useState("");
  const [passkeyName, setPasskeyName] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/mfa", { cache: "no-store" });
      const body = (await res.json()) as Partial<Status> & { signedIn?: boolean };
      setStatus(res.ok && body.signedIn ? (body as Status) : "signed-out");
    } catch {
      // Network failure or a non-JSON reply: show the signed-out state instead of loading forever.
      setStatus("signed-out");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function post(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setMessage({ kind: "error", text: typeof body.message === "string" ? body.message : "That didn't work." });
        return null;
      }
      if (Array.isArray(body.recoveryCodes)) setRecoveryCodes(body.recoveryCodes as string[]);
      if ("authenticatorApp" in body) setStatus({ ...(body as unknown as MfaStatus), signedIn: true });
      return body;
    } finally {
      setBusy(false);
    }
  }

  async function startTotp() {
    const body = await post({ action: "totp-start" });
    if (body) {
      setTotpSetup({ setupSecret: String(body.setupSecret), setupUri: String(body.setupUri) });
      setOtp("");
    }
  }

  async function confirmTotp() {
    const body = await post({ action: "totp-confirm", otp });
    if (body) {
      setTotpSetup(null);
      setMessage({ kind: "ok", text: "Authenticator app added. You'll be asked for a code at each sign-in." });
    }
  }

  async function addPasskey() {
    setMessage(null);
    const start = await post({ action: "passkey-start" });
    if (!start) return;
    try {
      const response = await startRegistration({ optionsJSON: start.options as Parameters<typeof startRegistration>[0]["optionsJSON"] });
      const done = await post({ action: "passkey-finish", response, name: passkeyName || defaultPasskeyName() });
      if (done) {
        setPasskeyName("");
        setMessage({ kind: "ok", text: "Passkey added. You can use it at sign-in instead of a code." });
      }
    } catch (err) {
      setMessage({
        kind: "error",
        text:
          err instanceof Error && err.name === "NotAllowedError"
            ? "The passkey prompt was cancelled or timed out."
            : `Passkey failed: ${err instanceof Error ? err.message : "unknown error"}`,
      });
    }
  }

  async function withPassword(payload: Record<string, unknown>, ok: string) {
    if (!password) {
      setMessage({ kind: "error", text: "Enter your current password first." });
      return;
    }
    const body = await post({ ...payload, password });
    if (body) {
      setPassword("");
      setMessage({ kind: "ok", text: ok });
    }
  }

  if (status === null) {
    return <Shell>Loading…</Shell>;
  }
  if (status === "signed-out") {
    return (
      <Shell>
        <p className="text-sm text-mutedInk">
          Sign in with your own account (above, or on the sign-in page) to set up an authenticator app, passkeys and
          recovery codes.
        </p>
      </Shell>
    );
  }

  const strong = status.authenticatorApp || status.passkeys.length > 0;
  const passkeysSupported = typeof window !== "undefined" && "PublicKeyCredential" in window;

  return (
    <Shell>
      <p className="text-xs text-mutedInk">
        {status.email} ·{" "}
        {status.required
          ? status.allowEmail
            ? "Your company requires a second step (an e-mailed code is accepted)."
            : "Your company requires an authenticator app or passkey."
          : strong
            ? "You've turned on a second step: it's asked for at every sign-in."
            : "Optional for you: add one to protect your account."}
      </p>

      {message ? (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${
            message.kind === "error" ? "bg-destructiveSoft text-destructiveSoftInk" : "bg-positiveSoft text-positiveSoftInk"
          }`}
        >
          {message.text}
        </p>
      ) : null}

      {recoveryCodes ? (
        <div className="mt-3">
          <RecoveryCodesNotice codes={recoveryCodes} onDone={() => setRecoveryCodes(null)} />
        </div>
      ) : null}

      <div className="mt-4 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-ink">Authenticator app</h3>
          {status.authenticatorApp ? (
            <p className="mt-1 text-xs text-mutedInk">Set up. To move to a new phone, remove it and add it again.</p>
          ) : totpSetup ? (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-mutedInk">Scan with your authenticator app, or enter the key, then type the 6-digit code it shows.</p>
              <QrCode value={totpSetup.setupUri} label="QR code to add NairaBooks to your authenticator app" />
              <code className="block select-all break-all rounded-lg bg-surfaceAlt px-2 py-1.5 font-mono text-sm font-semibold tracking-wider text-ink">
                {totpSetup.setupSecret.replace(/(.{4})/g, "$1 ").trim()}
              </code>
              <label htmlFor="mfa-settings-otp" className="block text-xs font-semibold text-ink">
                6-digit code
              </label>
              <input
                id="mfa-settings-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                className={inputClass}
              />
              <div className="flex gap-2">
                <button type="button" disabled={busy || otp.length !== 6} onClick={() => void confirmTotp()} className={primaryClass}>
                  Confirm and turn on
                </button>
                <button type="button" onClick={() => setTotpSetup(null)} className={buttonClass}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={busy} onClick={() => void startTotp()} className={`mt-2 ${primaryClass}`}>
              Set up authenticator app
            </button>
          )}
        </div>

        <div>
          <h3 className="text-sm font-semibold text-ink">Passkeys</h3>
          {status.passkeys.length ? (
            <ul className="mt-1 space-y-1">
              {status.passkeys.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-surfaceAlt px-3 py-2 text-xs">
                  <span className="text-ink">
                    {p.name} <span className="text-mutedInk">· added {new Date(p.createdAt).toLocaleDateString("en-NG")}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void withPassword({ action: "remove-passkey", passkeyId: p.id }, `Passkey "${p.name}" removed.`)}
                    className="text-xs font-semibold text-destructiveSoftInk underline-offset-2 hover:underline"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-mutedInk">None yet. A passkey uses your fingerprint, face, PIN or a security key.</p>
          )}
          {passkeysSupported ? (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1">
                <label htmlFor="mfa-passkey-name" className="block text-xs font-semibold text-ink">
                  Name (optional)
                </label>
                <input
                  id="mfa-passkey-name"
                  value={passkeyName}
                  onChange={(e) => setPasskeyName(e.target.value)}
                  placeholder={defaultPasskeyName()}
                  className={inputClass}
                />
              </div>
              <button type="button" disabled={busy} onClick={() => void addPasskey()} className={primaryClass}>
                Add a passkey
              </button>
            </div>
          ) : (
            <p className="mt-1 text-xs text-mutedInk">This browser doesn&rsquo;t support passkeys.</p>
          )}
        </div>

        <div>
          <h3 className="text-sm font-semibold text-ink">Recovery codes</h3>
          <p className="mt-1 text-xs text-mutedInk">
            {strong
              ? `${status.recoveryCodesLeft} of 10 left. Use one if you lose your phone or passkey.`
              : "You get 10 when you set up an authenticator app or passkey."}
          </p>
        </div>

        {strong ? (
          <div className="rounded-xl border border-borderSubtle p-3">
            <label htmlFor="mfa-current-password" className="block text-xs font-semibold text-ink">
              Current password (to remove the app or get new recovery codes)
            </label>
            <input
              id="mfa-current-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void withPassword({ action: "recovery-regenerate" }, "New recovery codes made. The old ones no longer work.")}
                className={buttonClass}
              >
                Get new recovery codes
              </button>
              {status.authenticatorApp ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void withPassword({ action: "remove-totp" }, "Authenticator app removed.")}
                  className={buttonClass}
                >
                  Remove authenticator app
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Shell>
  );
}

function defaultPasskeyName(): string {
  if (typeof navigator === "undefined") return "Passkey";
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone / iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  return "Passkey";
}

function Shell({ children }: { readonly children: React.ReactNode }) {
  return (
    <section aria-labelledby="mfa-settings-heading" className="mb-6 rounded-2xl border border-borderSubtle bg-surface p-5 shadow-sm">
      <h2 id="mfa-settings-heading" className="text-lg font-semibold text-ink">
        Your sign-in security
      </h2>
      <div className="mt-1">{children}</div>
    </section>
  );
}
