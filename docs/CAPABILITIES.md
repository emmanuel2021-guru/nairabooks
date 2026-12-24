# What NairaBooks Can and Can't Do (as of 24 Dec 2026)

This is an honest status sheet for the web app in `web/`.
- **Working** means it is covered by automated tests, and the core flows were also checked in a running browser.
- **Not verified** means the feature exists but was not re-tested in the latest round.
- **Can't do yet** means it is missing or only for show.

---

## ✅ What it can do

### 1. Companies and sign-in
- **Create a company** at `/signup`. You pick an industry (retail, wholesale, manufacturing, construction, professional services, NGO, school, hospitality, …), and the company gets that industry's Nigerian IFRS chart of accounts. Its books start empty.
- **One login can own several companies.** Sign up again with the same email and that account's password, and the new company is added to your login. Switch companies on **Settings → Security**.
- **Each company's data is separate.** Ledgers, records, tax and pack settings are stored per company, and the server only serves the signed-in company's data.
- **Roles and audit trail.** You can invite team members with roles (Owner, Accountant, Bookkeeper, …). Important actions are written to a tamper-evident audit log (CAMA 2020 s.405 hash chain).
- **Team users are real sign-ins** (Admin → Users & Roles, verified 2026-12-13). Saving a Team User invites them (e-mail, or a one-time password when e-mail isn't set up) with their role; switching them off or removing them stops their sign-in. Each user has a **payment approval limit** (cheques, supplier payments and pay runs above it can only be saved as drafts for someone with a higher limit to post; blank = no limit), a **close right** (sign off / propose / view) and a **two-step sign-in requirement**: "Authenticator app or passkey required", "E-mailed code or stronger required" or "Not required". The second step can be an authenticator-app code (set up by scanning a QR code), a passkey (fingerprint, face, PIN or security key), an e-mailed 6-digit code (only where allowed) or a one-time recovery code; anyone who has set one up is asked for it at every sign-in. Settings → Security has a "Your sign-in security" card to add or remove the app and passkeys and get new recovery codes, and its quick sign-in panel asks for the code. An Owner can reset a member's sign-in security from their Team User page when they lose their phone. External auditors can't approve or close; only an Owner or CFO can sign off a close; the last active owner can't be removed.

### 2. Ledgers (Admin)
- **Chart of accounts:**
  - You can add, rename or deactivate accounts.
  - A new account can be used in transactions straight away.
  - A beginning balance typed on an account is posted as one "Opening Balances" entry against *3900 Opening Balance Equity*, and it updates if you change the balances later.
- **Customers and vendors:** the balance shown is the opening balance you typed plus every posted invoice, receipt, bill, payment and credit for that party.
- **Inventory items:**
  - Each item has a class (Stock, Service, Non-Stock, Assembly / Kit), opening quantity, unit cost, selling price, IAS 2 cost formula (FIFO or weighted average), GL accounts, warehouse, unit and preferred vendor. Service and Non-Stock items have no quantity, cost formula or stock accounts.
  - Opening stock value is worked out (quantity × unit cost) and posted on the opening balances voucher; price, cost and quantities are checked before saving, and opening stock needs a unit cost.
  - Buying, selling, returns, supplier credits and stock counts change the quantity.
  - Selling an item posts cost of sales costed with the item's formula from the purchases dated before the sale; sales returns come back at the current cost and stock-count shortages leave at it. The cost of sales account can only be a cost of sales account.
  - Quantity committed is counted from confirmed sales orders that are open or pending. Inactive items can't be picked on new transaction lines; sales / purchase descriptions fill the line description.
- **Price tiers (Item Prices):** a % off (or on) each item's list price for one customer segment, with Naira rounding (₦100 / ₦50 / kobo), a minimum gross margin floor, optional item, and effective from / to dates. Unit Price and Customer Segment are worked out, not typed; prices exclude VAT. Checked before saving: discount above −100%, markup up to 1000%, floor 0–99%, end date not before start, item must exist and have a list price, and a tier on one item can't sell it under its floor.
  - Customers have a Customer Segment; their Pricing Level dropdown lists active tiers for that segment (plus the older fixed discounts). New invoices and quotes price stock lines at the tier while the document date is inside the tier's dates, and warn when a line's price is under the tier's margin floor on the item's unit cost.
- **Employees** with a monthly pay breakdown (basic, housing, transport, other), pension (8% / 10% of basic + housing + transport) and NHF (2.5% of basic) preview, Tax ID, PFA / RSA PIN, PAYE state (36 states + FCT) and salary bank. Sales reps are flagged and are the only employees offered on customers.
- **Recurring entries (memorized transactions):** balanced multi-line journal, sales invoice or vendor bill templates (narration, per-line memo, live DR / CR totals) with weekly / monthly / quarterly / annual schedule, next run date and optional end date. Due runs are posted as General Journals from the entry or from the list ("N runs due today"); the next run date moves on only for runs the ledger accepted. Journals can't use receivables, payables, stock or Retained Earnings: for customer and vendor amounts choose Entry Type **Sales invoice** or **Vendor bill**, which post real Open invoices / bills (customer or vendor, payment terms, VAT, WHT, priced lines) after the credit-hold and budget checks. Posting is by button, not automatic; recurring documents don't carry stock items.
- **Budgets:** a Monthly Cap plus 12 monthly allocations over a fiscal year that follows the company's year-start month. The cap and every month must be valid, non-negative naira amounts, and the year can't total ₦0. All 12 months and the annual total are saved, so a later change to the cap doesn't alter agreed months. Each budget has a type (spending, income target or capital spending) and is linked to GL accounts of that type; its actual is what is posted to them each month. The editor and the Budgets list show status (On track / Alert / Over budget, or On target / Below target), and **Reports → Budget vs Actual** shows budget, actual and favourable / adverse variance for the year to date, current month or full year. Saving a transaction that takes a spending budget's month over budget shows a warning; a budget set to block stops new over-budget transactions (edits are warned only). This check runs in the app, not on the server.

### 3. Transactions — all 27 types
Every type posts a balanced voucher to the company's **own** accounts. If your chart lacks a needed account (for example a pension payable), the standard one is added for you. VAT (7.5%) and withholding tax are calculated on each line.

| Group | Types | What hits the books |
| :--- | :--- | :--- |
| Money in | Sales invoice, time & expense invoice, finance charge | Dr Receivables (less WHT), Dr WHT credit; Cr Revenue, Cr Output VAT. Stock items also post cost of sales. |
| | Receive money | Dr Bank, Cr Receivables |
| | Credit memo | Dr Sales returns, Dr Output VAT; Cr Receivables. Returned stock goes back into inventory. |
| Money out | Bill, receive inventory, write cheque | Dr Expense or Inventory, Dr Input VAT; Cr Payables (or Bank for cheques), Cr WHT payable |
| | Goods received, bill to follow | Dr Inventory (with freight, clearing and duty), Cr Goods Received Not Invoiced; the bill clears it |
| | Payment, payment run | Dr Payables, Cr Bank, Cr WHT payable when withheld. A payment ahead of a bill waits in Advances to Suppliers. A run posts only once it is paid. |
| | Vendor credit memo | Dr Payables; Cr Expense or Inventory, Cr Input VAT |
| Banking | Account register | Money in, money out or a transfer between your own accounts, with bank charges |
| | Bank deposit | Dr Bank, Cr where each receipt was waiting (till, Undeposited Funds, POS clearing); charges to expense |
| | Void cheque | Reverses the cheque's own entry on the void date |
| Payroll | Payslip | Dr Salaries (gross + employer pension, or employer pension to the PenCom rule's expense account); Cr PAYE, Cr PenCom (employee + employer), Cr NHF (of basic), Cr Bank (net pay); with an active NSITF rule also Dr expense / Cr NSITF payable. Rates come from the active Payroll Defaults when the payslip is created (statutory 8% / 10% / 2.5% when no rule exists) |
| | Payroll batch | As a payslip, one entry for everyone on the batch |
| | Time & expense ticket | Dr Expense; Cr Staff expense claims payable, or the company card / petty cash account. Hours alone post nothing. |
| Ledger & stock | General journal | Your own debit and credit lines; they must balance. Receivables, payables and stock are refused unless Admin allows them |
| | Stock count adjustment | Shortage: Dr Shrinkage, Cr Inventory. A gain is the reverse. |
| | Assembly | Dr Finished goods, Cr Raw materials |

- **Never posted:** quotes, purchase orders, requisitions, reconciliations, letters, action items, system tasks, and any record saved as **Draft** or waiting for approval.
- **General journals** (2026-12-24): automatic reversal on a later date, templates, account search with balances, lines pasted from Excel or CSV, a job per line, copy, and turning one into a recurring entry. Posted journals are locked; void them with a reason.
- **Approval:** purchase requests, purchase orders, supplier payments, payment runs, payroll, staff tickets and journals can wait for someone else to approve them. The approver must be within their approval limit where money or an order is involved. For payroll, staff tickets and journals, nobody can approve what they submitted.
- **Purchasing chain:** purchase request → purchase orders → goods receipt → bill → payment, each made from the one before.
- **Attachments:** photos and PDFs (up to 1.5 MB each) can be kept with bills, goods receipts, journals and other saved records.
- **Edit and delete are safe:**
  - Saving an unchanged record does nothing.
  - An edit reverses the old voucher and posts the new one.
  - Deleting reverses it.
  - Nothing is double-counted, and every change leaves an audit trail.
- **Posting errors are shown.** The editor stays open and explains why, for example a closed year, an unbalanced journal or a zero amount.

### 3a. Financial years and year-end close
- **Years follow sign-up.** The first year starts in the month and year picked at sign-up (for example `FY2026/27` for July–June). Later years open by themselves, up to one year ahead of today.
- **Year-end close** (Settings → Financial years, Owner or Accountant): once a year has ended, close it to lock every entry dated in it. When another member can take part in the close, it needs two people: one asks (Request close), a different Owner / CFO approves; a sole owner closes alone and the audit log records that. Years close in order, and each close or reopen is written to the audit trail. The latest closed year can be reopened unless it is CAMA-certified.
- **Profit carries forward.** Reports show earlier years' profit in *3100 Retained Earnings*, balance-sheet accounts carry their balances into the new year, and the income statement covers the selected year only. No closing journal is posted.

### 4. Reports (`/reports`) — all read the company's real books
- **Finding a report:** search (press `/`), four group filters, "Recently opened", and a live headline figure on every card. Each report has its own link (`/reports?report=<id>`) that can be bookmarked or shared, and the browser Back button returns to the list.
- **From the ledger:**
  - Trial Balance
  - Income Statement (P&L)
  - Balance Sheet
  - Statement of Value Added
  - Five-Year Summary
  - General Journal register
- **From posted transactions:**
  - Aged Receivables and Aged Payables (payments settle the oldest invoices first)
  - Customer Invoice Register (Paid / Part-paid / Open)
  - Inventory Valuation (live quantity on hand)
  - Payroll Register (from posted payslips and payroll batches)
- **Hide zero balances:** one button, remembered per browser. It also applies to exports and printing.
- **Export** to Excel, CSV, JSON or PDF, or print.

### 5. Overview dashboard (`/overview`)
- **Figures:**
  - Cash on hand, receivables, payables (as of today)
  - Money in, money out and net income for this month, quarter or year to date, with net income's change against the previous period
  - A six-month money in / money out chart ending on the current month
  - Top four expense accounts
  - The oldest overdue invoices, and the next three unpaid supplier bills
- **Navigation:** every figure opens its detail (reconcile, receipts, payments, P&L, aged receivables / payables); the headline links to the overdue list and Reconcile; a "Needs attention" list gathers bank lines to match, overdue invoices to chase and bills due this week.
- **Search:** the top bar on every page has "Search or jump to…" (Ctrl+K / ⌘K) for pages, key reports, new-transaction forms and recent records, plus a New transaction button.
- **Source:** every figure comes from the company's own books. The demo company keeps its sample dashboard.

### 6. Storage and hosting
- **Data survives restarts and deploys** when `DATABASE_URL` points at Postgres (Neon free tier on Render).
- **Local storage:** in local development, data is saved under `web/.data/`.
- **Saving is confirmed:** the server only replies after a save has finished. If the database is down, you get an error instead of a false "saved".
- **Production safety:**
  - A session secret is required in production.
  - Demo accounts are off unless `NAIRABOOKS_DEMO_PASSWORD` is set.
  - There is no anonymous access.

### Email, company details and customer links (8 Dec 2026)
- **Email:** sent through Resend in production; in development it goes to an outbox at `/dev/outbox`.
- **Forgot password:** "Forgot password?" on sign-in emails a one-time link (valid 1 hour, single use) to `/reset-password`.
- **Invites:** a new member gets an email link to set their own password; an existing user gets a sign-in link.
- **Send Reminder:** emails the customer's billing email (from Admin → Customers) for an overdue invoice, at most once per invoice per 24 hours, logged to the audit trail.
- **Company details on printed reports:** name, RC, TIN, address and two signatories come from Admin → Company Information, pre-filled from sign-up. The Settings page and File menu show the same details.
- **Customers and vendors are linked by record ID.** Renaming one updates the name on its past transactions, and its balance stays.
- **Printable documents:** open a saved record and click **Print / PDF**. Each prints on your letterhead (Admin → Company Information), and "Save as PDF" in the print dialog names the file after the document number and party.
  - Customers: invoices (Tax Invoice when VAT applies), quotations, credit notes, finance charges, and receipts (what each payment settled, what is still owed, amount in words).
  - Suppliers: purchase orders (deliver-to address), debit notes (vendor credit memos), payment vouchers for vendor payments and cheques/payouts (WHT deducted, net paid in words, four sign-off lines), goods received notes.
  - Staff and books: payslips (earnings, PAYE, 8% pension, NHF, net pay) and journal vouchers.
- **POS receipts:** receipts and sales invoices also have **POS receipt**, a narrow slip for 58 mm or 80 mm thermal rolls (the choice is remembered on the device). It prints through the phone's or computer's print dialog, so a Bluetooth POS printer works once its print service (or an app such as RawBT on Android) is installed.
- **Customer and vendor opening balances post to the ledger** on Trade Receivables / Trade Payables, offset to Opening Balance Equity (skipped when that control account already has a typed opening balance).
- **Customer settings drive their invoices (8 Dec 2026):** picking a customer on a new invoice or quote fills its Payment Terms (which set the due date; changing terms or date moves it), turns 7.5% VAT on or off from their VAT rule, and puts their income account on default lines.
- **Vendor settings drive their bills (8 Dec 2026):** picking a vendor on a new bill fills its WHT rate (from the vendor's WHT category), due date (from Purchase Terms), Supplier TIN, and the vendor's expense account on lines still on the automatic account. Vendors need a TIN unless WHT is Exempt; a vendor or customer with posted transactions or a posted opening balance can't be removed, only marked Inactive.
- **Credit control:** a customer on "Hold — Cash Only" can't be given a new credit invoice; an invoice that takes them over their credit limit shows a warning. Inactive customers can't be picked for new transactions, and prospects only for quotes.
- **Customer form checks:** name and ID required and unique, opening balance must be a non-negative number (stored as ₦x,xxx.xx with DR/CR), no opening balance on a prospect, valid e-mails, numeric credit limit. The History tab shows the real balance, last invoice and credit used.

---

## ⚠️ What it can't do yet

### Accounting limits
- **The "custom composable" chart at sign-up is ignored.** Companies get the industry template, and extra modules picked in the wizard add no accounts.
- **Accounts the system adds automatically are hidden in Admin.** Examples are *2245 PenCom Payable* and *3900 Opening Balance Equity*. They appear in reports and on the General Journal page, but not in the Admin chart of accounts.
- **NGN only for transactions.** FX revaluation exists as a separate tool, but invoices and bills cannot be in another currency.

### Payroll and stock limits
- **PAYE** is worked out from the 2026 Nigeria Tax Act bands and can be typed over; have your accountant confirm it before filing. Nothing is filed with the tax office for you.
- **Stock is costed when a sale is posted.** A purchase entered later with an earlier date doesn't re-cost sales already in the ledger (the Inventory Valuation report and draft entries do use it). Lower of cost and NRV is flagged (selling price below cost) but the write-down is booked by hand.
- **Sales commission isn't calculated.** The Commissionable switch on stock items is saved only.
- **Assemblies don't use up component stock**, and stock counts need you to pick the item.

### Features that are display-only or not built
- **No SMS sign-in codes.** Text-message codes need an SMS provider account (e.g. Termii or Twilio); they aren't built. Passkeys are tied to the site address, so ones made on `localhost` don't work on the live domain.
- **No SMS.** Email only. In production, email needs `RESEND_API_KEY` and `NAIRABOOKS_EMAIL_FROM`; without them, reminders and password reset are refused and invites fall back to a one-time password.
- **Emails need setting up.** Invoices, receipts, purchase orders, remittance advice and payslips can be emailed once email is configured; until then the page says so. Reminder emails do not attach the invoice.
- **Reminders are sent on demand** from the Overview's overdue list (one customer or "Remind all"); there is no automatic reminder schedule.
- **No live bank feed.** Reconciliation works from uploaded bank statements. The dashboard's "unreconciled" count is always 0.
- **Not verified in the latest round:**
  - bank reconciliation and quick-post
  - tax engine
  - industry packs and operations
  - CAMA period certification
  - time-ticket and budget reports
- **Job costing** (verified 2026-12-12): bills, expenses, invoices, journals and other posting documents can be tagged to a job and phase; the job page and the Project & Job Profitability report show revenue earned (IFRS 15, cost-to-cost / phase / typed progress), billed to date, contract asset or liability, actual cost, gross profit, retention and onerous-contract losses. Contract asset / liability and onerous-loss provisions are shown, not posted: book them with a journal.

### Scale and hosting limits
- **Run one server instance only.** Two tabs or users on one server no longer overwrite each other's records, but two server instances would.
- **Each company's transaction list is one stored document capped at 2 MB**, roughly a few thousand transactions. Larger companies need the move to the relational schema in `db/migrations`, which isn't wired up yet.
- **Records are entered in the browser first.** If the server can't be reached, a transaction is saved on that device and the editor says it was not posted.

---

## How this was checked
- **Automated tests:** `npm --prefix web test` runs the full suite (123 test files on 24 Dec 2026).
  - `accounting-end-to-end.test.ts` creates a company, adds accounts with opening balances, posts all 26 transaction types plus edits and deletes, and checks every core report against hand-calculated figures.
- **Type check:** `npx tsc --noEmit` (in `web/`) is clean.
- **Browser check:** sign-up → invoice → trial balance, customer balance, hide-zero balance sheet, and the live Overview.

- **Pricing level discounts (8 Dec 2026):** a customer on "Corporate Tier A (-8%)" or "Wholesale Bulk Tier B (-15%)" gets stock items on new invoices and quotes priced at that discount off the item's list price (re-priced when the customer changes); prices typed by hand are kept. A stock item with no sales price is no longer priced from its quantity on hand.
