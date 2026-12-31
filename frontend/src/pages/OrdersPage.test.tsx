import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { emptyLocation } from '../lib/address'
import { setLanguage } from '../lib/i18n'
import type { Order, OrderStatus, Settings } from '../lib/types'
import { renderWithProviders } from '../test/utils'
import OrdersPage from './OrdersPage'

vi.mock('../lib/api', () => ({
  api: {
    getSettings: vi.fn(),
    listOrders: vi.fn(),
    updateOrdersStatus: vi.fn(),
    getOrder: vi.fn(),
    updateOrderStatus: vi.fn(),
    updateOrderCustomer: vi.fn(),
    updateOrderAddress: vi.fn(),
    clearOrderAddress: vi.fn(),
    updateOrderDeliveryFee: vi.fn(),
    updateOrderItems: vi.fn(),
    listCustomers: vi.fn(),
    listAddressFields: vi.fn(),
    listProducts: vi.fn(),
    listCountries: vi.fn(),
    getCountryPack: vi.fn(),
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

function makeOrder(id: string, status: OrderStatus, name = 'Dana'): Order {
  return {
    id,
    customerId: 'c1',
    customerName: name,
    itemCount: 1,
    totalCents: 11500,
    deliveryFeeCents: 1500,
    status,
    paymentMethod: '',
    paymentStatus: '',
    paymentUpdatedAt: '',
    notes: '',
    items: [],
    deliveryAddress: {
      label: 'Home',
      line1: '5 Nile Street',
      line2: '',
      location: emptyLocation('EG'),
      attributes: [],
    },
    shipment: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }
}

const pendingOrder = makeOrder('pending-00000001', 'pending', 'Dana')
const processingOrder = makeOrder('processing-0001', 'processing', 'Nour')
const cancelledOrder = makeOrder('cancelled-000001', 'cancelled', 'Omar')

beforeEach(() => {
  window.localStorage.clear()
  setLanguage('en')
  vi.clearAllMocks()
  vi.mocked(mockedApi.getSettings).mockResolvedValue(settings)
  vi.mocked(mockedApi.listOrders).mockResolvedValue({
    orders: [pendingOrder, processingOrder, cancelledOrder],
    total: 3,
  })
  vi.mocked(mockedApi.updateOrdersStatus).mockImplementation(async (ids, status) => ({
    updated: ids
      .filter((id) => id !== cancelledOrder.id)
      .map((id) => makeOrder(id, status as OrderStatus)),
    skipped: ids
      .filter((id) => id === cancelledOrder.id)
      .map((id) => ({ orderId: id, reason: 'invalid transition' })),
  }))
})

describe('OrdersPage lifecycle actions', () => {
  it('offers contextual row actions for pending and processing orders', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrdersPage onNavigate={() => {}} />)

    await screen.findByText('Dana')
    await user.click(screen.getByLabelText('Order actions for PENDING-'))
    const pendingMenu = screen
      .getByLabelText('Order actions for PENDING-')
      .closest<HTMLElement>('[data-order-menu]')!
    expect(within(pendingMenu).getByRole('menuitem', { name: 'Start processing' })).toBeInTheDocument()
    expect(within(pendingMenu).getByRole('menuitem', { name: 'Complete order' })).toBeInTheDocument()
    expect(within(pendingMenu).getByRole('menuitem', { name: 'Cancel order' })).toBeInTheDocument()

    await user.click(within(pendingMenu).getByRole('menuitem', { name: 'Start processing' }))
    await waitFor(() => {
      expect(mockedApi.updateOrdersStatus).toHaveBeenCalledWith([pendingOrder.id], 'processing')
    })

    await user.click(screen.getByLabelText('Order actions for PROCESSI'))
    const processingMenu = screen
      .getByLabelText('Order actions for PROCESSI')
      .closest<HTMLElement>('[data-order-menu]')!
    expect(within(processingMenu).getByRole('menuitem', { name: 'Complete order' })).toBeInTheDocument()
    expect(within(processingMenu).getByRole('menuitem', { name: 'Cancel order' })).toBeInTheDocument()
    expect(within(processingMenu).queryByRole('menuitem', { name: 'Start processing' })).not.toBeInTheDocument()
  })

  it('shows all seven lifecycle statuses in the status filter', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrdersPage onNavigate={() => {}} />)
    await screen.findByText('Dana')

    await user.click(screen.getByRole('combobox', { name: 'Filter by status' }))
    for (const label of [
      'Pending',
      'Processing',
      'Shipped',
      'Delivered',
      'Completed',
      'Cancelled',
      'Returned',
    ]) {
      expect(await screen.findByRole('option', { name: label })).toBeInTheDocument()
    }
    await user.click(screen.getByRole('option', { name: 'Returned' }))
    await waitFor(() => {
      expect(mockedApi.listOrders).toHaveBeenLastCalledWith('', 'returned', 10, 0)
    })
  })

  it('bulk cancels selected orders and reports skipped selections', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrdersPage onNavigate={() => {}} />)
    await screen.findByText('Dana')

    await user.click(screen.getByRole('checkbox', { name: 'Select order PENDING-' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select order CANCELLE' }))
    expect(screen.getByText('2 orders selected')).toBeInTheDocument()

    const bar = screen.getByText('2 orders selected').closest('div')!
    await user.click(within(bar).getByRole('button', { name: 'Cancel order' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Yes, cancel & restock' }))

    await waitFor(() => {
      expect(mockedApi.updateOrdersStatus).toHaveBeenCalledWith(
        [pendingOrder.id, cancelledOrder.id],
        'cancelled',
      )
    })
    expect(await screen.findByText(/1 order updated · 1 order skipped/)).toBeInTheDocument()
  })
})
