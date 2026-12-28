/**
 * The printed A4 documents, one layout per kind of transaction. Pure: everything shown
 * comes from the props, so the same record always prints the same page.
 */
import React from "react";
import type { CompanyProfile } from "@/lib/company-profile";
import { VAT_TYPES, computePayslip, computeRecordTotals } from "@/lib/posting-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import {
  AmountInWords,
  Letterhead,
  NotesFooter,
  Paper,
  PartyBlock,
  Signatures,
  TotalsBlock,
  clean,
  formatDate,
  naira,
  statusStamp,
  userNotes,
  type PrintParty,
} from "./parts";
import { PRINTABLE_TYPES, printedLines } from "./print-documents";
import { StockCountDocument } from "./stock-count-documents";
import { BuildDocument } from "./build-documents";
import { payCycleLabel, type YearToDate } from "@/components/transactions/payslip-rules";
import { payslipKind, payRates, payTypeOf, periodLabel } from "@/components/transactions/payroll-batch-rules";
import { staffPayLines } from "@/lib/payroll-batch-posting";
import { parseJournal } from "@/components/transactions/cheque-void-rules";
import {
  activeRequisitionLines,
  convertedOrders,
  lineTotalNgn,
  requisitionStage,
  stageLabel,
} from "@/components/transactions/requisition-rules";
import { NAIRA_DENOMINATIONS, cashCountTotal, depositMoney, parseCashCount } from "@/components/transactions/deposit-rules";
import {
  RUN_STAGE_LABELS,
  remittanceRows,
  runStageOf,
  runSupplierGroups,
  runTotals,
  type SupplierBank,
} from "@/components/transactions/payment-run-rules";

export interface PrintDocumentProps {
  readonly tx: TransactionRecord;
  readonly company: CompanyProfile;
  /** The customer, supplier or employee record, when it exists in Admin. */
  readonly party?: PrintParty;
  /** Invoices: what is still unpaid; omit when unknown. */
  readonly balanceDueNgn?: number;
  /** Receipts / payments: what is left on each settled invoice or bill, by its record id. */
  readonly remainingByDocument?: Readonly<Record<string, number>>;
  /** Invoices: the job the work was for ("JOB-088 — Ikoyi Boutique Hotel Fitout"). */
  readonly jobLabel?: string;
  /** Payment runs: each supplier's bank details (name in lower case → bank). */
  readonly supplierBanks?: Readonly<Record<string, SupplierBank>>;
  /** Payslips: the person's pay so far this year, this payslip included. */
  readonly yearToDate?: YearToDate;
  /** Another document for the same record: a supplier payment's WHT credit note. */
  readonly variant?: "wht-certificate";
}

/**
 * The work an invoice bills, for the customer's accounts team to match it: the work period,
 * their PO / project reference and the job. Empty rows are left out.
 */
export function invoiceWorkRows(
  tx: Pick<TransactionRecord, "details">,
  jobLabel?: string,
): { readonly label: string; readonly value: string }[] {
  const from = clean(tx.details?.periodFrom);
  const to = clean(tx.details?.periodTo);
  const period = from && to ? `${formatDate(from)} – ${formatDate(to)}` : from ? `From ${formatDate(from)}` : to ? `Up to ${formatDate(to)}` : "";
  return [
    { label: "Work period", value: period },
    { label: "Your PO / ref", value: clean(tx.details?.projectJobCode) || clean(tx.details?.customerPoRef) },
    { label: "Job", value: clean(jobLabel) },
  ].filter((r) => r.value);
}

const th = "py-2 px-3 text-right font-semibold";
const td = "py-2 px-3 text-right tabular-nums";

function LinesTable({
  head,
  rows,
}: {
  readonly head: readonly string[];
  readonly rows: readonly (readonly React.ReactNode[])[];
}) {
  return (
    <table className="mt-6 w-full border-collapse text-left">
      <thead>
        <tr className="border-b border-slate-300 text-xs uppercase tracking-wide text-slate-500">
          {head.map((h, i) => (
            <th key={h} scope="col" className={i === 0 ? "py-2 pr-3 font-semibold" : th}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((cells, r) => (
          <tr key={r} className="border-b border-slate-200 align-top">
            {cells.map((c, i) => (
              <td key={i} className={i === 0 ? "py-2 pr-3" : td}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function itemRows(tx: TransactionRecord, vatShown: boolean) {
  const lines = printedLines(tx.typeId, tx.lineItems);
  if (lines.length === 0) {
    const total = computeRecordTotals(tx).subtotal;
    return [[userNotes(tx) || tx.reference, "1", naira(total), vatShown ? "7.5%" : "—", naira(total)]];
  }
  return lines.map((l) => [
    clean(l.description) || "Item",
    String(l.quantity),
    naira(l.unitPriceNgn),
    vatShown && l.vatApplicable !== false ? "7.5%" : "—",
    naira(l.quantity * l.unitPriceNgn),
  ]);
}

function BankDetails({ company, reference }: { readonly company: CompanyProfile; readonly reference: string }) {
  const bank = company.bank;
  return (
    <>
      <p className="font-semibold uppercase tracking-wide text-slate-500">How to pay</p>
      {bank.bankName || bank.accountNumber ? (
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3">
          {bank.bankName ? (
            <>
              <dt className="text-slate-500">Bank</dt>
              <dd>{bank.bankName}</dd>
            </>
          ) : null}
          {bank.accountName ? (
            <>
              <dt className="text-slate-500">Account name</dt>
              <dd>{bank.accountName}</dd>
            </>
          ) : null}
          {bank.accountNumber ? (
            <>
              <dt className="text-slate-500">Account number</dt>
              <dd className="font-semibold tabular-nums">{bank.accountNumber}</dd>
            </>
          ) : null}
          <dt className="text-slate-500">Reference</dt>
          <dd className="tabular-nums">{reference}</dd>
        </dl>
      ) : (
        <p className="mt-1">Please quote {reference} with your payment.</p>
      )}
    </>
  );
}

/** Customer invoices, quotations and credit notes; and purchase orders / debit notes to suppliers. */
export function InvoiceDocument({ tx, company, party, balanceDueNgn, jobLabel }: PrintDocumentProps) {
  const meta = PRINTABLE_TYPES[tx.typeId];
  const toSupplier = meta?.kind === "supplier-document";
  const totals = computeRecordTotals(tx);
  const baseTitle = meta?.title ?? "Invoice";
  const title = baseTitle === "Invoice" && totals.vatAmount > 0 ? "Tax Invoice" : baseTitle;
  const isInvoice = /Invoice/.test(baseTitle);
  const terms = clean(tx.details?.paymentTerms);
  const workRows = invoiceWorkRows(tx, jobLabel);
  const partyHeading =
    baseTitle === "Quotation" ? "Prepared for" : baseTitle === "Purchase Order" ? "Supplier" : toSupplier ? "To" : "Bill to";

  // Documents outside VAT (a finance charge) show no "VAT ₦0.00" row; VAT documents always do.
  const showVatRow = totals.vatAmount > 0 || VAT_TYPES.has(tx.typeId);
  const totalRows = [
    { label: "Subtotal", value: naira(totals.subtotal) },
    ...(showVatRow ? [{ label: "VAT (7.5%)", value: naira(totals.vatAmount) }] : []),
    { label: "Total", value: naira(totals.grandTotal), strong: true },
  ];
  const isDebitNote = tx.typeId === "vendor-credit-memos";
  if (totals.whtAmount > 0 && !toSupplier) {
    totalRows.push(
      { label: `Less WHT (${tx.whtRatePct}%) withheld by you`, value: `−${naira(totals.whtAmount)}` },
      { label: "Amount payable", value: naira(totals.grandTotal - totals.whtAmount), strong: true },
    );
  } else if (totals.whtAmount > 0 && isDebitNote) {
    // The bill held WHT back, so the credit nets it off as well.
    totalRows.push(
      { label: "Less WHT held back on the bill", value: `−${naira(totals.whtAmount)}` },
      { label: "Net credit", value: naira(totals.grandTotal - totals.whtAmount), strong: true },
    );
  }

  return (
    <Paper label={`${title} ${tx.reference}`}>
      <Letterhead
        company={company}
        title={title}
        stamp={statusStamp(tx)}
        meta={[
          { label: "Number", value: tx.reference, strong: true },
          { label: "Date", value: formatDate(tx.date) },
          { label: baseTitle === "Purchase Order" ? "Expected by" : "Due date", value: isInvoice || baseTitle === "Purchase Order" ? formatDate(tx.dueDate) : "", strong: true },
          { label: "Terms", value: isInvoice ? terms : baseTitle === "Purchase Order" ? terms || clean(tx.paymentMethod) : "" },
          ...(isDebitNote
            ? [
                { label: "Against bill", value: clean(tx.details?.originalBill) },
                { label: "Reason", value: clean(tx.details?.creditReason) },
              ]
            : []),
        ]}
      />
      <div className="flex flex-wrap justify-between gap-6">
        <PartyBlock heading={partyHeading} party={party} fallbackName={tx.counterparty} />
        {baseTitle === "Purchase Order" && clean(tx.details?.shipToWarehouse) ? (
          <section aria-label="Deliver to" className="mt-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Deliver to</p>
            <p className="mt-1">{clean(tx.details?.shipToWarehouse)}</p>
            {clean(tx.details?.shipVia) ? <p className="text-xs text-slate-600">Via {clean(tx.details?.shipVia)}</p> : null}
          </section>
        ) : null}
        {isInvoice && workRows.length > 0 ? (
          <section aria-label="Work billed" className="mt-6 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Work billed</p>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              {workRows.map((r) => (
                <React.Fragment key={r.label}>
                  <dt className="text-slate-500">{r.label}</dt>
                  <dd>{r.value}</dd>
                </React.Fragment>
              ))}
            </dl>
          </section>
        ) : null}
      </div>
      <LinesTable
        head={["Description", tx.lineItems.some((l) => l.lineKind === "time") ? "Qty / Hrs" : "Qty", "Unit price", "VAT", "Amount"]}
        rows={itemRows(tx, totals.vatAmount > 0)}
      />
      <TotalsBlock
        rows={totalRows}
        highlight={balanceDueNgn !== undefined ? { label: "Balance due", value: naira(balanceDueNgn) } : undefined}
      />
      <NotesFooter
        company={company}
        notes={userNotes(tx)}
        thanks={!toSupplier}
        left={isInvoice ? <BankDetails company={company} reference={tx.reference} /> : null}
      />
      {toSupplier ? <Signatures roles={["Authorised by"]} /> : null}
    </Paper>
  );
}

/** Settlement lines (receipts and payments): which invoice/bill each one pays, or a direct item. */
function settlementRows(tx: TransactionRecord, remaining: Readonly<Record<string, number>> | undefined, docWord: string) {
  return printedLines(tx.typeId, tx.lineItems).map((l) => {
    if (l.entryKind === "supplier-advance") {
      return ["Advance towards the next bill", "", naira(l.quantity * l.unitPriceNgn), ""];
    }
    const settles = l.entryKind !== "manual-item" && Boolean(l.linkedTxId || l.entryKind === "invoice-link");
    const amount = l.quantity * l.unitPriceNgn;
    const left = settles && l.linkedTxId && remaining ? remaining[l.linkedTxId] : undefined;
    return [
      settles ? `${docWord} ${clean(l.description)}` : clean(l.description) || "Item",
      settles ? "" : String(l.quantity),
      naira(amount),
      left === undefined ? "" : naira(left),
    ];
  });
}

/** Money received from a customer. */
export function ReceiptDocument({ tx, company, party, remainingByDocument }: PrintDocumentProps) {
  const totals = computeRecordTotals(tx);
  const received = totals.grandTotal - totals.whtAmount;
  const rows = settlementRows(tx, remainingByDocument, "Payment for invoice");
  const showRemaining = rows.some((r) => r[3] !== "");
  return (
    <Paper label={`Receipt ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Receipt"
        stamp={statusStamp(tx)}
        meta={[
          { label: "Receipt no.", value: tx.reference, strong: true },
          { label: "Date", value: formatDate(tx.date) },
          { label: "Paid by", value: clean(tx.paymentMethod) },
          { label: "Bank reference", value: clean(tx.details?.bankReference) },
        ]}
      />
      <PartyBlock heading="Received from" party={party} fallbackName={tx.counterparty} />
      <LinesTable
        head={showRemaining ? ["For", "Qty", "Amount", "Still owed"] : ["For", "Qty", "Amount"]}
        rows={showRemaining ? rows : rows.map((r) => r.slice(0, 3))}
      />
      <TotalsBlock
        rows={[
          ...(totals.vatAmount > 0
            ? [
                { label: "Subtotal", value: naira(totals.subtotal) },
                { label: "VAT (7.5%)", value: naira(totals.vatAmount) },
              ]
            : []),
          ...(totals.whtAmount > 0
            ? [{ label: `WHT (${tx.whtRatePct}%) withheld by customer`, value: naira(totals.whtAmount) }]
            : []),
        ]}
        highlight={{ label: "Amount received", value: naira(received) }}
      />
      <AmountInWords amount={received} />
      <NotesFooter company={company} notes={userNotes(tx)} />
      <Signatures roles={["Received by"]} />
    </Paper>
  );
}

/** "Less WHT (5%) deducted", without the rate when lines differ or it was doubled (no TIN). */
function voucherWhtLabel(tx: PrintDocumentProps["tx"]): string {
  const doc = Number(tx.whtRatePct) || 0;
  // Only cheques carry rates per line on a voucher (a supplier payment uses the one rate).
  if (tx.typeId !== "write-checks") return `Less WHT (${doc}%) deducted`;
  const rates = new Set(
    tx.lineItems.filter((l) => l.unitPriceNgn > 0).map((l) => (l.whtRatePct === undefined ? doc : Number(l.whtRatePct))),
  );
  const doubled = tx.details?.whtDoubled === "true";
  if (rates.size > 1) return "Less WHT deducted";
  const rate = rates.size === 1 ? [...rates][0]! : doc;
  return `Less WHT (${doubled ? rate * 2 : rate}%) deducted`;
}

/** Money paid out (vendor payments, cheques and direct payouts), signed off before and after. */
export function PaymentVoucherDocument({ tx, company, party, remainingByDocument }: PrintDocumentProps) {
  const totals = computeRecordTotals(tx);
  const paid = totals.grandTotal - totals.whtAmount;
  // A supplier payment may be partly covered by an advance paid earlier.
  const advanceUsed = tx.typeId === "payments" ? Math.min(Math.max(0, Number(tx.details?.advanceAppliedNgn ?? 0) || 0), paid) : 0;
  const voucherPaid = Math.round((paid - advanceUsed) * 100) / 100;
  const d = party?.details ?? {};
  const rows =
    tx.typeId === "payments"
      ? settlementRows(tx, remainingByDocument, "Bill")
      : itemRows(tx, totals.vatAmount > 0).map((r) => [r[0], r[1], r[4], ""]);
  const showRemaining = rows.some((r) => r[3] !== "");
  return (
    <Paper label={`Payment Voucher ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Payment Voucher"
        stamp={statusStamp(tx)}
        meta={[
          { label: "Voucher no.", value: tx.reference, strong: true },
          { label: "Date", value: formatDate(tx.date) },
          { label: "Paid by", value: clean(tx.paymentMethod) },
          {
            label: "From account",
            value: clean(tx.details?.payFromAccountLabel) || clean(tx.details?.payingBank) || clean(tx.details?.bankAccount),
          },
          { label: "Bank reference", value: clean(tx.details?.bankReference) },
          { label: "Cheque no.", value: clean(tx.details?.chequeNumber) },
          { label: "NIP session", value: clean(tx.details?.nipSessionId) },
        ]}
      />
      <PartyBlock
        heading="Pay to"
        party={party}
        fallbackName={tx.counterparty}
        extra={[clean(d.remitBank) ? `Bank: ${clean(d.remitBank)}` : ""]}
      />
      <LinesTable
        head={showRemaining ? ["Being payment for", "Qty", "Amount", "Still owed"] : ["Being payment for", "Qty", "Amount"]}
        rows={showRemaining ? rows : rows.map((r) => r.slice(0, 3))}
      />
      <TotalsBlock
        rows={[
          { label: "Gross amount", value: naira(totals.grandTotal) },
          ...(totals.vatAmount > 0 ? [{ label: "of which VAT (7.5%)", value: naira(totals.vatAmount) }] : []),
          ...(totals.whtAmount > 0
            ? [{ label: voucherWhtLabel(tx), value: `−${naira(totals.whtAmount)}` }]
            : []),
          ...(advanceUsed > 0 ? [{ label: "Less advance paid earlier", value: `−${naira(advanceUsed)}` }] : []),
        ]}
        highlight={{ label: "Net amount paid", value: naira(voucherPaid) }}
      />
      <AmountInWords amount={voucherPaid} />
      {userNotes(tx) ? <p className="mt-4 text-xs text-slate-700">Notes: {userNotes(tx)}</p> : null}
      <Signatures roles={["Prepared by", "Checked by", "Approved by", "Received by (payee)"]} />
    </Paper>
  );
}

/**
 * The WHT credit note for a supplier payment: the supplier keeps it to claim the tax withheld
 * as a credit. Payer and supplier TINs, what the tax was worked out on, the rate and the amount.
 */
export function WhtCertificateDocument({ tx, company, party }: PrintDocumentProps) {
  const totals = computeRecordTotals(tx);
  const rate = Number(tx.whtRatePct) || 0;
  const base = rate > 0 ? Math.round((totals.whtAmount * 10000) / rate) / 100 : 0;
  const d = party?.details ?? {};
  const supplierTin = clean(d.tinNumber) || clean(tx.details?.vendorTin);
  const [y, m] = tx.date.split("-").map(Number);
  const due = y && m ? `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-21` : "";
  const bills = printedLines(tx.typeId, tx.lineItems)
    .filter((l) => l.linkedTxId)
    .map((l) => clean(l.description))
    .filter(Boolean);
  return (
    <Paper label={`WHT credit note ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Withholding Tax Credit Note"
        stamp={statusStamp(tx)}
        meta={[
          { label: "Payment no.", value: tx.reference, strong: true },
          { label: "Date of payment", value: formatDate(tx.date) },
          { label: "Our TIN", value: clean(company.tinNumber) },
          { label: "Pay to tax office by", value: due ? formatDate(due) : "" },
        ]}
      />
      <PartyBlock
        heading="Tax withheld from"
        party={party}
        fallbackName={tx.counterparty}
        extra={[supplierTin ? `TIN: ${supplierTin}` : "TIN: not on record"]}
      />
      <LinesTable
        head={["Being payment for", "Amount taxed", "Rate", "WHT withheld"]}
        rows={[[bills.length > 0 ? `Bill${bills.length === 1 ? "" : "s"} ${bills.join(", ")}` : "Goods and services supplied", naira(base), `${rate}%`, naira(totals.whtAmount)]]}
      />
      <TotalsBlock rows={[]} highlight={{ label: "Withholding tax withheld", value: naira(totals.whtAmount) }} />
      <AmountInWords amount={totals.whtAmount} />
      <p className="mt-4 text-xs text-slate-700">
        We withheld this tax when paying you and pay it to the tax office on your behalf. Keep this note to claim the amount
        as a credit against your own tax.
      </p>
      <Signatures roles={["Authorised by", "Date"]} />
    </Paper>
  );
}

/** Goods received into the store from a supplier. */
export function GoodsReceivedDocument({ tx, company, party }: PrintDocumentProps) {
  const totals = computeRecordTotals(tx);
  return (
    <Paper label={`Goods Received Note ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Goods Received Note"
        stamp={statusStamp(tx)}
        meta={[
          { label: "GRN no.", value: tx.reference, strong: true },
          { label: "Date received", value: formatDate(tx.date) },
        ]}
      />
      <PartyBlock heading="Supplier" party={party} fallbackName={tx.counterparty} />
      <LinesTable
        head={["Item", "Qty received", "Unit cost", "Value"]}
        rows={itemRows(tx, false).map((r) => [r[0], r[1], r[2], r[4]])}
      />
      <TotalsBlock rows={[{ label: "Value received (before VAT)", value: naira(totals.subtotal), strong: true }]} />
      {userNotes(tx) ? <p className="mt-4 text-xs text-slate-700">Notes: {userNotes(tx)}</p> : null}
      <Signatures roles={["Received by", "Checked by", "Storekeeper"]} />
    </Paper>
  );
}

interface PayslipPageProps {
  readonly company: CompanyProfile;
  readonly label: string;
  readonly stamp: string;
  readonly number: string;
  readonly period: string;
  readonly payDate: string;
  readonly payCycle: string;
  readonly facts: readonly (readonly [string, string])[];
  readonly earnings: readonly (readonly [string, number])[];
  readonly gross: number;
  readonly deductions: readonly (readonly [string, number])[];
  readonly net: number;
  readonly employerPension: string;
  readonly yearToDate?: YearToDate;
}

function PayslipPage(p: PayslipPageProps) {
  const deductions = p.deductions.reduce((s, [, n]) => s + n, 0);
  return (
    <Paper label={p.label}>
      <Letterhead
        company={p.company}
        title="Payslip"
        stamp={p.stamp}
        meta={[
          { label: "Payslip no.", value: p.number, strong: true },
          { label: "Pay period", value: p.period },
          { label: "Pay date", value: p.payDate },
          { label: "Pay cycle", value: p.payCycle },
        ]}
      />
      <section aria-label="Employee" className="mt-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
          {p.facts
            .filter(([, v]) => v)
            .map(([label, value]) => (
              <React.Fragment key={label}>
                <dt className="text-slate-500">{label}</dt>
                <dd className={label === "Employee" ? "font-semibold" : ""}>{value}</dd>
              </React.Fragment>
            ))}
        </dl>
      </section>
      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <section aria-label="Earnings">
          <LinesTable
            head={["Earnings", "Amount"]}
            rows={[
              ...p.earnings.map(([what, n]) => [what, naira(n)]),
              [<strong key="g">Gross pay</strong>, <strong key="gv">{naira(p.gross)}</strong>],
            ]}
          />
        </section>
        <section aria-label="Deductions">
          <LinesTable
            head={["Deductions", "Amount"]}
            rows={[
              ...p.deductions.map(([what, n]) => [what, naira(n)]),
              [<strong key="d">Total deductions</strong>, <strong key="dv">{naira(deductions)}</strong>],
            ]}
          />
        </section>
      </div>
      <TotalsBlock rows={[]} highlight={{ label: "Net pay", value: naira(p.net) }} />
      <AmountInWords amount={p.net} />
      {p.employerPension ? <p className="mt-4 text-xs text-slate-600">{p.employerPension}</p> : null}
      {p.yearToDate ? (
        <section aria-label={`So far in ${p.yearToDate.year}`} className="mt-4">
          <LinesTable
            head={[`So far in ${p.yearToDate.year}`, "Gross pay", "PAYE tax", "Pension", "NHF", "Net pay"]}
            rows={[
              [
                "This payslip included",
                naira(p.yearToDate.gross),
                naira(p.yearToDate.paye),
                naira(p.yearToDate.pension),
                naira(p.yearToDate.nhf),
                naira(p.yearToDate.net),
              ],
            ]}
          />
        </section>
      ) : null}
      <Signatures roles={["Authorised by", "Received by (employee)"]} />
    </Paper>
  );
}

/** "Access Bank · 0123456789" from the bank and account number, whichever are known. */
const bankText = (bank?: string, account?: string) => [clean(bank), clean(account)].filter(Boolean).join(" · ");

/** A staff member's payslip for one pay run. */
export function PayslipDocument({ tx, company, party, yearToDate }: PrintDocumentProps) {
  const slip = computePayslip(tx.details);
  const d = party?.details ?? {};
  const [name, role] = tx.counterparty.split("—").map((s) => s.trim());
  const bonusOnly = payslipKind(tx.details?.payFrequency) === "bonus";
  const paidOnly = (rows: readonly (readonly [string, number])[]) => rows.filter(([, n]) => n > 0);
  const pay: [string, number][] = [
    ["Basic salary", slip.basic],
    ["Housing allowance", slip.housing],
    ["Transport allowance", slip.transport],
  ];
  return (
    <PayslipPage
      company={company}
      label={`Payslip ${tx.reference}`}
      stamp={statusStamp(tx)}
      number={tx.reference}
      period={periodLabel(tx.details?.payPeriod || tx.date.slice(0, 7))}
      payDate={formatDate(tx.date)}
      payCycle={bonusOnly ? clean(tx.details?.payFrequency) : payCycleLabel(tx.details?.payFrequency)}
      facts={[
        ["Employee", party?.name || name || tx.counterparty],
        ["Job title", clean(d.jobTitle) || role || ""],
        ["Department", clean(d.department)],
        ["Pension (PFA)", clean(tx.details?.pfaName) || clean(d.pfaName)],
        ["RSA PIN", clean(d.rsaPin)],
        ["Paid into", bankText(d.salaryBankName, d.salaryAccountNumber)],
        ["Unpaid days", slip.unpaidDays > 0 ? String(slip.unpaidDays) : ""],
      ]}
      earnings={[
        ...(bonusOnly ? paidOnly(pay) : pay),
        ...paidOnly([
          // Older bonus payslips kept the bonus under other allowances.
          [bonusOnly && slip.bonus === 0 ? "Bonus" : "Other allowances", slip.other],
          ["Overtime", slip.overtime],
          ["Bonus", slip.bonus],
        ]),
      ]}
      gross={slip.gross}
      deductions={[
        ["PAYE tax", slip.paye],
        ...paidOnly([
          [`Pension (employee ${slip.rates.pensionEmployee}%)`, slip.employeePension],
          [`NHF (${slip.rates.nhf}% of basic)`, slip.nhf],
          ["Loan repayment", slip.loanRepayment],
          ["Union dues", slip.unionDues],
          [clean(tx.details?.otherDeductionFor) || "Other deduction", slip.otherDeduction],
        ]),
      ]}
      net={slip.netPay}
      employerPension={
        slip.employerPension > 0
          ? `Your employer also paid ${naira(slip.employerPension)} (${slip.rates.pensionEmployer}%) into your pension, on top of your pay.`
          : ""
      }
      yearToDate={yearToDate}
    />
  );
}

/**
 * Everyone's payslip on a payroll batch, one page each. A batch saved before staff were picked
 * from Admin has no payslips, so it prints as the list it was saved with.
 */
export function PayrollBatchDocument({ tx, company }: PrintDocumentProps) {
  const staff = staffPayLines(tx.lineItems);
  const period = periodLabel(tx.details?.payPeriod || tx.date.slice(0, 7));
  if (staff.length === 0) {
    return (
      <Paper label={`Payroll batch ${tx.reference}`}>
        <Letterhead
          company={company}
          title="Payroll Batch"
          stamp={statusStamp(tx)}
          meta={[
            { label: "Batch no.", value: tx.reference, strong: true },
            { label: "Pay period", value: period },
            { label: "Pay date", value: formatDate(tx.date) },
          ]}
        />
        <LinesTable head={["Paid to", "Amount"]} rows={tx.lineItems.map((l) => [l.description, naira(l.quantity * l.unitPriceNgn)])} />
        <TotalsBlock rows={[]} highlight={{ label: "Total paid", value: naira(tx.amountNgn) }} />
      </Paper>
    );
  }
  const rates = payRates(tx.details ?? {});
  return (
    <>
      {staff.map(({ id, description, pay }, i) => (
        <div key={id} className={i > 0 ? "mt-8 print:mt-0 print:break-before-page" : ""}>
          <PayslipPage
            company={company}
            label={`Payslip for ${description}`}
            stamp={statusStamp(tx)}
            number={`${tx.reference}/${i + 1}`}
            period={period}
            payDate={formatDate(tx.date)}
            payCycle={payTypeOf(tx.paymentMethod) === "Bonus" ? "Bonus" : "Monthly"}
            facts={[
              ["Employee", description],
              ["Staff ID", pay.staffCode],
              ["Job title", pay.jobTitle],
              ["Department", pay.department],
              ["Pension (PFA)", pay.pfaName],
              ["RSA PIN", pay.rsaPin],
              ["Paid into", bankText(pay.bankName, pay.accountNumber)],
              ["Unpaid days", pay.unpaidDays > 0 ? String(pay.unpaidDays) : ""],
            ]}
            earnings={(
              [
                ["Basic salary", pay.basic],
                ["Housing allowance", pay.housing],
                ["Transport allowance", pay.transport],
                ["Other allowances", pay.other],
                ["Overtime", pay.overtime],
                ["Bonus", pay.bonus],
              ] as const
            ).filter(([, n]) => n > 0)}
            gross={pay.gross}
            deductions={[
              ["PAYE tax", pay.paye],
              ...(
                [
                  [`Pension (employee ${rates.pensionEmployeePct}%)`, pay.employeePension],
                  [`NHF (${rates.nhfPct}% of basic)`, pay.nhf],
                  ["Loan repayment", pay.loanRepayment],
                ] as const
              ).filter(([, n]) => n > 0),
            ]}
            net={pay.net}
            employerPension={
              pay.employerPension > 0
                ? `Your employer also pays ${naira(pay.employerPension)} (${rates.pensionEmployerPct}%) into your pension, on top of your pay.`
                : ""
            }
          />
        </div>
      ))}
    </>
  );
}

/** A manual journal entry, for the file and for audit. */
export function JournalVoucherDocument({ tx, company }: PrintDocumentProps) {
  const lines = tx.lineItems.filter((l) => (l.debitNgn ?? 0) !== 0 || (l.creditNgn ?? 0) !== 0);
  const dr = lines.reduce((s, l) => s + (l.debitNgn ?? 0), 0);
  const cr = lines.reduce((s, l) => s + (l.creditNgn ?? 0), 0);
  return (
    <Paper label={`Journal Voucher ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Journal Voucher"
        stamp={statusStamp(tx)}
        meta={[
          { label: "Voucher no.", value: tx.reference, strong: true },
          { label: "Date", value: formatDate(tx.date) },
          { label: "Ledger voucher", value: clean(tx.voucherNumber) },
        ]}
      />
      <section aria-label="Narrative" className="mt-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Narrative</p>
        <p className="mt-1 text-base font-semibold">{tx.counterparty}</p>
        {userNotes(tx) ? <p className="text-slate-700">{userNotes(tx)}</p> : null}
      </section>
      <LinesTable
        head={["Account", "Line description", "Debit", "Credit"]}
        rows={[
          ...lines.map((l) => [
            clean(l.accountCode),
            clean(l.description),
            l.debitNgn ? naira(l.debitNgn) : "",
            l.creditNgn ? naira(l.creditNgn) : "",
          ]),
          [<strong key="t">Totals</strong>, "", <strong key="d">{naira(dr)}</strong>, <strong key="c">{naira(cr)}</strong>],
        ]}
      />
      <Signatures roles={["Prepared by", "Reviewed by", "Approved by"]} />
    </Paper>
  );
}

/** Cash, cheques and POS takings paid into the bank: the slip the teller stamps. */
export function DepositSlipDocument({ tx, company }: PrintDocumentProps) {
  const lines = tx.lineItems.filter((l) => l.selected !== false && ((l.quantity || 0) * (l.unitPriceNgn || 0) !== 0 || l.description.trim()));
  const money = depositMoney(lines, Number(tx.details?.bankChargesNgn || 0) || 0);
  const count = parseCashCount(tx.details?.cashCount);
  const counted = cashCountTotal(count);
  return (
    <Paper label={`Bank Deposit Slip ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Bank Deposit Slip"
        stamp={statusStamp(tx)}
        meta={[
          { label: "Slip no.", value: tx.reference, strong: true },
          { label: "Date banked", value: formatDate(tx.date) },
          { label: "Banked by", value: clean(tx.paymentMethod) },
          { label: "Teller / settlement ID", value: clean(tx.details?.tellerNumber) },
        ]}
      />
      <section aria-label="Paid into" className="mt-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Paid into</p>
        <p className="mt-1 text-base font-semibold">{tx.counterparty}</p>
      </section>
      <LinesTable
        head={["Item", "From", "Amount"]}
        rows={lines.map((l) => [clean(l.description), clean(l.accountCode), naira((l.quantity || 0) * (l.unitPriceNgn || 0))])}
      />
      {counted > 0 ? (
        <section aria-label="Cash count" className="mt-6">
          <LinesTable
            head={["Notes / coins", "Count", "Value"]}
            rows={NAIRA_DENOMINATIONS.filter((d) => (count[d] ?? 0) > 0).map((d) => [
              `₦${d.toLocaleString("en-NG")}`,
              String(count[d]),
              naira(d * (count[d] ?? 0)),
            ])}
          />
        </section>
      ) : null}
      <TotalsBlock
        rows={[
          { label: "Items banked", value: naira(money.itemsNgn) },
          ...(money.chargesNgn > 0 ? [{ label: "Less bank / POS charges", value: `−${naira(money.chargesNgn)}` }] : []),
          ...(counted > 0 ? [{ label: "Cash counted", value: naira(counted) }] : []),
        ]}
        highlight={{ label: "Into the bank", value: naira(money.intoBankNgn) }}
      />
      <AmountInWords amount={money.intoBankNgn} />
      {userNotes(tx) ? <p className="mt-4 text-xs text-slate-700">Notes: {userNotes(tx)}</p> : null}
      <Signatures roles={["Prepared by", "Counted by", "Bank teller (stamp)"]} />
    </Paper>
  );
}

/** A purchase request batch: what to buy, from whom, and who asked for and approved it. */
export function RequisitionDocument({ tx, company }: PrintDocumentProps) {
  const lines = activeRequisitionLines(tx.lineItems);
  const total = computeRecordTotals(tx).subtotal;
  const stage = requisitionStage(tx);
  const orders = convertedOrders(tx.details);
  return (
    <Paper label={`Purchase Request ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Purchase Request"
        stamp={stage === "cancelled" ? "Cancelled" : stage === "draft" ? "Draft — not sent for approval" : ""}
        meta={[
          { label: "Request no.", value: tx.reference, strong: true },
          { label: "Batch", value: tx.counterparty },
          { label: "Request date", value: formatDate(tx.date) },
          ...(tx.dueDate ? [{ label: "Needed by", value: formatDate(tx.dueDate) }] : []),
          ...(tx.details?.warehouse ? [{ label: "Deliver to", value: tx.details.warehouse }] : []),
          { label: "Status", value: stageLabel(stage) },
        ]}
      />
      <LinesTable
        head={["Item", "Qty", "Unit cost", "Supplier", "Total"]}
        rows={lines.map((l) => [
          clean(l.description) || "Item",
          String(l.quantity),
          naira(l.unitPriceNgn),
          clean(l.supplier) || "—",
          naira(lineTotalNgn(l)),
        ])}
      />
      <TotalsBlock rows={[{ label: "Estimated cost (before VAT)", value: naira(total), strong: true }]} />
      {orders.length > 0 ? (
        <p className="mt-4 text-xs text-slate-700">
          Purchase orders: {orders.map((o) => `${o.reference} (${o.supplier})`).join(", ")}
        </p>
      ) : null}
      {userNotes(tx) ? <p className="mt-4 text-xs text-slate-700">Notes: {userNotes(tx)}</p> : null}
      <Signatures
        roles={["Requested by", "Approved by"]}
        names={{
          ...(tx.details?.requestedBy ? { "Requested by": tx.details.requestedBy } : {}),
          ...(tx.details?.approvedBy ? { "Approved by": tx.details.approvedBy } : {}),
        }}
      />
    </Paper>
  );
}

/** Picks the layout for the record's type. */
/**
 * A supplier payment run: the payment list for whoever signs off the transfers, then one
 * remittance advice per supplier (each on its own page) saying which bills were paid and
 * what WHT was held back.
 */
export function PaymentRunDocument({ tx, company, supplierBanks = {} }: PrintDocumentProps) {
  const groups = runSupplierGroups(tx.lineItems, tx.counterparty);
  const totals = runTotals(tx.lineItems, tx.counterparty);
  const stage = RUN_STAGE_LABELS[runStageOf(tx)];
  const bankLine = (supplier: string) => {
    const b = supplierBanks[supplier.toLowerCase()];
    return b ? `${b.bankName} · ${b.accountNumber}${b.accountName !== supplier ? ` · ${b.accountName}` : ""}` : "No bank details in Admin";
  };
  return (
    <>
      <Paper label={`Payment Run ${tx.reference}`}>
        <Letterhead
          company={company}
          title="Payment Run"
          stamp={statusStamp(tx)}
          meta={[
            { label: "Run no.", value: tx.reference, strong: true },
            { label: "Payment date", value: formatDate(tx.date) },
            { label: "Status", value: stage },
            { label: "Paid by", value: clean(tx.paymentMethod) },
            { label: "Approved by", value: clean(tx.details?.approvedBy) },
          ]}
        />
        {clean(tx.counterparty) ? (
          <section aria-label="Run" className="mt-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Run</p>
            <p className="mt-1 text-base font-semibold">{tx.counterparty}</p>
          </section>
        ) : null}
        <LinesTable
          head={["Supplier", "Bank account", "Bills", "Cleared", "WHT held back", "Amount sent"]}
          rows={groups.map((g) => [
            g.supplier,
            bankLine(g.supplier),
            g.lines.map((l) => l.description.split(" · ")[0]).join(", "),
            naira(g.grossNgn),
            g.whtNgn > 0 ? naira(g.whtNgn) : "",
            naira(g.netNgn),
          ])}
        />
        <TotalsBlock
          rows={[
            { label: `Bills paid (${totals.bills}, ${totals.suppliers} supplier${totals.suppliers === 1 ? "" : "s"})`, value: naira(totals.grossNgn) },
            ...(totals.whtNgn > 0 ? [{ label: "Less WHT held back (owed to NRS)", value: `−${naira(totals.whtNgn)}` }] : []),
          ]}
          highlight={{ label: "Leaves the bank", value: naira(totals.netNgn) }}
        />
        <AmountInWords amount={totals.netNgn} />
        {userNotes(tx) ? <p className="mt-4 text-xs text-slate-700">Notes: {userNotes(tx)}</p> : null}
        <Signatures roles={["Prepared by", "Approved by", "Authorised signatory (bank)"]} names={{ "Approved by": clean(tx.details?.approvedBy) }} />
      </Paper>
      {groups.map((g) => (
        <div key={g.supplier} className="mt-8 print:mt-0 print:break-before-page">
          <Paper label={`Remittance advice for ${g.supplier}`}>
            <Letterhead
              company={company}
              title="Remittance Advice"
              meta={[
                { label: "Payment ref.", value: tx.reference, strong: true },
                { label: "Payment date", value: formatDate(tx.date) },
                { label: "Paid by", value: clean(tx.paymentMethod) },
              ]}
            />
            <PartyBlock heading="To" fallbackName={g.supplier} extra={[`Paid into: ${bankLine(g.supplier)}`]} />
            <LinesTable
              head={["Your bill", "Amount", "WHT held back", "Paid"]}
              rows={remittanceRows(g).map((r) => [r.bill, naira(r.grossNgn), r.whtNgn > 0 ? naira(r.whtNgn) : "", naira(r.netNgn)])}
            />
            <TotalsBlock
              rows={[
                { label: "Bills settled", value: naira(g.grossNgn) },
                ...(g.whtNgn > 0 ? [{ label: "Less WHT held back", value: `−${naira(g.whtNgn)}` }] : []),
              ]}
              highlight={{ label: "Amount sent to you", value: naira(g.netNgn) }}
            />
            {g.whtNgn > 0 ? (
              <p className="mt-4 text-xs text-slate-700">
                The WHT held back is paid to the Nigeria Revenue Service in your name. Your WHT credit note follows once it is remitted.
              </p>
            ) : null}
          </Paper>
        </div>
      ))}
    </>
  );
}

/**
 * A voided cheque, for the file and the auditor: the cheque it voided, why, and the cheque's own
 * entry turned round (the voucher that took it out of the books). An older void saved without its
 * cheque prints the amount it put back in the bank.
 */
export function ChequeVoidDocument({ tx, company }: PrintDocumentProps) {
  const d = tx.details ?? {};
  const lines = parseJournal(d.reversalJournal);
  const dr = lines.reduce((s, l) => s + l.debit, 0);
  const cr = lines.reduce((s, l) => s + l.credit, 0);
  const amount = tx.lineItems.reduce((s, l) => s + (l.quantity || 0) * (l.unitPriceNgn || 0), 0) || tx.amountNgn;
  return (
    <Paper label={`Cheque Void Voucher ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Cheque Void Voucher"
        stamp={statusStamp(tx)}
        meta={[
          { label: "Void no.", value: tx.reference, strong: true },
          { label: "Void date", value: formatDate(tx.date) },
          { label: "Reversal voucher", value: clean(d.reversalVoucherNumber) },
        ]}
      />
      <section aria-label="Cheque voided" className="mt-6 grid grid-cols-2 gap-4 text-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Payee</p>
          <p className="mt-1 text-base font-semibold">{tx.counterparty}</p>
        </div>
        {d.originalRef || d.originalChequeNumber ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cheque voided</p>
          <p className="mt-1">
            {d.originalChequeNumber ? `Cheque ${d.originalChequeNumber} · ` : ""}
            {clean(d.originalRef)}
            {d.originalDate ? ` · written ${formatDate(d.originalDate)}` : ""}
          </p>
          <p className="text-slate-700">
            {clean(d.originalBank)}
            {d.originalVoucherNumber ? ` · entry ${d.originalVoucherNumber}` : ""}
          </p>
        </div>
        ) : null}
        {d.voidReason ? (
          <div className="col-span-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reason</p>
            <p className="mt-1">{d.voidReason}</p>
          </div>
        ) : null}
      </section>
      {lines.length > 0 ? (
        <LinesTable
          head={["Account", "Narration", "Debit", "Credit"]}
          rows={[
            ...lines.map((l) => [clean(l.account), clean(l.memo), l.debit ? naira(l.debit) : "", l.credit ? naira(l.credit) : ""]),
            [<strong key="t">Totals</strong>, "", <strong key="d">{naira(dr)}</strong>, <strong key="c">{naira(cr)}</strong>],
          ]}
        />
      ) : null}
      <TotalsBlock rows={[]} highlight={{ label: "Back into the bank", value: naira(amount) }} />
      <AmountInWords amount={amount} />
      {userNotes(tx) ? <p className="mt-4 text-xs text-slate-700">Notes: {userNotes(tx)}</p> : null}
      <Signatures roles={["Prepared by", "Approved by", "Leaf destroyed / filed by"]} />
    </Paper>
  );
}

export function PrintDocument(props: PrintDocumentProps) {
  if (props.variant === "wht-certificate" && props.tx.typeId === "payments") return <WhtCertificateDocument {...props} />;
  switch (PRINTABLE_TYPES[props.tx.typeId]?.kind) {
    case "payment-run":
      return <PaymentRunDocument {...props} />;
    case "receipt":
      return <ReceiptDocument {...props} />;
    case "payment-voucher":
      return <PaymentVoucherDocument {...props} />;
    case "goods-received":
      return <GoodsReceivedDocument {...props} />;
    case "payslip":
      return <PayslipDocument {...props} />;
    case "payroll-batch":
      return <PayrollBatchDocument {...props} />;
    case "journal":
      return <JournalVoucherDocument {...props} />;
    case "stock-count":
      return <StockCountDocument {...props} />;
    case "build":
      return <BuildDocument {...props} />;
    case "deposit-slip":
      return <DepositSlipDocument {...props} />;
    case "requisition":
      return <RequisitionDocument {...props} />;
    case "cheque-void":
      return <ChequeVoidDocument {...props} />;
    default:
      return <InvoiceDocument {...props} />;
  }
}
