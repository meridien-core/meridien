import { getLanguage } from './i18n'
import type {
  AddressLocation,
  CountryPack,
  CountrySummary,
  CreateProductInput,
  Customer,
  CustomerInput,
  DatabaseInfo,
  InventoryItem,
  LowStockItem,
  Order,
  OrderAddressInput,
  OrderItemInput,
  OrderPage,
  OrderPaymentInput,
  Overview,
  PlaceOrderInput,
  ShipmentDetailsInput,
  ShipmentEventInput,
  ShipOrderInput,
  Product,
  RevenuePoint,
  Settings,
  ShippingAddressResolution,
  ShippingArea,
  ShippingDataset,
  ShippingImportApplyInput,
  ShippingImportInspection,
  ShippingImportPreview,
  ShippingImportPreviewInput,
  ShippingImportResult,
  ShippingProvider,
  ShippingProviderInput,
  ShippingQueuePage,
  ShippingQueueQueryInput,
  ShippingRegion,
  ShippingZone,
  ShippingZonePriceInput,
  SettlementQueuePage,
  SettlementQueueQueryInput,
  UpdateShippingProviderInput,
  UpdateOrdersStatusResult,
  AddressFieldDefinition,
  AddressFieldInput,
  StockMovement,
  StockMovementFilterInput,
  UpdateAddressFieldInput,
  UpdateCustomerInput,
  UpdateProductInput,
} from './types'

export function isBackendAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.go?.main?.App === 'object'
}

function normalizeError(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message)
  }
  return 'Something went wrong'
}

async function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const app = window.go?.main?.App
  const fn = app?.[method]
  if (!app || typeof fn !== 'function') {
    throw new Error(
      'The Meridien Core backend is not available. Run the app with `wails dev` or launch a built desktop binary.',
    )
  }
  try {
    return (await fn(...args)) as T
  } catch (err) {
    throw new Error(normalizeError(err))
  }
}

export const api = {
  listProducts: (query = '', includeInactive = false) =>
    call<Product[]>('ListProducts', query, includeInactive),
  getProduct: (id: string) => call<Product>('GetProduct', id),
  createProduct: (input: CreateProductInput) => call<Product>('CreateProduct', input),
  updateProduct: (input: UpdateProductInput) => call<Product>('UpdateProduct', input),
  archiveProduct: (id: string) => call<void>('ArchiveProduct', id),
  listInventory: (query = '', includeInactive = false) =>
    call<InventoryItem[]>('ListInventory', query, includeInactive),
  adjustVariantStock: (variantId: string, delta: number, reason: string, note = '') =>
    call<Product>('AdjustVariantStock', variantId, delta, reason, note),
  listStockMovements: (variantId = '', limit = 200) =>
    call<StockMovement[]>('ListStockMovements', variantId, limit),
  searchStockMovements: (filter: StockMovementFilterInput = {}) =>
    call<StockMovement[]>('SearchStockMovements', filter),

  listOrders: (query = '', status = '', limit = 50, offset = 0) =>
    call<OrderPage>('ListOrders', query, status, limit, offset),
  getOrder: (id: string) => call<Order>('GetOrder', id),
  placeOrder: (input: PlaceOrderInput) => call<Order>('PlaceOrder', input),
  updateOrderItems: (id: string, items: OrderItemInput[]) =>
    call<Order>('UpdateOrderItems', id, items),
  updateOrderStatus: (id: string, status: string) =>
    call<Order>('UpdateOrderStatus', id, status),
  updateOrdersStatus: (ids: string[], status: string) =>
    call<UpdateOrdersStatusResult>('UpdateOrdersStatus', ids, status),
  updateOrderCustomer: (id: string, customerId: string) =>
    call<Order>('UpdateOrderCustomer', id, customerId),
  updateOrderAddress: (id: string, input: OrderAddressInput) =>
    call<Order>('UpdateOrderAddress', id, input),
  clearOrderAddress: (id: string) => call<Order>('ClearOrderAddress', id),
  updateOrderDeliveryFee: (id: string, deliveryFeeCents: number) =>
    call<Order>('UpdateOrderDeliveryFee', id, deliveryFeeCents),
  listOrdersByCustomer: (customerId: string) =>
    call<Order[]>('ListOrdersByCustomer', customerId),
  shipOrder: (id: string, input: ShipOrderInput) => call<Order>('ShipOrder', id, input),
  updateShipmentDetails: (id: string, input: ShipmentDetailsInput) =>
    call<Order>('UpdateShipmentDetails', id, input),
  recordShipmentEvent: (id: string, input: ShipmentEventInput) =>
    call<Order>('RecordShipmentEvent', id, input),
  updateOrderPayment: (id: string, input: OrderPaymentInput) =>
    call<Order>('UpdateOrderPayment', id, input),
  listAwaitingSettlement: () => call<Order[]>('ListAwaitingSettlement'),
  settleCODOrders: (ids: string[]) =>
    call<UpdateOrdersStatusResult>('SettleCODOrders', ids),
  listShippingQueue: (input: ShippingQueueQueryInput) =>
    call<ShippingQueuePage>('ListShippingQueue', input),
  listSettlementQueue: (input: SettlementQueueQueryInput) =>
    call<SettlementQueuePage>('ListSettlementQueue', input),
  selectShippingReconciliationFile: (language = getLanguage()) =>
    call<string>('SelectShippingReconciliationFile', language),
  inspectShippingReconciliation: (filePath: string) =>
    call<ShippingImportInspection>('InspectShippingReconciliation', filePath),
  previewShippingReconciliation: (input: ShippingImportPreviewInput) =>
    call<ShippingImportPreview>('PreviewShippingReconciliation', input),
  applyShippingReconciliation: (input: ShippingImportApplyInput) =>
    call<ShippingImportResult>('ApplyShippingReconciliation', input),

  listShippingProviders: () => call<ShippingProvider[]>('ListShippingProviders'),
  createShippingProvider: (input: ShippingProviderInput) =>
    call<ShippingProvider>('CreateShippingProvider', input),
  updateShippingProvider: (input: UpdateShippingProviderInput) =>
    call<ShippingProvider>('UpdateShippingProvider', input),
  setDefaultShippingProvider: (code: string) =>
    call<void>('SetDefaultShippingProvider', code),
  importShippingDataset: (providerCode: string, data: string) =>
    call<ShippingDataset>('ImportShippingDataset', providerCode, data),
  resetShippingDataset: (providerCode: string) =>
    call<void>('ResetShippingDataset', providerCode),
  listShippingRegions: (providerCode: string) =>
    call<ShippingRegion[]>('ListShippingRegions', providerCode),
  listShippingZones: (providerCode: string, regionId: string) =>
    call<ShippingZone[]>('ListShippingZones', providerCode, regionId),
  listShippingAreas: (providerCode: string, zoneId: string) =>
    call<ShippingArea[]>('ListShippingAreas', providerCode, zoneId),
  resolveShippingAddress: (providerCode: string, location: AddressLocation) =>
    call<ShippingAddressResolution>('ResolveShippingAddress', providerCode, location),
  setShippingZonePrice: (input: ShippingZonePriceInput) =>
    call<ShippingZone>('SetShippingZonePrice', input),
  clearShippingZonePrice: (input: ShippingZonePriceInput) =>
    call<ShippingZone>('ClearShippingZonePrice', input),

  listCustomers: (query = '') => call<Customer[]>('ListCustomers', query),
  createCustomer: (input: CustomerInput) => call<Customer>('CreateCustomer', input),
  updateCustomer: (input: UpdateCustomerInput) =>
    call<Customer>('UpdateCustomer', input),

  listAddressFields: () => call<AddressFieldDefinition[]>('ListAddressFields'),
  createAddressField: (input: AddressFieldInput) =>
    call<AddressFieldDefinition>('CreateAddressField', input),
  updateAddressField: (input: UpdateAddressFieldInput) =>
    call<AddressFieldDefinition>('UpdateAddressField', input),
  removeAddressField: (id: string) => call<boolean>('RemoveAddressField', id),
  reorderAddressFields: (ids: string[]) => call<void>('ReorderAddressFields', ids),

  getOverview: () => call<Overview>('GetOverview'),
  getRevenueSeries: (days: number) => call<RevenuePoint[]>('GetRevenueSeries', days),
  getLowStock: (threshold = 0) => call<LowStockItem[]>('GetLowStock', threshold),

  getSettings: () => call<Settings>('GetSettings'),
  saveSettings: (input: Settings) => call<Settings>('SaveSettings', input),
  getDatabaseInfo: () => call<DatabaseInfo>('GetDatabaseInfo'),
  backupDatabase: (language = getLanguage()) => call<string>('BackupDatabase', language),
  exportOrdersCsv: (language = getLanguage()) => call<string>('ExportOrdersCSV', language),
  exportShippingOrders: (orderIds: string[], format: 'csv' | 'xlsx', language = getLanguage()) =>
    call<string>('ExportShippingOrders', orderIds, format, language),
  getAppVersion: () => call<string>('GetAppVersion'),

  listCountries: () => call<CountrySummary[]>('ListCountries'),
  getCountryPack: (code: string) => call<CountryPack>('GetCountryPack', code),
  importCountryPack: (data: string) => call<CountrySummary>('ImportCountryPack', data),
}
