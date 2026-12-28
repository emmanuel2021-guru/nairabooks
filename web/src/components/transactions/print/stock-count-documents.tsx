/** Printed stock counts: the finished count for the file, and the blank sheet to count with. Pure. */
import React from "react";
import type { CompanyProfile } from "@/lib/company-profile";
import { deltaText, qtyText, type CountItem } from "@/components/transactions/stock-count-rules";
import { stockCountTotals } from "@/lib/stock-count-costing";
import { countDelta, isStockCountAwaitingApproval, isStockCountSheet, stockCountReason } from "@/lib/stock-count-posting";
import type { PrintDocumentProps } from "./documents";
import { Letterhead, Paper, Signatures, TotalsBlock, clean, formatDate, naira, statusStamp, userNotes } from "./parts";

const TH = "py-2 pl-3 text-right font-semibold";
const TD = "py-2 pl-3 text-right tabular-nums";

export function StockCountDocument({ tx, company }: PrintDocumentProps) {
  const d = tx.details ?? {};
  const names = Object.fromEntries(
    [["Counted by", d.countedBy], ["Checked by", d.checkedBy], ["Approved by", d.submittedBy ? d.approvedBy : ""]].filter(([, v]) => v),
  ) as Record<string, string>;
  const t = stockCountTotals(tx.lineItems);
  const old = !isStockCountSheet(tx);
  return (
    <Paper label={`Stock Count ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Stock Count"
        stamp={isStockCountAwaitingApproval(tx) ? "Waiting for approval" : statusStamp(tx)}
        meta={[
          { label: "Count no.", value: tx.reference, strong: true },
          { label: "Counted on", value: formatDate(tx.date) },
          { label: "Where", value: tx.counterparty },
          { label: "Ledger voucher", value: clean(tx.voucherNumber) },
        ]}
      />
      <table className="mt-6 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-slate-300 text-xs uppercase tracking-wide text-slate-500">
            <th scope="col" className="py-2 font-semibold">Item</th>
            <th scope="col" className={TH}>Books</th>
            <th scope="col" className={TH}>Counted</th>
            <th scope="col" className={TH}>Difference</th>
            <th scope="col" className={TH}>Value</th>
          </tr>
        </thead>
        <tbody>
          {old ? (
            <tr className="border-b border-slate-200 align-top">
              <td className="py-2">{tx.lineItems[0]?.description || tx.counterparty}</td>
              <td className={TD}>{d.systemQty ?? ""}</td>
              <td className={TD}>{d.actualQty ?? ""}</td>
              <td className={TD} />
              <td className={TD}>{naira(tx.amountNgn)}</td>
            </tr>
          ) : (
            tx.lineItems.map((l) => {
              if (!l.count) return null;
              const delta = countDelta(l.count);
              return (
                <tr key={l.id} className="border-b border-slate-200 align-top">
                  <td className="py-2">
                    {l.description}
                    {delta !== 0 ? <span className="block text-xs text-slate-600">{stockCountReason(l.count.reason).label}</span> : null}
                  </td>
                  <td className={TD}>{qtyText(l.count.systemQty)}</td>
                  <td className={TD}>{l.count.countedQty === null ? "" : qtyText(l.count.countedQty)}</td>
                  <td className={TD}>{l.count.countedQty === null ? "Not counted" : deltaText(delta)}</td>
                  <td className={TD}>{delta === 0 ? "" : `${delta < 0 ? "−" : "+"}${naira(l.count.valueNgn)}`}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {!old ? (
        <TotalsBlock
          rows={[
            { label: "Value before", value: naira(t.beforeNgn) },
            ...(t.writtenOffNgn > 0 ? [{ label: "Written off", value: `−${naira(t.writtenOffNgn)}` }] : []),
            ...(t.addedNgn > 0 ? [{ label: "Added", value: `+${naira(t.addedNgn)}` }] : []),
            { label: "Value after", value: naira(t.afterNgn), strong: true },
          ]}
        />
      ) : null}
      {clean(d.adjustmentReason) ? <p className="mt-4 text-slate-700">Reason: {d.adjustmentReason}</p> : null}
      {userNotes(tx) ? <p className="mt-4 whitespace-pre-line text-slate-700">{userNotes(tx)}</p> : null}
      <Signatures roles={["Counted by", "Checked by", "Approved by"]} names={names} />
    </Paper>
  );
}

export function BlankCountSheetDocument({
  company,
  items,
  date,
  place,
}: {
  readonly company: CompanyProfile;
  readonly items: readonly CountItem[];
  readonly date: string;
  readonly place: string;
}) {
  const box = "h-9 border border-slate-300 px-2";
  return (
    <Paper label="Blank stock count sheet">
      <Letterhead
        company={company}
        title="Count Sheet"
        meta={[
          { label: "Date", value: formatDate(date) || "____________" },
          { label: "Where", value: place || "____________" },
          { label: "Items", value: String(items.length) },
        ]}
      />
      <table className="mt-6 w-full border-collapse text-left">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-slate-500">
            <th scope="col" className={`${box} font-semibold`}>Code</th>
            <th scope="col" className={`${box} font-semibold`}>Item</th>
            <th scope="col" className={`${box} font-semibold`}>Kept at</th>
            <th scope="col" className={`${box} font-semibold`}>Unit</th>
            <th scope="col" className={`${box} w-24 font-semibold`}>Counted</th>
            <th scope="col" className={`${box} w-36 font-semibold`}>Damaged / notes</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id} className="break-inside-avoid">
              <td className={`${box} text-xs`}>{i.code}</td>
              <td className={box}>{i.name}</td>
              <td className={`${box} text-xs`}>{clean(i.details?.warehouseLocation)}</td>
              <td className={`${box} text-xs`}>{clean(i.details?.stockingUnit)}</td>
              <td className={box} />
              <td className={box} />
            </tr>
          ))}
        </tbody>
      </table>
      <Signatures roles={["Counted by", "Checked by"]} />
    </Paper>
  );
}
