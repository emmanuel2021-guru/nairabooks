/**
 * Document layout (blueprint.documentLayout, on for every editor): laid out like the printed
 * document, with a summary rail, and the line table names lines that are started but not finished.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describeLineIssues, lineIssues } from "@/components/transactions/document-lines";
import { TRANSACTION_EDITOR_BLUEPRINTS } from "@/components/transactions/transaction-editor-schemas";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import { resetAdminStore } from "@/components/admin/admin-store";

const line = (id: string, description: string, quantity: number, unitPriceNgn: number) => ({
  id,
  description,
  quantity,
  unitPriceNgn,
});

describe("lineIssues", () => {
  it("ignores empty and complete lines", () => {
    expect(lineIssues([line("a", "", 1, 0), line("b", "Room hire", 2, 25000)])).toEqual([]);
  });

  it("names what each started line is missing, numbered as the table numbers them", () => {
    const issues = lineIssues([
      line("a", "Room hire", 1, 25000),
      line("b", "Projector", 1, 0),
      line("c", "", 1, 5000),
      line("d", "Catering", 0, 0),
    ]);
    expect(issues).toEqual([
      { lineId: "b", lineNumber: 2, needs: "needs a price" },
      { lineId: "c", lineNumber: 3, needs: "needs a description" },
      { lineId: "d", lineNumber: 4, needs: "needs a quantity and a price" },
    ]);
    expect(describeLineIssues(issues)).toBe(
      "Line 2 needs a price · Line 3 needs a description · Line 4 needs a quantity and a price",
    );
  });

  it("treats a description of only spaces as missing", () => {
    expect(lineIssues([line("a", "   ", 0, 100)])[0]?.needs).toBe("needs a description and a quantity");
  });
});

describe("the blueprint flag", () => {
  it("is on for every editor (none opts out)", () => {
    const off = Object.values(TRANSACTION_EDITOR_BLUEPRINTS)
      .filter((b) => b.documentLayout === false)
      .map((b) => b.typeId);
    expect(off).toEqual([]);
  });
});

describe("the sales invoice editor", () => {
  beforeEach(() => {
    resetTransactionsStore();
    resetAdminStore();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("puts the number, dates and payment terms in one column beside the customer", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    const meta = within(screen.getByTestId("document-header")).getByRole("group", { name: "Sales Invoice details" });
    expect(within(meta).getByLabelText("Invoice Number")).toBeTruthy();
    expect(within(meta).getByLabelText("Invoice Date")).toBeTruthy();
    expect(within(meta).getByLabelText("Payment Terms")).toBeTruthy();
    expect(within(meta).getByTestId("simple-due-date")).toBeTruthy();
    // Each appears once: not again further down the form.
    expect(screen.getAllByLabelText("Payment Terms")).toHaveLength(1);
    expect(screen.getAllByTestId("simple-due-date")).toHaveLength(1);
  });

  it("keeps the editable due date in the header in Full mode", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.click(screen.getByRole("button", { name: "Full Creation" }));
    await screen.findByTestId("tx-full-pane");
    const meta = screen.getByRole("group", { name: "Sales Invoice details" });
    expect(within(meta).getByLabelText("Payment Terms")).toBeTruthy();
    expect(meta.querySelector("#tx-due-date")).not.toBeNull();
    expect(document.querySelectorAll("#tx-due-date")).toHaveLength(1);
    expect(screen.getAllByLabelText("Payment Terms")).toHaveLength(1);
  });

  it("says which line is unfinished once you leave it", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    const note = screen.getByTestId("line-issues");
    expect(note.textContent).toBe("");
    const description = screen.getByLabelText("Line 1 Description");
    fireEvent.focus(description);
    fireEvent.change(description, { target: { value: "Room hire" } });
    // Still typing in the line: no nagging yet.
    expect(note.textContent).toBe("");
    fireEvent.blur(description, { relatedTarget: null });
    expect(note.textContent).toBe("Line 1 needs a price");
  });

  it("lays out other documents the same way", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="quotes-sales-orders" />);
    await screen.findByTestId("tx-simple-pane");
    const header = screen.getByTestId("document-header");
    expect(within(header).getByRole("group", { name: /details$/ })).toBeTruthy();
    expect(screen.getByTestId("line-issues")).toBeTruthy();
  });
});

describe("the summary rail", () => {
  beforeEach(() => {
    resetTransactionsStore();
    resetAdminStore();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("holds the totals and the post button, outside the form card", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    const rail = screen.getByRole("complementary", { name: "Sales Invoice summary" });
    expect(within(rail).getByTestId("totals-summary")).toBeTruthy();
    expect(within(rail).getByRole("button", { name: /Post Sales Invoice/ })).toBeTruthy();
    expect(rail.contains(screen.getByTestId("tx-simple-pane"))).toBe(false);
    expect(screen.getAllByTestId("totals-summary")).toHaveLength(1);
  });

  it("is used by every other editor too, named for its own party", async () => {
    // (A journal shows its totals once, under its own lines.)
    for (const typeId of ["bills", "vendor-credit-memos"] as const) {
      const { unmount } = render(<TransactionRecordEditorWorkspace mode="create" typeId={typeId} />);
      await screen.findByTestId("tx-simple-pane");
      const rail = screen.getByTestId("summary-rail");
      expect(within(rail).getByTestId("totals-summary")).toBeTruthy();
      expect(within(screen.getByTestId("tx-simple-pane")).queryByTestId("totals-summary")).toBeNull();
      unmount();
    }
    render(<TransactionRecordEditorWorkspace mode="create" typeId="bills" />);
    await screen.findByTestId("tx-simple-pane");
    expect(within(screen.getByTestId("summary-rail")).getByText("No supplier yet")).toBeTruthy();
  });
});
