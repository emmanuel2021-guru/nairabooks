import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BankReconciliationWorkspace } from "@/components/BankReconciliationWorkspace";
import {
  findMatchCandidates,
  groupUnmatchedLines,
  parseStatementDate,
} from "@/components/reconcile/match-candidates";
import { formatNaira, formatStatementDate, statementSignedAmount } from "@/components/reconcile/format";
import {
  ACCESS_BANK_PARSED_TRANSACTIONS,
  INITIAL_COMPANY_LEDGER_ENTRIES,
  type CompanyLedgerEntry,
} from "@/components/reconcile/reconcile-data";
import { WorkspaceModeProvider } from "@/state/workspace-mode";
import type { ChartOfAccount } from "@/types/ledger";

const ACCOUNTS: ChartOfAccount[] = [
  {
    id: "11111111-1111-4111-8111-111111110101",
    code: "1010",
    name: "Zenith Bank Current (NGN)",
    category: "ASSET",
    ifrsTag: "CASH_AND_CASH_EQUIVALENTS",
    sourcePrimitive: "BOOKKEEPING_AND_LEDGER",
    isSystemLocked: true,
    isActive: true,
  },
];

const line = (id: string) => ACCESS_BANK_PARSED_TRANSACTIONS.find((l) => l.id === id)!;

describe("match-candidates", () => {
  it("parses bank-style dates", () => {
    expect(parseStatementDate("19-JUL-24")).toBe(Date.UTC(2024, 6, 19));
    expect(parseStatementDate("nonsense")).toBeNull();
  });

  it("ranks same-amount, same-direction, unused entries first and skips used ones", () => {
    const stmt = line("STMT-022"); // +₦2000.00 on 19-JUL-24
    const close: CompanyLedgerEntry = {
      id: "LEDGER-CLOSE",
      date: "19-JUL-24",
      voucherRef: "RCP-X",
      memo: "",
      payeeOrCustomer: "Someone",
      debitNgn: "1950.00",
      creditNgn: null,
      glAccountCode: "4010",
    };
    const ledger = [close, ...INITIAL_COMPANY_LEDGER_ENTRIES];

    const found = findMatchCandidates(stmt, ledger, new Set());
    expect(found[0]?.entry.id).toBe("LEDGER-002");
    expect(found[0]?.fit).toBe("exact");
    expect(found[0]?.daysApart).toBe(0);
    expect(found.find((c) => c.entry.id === "LEDGER-CLOSE")?.fit).toBe("close");
    // money-out entries never match a deposit
    expect(found.every((c) => c.entry.debitNgn !== null)).toBe(true);

    expect(findMatchCandidates(stmt, ledger, new Set(["LEDGER-002"]))[0]?.entry.id).toBe("LEDGER-CLOSE");
  });

  it("groups unmatched lines by kind, opening balance separately", () => {
    const groups = groupUnmatchedLines([line("STMT-001"), line("STMT-002"), line("STMT-003")]);
    expect(groups.map((g) => g.key)).toEqual(["interest", "wht", "opening"]);
  });
});

describe("reconcile formatting", () => {
  it("formats naira with separators and a single, correctly placed sign", () => {
    expect(formatNaira(6000)).toBe("₦6,000.00");
    expect(formatNaira(-1389.27)).toBe("\u2212₦1,389.27");
    expect(formatNaira(0.12, { signed: true })).toBe("+₦0.12");
    expect(formatNaira(null)).toBe("₦0.00");
  });

  it("treats a negative debit (reversal) as money in and the zero opening line as ₦0.00", () => {
    const reversal = ACCESS_BANK_PARSED_TRANSACTIONS.find((l) => l.debit?.startsWith("-"));
    if (reversal) expect(statementSignedAmount(reversal)).toBeGreaterThan(0);
    expect(formatNaira(statementSignedAmount(line("STMT-001")), { signed: true })).toBe("₦0.00");
  });

  it("formats bank dates for people", () => {
    expect(formatStatementDate("12-OCT-23")).toBe("12 Oct 2023");
    expect(formatStatementDate("not a date")).toBe("not a date");
  });
});

describe("Reconcile step 2: pick a line, then its partner", () => {
  const renderPage = () =>
    render(
      <WorkspaceModeProvider>
        <main>
          <BankReconciliationWorkspace accounts={ACCOUNTS} headingLevel="h1" />
        </main>
      </WorkspaceModeProvider>,
    );

  it("opens on unmatched lines, shows ranked partners for a selected line, and matches with M", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole("button", { name: /^Unmatched \(32\)/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: /19 Jul 2024.*AKINKUNMI OGUNSOLA\/Trsf/ })).toBeNull();

    // Unmatch a known pair so it can be matched again
    await user.click(screen.getByRole("button", { name: /^Matched \(14\)/ }));
    const matchedRow = screen.getByRole("button", { name: /19 Jul 2024.*AKINKUNMI OGUNSOLA\/Trsf/ }).parentElement!;
    await user.click(within(matchedRow).getByRole("button", { name: "Unmatch" }));
    await user.click(screen.getByRole("button", { name: /^Unmatched \(33\)/ }));

    await user.click(screen.getByRole("button", { name: /19 Jul 2024.*AKINKUNMI OGUNSOLA\/Trsf/ }));
    expect(screen.getByText(/Finding a partner for/)).toBeInTheDocument();
    expect(screen.getByText("Same amount")).toBeInTheDocument();
    expect(screen.getByText("RCP-2024-002")).toBeInTheDocument();

    await user.keyboard("m");
    expect(screen.getByText(/Matched to RCP-2024-002/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Unmatched \(32\)/ })).toBeInTheDocument();
  });

  it("offers Quick Post when nothing fits, opens it with P and closes it with Esc", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /30 May 2024.*SMS Alert Fee/ }));
    expect(screen.getByText(/No book entry has this amount/)).toBeInTheDocument();

    await user.keyboard("p");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
