"use client";

/** Pieces shared by the payroll batch page (PayrollBatchPanel.tsx) and the single payslip (PayslipPanel.tsx). */
import React from "react";
import { CheckCircle2, Info } from "lucide-react";
import { periodLabel } from "@/components/transactions/payroll-batch-rules";

export const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:bg-surfaceAlt";
export const LABEL = "block text-xs font-semibold text-ink";
export const PANEL = "rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3";
export const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50";

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
}

export const displayDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
};

/** The month a payment is for. */
export function PayPeriodSelect({
  id,
  value,
  options,
  onChange,
  disabled,
}: {
  readonly id: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly onChange: (period: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className={LABEL}>Month paid for</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={FIELD}>
        {!value && <option value="">Pick a month</option>}
        {options.map((p) => (
          <option key={p} value={p}>{periodLabel(p)}</option>
        ))}
      </select>
    </div>
  );
}

/** Waiting for approval, or who approved or posted it. */
export function PayrollApprovalNote(p: {
  readonly awaiting: boolean;
  readonly submittedBy: string;
  readonly submittedAt: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
  /** "Nobody is paid" or "They aren't paid". */
  readonly nobody: string;
}) {
  if (p.awaiting) {
    return (
      <p role="status" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warningSoft px-3 py-2 text-xs font-semibold text-ink">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
        <span>
          Waiting for approval{p.submittedBy ? `: submitted by ${p.submittedBy}` : ""}
          {p.submittedAt ? ` on ${when(p.submittedAt)}` : ""}. {p.nobody} and nothing posts until
          someone else approves it. To change it, send it back to draft.
        </span>
      </p>
    );
  }
  if (!p.approvedBy) return null;
  return (
    <p data-testid="payroll-approved-note" className="flex items-start gap-2 text-xs text-mutedInk">
      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-positive" aria-hidden="true" />
      <span>
        {p.submittedBy ? "Approved" : "Posted"} by {p.approvedBy}
        {p.approvedAt ? ` on ${when(p.approvedAt)}` : ""}
        {p.submittedBy ? ` (submitted by ${p.submittedBy})` : ", without a second person's approval"}.
      </span>
    </p>
  );
}
