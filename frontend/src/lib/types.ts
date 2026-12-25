export type PageKey = 'dashboard' | 'products' | 'orders' | 'customers' | 'settings'

export type OrderStatus = 'pending' | 'completed' | 'cancelled'

export interface Product {
  id: string
  sku: string
  name: string
  description: string
  priceCents: number
  stockQty: number
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface CreateProductInput {
  sku: string
  name: string
  description: string
  priceCents: number
  stockQty: number
  isActive: boolean
}

export interface UpdateProductInput {
  id: string
  sku: string
  name: string
  description: string
  priceCents: number
  isActive: boolean
}

export interface OrderItem {
  id: string
  productId: string
  sku: string
  name: string
  quantity: number
  unitPriceCents: number
}

export interface OrderAddressAttribute {
  fieldId: string
  name: string
  value: string
}

export interface OrderAddress {
  label: string
  line1: string
  line2: string
  attributes: OrderAddressAttribute[]
}

export interface OrderAddressInput {
  addressId: string
  label: string
  line1: string
  line2: string
  attributes: Record<string, string>
}

export interface Order {
  id: string
  customerId: string
  customerName: string
  itemCount: number
  totalCents: number
  status: OrderStatus
  notes: string
  items: OrderItem[]
  deliveryAddress: OrderAddress | null
  createdAt: string
  updatedAt: string
}

export interface OrderPage {
  orders: Order[]
  total: number
}

export interface OrderLineInput {
  sku: string
  quantity: number
}

export interface PlaceOrderInput {
  customerId: string
  notes: string
  lines: OrderLineInput[]
  deliveryAddress: OrderAddressInput | null
}

export type CustomerType = 'individual' | 'business'

export type AddressFieldType = 'text' | 'textarea' | 'number' | 'dropdown' | 'checkbox'

export interface CustomerAddress {
  id: string
  customerId: string
  label: string
  line1: string
  line2: string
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

export interface Overview {
  totalRevenueCents: number
  totalOrders: number
  pendingOrders: number
  completedOrders: number
  cancelledOrders: number
  totalProducts: number
  totalCustomers: number
  lowStockCount: number
  lowStockThreshold: number
}

export interface RevenuePoint {
  date: string
  revenueCents: number
  orderCount: number
}

export interface Settings {
  businessName: string
  currency: string
  lowStockThreshold: number
}

export interface DatabaseInfo {
  path: string
  sizeBytes: number
}
