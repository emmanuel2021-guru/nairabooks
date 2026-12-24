- **Active Mandatory Skills:** `None (Standard Stage Mode)`

# Living Workspace State (`STATE.md`)

- **Project:** NairaBooks (`ac`) — Zero-jargon Nigerian IFRS / Tax Act 2025 / CAMA 2020 accounting & business operations platform
- **Active Stage:** **Phase 6 Core Build Loop: Dark Mode Tab Contrast Fix & Inventory Concepts Disambiguation**
- **Wizard Skills Executed:** `128 / 128` (`100%`) — All 12 active phases verified with concrete deliverables, code, automated test suites, and documentation.
- **Update 5 (2026-12-24):** Every sales, purchasing, banking and payroll page audited, plus the General Journal (ADR-078 to 081). Approvals, attachments, automatic PAYE and safe saving from several tabs added. See the 2026-12-24 entries in `docs/STAGE_LOG.md`. Next: try approvals with two real members, then deploy.
- **Update 4 (2026-11-24):** Core accounting verified end to end (ADR-054). Every transaction type posts correct double entry to the company's own ledger. Edits replace and deletes reverse vouchers, Admin accounts and opening balances reach the ledger, and all core reports read real data. Vitest 26 files, `tsc` clean. Next: commit, set `DATABASE_URL` on Render, relational schema migration.
- **Update 3 (2026-11-23):** Postgres persistence live (ADR-053): set `DATABASE_URL` (Neon) on Render. Python package retired. Admin/Transactions records server-backed. Vitest 25 files, `tsc` clean, build OK. Next: relational schema migration, reports for non-demo workspaces, stop duplicate vouchers on transaction edits.
- **Update 2 (2026-11-23):** Production auth hardened (ADR-052): required `NAIRABOOKS_SESSION_SECRET`, demo accounts opt-in via `NAIRABOOKS_DEMO_PASSWORD`, no anonymous owner fallback, password reset disabled in production, random one-time passwords for invites. Vitest 21 files / 87 tests, `tsc` clean, build OK. Deferred: Admin/Transactions persistence (awaiting database decision).
- **Update (2026-11-23):** Fixed cross-tenant leak in `/api/transactions` (local ledger now per-workspace, ADR-051) and 7 `tsc --noEmit` errors in test fixtures. Verified: `tsc` clean, Vitest 20 files / 76 tests. Repo root cleaned (reference files in ignored `_reference/`). Open: no persistent storage on deploy; Python backend unused; session secret not required in production.
- **Latest Milestone (2026-11-19):** **Dark Mode Tab Contrast Fix & Inventory Stock Concepts Disambiguation Verified:**
  - **Fixed Dark Mode Error on Admin Tabs:** The category tab capsule (`People & Payroll`, `Books & Budgets`, `Stock, Jobs & Assets`, `Company & Defaults`, `Taxes & Users`) was rendering as a bright light-gray box with washed-out gray text in dark mode. Styled with dark background (`dark:!bg-[#18181A]`, `dark:border-[#2C2C2E]`), elevated active pill (`dark:!bg-[#2C2C2E]`), and crisp high-contrast text (`dark:!text-[#A1A1AA]` inactive, `dark:!text-white` active). Extended `globals.css` to blanket-cover all `bg-[#E5E5EA]` opacity variants.
  - **Inventory Concepts & Stock Calculations Disambiguated:** Clarified Physical On Hand (42) minus Committed on Sales Orders (6) = Available to Promise (36). Clarified Reorder Status threshold logic and Commissionable sales toggle. Renamed confusing `Qty On Hand / Cost` to `Total Stock Valuation / Cost on Hand (₦)` and reset new item defaults to 0.
  - **Verified Clean:** 110 Python pytest tests (100% pass), Next.js production build compiling all 45 routes cleanly in 20.1s, 19 Vitest test suites (73 tests, 0 axe-core violations), and workflow verification passing at 100%.
- **Baseline Verified Working:**
  - `uv run pytest -q`: `110 passed` across 29 test modules (100%).
  - `uv run ruff check src tests` & `uv run mypy src tests` (`103` source files): clean (0 issues).
  - `web`: `npm run build` (all 45 routes compiled cleanly), `npm test` (`19` test files, `73` vitest tests, `0` axe-core violations).
  - `python scripts/verify_workflow.py --project .`: `128 / 128` wizard skills verified (`executed=128`, 100%).
- **Project Status:** **Dark Mode Tab Contrast & Inventory Concepts Disambiguated.** Server running on port 3000. Ready for next operational feature slices.
