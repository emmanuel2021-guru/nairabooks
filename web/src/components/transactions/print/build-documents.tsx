/** The printed build sheet: a draft goes to the store to pick the parts; a posted one is for the file. Pure. */
import React from "react";
import { isPart } from "@/components/transactions/build-rules";
import { qtyText } from "@/components/transactions/stock-count-rules";
import { buildTotals } from "@/lib/build-costing";
import { buildQuantity, isBuildAwaitingApproval, isBuildSheet, isTakingApart, partTotal } from "@/lib/build-posting";
import type { PrintDocumentProps } from "./documents";
import { Letterhead, Paper, Signatures, TotalsBlock, clean, formatDate, naira, statusStamp, userNotes } from "./parts";

const TH = "py-2 pl-3 text-right font-semibold";
const TD = "py-2 pl-3 text-right tabular-nums";

export function BuildDocument({ tx, company }: PrintDocumentProps) {
  const d = tx.details ?? {};
  const sheet = isBuildSheet(tx);
  const apart = isTakingApart(d);
  const made = buildQuantity(d);
  const t = buildTotals(d, tx.lineItems);
  const parts = tx.lineItems.filter(isPart);
  const worker = apart ? "Taken apart by" : "Built by";
  const names = Object.fromEntries(
    [[worker, d.builtBy], ["Checked by", d.checkedBy], ["Approved by", d.submittedBy ? d.approvedBy : ""]].filter(([, v]) => v),
  ) as Record<string, string>;
  return (
    <Paper label={`Build Sheet ${tx.reference}`}>
      <Letterhead
        company={company}
        title="Build Sheet"
        stamp={isBuildAwaitingApproval(tx) ? "Waiting for approval" : statusStamp(tx)}
        meta={[
          { label: "Build no.", value: tx.reference, strong: true },
          { label: apart ? "Date taken apart" : "Date built", value: formatDate(tx.date) },
          { label: "Item", value: tx.counterparty },
          { label: "How many", value: made > 0 ? qtyText(made) : "" },
          { label: "Ledger voucher", value: clean(tx.voucherNumber) },
        ]}
      />
      {sheet ? (
        <>
          <table className="mt-6 w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-300 text-xs uppercase tracking-wide text-slate-500">
                <th scope="col" className="py-2 font-semibold">{apart ? "Part got back" : "Part"}</th>
                <th scope="col" className={TH}>Quantity</th>
                {!apart ? <th scope="col" className={TH}>Waste</th> : null}
                {!apart ? <th scope="col" className={TH}>To issue</th> : null}
                <th scope="col" className={TH}>{apart ? "Worth" : "Cost"}</th>
                <th scope="col" className={`${TH} w-20`}>Tick</th>
              </tr>
            </thead>
            <tbody>
              {parts.map((l) => {
                const b = l.build!;
                return (
                  <tr key={l.id} className="break-inside-avoid border-b border-slate-200 align-top">
                    <td className="py-2">{l.description}</td>
                    <td className={TD}>{b.qty === null ? "" : qtyText(b.qty)}</td>
                    {!apart ? <td className={TD}>{b.wasteQty + b.lostQty > 0 ? qtyText(b.wasteQty + b.lostQty) : ""}</td> : null}
                    {!apart ? <td className={TD}>{qtyText(partTotal(b))}</td> : null}
                    <td className={TD}>{naira(b.valueNgn)}</td>
                    <td className="py-2 pl-3"><span className="ml-auto block h-4 w-4 border border-slate-400" aria-hidden="true" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <TotalsBlock
            rows={[
              apart ? { label: "Cost of the items taken apart", value: naira(t.finishedNgn) } : { label: "Parts", value: naira(t.partsNgn) },
              ...tx.lineItems.filter((l) => l.build?.kind === "cost").map((l) => ({ label: l.description || "Other cost", value: naira(l.build!.amountNgn) })),
              ...(t.lostNgn > 0 ? [{ label: apart ? "Cost not recovered" : "Lost by accident", value: `−${naira(t.lostNgn)}` }] : []),
              { label: apart ? "Back into stock" : "Cost of the finished items", value: naira(apart ? t.partsNgn : t.finishedNgn), strong: true },
              ...(!apart && made > 0 ? [{ label: "Cost of one", value: naira(t.eachNgn) }] : []),
            ]}
          />
        </>
      ) : (
        <p className="mt-6 text-slate-700">Value: {naira(tx.amountNgn)}. This build was saved before parts were listed.</p>
      )}
      {userNotes(tx) ? <p className="mt-4 whitespace-pre-line text-slate-700">{userNotes(tx)}</p> : null}
      <Signatures roles={["Parts issued by", worker, "Checked by", "Approved by"]} names={names} />
    </Paper>
  );
}
