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

export interface Order {
  id: string
  customerId: string
  customerName: string
  itemCount: number
  totalCents: number
  status: OrderStatus
  notes: string
  items: OrderItem[]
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
}

export interface Customer {
  id: string
  name: string
  phone: string
  email: string
  notes: string
  orderCount: number
  createdAt: string
  updatedAt: string
}

export interface CustomerInput {
  name: string
  phone: string
  email: string
  notes: string
}

export interface UpdateCustomerInput extends CustomerInput {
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
