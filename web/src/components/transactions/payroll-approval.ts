"use client";

/**
 * Saving a document that a second person may have to approve: shared by payroll batches
 * (usePayrollBatchEditor.ts), single payslips (usePayslipEditor.ts), journals (useJournalEditor.ts,
 * with /api/journals/approve), stock counts (useStockCountEditor.ts) and builds (useBuildEditor.ts). Posting asks the server
 * first (/api/payroll/approve): nobody paid twice, nobody approving their own, approval limits.
 */
import { useEffect, useState } from "react";
import { approvedTicketDetails, sentBackDetails, submittedDetails, type TicketUser } from "@/components/transactions/staff-ticket-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

export type PayrollSaveAction = "submit" | "approve" | "send-back";

export interface PreparedPayrollSave {
  readonly record?: TransactionRecord;
  readonly note?: string;
  /** Replaces the usual "Posted …" message. */
  readonly banner?: string;
  readonly error?: string;
  /** The server's code for the error, when it gave one. */
  readonly errorCode?: string;
}

/** The signed-in member: stamped on payroll submitted for approval. */
export function useSessionMember(enabled: boolean): TicketUser | null {
  const [me, setMe] = useState<TicketUser | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { user?: { id?: string; fullName?: string; email?: string } } | null) => {
        const user = body?.user;
        if (cancelled || !user?.id) return;
        setMe({ id: user.id, name: user.fullName?.trim() || user.email?.trim() || "A team member" });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return me;
}

function withoutSubmitter(details: Readonly<Record<string, string>>): Record<string, string> {
  const { submittedBy: _by, submittedById: _id, submittedAt: _at, ...rest } = details;
  return rest;
}

export async function preparePayrollSave(input: {
  readonly record: TransactionRecord;
  readonly action?: PayrollSaveAction;
  readonly me: TicketUser | null;
  /** Posted, voided or waiting for approval: only an approval may post it. */
  readonly locked: boolean;
  /** "batch", "payslip", "journal", "stock count" or "build". */
  readonly noun: string;
  /** Who is asked: payroll, unless another document brings its own check. */
  readonly endpoint?: string;
}): Promise<PreparedPayrollSave> {
  const { record: base, action, noun } = input;
  const now = new Date().toISOString();
  const waiting = (why: string): PreparedPayrollSave => ({
    record: { ...base, status: "Pending", details: submittedDetails(base.details ?? {}, input.me, now) },
    banner: `Saved ${base.reference}, waiting for approval. ${why}`,
  });
  if (action === "submit") return waiting("Someone else has to approve it; it posts nothing until then.");
  if (action === "send-back") {
    return { record: { ...base, status: "Draft", details: withoutSubmitter(sentBackDetails(base.details ?? {})) } };
  }
  if (base.status !== "Posted" || input.locked !== (action === "approve")) return { record: base };
  try {
    const res = await fetch(input.endpoint ?? "/api/payroll/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: { ...base, status: action === "approve" ? "Pending" : "Posted" } }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || typeof data.approvedAt !== "string") {
      const why = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
      // Above the preparer's own limit: it is saved for someone with a higher one.
      if (action !== "approve" && data?.code === "APPROVAL_LIMIT_EXCEEDED") return waiting(why);
      return {
        error: `This ${noun} wasn't ${action === "approve" ? "approved" : "posted"}: ${why}`,
        ...(typeof data?.code === "string" ? { errorCode: data.code } : {}),
      };
    }
    return {
      record: {
        ...base,
        status: "Posted",
        // Only payroll approved by someone else says who submitted it.
        details: approvedTicketDetails(action === "approve" ? (base.details ?? {}) : withoutSubmitter(base.details ?? {}), {
          approvedBy: String(data.approvedBy ?? ""),
          approvedById: String(data.approvedById ?? ""),
          approvedAt: data.approvedAt,
        }),
      },
      ...(action === "approve" ? { note: ` Approved by ${String(data.approvedBy ?? "")}.` } : {}),
    };
  } catch {
    return { error: "Nothing was posted: the server couldn't be reached. Try again when you are back online." };
  }
}
