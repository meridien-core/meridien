# Changelog

All notable changes to Meridien Core are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2027-01-01

### Added

- Server-side shipping queue and COD awaiting-settlement queue with pagination,
  search, authoritative counts and filtered totals, selection resets, and bulk
  COD settlement.
- Offline courier reconciliation import for local CSV and XLSX reports: column
  mapping with validation and sample rows, dry-run preview, atomic apply,
  per-row audit trail, idempotent re-import, stale-preview aborts, COD
  collection/settlement updates, and single stock restoration for returned
  orders.
- Dedicated shipping UI components for the settlement queue, shipping queue,
  import wizard steps, import helpers, and order shipping dialog.
- SQL migration `0013_shipping_queue_reconciliation.sql` and pure-Go CSV/XLSX
  tabular readers.
- Regression coverage for reconciliation planning/services, tabular readers,
  server-side shipping queues, and binding-level queue/reconciliation flows.

### Changed

- Refactored `ShippingPage` and the courier import dialog into smaller
  components and split reconciliation row planning into its own file.
- Updated GitHub Actions workflows to Node 24-compatible action versions.
- Updated README, development, reconciliation, and smoke-test documentation,
  and bumped application/package versions to `0.3.0`.

## [0.2.0] - 2027-01-01

### Added

- Payment methods/status, COD collection and settlement, shipment tracking/AWB
  references, actual carrier costs, and append-only shipment event history.
- Dedicated COD awaiting-settlement queue, bulk mark-settled action, and
  dashboard separation of gross sales, unsettled COD, and carrier costs.
- Local carrier zoning/pricing settings, shipping destination resolution, and
  frozen order/address/shipping snapshots.
- Built-in geographic address fields, importable country packs, bilingual
  address names, and RTL/bidi UI components.
- Expanded order detail, dashboard, shipping, and fulfillment/COD tests.

### Changed

- Applied the light-first Warm Stone visual and ergonomics refactor, including
  tighter tables and improved accessibility.
- Updated Arabic/English copy and documentation, bumped versions to `0.2.0`,
  and refreshed README screenshots.

## [0.1.1] - 2026-12-26

### Added

- Ubuntu `.deb` packaging workflow and desktop package assets.
- Product README with screenshots plus development and release documentation.
- Versionless release asset filenames for stable
  `/releases/latest/download/...` links.

### Changed

- Hardened persistence, file writes, shipping flows, settings, and
  accessibility.
- Updated release workflow handling for NSIS availability and checksums.

## [0.1.0] - 2026-12-26

### Added

- Initial Meridien Core desktop release: local-first products, inventory,
  customers, orders, and settings with English/Arabic UI, light/dark themes,
  SQLite storage, EGP defaults, backups, and CSV exports.
- Windows NSIS installer and portable executable release pipeline with SHA-256
  checksums.

[Unreleased]: https://github.com/meridien-core/meridien/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/meridien-core/meridien/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/meridien-core/meridien/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/meridien-core/meridien/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/meridien-core/meridien/releases/tag/v0.1.0
