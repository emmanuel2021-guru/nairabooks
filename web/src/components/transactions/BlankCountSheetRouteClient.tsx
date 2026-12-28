"use client";

/** The blank stock count sheet, ready to print and take to the shelves. Items are read after mount. */
import React, { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { ADMIN_STORE_EVENT, loadAdminRecords } from "@/components/admin/admin-store";
import { BlankCountSheetDocument } from "@/components/transactions/print/stock-count-documents";
import { countableItems, type CountItem } from "@/components/transactions/stock-count-rules";
import { useCompanyProfile } from "@/state/company-profile";

export function BlankCountSheetRouteClient({ itemIds, date, place }: { readonly itemIds: readonly string[]; readonly date: string; readonly place: string }) {
  const company = useCompanyProfile();
  const [items, setItems] = useState<readonly CountItem[] | null>(null);
  const wanted = itemIds.join(",");
  useEffect(() => {
    const refresh = () => {
      const stocked = countableItems(loadAdminRecords());
      const ids = new Set(wanted.split(",").filter(Boolean));
      setItems(stocked.filter((i) => (ids.size > 0 ? ids.has(i.id) : i.isActive)));
    };
    refresh();
    window.addEventListener(ADMIN_STORE_EVENT, refresh);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, refresh);
  }, [wanted]);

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
        <p className="text-xs text-mutedInk">
          Quantities in the books are left out on purpose, so people write what they see. To save a PDF, choose “Save as PDF” in the print dialog.
        </p>
        <button
          type="button"
          onClick={() => window.print()}
          disabled={!items?.length}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-ink px-5 text-sm font-semibold text-canvas disabled:opacity-50"
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          Print / Save as PDF
        </button>
      </div>
      {items === null ? (
        <p className="text-center text-sm text-mutedInk print:hidden">Loading…</p>
      ) : items.length === 0 ? (
        <p role="alert" className="text-center text-sm text-mutedInk">There are no stock items to count. Add them in Admin first.</p>
      ) : (
        <BlankCountSheetDocument company={company} items={items} date={date} place={place} />
      )}
    </div>
  );
}
