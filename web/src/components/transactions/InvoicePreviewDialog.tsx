"use client";

/**
 * The invoice as the customer will see it, before it is posted: the same printed layout as
 * Print / PDF, drawn from what is on the form now.
 */
import React from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PrintDocument } from "@/components/transactions/print/documents";
import type { PrintParty } from "@/components/transactions/print/parts";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { useCompanyProfile } from "@/state/company-profile";

export function InvoicePreviewDialog({
  record,
  party,
  onClose,
}: {
  readonly record: TransactionRecord;
  readonly party?: PrintParty;
  readonly onClose: () => void;
}) {
  const company = useCompanyProfile();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto bg-surface">
        <DialogTitle className="text-base font-semibold text-ink">Preview: {record.reference}</DialogTitle>
        <DialogDescription className="text-xs text-mutedInk">
          What the customer will receive. Nothing is saved or posted until you post it.
        </DialogDescription>
        <div className="rounded-xl bg-white text-slate-900" data-testid="invoice-preview">
          {/* Not posted yet, so the whole total is still to be paid. */}
          <PrintDocument
            tx={record}
            company={company}
            party={party}
            balanceDueNgn={record.amountNgn - record.whtAmountNgn}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
