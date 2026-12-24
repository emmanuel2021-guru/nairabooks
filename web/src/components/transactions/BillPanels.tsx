"use client";

/**
 * Pieces of the supplier bill page (transaction-editor-schemas.ts `bills`): what is already owed
 * to the supplier, and the supplier's invoice kept with the bill. Rules: bill-rules.ts.
 */
import React, { useRef } from "react";
import { Paperclip } from "lucide-react";
import { formatNaira } from "@/components/admin/party-rules";
import type { SupplierPosition } from "@/components/transactions/bill-rules";
import { sizeText, type RecordAttachments } from "@/components/transactions/useRecordAttachments";

const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50";

/** What is already owed to the supplier (before this bill), and how much of it is overdue. */
export function SupplierPositionCard({
  supplier,
  position,
}: {
  readonly supplier: string;
  readonly position: SupplierPosition;
}) {
  const overdue = position.overdueCount > 0;
  return (
    <section
      aria-label={`What you owe ${supplier}`}
      data-testid="supplier-position"
      className={`rounded-2xl border px-4 py-3 text-xs ${
        overdue ? "border-warning/40 bg-warningSoft" : "border-borderSubtle bg-surfaceAlt"
      }`}
    >
      {position.openCount === 0 ? (
        <p className="font-medium text-ink">You owe {supplier} nothing else at the moment.</p>
      ) : (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
          <div className="flex items-baseline justify-between gap-3 sm:block">
            <dt className="text-mutedInk">Already owed to {supplier}</dt>
            <dd className="tabular-nums text-sm font-semibold text-ink">
              {formatNaira(position.owedNgn)}{" "}
              <span className="text-xs font-medium text-mutedInk">
                on {position.openCount} unpaid {position.openCount === 1 ? "bill" : "bills"}
              </span>
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 sm:block">
            <dt className="text-mutedInk">Overdue</dt>
            <dd className={`tabular-nums text-sm font-semibold ${overdue ? "text-warningSoftInk" : "text-ink"}`}>
              {overdue
                ? `${formatNaira(position.overdueNgn)} (${position.overdueCount}, oldest ${position.oldestOverdueDays} ${
                    position.oldestOverdueDays === 1 ? "day" : "days"
                  } late)`
                : "Nothing overdue"}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}

/** Photos or PDFs kept with the saved document (the supplier's invoice on a bill). */
export function DocumentAttachments({
  title,
  chooseLabel,
  saveFirstNote,
  saved,
  files,
}: {
  readonly title: string;
  readonly chooseLabel: string;
  readonly saveFirstNote: string;
  readonly saved: boolean;
  readonly files: RecordAttachments;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <section aria-label={title} data-testid="document-attachments" className="space-y-2 border-t border-borderSubtle pt-4">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {files.attachments.length > 0 && (
        <ul className="space-y-1" aria-label="Attached files">
          {files.attachments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Paperclip className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              <a
                className="min-w-0 break-all underline"
                target="_blank"
                rel="noopener noreferrer"
                href={`/api/attachments?transactionId=${encodeURIComponent(a.transactionId)}&id=${encodeURIComponent(a.id)}`}
              >
                {a.fileName}
              </a>
              <span className="text-xs text-mutedInk">
                {sizeText(a.sizeBytes)} · added by {a.uploadedBy}
              </span>
            </li>
          ))}
        </ul>
      )}
      {saved ? (
        <>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="sr-only"
            aria-label={chooseLabel}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void files.attach(file);
              e.target.value = "";
            }}
          />
          <button type="button" className={BUTTON} disabled={files.busy} onClick={() => input.current?.click()}>
            <Paperclip className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>{files.busy ? "Attaching…" : "Attach photo or PDF"}</span>
          </button>
          <p className="text-xs text-mutedInk">JPEG, PNG, WebP or PDF, up to 1.5 MB each.</p>
        </>
      ) : (
        <p className="text-xs text-mutedInk">{saveFirstNote}</p>
      )}
      {files.error && (
        <p role="alert" className="text-xs font-medium text-destructiveSoftInk">
          {files.error}
        </p>
      )}
    </section>
  );
}
