import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { emptyLocation } from '../../lib/address'
import type { CountryPack, CountrySummary, Customer, Order, Product } from '../../lib/types'
import { renderWithProviders } from '../../test/utils'
import { OrderDetailDialog } from './OrderDetailDialog'

vi.mock('../../lib/api', () => ({
  api: {
    getOrder: vi.fn(),
    updateOrderItems: vi.fn(),
    updateOrderStatus: vi.fn(),
    updateOrderCustomer: vi.fn(),
    updateOrderAddress: vi.fn(),
    clearOrderAddress: vi.fn(),
    updateOrderDeliveryFee: vi.fn(),
    listCustomers: vi.fn(),
    listAddressFields: vi.fn(),
    listProducts: vi.fn(),
    listCountries: vi.fn(),
    getCountryPack: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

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

const egypt: CountrySummary = {
  code: 'EG',
  names: { en: 'Egypt', ar: 'مصر' },
  version: '1',
  builtin: true,
  source: '',
  attribution: '',
  regions: 1,
  cities: 1,
  areas: 0,
  updatedAt: '',
}

const egyptPack: CountryPack = {
  formatVersion: 1,
  code: 'EG',
  version: '1',
  names: { en: 'Egypt', ar: 'مصر' },
  labels: { admin1: { en: 'Governorate' }, admin2: { en: 'City' }, area: { en: 'Area' } },
  source: '',
  attribution: '',
  regions: [
    {
      id: 'EG-C',
      names: { en: 'Cairo', ar: 'القاهرة' },
      cities: [{ id: 'EG-C-city', names: { en: 'Cairo', ar: 'القاهرة' }, areas: [] }],
    },
  ],
}

const simpleProduct: Product = {
  id: 'p1',
  name: 'Editable Widget',
  description: '',
  isActive: true,
  options: [],
  variants: [
    {
      id: 'v1',
      productId: 'p1',
      label: '',
      options: {},
      sku: 'EDIT-A',
      priceCents: 1000,
      stockQty: 5,
      isActive: true,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    },
  ],
  stockQty: 5,
  createdAt: '',
  updatedAt: '',
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    customerId: 'c1',
    customerName: 'Dana',
    itemCount: 1,
    totalCents: 2000,
    deliveryFeeCents: 0,
    status: 'pending',
    notes: '',
    items: [
      {
        id: 'item-1',
        productId: 'p1',
        variantId: 'v1',
        sku: 'EDIT-A',
        name: 'Editable Widget',
        variantLabel: '',
        variantOptions: [],
        quantity: 2,
        unitPriceCents: 1000,
      },
    ],
    deliveryAddress: {
      label: 'Home',
      line1: '1 Home St',
      line2: '',
      location: emptyLocation(),
      attributes: [],
    },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  vi.mocked(mockedApi.getOrder).mockResolvedValue(makeOrder())
  vi.mocked(mockedApi.listCustomers).mockResolvedValue([customer])
  vi.mocked(mockedApi.listAddressFields).mockResolvedValue([])
  vi.mocked(mockedApi.listProducts).mockResolvedValue([simpleProduct])
  vi.mocked(mockedApi.listCountries).mockResolvedValue([egypt])
  vi.mocked(mockedApi.getCountryPack).mockResolvedValue(egyptPack)
  vi.mocked(mockedApi.updateOrderItems).mockImplementation(async (_id, items) => {
    const base = makeOrder()
    const quantity = items[0]?.quantity ?? 0
    return {
      ...base,
      items: base.items.map((item) => ({ ...item, quantity })),
      totalCents: quantity * 1000,
    }
  })
  vi.mocked(mockedApi.updateOrderAddress).mockResolvedValue(makeOrder())
})

describe('OrderDetailDialog item editing', () => {
  it('submits quantity changes for existing lines while preserving item IDs', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrderDetailDialog orderId="order-1" currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('Editable Widget')
    await user.click(screen.getByRole('button', { name: /Edit items/i }))

    const qty = screen.getByLabelText('Quantity for line 1')
    await user.clear(qty)
    await user.type(qty, '4')
    await user.click(screen.getByRole('button', { name: /Save items/i }))

    await waitFor(() => {
      expect(mockedApi.updateOrderItems).toHaveBeenCalledWith('order-1', [
        { itemId: 'item-1', sku: '', quantity: 4 },
      ])
    })
  })

  it('adds a catalog product line with resolved SKU and quantity', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrderDetailDialog orderId="order-1" currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('Editable Widget')
    await user.click(screen.getByRole('button', { name: /Edit items/i }))
    await user.click(screen.getByRole('button', { name: /Add item/i }))

    const productTrigger = screen.getByLabelText('Product for new line 2')
    await user.click(productTrigger)
    await user.click(await screen.findByRole('option', { name: /Editable Widget/ }))

    const newQty = screen.getByLabelText('Quantity for new line 2')
    await user.clear(newQty)
    await user.type(newQty, '3')

    // Preview subtotal should include the new line (3 * $10) plus existing (2 * $10).
    expect(screen.getAllByText('$50.00').length).toBeGreaterThan(0)

    await user.click(screen.getByRole('button', { name: /Save items/i }))
    await waitFor(() => {
      expect(mockedApi.updateOrderItems).toHaveBeenCalledWith('order-1', [
        { itemId: 'item-1', sku: '', quantity: 2 },
        { itemId: '', sku: 'EDIT-A', quantity: 3 },
      ])
    })
  })

  it('blocks adding a line above available stock before calling the backend', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrderDetailDialog orderId="order-1" currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('Editable Widget')
    await user.click(screen.getByRole('button', { name: /Edit items/i }))
    await user.click(screen.getByRole('button', { name: /Add item/i }))
    await user.click(screen.getByLabelText('Product for new line 2'))
    await user.click(await screen.findByRole('option', { name: /Editable Widget/ }))

    const newQty = screen.getByLabelText('Quantity for new line 2')
    await user.clear(newQty)
    await user.type(newQty, '9')
    await user.click(screen.getByRole('button', { name: /Save items/i }))

    expect(
      await screen.findByText(/Only 5 units of Editable Widget are in stock\./i),
    ).toBeInTheDocument()
    expect(mockedApi.updateOrderItems).not.toHaveBeenCalled()
  })

  it('keeps edit mode open and shows backend stock errors', async () => {
    vi.mocked(mockedApi.updateOrderItems).mockRejectedValueOnce(
      new Error('insufficient stock: requested 4 of "EDIT-A" but only 2 in stock'),
    )
    const user = userEvent.setup()
    renderWithProviders(<OrderDetailDialog orderId="order-1" currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('Editable Widget')
    await user.click(screen.getByRole('button', { name: /Edit items/i }))
    const qty = screen.getByLabelText('Quantity for line 1')
    await user.clear(qty)
    await user.type(qty, '4')
    await user.click(screen.getByRole('button', { name: /Save items/i }))

    expect(await screen.findByText(/insufficient stock: requested 4/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save items/i })).toBeInTheDocument()
  })

  it('prevents removing the final order line', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrderDetailDialog orderId="order-1" currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('Editable Widget')
    await user.click(screen.getByRole('button', { name: /Edit items/i }))
    await user.click(screen.getByRole('button', { name: /Remove line 1/i }))
    await user.click(screen.getByRole('button', { name: /Save items/i }))

    expect(await screen.findByText(/needs at least one line item/i)).toBeInTheDocument()
    expect(mockedApi.updateOrderItems).not.toHaveBeenCalled()
  })

  it('locks item, address and fee editing on completed orders', async () => {
    vi.mocked(mockedApi.getOrder).mockResolvedValue(
      makeOrder({ status: 'completed', deliveryFeeCents: 250, totalCents: 2250 }),
    )
    renderWithProviders(<OrderDetailDialog orderId="order-1" currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('Editable Widget')
    expect(screen.queryByRole('button', { name: /Edit items/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Change address/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Edit fee/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Cancel order/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Mark completed/i })).not.toBeInTheDocument()
    expect(screen.getByText(/Locked — only pending orders can change the address snapshot/i)).toBeInTheDocument()
  })
})

describe('OrderDetailDialog address editing', () => {
  it('submits a new manual address with an empty addressId so the backend saves it to the customer', async () => {
    const user = userEvent.setup()
    vi.mocked(mockedApi.getOrder).mockResolvedValue(
      makeOrder({ deliveryAddress: null, totalCents: 2000 }),
    )
    renderWithProviders(<OrderDetailDialog orderId="order-1" currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('Editable Widget')
    await user.click(screen.getByRole('button', { name: /Add address/i }))
    await user.click(screen.getByRole('button', { name: /New address/i }))
    await user.click(await screen.findByLabelText(/Governorate/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.click(screen.getByLabelText(/City/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.type(screen.getByLabelText(/Address line 1/), ' 5 New Rd ')
    await user.click(screen.getByRole('button', { name: /Save address/i }))

    await waitFor(() => {
      expect(mockedApi.updateOrderAddress).toHaveBeenCalledWith('order-1', {
        addressId: '',
        label: '',
        line1: '5 New Rd',
        line2: '',
        location: {
          countryCode: 'EG',
          countryName: 'Egypt',
          countryNameAr: 'مصر',
          governorateId: 'EG-C',
          governorateName: 'Cairo',
          governorateNameAr: 'القاهرة',
          cityId: 'EG-C-city',
          cityName: 'Cairo',
          cityNameAr: 'القاهرة',
          areaId: '',
          areaName: '',
          areaNameAr: '',
          postalCode: '',
        },
        attributes: {},
      })
    })
  })
})
