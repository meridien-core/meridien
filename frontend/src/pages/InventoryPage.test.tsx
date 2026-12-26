import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import type { InventoryItem, Settings, StockMovement } from '../lib/types'
import { renderWithProviders } from '../test/utils'
import InventoryPage from './InventoryPage'

vi.mock('../lib/api', () => ({
  api: {
    listInventory: vi.fn(),
    getSettings: vi.fn(),
    adjustVariantStock: vi.fn(),
    listStockMovements: vi.fn(),
    searchStockMovements: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

const settings: Settings = {
  businessName: 'Meridien Goods',
  currency: 'USD',
  lowStockThreshold: 5,
  businessPhone: '',
  businessEmail: '',
  businessAddress: '',
  taxRegistrationNumber: '',
  defaultDeliveryFeeCents: 0,
}

const items: InventoryItem[] = [
  {
    variantId: 'v1',
    productId: 'p1',
    productName: 'Widget',
    variantLabel: '',
    sku: 'WIDGET-1',
    priceCents: 1500,
    stockQty: 7,
    ledgerQty: 7,
    reconciled: true,
    productActive: true,
    variantActive: true,
    updatedAt: '2026-01-02T10:00:00Z',
  },
  {
    variantId: 'v-red',
    productId: 'p2',
    productName: 'Tee',
    variantLabel: 'Red',
    sku: 'TEE-RED',
    priceCents: 2000,
    stockQty: 3,
    ledgerQty: 3,
    reconciled: true,
    productActive: true,
    variantActive: true,
    updatedAt: '2026-01-02T10:00:00Z',
  },
  {
    variantId: 'v-blue',
    productId: 'p2',
    productName: 'Tee',
    variantLabel: 'Blue',
    sku: 'TEE-BLUE',
    priceCents: 2200,
    stockQty: 0,
    ledgerQty: 0,
    reconciled: true,
    productActive: true,
    variantActive: true,
    updatedAt: '2026-01-02T10:00:00Z',
  },
  {
    variantId: 'v-drift',
    productId: 'p3',
    productName: 'Cap',
    variantLabel: '',
    sku: 'CAP-1',
    priceCents: 900,
    stockQty: 2,
    ledgerQty: 1,
    reconciled: false,
    productActive: true,
    variantActive: true,
    updatedAt: '2026-01-02T10:00:00Z',
  },
]

const movements: StockMovement[] = [
  {
    id: 'm2',
    variantId: 'v1',
    productId: 'p1',
    productName: 'Widget',
    variantLabel: '',
    sku: 'WIDGET-1',
    previousStock: 4,
    delta: 3,
    newStock: 7,
    source: 'manual_adjust',
    reason: 'Restock',
    note: 'Supplier delivery #104',
    orderId: '',
    createdAt: '2026-01-02T10:00:00Z',
  },
  {
    id: 'm1',
    variantId: 'v1',
    productId: 'p1',
    productName: 'Widget',
    variantLabel: '',
    sku: 'WIDGET-1',
    previousStock: 0,
    delta: 4,
    newStock: 4,
    source: 'opening',
    reason: 'Opening stock',
    note: '',
    orderId: '',
    createdAt: '2026-01-01T10:00:00Z',
  },
]

beforeEach(() => {
  vi.mocked(mockedApi.getSettings).mockResolvedValue(settings)
  vi.mocked(mockedApi.listInventory).mockImplementation(async (query = '') => {
    const term = query.trim().toLowerCase()
    if (!term) return items
    return items.filter(
      (item) =>
        item.productName.toLowerCase().includes(term) ||
        item.variantLabel.toLowerCase().includes(term) ||
        item.sku.toLowerCase().includes(term),
    )
  })
  vi.mocked(mockedApi.adjustVariantStock).mockResolvedValue({} as never)
  vi.mocked(mockedApi.listStockMovements).mockResolvedValue(movements)
  vi.mocked(mockedApi.searchStockMovements).mockResolvedValue(movements)
})

describe('InventoryPage', () => {
  it('shows live stock levels, reconciliation and low-stock filtering', async () => {
    const user = userEvent.setup()
    renderWithProviders(<InventoryPage />)

    expect(await screen.findByText('Widget')).toBeInTheDocument()
    expect(screen.getByText('3 / 4')).toBeInTheDocument()
    expect(screen.getByText('Drift · 1')).toBeInTheDocument()
    expect(screen.getAllByText('Out of stock').length).toBeGreaterThan(0)

    await user.click(screen.getByRole('checkbox', { name: 'Low stock only' }))
    expect(screen.queryByText('Widget')).not.toBeInTheDocument()
    expect(screen.getByText('Cap')).toBeInTheDocument()
    expect(screen.getAllByText('Tee').length).toBeGreaterThan(0)
  })

  it('searches stock levels through the inventory API', async () => {
    const user = userEvent.setup()
    renderWithProviders(<InventoryPage />)

    await screen.findByText('Widget')
    await user.type(screen.getByLabelText('Search stock levels'), 'tee')

    await waitFor(() => {
      expect(mockedApi.listInventory).toHaveBeenCalledWith('tee', false)
    })
    expect(await screen.findByText('TEE-RED')).toBeInTheDocument()
    expect(screen.queryByText('WIDGET-1')).not.toBeInTheDocument()
  })

  it('adjusts stock with delta, reason and note, and blocks going below zero', async () => {
    const user = userEvent.setup()
    renderWithProviders(<InventoryPage />)

    await screen.findByText('Widget')
    await user.click(screen.getByRole('button', { name: 'Adjust stock for Widget' }))

    const delta = screen.getByLabelText('Stock change')
    await user.clear(delta)
    await user.type(delta, '-8')
    await user.click(screen.getByRole('button', { name: 'Apply change' }))
    expect(
      await screen.findByText('Stock cannot go below zero. Current stock is 7.'),
    ).toBeInTheDocument()
    expect(mockedApi.adjustVariantStock).not.toHaveBeenCalled()

    await user.clear(delta)
    await user.type(delta, '3')
    await user.type(screen.getByLabelText('Note'), 'Supplier delivery #104')
    await user.click(screen.getByRole('button', { name: 'Apply change' }))

    await waitFor(() => {
      expect(mockedApi.adjustVariantStock).toHaveBeenCalledWith(
        'v1',
        3,
        'Restock',
        'Supplier delivery #104',
      )
    })
    expect(await screen.findByText('Stock adjusted')).toBeInTheDocument()
  })

  it('opens variant-specific stock history', async () => {
    const user = userEvent.setup()
    renderWithProviders(<InventoryPage />)

    await screen.findByText('Widget')
    await user.click(screen.getByRole('button', { name: 'Stock history for WIDGET-1' }))

    await waitFor(() => {
      expect(mockedApi.listStockMovements).toHaveBeenCalledWith('v1', 200)
    })
    expect(await screen.findByText('Widget · WIDGET-1')).toBeInTheDocument()
    expect(screen.getByText('+3')).toBeInTheDocument()
    expect(screen.getByText('4 → 7 in stock')).toBeInTheDocument()
    expect(screen.getByText('Supplier delivery #104')).toBeInTheDocument()
  })

  it('searches and filters the movement history ledger', async () => {
    const user = userEvent.setup()
    renderWithProviders(<InventoryPage />)

    await screen.findByText('Widget')
    await user.click(screen.getByRole('tab', { name: /Movement history/i }))

    await waitFor(() => {
      expect(mockedApi.searchStockMovements).toHaveBeenCalledWith({
        query: '',
        source: '',
        limit: 300,
      })
    })
    expect(await screen.findByText('4 → 7 in stock')).toBeInTheDocument()
    expect(screen.getByText('Opening stock')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Search movement history'), 'restock')
    await waitFor(() => {
      expect(mockedApi.searchStockMovements).toHaveBeenCalledWith({
        query: 'restock',
        source: '',
        limit: 300,
      })
    })
  })

  it('links back to the catalog', async () => {
    const user = userEvent.setup()
    const onNavigate = vi.fn()
    renderWithProviders(<InventoryPage onNavigate={onNavigate} />)

    await screen.findByText('Widget')
    await user.click(screen.getByRole('button', { name: /View catalog/i }))
    expect(onNavigate).toHaveBeenCalledWith('products')
  })
})
