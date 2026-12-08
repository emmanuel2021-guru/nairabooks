/**
 * A narrow till slip for thermal POS printers (58 mm or 80 mm paper): receipts for money
 * received, and invoices handed over at the counter.
 */
import React from "react";
import type { CompanyProfile } from "@/lib/company-profile";
import { computeRecordTotals } from "@/lib/posting-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { clean, formatShortDate, naira, statusStamp, userNotes, type PrintParty } from "./parts";
import { printedLines } from "./print-documents";

export type PosPaperWidth = 58 | 80;

/** Printable width on each roll (the print head is narrower than the paper). */
export const POS_PRINT_WIDTH_MM: Record<PosPaperWidth, number> = { 58: 48, 80: 72 };

export interface PosReceiptProps {
  readonly tx: TransactionRecord;
  readonly company: CompanyProfile;
  readonly party?: PrintParty;
  readonly paperWidth: PosPaperWidth;
  /** Invoices: what is still unpaid. */
  readonly balanceDueNgn?: number;
}

function Row({ left, right, strong }: { readonly left: React.ReactNode; readonly right: string; readonly strong?: boolean }) {
  return (
    <div className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 ${strong ? "font-bold" : ""}`}>
      <span className="whitespace-nowrap">{left}</span>
      <span className="min-w-0 break-words text-right tabular-nums">{right}</span>
    </div>
  );
}

const Rule = () => <div className="my-1.5 border-t border-dashed border-black" />;

export function PosReceipt({ tx, company, party, paperWidth, balanceDueNgn }: PosReceiptProps) {
  const isReceipt = tx.typeId === "receive-money";
  const totals = computeRecordTotals(tx);
  const lines = printedLines(tx.typeId, tx.lineItems);
  const received = totals.grandTotal - totals.whtAmount;
  const stamp = statusStamp(tx);
  const notes = userNotes(tx);
  const small = paperWidth === 58;

  return (
    <article
      aria-label={`${isReceipt ? "Receipt" : "Invoice"} ${tx.reference} (POS)`}
      className={`pos-receipt mx-auto bg-white font-mono text-black ${small ? "text-[10px]" : "text-[12px]"} leading-snug`}
      style={{ width: `${POS_PRINT_WIDTH_MM[paperWidth]}mm`, padding: "2mm 0" }}
    >
      <header className="text-center">
        <p className={`font-bold ${small ? "text-[12px]" : "text-[14px]"}`}>{company.legalName}</p>
        {company.address ? <p>{company.address}</p> : null}
        {company.tinNumber ? <p>TIN {company.tinNumber}</p> : null}
        {company.rcNumber ? <p>{company.rcNumber}</p> : null}
      </header>
      <Rule />
      <p className="text-center font-bold">{isReceipt ? "RECEIPT" : totals.vatAmount > 0 ? "TAX INVOICE" : "INVOICE"}</p>
      {stamp ? <p className="text-center font-bold">** {stamp.toUpperCase()} **</p> : null}
      <Row left="No." right={tx.reference} />
      <Row left="Date" right={formatShortDate(tx.date)} />
      <Row left={isReceipt ? "From" : "Customer"} right="" />
      <p className="font-bold">{party?.name || tx.counterparty}</p>
      <Rule />
      {lines.map((l, i) => {
        const settles = isReceipt && l.entryKind !== "manual-item" && Boolean(l.linkedTxId || l.entryKind === "invoice-link");
        const amount = l.quantity * l.unitPriceNgn;
        return (
          <div key={l.id || i} className="mb-1">
            <p className="break-words">{settles ? `Inv ${clean(l.description)}` : clean(l.description) || "Item"}</p>
            <Row
              left={settles || l.quantity === 1 ? "" : `${l.quantity} x ${naira(l.unitPriceNgn)}`}
              right={naira(amount)}
            />
          </div>
        );
      })}
      <Rule />
      {totals.vatAmount > 0 ? (
        <>
          <Row left="Subtotal" right={naira(totals.subtotal)} />
          <Row left="VAT 7.5%" right={naira(totals.vatAmount)} />
        </>
      ) : null}
      <Row left="TOTAL" right={naira(totals.grandTotal)} strong />
      {totals.whtAmount > 0 ? <Row left={`WHT ${tx.whtRatePct}%`} right={`-${naira(totals.whtAmount)}`} /> : null}
      {isReceipt ? (
        <>
          <Row left="PAID" right={naira(received)} strong />
          {clean(tx.paymentMethod) ? <Row left="By" right={clean(tx.paymentMethod)} /> : null}
          {clean(tx.details?.bankReference) ? <Row left="Ref" right={clean(tx.details?.bankReference)} /> : null}
        </>
      ) : balanceDueNgn !== undefined ? (
        <Row left="BALANCE DUE" right={naira(balanceDueNgn)} strong />
      ) : null}
      {!isReceipt && company.bank.accountNumber ? (
        <>
          <Rule />
          <p>Pay to: {company.bank.bankName}</p>
          {company.bank.accountName ? <p>{company.bank.accountName}</p> : null}
          <p className="font-bold">{company.bank.accountNumber}</p>
        </>
      ) : null}
      {notes ? (
        <>
          <Rule />
          <p className="break-words">{notes}</p>
        </>
      ) : null}
      <Rule />
      <p className="text-center">Thank you for your business</p>
    </article>
  );
}
