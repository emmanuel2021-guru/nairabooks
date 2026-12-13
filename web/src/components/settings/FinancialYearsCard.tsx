"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CalendarRange, Lock, LockOpen } from "lucide-react";
import { StatusPill } from "@/components/workspace/DashboardKit";
import type { FiscalPeriod } from "@/types/ledger";
import type { ClosePermission, FiscalCloseRequest } from "@/types/auth";

type CloseAction = "request-close" | "cancel-request" | "close" | "reopen";

interface CloseRights {
  readonly closePermission: ClosePermission;
  readonly twoPersonRequired: boolean;
  readonly userId: string;
}

const DATE_FORMAT = new Intl.DateTimeFormat("en-NG", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(iso: string): string {
  return DATE_FORMAT.format(new Date(`${iso}T00:00:00Z`));
}

function formatNaira(amount: string): string {
  const n = Number(amount);
  const abs = Math.abs(n).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `a loss of ₦${abs}` : `₦${abs}`;
}

function statusOf(p: FiscalPeriod): { label: string; tone: "positive" | "neutral" | "warning" } {
  if (p.status === "OPEN") return { label: "Open", tone: "positive" };
  if (p.status === "CLOSED_CAMA_CERTIFIED") return { label: "Closed · CAMA certified", tone: "neutral" };
  return { label: "Closed", tone: "warning" };
}

interface ChangeResponse {
  readonly period?: FiscalPeriod;
  readonly nextPeriod?: FiscalPeriod | null;
  readonly netProfitNgn?: string;
  readonly message?: string;
}

/**
 * Settings → Financial years: lists the company's fiscal years and runs the year-end close
 * (and its undo) through `/api/ledger/periods`.
 */
export function FinancialYearsCard() {
  const [periods, setPeriods] = useState<readonly FiscalPeriod[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [requests, setRequests] = useState<readonly FiscalCloseRequest[]>([]);
  const [rights, setRights] = useState<CloseRights | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ledger/periods", { cache: "no-store" });
      if (!res.ok) {
        setLoadError("Sign in to your company to see its financial years.");
        return;
      }
      const body = (await res.json()) as {
        items: FiscalPeriod[];
        closeRequests?: FiscalCloseRequest[];
        rights?: CloseRights;
      };
      setPeriods(body.items);
      setRequests(body.closeRequests ?? []);
      setRights(body.rights ?? null);
      setLoadError(null);
    } catch {
      setLoadError("Could not load your financial years. Check your connection and try again.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const today = new Date().toISOString().slice(0, 10);
  const list = periods ?? [];
  const firstOpen = list.find((p) => p.status === "OPEN");
  const latestClosed = [...list].reverse().find((p) => p.status === "SOFT_LOCKED");
  const current = list.find((p) => p.startDate <= today && today <= p.endDate) ?? firstOpen;

  const change = async (period: FiscalPeriod, action: CloseAction) => {
    const question =
      action === "close"
        ? `Close ${period.label}?\n\nNothing dated ${formatDate(period.startDate)} to ${formatDate(period.endDate)} can be added, edited or deleted after this. The year's profit is carried into Retained Earnings. You can reopen it later if it is not CAMA certified.`
        : action === "request-close"
          ? `Ask for ${period.label} to be closed?\n\nA second person who signs off the close must approve it.`
          : action === "cancel-request"
            ? `Withdraw the request to close ${period.label}?`
            : `Reopen ${period.label}?\n\nEntries dated in this year can be added, edited and deleted again.`;
    if (!window.confirm(question)) return;
    setBusyId(period.id);
    setMessage(null);
    try {
      const res = await fetch("/api/ledger/periods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ periodId: period.id, action }),
      });
      const body = (await res.json()) as ChangeResponse;
      if (!res.ok) {
        setMessage({ text: body.message ?? "That did not work. Please try again.", isError: true });
        return;
      }
      setMessage({
        text:
          action === "close"
            ? `${period.label} is closed. Its profit, ${formatNaira(body.netProfitNgn ?? "0")}, is carried into Retained Earnings${body.nextPeriod ? ` for ${body.nextPeriod.label}` : ""}.`
            : action === "request-close"
              ? `Close of ${period.label} requested. Someone who signs off the close must now approve it.`
              : action === "cancel-request"
                ? `The request to close ${period.label} was withdrawn.`
                : `${period.label} is open again.`,
        isError: false,
      });
      await load();
    } catch {
      setMessage({ text: "Could not reach the server. Please try again.", isError: true });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-labelledby="financial-years-title"
      className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-sm space-y-3 md:col-span-2"
    >
      <div className="flex items-center gap-2.5 border-b border-borderSubtle pb-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-surfaceSubtle text-ink">
          <CalendarRange className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 id="financial-years-title" className="text-sm font-semibold text-ink">
            Financial years
          </h2>
          <p className="text-xs text-mutedInk">
            {current ? `Current year: ${current.label}. ` : ""}
            Close a year after it ends to lock its entries and carry its profit into Retained Earnings.
          </p>
        </div>
      </div>

      {loadError ? <p className="text-xs text-mutedInk">{loadError}</p> : null}
      {!loadError && periods === null ? <p className="text-xs text-mutedInk">Loading…</p> : null}

      {list.length > 0 ? (
        <ul className="divide-y divide-borderSubtle text-xs">
          {list.map((p) => {
            const status = statusOf(p);
            const closable = p.id === firstOpen?.id && p.endDate < today;
            const right = rights?.closePermission ?? "ALLOWED";
            const pending = requests.find((r) => r.periodId === p.id);
            const mine = pending && pending.requestedByUserId === rights?.userId;
            // Two-person control: one person asks, a different person who signs off approves.
            const closeAction: CloseAction | null = !closable
              ? null
              : pending
                ? !mine && right === "ALLOWED"
                  ? "close"
                  : null
                : right === "ALLOWED" && !rights?.twoPersonRequired
                  ? "close"
                  : right !== "VIEW"
                    ? "request-close"
                    : null;
            const canClose = closeAction !== null;
            const canReopen = p.id === latestClosed?.id && right === "ALLOWED";
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-semibold text-ink">{p.label}</span>
                  <span className="text-mutedInk tabular-nums">
                    {formatDate(p.startDate)} – {formatDate(p.endDate)}
                  </span>
                  <StatusPill tone={status.tone}>{status.label}</StatusPill>
                </div>
                {closable && pending && (mine || right !== "ALLOWED") ? (
                  <span className="flex flex-wrap items-center gap-2 text-mutedInk">
                    {mine
                      ? "Close requested: waiting for a second person to approve"
                      : `Close requested by ${pending.requestedByName}`}
                    {mine ? (
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void change(p, "cancel-request")}
                        className="inline-flex min-h-[44px] items-center rounded-full border border-borderSubtle px-4 text-xs font-semibold text-mutedInk hover:text-ink disabled:opacity-50"
                      >
                        Withdraw
                      </button>
                    ) : null}
                  </span>
                ) : canClose ? (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void change(p, closeAction)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive px-4 text-xs font-semibold text-ink hover:border-ink disabled:opacity-50"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    {busyId === p.id
                      ? "Working…"
                      : closeAction === "request-close"
                        ? `Request close of ${p.label}`
                        : pending
                          ? `Approve close of ${p.label} (asked by ${pending.requestedByName})`
                          : `Close ${p.label}`}
                  </button>
                ) : closable && right === "VIEW" ? (
                  <span className="text-mutedInk">Waiting for the Owner or CFO to close it</span>
                ) : canReopen ? (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void change(p, "reopen")}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-xs font-semibold text-mutedInk hover:text-ink disabled:opacity-50"
                  >
                    <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    {busyId === p.id ? "Reopening…" : `Reopen ${p.label}`}
                  </button>
                ) : p.status === "OPEN" && p.endDate >= today ? (
                  <span className="text-mutedInk">Can be closed after {formatDate(p.endDate)}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {message ? (
        <p
          role={message.isError ? "alert" : "status"}
          className={
            message.isError
              ? "rounded-xl bg-destructiveSoft px-3 py-2 text-xs font-semibold text-destructiveSoftInk"
              : "rounded-xl bg-positiveSoft px-3 py-2 text-xs font-semibold text-positiveSoftInk"
          }
        >
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
