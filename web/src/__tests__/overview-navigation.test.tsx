import React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { WorkspaceModeProvider } from "@/state/workspace-mode";
import { OverviewLandingClient, demoTimeframes } from "@/components/OverviewLandingClient";
import { searchDestinations } from "@/components/workspace/GlobalSearch";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { postStandardTransactionViaBff } from "@/lib/bff-client";
import { buildLiveOverview } from "@/lib/overview-bff";
import { writeRecordCollection } from "@/lib/records-bff";

function renderDemo() {
  return render(
    <WorkspaceModeProvider>
      <OverviewLandingClient
        authenticatedUser={null}
        workspaceName="Lagos Trading & Hospitality Ltd"
        workspaceRc="RC 1482910"
        accountCount={6}
        voucherCount={2}
        bankBalanceNgn="48,250,000.00"
        receivablesNgn="12,480,000.00"
        payablesNgn="4,920,000.00"
      />
    </WorkspaceModeProvider>,
  );
}

describe("Overview navigation", () => {
  it("ends the demo chart on the current month", () => {
    const t = demoTimeframes(new Date(2026, 11, 17)); // 17 Dec 2026
    expect(t.month.cashFlowBars.map((b) => b.label)).toEqual(["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(t.month.cashFlowSummary).toMatch(/^Trailing 6 months \(Jul – Dec\)/);
    expect(demoTimeframes(new Date(2027, 1, 3)).ytd.cashFlowBars[0]!.label).toBe("Sep");
  });

  it("links the headline, every figure and the to-do list to where the work is done", () => {
    renderDemo();
    expect(screen.getByRole("link", { name: /3 invoices are overdue/i }).getAttribute("href")).toBe("#overview-receivables");
    expect(screen.getByRole("link", { name: /7 bank lines need matching/i }).getAttribute("href")).toBe("/reconcile");
    expect(screen.getByRole("link", { name: /Cash on hand/i }).getAttribute("href")).toBe("/reconcile");
    expect(screen.getByRole("link", { name: /Net income/i }).getAttribute("href")).toBe("/reports?report=income-statement");
    expect(screen.getByRole("heading", { name: /Needs attention/i })).toBeTruthy();
    expect(screen.getByText(/Chase 3 overdue invoices/i)).toBeTruthy();
    expect(screen.getByText(/Pay 2 bills due this week/i)).toBeTruthy();
    // Company name no longer crowds the period tabs.
    expect(screen.queryByText(/RC 1482910/)).toBeNull();
  });

  it("changes money in and out with the period", () => {
    renderDemo();
    expect(screen.getByRole("link", { name: /Money in/i }).textContent).toContain("28.4M");
    fireEvent.click(screen.getByRole("tab", { name: /This Quarter/i }));
    expect(screen.getByRole("link", { name: /Money in/i }).textContent).toContain("79.3M");
  });

  it("reminds every overdue customer at once", async () => {
    renderDemo();
    fireEvent.click(screen.getByRole("button", { name: /Remind all 3 customers/i }));
    expect(await screen.findByText(/no email is sent for these 3 invoices/i)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Reminded /i })).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /Remind all/i })).toBeNull();
  });
});

describe("Global search", () => {
  it("finds pages, reports and new-transaction forms by plain words", () => {
    expect(searchDestinations("aged rec")[0]).toMatchObject({ href: "/reports?report=aged-receivables" });
    expect(searchDestinations("bill a customer")[0]).toMatchObject({ href: "/transactions/sales-invoicing/new" });
    expect(searchDestinations("vendors").map((d) => d.href)).toContain("/admin?module=vendors");
    expect(searchDestinations("zzzz")).toHaveLength(0);
  });
});

describe("Live overview bills", () => {
  it("lists unpaid supplier bills soonest first, net of payments", async () => {
    const reg = registerWorkspaceAccountViaBff(
      JSON.stringify({ fullName: "Bill Owner", email: `bills-${Date.now()}@co.ng`, password: "Bill#2026pass", workspaceName: "Bills Ltd", businessType: "RETAIL_ECOMMERCE" }),
    );
    const ws = (reg.body as { workspace: { id: string } }).workspace.id;
    const line = (unitPriceNgn: number) => ({ quantity: 1, unitPriceNgn, vatApplicable: false, accountCode: "6120" });
    const late = { id: "b1", typeId: "bills", reference: "BILL-1", counterparty: "Landlord", date: "2026-11-01", dueDate: "2026-11-20", amountNgn: 50_000, lineItems: [line(50_000)] };
    const soon = { id: "b2", typeId: "bills", reference: "BILL-2", counterparty: "Diesel Co", date: "2026-11-10", dueDate: "2026-11-27", amountNgn: 20_000, lineItems: [line(20_000)] };
    const later = { id: "b3", typeId: "bills", reference: "BILL-3", counterparty: "Diesel Co", date: "2026-11-12", dueDate: "2026-12-20", amountNgn: 30_000, lineItems: [line(30_000)] };
    const records = [late, soon, later].map((t) => ({ status: "Posted", whtAmountNgn: 0, ...t }));
    for (const tx of records) {
      expect((await postStandardTransactionViaBff(JSON.stringify(tx), ws)).status).toBe(201);
    }
    await writeRecordCollection("transactions", ws, JSON.stringify(records));

    const o = buildLiveOverview(ws, new Date(2026, 10, 24)); // 24 Nov 2026
    expect(o.upcomingBills.map((b) => [b.billRef, b.daysUntilDue])).toEqual([
      ["BILL-1", -4],
      ["BILL-2", 3],
      ["BILL-3", 26],
    ]);
    expect(o.billsDueSoonCount).toBe(2);
    expect(o.overdueTotalNgn).toBe("₦0.00");
    expect(o.timeframes.month.moneyInNgn).toBe("₦0");
  });
});
