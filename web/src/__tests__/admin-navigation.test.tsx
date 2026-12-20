import React from "react";
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { AdminMaintainWorkspace } from "@/components/AdminMaintainWorkspace";
import { quickFindResults } from "@/components/admin/AdminQuickFind";
import { loadAdminRecords, resetAdminStore } from "@/components/admin/admin-store";
import { WorkspaceModeProvider } from "@/state/workspace-mode";

function renderAdmin() {
  return render(
    <WorkspaceModeProvider>
      <AdminMaintainWorkspace workspaceName="Lagos Trading & Hospitality Ltd" workspaceRc="RC 1482910" />
    </WorkspaceModeProvider>,
  );
}

describe("Admin navigation", () => {
  beforeEach(() => {
    resetAdminStore();
    window.history.replaceState(null, "", "/admin");
  });

  it("finds screens by section words and records by name or code", () => {
    const records = loadAdminRecords();
    const tax = quickFindResults("tax", records);
    expect(tax.some((r) => r.kind === "screen" && r.id === "taxes")).toBe(true);

    const eko = quickFindResults("eko", records);
    expect(eko.some((r) => r.kind === "record" && r.record.name === "Eko Atlantic Suites Ltd")).toBe(true);

    const byCode = quickFindResults("CUS-118", records);
    expect(byCode.some((r) => r.kind === "record" && r.record.code === "CUS-118")).toBe(true);

    // Empty box lists every screen as a menu
    expect(quickFindResults("", records).every((r) => r.kind === "screen")).toBe(true);
  });

  it("opens Find with Ctrl+K and jumps to a screen with Enter", () => {
    renderAdmin();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const dialog = screen.getByRole("dialog", { name: /Find in Admin/i });
    const box = within(dialog).getByRole("combobox");
    fireEvent.change(box, { target: { value: "budgets" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: /^Budgets$/i })).toBeTruthy();
  });

  it("Back returns to the previous Admin screen", () => {
    renderAdmin();
    const nav = screen.getByRole("navigation", { name: /Admin sections/i });
    fireEvent.click(within(nav).getByRole("button", { name: /^Vendors/i }));
    expect(window.location.search).toBe("?module=vendors");

    act(() => {
      window.history.replaceState(null, "", "/admin");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("heading", { name: /^Customers & Prospects$/i })).toBeTruthy();
  });

  it("labels each record's switch Active/Paused and shows balances without a separate Debit badge", () => {
    renderAdmin();
    expect(screen.getAllByText("Active").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^Debit$/)).toBeNull();
    // Clicking the name opens the record
    expect(screen.getByRole("link", { name: "Eko Atlantic Suites Ltd" }).getAttribute("href")).toBe(
      "/admin/customers/cust-1",
    );
  });
});
