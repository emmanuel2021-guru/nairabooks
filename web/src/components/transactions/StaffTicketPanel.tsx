"use client";

/**
 * The parts of a staff time / expense ticket that other documents don't have: how the expenses
 * were paid and from which account, the customer the ticket is billed to, the approval and
 * billed-on notes, and paying the staff member back. Rules: staff-ticket-rules.ts; state:
 * useStaffTicketEditor.ts.
 */
import React from "react";
import Link from "next/link";
import { CheckCircle2, Info, Wallet } from "lucide-react";
import { DateField } from "@/components/transactions/DateField";
import { formatNaira } from "@/components/transactions/transactions-data";
import type { ReimbursePanelProps, StaffTicketPanelProps } from "@/components/transactions/useStaffTicketEditor";

const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:bg-surfaceAlt";
const PANEL = "rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3";
const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground shadow-card hover:bg-primaryHover disabled:opacity-50";

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
}

export function StaffTicketPanel(p: StaffTicketPanelProps) {
  return (
    <div className="space-y-4" data-testid="staff-ticket-panel">
      {p.approval.awaiting && (
        <p role="status" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warningSoft px-3 py-2 text-xs font-semibold text-ink">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <span>
            Waiting for approval
            {p.approval.submittedBy ? `: submitted by ${p.approval.submittedBy}` : ""}
            {p.approval.submittedAt ? ` on ${when(p.approval.submittedAt)}` : ""}. It posts nothing until a manager
            approves it. To change it, send it back to draft.
          </span>
        </p>
      )}
      {!p.approval.awaiting && p.approval.approvedBy && (
        <p className="flex items-start gap-2 text-xs text-mutedInk" data-testid="ticket-approved-note">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-positive" aria-hidden="true" />
          <span>
            Approved by {p.approval.approvedBy}
            {p.approval.approvedAt ? ` on ${when(p.approval.approvedAt)}` : ""}
            {p.approval.submittedBy ? ` (submitted by ${p.approval.submittedBy})` : ""}.
          </span>
        </p>
      )}
      {p.billedOn && (
        <p className="flex items-center gap-2 text-sm" data-testid="ticket-billed-on">
          <span className="rounded-full bg-positiveSoft px-2.5 py-0.5 text-xs font-semibold text-positive">Billed</span>
          <span className="text-inkBody">
            On{" "}
            <Link
              href={`/transactions/invoice-time-expenses/${encodeURIComponent(p.billedOn.id)}`}
              className="font-semibold text-ink underline underline-offset-2"
            >
              {p.billedOn.reference}
            </Link>
            . Take it off that invoice before changing or voiding this ticket.
          </span>
        </p>
      )}

      <fieldset disabled={p.locked} className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="ticket-paid-fields">
        <legend className="sr-only">How the expenses were paid and who the ticket is billed to</legend>
        <div>
          <label htmlFor="ticket-paid-by" className="block text-xs font-semibold text-ink">
            How was it paid?
          </label>
          <select id="ticket-paid-by" aria-describedby="ticket-paid-by-hint" value={p.method} onChange={(e) => p.onMethodChange(e.target.value)} className={FIELD}>
            {!p.methods.includes(p.method) && p.method && <option value={p.method}>{p.method}</option>}
            {p.methods.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <p id="ticket-paid-by-hint" className="mt-1 text-xs text-mutedInk">
            {p.paidBy === "staff"
              ? "Owed back to the staff member until they are paid back."
              : "It left the company's own account: nothing is owed to the staff member."}
          </p>
        </div>
        {p.paidBy !== "staff" && (
          <div>
            <label htmlFor="ticket-paid-from" className="block text-xs font-semibold text-ink">
              {p.paidBy === "card" ? "Card paid from (bank account)" : "Petty cash account"}
            </label>
            <select id="ticket-paid-from" value={p.paidFromCode} onChange={(e) => p.onPaidFromChange(e.target.value)} className={FIELD}>
              {!p.paidFromCode && <option value="">Choose the account</option>}
              {p.paidFromOptions.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
            {p.paidFromOptions.length === 0 && (
              <p className="mt-1 text-xs text-mutedInk">
                Your chart has no bank or cash account yet: the usual one is added when this posts.
              </p>
            )}
          </div>
        )}
        {p.billable && (
          <div>
            <label htmlFor="ticket-customer" className="block text-xs font-semibold text-ink">
              Customer to bill
            </label>
            <select id="ticket-customer" aria-describedby="ticket-customer-hint" value={p.customerId} onChange={(e) => p.onCustomerChange(e.target.value)} className={FIELD}>
              <option value="">{p.customerName && !p.customerId ? `${p.customerName} (not in Admin)` : "Choose a customer"}</option>
              {p.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <p id="ticket-customer-hint" className="mt-1 text-xs text-mutedInk">
              The ticket waits for this customer&apos;s next time &amp; expense invoice. Picking a job fills it in.
            </p>
          </div>
        )}
      </fieldset>
      {p.olderJobName && (
        <p className="text-xs text-mutedInk" data-testid="ticket-older-job">
          Job typed on this older ticket: <span className="font-semibold text-ink">{p.olderJobName}</span>
        </p>
      )}
    </div>
  );
}

/** Shown beside the buttons (outside the read-only form of a posted ticket). */
export function ReimbursePanel(r: ReimbursePanelProps) {
  const total = r.claims.filter((c) => r.picked.has(c.ticket.id)).reduce((s, c) => s + c.outstandingNgn, 0);
  return (
    <section aria-labelledby="ticket-reimburse-title" className={`${PANEL} space-y-3`} data-testid="ticket-reimburse">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="ticket-reimburse-title" className="text-sm font-semibold text-ink">
            Paying {r.staffName || "the staff member"} back
          </h3>
          <p className="text-xs text-mutedInk">
            {r.thisTicketOutstandingNgn > 0
              ? `${formatNaira(r.thisTicketOutstandingNgn)} on this ticket is still to pay back.`
              : "This ticket has been paid back in full."}
            {r.paidBack.length > 0 && (
              <>
                {" "}Paid by{" "}
                {r.paidBack.map((p, i) => (
                  <React.Fragment key={p.id}>
                    {i > 0 ? ", " : ""}
                    <Link href={`/transactions/write-checks/${encodeURIComponent(p.id)}`} className="font-semibold text-ink underline underline-offset-2">
                      {p.reference}
                    </Link>{" "}
                    ({formatNaira(p.amountNgn)})
                  </React.Fragment>
                ))}
                .
              </>
            )}
          </p>
        </div>
        {r.thisTicketOutstandingNgn > 0 && !r.open && (
          <button type="button" onClick={() => r.onOpen(true)} className={BUTTON}>
            <Wallet className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>Pay staff back</span>
          </button>
        )}
      </div>
      {r.done && (
        <p role="status" className="text-xs font-semibold text-positive">
          {r.done}
        </p>
      )}
      {r.open && (
        <div className="space-y-3 border-t border-borderSubtle pt-3">
          <fieldset>
            <legend className="text-xs font-semibold text-ink">Claims to pay back</legend>
            <ul className="mt-1.5 space-y-1.5">
              {r.claims.map((c) => (
                <li key={c.ticket.id}>
                  <label className="flex min-h-[36px] items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={r.picked.has(c.ticket.id)}
                      onChange={() => r.onTogglePicked(c.ticket.id)}
                      aria-label={`Pay back ${c.ticket.reference}, ${formatNaira(c.outstandingNgn)}`}
                      className="h-4 w-4 accent-night"
                    />
                    <span className="font-semibold">{c.ticket.reference}</span>
                    <span className="text-mutedInk">{c.ticket.date}</span>
                    <span className="ml-auto tabular-nums">{formatNaira(c.outstandingNgn)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="reimburse-from" className="block text-xs font-semibold text-ink">
                Paid from
              </label>
              <select id="reimburse-from" value={r.payFromCode} onChange={(e) => r.onPayFromChange(e.target.value)} className={FIELD}>
                {!r.payFromCode && <option value="">Choose the account</option>}
                {r.payFromOptions.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="reimburse-date" className="block text-xs font-semibold text-ink">
                Date paid
              </label>
              <DateField
                id="reimburse-date"
                value={r.date}
                onChange={r.onDateChange}
                wrapperClassName="mt-1.5"
                className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
              />
            </div>
          </div>
          {r.error && (
            <p role="alert" className="rounded-xl border border-destructive/30 bg-destructiveSoft px-3 py-2 text-xs font-semibold text-destructiveSoftInk">
              {r.error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={() => r.onOpen(false)} disabled={r.busy} className={BUTTON}>
              Cancel
            </button>
            <button type="button" onClick={r.onPay} disabled={r.busy || total <= 0} className={PRIMARY}>
              {r.busy ? "Posting…" : `Post payout of ${formatNaira(total)}`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
