"use client";

/**
 * A build on one page: what was made and how many, the parts it used, labour and other costs, and
 * what one ends up costing. On a phone each part stacks into its own card. useBuildEditor.ts feeds
 * this; build-rules.ts holds the rules.
 */
import React, { useEffect, useId, useState } from "react";
import Link from "next/link";
import { BookmarkPlus, ListChecks, Plus, Trash2, TriangleAlert } from "lucide-react";
import { forOne, isCost, isPart, setCostAmount, setForOne, setTotal, setWaste, type BuildLineItem } from "@/components/transactions/build-rules";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { BUTTON, FIELD, LABEL, PANEL, PayrollApprovalNote } from "@/components/transactions/payroll-panel-parts";
import { parseCount, qtyText } from "@/components/transactions/stock-count-rules";
import { matchStockItems } from "@/components/transactions/stock-search";
import { formatNaira } from "@/components/transactions/transactions-data";
import type { BuildEditor, BuildItemFieldsProps, BuildPanelProps } from "@/components/transactions/useBuildEditor";
import { partTotal } from "@/lib/build-posting";

const BOX = "min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2.5 text-sm text-ink disabled:bg-surfaceAlt md:min-h-[40px]";
const CELL = "block p-0 md:table-cell md:px-2 md:py-2.5 md:align-top";
const SMALL = "mb-1 block text-xs font-semibold text-mutedInk";
const HEAD = "px-2 py-2.5";
const FOLD = "rounded-2xl border border-borderSubtle";
const FOLD_TITLE = "flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-ink";
const REMOVE =
  "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk md:min-h-[40px]";

/** A quantity: a number of 0 or more, or empty. A minus sign or a letter is refused, with the reason. */
function QtyInput({ label, value, onQty, placeholder, id, className }: {
  readonly label?: string;
  readonly value: number | null;
  readonly onQty: (qty: number | null, text: string) => void;
  readonly placeholder?: string;
  readonly id?: string;
  readonly className?: string;
}) {
  const noteId = useId();
  const [text, setText] = useState(value === null ? "" : String(value));
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    setText((t) => (parseCount(t) === value ? t : value === null ? "" : String(value)));
  }, [value]);
  return (
    <>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        aria-describedby={refused ? noteId : undefined}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          const qty = parseCount(e.target.value);
          setRefused(qty === undefined);
          if (qty === undefined) return;
          setText(e.target.value);
          onQty(qty, e.target.value);
        }}
        className={className ?? `${BOX} text-right font-semibold tabular-nums placeholder:font-normal`}
      />
      {refused && <p id={noteId} role="status" className="mt-1 text-xs font-medium text-ink">Type a number, 0 or more.</p>}
    </>
  );
}

/** What was built (or taken apart) and how many: beside the number and date. */
export function BuildItemFields(p: BuildItemFieldsProps) {
  const uid = useId();
  const choices = p.items.filter((i) => i.isActive || i.id === p.itemId);
  const quantity = parseCount(p.quantity);
  const modes = [
    { apart: false, label: "Build it" },
    { apart: true, label: "Take it apart" },
  ];
  return (
    <div className="space-y-4" data-testid="build-item-fields">
      <div role="group" aria-label="What are you doing?" className="inline-flex rounded-full border border-borderInteractive p-0.5">
        {modes.map((m) => (
          <button
            key={m.label}
            type="button"
            aria-pressed={p.apart === m.apart}
            onClick={() => p.onMode(m.apart)}
            className={`min-h-[44px] rounded-full px-4 text-sm font-medium ${p.apart === m.apart ? "bg-primary text-primary-foreground" : "text-mutedInk hover:text-ink"}`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="space-y-4">
        <div>
          <label htmlFor={`${uid}-item`} className={LABEL}>{p.apart ? "Item taken apart" : "Item built"}</label>
          <select id={`${uid}-item`} value={p.itemId} onChange={(e) => p.onItem(e.target.value)} className={FIELD}>
            <option value="">Pick a stock item</option>
            {p.itemId && !choices.some((i) => i.id === p.itemId) && <option value={p.itemId}>Item no longer in your stock list</option>}
            {choices.map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}
          </select>
          {p.inStock !== null && <p className="mt-1 text-xs text-mutedInk">{qtyText(p.inStock)} in stock now</p>}
          {!p.locked && (
            <p className="mt-1 text-xs text-mutedInk">
              Not listed? <Link href="/admin/inventory/new" className="font-semibold underline underline-offset-2">Add it in Admin</Link> first.
            </p>
          )}
        </div>
        <div className="sm:max-w-[10rem]">
          <label htmlFor={`${uid}-qty`} className={LABEL}>How many</label>
          <QtyInput id={`${uid}-qty`} value={quantity ?? null} onQty={(_, text) => p.onQuantity(text)} placeholder="e.g. 10" className={`${FIELD} text-right font-semibold tabular-nums`} />
        </div>
      </div>
    </div>
  );
}

function AddPart({ items, lines, finishedId, onAddPart }: Pick<BuildPanelProps, "items" | "lines" | "finishedId" | "onAddPart">) {
  const uid = useId();
  const [query, setQuery] = useState("");
  const on = new Set(lines.map((l) => l.itemId));
  const left = items.filter((i) => i.isActive && !on.has(i.id) && i.id !== finishedId);
  const found = query.trim() ? matchStockItems(left, query) : [];
  const pick = (item: (typeof found)[number]) => {
    onAddPart(item);
    setQuery("");
  };
  return (
    <div className="space-y-2">
      <label htmlFor={`${uid}-find`} className={LABEL}>Add a part</label>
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
      {query.trim() !== "" && (
        <div aria-live="polite">
          {found.length === 0 ? (
            <p className="text-xs text-mutedInk">No stock item left to add matches “{query.trim()}”.</p>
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
    </div>
  );
}

function PartRow({ line, p }: { readonly line: BuildLineItem; readonly p: BuildPanelProps }) {
  const b = line.build!;
  const item = p.items.find((i) => i.id === line.itemId);
  const name = item?.name ?? (line.description || "Part");
  const used = partTotal(b);
  const short = !p.apart && !p.locked && used > b.availableQty;
  const update = (next: (l: BuildLineItem) => BuildLineItem) => p.onLine(line.id, next);
  return (
    <tr data-testid="build-part" className="grid grid-cols-2 gap-3 p-3 md:table-row md:p-0">
      <td className={`${CELL} col-span-2 md:pl-3`}>
        <p className="font-semibold text-ink">{name}</p>
        <p className="text-xs text-mutedInk">{[item?.code, item?.details?.stockingUnit?.trim()].filter(Boolean).join(" · ")}</p>
        {short && (
          <p role="status" data-testid="part-short" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-warningSoftInk">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{qtyText(Math.round((used - b.availableQty) * 1e6) / 1e6)} short</span>
          </p>
        )}
        {!p.apart && (
          <details className="mt-1.5" open={b.wasteQty + b.lostQty > 0 || undefined}>
            <summary className="inline-flex min-h-[44px] cursor-pointer items-center text-xs font-medium text-mutedInk underline underline-offset-2 md:min-h-0">Waste</summary>
            <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
              <div>
                <span className={SMALL} aria-hidden="true">Normal waste (offcuts)</span>
                <QtyInput label={`Normal waste of ${name}`} value={b.wasteQty || null} placeholder="0" onQty={(q) => update((l) => setWaste(l, "wasteQty", q))} />
              </div>
              <div>
                <span className={SMALL} aria-hidden="true">Lost by accident</span>
                <QtyInput label={`${name} lost by accident`} value={b.lostQty || null} placeholder="0" onQty={(q) => update((l) => setWaste(l, "lostQty", q))} />
              </div>
            </div>
          </details>
        )}
      </td>
      <td className={CELL}>
        <span className={`${SMALL} md:hidden`} aria-hidden="true">For one</span>
        <QtyInput label={`${name} for one`} value={forOne(b, p.made)} onQty={(q) => update((l) => setForOne(l, q, p.made))} />
      </td>
      <td className={CELL}>
        <span className={`${SMALL} md:hidden`} aria-hidden="true">{p.apart ? "Got back" : "Total used"}</span>
        <QtyInput label={p.apart ? `${name} got back` : `Total ${name} used`} value={b.qty} onQty={(q) => update((l) => setTotal(l, q))} />
        {b.wasteQty + b.lostQty > 0 && <p className="mt-1 text-right text-xs text-mutedInk">{qtyText(used)} with waste</p>}
      </td>
      <td className={`${CELL} md:text-right`}>
        <span className={`${SMALL} md:hidden`}>In stock</span>
        <p data-testid="part-stock" className="flex min-h-[44px] items-center tabular-nums text-ink md:min-h-[40px] md:justify-end">{qtyText(b.availableQty)}</p>
      </td>
      <td className={`${CELL} md:text-right`}>
        <span className={`${SMALL} md:hidden`}>{p.apart ? "Worth" : "Cost"}</span>
        <p data-testid="part-value" className="flex min-h-[44px] items-center font-semibold tabular-nums text-ink md:min-h-[40px] md:justify-end">{formatNaira(b.valueNgn)}</p>
      </td>
      <td className={`${CELL} col-span-2 text-right md:px-1`}>
        {!p.locked && (
          <button type="button" onClick={() => p.onRemoveLine(line.id)} aria-label={`Remove ${name}`} className={REMOVE}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span className="md:hidden">Remove</span>
          </button>
        )}
      </td>
    </tr>
  );
}

function OtherCosts({ p }: { readonly p: BuildPanelProps }) {
  const uid = useId();
  const costs = p.lines.filter(isCost);
  if (p.locked && costs.length === 0) return null;
  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-3">
      <div>
        <h2 id={`${uid}-title`} className="text-sm font-semibold text-ink">Labour and other costs (optional)</h2>
        {!p.locked && (
          <p className="mt-0.5 text-xs text-mutedInk">
            Wages, power or packing that went into making these. Pick the expense account where you already recorded it: the amount moves from there into the item&apos;s cost.
          </p>
        )}
      </div>
      {costs.map((line, i) => {
        const name = line.description.trim() || `Cost ${i + 1}`;
        const known = p.costAccounts.includes(line.accountCode);
        return (
          <div key={line.id} data-testid="build-cost" className="grid grid-cols-1 gap-3 rounded-2xl border border-borderSubtle p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9rem_auto] sm:items-end">
            <label className="block">
              <span className={SMALL}>What for</span>
              <input
                type="text"
                aria-label={`What cost ${i + 1} is for`}
                value={line.description}
                placeholder="e.g. Tailor's wages"
                onChange={(e) => p.onLine(line.id, (l) => ({ ...l, description: e.target.value }))}
                className={BOX}
              />
            </label>
            <label className="block">
              <span className={SMALL}>Recorded in</span>
              <select aria-label={`Expense account for ${name}`} value={line.accountCode} onChange={(e) => p.onLine(line.id, (l) => ({ ...l, accountCode: e.target.value }))} className={BOX}>
                <option value="">Pick an expense account</option>
                {line.accountCode && !known && <option value={line.accountCode}>{line.accountCode}</option>}
                {p.costAccounts.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
            <label className="block">
              <span className={SMALL}>Amount (₦)</span>
              <MoneyInput aria-label={`Amount for ${name}`} value={line.build!.amountNgn} onValueChange={(n) => p.onLine(line.id, (l) => setCostAmount(l, n))} className={`${BOX} text-right tabular-nums`} />
            </label>
            {!p.locked && (
              <button type="button" onClick={() => p.onRemoveLine(line.id)} aria-label={`Remove ${name}`} className={REMOVE}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span className="sm:hidden">Remove</span>
              </button>
            )}
          </div>
        );
      })}
      {!p.locked && (
        <button type="button" onClick={p.onAddCost} className={BUTTON}>
          <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          <span>Add labour or another cost</span>
        </button>
      )}
    </section>
  );
}

export function BuildPanel({ job, preview, ...p }: BuildPanelProps & { readonly job: React.ReactNode; readonly preview: React.ReactNode }) {
  const uid = useId();
  const parts = p.lines.filter(isPart);
  const person = (key: "builtBy" | "checkedBy", label: string, placeholder: string) => (
    <div>
      <label htmlFor={`${uid}-${key}`} className={LABEL}>{label}</label>
      <input id={`${uid}-${key}`} type="text" value={p.details[key] ?? ""} placeholder={placeholder} onChange={(e) => p.onDetail(key, e.target.value)} className={FIELD} />
    </div>
  );

  return (
    <div className="space-y-5" data-testid="build-panel">
      <PayrollApprovalNote {...p.approval} nobody="No stock has moved" />

      {p.older ? (
        <div data-testid="older-build" className={`${PANEL} text-sm text-ink`}>
          <p className="font-semibold">This build was saved before parts were listed.</p>
          <p className="mt-1">
            {qtyText(p.older.quantity)} built at {formatNaira(p.older.unitCost)} each, {formatNaira(p.older.value)} in all. The parts it used were never recorded.
          </p>
        </div>
      ) : (
        <>
          <section aria-labelledby={`${uid}-parts`} className="space-y-3">
            <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2">
              <h2 id={`${uid}-parts`} className="text-sm font-semibold text-ink">{p.apart ? "Parts you got back" : "Parts used"}</h2>
              {!p.locked && (
                <div className="flex flex-wrap gap-2">
                  {p.recipe.saved && !p.recipe.inUse && (
                    <button type="button" onClick={p.onUseRecipe} className={BUTTON}>
                      <ListChecks className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                      <span>Fill in from the recipe</span>
                    </button>
                  )}
                  {p.recipe.canSave && (
                    <button type="button" onClick={() => void p.onSaveRecipe()} title="Keeps these parts for one, on the item in Admin" className={BUTTON}>
                      <BookmarkPlus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                      <span>{p.recipe.saved ? "Update the recipe" : "Save as recipe"}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            {!p.locked && p.recipe.note && <p role="status" data-testid="recipe-note" className="text-xs font-medium text-ink">{p.recipe.note}</p>}
            {!p.locked && <AddPart {...p} />}
            {parts.length === 0 ? (
              <p className={`${PANEL} text-sm text-mutedInk`}>No parts yet. {p.apart ? "Add what you got back." : "Add everything that went into it, including packaging."}</p>
            ) : (
              <div className="rounded-2xl border border-borderSubtle">
                <table className="block w-full border-collapse text-left text-sm md:table md:table-fixed">
                  <thead className="hidden border-b border-borderSubtle bg-surfaceAlt text-xs font-semibold text-mutedInk md:table-header-group">
                    <tr>
                      <th scope="col" className={`${HEAD} pl-3`}>Part</th>
                      <th scope="col" className={`${HEAD} w-24 text-right`}>For one</th>
                      <th scope="col" className={`${HEAD} w-28 text-right`}>{p.apart ? "Got back" : "Total used"}</th>
                      <th scope="col" className={`${HEAD} w-20 text-right`}>In stock</th>
                      <th scope="col" className={`${HEAD} w-32 text-right`}>{p.apart ? "Worth" : "Cost"}</th>
                      <th scope="col" className="w-12"><span className="sr-only">Remove</span></th>
                    </tr>
                  </thead>
                  <tbody className="block divide-y divide-borderSubtle md:table-row-group">
                    {parts.map((line) => <PartRow key={line.id} line={line} p={p} />)}
                  </tbody>
                </table>
              </div>
            )}
            {p.most && (
              <p data-testid="most-you-can-build" className="text-xs text-mutedInk">
                You have enough parts to build <span className="font-semibold text-ink">{qtyText(p.most.count)}</span>. {p.most.limitedBy} runs out first.
              </p>
            )}
          </section>
          {!p.apart && <OtherCosts p={p} />}
        </>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {person("builtBy", p.apart ? "Taken apart by" : "Built by", "Who did the work")}
        {person("checkedBy", "Checked by", "Someone else who checked it")}
      </div>
      <div>
        <label htmlFor={`${uid}-memo`} className={LABEL}>Notes (optional)</label>
        <textarea id={`${uid}-memo`} rows={2} value={p.memo} onChange={(e) => p.onMemoChange(e.target.value)} placeholder="e.g. Christmas hampers, batch 2" className={`${FIELD} py-2`} />
      </div>

      {job && (
        <details className={FOLD} data-testid="build-job" open={Boolean(p.details.jobId)}>
          <summary className={FOLD_TITLE}>Is this for a job? (optional)</summary>
          <div className="px-4 pb-4">{job}</div>
        </details>
      )}
      <details className={FOLD} data-testid="build-posting">
        <summary className={FOLD_TITLE}>What this posts to your books</summary>
        <div className="px-4 pb-4">{preview}</div>
      </details>
    </div>
  );
}

/** What went in and what one costs: beside the buttons. */
export function BuildSummary({ apart, made, totals: t }: BuildEditor["summary"]) {
  const row = (label: string, value: string) => (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-mutedInk">{label}</dt>
      <dd className="tabular-nums font-semibold text-ink">{value}</dd>
    </div>
  );
  return (
    <dl data-testid="build-summary" className="w-full space-y-2.5 self-end px-1 text-sm sm:max-w-sm min-[1360px]:max-w-none">
      {apart ? row("Cost of the items taken apart", formatNaira(t.finishedNgn)) : row("Parts", formatNaira(t.partsNgn))}
      {t.otherCostsNgn > 0 && row("Labour and other costs", formatNaira(t.otherCostsNgn))}
      {t.lostNgn > 0 && row(apart ? "Cost not recovered" : "Lost by accident (expense)", `−${formatNaira(t.lostNgn)}`)}
      <div aria-live="polite" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
        <dt className="font-semibold text-ink">{apart ? "Back into stock" : "Cost of the finished items"}</dt>
        <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(apart ? t.partsNgn : t.finishedNgn)}</dd>
      </div>
      {!apart && made > 0 && t.finishedNgn > 0 && row("Cost of one", formatNaira(t.eachNgn))}
    </dl>
  );
}
