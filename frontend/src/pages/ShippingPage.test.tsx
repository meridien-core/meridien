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
    updateOrdersStatus: vi.fn(),
    exportShippingOrders: vi.fn(),
    listAwaitingSettlement: vi.fn(),
    settleCODOrders: vi.fn(),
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
  actualCostCents: null,
  trackingNumber: '',
  events: [],
  address: deliveryAddress,
  resolvedAt: '2026-01-02T00:00:00Z',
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
    status: 'processing',
    paymentMethod: 'cod',
    paymentStatus: 'unpaid',
    paymentUpdatedAt: '',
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
const readyOrder = makeOrder({
  id: 'order-ready',
  customerName: 'Nour',
  shipment: { ...shipment, orderId: 'order-ready' },
})
const shippedOrder = makeOrder({
  id: 'order-shipped',
  customerName: 'Omar',
  status: 'shipped',
  shipment,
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
  vi.mocked(mockedApi.listOrders).mockImplementation(async (_query, status) => {
    if (status === 'processing') {
      return { orders: [needsOrder, readyOrder], total: 2 }
    }
    if (status === 'shipped') {
      return { orders: [shippedOrder], total: 1 }
    }
    return { orders: [], total: 0 }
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
      status: 'processing',
      shipment: { ...shipment, orderId: id, costCents: 4200 },
    }),
  )
  vi.mocked(mockedApi.updateOrdersStatus).mockImplementation(async (ids) => ({
    updated: ids.map((id) => makeOrder({ id, status: 'shipped', shipment })),
    skipped: [],
  }))
  vi.mocked(mockedApi.exportShippingOrders).mockResolvedValue('/tmp/ready-to-ship.csv')
  vi.mocked(mockedApi.listAwaitingSettlement).mockResolvedValue([])
  vi.mocked(mockedApi.settleCODOrders).mockResolvedValue({ updated: [], skipped: [] })
})

describe('ShippingPage', () => {
  it('lists processing orders by resolution stage and shipped history', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ShippingPage />)

    expect(await screen.findByRole('heading', { name: 'Shipping' })).toBeInTheDocument()
    await waitFor(() => {
      expect(mockedApi.listOrders).toHaveBeenCalledWith('', 'processing', 200, 0)
      expect(mockedApi.listOrders).toHaveBeenCalledWith('', 'shipped', 200, 0)
    })

    expect(await screen.findByText('5 Nile Street')).toBeInTheDocument()
    expect(screen.getByText('Dana')).toBeInTheDocument()
    expect(screen.queryByText('Nour')).not.toBeInTheDocument()
    expect(screen.queryByText('Omar')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Needs resolution · 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await user.click(screen.getByRole('button', { name: 'Ready to ship · 1' }))
    expect(await screen.findByText('Nour')).toBeInTheDocument()
    expect(screen.queryByText('Dana')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Shipped · 1' }))
    expect(await screen.findByText('Omar')).toBeInTheDocument()
    expect(screen.getByText('Carrier cost (internal):').closest('p')).toHaveTextContent(/40\.00/)

    await user.click(screen.getByRole('button', { name: 'All · 3' }))
    expect(await screen.findByText('Dana')).toBeInTheDocument()
    expect(screen.getByText('Nour')).toBeInTheDocument()
    expect(screen.getByText('Omar')).toBeInTheDocument()
  })

  it('resolves a processing order with local carrier resolution and keeps fee separate', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ShippingPage />)

    await screen.findByText('5 Nile Street')
    await user.click(screen.getByRole('button', { name: 'Resolve shipping' }))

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

    await user.click(within(dialog).getByRole('button', { name: 'Mark shipping resolved' }))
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

  it('marks selected resolved orders as shipped in bulk', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ShippingPage />)

    await screen.findByText('5 Nile Street')
    await user.click(screen.getByRole('button', { name: 'Ready to ship · 1' }))
    await screen.findByText('Nour')

    await user.click(screen.getByRole('checkbox', { name: 'Select order ORDER-RE' }))
    expect(screen.getByText('1 resolved order selected')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Mark shipped' })[0])

    await waitFor(() => {
      expect(mockedApi.updateOrdersStatus).toHaveBeenCalledWith(['order-ready'], 'shipped')
    })
  })
  it('exports all ready orders when nothing is selected and disables bulk Mark shipped', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ShippingPage />)

    await screen.findByText('5 Nile Street')
    await user.click(screen.getByRole('button', { name: 'Ready to ship · 1' }))
    await screen.findByText('Nour')

    expect(screen.getByText('1 order ready to ship')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Mark shipped' })[0]).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Export Excel (.xlsx)' }))
    await waitFor(() => {
      expect(mockedApi.exportShippingOrders).toHaveBeenCalledWith([], 'xlsx')
    })
  })

  it('exports only selected ready orders as CSV', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ShippingPage />)

    await screen.findByText('5 Nile Street')
    await user.click(screen.getByRole('button', { name: 'Ready to ship · 1' }))
    await screen.findByText('Nour')
    await user.click(screen.getByRole('checkbox', { name: 'Select order ORDER-RE' }))

    expect(screen.getByText('1 resolved order selected')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Mark shipped' })[0]).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => {
      expect(mockedApi.exportShippingOrders).toHaveBeenCalledWith(['order-ready'], 'csv')
    })
  })

  it('moves a resolved order from Needs resolution to Ready to ship', async () => {
    const user = userEvent.setup()
    let processingOrders: Order[] = [needsOrder]
    mockedApi.listOrders.mockImplementation(async (_query, status) => {
      if (status === 'processing') {
        return { orders: [...processingOrders], total: processingOrders.length }
      }
      return { orders: [], total: 0 }
    })
    mockedApi.shipOrder.mockImplementation(async (id) => {
      const updated = makeOrder({
        id,
        shipment: { ...shipment, orderId: id, costCents: 4200 },
      })
      processingOrders = [updated]
      return updated
    })

    renderWithProviders(<ShippingPage />)
    await screen.findByText('5 Nile Street')
    await user.click(screen.getByRole('button', { name: 'Resolve shipping' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText(/42\.00/)
    await user.click(within(dialog).getByRole('button', { name: 'Mark shipping resolved' }))

    await waitFor(() => {
      expect(mockedApi.shipOrder).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Needs resolution · 0' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Ready to ship · 1' })).toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: 'Ready to ship · 1' }))
    expect(
      await screen.findByRole('checkbox', { name: 'Select order ORDER-NE' }),
    ).toBeInTheDocument()
  })

  it('searches shipping orders by tracking number and shows tracking and actual cost', async () => {
    const user = userEvent.setup()
    const tracked = makeOrder({
      id: 'order-tracked',
      customerName: 'Salma',
      status: 'shipped',
      shipment: {
        ...shipment,
        orderId: 'order-tracked',
        trackingNumber: 'AWB-555',
        actualCostCents: 4500,
      },
    })
    mockedApi.listOrders.mockImplementation(async (query, status) => {
      if (status === 'shipped' && query === 'AWB-555') {
        return { orders: [tracked], total: 1 }
      }
      if (status === 'processing') {
        return { orders: [], total: 0 }
      }
      if (status === 'shipped') {
        return { orders: [], total: 0 }
      }
      return { orders: [], total: 0 }
    })

    renderWithProviders(<ShippingPage />)
    await screen.findByRole('heading', { name: 'Shipping' })
    await user.type(screen.getByLabelText('Search shipping queue'), 'AWB-555')

    await waitFor(() => {
      expect(mockedApi.listOrders).toHaveBeenCalledWith('AWB-555', 'shipped', 200, 0)
    })
    await user.click(screen.getByRole('button', { name: 'Shipped · 1' }))
    expect(await screen.findByText('Salma')).toBeInTheDocument()
    expect(screen.getByText('Tracking / AWB:').closest('p')).toHaveTextContent(/AWB-555/)
    expect(screen.getByText('Actual carrier cost:').closest('p')).toHaveTextContent(/45\.00/)
  })

  it('bulk settles selected COD orders from the awaiting-settlement queue', async () => {
    const user = userEvent.setup()
    const awaiting = makeOrder({
      id: 'cod1-order',
      customerName: 'Hassan',
      status: 'delivered',
      paymentMethod: 'cod',
      paymentStatus: 'cod_collected',
      totalCents: 8000,
    })
    const secondAwaiting = makeOrder({
      id: 'cod2-order',
      customerName: 'Mona',
      status: 'completed',
      paymentMethod: 'cod',
      paymentStatus: 'cod_collected',
      totalCents: 6000,
    })
    mockedApi.listAwaitingSettlement.mockResolvedValue([awaiting, secondAwaiting])
    mockedApi.settleCODOrders.mockResolvedValue({
      updated: [
        { ...awaiting, paymentStatus: 'settled' },
        { ...secondAwaiting, paymentStatus: 'settled' },
      ],
      skipped: [],
    })

    renderWithProviders(<ShippingPage />)
    expect(await screen.findByText('COD awaiting settlement')).toBeInTheDocument()
    expect(await screen.findByText('Hassan')).toBeInTheDocument()
    expect(screen.getByText('Mona')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'Select COD order COD1-ORD' }))
    const settleButtons = screen.getAllByRole('button', { name: 'Mark settled' })
    expect(settleButtons[0]).toBeEnabled()
    await user.click(settleButtons[0])

    await waitFor(() => {
      expect(mockedApi.settleCODOrders).toHaveBeenCalledWith(['cod1-order'])
    })
  })
})
