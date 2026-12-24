"use client";

/**
 * The invoice as the customer will see it, before it is posted: the same printed layout as
 * Print / PDF, drawn from what is on the form now.
 */
import React from "react";
import Link from "next/link";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PrintDocument } from "@/components/transactions/print/documents";
import type { PrintParty } from "@/components/transactions/print/parts";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { useCompanyProfile } from "@/state/company-profile";
import { invoiceSetupGaps } from "@/components/transactions/invoice-rules";

export function InvoicePreviewDialog({
  record,
  party,
  jobLabel,
  onClose,
}: {
  readonly record: TransactionRecord;
  readonly party?: PrintParty;
  readonly jobLabel?: string;
  readonly onClose: () => void;
}) {
  const company = useCompanyProfile();
  // What the printed invoice can't show yet (company TIN, bank account).
  const gaps = invoiceSetupGaps(company);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto bg-surface">
        <DialogTitle className="text-base font-semibold text-ink">Preview: {record.reference}</DialogTitle>
        <DialogDescription className="text-xs text-mutedInk">
          What the customer will receive. Nothing is saved or posted until you post it.
        </DialogDescription>
        {gaps.length > 0 && (
          <div
            role="status"
            data-testid="invoice-setup-gaps"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
          >
            <span>
              This invoice is missing {gaps.join(" and ")}. A Nigerian tax invoice should show your TIN, and customers
              need your bank details to pay.
            </span>
            <Link
              href="/admin/company"
              className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-4 font-medium text-ink hover:bg-surfaceAlt"
            >
              Add them in Company &amp; Defaults
            </Link>
          </div>
        )}
        <div className="rounded-xl bg-white text-slate-900" data-testid="invoice-preview">
          {/* Not posted yet, so the whole total is still to be paid. */}
          <PrintDocument
            tx={record}
            company={company}
            party={party}
            jobLabel={jobLabel}
            balanceDueNgn={record.amountNgn - record.whtAmountNgn}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
