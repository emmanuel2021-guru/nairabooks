"use client";

/**
 * The purchase order's own strip above the lines: where the order stands, the next steps (receive
 * goods, record the bill, send it to the supplier, copy, close or cancel), what has been received
 * against each line, and the supplier's other open orders. The rules are in purchase-order-rules.ts;
 * the editor saves the record.
 */
import React, { useId, useState } from "react";
import Link from "next/link";
import { Ban, Copy, FileText, Mail, MessageCircle, PackageCheck, PackageX } from "lucide-react";
import { StatusPill } from "@/components/workspace/DashboardKit";
import { ConfirmReceiptDialog } from "@/components/transactions/ReceiptPanels";
import { formatNaira } from "@/components/admin/party-rules";
import {
  canCancelOrder,
  canCloseOrder,
  canReceiveAgainst,
  poStageLabel,
  type LineProgress,
  type OpenOrderRow,
  type PurchaseOrderStage,
} from "@/components/transactions/purchase-order-rules";

export interface PurchaseOrderPanelProps {
  readonly stage: PurchaseOrderStage;
  /** A saved order (edit mode): the actions show. */
  readonly saved: boolean;
  readonly recordId: string;
  readonly reference: string;
  readonly supplier: string;
  readonly details: Readonly<Record<string, string>>;
  readonly progress: readonly LineProgress[];
  readonly openOrders: readonly OpenOrderRow[];
  readonly supplierEmail: string;
  readonly whatsAppUrl: string | null;
  readonly busy: boolean;
  readonly onEmail: () => void;
  readonly onClose: (reason: string) => void;
  readonly onCancel: (reason: string) => void;
}

const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]";

const TONE: Readonly<Record<PurchaseOrderStage, "positive" | "warning" | "negative" | "neutral">> = {
  draft: "neutral",
  waiting: "warning",
  open: "positive",
  "part-received": "warning",
  received: "positive",
  closed: "neutral",
  cancelled: "negative",
};

function shortDate(iso: string): string {
  if (!iso) return "no date";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function PurchaseOrderPanel(props: PurchaseOrderPanelProps) {
  const { stage, saved, recordId, details } = props;
  const headingId = useId();
  const [confirming, setConfirming] = useState<"close" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const id = encodeURIComponent(recordId);
  const showProgress = saved && stage !== "draft" && stage !== "waiting" && props.progress.length > 0;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="purchase-order-panel"
      className="space-y-4 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={headingId} className="text-sm font-semibold text-ink">
              Order status
            </h2>
            <StatusPill tone={TONE[stage]}>{poStageLabel(stage)}</StatusPill>
          </div>
          <p className="text-xs text-mutedInk">
            A purchase order doesn&apos;t post to the books. Stock and the amount owed to the supplier move when you
            record the goods received and the supplier&apos;s bill.
          </p>
          {details.approvedBy && (
            <p className="text-xs text-mutedInk" data-testid="po-approved-by">
              Issued by {details.approvedBy}
              {details.approvedAt ? ` on ${shortDate(details.approvedAt.slice(0, 10))}` : ""}.
            </p>
          )}
          {stage === "waiting" && (
            <p className="text-xs font-medium text-warningSoftInk">
              Above the raiser&apos;s approval limit: someone with a higher limit (Admin → Users) opens it and presses
              Approve &amp; issue.
            </p>
          )}
          {stage === "cancelled" && details.voidReason && (
            <p className="text-xs text-mutedInk">Cancelled: {details.voidReason}</p>
          )}
          {stage === "closed" && details.closeReason && (
            <p className="text-xs text-mutedInk">Closed: {details.closeReason}</p>
          )}
          {details.copiedFromId === undefined && details.fromRequisition && (
            <p className="text-xs text-mutedInk">From purchase request {details.fromRequisition}.</p>
          )}
        </div>
      </div>

      {saved && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Next steps for this order">
          {canReceiveAgainst(stage) && (
            <>
              <Link
                href={`/transactions/purchases-receive-inventory/new?fromPo=${id}`}
                className={BUTTON}
                title="Opens a goods received note filled in with what is still to come on this order"
              >
                <PackageCheck className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>Receive goods</span>
              </Link>
              <Link
                href={`/transactions/bills/new?fromPo=${id}`}
                className={BUTTON}
                title="Opens a supplier bill filled in from this order"
              >
                <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>Record bill</span>
              </Link>
            </>
          )}
          {stage !== "draft" && stage !== "waiting" && stage !== "cancelled" && (
            <>
              <button
                type="button"
                onClick={props.onEmail}
                disabled={props.busy || !props.supplierEmail}
                title={props.supplierEmail ? `Emails ${props.reference} to ${props.supplierEmail}` : "Add an email to this supplier in Admin → Vendors first"}
                className={BUTTON}
              >
                <Mail className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>Email to supplier</span>
              </button>
              {props.whatsAppUrl ? (
                <a
                  href={props.whatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Send ${props.reference} to ${props.supplier} on WhatsApp`}
                  className={BUTTON}
                >
                  <MessageCircle className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Send on WhatsApp</span>
                </a>
              ) : (
                <button type="button" disabled title="Add the supplier's phone number in Admin → Vendors first" className={BUTTON}>
                  <MessageCircle className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Send on WhatsApp</span>
                </button>
              )}
            </>
          )}
          <Link
            href={`/transactions/purchase-orders/new?copyFrom=${id}`}
            className={BUTTON}
            title="Opens a new draft order with the same supplier and lines, dated today"
          >
            <Copy className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>Copy to new order</span>
          </Link>
          {canCloseOrder(stage) && (
            <button type="button" onClick={() => setConfirming("close")} disabled={props.busy} className={BUTTON}>
              <PackageX className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              <span>Close order</span>
            </button>
          )}
          {canCancelOrder(stage) && (
            <button
              type="button"
              onClick={() => setConfirming("cancel")}
              disabled={props.busy}
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-destructive/30 bg-destructiveSoft px-4 py-2 text-sm font-medium text-destructiveSoftInk transition disabled:opacity-50 sm:min-h-[38px]"
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel order</span>
            </button>
          )}
        </div>
      )}

      {showProgress && (
        <div className="overflow-x-auto rounded-xl bg-surface">
          <table className="w-full text-xs" data-testid="po-received-progress">
            <caption className="px-3 pt-2 text-left text-xs font-semibold text-ink">Received so far</caption>
            <thead>
              <tr className="text-left text-mutedInk">
                <th scope="col" className="px-3 py-2 font-semibold">Item</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Ordered</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Received</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Still to come</th>
              </tr>
            </thead>
            <tbody>
              {props.progress.map((p) => (
                <tr key={p.lineId} className="border-t border-borderSubtle">
                  <td className="px-3 py-1.5 text-ink">{p.description}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{p.ordered}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{p.received}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-ink">
                    {p.outstanding}
                    {p.outstanding > 0 && <span className="block font-normal text-mutedInk">{formatNaira(p.outstandingNgn)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {props.openOrders.length > 0 && (
        <div data-testid="po-open-orders">
          <p className="text-xs font-semibold text-ink">
            Other open orders with {props.supplier} ({props.openOrders.length})
          </p>
          <ul className="mt-1.5 space-y-1">
            {props.openOrders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-xs">
                <Link href={`/transactions/purchase-orders/${encodeURIComponent(o.id)}`} className="font-semibold text-ink underline-offset-2 hover:underline">
                  {o.reference}
                </Link>
                <span className="text-mutedInk">
                  {poStageLabel(o.stage)} · expected {shortDate(o.expected)}
                </span>
                {o.late && <StatusPill tone="negative">Late</StatusPill>}
                <span className="tabular-nums font-semibold text-ink">{formatNaira(o.outstandingNgn)} to come</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {confirming && (
        <ConfirmReceiptDialog
          title={confirming === "close" ? `Close ${props.reference}?` : `Cancel ${props.reference}?`}
          description={
            confirming === "close"
              ? "Nothing more is expected on this order: what is still to come is written off the order. Goods already received and billed are not changed."
              : "The order stays in the list marked Cancelled, so there is a record that it was withdrawn. Tell the supplier too. This can't be undone."
          }
          confirmLabel={confirming === "close" ? "Close order" : "Cancel order"}
          busy={props.busy}
          reason={{ value: reason, onChange: setReason }}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const why = reason.trim();
            setConfirming(null);
            setReason("");
            if (confirming === "close") props.onClose(why);
            else props.onCancel(why);
          }}
        />
      )}
    </section>
  );
}
