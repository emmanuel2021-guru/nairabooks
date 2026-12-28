"use client";

/**
 * Everything the transaction editor needs for a purchase order (blueprint flag
 * `purchaseOrderWorkflow`), kept out of the shared editor: the stage, which buttons show, issuing
 * within the approval limit, the supplier's defaults, the expected delivery date, copying an
 * order, what has been received, and the close / cancel / send actions.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { addDays } from "@/components/admin/party-rules";
import { loadTransactions, TRANSACTIONS_STORE_EVENT } from "@/components/transactions/transactions-store";
import type { TransactionLineItem, TransactionRecord, TransactionStatus } from "@/components/transactions/transactions-data";
import {
  DEFAULT_LEAD_DAYS,
  isOrderLocked,
  canRemoveOrder,
  lineProgress,
  movedExpectedDelivery,
  openOrders,
  purchaseOrderCopy,
  purchaseOrderSaveIssue,
  purchaseOrderShareText,
  purchaseOrderStage,
  receivedAgainstOrder,
  shipToChoices,
  termsOptions,
  type PurchaseOrderStage,
} from "@/components/transactions/purchase-order-rules";
import { emailOrderToSupplier, requestOrderIssue } from "@/components/transactions/purchase-order-actions";
import { saveDocument } from "@/components/transactions/requisition-actions";
import { whatsAppReceiptUrl } from "@/components/transactions/receipt-rules";
import type { PurchaseOrderPanelProps } from "@/components/transactions/PurchaseOrderPanel";

export interface PurchaseOrderButtons {
  readonly draftLabel: string | null;
  readonly primary: { readonly label: string; readonly status?: TransactionStatus } | null;
}

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly reference: string;
  readonly status: TransactionStatus;
  readonly date: string;
  readonly dueDate: string;
  readonly counterparty: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly totalNgn: number;
  readonly pickedParty: AdminRecord | undefined;
  readonly adminRecords: readonly AdminRecord[];
  /** Bumped after a save, so received figures are read again. */
  readonly refreshKey?: unknown;
  readonly buildRecord: (status: TransactionStatus) => TransactionRecord;
  readonly applySaved: (record: TransactionRecord) => void;
  readonly applyCopy: (copy: ReturnType<typeof purchaseOrderCopy>) => void;
  readonly updateDetail: (key: string, value: string) => void;
  readonly setDueDate: (iso: string) => void;
  readonly setStatusBanner: (message: string | null) => void;
  readonly setErrorBanner: (message: string | null) => void;
}

export interface PreparedSave {
  /** The record to save in place of the one built (status and approval stamp set). */
  readonly record?: TransactionRecord;
  /** Added to the "saved" message. */
  readonly note?: string;
  /** Stops the save with this message. */
  readonly error?: string;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shortDate(iso: string): string {
  if (!iso) return "";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function usePurchaseOrderEditor(input: Input) {
  const { enabled, mode, updateDetail } = input;

  // Saved transactions live in this browser's store: read them after mount only.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [busy, setBusy] = useState(false);
  const [storeTick, setStoreTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const bump = () => setStoreTick((n) => n + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [enabled]);

  const all = useMemo(
    () => (enabled && mounted ? loadTransactions() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, mounted, storeTick, input.refreshKey],
  );
  const received = useMemo(
    () => (enabled ? receivedAgainstOrder({ id: input.recordId, reference: input.reference, lineItems: input.lineItems }, all) : new Map<string, number>()),
    [enabled, all, input.recordId, input.reference, input.lineItems],
  );
  const stage: PurchaseOrderStage =
    mode === "create" ? "draft" : purchaseOrderStage({ status: input.status, details: input.details, lineItems: input.lineItems }, received);
  const locked = enabled && mode === "edit" && isOrderLocked(stage);

  // Who raised it: the signed-in member, stamped on a new order (approval checks it).
  const hasRaiser = !!input.details.raisedById;
  useEffect(() => {
    if (!enabled || mode !== "create" || hasRaiser) return;
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { user?: { id?: string; fullName?: string; email?: string } } | null) => {
        const user = body?.user;
        if (cancelled || !user?.id) return;
        updateDetail("raisedById", user.id);
        const name = user.fullName?.trim() || user.email?.trim();
        if (name) updateDetail("raisedBy", name);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, hasRaiser]);

  // Where to deliver: the company's address (the first choice on a new order) and the warehouses.
  const [companyName, setCompanyName] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/company-profile", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((p: { legalName?: string; address?: string } | null) => {
        if (cancelled || !p) return;
        setCompanyName(p.legalName?.trim() ?? "");
        setCompanyAddress(p.address?.trim() ?? "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  const shipTo = input.details.shipToWarehouse ?? "";
  useEffect(() => {
    if (!enabled || mode !== "create" || shipTo.trim() || !companyAddress) return;
    updateDetail("shipToWarehouse", companyAddress);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, companyAddress]);
  const warehouses = useMemo(
    () =>
      enabled
        ? input.adminRecords.filter((r) => r.module === "inventory").map((r) => r.details?.warehouseLocation?.trim() ?? "")
        : [],
    [enabled, input.adminRecords],
  );

  // A new order is expected a week after it is dated; moving the order date keeps that gap.
  const lastDate = useRef(input.date);
  const startedDue = useRef(false);
  useEffect(() => {
    if (!enabled || mode !== "create" || startedDue.current) return;
    startedDue.current = true;
    if (new URLSearchParams(window.location.search).get("copyFrom")) return;
    input.setDueDate(addDays(input.date, DEFAULT_LEAD_DAYS));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode]);
  useEffect(() => {
    if (!enabled || locked) return;
    const prev = lastDate.current;
    lastDate.current = input.date;
    if (!prev || prev === input.date) return;
    input.setDueDate(movedExpectedDelivery(prev, input.date, input.dueDate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, input.date]);

  // The supplier's own payment terms and TIN when the supplier is picked (new or draft orders).
  const appliedSupplier = useRef<string | undefined>(undefined);
  const party = input.pickedParty?.module === "vendors" ? input.pickedParty : undefined;
  useEffect(() => {
    if (!enabled || locked || !party) return;
    if (appliedSupplier.current === party.id) return;
    const first = appliedSupplier.current === undefined;
    appliedSupplier.current = party.id;
    // An order opened for editing keeps the terms it was saved with until the supplier changes.
    if (first && mode === "edit") return;
    const terms = party.details?.paymentTerms?.trim();
    if (terms) updateDetail("paymentTerms", terms);
    const tin = party.details?.tinNumber?.trim();
    if (tin) updateDetail("vendorTin", tin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, locked, party?.id]);

  // "Copy to new order": ?copyFrom=<id> fills a new draft from a saved order.
  useEffect(() => {
    if (!enabled || mode !== "create") return;
    const sourceId = new URLSearchParams(window.location.search).get("copyFrom");
    if (!sourceId) return;
    const apply = (): boolean => {
      const source = loadTransactions().find((t) => t.id === sourceId);
      if (!source || source.typeId !== "purchase-orders") return false;
      appliedSupplier.current = source.counterpartyId; // keep the copied terms
      input.applyCopy(purchaseOrderCopy(source, todayIso(), (i) => `line-${i + 1}-${Date.now().toString(36)}`));
      lastDate.current = todayIso();
      input.setStatusBanner(`Copied from ${source.reference}. Check the quantities and prices, then issue it.`);
      return true;
    };
    if (apply()) return;
    const retry = () => {
      if (apply()) window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    };
    window.addEventListener(TRANSACTIONS_STORE_EVENT, retry);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode]);

  function saveIssue(): string | null {
    if (!enabled) return null;
    return purchaseOrderSaveIssue({ date: input.date, expectedDelivery: input.dueDate, lines: input.lineItems });
  }

  /**
   * The record a save stores. "Issue" (status Open) asks the server first: within the member's
   * approval limit the order is issued with their stamp; above it, a new order waits for approval
   * and a waiting one stays waiting with the reason.
   */
  async function prepareSave(record: TransactionRecord, requested: TransactionStatus | undefined): Promise<PreparedSave> {
    if (!enabled) return {};
    const terms = record.details?.paymentTerms?.trim();
    const base: TransactionRecord = {
      ...record,
      // The terms are what the supplier is paid on; there is no separate payment method.
      paymentMethod: terms || record.paymentMethod,
      // Nothing posts, so there are no accounts to name.
      bankOrGlAccount: "",
    };
    if (requested !== "Open") return { record: base };
    setBusy(true);
    const asked = await requestOrderIssue({ ...base, status: mode === "create" ? "Draft" : base.status === "Pending" ? "Pending" : "Draft" });
    setBusy(false);
    if (asked.kind === "error") return { error: `${record.reference} wasn't issued: ${asked.message}` };
    if (asked.kind === "needs-approval") {
      if (stage === "waiting") return { error: asked.message };
      return {
        record: { ...base, status: "Pending" },
        note: ` It is waiting for approval: ${asked.message.replace(/^This order is for /, "it is for ")}`,
      };
    }
    const a = asked.approval;
    return {
      record: {
        ...base,
        status: "Open",
        details: {
          ...base.details,
          approvedBy: a.approvedBy,
          approvedById: a.approvedById,
          approvedAt: a.approvedAt,
        },
      },
    };
  }

  const buttons: PurchaseOrderButtons = !enabled
    ? { draftLabel: null, primary: null }
    : mode === "create" || stage === "draft"
      ? { draftLabel: mode === "create" ? "Save as draft" : "Save draft", primary: { label: "Issue purchase order", status: "Open" } }
      : stage === "waiting"
        ? { draftLabel: "Back to draft", primary: { label: "Approve & issue", status: "Open" } }
        : { draftLabel: null, primary: null };

  async function changeStatus(status: TransactionStatus, extra: Record<string, string>, done: string, failed: string) {
    input.setErrorBanner(null);
    const record = input.buildRecord(input.status);
    setBusy(true);
    const saved = await saveDocument({ ...record, status, bankOrGlAccount: "", details: { ...record.details, ...extra } });
    setBusy(false);
    if (!saved.ok) return input.setErrorBanner(`${record.reference} ${failed}: ${saved.message}`);
    input.applySaved(saved.value);
    input.setStatusBanner(done.replace("{ref}", saved.value.reference));
  }

  async function emailToSupplier() {
    input.setErrorBanner(null);
    setBusy(true);
    const sent = await emailOrderToSupplier(input.recordId);
    setBusy(false);
    if (sent.ok) input.setStatusBanner(`Emailed ${input.reference} to ${sent.sentTo}.`);
    else input.setErrorBanner(`The email wasn't sent: ${sent.message}`);
  }

  const supplierPhone = party?.details?.phone1 ?? party?.details?.phone ?? "";
  const whatsAppUrl =
    enabled && mode === "edit"
      ? whatsAppReceiptUrl(
          supplierPhone,
          purchaseOrderShareText({
            companyName: companyName || "Our company",
            reference: input.reference,
            date: shortDate(input.date),
            expected: shortDate(input.dueDate),
            shipTo,
            terms: input.details.paymentTerms ?? "",
            totalNgn: input.totalNgn,
            lines: input.lineItems,
          }),
        )
      : null;

  const supplierOpenOrders = useMemo(
    () =>
      enabled && input.counterparty.trim()
        ? openOrders(
            all.filter((t) => t.id !== input.recordId),
            (o) => receivedAgainstOrder(o, all),
            todayIso(),
            input.counterparty,
          )
        : [],
    [enabled, all, input.recordId, input.counterparty],
  );

  const panelProps: PurchaseOrderPanelProps = {
    stage,
    saved: mode === "edit",
    recordId: input.recordId,
    reference: input.reference,
    supplier: party?.name ?? input.counterparty,
    details: input.details,
    progress: lineProgress(input.lineItems, received),
    openOrders: supplierOpenOrders,
    supplierEmail: party?.details?.email?.trim() ?? "",
    whatsAppUrl,
    busy,
    onEmail: () => void emailToSupplier(),
    onClose: (reason) =>
      void changeStatus(
        "Posted",
        { closedOn: todayIso(), ...(reason ? { closeReason: reason } : {}) },
        "Closed {ref}. Nothing more is expected on it.",
        "wasn't closed",
      ),
    onCancel: (reason) =>
      void changeStatus(
        "Voided",
        { voidedOn: todayIso(), ...(reason ? { voidReason: reason } : {}) },
        "Cancelled {ref}. It stays in the list marked Cancelled.",
        "wasn't cancelled",
      ),
  };

  return {
    stage,
    locked,
    busy,
    buttons,
    canRemove: enabled && mode === "edit" && canRemoveOrder(stage),
    saveIssue,
    prepareSave,
    fieldOptions: enabled ? { paymentTerms: termsOptions(input.details.paymentTerms) } : {},
    fieldSuggestions: enabled ? { shipToWarehouse: shipToChoices(companyAddress, warehouses, shipTo) } : {},
    panelProps,
  };
}
