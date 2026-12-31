# Meridien Core — release smoke checklist

Run this short pass on the built desktop binary before tagging a release. Use a
disposable database path so real workspace data is untouched:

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

## 5. Data tools

- [ ] Create a backup; the saved `meridien-core-*.sqlite` opens and contains the
      same data.
- [ ] Export orders to CSV; Arabic labels and totals are readable.
- [ ] Import a country pack from Addresses; it appears in the picker and can
      be replaced by re-importing.

## 6. Upgrade path

- [ ] Point `MERIDIEN_DB_PATH` (or a config dir with `MeridienERP/`) at a copy
      of an older Meridien ERP database.
- [ ] Launch once: existing products, customers, addresses and orders remain,
      and a legacy USD default is migrated to EGP while custom settings persist.
- [ ] Legacy orders keep empty payment method/status and never appear in the COD
      settlement queue; existing resolved shipments gain a prepared event.
- [ ] Launch a second time: no migration errors and data is unchanged.

Automated coverage for the binding layer and legacy upgrade lives in
`app_integration_test.go`; the full automated suite is `./scripts/verify.sh`.
