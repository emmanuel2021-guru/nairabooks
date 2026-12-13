/**
 * The printed A4 documents, one layout per kind of transaction. Pure: everything shown
 * comes from the props, so the same record always prints the same page.
 */
import React from "react";
import type { CompanyProfile } from "@/lib/company-profile";
import { computePayslip, computeRecordTotals } from "@/lib/posting-rules";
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

export interface PrintDocumentProps {
  readonly tx: TransactionRecord;
  readonly company: CompanyProfile;
  /** The customer, supplier or employee record, when it exists in Admin. */
  readonly party?: PrintParty;
  /** Invoices: what is still unpaid; omit when unknown. */
  readonly balanceDueNgn?: number;
  /** Receipts / payments: what is left on each settled invoice or bill, by its record id. */
  readonly remainingByDocument?: Readonly<Record<string, number>>;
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
export function InvoiceDocument({ tx, company, party, balanceDueNgn }: PrintDocumentProps) {
  const meta = PRINTABLE_TYPES[tx.typeId];
  const toSupplier = meta?.kind === "supplier-document";
  const totals = computeRecordTotals(tx);
  const baseTitle = meta?.title ?? "Invoice";
  const title = baseTitle === "Invoice" && totals.vatAmount > 0 ? "Tax Invoice" : baseTitle;
  const isInvoice = /Invoice/.test(baseTitle);
  const terms = clean(tx.details?.paymentTerms);
  const partyHeading =
    baseTitle === "Quotation" ? "Prepared for" : baseTitle === "Purchase Order" ? "Supplier" : toSupplier ? "To" : "Bill to";

  const totalRows = [
    { label: "Subtotal", value: naira(totals.subtotal) },
    { label: "VAT (7.5%)", value: naira(totals.vatAmount) },
    { label: "Total", value: naira(totals.grandTotal), strong: true },
  ];
  if (totals.whtAmount > 0 && !toSupplier) {
    totalRows.push(
      { label: `Less WHT (${tx.whtRatePct}%) withheld by you`, value: `−${naira(totals.whtAmount)}` },
      { label: "Amount payable", value: naira(totals.grandTotal - totals.whtAmount), strong: true },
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
          { label: "Terms", value: isInvoice ? terms : baseTitle === "Purchase Order" ? clean(tx.paymentMethod) : "" },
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
      </div>
      <LinesTable head={["Description", "Qty", "Unit price", "VAT", "Amount"]} rows={itemRows(tx, totals.vatAmount > 0)} />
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

/** Money paid out (vendor payments, cheques and direct payouts), signed off before and after. */
export function PaymentVoucherDocument({ tx, company, party, remainingByDocument }: PrintDocumentProps) {
  const totals = computeRecordTotals(tx);
  const paid = totals.grandTotal - totals.whtAmount;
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
          { label: "From account", value: clean(tx.details?.payingBank) || clean(tx.details?.bankAccount) },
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
            ? [{ label: `Less WHT (${tx.whtRatePct}%) deducted`, value: `−${naira(totals.whtAmount)}` }]
            : []),
        ]}
        highlight={{ label: "Net amount paid", value: naira(paid) }}
      />
      <AmountInWords amount={paid} />
      {userNotes(tx) ? <p className="mt-4 text-xs text-slate-700">Notes: {userNotes(tx)}</p> : null}
      <Signatures roles={["Prepared by", "Checked by", "Approved by", "Received by (payee)"]} />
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

/** A staff member's payslip for one pay run. */
export function PayslipDocument({ tx, company, party }: PrintDocumentProps) {
  const slip = computePayslip(tx.details);
  const d = party?.details ?? {};
  const [name, role] = tx.counterparty.split("—").map((s) => s.trim());
  const period = /^\d{4}-\d{2}/.test(tx.date)
    ? new Date(`${tx.date.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
    : "";
  const facts = [
    ["Employee", party?.name || name || tx.counterparty],
    ["Job title", clean(d.jobTitle) || role || ""],
    ["Department", clean(d.department)],
    ["Pension (PFA)", clean(tx.details?.pfaName) || clean(d.pfaName)],
    ["RSA PIN", clean(d.rsaPin)],
    ["Paid into", clean(d.salaryBank)],
  ].filter(([, v]) => v);
  const deductions = slip.employeePension + slip.nhf + slip.paye;
  return (
    <Paper label={`Payslip ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Payslip"
        stamp={statusStamp(tx)}
        meta={[
          { label: "Payslip no.", value: tx.reference, strong: true },
          { label: "Pay period", value: period },
          { label: "Pay date", value: formatDate(tx.date) },
          { label: "Pay cycle", value: clean(tx.details?.payFrequency) },
        ]}
      />
      <section aria-label="Employee" className="mt-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
          {facts.map(([label, value]) => (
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
              ["Basic salary", naira(slip.basic)],
              ["Housing allowance", naira(slip.housing)],
              ["Transport allowance", naira(slip.transport)],
              [<strong key="g">Gross pay</strong>, <strong key="gv">{naira(slip.gross)}</strong>],
            ]}
          />
        </section>
        <section aria-label="Deductions">
          <LinesTable
            head={["Deductions", "Amount"]}
            rows={[
              ["PAYE tax", naira(slip.paye)],
              [`Pension (employee ${slip.rates.pensionEmployee}%)`, naira(slip.employeePension)],
              [`NHF (${slip.rates.nhf}% of basic)`, naira(slip.nhf)],
              [<strong key="d">Total deductions</strong>, <strong key="dv">{naira(deductions)}</strong>],
            ]}
          />
        </section>
      </div>
      <TotalsBlock rows={[]} highlight={{ label: "Net pay", value: naira(slip.netPay) }} />
      <AmountInWords amount={slip.netPay} />
      <p className="mt-4 text-xs text-slate-600">
        Your employer also paid {naira(slip.employerPension)} ({slip.rates.pensionEmployer}%) into your pension, on top of your pay.
      </p>
      <Signatures roles={["Authorised by", "Received by (employee)"]} />
    </Paper>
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

/** Picks the layout for the record's type. */
export function PrintDocument(props: PrintDocumentProps) {
  switch (PRINTABLE_TYPES[props.tx.typeId]?.kind) {
    case "receipt":
      return <ReceiptDocument {...props} />;
    case "payment-voucher":
      return <PaymentVoucherDocument {...props} />;
    case "goods-received":
      return <GoodsReceivedDocument {...props} />;
    case "payslip":
      return <PayslipDocument {...props} />;
    case "journal":
      return <JournalVoucherDocument {...props} />;
    default:
      return <InvoiceDocument {...props} />;
  }
}
