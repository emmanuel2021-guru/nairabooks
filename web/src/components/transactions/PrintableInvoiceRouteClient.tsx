"use client";

/** A4 print view for any printable transaction (invoice, receipt, voucher, payslip…). */
import React, { useEffect } from "react";
import Link from "next/link";
import { ArrowLeft, Printer, ReceiptText } from "lucide-react";
import type { TransactionTypeId } from "@/components/transactions/transactions-data";
import { useCompanyProfile } from "@/state/company-profile";
import { PrintDocument } from "@/components/transactions/print/documents";
import { PRINTABLE_TYPES, supportsPosReceipt } from "@/components/transactions/print/print-documents";
import { usePrintRecord } from "@/components/transactions/print/use-print-record";

export function PrintableInvoiceRouteClient({
  typeId,
  recordId,
  variant,
}: {
  readonly typeId: TransactionTypeId;
  readonly recordId: string;
  /** "wht-certificate": a supplier payment's WHT credit note instead of its voucher. */
  readonly variant?: "wht-certificate";
}) {
  const company = useCompanyProfile();
  const loaded = usePrintRecord(recordId);

  // The browser uses the page title as the PDF's file name: "Invoice INV-2026-001 - Chika Foods".
  useEffect(() => {
    const tx = loaded?.tx;
    if (!tx) return;
    const label = variant === "wht-certificate" ? "WHT credit note" : PRINTABLE_TYPES[tx.typeId]?.title ?? "Document";
    document.title = `${label} ${tx.reference} - ${loaded?.party?.name || tx.counterparty}`;
  }, [loaded, variant]);

  const base = `/transactions/${typeId}/${encodeURIComponent(recordId)}`;

  return (
    <div className="invoice-print-root min-h-screen bg-canvas px-4 py-6 print:bg-white print:p-0">
      <style>{`
        @page { size: A4; margin: 14mm; }
        @media print {
          body * { visibility: hidden; }
          .invoice-print-root, .invoice-print-root * { visibility: visible; }
          .invoice-print-root { position: absolute; inset: 0 auto auto 0; width: 100%; }
        }
      `}</style>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href={base}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink hover:bg-surfaceSubtle"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to the record
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <p className="hidden text-xs text-mutedInk sm:block">
            To save a PDF, choose “Save as PDF” in the print dialog.
          </p>
          {supportsPosReceipt(typeId) ? (
            <Link
              href={`${base}/pos`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink hover:bg-surfaceSubtle"
            >
              <ReceiptText className="h-4 w-4" aria-hidden="true" />
              POS receipt
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!loaded?.tx}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-ink px-5 text-sm font-semibold text-canvas disabled:opacity-50"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print / Save as PDF
          </button>
        </div>
      </div>

      {loaded === null ? (
        <p className="text-center text-sm text-mutedInk print:hidden">Loading…</p>
      ) : !loaded.tx ? (
        <p role="alert" className="text-center text-sm text-mutedInk">
          This record was not found. It may have been deleted, or it belongs to another company.
        </p>
      ) : (
        <PrintDocument
          tx={loaded.tx}
          company={company}
          party={loaded.party}
          balanceDueNgn={loaded.balanceDueNgn}
          remainingByDocument={loaded.remainingByDocument}
          jobLabel={loaded.jobLabel}
          supplierBanks={loaded.supplierBanks}
          yearToDate={loaded.yearToDate}
          variant={variant}
        />
      )}
    </div>
  );
}
