export type PageKey =
  | 'dashboard'
  | 'products'
  | 'inventory'
  | 'orders'
  | 'shipping'
  | 'customers'
  | 'settings'
  | 'new-order'

export type OrderStatus =
  | 'pending'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'completed'
  | 'cancelled'
  | 'returned'

export type PaymentMethod = 'cod' | 'cash' | 'instapay' | 'wallet' | 'card'

export type PaymentStatus =
  | 'unpaid'
  | 'paid'
  | 'cod_collected'
  | 'settled'
  | 'refunded'

export type ShipmentEventStatus =
  | 'prepared'
  | 'shipped'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'failed_attempt'
  | 'returned'

export interface ProductOption {
  key: string
  name: string
  values: string[]
}

export interface ProductVariant {
  id: string
  productId: string
  label: string
  options: Record<string, string>
  sku: string
  priceCents: number
  stockQty: number
  isActive: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface Product {
  id: string
  name: string
  description: string
  isActive: boolean
  options: ProductOption[]
  variants: ProductVariant[]
  stockQty: number
  createdAt: string
  updatedAt: string
}

export interface ProductOptionInput {
  key?: string
  name: string
  values: string[]
}

export interface ProductVariantInput {
  id?: string
  options: Record<string, string>
  sku: string
  priceCents: number
  stockQty: number
  isActive: boolean
}

export interface CreateProductInput {
  name: string
  description: string
  isActive: boolean
  options: ProductOptionInput[]
  variants: ProductVariantInput[]
}

export interface UpdateProductInput {
  id: string
  name: string
  description: string
  isActive: boolean
  options: ProductOptionInput[]
  variants: ProductVariantInput[]
}

export interface OrderItemOption {
  key: string
  name: string
  value: string
}

export interface OrderItem {
  id: string
  productId: string
  variantId: string
  sku: string
  name: string
  variantLabel: string
  variantOptions: OrderItemOption[]
  quantity: number
  unitPriceCents: number
}

export interface OrderAddressAttribute {
  fieldId: string
  name: string
  value: string
}

export interface AddressLocation {
  countryCode: string
  countryName: string
  countryNameAr: string
  governorateId: string
  governorateName: string
  governorateNameAr: string
  cityId: string
  cityName: string
  cityNameAr: string
  areaId: string
  areaName: string
  areaNameAr: string
  postalCode: string
}

export interface OrderAddress {
  label: string
  line1: string
  line2: string
  location: AddressLocation
  attributes: OrderAddressAttribute[]
}

export interface OrderAddressInput {
  addressId: string
  label: string
  line1: string
  line2: string
  location: AddressLocation
  attributes: Record<string, string>
}

export interface ShipmentEvent {
  id: string
  status: ShipmentEventStatus
  note: string
  createdAt: string
}

export interface OrderShipment {
  id: string
  orderId: string
  providerCode: string
  providerName: string
  regionId: string
  regionName: string
  regionNameAr: string
  zoneId: string
  zoneName: string
  zoneNameAr: string
  areaId: string
  areaName: string
  areaNameAr: string
  costCents: number
  actualCostCents: number | null
  trackingNumber: string
  address: OrderAddress
  events: ShipmentEvent[]
  resolvedAt: string
  createdAt: string
  updatedAt: string
}

export interface Order {
  id: string
  customerId: string
  customerName: string
  itemCount: number
  totalCents: number
  deliveryFeeCents: number
  shippingMethod?: '' | 'free' | 'fixed'
  shippingProviderCode?: string
  shippingProviderName?: string
  shippingRegionId?: string
  shippingRegionName?: string
  shippingRegionNameAr?: string
  shippingZoneId?: string
  shippingZoneName?: string
  shippingZoneNameAr?: string
  shippingAreaId?: string
  shippingAreaName?: string
  shippingAreaNameAr?: string
  status: OrderStatus
  paymentMethod: PaymentMethod | ''
  paymentStatus: PaymentStatus | ''
  paymentUpdatedAt: string
  notes: string
  items: OrderItem[]
  deliveryAddress: OrderAddress | null
  shipment?: OrderShipment | null
  createdAt: string
  updatedAt: string
}

export interface ShippingDataset {
  providerCode: string
  version: string
  kind: string
  partial: boolean
  isBuiltin: boolean
  sourceJson: string
  licenseNote: string
  regionCount: number
  cityCount: number
  areaCount: number
  importedAt: string
}

export interface ShippingProvider {
  code: string
  nameEn: string
  nameAr: string
  isActive: boolean
  isBuiltin: boolean
  useDefaultMap: boolean
  defaultPriceCents: number
  isDefault: boolean
  dataset: ShippingDataset | null
  createdAt: string
  updatedAt: string
}

export interface ShippingProviderInput {
  nameEn: string
  nameAr: string
}

export interface UpdateShippingProviderInput {
  code: string
  nameEn: string
  nameAr: string
  isActive: boolean
  defaultPriceCents: number
}

export interface ShippingRegion {
  id: string
  nameEn: string
  nameAr: string
  zoneCount: number
  areaCount: number
}

export interface ShippingZone {
  id: string
  regionId: string
  nameEn: string
  nameAr: string
  areaCount: number
  defaultPriceCents: number
  priceCents: number
  hasOverride: boolean
}

export interface ShippingArea {
  id: string
  zoneId: string
  nameEn: string
  nameAr: string
  pickupAvailable: boolean | null
  dropoffAvailable: boolean | null
}

export interface ShippingZonePriceInput {
  providerCode: string
  regionId: string
  zoneId: string
  priceCents: number
}

export interface ShippingAddressResolution {
  providerCode: string
  providerName: string
  providerNameAr: string
  regionId: string
  regionName: string
  regionNameAr: string
  regionMatched: boolean
  zoneId: string
  zoneName: string
  zoneNameAr: string
  zoneMatched: boolean
  areaId: string
  areaName: string
  areaNameAr: string
  areaMatched: boolean
  priceCents: number
  hasPrice: boolean
}

export interface ShipOrderInput {
  providerCode: string
  regionId: string
  zoneId: string
  areaId: string
  address: OrderAddress
  trackingNumber?: string
  actualCostCents?: number | null
}

export interface ShipmentDetailsInput {
  trackingNumber: string
  actualCostCents: number | null
}

export interface ShipmentEventInput {
  status: ShipmentEventStatus
  note: string
}

export interface OrderPaymentInput {
  paymentMethod: PaymentMethod | ''
  paymentStatus: PaymentStatus | ''
}

export interface OrderPage {
  orders: Order[]
  total: number
}

export interface SkippedOrderStatus {
  orderId: string
  reason: string
}

export interface UpdateOrdersStatusResult {
  updated: Order[]
  skipped: SkippedOrderStatus[]
}

export interface OrderLineInput {
  sku: string
  quantity: number
}

export interface OrderItemInput {
  itemId: string
  sku: string
  quantity: number
}

export type ShippingMethod = 'free' | 'fixed'

export interface PlaceOrderInput {
  customerId: string
  notes: string
  lines: OrderLineInput[]
  deliveryAddress: OrderAddressInput | null
  deliveryFeeCents: number
  shippingMethod?: ShippingMethod
  shippingProviderCode?: string
  shippingRegionId?: string
  shippingZoneId?: string
  shippingAreaId?: string
  paymentMethod?: PaymentMethod | ''
  paymentStatus?: PaymentStatus | ''
}

export type CustomerType = 'individual' | 'business'

export type AddressFieldType = 'text' | 'textarea' | 'number' | 'dropdown' | 'checkbox'

export interface CustomerAddress {
  id: string
  customerId: string
  label: string
  line1: string
  line2: string
  location: AddressLocation
  isDefault: boolean
  attributes: Record<string, string>
  createdAt: string
  updatedAt: string
}

export interface Customer {
  id: string
  type: CustomerType
  name: string
  phone: string
  phone2: string
  email: string
  notes: string
  addresses: CustomerAddress[]
  orderCount: number
  createdAt: string
  updatedAt: string
}

export interface AddressInput {
  id?: string
  label: string
  line1: string
  line2: string
  location: AddressLocation
  isDefault: boolean
  attributes: Record<string, string>
}

export interface CustomerInput {
  type: CustomerType
  name: string
  phone: string
  phone2: string
  email: string
  notes: string
  addresses: AddressInput[]
}

export interface UpdateCustomerInput extends CustomerInput {
  id: string
}

export interface AddressFieldDefinition {
  id: string
  name: string
  fieldType: AddressFieldType
  required: boolean
  enabled: boolean
  sortOrder: number
  options: string[]
  createdAt: string
  updatedAt: string
}

export interface AddressFieldInput {
  name: string
  fieldType: AddressFieldType
  required: boolean
  enabled: boolean
  options: string[]
}

export interface UpdateAddressFieldInput extends AddressFieldInput {
  id: string
}

export interface LowStockItem {
  productId: string
  productName: string
  variantId: string
  variantLabel: string
  sku: string
  stockQty: number
}

export interface InventoryItem {
  variantId: string
  productId: string
  productName: string
  variantLabel: string
  sku: string
  priceCents: number
  stockQty: number
  ledgerQty: number
  reconciled: boolean
  productActive: boolean
  variantActive: boolean
  updatedAt: string
}

export interface StockMovementFilterInput {
  variantId?: string
  query?: string
  source?: string
  limit?: number
}

export interface StockMovement {
  id: string
  variantId: string
  productId: string
  productName: string
  variantLabel: string
  sku: string
  previousStock: number
  delta: number
  newStock: number
  source: string
  reason: string
  note: string
  orderId: string
  createdAt: string
}

export interface Overview {
  grossSalesCents: number
  unsettledCodCents: number
  carrierCostCents: number
  totalOrders: number
  pendingOrders: number
  processingOrders: number
  shippedOrders: number
  deliveredOrders: number
  completedOrders: number
  cancelledOrders: number
  returnedOrders: number
  totalProducts: number
  totalCustomers: number
  lowStockCount: number
  lowStockThreshold: number
}

export interface RevenuePoint {
  date: string
  grossSalesCents: number
  orderCount: number
}

export interface Settings {
  businessName: string
  currency: string
  lowStockThreshold: number
  businessPhone: string
  businessEmail: string
  businessAddress: string
  taxRegistrationNumber: string
  defaultDeliveryFeeCents: number
}

export interface DatabaseInfo {
  path: string
  sizeBytes: number
}

export interface CountrySummary {
  code: string
  names: Record<string, string>
  version: string
  builtin: boolean
  source: string
  attribution: string
  regions: number
  cities: number
  areas: number
  updatedAt: string
}

export interface CountryArea {
  id: string
  names: Record<string, string>
}

export interface CountryCity {
  id: string
  names: Record<string, string>
  areas: CountryArea[]
}

export interface CountryRegion {
  id: string
  names: Record<string, string>
  cities: CountryCity[]
}

export interface CountryPack {
  formatVersion: number
  code: string
  version: string
  names: Record<string, string>
  labels: Record<string, Record<string, string>>
  source: string
  attribution: string
  regions: CountryRegion[]
}

export type ShippingQueueView = 'needs' | 'ready' | 'shipped' | 'all'

export interface ShippingQueueCounts {
  needs: number
  ready: number
  shipped: number
  all: number
}

export interface ShippingQueueQueryInput {
  view: ShippingQueueView
  query: string
  page: number
  pageSize: number
}

export interface ShippingQueuePage {
  orders: Order[]
  total: number
  page: number
  pageSize: number
  counts: ShippingQueueCounts
}

export interface SettlementQueueQueryInput {
  query: string
  page: number
  pageSize: number
}

export interface SettlementQueuePage {
  orders: Order[]
  total: number
  page: number
  pageSize: number
  totalCents: number
}

export interface ShippingImportMapping {
  orderIdColumn: number | null
  trackingColumn: number | null
  statusColumn: number | null
  occurredAtColumn: number | null
  actualCostColumn: number | null
  codCollectedColumn: number | null
  codSettledColumn: number | null
  noteColumn: number | null
}

export interface ShippingImportOptionsInput {
  providerCode: string
}

export interface ShippingImportPreviewInput {
  filePath: string
  mapping: ShippingImportMapping
  options: ShippingImportOptionsInput
}

export interface ShippingImportApplyInput extends ShippingImportPreviewInput {
  previewDigest: string
  selectedRows: number[]
}

export interface ShippingImportBatchSummary {
  id: string
  fileName: string
  format: string
  rowCount: number
  appliedCount: number
  unchangedCount: number
  errorCount: number
  skippedCount: number
  appliedAt: string
}

export interface ShippingImportInspection {
  fileName: string
  format: string
  sha256: string
  columns: string[]
  sampleRows: string[][]
  suggestedMapping: ShippingImportMapping
  rowCount: number
  previouslyImported?: ShippingImportBatchSummary
}

export type ShippingImportRowOutcome = 'ready' | 'unchanged' | 'error'

export interface ShippingImportRowState {
  status: string
  paymentStatus: string
  trackingNumber: string
  actualCostCents: number | null
  eventStatus?: string
  occurredAt?: string
}

export interface ShippingImportRow {
  rowNumber: number
  reference: string
  orderId: string
  customerName: string
  outcome: ShippingImportRowOutcome
  errorCode?: string
  detail?: string
  actions: string[]
  before: ShippingImportRowState
  after: ShippingImportRowState
  note?: string
  occurredAt?: string
}

export interface ShippingImportSummary {
  total: number
  ready: number
  unchanged: number
  errors: number
}

export interface ShippingImportPreview {
  fileName: string
  format: string
  sha256: string
  rowCount: number
  summary: ShippingImportSummary
  rows: ShippingImportRow[]
  previewDigest: string
  previouslyImported?: ShippingImportBatchSummary
}

export type ShippingImportResultOutcome = 'applied' | 'unchanged' | 'skipped' | 'error'

export interface ShippingImportResultRow {
  rowNumber: number
  orderId: string
  outcome: ShippingImportResultOutcome
  errorCode?: string
  detail?: string
  actions: string[]
}

export interface ShippingImportResult {
  batchId: string
  applied: number
  unchanged: number
  skipped: number
  errors: number
  rows: ShippingImportResultRow[]
}
