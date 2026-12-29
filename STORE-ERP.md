# Campus Store ERP: implementation checklist

This is the ledger and operations increment, **not yet certified for live school transactions**. It is migrated to standalone **Payload 4 + MongoDB Atlas** and ready for **staging deployment** on Vercel or Render (see [DEPLOY.md](./DEPLOY.md)). There is no connection to another school ERP. INR amounts in the catalogue are stored as integer paise. The workspace uses Asia/Kolkata.

## Phase 1: foundation

- [x] Staff email/password sessions backed by Payload; isolated from CMS sign-in.
- [x] Six predefined roles with collection-level read/write restrictions. No
  public account creation or client-side role elevation.
- [x] Database-backed products, variants, categories, suppliers, students and
  academic years, with searchable lists, editing and archival.
- [x] Private audit events for record changes (`store-audit`), capturing `actorId`, `actorCollection`, `resource`, `recordId`, `timestamp`, `summary`, and sanitized `before`/`after` field `changes` (strictly stripping passwords, tokens, salts, hashes, sessions, and secrets; recording only `passwordChanged: true` on password updates). Business records cannot be hard-deleted through normal collection access.
- [x] Searchable, paginated relation pickers (`RelationSelect`) in master-data forms so records beyond the first 100 can be searched, browsed, and selected by name (including exact `?id=` lookup for linked records).
- [x] `@payloadcms/plugin-mcp` disabled by default (`disabled: true`, `oauth: false`, `admins`-only fallback `access`, and disabled built-in CRUD tools on store collections and `admins`) so MCP cannot expose or bypass Store RBAC.
- [ ] Configurable permissions, reset-email delivery, activity UI, bulk imports
  and exports, barcode printing and attachments.
- [ ] Credentialed end-to-end tests and security hardening before deployment.

### First staff account

A trusted CMS editor can open `/admin`, select **School store → Users**, and
create a separate active staff account with the **Super Admin** role and a
password of at least 12 characters. Then sign into the workspace at `/` with
that account. Super Admins can provision other roles in **Users & Permissions**;
other Super Admin accounts must be managed by a CMS editor. Do not reuse your
CMS password. There are no seeded credentials or fake transactions.

From the setup checklist, create an academic year and categories first; then
add products, their variants, suppliers and students. The dashboard shows
posted invoices, collections and outstanding amounts for authorised staff.
The signed-out workspace contains no operational data.

### API and module boundaries

- `src/lib/store-model.ts`: module descriptors, permission matrix and paise parsing.
- `src/collections/Store.ts`: Payload schema, lifecycle checks, access and audit hooks.
- `src/lib/app-auth.ts`: Payload-native staff sessions and app-cookie isolation.
- `src/lib/store-service.ts`: allowlisted input, filtered and paginated catalogue operations.
- `/store-api/session`: session status (GET), sign-in/out (POST).
- `/store-api/{resource}`: staff-scoped list (GET), create (POST), update (`PATCH ?id=…`).
  Mutations require JSON and `X-Store-Request: 1`. Responses are private and uncached.
- `/`: static workspace shell. It loads permission-scoped records at request time
  through the authenticated API. There are no cached private record pages.

## Counter workflow

- [x] In **Inventory**, select products or variants, enter quantities and a
  reference, then review and confirm. This is a positive adjustment at catalogue
  cost, not a supplier purchase. Parent and variant stock are independent.
- [x] In **Point of Sale**, add items, select a walk-in or student and record
  amounts already collected. Cash, UPI and card are recorded, not processed
  through a payment provider. Partial/credit sales require an active student.
- [x] Review then confirm. Reopen invoice numbers in **Sales** to print or
  save an invoice and, when money was received, its receipt. For thermal output
  select the matching paper in the printer dialog too. GST is an optional
  additive rate, not a statutory GST filing or tax invoice implementation.
- [x] `/store-api/counter` reads current stock and permitted invoices, paginates `history`, `bills`, and `movements` (`historyMeta`, `billsMeta`, `movementMeta`), serves `openDocs`/`kits`/`warehouses`/`inTransit`/`dashboard`/RBAC-scoped `reports`, exports full filtered registers via `?export=csv`, and accepts
  a POST with a unique checkout key. Each append stores stock movements, balances,
  snapshot, operator (`actorId` + display name), payments and signed journal amounts (debit positive) together
  in one document. Stock and sales share a sequence. Reads use 500-row batches with a head/count-verified delta cache; writes run a fresh full scan with a single `buildLedgerState` pass and incremental entry validation (`applyLedgerEntry` + `finalizeLedgerState`). Competing inserts rely on the database enforcing unique positions; this still needs a staging race test. If confirmation is interrupted, retry the same submission
  or check Sales before starting over.
- [x] POS trims and case-insensitively matches scanned barcodes/SKUs on Enter, keeps cart lines intact during temporary empty quantity edits, includes an explicit Remove button, and validates all line quantities before review.
- [ ] Verify database uniqueness under load, request replay, browser printing
  and live reconciliation on a staging store. Add indexed database projections before scaling to very large multi-year histories.

## Operations and reconciliation

- [x] Purchases: order up to 50 distinct active products at catalogue cost. A separate Store Manager or Super Admin approves before receipt (maker/checker: self-approval is rejected by `actorId`, with case-insensitive name fallback for legacy entries without `actorId`). Existing single-line orders remain eligible. Select one ordered product per receipt. Record rejected damage and shortages alongside accepted units; only accepted units reduce the open quantity. Record accepted units
  on one or more goods receipts, invoice against those receipts, and pay
  supplier invoices in instalments. Each supplier invoice number must be unique
  per supplier. Orders commit no stock. Receipt posts inventory against uninvoiced
  receipts. Invoicing clears that accrual into payables without adding inventory.
- [x] Collections: choose an unpaid sale and record money actually received.
  Toggle off Outstanding only to reopen payment receipts. Original sale documents
  retain their balances at issue. Current balances appear in the register.
- [x] Returns: Super Admin or Store Manager only. Enter quantities per line, one condition per credit note.
  A sellable return restores historical cost; a damaged return charges that cost to Damage loss without restocking. Each credit note reduces remaining debt first and records only the excess as a refund. Cumulative allocation preserves rounding on the final unit. Refunds are not sent electronically.
- [x] Expenses: Accountant or Super Admin records paid expenses and reasoned
  reversals. Finance shows filtered net account movements, profit and CSV export.
  P&L uses both date bounds; balance sheet includes all postings through the end date.
  Search filters the register and trial activity, not these statements. Both are
  internal reports only. Stock additions credit an adjustment reserve; count
  differences and damage affect earnings. No general ledger opening balances.
- [x] Dashboard low-stock alerts use each product's configured `reorderLevel` (inclusive; variants inherit their parent product's `reorderLevel`). Products with unset or `0` reorder level are excluded from automatic alerts and can still be checked using the manual threshold filter in Inventory. In Counts &
  damage enter the actual count, not the difference, or the number damaged to
  remove. Provide a reason. Gains use catalogue cost and losses use weighted
  carrying value. Refresh before retrying any stale review.
- [x] Product and variant archival is blocked while active child variants, counter stock, storage stock, pending/in-transit transfers, open PO lines, or uninvoiced goods receipts exist. Previously archived items still referenced by the ledger load with `active: false` so pending receipts, transfers, customer returns, supplier returns, and adjustments do not break, while new sales, stock additions, orders, kits, and outbound transfers reject archived items.
- [x] Posting checks the reviewed balance, stock quantity and value continuity,
  journal balance, open receivables, uninvoiced receipts and supplier payables.
  Do not edit immutable documents to resolve a discrepancy; suspend posting,
  preserve evidence and reconcile source records with the accountant.

## Staging acceptance procedure (not yet run)

Use a separate test store, not the live school ledger. Record results and
document numbers for each step; use non-personal records.

1. Test each role with separate staff accounts. Confirm unauthorised operations
   are denied server-side. Disable one account and verify access stops.
2. Order six units at ₹4.50 each and approve. Accept three, invoice two, pay ₹5 and then ₹4.
   Expect stock three worth ₹13.50, accrual ₹4.50, payables zero.
3. Sell two at ₹8 plus 5% GST to a test student. Collect ₹10 now, ₹5 later.
   Expect ₹1.80 due. Verify original invoice, separate receipts and printouts.
4. Return one unit. Check ₹1.80 debt cancelled and ₹6.60 refunded. Return the other unit for ₹8.40. Verify ₹15 total refunded, zero due, stock three, original
   value restored. Reject any further return. Reverse a test expense exactly once.
5. Race two sales for the last unit. Confirm just one posts. Replay a request
   with the same key and payload and check that no second posting appears.
6. Measure p95 at expected peak load and retention volume. Confirm a backup
   exists with the hosting operator; restore into an isolated environment and
   compare document counts, last references, stock and trial balance before launch.

Run `node --test tests/*.test.mjs` for foundation and billing unit tests.

## Remaining phases and release gates

- [ ] Procurement and inventory: fully rejected receipts,
  purchase GST and freight, and transfer cancellation. Prove the
  managed database can atomically update balances and ledger entries. Test
  uniqueness, concurrent mutations and rollback against that database.
- [ ] POS: confirm idempotency and document sequencing on the managed backend;
  test A4, thermal and browser PDF output with the school's printers.
- [ ] Kit revision and archival, single-posting size exchanges and approval limits.
- [ ] Accounting: statutory GST breakdowns and invoice review, finance sign-off,
  configurable accounts, enforced approval thresholds and controlled reopening.
- [ ] Operations: confirm backup/restore, security and performance results and
  complete deployment verification. Do not run live sales until these gates pass.

## Operator guide — additional ledger workflows

All postings below are new events in `counter-entries`, not edits to historical documents. Test on an isolated copy before adoption. The app records payments; it does not move money.

- **Purchases:** Record a supplier advance with a unique voucher/payment ID. Supplier payments use the same reference namespace (3–80 letters, digits, dots, slashes, underscores or hyphens; start with a letter or digit). Reuse the original request on interruption. Check the register before issuing a replacement. Apply supplier credit against a matching invoice. Return invoiced units with a reason; the debit note reduces open payables first and creates credit for any excess. Stock is removed at current carrying cost; differences from invoiced cost post to purchase variance. Supplier summaries show movements; clear filters to see all-time balances.
- **Counts & damage:** Request a transfer with a consistent storage name. A separate Store Manager or Super Admin approves and dispatches (self-dispatch is blocked); inventory staff confirm receipt once. Only counter stock sells. Dispatch removes source stock, receipt clears transit and adds destination stock. Use the return checkbox to bring stock back. No reservation at request. Check the movement register for counter balances. Counter damage can be written off; document losses as reasoned counts. Dashboard alerts use each product's configured `reorderLevel` (`> 0`, inclusive; variants inherit parent); Inventory also allows temporary manual threshold filtering. The Storage & transit panel is hidden during printing (`print:hidden`).
- **Kits:** Create a uniquely named kit under Counts & damage with 2–50 distinct active components. Add it in POS. The cart expands to individually editable components at current prices and taxes. The invoice and returns track components, not a separate kit SKU. No kit discount or immutable grouping.
- **Returns:** Split damaged and sellable goods into separate notes. For student sales choose Store credit for the refundable portion. To replace a size, first check replacement stock, post the return, invoice the replacement variant to the same student, then apply credit in Collections and collect any difference. This is **not atomic**. Keep each reference; if interrupted check remaining credit and invoice balance, do not repeat the return. Walk-ins require refund and resale, not account credit.
- **Expenses:** An Accountant may request an expense. A separate Super Admin approves and records actual payment with a reference (maker/checker enforced). Requests have no financial effect until paid. Direct paid expenses remain possible without approval. Reverse once with a reason. Categories use a dedicated `Expense category` input (free text with suggestions); `Description / reference` captures the line description/reference. Cash uses Cash; UPI/Card use Bank.
- **Finance:** Clear search for complete period activity. Opening/closing account balances are signed (debit positive), computed server-side from postings, not imported opening balances. Balance sheet lines display `Store credit` separately from `Uninvoiced receipts` (no double-counting). Only a Super Admin can record a completed 31 March cut-off (`YYYY-03-31`). Reconcile first; validate year and reference before confirming. Posting dates are strictly server-assigned — client-supplied `date`/`postingDate` values are rejected — and the ledger rejects subsequent entries dated on or before the last close in IST. This is a posting lock, not an annual profit transfer, statutory close or reopening procedure.

## Onboarding and recovery

Provision distinct named staff accounts after setting up the first administrator above. Store Manager controls sales returns and dispatch, Purchase Manager procurement, Inventory Manager counts and storage, Sales Operator POS and collections, Accountant financial reporting and payments. Test least privilege and logout per account. Disable departing staff promptly and verify session rejection. Self-service recovery is disabled; use a trusted CMS editor for supervised staff password changes after identity verification and check session revocation separately. Do not send passwords or tokens in reports.

Recovery drill (unexecuted): have the managed hosting operator capture a consistent encrypted snapshot including users, business collections, counters, audit, relations and files. Record time, scope, retention, access owner and checksums. Restore to a separate environment with outbound integrations disabled. Match IDs, counts, audit sequence, relationships, attachments, voucher IDs, last position and immutable documents. Reconcile counter, warehouse and transit values to stock journals, supplier/customer credits to open balances, cash/bank to statements, and trial debits to credits. Test logins and role restrictions. Record recovery time and data-loss interval. Stop if mismatched. Never overwrite live data during a drill; obtain separate authorization before any cutover. A register CSV or source version is not a database backup.
