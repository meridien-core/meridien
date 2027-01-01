# Meridien Core

**A calm, local-first desktop workspace for running a small product business.**

Meridien Core brings your catalog, stock, customers, orders, and shipping together in one place on your computer. There are no accounts, cloud services, or internet connection required — just a clear view of what you sell, what you have, and what needs to go out next.

![Meridien Core dashboard showing gross sales, unsettled COD, shipping costs, orders, customers, low stock, and revenue](docs/screenshots/dashboard.png)

*The dashboard in Arabic (right-to-left) and dark theme. Meridien Core also ships in English and includes a light theme.*

## Built around your daily work

### Keep your catalog and stock in step

Create products with variants, SKUs, prices, and stock levels. Edit stock while you edit a product, archive items you no longer sell, and keep historical orders intact when the catalog changes.

Inventory gives you a live view of every variant, low-stock warnings and filtering, manual stock adjustments, and a searchable movement history so you can see where each change came from.

![Meridien Core products page showing a catalog of handcrafted home goods](docs/screenshots/products.png)

![Meridien Core inventory page showing stock levels and movement history](docs/screenshots/inventory.png)

### Know your customers and where orders go

Keep contact details, notes, and multiple delivery addresses for each customer, with their order history in one place. Addresses use built-in geographic fields for country, governorate or state, city, area, and postal code — with Egypt included offline and more countries available through importable packs.

![Meridien Core customers page with saved contact details and order history](docs/screenshots/customers.png)

### Take orders in one guided flow

The full-page checkout lets you find or add a customer, choose a delivery address, and search the catalog without leaving the page. Choose free delivery or enter a fixed delivery fee, record the customer's payment method (cash on delivery, cash, InstaPay, wallet, or card), review the order, and place it with stock updated in the same step.

Orders move through a clear lifecycle: pending, processing, shipped, delivered, and completed, with cancellation and return paths where they make sense. Every order keeps its own status history, and cancelling or returning an order restores stock exactly once. Payment status follows the order: non-COD orders start paid, while cash-on-delivery orders start unpaid and become collected on delivery.

![Meridien Core orders page showing order statuses, totals, and bulk actions](docs/screenshots/orders.png)

### Move shipments through one queue

The Shipping workspace gathers processing orders that need attention. Match a delivery address against local carrier zoning data, choose the destination and carrier, and keep the internal carrier cost separate from the delivery fee shown to the customer. Add a tracking/AWB reference and, when the courier bill arrives, record the actual carrier cost.

Resolved orders can be marked shipped individually or in bulk. Ready-to-ship orders can be exported as a CSV or Excel manifest without changing their status — handy for handing over a batch to a courier. The shipping queue is paginated and searched on the local backend, so tab counts and pages stay fast even with a large order history. Each shipment keeps an append-only timeline of carrier progress events (prepared, shipped, in transit, out for delivery, delivered, failed attempt, returned) while the order status stays authoritative.

When the courier's report arrives, **Import courier report** reads a local CSV or Excel file, lets you map its columns, previews every row without writing anything, and applies selected valid updates in one atomic transaction. Tracking, carrier status, occurred date, actual carrier cost, COD collection/settlement and notes are reconciled idempotently with a local audit trail, so re-importing the same report is safe. See [Courier reconciliation import](docs/SHIPPING_RECONCILIATION.md) for the template, status aliases and rules.

A dedicated **COD awaiting settlement** queue lists delivered or completed cash-on-delivery orders whose cash has not yet been reconciled, with its own search, paging and filtered total. Select one or many and mark them settled when the carrier pays out. The dashboard keeps **gross sales**, **unsettled COD**, and **carrier costs** separate so you always know what you sold, what the courier still owes you, and what shipping actually cost.

![Meridien Core shipping workspace in the light theme showing the shipping queue and COD awaiting-settlement queue](docs/screenshots/shipping.png)

### Make the workspace yours

Set your business details, currency (Egyptian pound by default), delivery defaults, low-stock alerts, shipping companies, and per-zone pricing. Add your own branding through the light and dark themes, switch between English and Arabic, and choose from bundled Arabic typefaces.

Your data tools live here too: create a one-click backup of your local database and export all orders to CSV.

![Meridien Core settings page with business profile and data tools](docs/screenshots/settings.png)

## Local by design

- **Your data stays with you.** Products, customers, orders, and settings are stored locally on your computer.
- **Works offline.** Selling, managing stock, preparing shipments, and backing up your data do not depend on a remote service.
- **No sign-in or server to run.** Meridien Core is built for one business on one computer.
- **Yours to keep.** Export your orders, save a standalone database backup whenever you want, and inspect or move your data freely.
- **Open source.** The application is released under the MIT License.

## Get Meridien Core

Download directly from the latest [GitHub Release](https://github.com/meridien-core/meridien/releases/latest):

- [Windows installer](https://github.com/meridien-core/meridien/releases/latest/download/Meridien-Core-windows-amd64-setup.exe)
- [Windows portable executable](https://github.com/meridien-core/meridien/releases/latest/download/Meridien-Core-windows-amd64-portable.exe)
- [Ubuntu package (.deb)](https://github.com/meridien-core/meridien/releases/latest/download/Meridien-Core-linux-amd64.deb)
- [SHA-256 checksums](https://github.com/meridien-core/meridien/releases/latest/download/SHA256SUMS.txt)

On Ubuntu 24.04 or newer, download and install the package with:

```bash
curl -LO https://github.com/meridien-core/meridien/releases/latest/download/Meridien-Core-linux-amd64.deb
sudo apt install ./Meridien-Core-linux-amd64.deb
```

On other Linux distributions or macOS, Meridien Core can be built from source. See the [development guide](docs/DEVELOPMENT.md) for prerequisites and build instructions.

## Documentation

- [Development & technical reference](docs/DEVELOPMENT.md) — local setup, builds, tests, architecture, data storage, address packs, and shipping internals
- [Shipping research & design notes](docs/SHIPPING_RESEARCH.md) — carrier datasets, design decisions, and open questions
- [Courier reconciliation import](docs/SHIPPING_RECONCILIATION.md) — CSV/XLSX report template, status aliases, matching, COD rules and audit trail
- [Changelog](CHANGELOG.md) — notable changes in each Meridien Core release
- [Releasing Meridien Core](docs/RELEASING.md) — release builds, installers, changelog notes, and signing
- [Release smoke checklist](docs/SMOKE_TEST.md) — manual checks before publishing a release
- [Latest smoke test report](docs/SMOKE_TEST_REPORT.md) — recorded results for the current release candidate

## License

Released under the [MIT License](LICENSE).
