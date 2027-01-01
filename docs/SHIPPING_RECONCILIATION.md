# Courier Reconciliation Import

Meridien Core can reconcile a courier's local CSV or Excel report against the
orders already prepared in the Shipping workspace. The workflow is entirely
offline and additive: Meridien Core never calls a carrier API, and the order
lifecycle, stock restoration and COD rules remain authoritative.

## Workflow

Open **Shipping → Import courier report**:

1. **Choose a report** — `.csv` or `.xlsx` files only. The internal picker is
   localized for English and Arabic.
2. **Map columns** — Meridien Core suggests a mapping from common English and
   Arabic headers; every field can be remapped or left unmapped. At least one
   of Order ID or Tracking number is required, and at least one update column
   (Status, Actual carrier cost, COD collected, COD settled or Note) must be
   mapped. A column cannot map to two fields. An optional carrier filter rejects
   rows belonging to another shipping provider.
3. **Preview** — every row is validated against the current database without
   writing anything. The preview reports `ready`, `unchanged` and `error` rows
   with before/after snapshots, planned actions, and stable machine-readable
   error codes. Ready rows can be included or excluded individually.
4. **Apply** — the selected ready rows are revalidated and committed in one
   SQLite transaction, together with an import batch and per-row audit trail.
   If the file or any matched order changed after preview, the whole apply is
   rejected with `IMPORT_PREVIEW_STALE` and the UI refreshes the preview.
5. **Result** — shows applied, unchanged, skipped and error counts plus the
   batch reference. Re-importing the same report is safe and idempotent.

## Supported files and limits

- Formats: comma/semicolon/tab-separated `.csv` (UTF-8, optional BOM, quoted
  fields and embedded newlines supported) and first-worksheet `.xlsx`
  (shared strings, inline strings, booleans, numbers and cached formula values;
  formulas are not evaluated).
- Limits: 10 MiB file size, 5,000 data rows, 100 columns, 4,096 characters per
  cell.
- The first non-empty row is the header. Blank data rows are skipped while
  preserving physical spreadsheet row numbers for error reporting.

## Suggested header aliases

Header matching is case-insensitive and ignores spaces and punctuation.

| Field | Recognized examples |
| --- | --- |
| Order ID | `Order ID`, `Order`, `Order ref`, `Merchant ref`, `Reference`, `رقم الطلب` |
| Tracking | `Tracking`, `Tracking number`, `AWB`, `Waybill`, `رقم التتبع` |
| Status | `Status`, `Carrier status`, `Delivery status`, `Shipment status`, `الحالة`, `حالة الشحنة` |
| Occurred at | `Occurred at`, `Event date`, `Delivery date`, `Status date`, `Date`, `التاريخ` |
| Actual carrier cost | `Actual carrier cost`, `Actual cost`, `Shipping cost`, `Courier cost`, `التكلفة الفعلية` |
| COD collected | `COD collected`, `COD amount`, `Collected`, `Cash collected`, `المبلغ المحصل` |
| COD settled | `COD settled`, `COD payout`, `Payout`, `Settled`, `Settlement`, `تمت التسوية` |
| Note | `Note`, `Notes`, `Remark`, `Remarks`, `Memo`, `ملاحظات`, `ملاحظة` |

Example tracker report:

```csv
Order ID,Tracking,Status,Occurred At,Actual Carrier Cost,COD Collected,COD Settled,Note
<order-id>,AWB-123,delivered,2026-02-01,45.50,100.00,yes,handed over
```

Example payout-only report:

```csv
Order ID,COD Settled,Date
<order-id>,yes,2026-02-05
```

## Matching and duplicate rules

- **Order ID** is trimmed, an optional leading `#` is removed, and the full ID
  is matched case-insensitively. Short prefixes are not accepted.
- **Tracking** is trimmed and matched case-insensitively against shipment
  tracking numbers. Zero matches is `tracking_not_found`; multiple matches is
  `ambiguous_tracking`.
- When both are supplied they must resolve to the same order, otherwise the row
  fails with `order_tracking_mismatch`.
- The matched order must have a resolved shipment (`shipment_not_resolved`).
- When a carrier filter is set, a different shipment provider fails with
  `provider_mismatch`.
- Exact duplicate rows for the same order are rejected after the first row as
  `duplicate_row`. Conflicting rows for the same order fail every row for that
  order with `duplicate_order_conflict`.

## Supported carrier statuses

Statuses are normalized case-insensitively. Unknown values, including
`prepared` and `shipped`, are rejected with `invalid_status`; imports never
guess or jump an order from `processing` directly to `shipped` or `delivered`.

| Import value and aliases | Effect |
| --- | --- |
| `in_transit`, `in transit`, `picked_up`, `picked up`, `في الطريق` | Append `in_transit` shipment event. Order must be `shipped`; order status does not change. |
| `out_for_delivery`, `out for delivery`, `قيد التوصيل` | Append `out_for_delivery` event. Order must be `shipped`. |
| `failed_attempt`, `failed attempt`, `failed_delivery`, `failed delivery`, `محاولة فاشلة` | Append `failed_attempt` event. Order must be `shipped`. |
| `delivered`, `تم التسليم` | Move `shipped → delivered`. Delivered/completed orders are left in place without a duplicate event. A delivered COD order that was `unpaid` becomes `cod_collected`. |
| `returned`, `return`, `returned_to_sender`, `returned to sender`, `مرتجع`, `تم الاسترجاع` | Move `shipped`/`delivered`/`completed → returned`. Stock is restored exactly once and paid/collected/settled payments become `refunded`. Re-importing does not restore stock again. |

Event-only statuses are idempotent: a repeated status with the same occurred
timestamp is unchanged; without a timestamp, the status is suppressed when it
is already the latest shipment event. Returned or cancelled orders reject
progress/delivery events with `conflicting_terminal_state`.

## Field rules

- **Tracking number**: blank is unchanged. Equal values (case-insensitive) are
  unchanged. A different non-empty value fails with `tracking_mismatch` rather
  than overwriting existing data; populate tracking on the shipment first.
- **Actual carrier cost**: non-negative integer-cent money with optional
  thousands separators and up to two decimal digits, at most `10,000,000.00`.
  Blank is unchanged; it never changes the customer-facing delivery fee or
  order total.
- **Occurred at**: RFC3339/ISO timestamps, `YYYY-MM-DD`, `YYYY/MM/DD`,
  `DD/MM/YYYY`, `DD-MM-YYYY`, common UTC date-time forms, or Excel serial dates
  (1900–9999 range). Values are converted to UTC and used for event, status
  history and payment timestamps. Invalid values fail with `invalid_date`;
  blank uses apply time.
- **COD collected**: only for COD orders. Must equal the order total or fails
  with `cod_amount_mismatch`. The order must be delivered/completed after any
  status change in the same row (`cod_not_delivered`). It records collection
  only and never settles the carrier payout.
- **COD settled**: accepts `yes/true/1/y/settled` and
  `no/false/0/n/not settled/unsettled` (plus `نعم`/`لا`). Blank is unchanged.
  Truthy requires a COD order that is delivered/completed after the row's
  status change and has payment status `unpaid` or `cod_collected`; it marks
  the payment `settled`. Already settled is unchanged; refunded or non-COD
  orders fail. Falsey never un-settles an order. Delivery and settlement can
  happen in one row.
- **Note**: trimmed, at most 500 characters. With a status/event change it is
  attached to the new shipment event without overwriting earlier notes. With
  other updates it is stored on the import audit row. A note with no other
  updates is informational and remains `unchanged` for idempotent re-imports.

## Preview, digest and atomic apply

Preview returns a SHA-256 `previewDigest` over the file hash, normalized
mapping, options, and every ordered row's order ID, order updated timestamp,
outcome, actions, before/after state, note and occurred timestamp. Apply
re-parses the file, recomputes the preview and aborts with
`IMPORT_PREVIEW_STALE` when the digest differs. Inside the write transaction,
each selected row's order is checked again against the previewed before-state
and any mismatch rolls back the entire batch. Preview never mutates orders,
shipments, events, stock, settings or audit tables.

Applying with no selected ready rows fails with `INVALID_IMPORT`. Unselected
ready rows are reported as `skipped`; error and unchanged rows are reported with
their preview outcome.

## Audit trail and metadata

Migration `0013_shipping_queue_reconciliation.sql` adds:

- `shipment_events.source` / `source_ref` and
  `order_status_history.source` / `source_ref` (default `app`; imports write
  `courier_import` and `<batch-id>:<row-number>`).
- `shipping_import_batches` — file name, format, SHA-256, mapping/options JSON,
  row/applied/unchanged/error/skipped counts, timestamps.
- `shipping_import_rows` — batch, row number, order/shipment IDs, reference,
  joined action codes, outcome, message, before/after JSON snapshots.

No imported file contents are stored, only its hash and metadata. The newest
batch for a file hash powers the **This report was imported before** notice.

## Row error codes

| Code | Meaning |
| --- | --- |
| `order_not_found` | No order matches the supplied ID. |
| `tracking_not_found` | No shipment matches the supplied tracking number. |
| `ambiguous_tracking` | Multiple orders share the tracking number. |
| `order_tracking_mismatch` | Order ID and tracking resolve to different orders. |
| `shipment_not_resolved` | Order has no resolved shipment yet. |
| `provider_mismatch` | Shipment provider differs from the carrier filter. |
| `duplicate_row` | Exact duplicate row for the same order. |
| `duplicate_order_conflict` | Conflicting rows for the same order. |
| `invalid_status` | Carrier status is not in the documented alias list. |
| `status_not_allowed` | Status change is not allowed for the current order state. |
| `conflicting_terminal_state` | Order is returned/cancelled (or payment is refunded) and cannot take the requested change. |
| `invalid_date` | Occurred-at value could not be parsed. |
| `invalid_money` | Carrier cost or COD amount is malformed or out of range. |
| `invalid_boolean` | COD settled value is not a recognized yes/no value. |
| `invalid_tracking` | Tracking number is longer than 255 characters. |
| `invalid_row` | Missing order/tracking key, note too long, or other structurally invalid row. |
| `not_cod_order` | COD fields were supplied for a non-COD order. |
| `cod_amount_mismatch` | COD collected amount does not equal the order total. |
| `cod_not_delivered` | COD collection/settlement attempted before delivery/completion. |
| `tracking_mismatch` | Imported tracking differs from the shipment's existing tracking. |

File-level failures use `INVALID_IMPORT` (missing, unsupported, oversized or
malformed file, or invalid mapping) and `IMPORT_PREVIEW_STALE` (stale preview
digest or order state). `INVALID_IMPORT` errors carry a descriptive detail such
as too many rows or more than 100 columns.

## CLI readiness

The import and queue logic lives in Go services (`internal/erp`,
`internal/reconcile`, `internal/store`) with JSON-ready domain/DTO contracts,
dry-run preview, deterministic digests and explicit audit metadata. The Wails
bindings are thin wrappers:

- `ListShippingQueue` / `ListSettlementQueue`
- `SelectShippingReconciliationFile`
- `InspectShippingReconciliation`
- `PreviewShippingReconciliation`
- `ApplyShippingReconciliation`

A future `meridien` CLI can call the same service operations for `--json` and
`--dry-run` output; the CLI itself and any HTTP/MCP daemon remain future work.
