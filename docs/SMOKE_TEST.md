# Meridien Core — release smoke checklist

Run this short pass on the built desktop binary before tagging a release, then
record the date, commit/binary, environment, results, and any skipped items in
[SMOKE_TEST_REPORT.md](SMOKE_TEST_REPORT.md). Use a disposable database path so
real workspace data is untouched:

```bash
MERIDIEN_DB_PATH=/tmp/meridien-smoke/meridien.sqlite ./build/bin/meridien-core
```

## 1. Fresh launch

- [ ] The window opens with the **Meridien Core** brand and sidebar.
- [ ] The dashboard loads without backend errors and shows empty states.
- [ ] `Settings → Business profile` shows currency **EGP — Egyptian Pound**.
- [ ] `Settings → About` shows the release version, MIT license and the database path.

## 2. Settings categories and persistence

- [ ] Every category tab works: Business profile, Orders & inventory,
      Language & appearance, Addresses, Data & backups, About.
- [ ] Save business phone, email, address, tax registration number and default
      delivery fee; reopen the app and confirm they persisted.
- [ ] Change theme (Light / Dark); it applies immediately, updates all open
      cards, and persists after restart (`meridien-theme`).
- [ ] Change font; it applies immediately and persists after restart
      (`meridien-font`).

## 3. Arabic and RTL

- [ ] Switch to **العربية**; layout flips to RTL and all Settings categories
      and new fields are translated.
- [ ] Arabic city/markaz names appear in address selectors, while custom typed
      text and imported packs remain intact.
- [ ] No clipped or overflowing labels in the Settings tabs on a narrow window.

## 4. Core order flow

- [ ] Add a product with one variant and stock; it appears in Products and
      Inventory.
- [ ] On **New order**, add/search a customer, add a geographic delivery
      address, and confirm the default delivery fee is pre-filled when set.
- [ ] Select Cash on delivery, place the order; stock decrements once, the total
      includes the fee, and the order shows COD / Unpaid.
- [ ] Resolve shipping, record a tracking/AWB number and optional actual carrier
      cost, then mark shipped. Open the order and confirm the shipment history
      contains prepared and shipped entries.
- [ ] Add a manual shipment event (for example In transit with a note); order
      status stays unchanged and the event appears in the timeline.
- [ ] Search the Shipping queue and Orders page by tracking number.
- [ ] Move the COD order through Delivered; payment becomes COD collected and it
      appears in COD awaiting settlement. Settle it alone and in bulk; it leaves
      the queue and the dashboard unsettled COD drops to zero.
- [ ] Confirm the dashboard shows gross sales, unsettled COD, and carrier costs
      as separate cards and the chart reflects gross sales.
- [ ] Complete then cancel a second test order; stock is restored exactly once.
- [ ] Restart the app and confirm products, customers, orders and stock persist.

## 5. Shipping queue scaling and courier reconciliation

- [ ] With more than 50 processing/shipped orders, switch between the
      **Needs resolution**, **Ready to ship**, **Shipped** and **All** tabs and
      confirm server counts, deterministic paging, search by order ID, customer
      and tracking, and selection reset on filter/search/page changes.
- [ ] With more than 10 delivered/completed COD orders, search the **COD
      awaiting settlement** card by order ID, customer, phone and tracking;
      confirm the awaiting total follows the search and selection resets on
      page/search changes.
- [ ] Open **Import courier report** and cancel the picker; the dialog stays in
      the choose-file step. Choose a CSV report and an XLSX report; confirm
      mapping suggestions, validation messages before preview, and sample rows.
- [ ] Preview a report with delivered + COD collected + COD settled columns;
      confirm preview changes nothing until Apply, then apply and verify the
      order becomes delivered/settled, the shipment event has the note/source,
      and the shipping/settlement queues refresh.
- [ ] Re-inspect/re-import the same file; confirm the previously-imported
      notice and all rows preview as unchanged without duplicate events or
      stock changes.
- [ ] Preview again, change a matched order before applying, and confirm the
      apply aborts as stale without partial writes and refreshes the preview.
- [ ] Import a row that returns a delivered order; confirm stock restores once
      and re-importing the report does not restore stock again.
- [ ] Check the import dialog in English LTR and Arabic RTL, light and dark
      themes, including bidi-isolated order IDs/tracking references and long
      tables on a narrow window.

## 6. Data tools

- [ ] Create a backup; the saved `meridien-core-*.sqlite` opens and contains the
      same data.
- [ ] Export orders to CSV; Arabic labels and totals are readable.
- [ ] Import a country pack from Addresses; it appears in the picker and can
      be replaced by re-importing.

## 7. Upgrade path

- [ ] Point `MERIDIEN_DB_PATH` (or a config dir with `MeridienERP/`) at a copy
      of an older Meridien ERP database.
- [ ] Launch once: existing products, customers, addresses and orders remain,
      and a legacy USD default is migrated to EGP while custom settings persist.
- [ ] Legacy orders keep empty payment method/status and never appear in the COD
      settlement queue; existing resolved shipments gain a prepared event.
- [ ] Launch a second time: no migration errors and data is unchanged.

Automated coverage for the binding layer, shipping/settlement queues, courier
reconciliation, and legacy upgrade lives in `app_integration_test.go`,
`app_shipping_queue_reconciliation_test.go`, `internal/reconcile/*_test.go`,
`internal/store/shipping_queue_test.go`, and `internal/tabular/*_test.go`; the
full automated suite is `./scripts/verify.sh`. See
[SMOKE_TEST_REPORT.md](SMOKE_TEST_REPORT.md) for the latest recorded pass.
