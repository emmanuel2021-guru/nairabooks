"use client";

/**
 * The goods receipt's own section above the lines: how it is settled (and the bank when paid
 * now), the purchase order it receives against with what is still to come, landed costs, whether
 * the supplier's bill has been recorded, and the delivery note attachments. The rules are in
 * goods-receipt-rules.ts; useGoodsReceiptEditor.ts feeds this and the editor saves the record.
 */
import React, { useId, useRef } from "react";
import Link from "next/link";
import { FileText, Paperclip, Plus, Trash2 } from "lucide-react";
import { StatusPill } from "@/components/workspace/DashboardKit";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { sizeText } from "@/components/transactions/useRecordAttachments";
import { formatNaira } from "@/components/admin/party-rules";
import {
  RECEIPT_SETTLEMENT_HINTS,
  RECEIPT_SETTLEMENT_LABELS,
  RECEIPT_SETTLEMENTS,
  type LandedCost,
  type PoLineReceipt,
  type ReceiptSettlement,
} from "@/components/transactions/goods-receipt-rules";
import type { OpenOrderRow } from "@/components/transactions/purchase-order-rules";
import type { AttachmentMeta } from "@/lib/attachments-bff";

export interface GoodsReceiptPanelProps {
  readonly locked: boolean;
  readonly saved: boolean;
  readonly recordId: string;
  readonly supplierPicked: boolean;
  readonly settlement: ReceiptSettlement;
  readonly onSettlementChange: (s: ReceiptSettlement) => void;
  readonly bankOptions: readonly { readonly code: string; readonly label: string }[];
  readonly bankCode: string;
  readonly onBankChange: (code: string) => void;
  readonly openOrders: readonly OpenOrderRow[];
  readonly linkedPo: { readonly id?: string; readonly reference: string } | null;
  readonly poProgress: readonly PoLineReceipt[];
  readonly overReceived: readonly { readonly description: string; readonly receiving: number; readonly outstanding: number }[];
  readonly onPickOrder: (orderId: string) => void;
  readonly onUnlinkOrder: () => void;
  readonly landedCosts: readonly LandedCost[];
  readonly onLandedCostsChange: (costs: LandedCost[]) => void;
  readonly billing: { readonly state: "waiting" | "billed" | "none"; readonly billRef?: string; readonly billId?: string };
  readonly duplicateOf?: string;
  readonly attachments: readonly AttachmentMeta[];
  readonly attachmentBusy: boolean;
  readonly attachmentError: string | null;
  readonly onAttach: (file: File) => void;
}

const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]";
const FIELD =
  "min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink disabled:opacity-60";

const LANDED_PRESETS = ["Freight / haulage", "Clearing & forwarding", "Customs duty"] as const;

export function GoodsReceiptPanel(props: GoodsReceiptPanelProps) {
  const headingId = useId();
  const settleId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const { locked, settlement } = props;
  const setCost = (i: number, patch: Partial<LandedCost>) =>
    props.onLandedCostsChange(props.landedCosts.map((c, n) => (n === i ? { ...c, ...patch } : c)));
  const landedTotal = props.landedCosts.reduce((s, c) => s + c.amountNgn, 0);

  return (
    <section
      aria-labelledby={headingId}
      data-testid="goods-receipt-panel"
      className="space-y-5 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4"
    >
      <h2 id={headingId} className="sr-only">
        Goods receipt details
      </h2>

      {/* How it is settled */}
      <fieldset className="space-y-2" disabled={locked}>
        <legend id={settleId} className="text-sm font-semibold text-ink">
          How is this being paid?
        </legend>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3" role="radiogroup" aria-labelledby={settleId}>
          {RECEIPT_SETTLEMENTS.map((s) => (
            <label
              key={s}
              className={`flex min-h-[44px] cursor-pointer items-start gap-2 rounded-xl border px-3 py-2.5 text-sm ${
                settlement === s ? "border-primary bg-surface font-semibold text-ink" : "border-borderSubtle bg-surface text-ink"
              }`}
            >
              <input
                type="radio"
                name={`${settleId}-settlement`}
                value={s}
                checked={settlement === s}
                onChange={() => props.onSettlementChange(s)}
                className="mt-0.5 h-4 w-4 accent-night"
              />
              <span>{RECEIPT_SETTLEMENT_LABELS[s]}</span>
            </label>
          ))}
        </div>
        <p className="text-xs text-mutedInk" data-testid="settlement-hint">
          {RECEIPT_SETTLEMENT_HINTS[settlement]}
        </p>
        {settlement === "paid-now" && (
          <div className="max-w-md">
            <label htmlFor={`${settleId}-bank`} className="mb-1.5 block text-xs font-semibold text-ink">
              Paid from
            </label>
            <select
              id={`${settleId}-bank`}
              aria-label="Bank account the supplier was paid from"
              value={props.bankCode}
              onChange={(e) => props.onBankChange(e.target.value)}
              className={FIELD}
            >
              <option value="">Pick the bank or cash account</option>
              {props.bankOptions.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </fieldset>

      {props.duplicateOf && (
        <p role="alert" className="rounded-xl bg-warningSoft px-3 py-2 text-xs font-medium text-warningSoftInk">
          This supplier invoice number is already on {props.duplicateOf}. Check it isn&apos;t the same invoice entered twice.
        </p>
      )}

      {/* Purchase order */}
      <div className="space-y-2">
        <p className="text-sm font-semibold text-ink">Purchase order</p>
        {props.linkedPo ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm text-ink">
              <span>
                Receiving against{" "}
                {props.linkedPo.id ? (
                  <Link className="font-semibold underline" href={`/transactions/purchase-orders/${encodeURIComponent(props.linkedPo.id)}`}>
                    {props.linkedPo.reference}
                  </Link>
                ) : (
                  <span className="font-semibold">{props.linkedPo.reference}</span>
                )}
              </span>
              {!locked && (
                <button type="button" className={BUTTON} onClick={props.onUnlinkOrder}>
                  Not against this order
                </button>
              )}
            </div>
            {props.poProgress.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[22rem] text-xs" aria-label={`What is still to come on ${props.linkedPo.reference}`}>
                  <thead>
                    <tr className="text-left text-mutedInk">
                      <th className="py-1 pr-3 font-semibold">Item</th>
                      <th className="py-1 pr-3 text-right font-semibold">Ordered</th>
                      <th className="py-1 pr-3 text-right font-semibold">Received before</th>
                      <th className="py-1 text-right font-semibold">Still to come</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.poProgress.map((p) => (
                      <tr key={p.lineId} className="border-t border-borderSubtle">
                        <td className="py-1.5 pr-3 text-ink">{p.description}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{p.ordered}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{p.received}</td>
                        <td className="py-1.5 text-right tabular-nums font-semibold">{p.outstanding}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {props.overReceived.map((o) => (
              <p key={o.description} className="text-xs font-medium text-warningSoftInk">
                {o.description}: receiving {o.receiving}, but only {o.outstanding} still to come on the order. Check the delivery
                note before posting.
              </p>
            ))}
          </div>
        ) : locked ? (
          <p className="text-xs text-mutedInk">Not received against a purchase order.</p>
        ) : !props.supplierPicked ? (
          <p className="text-xs text-mutedInk">Pick the supplier to see their open purchase orders.</p>
        ) : props.openOrders.length === 0 ? (
          <p className="text-xs text-mutedInk">No open purchase orders for this supplier. Add the goods below.</p>
        ) : (
          <div className="max-w-md">
            <select
              aria-label="Receive against a purchase order"
              value=""
              disabled={locked}
              onChange={(e) => e.target.value && props.onPickOrder(e.target.value)}
              className={FIELD}
            >
              <option value="">Receive against an open order (optional)</option>
              {props.openOrders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.reference} · {formatNaira(o.outstandingNgn)} still to come{o.late ? " · late" : ""}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-mutedInk">Its lines fill in with what is still to come. Change the quantities to what arrived.</p>
          </div>
        )}
      </div>

      {/* Landed costs */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-semibold text-ink">Freight, clearing &amp; duty</p>
          {landedTotal > 0 && <p className="text-xs text-mutedInk">{formatNaira(landedTotal)} added to the cost of the stock</p>}
        </div>
        <p className="text-xs text-mutedInk">
          Costs of getting the goods here are part of what the stock cost. They are shared over the stock lines by value.
        </p>
        {props.landedCosts.map((c, i) => (
          <div key={i} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_10rem_auto_auto]">
            <input
              aria-label={`Landed cost ${i + 1} description`}
              value={c.label}
              disabled={locked}
              onChange={(e) => setCost(i, { label: e.target.value })}
              className={FIELD}
            />
            <MoneyInput
              aria-label={`Landed cost ${i + 1} amount (NGN)`}
              value={c.amountNgn}
              disabled={locked}
              onValueChange={(v) => setCost(i, { amountNgn: Math.max(0, Math.round(v * 100) / 100) })}
              className={`${FIELD} text-right tabular-nums`}
            />
            <label className="inline-flex min-h-[44px] items-center gap-2 text-xs font-medium text-ink">
              <input
                type="checkbox"
                aria-label={`Landed cost ${i + 1} charged with 7.5% VAT`}
                checked={c.vat}
                disabled={locked}
                onChange={(e) => setCost(i, { vat: e.target.checked })}
                className="h-4 w-4 accent-night"
              />
              <span>VAT charged</span>
            </label>
            {!locked && (
              <button
                type="button"
                aria-label={`Remove landed cost ${i + 1}`}
                onClick={() => props.onLandedCostsChange(props.landedCosts.filter((_, n) => n !== i))}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-mutedInk hover:bg-surface"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        {!locked && (
          <div className="flex flex-wrap gap-2">
            {LANDED_PRESETS.filter((p) => !props.landedCosts.some((c) => c.label === p)).map((p) => (
              <button
                key={p}
                type="button"
                className={BUTTON}
                onClick={() =>
                  props.onLandedCostsChange([...props.landedCosts, { label: p, amountNgn: 0, vat: p !== "Customs duty" }])
                }
              >
                <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>{p}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* The supplier's bill */}
      {props.saved && settlement === "bill-later" && props.billing.state !== "none" && (
        <div className="flex flex-wrap items-center gap-2" data-testid="receipt-billing">
          <p className="text-sm font-semibold text-ink">Supplier&apos;s bill</p>
          {props.billing.state === "billed" ? (
            <>
              <StatusPill tone="positive">Billed</StatusPill>
              {props.billing.billId && (
                <Link className="text-sm underline" href={`/transactions/bills/${encodeURIComponent(props.billing.billId)}`}>
                  {props.billing.billRef}
                </Link>
              )}
            </>
          ) : (
            <>
              <StatusPill tone="warning">Waiting for the bill</StatusPill>
              <Link
                href={`/transactions/bills/new?fromReceipt=${encodeURIComponent(props.recordId)}`}
                className={BUTTON}
                title="Opens a new supplier bill with this receipt's lines"
              >
                <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>Record the supplier&apos;s bill</span>
              </Link>
            </>
          )}
        </div>
      )}

      {/* Delivery note / waybill attachments */}
      <div className="space-y-2">
        <p className="text-sm font-semibold text-ink">Delivery note or waybill</p>
        {props.attachments.length > 0 && (
          <ul className="space-y-1" aria-label="Attached files">
            {props.attachments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Paperclip className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <a
                  className="underline"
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
        {props.saved ? (
          <>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="sr-only"
              aria-label="Choose a photo or PDF of the delivery note"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) props.onAttach(file);
                e.target.value = "";
              }}
            />
            <button type="button" className={BUTTON} disabled={props.attachmentBusy} onClick={() => fileInput.current?.click()}>
              <Paperclip className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              <span>{props.attachmentBusy ? "Attaching…" : "Attach photo or PDF"}</span>
            </button>
            <p className="text-xs text-mutedInk">JPEG, PNG, WebP or PDF, up to 1.5 MB each.</p>
          </>
        ) : (
          <p className="text-xs text-mutedInk">Save the receipt first, then attach a photo of the signed delivery note.</p>
        )}
        {props.attachmentError && (
          <p role="alert" className="text-xs font-medium text-destructiveSoftInk">
            {props.attachmentError}
          </p>
        )}
      </div>
    </section>
  );
}
