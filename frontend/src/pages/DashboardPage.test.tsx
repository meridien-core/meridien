import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { setLanguage } from '../lib/i18n'
import type { Overview, RevenuePoint, Settings } from '../lib/types'
import { renderWithProviders } from '../test/utils'
import DashboardPage from './DashboardPage'

vi.mock('../lib/api', () => ({
  api: {
    getSettings: vi.fn(),
    getOverview: vi.fn(),
    getRevenueSeries: vi.fn(),
    getLowStock: vi.fn(),
    listOrders: vi.fn(),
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

const overview: Overview = {
  grossSalesCents: 3500,
  unsettledCodCents: 2500,
  carrierCostCents: 1100,
  totalOrders: 4,
  pendingOrders: 1,
  processingOrders: 0,
  shippedOrders: 0,
  deliveredOrders: 1,
  completedOrders: 1,
  cancelledOrders: 1,
  returnedOrders: 0,
  totalProducts: 2,
  totalCustomers: 1,
  lowStockCount: 0,
  lowStockThreshold: 5,
}

const series: RevenuePoint[] = [
  { date: '2026-01-01', grossSalesCents: 3500, orderCount: 2 },
]

beforeEach(() => {
  window.localStorage.clear()
  setLanguage('en')
  vi.mocked(mockedApi.getSettings).mockResolvedValue(settings)
  vi.mocked(mockedApi.getOverview).mockResolvedValue(overview)
  vi.mocked(mockedApi.getRevenueSeries).mockResolvedValue(series)
  vi.mocked(mockedApi.getLowStock).mockResolvedValue([])
  vi.mocked(mockedApi.listOrders).mockResolvedValue({ orders: [], total: 0 })
})

describe('DashboardPage split sales metrics', () => {
  it('shows gross sales, unsettled COD and carrier costs separately', async () => {
    renderWithProviders(<DashboardPage onNavigate={() => {}} />)

    expect(await screen.findByText('Unsettled COD')).toBeInTheDocument()
    expect(screen.getAllByText('Gross sales').length).toBeGreaterThan(0)
    expect(screen.getByText('Carrier costs')).toBeInTheDocument()
    expect(screen.getByText(/35\.00/)).toBeInTheDocument()
    expect(screen.getByText(/25\.00/)).toBeInTheDocument()
    expect(screen.getByText(/11\.00/)).toBeInTheDocument()
    expect(screen.queryByText('Total revenue')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
  })
})
