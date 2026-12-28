"use client";

/**
 * A stock count on one page: pick the items, type what is on the shelf, say why it differs, and see
 * what the stock is worth before and after. On a phone each item stacks into its own card.
 * useStockCountEditor.ts feeds this; stock-count-rules.ts holds the rules.
 */
import React, { useEffect, useId, useState } from "react";
import Link from "next/link";
import { ListPlus, Plus, Printer, Trash2, TriangleAlert } from "lucide-react";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { BUTTON, FIELD, LABEL, PANEL, PayrollApprovalNote } from "@/components/transactions/payroll-panel-parts";
import {
  deltaText,
  itemsAt,
  lineWarnings,
  parseCount,
  qtyText,
  setCounted,
  setReason,
  setUnitCost,
} from "@/components/transactions/stock-count-rules";
import { matchStockItems } from "@/components/transactions/stock-search";
import { formatNaira } from "@/components/transactions/transactions-data";
import type { StockCountPanelProps } from "@/components/transactions/useStockCountEditor";
import type { StockCountTotals } from "@/lib/stock-count-costing";
import { STOCK_COUNT_REASONS, countDelta, type StockCountReason } from "@/lib/stock-count-posting";

const BOX = "min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2.5 text-sm text-ink disabled:bg-surfaceAlt md:min-h-[40px]";
const CELL = "block p-0 md:table-cell md:px-2 md:py-2.5 md:align-top";
const SMALL = "mb-1 block text-xs font-semibold text-mutedInk";
const HEAD = "px-2 py-2.5";
const FOLD = "rounded-2xl border border-borderSubtle";
const FOLD_TITLE = "flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-ink";

/** Empty means "not counted yet", which is not the same as 0. */
function CountInput({ label, value, onCount }: { readonly label: string; readonly value: number | null; readonly onCount: (qty: number | null) => void }) {
  const id = useId();
  const [text, setText] = useState(value === null ? "" : String(value));
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    setText((t) => (parseCount(t) === value ? t : value === null ? "" : String(value)));
  }, [value]);
  return (
    <>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        aria-describedby={refused ? id : undefined}
        placeholder="Not counted"
        value={text}
        onChange={(e) => {
          const qty = parseCount(e.target.value);
          setRefused(qty === undefined);
          if (qty === undefined) return;
          setText(e.target.value);
          onCount(qty);
        }}
        className={`${BOX} text-right font-semibold tabular-nums placeholder:text-xs placeholder:font-normal`}
      />
      {refused && <p id={id} role="status" className="mt-1 text-xs font-medium text-ink">Type a number, 0 or more.</p>}
    </>
  );
}

function AddItems(p: Pick<StockCountPanelProps, "items" | "lines" | "places" | "blankSheetHref" | "onAdd" | "onAddPlace">) {
  const uid = useId();
  const [query, setQuery] = useState("");
  const on = new Set(p.lines.map((l) => l.itemId));
  const left = p.items.filter((i) => i.isActive && !on.has(i.id));
  const found = query.trim() ? matchStockItems(left, query) : [];
  const pick = (item: (typeof found)[number]) => {
    p.onAdd([item]);
    setQuery("");
  };
  if (!p.items.some((i) => i.isActive)) {
    return (
      <p role="status" className={`${PANEL} text-sm text-ink`}>
        You have no stock items yet.{" "}
        <Link href="/admin/inventory/new" className="font-semibold underline underline-offset-2">Add one in Admin</Link>, then come back to count it.
      </p>
    );
  }
  return (
    <section aria-label="Add items to the count" className="space-y-3">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-find`} className={LABEL}>Find an item to count</label>
          <input
            id={`${uid}-find`}
            type="search"
            autoComplete="off"
            value={query}
            placeholder="Type its name or code"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !query.trim()) return;
              e.preventDefault();
              if (found[0]) pick(found[0]);
            }}
            className={FIELD}
          />
        </div>
        {p.places.length > 0 && (
          <div>
            <label htmlFor={`${uid}-place`} className={LABEL}>Or add everything kept in one place</label>
            <select id={`${uid}-place`} value="" onChange={(e) => e.target.value && p.onAddPlace(e.target.value)} className={FIELD}>
              <option value="">Pick a place</option>
              {p.places.map((place) => <option key={place} value={place}>{place} ({itemsAt(p.items, place).length})</option>)}
            </select>
          </div>
        )}
      </div>
      {query.trim() !== "" && (
        <div aria-live="polite">
          {found.length === 0 ? (
            <p className="text-xs text-mutedInk">No item left to add matches “{query.trim()}”.</p>
          ) : (
            <ul aria-label="Matching items" className="flex flex-wrap gap-2">
              {found.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => pick(item)} aria-label={`Add ${item.name}`} className={BUTTON}>
                    <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>{item.name} <span className="text-mutedInk">{item.code}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {left.length > 0 && (
          <button type="button" onClick={() => p.onAdd(left)} className={BUTTON}>
            <ListPlus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>Add all items ({left.length})</span>
          </button>
        )}
        <Link
          href={p.blankSheetHref}
          target="_blank"
          title="Opens in a new tab. It leaves out the quantities in the books, so the count is honest"
          className={BUTTON}
        >
          <Printer className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          <span>Print a blank count sheet</span>
        </Link>
      </div>
    </section>
  );
}

export function StockCountPanel({ job, preview, ...p }: StockCountPanelProps & { readonly job: React.ReactNode; readonly preview: React.ReactNode }) {
  const uid = useId();
  const byId = new Map(p.items.map((i) => [i.id, i]));
  const uncounted = p.lines.filter((l) => l.count?.countedQty == null).length;
  const person = (key: "countedBy" | "checkedBy", label: string, placeholder: string) => (
    <div>
      <label htmlFor={`${uid}-${key}`} className={LABEL}>{label}</label>
      <input
        id={`${uid}-${key}`}
        type="text"
        value={p.details[key] ?? ""}
        placeholder={placeholder}
        onChange={(e) => p.onDetail(key, e.target.value)}
        className={FIELD}
      />
    </div>
  );

  return (
    <div className="space-y-5" data-testid="stock-count-panel">
      <PayrollApprovalNote {...p.approval} nobody="No stock has changed" />
      {!p.locked && <AddItems {...p} />}

      <section aria-labelledby={`${uid}-lines`}>
        <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2">
          <h2 id={`${uid}-lines`} className="text-sm font-semibold text-ink">Items counted</h2>
          {!p.locked && uncounted > 0 && uncounted < p.lines.length && (
            <button type="button" onClick={p.onRemoveUncounted} className={BUTTON}>Remove {uncounted} not counted</button>
          )}
        </div>
        {p.lines.length === 0 ? (
          <p className={`${PANEL} mt-2 text-sm text-mutedInk`}>
            {p.locked ? "No items were saved on this count." : "No items yet. Add the items you counted above."}
          </p>
        ) : (
          <div className="mt-2 rounded-2xl border border-borderSubtle">
            <table className="block w-full border-collapse text-left text-sm md:table md:table-fixed">
              <thead className="hidden border-b border-borderSubtle bg-surfaceAlt text-xs font-semibold text-mutedInk md:table-header-group">
                <tr>
                  <th scope="col" className={`${HEAD} pl-3`}>Item</th>
                  <th scope="col" className={`${HEAD} w-24 text-right`}>In the books</th>
                  <th scope="col" className={`${HEAD} w-28 text-right`}>Counted</th>
                  <th scope="col" className={`${HEAD} w-24 text-right`}>Difference</th>
                  <th scope="col" className={`${HEAD} w-32 text-right`}>Value</th>
                  <th scope="col" className="w-12"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-borderSubtle md:table-row-group">
                {p.lines.map((line, i) => {
                  const { count } = line;
                  const item = line.itemId ? byId.get(line.itemId) : undefined;
                  const name = item?.name ?? (line.description || `Line ${i + 1}`);
                  const unit = item?.details?.stockingUnit?.trim() ?? "";
                  if (!count) return null;
                  const delta = countDelta(count);
                  const done = count.countedQty !== null;
                  return (
                    <tr key={line.id} data-testid="count-line" className="grid grid-cols-2 gap-3 p-3 md:table-row md:p-0">
                      <td className={`${CELL} col-span-2 md:pl-3`}>
                        <p className="font-semibold text-ink">{name}</p>
                        <p className="text-xs text-mutedInk">
                          {[item?.code, unit, item?.details?.warehouseLocation?.trim()].filter(Boolean).join(" · ")}
                        </p>
                        {(delta !== 0 || count.reason !== "difference") && (
                          <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
                            <label className="block">
                              <span className={SMALL}>Reason</span>
                              <select
                                aria-label={`Reason for ${name}`}
                                value={count.reason}
                                onChange={(e) => p.onLine(i, (l) => setReason(l, e.target.value as StockCountReason))}
                                className={BOX}
                              >
                                {STOCK_COUNT_REASONS.filter((r) => delta <= 0 || !r.shortageOnly).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                              </select>
                            </label>
                            {delta > 0 && (
                              <label className="block">
                                <span className={SMALL}>What one cost (₦)</span>
                                <MoneyInput
                                  aria-label={`What one ${name} cost`}
                                  value={count.unitCostNgn}
                                  onValueChange={(cost) => p.onLine(i, (l) => setUnitCost(l, cost))}
                                  className={`${BOX} text-right tabular-nums`}
                                />
                              </label>
                            )}
                          </div>
                        )}
                        {!p.locked &&
                          lineWarnings(count).map((w) => (
                            <p key={w} role="status" data-testid="count-warning" className="mt-2 flex items-start gap-1.5 text-xs font-medium text-warningSoftInk">
                              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>{w}</span>
                            </p>
                          ))}
                      </td>
                      <td className={`${CELL} md:text-right`}>
                        <span className={`${SMALL} md:hidden`}>In the books</span>
                        <p data-testid="book-qty" className="flex min-h-[44px] items-center tabular-nums text-ink md:min-h-[40px] md:justify-end">{qtyText(count.systemQty)}</p>
                      </td>
                      <td className={CELL}>
                        <span className={`${SMALL} md:hidden`} aria-hidden="true">Counted</span>
                        <CountInput label={`Counted ${name}`} value={count.countedQty} onCount={(qty) => p.onLine(i, (l) => setCounted(l, qty))} />
                      </td>
                      <td className={`${CELL} md:text-right`}>
                        <span className={`${SMALL} md:hidden`}>Difference</span>
                        <p data-testid="count-difference" className={`flex min-h-[44px] items-center font-semibold tabular-nums md:min-h-[40px] md:justify-end ${delta < 0 ? "text-destructiveSoftInk" : delta > 0 ? "text-positive" : "text-mutedInk"}`}>
                          {done ? deltaText(delta) : "—"}
                        </p>
                      </td>
                      <td className={`${CELL} md:text-right`}>
                        <span className={`${SMALL} md:hidden`}>Value</span>
                        <div className="flex min-h-[44px] flex-col justify-center tabular-nums md:min-h-[40px]">
                          <p data-testid="count-value" className="font-semibold text-ink">{delta === 0 ? "—" : `${delta < 0 ? "−" : "+"}${formatNaira(count.valueNgn)}`}</p>
                          {delta < 0 && <p className="text-xs text-mutedInk">{formatNaira(count.unitCostNgn)} each</p>}
                        </div>
                      </td>
                      <td className={`${CELL} col-span-2 text-right md:px-1`}>
                        {!p.locked && (
                          <button
                            type="button"
                            onClick={() => p.onRemoveLine(i)}
                            aria-label={`Remove ${name}`}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk md:min-h-[40px]"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            <span className="md:hidden">Remove</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {p.details.adjustmentReason && (
        <p data-testid="old-count-reason" className={`${PANEL} text-sm text-ink`}>
          <span className="font-semibold">Reason given:</span> {p.details.adjustmentReason}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {person("countedBy", "Counted by", "Who counted the stock")}
        {person("checkedBy", "Checked by", "Someone else who checked it")}
      </div>
      <div>
        <label htmlFor={`${uid}-memo`} className={LABEL}>Notes (optional)</label>
        <textarea
          id={`${uid}-memo`}
          rows={2}
          value={p.memo}
          onChange={(e) => p.onMemoChange(e.target.value)}
          placeholder="e.g. Two bags torn during offloading, photos attached"
          className={`${FIELD} py-2`}
        />
      </div>

      {job && (
        <details className={FOLD} data-testid="count-job" open={Boolean(p.details.jobId)}>
          <summary className={FOLD_TITLE}>Is this stock for a job? (optional)</summary>
          <div className="px-4 pb-4">{job}</div>
        </details>
      )}
      <details className={FOLD} data-testid="count-posting">
        <summary className={FOLD_TITLE}>What this posts to your books</summary>
        <div className="px-4 pb-4">{preview}</div>
      </details>
    </div>
  );
}

/** What the counted items were worth, what changes, and what they are worth after: beside the buttons. */
export function StockCountSummary({ totals: t }: { readonly totals: StockCountTotals }) {
  const row = (label: string, value: string) => (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-mutedInk">{label}</dt>
      <dd className="tabular-nums font-semibold text-ink">{value}</dd>
    </div>
  );
  return (
    <dl data-testid="stock-count-summary" className="w-full space-y-2.5 self-end px-1 text-sm sm:max-w-sm min-[1360px]:max-w-none">
      {row("Items counted", `${t.counted} of ${t.items}`)}
      {t.counted > 0 && row("Matched the books", String(t.matched))}
      {t.short > 0 && row("Short", String(t.short))}
      {t.over > 0 && row("Over", String(t.over))}
      <div className="space-y-2.5 border-t border-borderSubtle pt-2">
        {row("Value before", formatNaira(t.beforeNgn))}
        {t.writtenOffNgn > 0 && row("Written off", `−${formatNaira(t.writtenOffNgn)}`)}
        {t.addedNgn > 0 && row("Added", `+${formatNaira(t.addedNgn)}`)}
      </div>
      <div aria-live="polite" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
        <dt className="font-semibold text-ink">Value after</dt>
        <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(t.afterNgn)}</dd>
      </div>
    </dl>
  );
}
