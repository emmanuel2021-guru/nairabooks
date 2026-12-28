"use client";

/**
 * The build page (blueprint flag `buildSheet`), kept out of the shared editor: the items offered,
 * parts and costs kept up to date with stock and saved records, recipes, and approval. Rules:
 * build-rules.ts. Saved records are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { hydrateAdminFromServer, loadAdminRecords, upsertAdminRecord } from "@/components/admin/admin-store";
import { sendRecordPushes } from "@/components/records/records-sync";
import {
  RECIPE_KEY,
  addPart,
  buildActions,
  buildRecordName,
  buildSaveIssues,
  costLine,
  isOlderBuild,
  linesForApart,
  mostYouCanBuild,
  readRecipe,
  recipeLines,
  recipeOf,
  sameRecipe,
  scaleLines,
  type BuildItem,
  type BuildLineItem,
} from "@/components/transactions/build-rules";
import {
  preparePayrollSave,
  useSessionMember,
  type PayrollSaveAction,
  type PreparedPayrollSave,
} from "@/components/transactions/payroll-approval";
import type { PayrollActions } from "@/components/transactions/payroll-batch-rules";
import { countableItems } from "@/components/transactions/stock-count-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, hydrateTransactionsFromServer, loadTransactions } from "@/components/transactions/transactions-store";
import { buildTotals, buildVoidBlocker, evaluateBuild, freeStock, type BuildTotals } from "@/lib/build-costing";
import { BUILD_TYPE, buildQuantity, isTakingApart } from "@/lib/build-posting";
import { computeStockCount, type PostingChartAccount } from "@/lib/posting-rules";

type Details = Readonly<Record<string, string>>;

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly today: string;
  readonly memo: string;
  readonly details: Details;
  readonly lineItems: readonly BuildLineItem[];
  readonly adminRecords: readonly AdminRecord[];
  readonly chart: readonly PostingChartAccount[];
  readonly setMemo: (memo: string) => void;
  /** Item, quantity, parts and costs change together. */
  readonly setBuild: (update: (build: { readonly details: Details; readonly lineItems: readonly BuildLineItem[] }) => { readonly details: Details; readonly lineItems: readonly BuildLineItem[] }) => void;
}

export interface BuildItemFieldsProps {
  readonly locked: boolean;
  readonly apart: boolean;
  readonly items: readonly BuildItem[];
  readonly itemId: string;
  readonly quantity: string;
  readonly inStock: number | null;
  readonly onMode: (apart: boolean) => void;
  readonly onItem: (itemId: string) => void;
  readonly onQuantity: (text: string) => void;
}

export interface BuildPanelProps {
  readonly locked: boolean;
  readonly apart: boolean;
  readonly made: number;
  readonly finishedName: string;
  /** Posted before builds listed their parts. */
  readonly older: { readonly quantity: number; readonly unitCost: number; readonly value: number } | null;
  readonly lines: readonly BuildLineItem[];
  readonly items: readonly BuildItem[];
  readonly finishedId: string;
  readonly most: { readonly count: number; readonly limitedBy: string } | null;
  readonly costAccounts: readonly string[];
  readonly recipe: { readonly saved: boolean; readonly inUse: boolean; readonly canSave: boolean; readonly note: string };
  readonly onUseRecipe: () => void;
  readonly onSaveRecipe: () => Promise<void>;
  readonly onAddPart: (item: BuildItem) => void;
  readonly onAddCost: () => void;
  readonly onLine: (id: string, update: (line: BuildLineItem) => BuildLineItem) => void;
  readonly onRemoveLine: (id: string) => void;
  readonly details: Details;
  readonly onDetail: (key: string, value: string) => void;
  readonly memo: string;
  readonly onMemoChange: (memo: string) => void;
  readonly approval: {
    readonly awaiting: boolean;
    readonly submittedBy: string;
    readonly submittedAt: string;
    readonly approvedBy: string;
    readonly approvedAt: string;
  };
}

export interface BuildEditor {
  readonly actions: PayrollActions;
  readonly saveIssues: (status: string) => string[];
  readonly prepareSave: (record: TransactionRecord, action?: PayrollSaveAction) => Promise<PreparedPayrollSave>;
  readonly voidBlocker: () => string | null;
  readonly recordName: string;
  readonly previewNote: string;
  readonly summary: { readonly apart: boolean; readonly made: number; readonly totals: BuildTotals };
  readonly itemProps: BuildItemFieldsProps;
  readonly panelProps: BuildPanelProps;
}

function withDetail(details: Details, key: string, value: string): Details {
  const { [key]: _old, ...rest } = details;
  return value === "" ? rest : { ...rest, [key]: value };
}

export function useBuildEditor(input: Input): BuildEditor {
  const { enabled, mode, recordId, status, date, details, lineItems, adminRecords, setBuild } = input;
  const actions = buildActions(mode, input);
  const { locked } = actions;
  const me = useSessionMember(enabled);
  const apart = isTakingApart(details);
  const made = buildQuantity(details);
  const finishedId = details.itemId ?? "";
  const [recipeNote, setRecipeNote] = useState("");
  useEffect(() => setRecipeNote(""), [recordId]);

  const items = useMemo<readonly BuildItem[]>(() => (enabled ? countableItems(adminRecords) : []), [enabled, adminRecords]);
  const finished = items.find((i) => i.id === finishedId);
  const recipe = useMemo(() => readRecipe(finished?.details), [finished]);

  const [storeTick, setStoreTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const bump = () => setStoreTick((n) => n + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [enabled]);

  const free = useMemo(
    () => freeStock(items, enabled ? loadTransactions() : [], recordId, date),
    // storeTick: worked out again after any save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, items, recordId, date, storeTick],
  );

  // Stock and costs follow the date and whatever else was saved. Once posted or waiting for
  // approval, the build keeps the figures it was saved with.
  useEffect(() => {
    if (!enabled || locked || !date) return;
    const now = evaluateBuild({ id: recordId, date, details, lineItems }, items, loadTransactions());
    const lines = scaleLines(now.lineItems, made);
    if (JSON.stringify([lines, now.details]) !== JSON.stringify([lineItems, details])) {
      setBuild(() => ({ details: now.details, lineItems: lines }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, locked, lineItems, details, recordId, date, items, storeTick]);

  // What labour and other costs can be taken from: expenses already recorded, never cost of sales.
  const costAccounts = useMemo(
    () =>
      input.chart
        .filter((a) => a.category === "EXPENSE" && !/cost of (goods|sales)|cogs|shrinkage|written off|stock lost/i.test(a.name))
        .map((a) => `${a.code} ${a.name}`),
    [input.chart],
  );

  const fillFromRecipe = (from: typeof recipe, itemId: string) => {
    if (!from) return;
    const { lines, missing } = recipeLines(from, items.filter((i) => i.id !== itemId), made, apart);
    setBuild((b) => ({ ...b, details: withDetail(b.details, "itemId", itemId), lineItems: lines }));
    setRecipeNote(missing > 0 ? `${missing} part${missing === 1 ? "" : "s"} in the recipe ${missing === 1 ? "is" : "are"} no longer in your stock list. Check the parts.` : "");
  };

  const older = enabled && mode === "edit" && isOlderBuild({ typeId: BUILD_TYPE, status: status as TransactionRecord["status"], lineItems: [...lineItems], details });
  const olderFigures = older ? computeStockCount(BUILD_TYPE, details) : null;
  const draftRecipe = older ? null : recipeOf(lineItems, made);

  return {
    actions,
    recordName: buildRecordName(details, items),
    previewNote: "Nothing to post yet: pick the item, say how many, and add its parts.",
    summary: { apart, made, totals: buildTotals(details, enabled ? lineItems : []) },
    saveIssues: (to) => buildSaveIssues({ status: to, date, today: input.today, details, lines: lineItems, items, free }),
    voidBlocker: () => {
      const history = loadTransactions();
      const saved = history.find((t) => t.id === recordId);
      return saved ? buildVoidBlocker(saved, items, history) : null;
    },
    prepareSave: async (record, action) => {
      // The server works the build out from the saved records, so they go up first.
      await sendRecordPushes();
      const result = await preparePayrollSave({ record, action, me, locked, noun: "build", endpoint: "/api/builds/approve" });
      if (result.errorCode === "STOCK_CHANGED" || result.errorCode === "NOT_ENOUGH_STOCK") {
        // Someone else saved a sale or purchase: fetch it, and the build works itself out again.
        await Promise.all([hydrateTransactionsFromServer(), hydrateAdminFromServer()]);
      }
      return result;
    },
    itemProps: {
      locked,
      apart,
      items,
      itemId: finishedId,
      quantity: details.yieldQuantity ?? "",
      inStock: finished && !locked ? free(finishedId) : null,
      onMode: (toApart) => {
        setRecipeNote("");
        setBuild((b) => ({
          details: withDetail(b.details, "buildMode", toApart ? "apart" : ""),
          lineItems: toApart ? linesForApart(b.lineItems) : b.lineItems,
        }));
      },
      onItem: (itemId) => {
        setRecipeNote("");
        const next = readRecipe(items.find((i) => i.id === itemId)?.details);
        // The parts belong to the item: a recipe fills them in, unless parts were typed by hand.
        const untouched = lineItems.length === 0 || (recipe !== null && sameRecipe(recipe, recipeOf(lineItems, made), apart));
        if (untouched && next) fillFromRecipe(next, itemId);
        else setBuild((b) => ({ details: withDetail(b.details, "itemId", itemId), lineItems: untouched ? [] : b.lineItems }));
      },
      onQuantity: (text) => setBuild((b) => {
        const next = withDetail(b.details, "yieldQuantity", text);
        return { details: next, lineItems: scaleLines(b.lineItems, buildQuantity(next)) };
      }),
    },
    panelProps: {
      locked,
      apart,
      made,
      finishedName: finished?.name ?? "",
      older: olderFigures ? { quantity: olderFigures.deltaQty, unitCost: olderFigures.unitCost, value: olderFigures.value } : null,
      lines: older ? [] : lineItems,
      items,
      finishedId,
      most: apart || locked ? null : mostYouCanBuild(lineItems, made),
      costAccounts,
      recipe: {
        saved: recipe !== null,
        inUse: recipe !== null && sameRecipe(recipe, draftRecipe, apart),
        canSave: !apart && finished !== undefined && draftRecipe !== null && !sameRecipe(recipe, draftRecipe),
        note: recipeNote,
      },
      onUseRecipe: () => fillFromRecipe(recipe, finishedId),
      onSaveRecipe: async () => {
        if (!draftRecipe) return;
        // Start from the server's copy: a page still loading would otherwise write over the recipe.
        await sendRecordPushes();
        await hydrateAdminFromServer();
        const current = loadAdminRecords().find((r) => r.id === finishedId);
        if (!current) return;
        upsertAdminRecord({ ...current, details: { ...(current.details ?? {}), [RECIPE_KEY]: JSON.stringify(draftRecipe) } });
        await sendRecordPushes();
        setRecipeNote(`Recipe saved. Next time you build ${current.name}, these parts fill in by themselves.`);
      },
      onAddPart: (item) => setBuild((b) => ({ ...b, lineItems: addPart(b.lineItems, item) })),
      onAddCost: () => {
        const usual = costAccounts.find((a) => /salar|payroll|wage|labour/i.test(a)) ?? "";
        setBuild((b) => ({ ...b, lineItems: [...b.lineItems, costLine(b.lineItems, usual)] }));
      },
      onLine: (id, update) => setBuild((b) => ({ ...b, lineItems: b.lineItems.map((l) => (l.id === id ? update(l) : l)) })),
      onRemoveLine: (id) => setBuild((b) => ({ ...b, lineItems: b.lineItems.filter((l) => l.id !== id) })),
      details,
      onDetail: (key, value) => setBuild((b) => ({ ...b, details: withDetail(b.details, key, value) })),
      memo: input.memo,
      onMemoChange: input.setMemo,
      approval: {
        awaiting: actions.awaitingApproval,
        submittedBy: details.submittedBy ?? "",
        submittedAt: details.submittedAt ?? "",
        approvedBy: details.approvedBy ?? "",
        approvedAt: details.approvedAt ?? "",
      },
    },
  };
}
