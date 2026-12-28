"use client";

/**
 * Books → General journal: every entry in the ledger, newest first, with the financial years and
 * (in Pro) reversing one. New entries are written on the General Journal page.
 */
import { DashboardPageHeader } from "@/components/workspace/DashboardKit";
import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { todayInLagos } from "@/components/admin/memorized-rules";
import { useWorkspaceMode } from "@/state/workspace-mode";
import type { FiscalPeriod, JournalVoucher, JournalVoucherEdge, MutationError } from "@/types/ledger";

export function JournalRegister({
  periods,
  initialVouchers,
}: {
  readonly periods: readonly FiscalPeriod[];
  readonly initialVouchers: readonly JournalVoucherEdge[];
}) {
  const { mode } = useWorkspaceMode();
  const [reversalDate, setReversalDate] = useState<string>(() => todayInLagos());
  const [vouchers, setVouchers] = useState<readonly JournalVoucher[]>(() =>
    initialVouchers.map((edge) => edge.node),
  );
  const [serverError, setServerError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [reverseReasonById, setReverseReasonById] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();
  const reversalDateId = useId();

  const handleReverse = (voucherId: string) => {
    const reason = (reverseReasonById[voucherId] ?? "").trim();
    if (!reason) {
      setServerError("Please enter an audit reason before reversing a posted voucher.");
      return;
    }
    setServerError(null);
    setStatusMessage(null);

    startTransition(async () => {
      try {
        const res = await fetch("/api/ledger/vouchers/reverse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: crypto.randomUUID(),
            originalVoucherId: voucherId,
            reversalDate,
            reason,
          }),
        });
        const data = (await res.json()) as JournalVoucher | MutationError;
        if (!res.ok || data.__typename !== "JournalVoucher") {
          setServerError(
            "message" in data ? data.message : "Could not reverse voucher.",
          );
          return;
        }
        setVouchers((prev) => [
          data,
          ...prev.map((v) =>
            v.id === voucherId ? { ...v, status: "REVERSED" as const, reversedByVoucherId: data.id } : v,
          ),
        ]);
        setStatusMessage(`Created offsetting reversal voucher ${data.voucherNumber}.`);
      } catch {
        setServerError("Network error while reversing voucher.");
      }
    });
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-10 lg:px-10">
      <DashboardPageHeader
        pageTitle="General journal"
        summary={`${periods.filter((p) => p.status === "OPEN").length} of ${periods.length} financial years open. Every entry in the books, newest first.`}
        actions={
          <div id="periods" className="flex flex-wrap items-center gap-2">
            <Link
              href="/transactions/general-journal/new"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New journal</span>
            </Link>
            {periods.map((period) => (
              <span
                key={period.id}
                className={
                  period.status === "OPEN"
                    ? "inline-flex items-center rounded-full bg-positiveSoft px-3 py-1 text-xs font-medium text-positiveSoftInk"
                    : "inline-flex items-center rounded-full bg-surfaceSubtle px-3 py-1 text-xs font-medium text-mutedInk"
                }
              >
                {period.label}: {period.status === "OPEN" ? "Open" : "CAMA Locked"}
              </span>
            ))}
          </div>
        }
      />
      {serverError ? (
        <div
          role="alert"
          className="rounded-xl border border-transparent bg-destructiveSoft px-4 py-3 text-sm font-medium text-destructiveSoftInk"
        >
          {serverError}
        </div>
      ) : null}

      {statusMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-positiveSoft px-4 py-3 text-sm font-medium text-positiveSoftInk"
        >
          {statusMessage}
        </div>
      ) : null}

      <section
        id="register"
        aria-labelledby="register-heading"
        className="rounded-2xl border border-borderSubtle bg-surface p-6 shadow-sm"
      >
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <h2 id="register-heading" className="text-lg font-semibold text-ink">
            Posted entries
          </h2>
          {mode === "pro" ? (
            <div>
              <label htmlFor={reversalDateId} className="block text-xs font-semibold text-ink">
                Date for a reversal
              </label>
              <input
                id={reversalDateId}
                type="date"
                value={reversalDate}
                onChange={(e) => setReversalDate(e.target.value)}
                className="mt-1 min-h-[44px] rounded-lg border border-borderInteractive bg-surface px-3 text-sm text-ink"
              />
            </div>
          ) : null}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-borderSubtle text-left text-sm">
            <thead className="bg-surfaceAlt text-xs font-semibold text-mutedInk">
              <tr>
                <th scope="col" className="px-3 py-3">
                  Voucher No.
                </th>
                <th scope="col" className="px-3 py-3">
                  Date
                </th>
                <th scope="col" className="px-3 py-3">
                  Reference
                </th>
                <th scope="col" className="px-3 py-3">
                  Status
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Total NGN
                </th>
                {mode === "pro" ? (
                  <th scope="col" className="px-3 py-3">
                    Audit Reversal
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-borderSubtle bg-surface">
              {vouchers.map((voucher) => (
                <tr key={voucher.id}>
                  <th scope="row" className="px-3 py-3 tabular-nums text-xs font-semibold text-ink">
                    {voucher.voucherNumber}
                  </th>
                  <td className="px-3 py-3 text-ink">{voucher.postingDate}</td>
                  <td className="px-3 py-3 text-ink">{voucher.reference}</td>
                  <td className="px-3 py-3">
                    <span
                      className={
                        voucher.status === "POSTED"
                          ? "inline-flex rounded-full bg-positiveSoft px-2.5 py-0.5 text-xs font-semibold text-positiveSoftInk"
                          : "inline-flex rounded-full bg-surfaceAlt px-2.5 py-0.5 text-xs font-semibold text-inkBody"
                      }
                    >
                      {voucher.status}
                    </span>
                  </td>
                  <td className="nb-money-cell px-3 py-3 font-medium text-ink">
                    ₦{voucher.totalDebitNgn}
                  </td>
                  {mode === "pro" ? (
                    <td className="px-3 py-3">
                      {voucher.status === "POSTED" ? (
                        <div className="flex items-center gap-2">
                          <input
                            aria-label={`Reversal reason for ${voucher.voucherNumber}`}
                            type="text"
                            placeholder="Audit reason"
                            value={reverseReasonById[voucher.id] ?? ""}
                            onChange={(e) =>
                              setReverseReasonById((prev) => ({
                                ...prev,
                                [voucher.id]: e.target.value,
                              }))
                            }
                            className="min-h-[44px] w-40 rounded-lg border border-borderSubtle px-2.5 py-1.5 text-xs text-ink"
                          />
                          <button
                            type="button"
                            onClick={() => handleReverse(voucher.id)}
                            disabled={isPending}
                            className="min-h-[44px] rounded-full border border-transparent bg-destructiveSoft px-3 py-1.5 text-sm font-medium text-destructiveSoftInk hover:bg-destructiveSoft"
                          >
                            Reverse
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-mutedInk">Reversed</span>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
