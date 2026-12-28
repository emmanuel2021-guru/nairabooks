"use client";

/**
 * Everything the transaction editor needs for a purchase request batch (blueprint flag
 * `requisitionWorkflow`), kept out of the shared editor: the panel's data, the save checks, which
 * buttons show, and the approve / make purchase orders / cancel / export actions.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { committedOnSalesOrders } from "@/components/admin/inventory-rules";
import { loadTransactions } from "@/components/transactions/transactions-store";
import type {
  TransactionLineItem,
  TransactionRecord,
  TransactionStatus,
} from "@/components/transactions/transactions-data";
import { computeStockOnHand, isTrackedStockItem, toAmount } from "@/lib/posting-rules";
import {
  detailsAfterEdit,
  isRequisitionLocked,
  lowStockSuggestions,
  preferredSupplierName,
  requisitionCsv,
  requisitionSaveIssue,
  requisitionStage,
  warehouseChoices,
  type RequisitionStage,
} from "@/components/transactions/requisition-rules";
import { convertToPurchaseOrders, requestApproval, saveDocument } from "@/components/transactions/requisition-actions";
import type { RequisitionPanelProps } from "@/components/transactions/RequisitionPanel";

export interface RequisitionButtons {
  /** "Save as draft" / "Save draft" (status Draft), or null. */
  readonly draftLabel: string | null;
  /** The main button, and the status it saves (undefined keeps it, see `prepareSave`). */
  readonly primary: { readonly label: string; readonly status?: TransactionStatus } | null;
}

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly status: TransactionStatus;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly adminRecords: readonly AdminRecord[];
  /** Bumped after a save, so stock levels are read again. */
  readonly refreshKey?: unknown;
  readonly buildRecord: (status: TransactionStatus) => TransactionRecord;
  readonly applySaved: (record: TransactionRecord) => void;
  readonly setLines: (update: (lines: readonly TransactionLineItem[]) => TransactionLineItem[]) => void;
  readonly updateLine: (index: number, patch: Partial<TransactionLineItem>) => void;
  readonly removeLine: (index: number) => void;
  readonly updateDetail: (key: string, value: string) => void;
  readonly defaultAccount: string;
  readonly setStatusBanner: (message: string | null) => void;
  readonly setErrorBanner: (message: string | null) => void;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function useRequisitionEditor(input: Input) {
  const { enabled, mode } = input;
  const stage: RequisitionStage = requisitionStage({ status: input.status, details: input.details });
  const locked = enabled && mode === "edit" && isRequisitionLocked(stage);
  const [busy, setBusy] = useState(false);

  // Saved transactions live in this browser's session store: read them after mount only.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Who is asking: the signed-in member, stamped on a new batch.
  const { updateDetail } = input;
  const hasRequester = !!input.details.requestedBy;
  useEffect(() => {
    if (!enabled || mode !== "create" || hasRequester) return;
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { user?: { id?: string; fullName?: string; email?: string } } | null) => {
        const user = body?.user;
        const name = user?.fullName?.trim() || user?.email?.trim();
        if (cancelled || !name) return;
        updateDetail("requestedBy", name);
        if (user?.id) updateDetail("requestedById", user.id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, hasRequester]);

  const items = useMemo(
    () => (enabled ? input.adminRecords.filter((r) => r.module === "inventory") : []),
    [enabled, input.adminRecords],
  );
  const suppliers = useMemo(
    () => (enabled ? input.adminRecords.filter((r) => r.module === "vendors") : []),
    [enabled, input.adminRecords],
  );

  const stock = useMemo(() => {
    if (!enabled || !mounted) return { onHand: new Map<string, number>(), others: [] as readonly TransactionRecord[] };
    const others = loadTransactions().filter((t) => t.id !== input.recordId);
    const onHand = computeStockOnHand(items, others.filter((t) => t.status !== "Draft"));
    return { onHand, others };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mounted, items, input.recordId, input.refreshKey]);

  const warehouse = input.details.warehouse ?? "";
  const listedItems = input.lineItems.map((l) => l.itemId).filter((id): id is string => !!id);
  const suggestions = useMemo(
    () =>
      enabled
        ? lowStockSuggestions({
            items,
            onHand: stock.onHand,
            committed: (id) => committedOnSalesOrders(id, stock.others),
            suppliers,
            warehouse,
            alreadyListed: listedItems,
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, items, stock, suppliers, warehouse, listedItems.join("|")],
  );

  const catalog = useMemo(
    () =>
      items
        .filter((i) => i.isActive !== false && isTrackedStockItem(i))
        .map((i) => ({
          itemId: i.id,
          name: i.details?.purchaseDescription?.trim() || i.name,
          unitCostNgn: Math.round(toAmount(i.details?.lastUnitCost ?? "0") * 100) / 100,
          supplier: preferredSupplierName(i.details?.preferredVendor, suppliers),
          inventoryAccount: i.details?.glInventoryAcct?.trim() ?? "",
        })),
    [items, suppliers],
  );

  const supplierNames = useMemo(
    () =>
      [...new Set(suppliers.filter((s) => s.isActive !== false).map((s) => s.name.trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [suppliers],
  );

  function saveIssue(batchName: string, lines: readonly TransactionLineItem[]): string | null {
    return enabled ? requisitionSaveIssue(batchName, lines) : null;
  }

  /**
   * The status and details a save stores. Saving changes to an approved batch sends it back for
   * approval (the approval was for what it said then).
   */
  function prepareSave(requested: TransactionStatus | undefined): {
    readonly status?: TransactionStatus;
    readonly details?: Record<string, string>;
    readonly note?: string;
  } {
    if (!enabled || mode !== "edit" || requested || stage !== "approved") return {};
    return {
      status: "Pending",
      details: detailsAfterEdit(input.details),
      note: "Changes to an approved request send it back for approval.",
    };
  }

  const buttons: RequisitionButtons = !enabled
    ? { draftLabel: null, primary: null }
    : mode === "create"
      ? { draftLabel: "Save as draft", primary: { label: "Send for approval", status: "Pending" } }
      : locked
        ? { draftLabel: null, primary: null }
        : stage === "draft"
          ? { draftLabel: "Save draft", primary: { label: "Send for approval", status: "Pending" } }
          : { draftLabel: null, primary: { label: "Save changes" } };

  function addLines(patches: readonly Partial<TransactionLineItem>[]) {
    input.setLines((lines) => {
      // An untouched empty starting line is replaced by what is added.
      const kept = lines.filter(
        (l) => l.description.trim() !== "" || l.unitPriceNgn > 0 || !!l.supplier?.trim() || patches.every((p) => !p.description),
      );
      const stamp = Date.now().toString(36);
      const added = patches.map((p, i) => ({
        id: `line-${kept.length + i + 1}-${stamp}${i}`,
        description: "",
        accountCode: input.defaultAccount,
        quantity: 1,
        unitPriceNgn: 0,
        vatApplicable: false,
        selected: true,
        ...p,
      }));
      return [...kept, ...added];
    });
  }

  async function approve() {
    input.setErrorBanner(null);
    const batch = input.buildRecord(input.status);
    const issue = requisitionSaveIssue(batch.counterparty, batch.lineItems);
    if (issue) return input.setErrorBanner(issue);
    setBusy(true);
    const approval = await requestApproval(batch);
    if (!approval.ok) {
      setBusy(false);
      return input.setErrorBanner(`${batch.reference} wasn't approved: ${approval.message}`);
    }
    const a = approval.value;
    const saved = await saveDocument({
      ...batch,
      status: "Open",
      details: {
        ...batch.details,
        approvedBy: a.approvedBy,
        approvedById: a.approvedById,
        approvedAt: a.approvedAt,
        ...(a.selfApproved ? { selfApproved: "true" } : {}),
      },
    });
    setBusy(false);
    if (!saved.ok) return input.setErrorBanner(`${batch.reference} was approved, but not saved: ${saved.message}`);
    input.applySaved(saved.value);
    input.setStatusBanner(`Approved ${saved.value.reference}. Create the purchase orders when you are ready to order.`);
  }

  async function convert() {
    input.setErrorBanner(null);
    const batch = input.buildRecord(input.status);
    setBusy(true);
    const result = await convertToPurchaseOrders(batch, suppliers, todayIso());
    setBusy(false);
    if (result.made.length > 0) input.applySaved(result.batch);
    if (result.error) {
      const made = result.made.length > 0 ? ` Made so far: ${result.made.map((m) => m.reference).join(", ")}.` : "";
      return input.setErrorBanner(`${result.error}${made}`);
    }
    input.setStatusBanner(
      `Made ${result.made.length} draft purchase order${result.made.length === 1 ? "" : "s"}: ${result.made
        .map((m) => `${m.reference} (${m.supplier})`)
        .join(", ")}. Open each to check and issue it.`,
    );
  }

  async function cancel() {
    input.setErrorBanner(null);
    const batch = input.buildRecord(input.status);
    setBusy(true);
    const saved = await saveDocument({
      ...batch,
      status: "Voided",
      details: { ...batch.details, cancelledAt: new Date().toISOString() },
    });
    setBusy(false);
    if (!saved.ok) return input.setErrorBanner(`${batch.reference} wasn't cancelled: ${saved.message}`);
    input.applySaved(saved.value);
    input.setStatusBanner(`Cancelled ${saved.value.reference}. It stays in the list marked Cancelled.`);
  }

  function exportCsv() {
    const batch = input.buildRecord(input.status);
    const blob = new Blob([requisitionCsv(batch)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${batch.reference || "purchase-request"}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const panelProps: RequisitionPanelProps = {
    lines: input.lineItems,
    onUpdateLine: input.updateLine,
    onAddLines: addLines,
    onRemoveLine: input.removeLine,
    warehouse,
    warehouseOptions: warehouseChoices(items, warehouse),
    onWarehouseChange: (value) => updateDetail("warehouse", value),
    suggestions,
    catalog,
    supplierNames,
    stage: mode === "create" ? "draft" : stage,
    details: input.details,
    locked,
    ...(mode === "edit"
      ? {
          actions: {
            busy,
            onApprove: () => void approve(),
            onConvert: () => void convert(),
            onCancel: () => void cancel(),
            onExport: exportCsv,
          },
        }
      : {}),
  };

  return { stage, locked, busy, buttons, saveIssue, prepareSave, panelProps };
}
