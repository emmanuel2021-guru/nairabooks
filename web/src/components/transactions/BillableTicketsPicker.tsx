"use client";

/**
 * "Add billable time & expenses": staff time / expense tickets marked billable and not yet on
 * an invoice, to tick and add as invoice lines. Tickets for this customer or job (and inside
 * the work period, when one is set) are shown first; each ticket can be billed only once.
 */
import React from "react";
import { Clock3 } from "lucide-react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { formatNaira, type TransactionLineItem, type TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import {
  groupTicketsByStaff,
  ticketHours,
  ticketMatchesParty,
  ticketSelectionTotals,
  ticketToLines,
  unbilledTickets,
} from "@/components/transactions/time-billing";

interface BillableTicketsPickerProps {
  readonly invoiceId: string;
  readonly customerName: string;
  readonly jobId?: string;
  readonly jobName?: string;
  readonly periodFrom?: string;
  readonly periodTo?: string;
  /** Tickets already on this invoice's lines (not offered again). */
  readonly alreadyOnInvoice: readonly string[];
  readonly fallbackRate: number | null;
  readonly employees: readonly AdminRecord[];
  readonly timeAccount: string;
  readonly expenseAccount: string;
  readonly vatApplicable: boolean;
  readonly onAdd: (lines: readonly TransactionLineItem[]) => void;
}

function inPeriod(t: TransactionRecord, from?: string, to?: string): boolean {
  return (!from || t.date >= from) && (!to || t.date <= to);
}

export function BillableTicketsPicker(props: BillableTicketsPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [transactions, setTransactions] = React.useState<readonly TransactionRecord[]>(() => loadTransactions());
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set());
  const [onlyThisParty, setOnlyThisParty] = React.useState(true);
  const [markupText, setMarkupText] = React.useState("0");

  React.useEffect(() => {
    const refresh = () => setTransactions(loadTransactions());
    refresh();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
  }, []);

  const party = { customerName: props.customerName, jobId: props.jobId, jobName: props.jobName };
  const hasParty = Boolean(props.customerName || props.jobId);
  const available = unbilledTickets(transactions, props.invoiceId).filter((t) => !props.alreadyOnInvoice.includes(t.id));
  const shown = available
    .filter((t) => inPeriod(t, props.periodFrom, props.periodTo))
    .filter((t) => !onlyThisParty || !hasParty || ticketMatchesParty(t, party));
  const markupPct = Math.max(0, Number(markupText) || 0);
  const groups = groupTicketsByStaff(shown);
  const selected = ticketSelectionTotals(shown, picked);

  function setTicked(ids: readonly string[], on: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function add() {
    let n = 0;
    const stamp = Date.now().toString(36);
    const lines = shown
      .filter((t) => picked.has(t.id))
      .flatMap((t) =>
        ticketToLines(t, {
          markupPct,
          fallbackRate: props.fallbackRate,
          employees: props.employees,
          timeAccount: props.timeAccount,
          expenseAccount: props.expenseAccount,
          vatApplicable: props.vatApplicable,
          newId: () => `tkt-${t.id}-${stamp}-${++n}`,
        }),
      );
    if (lines.length > 0) props.onAdd(lines);
    setPicked(new Set());
    setOpen(false);
  }

  const countLabel = `${available.length} unbilled ticket${available.length === 1 ? "" : "s"}`;

  return (
    <div className="rounded-xl border border-dashed border-borderInteractive bg-surfaceAlt" data-testid="billable-tickets">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-medium text-ink"
      >
        <span className="inline-flex items-center gap-2">
          <Clock3 className="h-4 w-4 text-mutedInk" aria-hidden="true" />
          Add billable time &amp; expenses
        </span>
        <span className="text-xs text-mutedInk">{countLabel}</span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-borderSubtle px-4 py-3">
          <div className="flex flex-wrap items-end gap-4 text-xs">
            {hasParty && (
              <label className="inline-flex items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  checked={onlyThisParty}
                  onChange={(e) => setOnlyThisParty(e.target.checked)}
                  className="h-4 w-4 accent-night"
                />
                Only tickets for {props.jobName || props.customerName}
              </label>
            )}
            <div>
              <label htmlFor="tx-ticket-markup" className="block font-semibold text-ink">
                Markup on expenses (%)
              </label>
              <input
                id="tx-ticket-markup"
                type="number"
                min="0"
                step="any"
                value={markupText}
                onChange={(e) => setMarkupText(e.target.value)}
                aria-describedby="tx-ticket-markup-hint"
                className="mt-1 min-h-[44px] w-24 rounded-lg border border-borderInteractive bg-surface px-2 text-right text-xs font-semibold text-ink"
              />
            </div>
            <p id="tx-ticket-markup-hint" className="basis-full text-mutedInk">
              Costs billed at cost are passed on without VAT; with a markup they carry VAT like your time.
            </p>
            {(props.periodFrom || props.periodTo) && (
              <p className="text-mutedInk">
                Work period {props.periodFrom || "…"} to {props.periodTo || "…"}
              </p>
            )}
          </div>

          {shown.length === 0 ? (
            <p className="text-xs text-mutedInk">
              {available.length === 0
                ? "No billable tickets are waiting. Staff log them under Time & Expense tickets, marked “Billable to Customer”."
                : "No tickets match. Untick the customer filter or widen the work period."}
            </p>
          ) : (
            <div className="space-y-3">
              {groups.map((g) => {
                const ids = g.tickets.map((t) => t.id);
                const allTicked = ids.every((id) => picked.has(id));
                const groupId = `tx-ticket-group-${g.who.replace(/\W+/g, "-")}`;
                return (
                  <section key={g.who} aria-labelledby={groupId} className="rounded-lg border border-borderSubtle bg-surface">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderSubtle px-3 py-2 text-xs">
                      <label className="inline-flex min-h-[32px] cursor-pointer items-center gap-2 font-semibold text-ink">
                        <input
                          type="checkbox"
                          aria-label={`Tick all tickets for ${g.who}`}
                          checked={allTicked}
                          onChange={(e) => setTicked(ids, e.target.checked)}
                          className="h-4 w-4 accent-night"
                        />
                        <span id={groupId}>{g.who}</span>
                      </label>
                      <span className="tabular-nums text-mutedInk">
                        {g.tickets.length} ticket{g.tickets.length === 1 ? "" : "s"}
                        {g.hours > 0 ? ` · ${g.hours} hr${g.hours === 1 ? "" : "s"}` : ""}
                        {g.expensesNgn > 0 ? ` · ${formatNaira(g.expensesNgn)} costs` : ""}
                      </span>
                    </div>
                    <ul className="divide-y divide-borderSubtle">
                      {g.tickets.map((t) => {
                        const hours = ticketHours(t);
                        const id = `tx-ticket-${t.id}`;
                        return (
                          <li key={t.id} className="flex items-start gap-3 px-3 py-2 text-xs">
                            <input
                              id={id}
                              type="checkbox"
                              checked={picked.has(t.id)}
                              onChange={(e) => setTicked([t.id], e.target.checked)}
                              className="mt-0.5 h-4 w-4 accent-night"
                            />
                            <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                              <span className="font-semibold tabular-nums text-ink">
                                {t.date} · {t.reference}
                              </span>
                              <span className="block text-mutedInk">
                                {hours > 0 ? `${hours} hr${hours === 1 ? "" : "s"}` : "No hours"}
                                {t.amountNgn > 0 ? ` · ${formatNaira(t.amountNgn)} costs` : ""}
                                {t.details?.jobRef ? ` · ${t.details.jobRef}` : ""}
                              </span>
                              {t.memo && <span className="block truncate text-mutedInk">{t.memo}</span>}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            {selected.count > 0 && (
              <p className="text-xs tabular-nums text-mutedInk" data-testid="ticket-selection-total">
                {selected.count} ticked
                {selected.hours > 0 ? ` · ${selected.hours} hr${selected.hours === 1 ? "" : "s"}` : ""}
                {selected.expensesNgn > 0 ? ` · ${formatNaira(selected.expensesNgn)} costs` : ""}
              </p>
            )}
            <button
              type="button"
              onClick={add}
              disabled={picked.size === 0}
              className="inline-flex min-h-[44px] items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              Add {picked.size > 0 ? picked.size : ""} to invoice
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
