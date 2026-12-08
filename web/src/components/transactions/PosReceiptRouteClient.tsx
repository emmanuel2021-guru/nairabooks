"use client";

/**
 * POS-sized print view (58 mm / 80 mm thermal rolls). The page size is set to the slip's
 * width and measured height so a phone's print dialog sends exactly one slip to the printer.
 */
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, FileText, Printer } from "lucide-react";
import type { TransactionTypeId } from "@/components/transactions/transactions-data";
import { useCompanyProfile } from "@/state/company-profile";
import { PosReceipt, type PosPaperWidth } from "@/components/transactions/print/PosReceipt";
import { usePrintRecord } from "@/components/transactions/print/use-print-record";

const WIDTH_KEY = "nairabooks_pos_paper_width";

export function PosReceiptRouteClient({
  typeId,
  recordId,
}: {
  readonly typeId: TransactionTypeId;
  readonly recordId: string;
}) {
  const company = useCompanyProfile();
  const loaded = usePrintRecord(recordId);
  const [width, setWidth] = useState<PosPaperWidth>(58);
  const [heightMm, setHeightMm] = useState(200);
  const slipRef = useRef<HTMLDivElement>(null);

  // Remember the printer's roll width on this device.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(WIDTH_KEY) === "80") setWidth(80);
    } catch {
      // Storage unavailable
    }
  }, []);
  const chooseWidth = (w: PosPaperWidth) => {
    setWidth(w);
    try {
      window.localStorage.setItem(WIDTH_KEY, String(w));
    } catch {
      // Storage unavailable
    }
  };

  useEffect(() => {
    const el = slipRef.current;
    if (!el) return;
    // CSS px → mm (96 px per inch), plus a small tear-off margin.
    setHeightMm(Math.ceil((el.scrollHeight * 25.4) / 96) + 8);
  }, [loaded, width, company]);

  useEffect(() => {
    const tx = loaded?.tx;
    if (tx) document.title = `POS ${tx.reference} - ${loaded?.party?.name || tx.counterparty}`;
  }, [loaded]);

  const base = `/transactions/${typeId}/${encodeURIComponent(recordId)}`;

  return (
    <div className="pos-print-root min-h-screen bg-canvas px-3 py-4 print:bg-white print:p-0">
      <style>{`
        @page { size: ${width}mm ${heightMm}mm; margin: 0; }
        @media print {
          body * { visibility: hidden; }
          .pos-print-root, .pos-print-root * { visibility: visible; }
          .pos-print-root { position: absolute; inset: 0 auto auto 0; width: ${width}mm; }
        }
      `}</style>
      <div className="mx-auto mb-4 max-w-md space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={base}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink hover:bg-surfaceSubtle"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </Link>
          <Link
            href={`${base}/print`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink hover:bg-surfaceSubtle"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            A4 version
          </Link>
        </div>
        <fieldset className="flex items-center gap-2">
          <legend className="sr-only">Paper roll width</legend>
          <span className="text-sm text-ink">Paper roll:</span>
          {([58, 80] as const).map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={width === w}
              onClick={() => chooseWidth(w)}
              className={`min-h-[44px] rounded-full border px-4 text-sm font-medium ${
                width === w ? "border-ink bg-ink text-canvas" : "border-borderSubtle text-ink"
              }`}
            >
              {w} mm
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          onClick={() => window.print()}
          disabled={!loaded?.tx}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-ink px-5 text-base font-semibold text-canvas disabled:opacity-50"
        >
          <Printer className="h-5 w-5" aria-hidden="true" />
          Print receipt
        </button>
        <p className="text-xs text-mutedInk">
          Prints to any printer your phone or computer can reach through its print dialog. For a
          Bluetooth POS printer on Android, install the printer maker&apos;s print service (or a print
          app such as RawBT) and pick it in the dialog. Most 58 mm printers print 48 mm wide.
        </p>
      </div>

      {loaded === null ? (
        <p className="text-center text-sm text-mutedInk print:hidden">Loading…</p>
      ) : !loaded.tx ? (
        <p role="alert" className="text-center text-sm text-mutedInk">
          This record was not found. It may have been deleted, or it belongs to another company.
        </p>
      ) : (
        <div ref={slipRef} className="mx-auto w-fit bg-white px-2 shadow-lg print:px-0 print:shadow-none">
          <PosReceipt
            tx={loaded.tx}
            company={company}
            party={loaded.party}
            paperWidth={width}
            balanceDueNgn={loaded.balanceDueNgn}
          />
        </div>
      )}
    </div>
  );
}
