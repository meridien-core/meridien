import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { emptyLocation } from '../lib/address'
import { setLanguage } from '../lib/i18n'
import type {
  Customer,
  Order,
  OrderShipment,
  Settings,
  ShippingAddressResolution,
  ShippingProvider,
  ShippingZone,
} from '../lib/types'
import { renderWithProviders } from '../test/utils'
import ShippingPage from './ShippingPage'

vi.mock('../lib/api', () => ({
  api: {
    getSettings: vi.fn(),
    listOrders: vi.fn(),
    getOrder: vi.fn(),
    listCustomers: vi.fn(),
    listAddressFields: vi.fn(),
    listShippingProviders: vi.fn(),
    resolveShippingAddress: vi.fn(),
    listShippingRegions: vi.fn(),
    listShippingZones: vi.fn(),
    listShippingAreas: vi.fn(),
    shipOrder: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

const settings: Settings = {
  businessName: 'Cairo Goods',
  currency: 'EGP',
  lowStockThreshold: 5,
  businessPhone: '',
  businessEmail: '',
  businessAddress: '',
  taxRegistrationNumber: '',
  defaultDeliveryFeeCents: 0,
}

const provider: ShippingProvider = {
  code: 'bosta',
  nameEn: 'Bosta',
  nameAr: 'بوسطة',
  isActive: true,
  isBuiltin: true,
  useDefaultMap: false,
  defaultPriceCents: 2500,
  isDefault: true,
  dataset: null,
  createdAt: '',
  updatedAt: '',
}

const customer: Customer = {
  id: 'c1',
  type: 'individual',
  name: 'Dana',
  phone: '',
  phone2: '',
  email: '',
  notes: '',
  orderCount: 1,
  addresses: [],
  createdAt: '',
  updatedAt: '',
}

const location = {
  ...emptyLocation('EG'),
  countryName: 'Egypt',
  countryNameAr: 'مصر',
  governorateId: 'EG-C',
  governorateName: 'Cairo',
  governorateNameAr: 'القاهرة',
  cityId: 'EG-C-city',
  cityName: 'Cairo',
  cityNameAr: 'القاهرة',
}

const deliveryAddress = {
  label: 'Home',
  line1: '5 Nile Street',
  line2: 'Apt 3',
  location,
  attributes: [],
}

const shipment: OrderShipment = {
  id: 'shipment-1',
  orderId: 'order-shipped',
  providerCode: 'bosta',
  providerName: 'Bosta',
  status: 'created',
  regionId: 'r1',
  regionName: 'Cairo',
  regionNameAr: 'القاهرة',
  zoneId: 'z1',
  zoneName: 'Nasr City',
  zoneNameAr: 'مدينة نصر',
  areaId: '',
  areaName: '',
  areaNameAr: '',
  costCents: 4000,
  address: deliveryAddress,
  createdAt: '',
  updatedAt: '',
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-needs',
    customerId: 'c1',
    customerName: 'Dana',
    itemCount: 1,
    totalCents: 11500,
    deliveryFeeCents: 1500,
    status: 'pending',
    notes: '',
    items: [],
    deliveryAddress,
    shipment: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

const needsOrder = makeOrder()
const shippedOrder = makeOrder({
  id: 'order-shipped',
  customerName: 'Omar',
  shipment,
})
const pickupOrder = makeOrder({
  id: 'order-pickup',
  customerName: 'Pickup Customer',
  deliveryAddress: null,
})

const resolved: ShippingAddressResolution = {
  providerCode: 'bosta',
  providerName: 'Bosta',
  providerNameAr: 'بوسطة',
  regionId: 'r1',
  regionName: 'Cairo',
  regionNameAr: 'القاهرة',
  regionMatched: true,
  zoneId: 'z1',
  zoneName: 'Nasr City',
  zoneNameAr: 'مدينة نصر',
  zoneMatched: true,
  areaId: '',
  areaName: '',
  areaNameAr: '',
  areaMatched: false,
  priceCents: 4200,
  hasPrice: true,
}

const zone: ShippingZone = {
  id: 'z1',
  regionId: 'r1',
  nameEn: 'Nasr City',
  nameAr: 'مدينة نصر',
  areaCount: 0,
  defaultPriceCents: 2500,
  priceCents: 4200,
  hasOverride: true,
}

beforeEach(() => {
  window.localStorage.clear()
  setLanguage('en')
  vi.mocked(mockedApi.getSettings).mockResolvedValue(settings)
  vi.mocked(mockedApi.listOrders).mockResolvedValue({
    orders: [needsOrder, shippedOrder, pickupOrder],
    total: 3,
  })
  vi.mocked(mockedApi.getOrder).mockResolvedValue(needsOrder)
  vi.mocked(mockedApi.listCustomers).mockResolvedValue([customer])
  vi.mocked(mockedApi.listAddressFields).mockResolvedValue([])
  vi.mocked(mockedApi.listShippingProviders).mockResolvedValue([provider])
  vi.mocked(mockedApi.resolveShippingAddress).mockResolvedValue(resolved)
  vi.mocked(mockedApi.listShippingRegions).mockResolvedValue([
    { id: 'r1', nameEn: 'Cairo', nameAr: 'القاهرة', zoneCount: 1, areaCount: 0 },
  ])
  vi.mocked(mockedApi.listShippingZones).mockResolvedValue([zone])
  vi.mocked(mockedApi.listShippingAreas).mockResolvedValue([])
  vi.mocked(mockedApi.shipOrder).mockImplementation(async (id) =>
    makeOrder({
      id,
      shipment: { ...shipment, orderId: id, costCents: 4200 },
    }),
  )
})

describe('ShippingPage', () => {
  it('lists pending orders with delivery addresses and filters the shipping queue', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ShippingPage />)

    expect(await screen.findByRole('heading', { name: 'Shipping' })).toBeInTheDocument()
    await waitFor(() => {
      expect(mockedApi.listOrders).toHaveBeenCalledWith('', 'pending', 100, 0)
    })

    expect(await screen.findByText('5 Nile Street')).toBeInTheDocument()
    expect(screen.getByText('Dana')).toBeInTheDocument()
    expect(screen.queryByText('Pickup Customer')).not.toBeInTheDocument()
    expect(screen.queryByText('Omar')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Needs shipping · 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await user.click(screen.getByRole('button', { name: 'Shipped · 1' }))
    expect(await screen.findByText('Omar')).toBeInTheDocument()
    expect(screen.getByText(/Carrier cost \(internal\):.*40\.00/)).toBeInTheDocument()
    expect(screen.queryByText('Dana')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'All with address · 2' }))
    expect(await screen.findByText('Dana')).toBeInTheDocument()
    expect(screen.getByText('Omar')).toBeInTheDocument()
  })

  it('prepares a pending order for shipping with local carrier resolution and keeps fee separate', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ShippingPage />)

    await screen.findByText('5 Nile Street')
    await user.click(screen.getByRole('button', { name: 'Prepare for shipping' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Customer-facing delivery fee/)).toBeInTheDocument()
    expect(within(dialog).getByText(/^EGP\s15\.00$/)).toBeInTheDocument()

    await waitFor(() => {
      expect(mockedApi.resolveShippingAddress).toHaveBeenCalledWith('bosta', location)
    })
    await waitFor(() => {
      expect(screen.getAllByText('Matched from address').length).toBeGreaterThanOrEqual(2)
    })
    expect(await within(dialog).findByText(/42\.00/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Save shipment' }))
    await waitFor(() => {
      expect(mockedApi.shipOrder).toHaveBeenCalledWith(
        'order-needs',
        expect.objectContaining({
          providerCode: 'bosta',
          regionId: 'r1',
          zoneId: 'z1',
          areaId: '',
        }),
      )
    })
  })
})
