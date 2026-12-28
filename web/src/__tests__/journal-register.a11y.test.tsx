import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { TopNavCapsule } from "@/components/TopNavCapsule";
import { JournalRegister } from "@/components/JournalRegister";
import { WorkspaceModeProvider } from "@/state/workspace-mode";
import type { FiscalPeriod, JournalVoucher } from "@/types/ledger";

const SAMPLE_PERIODS: FiscalPeriod[] = [
  {
    id: "22222222-2222-4222-8222-222222220002",
    label: "FY2026",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "OPEN",
    camaCertification: null,
  },
];

const VOUCHER = {
  __typename: "JournalVoucher",
  id: "v-1",
  voucherNumber: "GL-2026-0007",
  postingDate: "2026-05-04",
  reference: "JV-2026-003",
  status: "POSTED",
  totalDebitNgn: "50000.00",
} as unknown as JournalVoucher;

describe("Zero-Sidebar TopNavCapsule and JournalRegister A11Y-01..05", () => {
  it("renders zero sidebars, single H1, 5-tab whitespace-nowrap capsule, and a register that sends new entries to the journal page", async () => {
    const user = userEvent.setup();

    const { container } = render(
      <WorkspaceModeProvider>
        <a href="#main-content" className="nb-skip-link">
          Skip to main content
        </a>
        <TopNavCapsule activeTab="books" />
        <main id="main-content">
          <JournalRegister
            periods={SAMPLE_PERIODS}
            initialVouchers={[{ cursor: "c", node: VOUCHER } as never]}
          />
        </main>
      </WorkspaceModeProvider>,
    );

    // A11Y-01 & A11Y-02: Skip link, zero <aside>, single <h1>, 5 floating tabs
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute(
      "href",
      "#main-content",
    );
    expect(container.querySelectorAll("aside")).toHaveLength(0);
    expect(container.querySelectorAll("h1")).toHaveLength(1);

    for (const label of ["Overview", "Transactions", "Reconcile", "Reports", "Admin"]) {
      const link = screen.getByRole("link", { name: label });
      expect(link.className).toContain("whitespace-nowrap");
    }
    for (const removed of ["Books", "People & Stock", "Sign In", "Access & Audit", "+ New Entry"]) {
      expect(screen.queryByRole("link", { name: removed })).toBeNull();
      expect(screen.queryByRole("button", { name: removed })).toBeNull();
    }

    // Settings link and Sign Out button in TopNavCapsule
    const settingsLink = screen.getByRole("link", { name: "Settings" });
    expect(settingsLink).toHaveAttribute("href", "/security");
    expect(settingsLink.className).toContain("min-h-[44px]");
    expect(settingsLink.className).toContain("min-w-[44px]");

    const signOutBtn = screen.getByRole("button", { name: "Sign Out" });
    expect(signOutBtn.className).toContain("min-h-[44px]");
    expect(signOutBtn.className).toContain("min-w-[44px]");

    // Simple | Pro mode pill
    const proBtn = screen.getByRole("button", { name: "Pro" });
    expect(proBtn).toHaveAttribute("aria-pressed", "false");
    await user.click(proBtn);
    expect(proBtn).toHaveAttribute("aria-pressed", "true");

    // The register: entries can be read (and, in Pro, reversed) here; new ones are written on
    // the General Journal page.
    expect(container.querySelectorAll('th[scope="col"]').length).toBeGreaterThanOrEqual(4);
    expect(screen.getByRole("rowheader", { name: "GL-2026-0007" })).toBeTruthy();
    expect(screen.getByLabelText("Reversal reason for GL-2026-0007")).toBeTruthy();
    expect(screen.getByRole("link", { name: "New journal" })).toHaveAttribute("href", "/transactions/general-journal/new");
    expect(container.querySelector("form")).toBeNull();

    // Zero fixed bottom-0 overlays (A11Y-04)
    expect(container.innerHTML).not.toContain("fixed bottom-0");

    // Run automated axe-core WCAG 2.1 AA scan
    const results = await axe.run(container);
    expect(results.violations).toEqual([]);
  });
});
