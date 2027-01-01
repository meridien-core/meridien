# Development & Technical Reference

Engineering documentation for Meridien Core. For the product overview and
screenshots, see the [README](../README.md). For the release process and manual
checks, see [RELEASING.md](RELEASING.md) and [SMOKE_TEST.md](SMOKE_TEST.md).

## Tech stack

| Layer | Technology |
| --- | --- |
| Desktop shell & bindings | [Wails v2](https://wails.io) |
| Backend | Go 1.26 |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4 |
| UI | Radix primitives, shadcn-style components, lucide icons |
| Data fetching / tables / charts | TanStack Query, TanStack Table, Recharts |
| Storage | SQLite via pure-Go `modernc.org/sqlite` (no CGO for the database) |

## Getting started

### Prerequisites

- Go **1.26+**
- Node.js **20+** and npm
- Wails v2 CLI: `go install github.com/wailsapp/wails/v2/cmd/wails@latest`
- Wails platform dependencies:
  - macOS: Xcode command line tools
  - Windows: WebView2 runtime (preinstalled on current Windows 10/11) and
    `wails doctor` checks
  - Linux: `libgtk-3-dev` and WebKit2GTK development headers
    (`libwebkit2gtk-4.0-dev` or `libwebkit2gtk-4.1-dev`). When using
    WebKit2GTK 4.1, build with `-tags webkit2_41`.

Run `wails doctor` to verify your environment.

On Debian/Ubuntu you can install the missing Linux packages and the Wails CLI
automatically:

```bash
chmod +x scripts/install-prerequisites.sh
./scripts/install-prerequisites.sh
# or only report what is missing:
./scripts/install-prerequisites.sh --check
```

If WebKit2GTK 4.1 is detected, the script prints the matching `-tags webkit2_41`
commands to run.

### Development

```bash
# from the repository root
wails dev
```

This installs frontend dependencies, starts Vite with hot reload and launches
the desktop window with the Go backend attached.

### Production build

```bash
wails build
```

The binary is written to `build/bin/`. On WebKit2GTK 4.1 distributions use:

```bash
wails build -tags webkit2_41
```

The build runs the frontend production build first, so `frontend/dist` is
always embedded into the Go binary.

### Installers and releases

Tagged builds (`v*`) are published automatically to
[GitHub Releases](https://github.com/meridien-core/meridien/releases) with a
per-user Windows installer, a portable executable, an Ubuntu `.deb` package
for amd64 systems and SHA-256 checksums. See
[RELEASING.md](RELEASING.md) for the tag procedure, manual workflow runs, and
local build instructions for both the Windows installer and Ubuntu package.

### Tests

Run the full verification suite (Go vet, race tests, frontend typecheck,
Vitest, production build and Wails desktop build):

```bash
./scripts/verify.sh
```

Targeted commands:

```bash
go test ./... -race -count=1
go vet ./...
cd frontend && npm run typecheck && npm test && npm run build
```

The Go suite includes binding-level integration tests (`app_integration_test.go`,
`app_shipping_integration_test.go`, `app_shipping_queue_reconciliation_test.go`)
covering a full order flow, persistence across reopen, upgrading a legacy
workspace to the EGP default, server-side shipping/settlement queue bindings and
CSV/XLSX reconciliation imports (including stale-preview atomic rollback). For a
manual desktop release pass, follow [SMOKE_TEST.md](SMOKE_TEST.md) and record
the results in [SMOKE_TEST_REPORT.md](SMOKE_TEST_REPORT.md).

## Data storage and migrations

By default the SQLite database is created at the OS user-config directory:

- **Linux:** `~/.config/MeridienCore/meridien.sqlite`
- **macOS:** `~/Library/Application Support/MeridienCore/meridien.sqlite`
- **Windows:** `%AppData%\MeridienCore\meridien.sqlite`

Set the `MERIDIEN_DB_PATH` environment variable to override the location (useful
for development and tests). Schema migrations are embedded in the binary and
applied automatically on startup. Existing databases from the earlier
`MeridienERP` directory are moved automatically to `MeridienCore` on first
launch.

Backups use SQLite's `VACUUM INTO`, producing a consistent standalone database
file. Backup and export files are written atomically through a temporary
sibling file and rename. CSV export includes one row per order with its ID,
timestamp, status, customer, item count, total, currency, notes, payment
method/status, tracking number and carrier costs.

## Localization implementation

The interface ships in **English** and **Arabic**. Pick a language in
**Settings → Language & appearance** or from the language button in the sidebar
/ mobile header. The choice is saved on this device in `localStorage` and
applies immediately. The same category also provides the light/dark **Theme**
selector (saved as `meridien-theme`) and the font picker.

- **Direction follows language** — English uses LTR, Arabic uses RTL. There is
  no separate direction override.
- **Latin digits everywhere** — numbers, prices, dates and chart labels use
  `ar-u-nu-latn` in Arabic so data entry and reading stay consistent.
- **Translated backend errors** — Go errors are encoded with a stable code and
  message; the frontend maps them to Arabic and preserves the original English
  text for English mode. Frontend validation errors are translated as well.
- **Typography** — **Tajawal** is the primary interface font for headings,
  labels and body text, with Noto Sans Arabic bundled locally as a fallback for
  Arabic glyphs. Three alternative Arabic typefaces are self-hosted as `woff2`
  files: **Beiruti**, **Alexandria** and **Cairo**. Pick one in **Settings →
  Language & appearance**; the choice is saved in `localStorage` as
  `meridien-font` and applies immediately (legacy `default` preferences migrate
  to Tajawal). All fonts are bundled with the app, so no network requests are
  made at runtime.

Translations live in `frontend/src/lib/ar.ts`. Missing keys fall back to the
English key at runtime, so static navigation and settings entries are covered by
a test that checks every defined label and description has an Arabic entry.

## Geographic address data

Addresses and order delivery snapshots use built-in geographic fields instead
of optional custom fields:

- **Country → governorate/state → city → area**, plus an optional **postal
  code**. Labels are localized from the installed country pack (for example
  *Governorate* / *المحافظة* in Egypt).
- **Egypt is bundled** in the desktop binary and works fully offline. The
  built-in pack contains all 27 governorates and 353 cities/markaz, with Arabic
  and English names for every governorate, city and markaz. When a city has no
  area list, the area/district is entered as free text; packs that include areas
  show a selectable list with an *Other area* fallback. Existing saved address
  snapshots from older versions are backfilled with the new Arabic city names
  on startup.
- **Snapshots are frozen** on orders and addresses store both stable IDs and
  localized names, so historical orders stay readable if a pack is later
  replaced.
- **Existing addresses are preserved.** Older databases migrate the seeded
  *City*, *Area / District* and *Postal code* custom values into the built-in
  fields before removing those optional definitions. Legacy addresses without a
  country code remain editable; UI validation requires a country, governorate
  and city for new addresses. Any custom address fields you created yourself
  remain available in **Settings → Addresses → Address fields**.
- **Import more countries** from **Settings → Addresses → Countries & regions**.
  A country pack is the same portable JSON format used for future downloadable
  packs:

```json
{
  "formatVersion": 1,
  "code": "EG",
  "version": "2026.12",
  "names": { "en": "Egypt", "ar": "مصر" },
  "labels": {
    "admin1": { "en": "Governorate", "ar": "المحافظة" },
    "admin2": { "en": "City / Markaz", "ar": "المدينة / المركز" },
    "area": { "en": "Area / District", "ar": "المنطقة / الحي" }
  },
  "source": "…",
  "attribution": "…",
  "regions": [
    {
      "id": "EG-C",
      "names": { "en": "Cairo", "ar": "القاهرة" },
      "cities": [
        {
          "id": "EG-C-city-…",
          "names": { "en": "New Cairo", "ar": "القاهرة الجديدة" },
          "areas": [
            { "id": "EG-C-area-…", "names": { "en": "Fifth Settlement", "ar": "التجمع الخامس" } }
          ]
        }
      ]
    }
  ]
}
```

Pack rules: `formatVersion` must be `1`; `code` is a two-letter ISO 3166-1
alpha-2 country code; every country, region, city and area needs a unique `id`
and an English (`en`) name, with optional Arabic (`ar`) translations; every
region needs at least one city and every city needs an area list (which may be
empty); packs are capped at 5 MB, 1,000 regions, 20,000 cities and 200,000
areas. Importing a pack with an existing country code replaces it. Built-in
packs are refreshed on upgrade unless you have imported your own pack for that
country.

The bundled Egypt pack was generated from public data by
`scripts/generate-egypt-pack.py`: governorates and cities from
[dr5hn/countries-states-cities-database](https://github.com/dr5hn/countries-states-cities-database)
(ODbL), additional markaz from
[GeoNames](https://www.geonames.org/) EG admin2 codes, and Arabic city/markaz
names from GeoNames alternate names plus a curated override list (all CC BY
4.0). Regenerate it with `--all all.json --admin2 admin2Codes.txt --geonames
EG.zip`. Attribution is shown in **Settings → Addresses → Countries & regions**.

## Shipping data and implementation

Shipping is fully local and never calls carrier APIs. The app ships normalized
Egypt coverage datasets for **Bosta** (source: the publicly available Bosta
Egypt Zoning sheet, referenced at
<https://docs.bosta.co/docs/how-to/format-bosta-address>) and **ABS Courier**
(source: ABS Courier's publicly accessible dropdown endpoints, documented at
<https://docs.absegy.com/>). Carrier datasets are frozen per provider; importing
a replacement preserves the business-owned zone prices stored separately in
SQLite. New Order captures only the customer-facing free/fixed delivery fee;
carrier destination, address and carrier zone cost are snapshotted on shipment
confirmation. See **Settings → Shipping** to choose the default carrier, manage
company availability or import custom normalized zoning JSON.

The dedicated Shipping workspace supports resolving carrier destinations,
marking ready orders shipped individually or in bulk, marking COD orders settled,
and exporting selected or all resolved orders as CSV or offline-generated Excel
manifests. Queue data is served by SQLite queries rather than loading all orders:
`erp.Service.ListShippingQueue` returns one deterministic page plus authoritative
`needs`/`ready`/`shipped`/`all` counts filtered by search, and
`erp.Service.ListSettlementQueue` paginates and searches the COD awaiting-
settlement card by order ID, customer name/phone or tracking with a matching
`totalCents`. Searches treat `%` and `_` literally, pages clamp to the last valid
page, and page size defaults to 50 with a maximum of 200. Resolved shipments
store an optional tracking/AWB reference and actual carrier cost override
(`actual_cost_cents`); the dashboard carrier-cost metric uses that actual cost
when present and otherwise falls back to the frozen zone cost.

Shipment progress is an append-only `shipment_events` timeline (`prepared`,
`shipped`, `in_transit`, `out_for_delivery`, `delivered`, `failed_attempt`,
`returned`). Resolving a shipment writes `prepared`; order status transitions
write `shipped`, `delivered`, and `returned`; manual carrier updates append
events without changing the authoritative order status.

Payment state lives on the order (`payment_method`: `cod`, `cash`, `instapay`,
`wallet`, `card`; `payment_status`: `unpaid`, `paid`, `cod_collected`,
`settled`, `refunded`). Orders placed with a method but no explicit status
derive `unpaid` for COD and `paid` for other methods. Delivered/completed COD
orders move from `unpaid` to `cod_collected`; cancelled or returned paid,
collected, or settled orders become `refunded`. Legacy orders keep empty payment
fields and are never treated as COD. See
[SHIPPING_RESEARCH.md](SHIPPING_RESEARCH.md) for the research notes, design
decisions, dataset details and licensing caveats.

Courier reconciliation imports are handled by `internal/reconcile` (inspect,
dry-run preview, deterministic digest and atomic apply) and `internal/tabular`
(pure-stdlib CSV and first-sheet XLSX parsing with file/row/column/cell limits).
The service reuses transaction-scoped lifecycle and COD helpers so imports follow
the same stock-restore and payment invariants as interactive actions, stamps
shipment events/status history with `source = 'courier_import'` and
`source_ref = <batch-id>:<row-number>`, and records immutable batch/row audit
tables. See [SHIPPING_RECONCILIATION.md](SHIPPING_RECONCILIATION.md) for the
template, aliases, error codes and apply safety rules. The services are
independent of Wails with JSON-ready DTOs so a future CLI can reuse them.

## Correctness properties

The ERP core is intentionally stricter than the original prototype:

- **Money is integer cents.** No floating-point arithmetic is used for prices or
  totals. The UI parses decimal input to cents without floats and formats with
  `Intl.NumberFormat`.
- **Server-authoritative pricing.** Checkout accepts only `{sku, quantity}`
  lines (plus optional customer and notes). Product names, SKUs, unit prices and
  totals are resolved from the catalog inside the backend.
- **Atomic checkout.** Validating stock, decrementing inventory and inserting
  the order with its line items happen in one SQLite transaction. Any failure
  rolls back entirely — no partial stock changes or orphan orders.
- **Stock is actually decremented.** This fixes the original `PlaceOrder` bug
  where stock was checked but never reduced; cancellation restores each
  item exactly once via guarded status transitions.
- **Snapshots preserve history.** Editing or archiving a product never changes
  existing order items or totals.
- **Previewed imports are atomic.** Courier reconciliation imports validate every
  row without writing in preview, reject stale preview digests, re-check each
  order's before-state inside one transaction, and roll back the whole batch on
  any mismatch; re-importing the same report is idempotent.
- **Duplicate lines merge.** Repeated SKUs in one order are case-insensitively
  merged before stock validation.
- **Single local business.** Settings hold one profile; there is no auth,
  multi-tenancy, AI subsystem, telemetry, Postgres, Redis or Docker.

## Project structure

```
.
├── app.go                    # Wails-bound facade (window.go.main.App.*)
├── main.go                   # Wails bootstrap + embedded frontend
├── internal/
│   ├── domain/               # Entities, errors and repository contracts
│   ├── erp/                  # Product & order service validation
│   ├── inventory/            # Stock levels, adjustments and audit ledger service
│   ├── customer/             # Customer service
│   ├── analytics/            # Dashboard service
│   ├── shipping/             # Local carriers, frozen zoning datasets, resolution & pricing
│   ├── reconcile/            # Courier CSV/XLSX reconciliation preview/apply service
│   ├── tabular/              # Pure-Go CSV/XLSX parser with import limits
│   ├── geo/                  # Offline country packs
│   ├── store/                # SQLite repositories, migrations, backup
│   ├── dto/                  # JSON DTOs shared with the frontend
│   └── export/               # CSV/XLSX export
├── frontend/                 # React 19 + TypeScript + Vite app
│   └── src/
│       ├── components/       # UI primitives, order/inventory dialogs, shared states
│       ├── lib/              # Typed Wails API wrapper, i18n, types, formatting
│       └── pages/            # Dashboard, Products, Inventory, Orders, Shipping, Customers, Settings
├── build/                    # App icons and platform build assets
├── docs/                     # Product screenshots and technical documentation
└── wails.json
```

The frontend talks to Go through a single typed wrapper in
`frontend/src/lib/api.ts` that calls `window.go.main.App.<Method>` directly.
