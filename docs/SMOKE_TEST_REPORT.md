# Smoke test report — Meridien Core v0.3.0

Manual desktop release smoke pass recorded on **2027-01-01** against the
Meridien Core v0.3.0 codebase (release candidate commit `d632ad7`).

- **Version:** `0.3.0`
- **Binary:** built Wails desktop binary `build/bin/meridien-core`
- **Environment:** Linux, headless X11 (`Xvfb`) at `1440x900`, with a
  `1100x700` narrow-window pass; disposable SQLite database
  `/tmp/meridien-smoke/meridien.sqlite`
- **Checklist:** [SMOKE_TEST.md](SMOKE_TEST.md)
- **Automated suite:** `./scripts/verify.sh`
- **Summary:** all exercised manual checks passed; no product defects or
  release blockers were found. Four broader checklist items were recorded as
  gaps for the manual pass and are covered by automated tests (see
  [Not exercised manually](#not-exercised-manually)).

## Results by checklist area

### 1. Fresh launch — passed

- Window opens with **Meridien Core** branding and sidebar.
- Dashboard loads without backend errors and shows empty states.
- `Settings → Business profile` shows currency **EGP — Egyptian Pound**.
- `Settings → About` shows the release version, MIT license, and database path.

### 2. Settings categories and persistence — passed

- All categories work: Business profile, Orders & inventory, Language &
  appearance, Addresses, Data & backups, About.
- Business phone, email, address, tax registration number, and default
  delivery fee save and persist across restart.
- Theme changes apply immediately and persist after restart
  (`meridien-theme`).
- Font changes apply immediately and persist after restart (`meridien-font`).
- Minimum-width `1100x700` checks in English and Arabic showed no clipped or
  overflowing Settings labels.

### 3. Arabic and RTL — passed

- Switching to **العربية** flips the layout to RTL and translates Settings
  categories and new fields.
- Arabic city/markaz names appear in address selectors while custom typed text
  and imported country packs remain intact.
- Bidi-isolated order IDs and tracking references remain readable in mixed
  Arabic/Latin content.

### 4. Core order flow — passed

- Created a product with one variant and stock; it appeared in Products and
  Inventory.
- **New order** flow: added/searched a customer, added a geographic delivery
  address, and confirmed the default delivery fee was pre-filled.
- Placed a Cash on delivery order: stock decremented once, total included the
  fee, and the order showed COD / Unpaid.
- Resolved shipping, recorded tracking/AWB and optional actual carrier cost,
  marked the order shipped, and confirmed the order's shipment history contains
  prepared and shipped entries.
- Added a manual shipment event (In transit with a note); order status stayed
  unchanged and the event appeared in the timeline.
- Search by tracking number worked in both the Shipping queue and Orders page.
- Marked the COD order Delivered; payment became COD collected and the order
  appeared in COD awaiting settlement. Settled it and confirmed it left the
  queue and dashboard unsettled COD dropped to zero.
- Dashboard showed gross sales, unsettled COD, and carrier costs on separate
  cards, and the chart reflected gross sales.
- Completed and then cancelled a second test order; stock was restored exactly
  once.
- Restarted the app and confirmed products, customers, orders, and stock
  persisted.

### 5. Shipping queue and courier reconciliation — passed for exercised flows

- Import picker cancel stays on the choose-file step.
- CSV and XLSX reports inspected with mapping suggestions; duplicate mapping
  validation blocked preview.
- Previewed a report with delivered + COD collected + COD settled columns;
  confirmed preview made no writes until Apply. Applying updated order status,
  payment state, shipment event note/source, and carrier cost, and refreshed
  shipping/settlement queues.
- Re-imported the same file: previously-imported notice shown, all rows
  unchanged, and no duplicate events or stock changes.
- Changed a matched order after preview; apply aborted as stale without partial
  writes and refreshed the preview with a toast.
- Imported a returned-order row: stock restored once, and re-importing did not
  restore it again.
- Import dialog checked in English LTR and Arabic RTL, light and dark themes,
  at `1100x700`, including bidi-isolated references and long tables.

### 6. Data tools — passed

- Created a backup; SQLite integrity check returned `ok` and the backup contained
  matching data.
- Exported orders to CSV; Arabic customer text remained UTF-8 and totals,
  status, payment, tracking, and cost fields were present.
- Imported country pack `XY`; it appeared in the address picker and could be
  replaced by re-importing.

### 7. Upgrade path — not exercised manually

The legacy database upgrade flow was not repeated interactively in this pass.
Automated coverage exists in `app_integration_test.go` for legacy workspace
migration to EGP defaults, preserved orders/addresses, legacy payment handling,
and repeated-launch stability.

## Not exercised manually

These broader checklist items were not exercised through the GUI in this pass:

- `>50` processing/shipped orders across Shipping tabs, paging, search, and
  selection reset.
- `>10` delivered/completed COD orders with settlement-queue search, total, and
  selection reset.
- Multi-order bulk COD settlement through the UI (single-order settlement was
  exercised).
- Legacy database upgrade path interactively.

Automated coverage for these areas lives in:

- `app_shipping_queue_reconciliation_test.go`
- `internal/store/shipping_queue_test.go`
- `internal/reconcile/service_test.go` and `internal/reconcile/values_test.go`
- `internal/tabular/tabular_test.go`
- `frontend/src/components/shipping/ShippingImportDialog.test.tsx`
- `frontend/src/pages/ShippingPage.test.tsx`
- `app_integration_test.go`

## Pre-release verification

- Full `./scripts/verify.sh` run on the release commit: Go vet, race-enabled Go
  tests, frontend typecheck, Vitest, frontend production build, and Wails
  desktop build — **passed**.
- Rebuilt final binary sanity check: launch against a fresh disposable database,
  verify window/branding, dashboard load, and displayed version `0.3.0` —
  **passed**.

## Evidence and artifacts

The pass used disposable scratch files under `/tmp` (not committed):

- Screenshots: `/tmp/opencode/smoke-01.png` through `smoke-165.png`
- Sample reconciliation fixtures: `/tmp/opencode/smoke-report.xlsx`,
  `/tmp/opencode/smoke-return.csv`
- Backup/export artifacts: `/tmp/opencode/meridien-smoke-backup.sqlite`,
  `/tmp/opencode/meridien-orders-export.csv`,
  `/tmp/opencode/meridien-orders-ar.csv`
- Disposable database: `/tmp/meridien-smoke/meridien.sqlite`

No production source files were changed during the smoke pass.
