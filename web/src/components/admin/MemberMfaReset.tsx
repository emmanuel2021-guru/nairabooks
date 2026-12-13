"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Lost phone or passkey: clears a team member's authenticator app, passkeys and recovery
 * codes so they set a new one up at their next sign-in. Needs the member-management right.
 */
export function MemberMfaReset({ email, name }: { readonly email: string; readonly name: string }) {
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function reset() {
    setStep("busy");
    setMessage(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset", email }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setMessage(
        res.ok
          ? { kind: "ok", text: `${name}'s authenticator app, passkeys and recovery codes were cleared. They'll set up a new one at their next sign-in.` }
          : res.status === 403 && /permission/i.test(body.message ?? "")
            ? { kind: "error", text: "Only someone who manages team members (the Owner / MD) can reset sign-in security." }
            : { kind: "error", text: body.message ?? "The reset didn't work." },
      );
    } catch {
      setMessage({ kind: "error", text: "Could not reach the server. Try again." });
    } finally {
      setStep("idle");
    }
  }

  return (
    <div className="flex max-w-md flex-col gap-2">
      {step === "confirm" ? (
        <div
          role="alertdialog"
          aria-label="Confirm sign-in security reset"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-borderSubtle bg-surfaceAlt px-3.5 py-2.5 text-xs font-medium text-ink"
        >
          <p className="w-full">
            Reset {name}&apos;s sign-in security? Do this only after confirming who they are (in person or by phone).
            Their authenticator app, passkeys and recovery codes stop working.
          </p>
          <Button type="button" variant="outline" onClick={() => void reset()} className="rounded-full text-destructiveSoftInk">
            Yes, reset
          </Button>
          <Button type="button" variant="outline" onClick={() => setStep("idle")} className="rounded-full">
            Cancel
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" disabled={step === "busy"} onClick={() => setStep("confirm")} className="rounded-full">
          {step === "busy" ? "Resetting…" : "Reset sign-in security (lost phone)"}
        </Button>
      )}
      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} className={`text-xs ${message.kind === "error" ? "text-destructiveSoftInk" : "text-mutedInk"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
