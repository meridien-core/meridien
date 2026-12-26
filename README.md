# Meridien ERP

A free, open-source, local-first desktop ERP for small businesses. Meridien ERP
is a standalone **Wails** desktop application that distills the ERP core of the
Meridien Engine project into a single-user app with no servers, cloud services
or accounts: products and stock, orders and checkout, customers, a live
dashboard, settings, database backups and CSV export.

Everything is stored locally in one SQLite file on your computer.

## Highlights

- **Dashboard** — revenue trend (7 / 30 days), order and customer totals,
  low-stock alerts and recent orders.
- **Products** — catalog CRUD, variants, SKU/pricing, active/inactive flag,
  soft archive and stock editing while editing a product.
- **Inventory** — live stock levels by variant, manual adjustments, low-stock
  filtering, ledger reconciliation and a searchable/filterable stock movement
  audit history (opening balances, product edits, adjustments and order
  movements).
- **Orders** — checkout with server-authoritative pricing, atomic stock
  decrement, duplicate-SKU line merging, price/name snapshots, status filtering,
  pagination and order detail view.
- **Order lifecycle** — `pending → completed` or `pending → cancelled`;
  cancelling restores stock exactly once, and cancelled orders never count as
  revenue.
- **Customers** — lightweight contact records, search, edit and per-customer
  order history.
- **Settings** — business name, currency (used for every price, total and CSV),
  low-stock threshold.
- **Data tools** — one-click SQLite backups (`VACUUM INTO`) and CSV export of
  all orders.
- **Experience** — clean React UI, responsive sidebar, light/dark themes,
  loading/empty/error states and toast notifications.
- **Localization** — full English and Arabic interface. Arabic switches the
  app to a right-to-left layout automatically; all amounts, dates and
  quantities use Latin digits, and backend validation errors are translated.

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

### Tests

```bash
go test ./internal/... -count=1
go test ./internal/... -race -count=1
go vet ./internal/...
cd frontend && npm run build   # TypeScript check + production bundle
```

## Where your data lives

By default the SQLite database is created at the OS user-config directory:

- **Linux:** `~/.config/MeridienERP/meridien.sqlite`
- **macOS:** `~/Library/Application Support/MeridienERP/meridien.sqlite`
- **Windows:** `%AppData%\MeridienERP\meridien.sqlite`

Set the `MERIDIEN_DB_PATH` environment variable to override the location (useful
for development and tests). Schema migrations are embedded in the binary and
applied automatically on startup.

Backups use SQLite's `VACUUM INTO`, producing a consistent standalone database
file. CSV export includes one row per order with its ID, timestamp, status,
customer, item count, total, currency and notes.

## Languages and localization

The interface ships in **English** and **Arabic**. Pick a language in
**Settings → Language** or from the language button in the sidebar / mobile
header. The choice is saved on this device in `localStorage` and applies
immediately.

- **Direction follows language** — English uses LTR, Arabic uses RTL. There is
  no separate direction override.
- **Latin digits everywhere** — numbers, prices, dates and chart labels use
  `ar-u-nu-latn` in Arabic so data entry and reading stay consistent.
- **Translated backend errors** — Go errors are encoded with a stable code and
  message; the frontend maps them to Arabic and preserves the original English
  text for English mode. Frontend validation errors are translated as well.
- **Arabic typography** — Noto Sans Arabic is bundled locally as a fallback
  after Bricolage Grotesque / Geist for Arabic glyphs. No network requests are
  made at runtime.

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
│   ├── store/                # SQLite repositories, migrations, backup
│   ├── dto/                  # JSON DTOs shared with the frontend
│   └── export/               # CSV export
├── frontend/                 # React 19 + TypeScript + Vite app
│   └── src/
│       ├── components/       # UI primitives, order/inventory dialogs, shared states
│       ├── lib/              # Typed Wails API wrapper, i18n, types, formatting
│       └── pages/            # Dashboard, Products, Inventory, Orders, Customers, Settings
├── build/                    # App icons and platform build assets
└── wails.json
```

The frontend talks to Go through a single typed wrapper in
`frontend/src/lib/api.ts` that calls `window.go.main.App.<Method>` directly.

## License

Released under the [MIT License](LICENSE). The code in this repository is
original to this standalone desktop rewrite and is provided as open source.
