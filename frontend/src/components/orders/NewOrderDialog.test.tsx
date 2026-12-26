import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import type { Customer, Order, Product } from '../../lib/types'
import { renderWithProviders } from '../../test/utils'
import { NewOrderDialog } from './NewOrderDialog'

vi.mock('../../lib/api', () => ({
  api: {
    listProducts: vi.fn(),
    listCustomers: vi.fn(),
    listAddressFields: vi.fn(),
    placeOrder: vi.fn(),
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
  orderCount: 0,
  addresses: [
    {
      id: 'a-default',
      customerId: 'c1',
      label: 'Home',
      line1: '1 Home St',
      line2: '',
      isDefault: true,
      attributes: { city: 'Cairo' },
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'a-other',
      customerId: 'c1',
      label: 'Shop',
      line1: '2 Shop St',
      line2: '',
      isDefault: false,
      attributes: {},
      createdAt: '',
      updatedAt: '',
    },
  ],
  createdAt: '',
  updatedAt: '',
}

const inStockProduct: Product = {
  id: 'p1',
  name: 'Widget',
  description: '',
  isActive: true,
  options: [],
  variants: [
    {
      id: 'v1',
      productId: 'p1',
      label: '',
      options: {},
      sku: 'WIDGET-1',
      priceCents: 1250,
      stockQty: 4,
      isActive: true,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    },
  ],
  stockQty: 4,
  createdAt: '',
  updatedAt: '',
}

const outOfStockProduct: Product = {
  ...inStockProduct,
  id: 'p0',
  name: 'Sold Out',
  variants: [
    {
      ...inStockProduct.variants[0],
      id: 'v0',
      productId: 'p0',
      sku: 'GONE-1',
      stockQty: 0,
    },
  ],
  stockQty: 0,
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-new',
    customerId: 'c1',
    customerName: 'Dana',
    itemCount: 1,
    totalCents: 1250,
    deliveryFeeCents: 0,
    status: 'pending',
    notes: '',
    items: [],
    deliveryAddress: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  vi.mocked(mockedApi.listProducts).mockResolvedValue([inStockProduct, outOfStockProduct])
  vi.mocked(mockedApi.listCustomers).mockResolvedValue([customer])
  vi.mocked(mockedApi.listAddressFields).mockResolvedValue([])
  vi.mocked(mockedApi.placeOrder).mockResolvedValue(makeOrder())
})

describe('NewOrderDialog', () => {
  it('auto-selects the customer default address and submits its addressId', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderWithProviders(<NewOrderDialog currency="USD" onOpenChange={onOpenChange} />)

    await screen.findByText('New order')
    await user.click(screen.getByLabelText('Customer'))
    await user.click(await screen.findByRole('option', { name: 'Dana' }))
    expect(screen.getByRole('button', { name: /Home/ })).toHaveAttribute('aria-pressed', 'true')

    await user.click(await screen.findByLabelText('Product for line 1'))
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    expect(screen.getByLabelText('Quantity for line 1')).toHaveValue('1')
    await user.click(screen.getByRole('button', { name: 'Place order' }))

    await waitFor(() => {
      expect(mockedApi.placeOrder).toHaveBeenCalledWith({
        customerId: 'c1',
        notes: '',
        lines: [{ sku: 'WIDGET-1', quantity: 1 }],
        deliveryAddress: {
          addressId: 'a-default',
          label: '',
          line1: '',
          line2: '',
          attributes: {},
        },
        deliveryFeeCents: 0,
      })
    })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('submits a trimmed manual walk-in address with an empty addressId and delivery fee', async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewOrderDialog currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('New order')
    await user.click(await screen.findByLabelText('Product for line 1'))
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    await user.click(screen.getByRole('button', { name: /New address/i }))
    await user.type(screen.getByLabelText(/Address line 1/), ' 5 New Rd ')
    await user.click(screen.getByRole('button', { name: 'Add fee' }))
    await user.type(screen.getByLabelText(/Delivery fee/), '2.50')
    await user.click(screen.getByRole('button', { name: 'Place order' }))

    await waitFor(() => {
      expect(mockedApi.placeOrder).toHaveBeenCalledWith({
        customerId: '',
        notes: '',
        lines: [{ sku: 'WIDGET-1', quantity: 1 }],
        deliveryAddress: {
          addressId: '',
          label: '',
          line1: '5 New Rd',
          line2: '',
          attributes: {},
        },
        deliveryFeeCents: 250,
      })
    })
  })

  it('clears address and delivery fee when switching back to a walk-in customer', async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewOrderDialog currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('New order')
    await user.click(screen.getByLabelText('Customer'))
    await user.click(await screen.findByRole('option', { name: 'Dana' }))
    await user.click(screen.getByRole('button', { name: 'Add fee' }))
    await user.type(screen.getByLabelText(/Delivery fee/), '3')

    await user.click(screen.getByLabelText('Customer'))
    await user.click(await screen.findByRole('option', { name: 'Walk-in customer' }))
    expect(screen.queryByRole('button', { name: /Home/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Delivery fee/)).not.toBeInTheDocument()

    await user.click(await screen.findByLabelText('Product for line 1'))
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    await user.click(screen.getByRole('button', { name: 'Place order' }))

    await waitFor(() => {
      expect(mockedApi.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          customerId: '',
          deliveryAddress: null,
          deliveryFeeCents: 0,
        }),
      )
    })
  })

  it('blocks an invalid delivery fee before calling the backend', async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewOrderDialog currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('New order')
    await user.click(await screen.findByLabelText('Product for line 1'))
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    await user.click(screen.getByRole('button', { name: /New address/i }))
    await user.type(screen.getByLabelText(/Address line 1/), '5 New Rd')
    await user.click(screen.getByRole('button', { name: 'Add fee' }))
    await user.type(screen.getByLabelText(/Delivery fee/), '12.345')
    await user.click(screen.getByRole('button', { name: 'Place order' }))

    expect(
      await screen.findByText('Enter a valid delivery fee with up to 2 decimal places.'),
    ).toBeInTheDocument()
    expect(mockedApi.placeOrder).not.toHaveBeenCalled()
  })

  it('keeps out-of-stock products selectable and reports the stock error instead of ordering', async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewOrderDialog currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('New order')
    await user.click(await screen.findByLabelText('Product for line 1'))
    const option = await screen.findByRole('option', { name: /Sold Out/ })
    expect(option).toHaveTextContent('Out of stock')
    await user.click(option)
    expect(screen.getByText(/GONE-1 · Out of stock/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Place order' }))

    expect(await screen.findByText(/Sold Out \(GONE-1\) is out of stock\./)).toBeInTheDocument()
    expect(mockedApi.placeOrder).not.toHaveBeenCalled()
  })

  it('prevents ordering more units than available in stock', async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewOrderDialog currency="USD" onOpenChange={() => {}} />)

    await screen.findByText('New order')
    await user.click(await screen.findByLabelText('Product for line 1'))
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    const qty = screen.getByLabelText('Quantity for line 1')
    await user.clear(qty)
    await user.type(qty, '9')
    await user.click(screen.getByRole('button', { name: 'Place order' }))

    expect(await screen.findByText(/Only 4 units of Widget are in stock\./)).toBeInTheDocument()
    expect(mockedApi.placeOrder).not.toHaveBeenCalled()
  })
})
