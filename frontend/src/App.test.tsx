import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { api } from './lib/api'
import { setLanguage } from './lib/i18n'
import type { Settings } from './lib/types'
import { renderWithProviders } from './test/utils'

vi.mock('./lib/api', () => ({
  isBackendAvailable: vi.fn(() => true),
  api: {
    getSettings: vi.fn(),
    getAppVersion: vi.fn(),
    listProducts: vi.fn(),
    listCustomers: vi.fn(),
    listAddressFields: vi.fn(),
    listOrders: vi.fn(),
    listShippingQueue: vi.fn(),
    listSettlementQueue: vi.fn(),
    listCountries: vi.fn(),
    getCountryPack: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

const settings: Settings = {
  businessName: 'My Business',
  currency: 'USD',
  lowStockThreshold: 5,
  businessPhone: '',
  businessEmail: '',
  businessAddress: '',
  taxRegistrationNumber: '',
  defaultDeliveryFeeCents: 0,
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '#/orders/new')
  setLanguage('en')

  vi.mocked(mockedApi.getSettings).mockResolvedValue(settings)
  vi.mocked(mockedApi.getAppVersion).mockResolvedValue('0.1.0')
  vi.mocked(mockedApi.listProducts).mockResolvedValue([])
  vi.mocked(mockedApi.listCustomers).mockResolvedValue([])
  vi.mocked(mockedApi.listAddressFields).mockResolvedValue([])
  vi.mocked(mockedApi.listOrders).mockResolvedValue({ orders: [], total: 0 })
  vi.mocked(mockedApi.listShippingQueue).mockResolvedValue({
    orders: [],
    total: 0,
    page: 1,
    pageSize: 50,
    counts: { needs: 0, ready: 0, shipped: 0, all: 0 },
  })
  vi.mocked(mockedApi.listSettlementQueue).mockResolvedValue({
    orders: [],
    total: 0,
    page: 1,
    pageSize: 10,
    totalCents: 0,
  })
  vi.mocked(mockedApi.listCountries).mockResolvedValue([])
  vi.mocked(mockedApi.getCountryPack).mockRejectedValue(new Error('no pack'))
})

function sidebarOrdersButton() {
  const navigation = screen.getAllByRole('navigation')[0]
  return within(navigation).getByRole('button', { name: /Orders|الطلبات/ })
}

describe('unsaved order navigation guard', () => {
  it('shows the Meridien Core logo and split wordmark in the app shell', async () => {
    renderWithProviders(<App />)

    expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument()
    const sidebar = screen.getAllByRole('complementary')[0]
    expect(within(sidebar).getByTestId('brand-mark')).toBeInTheDocument()
    expect(within(sidebar).getByText('Meridien')).toBeInTheDocument()
    expect(within(sidebar).getByText('Core')).toBeInTheDocument()
  })

  it('uses the styled in-app confirmation dialog and navigates only when confirmed', async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)

    expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument()

    await user.click(sidebarOrdersButton())
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Discard this unsaved order?')).toBeInTheDocument()
    expect(
      within(dialog).getByText('Your changes to this order will be lost if you leave this page.'),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/orders/new')

    await user.click(sidebarOrdersButton())
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument()

    await user.click(sidebarOrdersButton())
    const secondDialog = await screen.findByRole('alertdialog')
    await user.click(within(secondDialog).getByRole('button', { name: 'Discard and leave' }))
    expect(await screen.findByRole('heading', { name: 'Orders' })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/orders')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('opens the dedicated Shipping workspace from the main navigation', async () => {
    window.history.replaceState(null, '', '#/dashboard')
    const user = userEvent.setup()
    renderWithProviders(<App />)

    const navigation = screen.getAllByRole('navigation')[0]
    await user.click(within(navigation).getByRole('button', { name: /Shipping/ }))

    expect(await screen.findByRole('heading', { name: 'Shipping' })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/shipping')
    await waitFor(() => {
      expect(mockedApi.listShippingQueue).toHaveBeenCalledWith({
        view: 'needs',
        query: '',
        page: 1,
        pageSize: 50,
      })
    })
  })

  it('localizes the confirmation dialog in Arabic with RTL direction', async () => {
    setLanguage('ar')
    try {
      const user = userEvent.setup()
      renderWithProviders(<App />)

      expect(await screen.findByRole('heading', { name: 'طلب جديد' })).toBeInTheDocument()
      await user.click(sidebarOrdersButton())
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText('تجاهل هذا الطلب غير المحفوظ؟')).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'مواصلة التحرير' })).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'تجاهل والمغادرة' })).toBeInTheDocument()
      expect(document.documentElement.dir).toBe('rtl')
    } finally {
      setLanguage('en')
    }
  })
})
