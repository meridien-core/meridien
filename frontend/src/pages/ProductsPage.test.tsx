import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import type { Product, Settings, StockMovement } from '../lib/types'
import { renderWithProviders } from '../test/utils'
import ProductsPage from './ProductsPage'

vi.mock('../lib/api', () => ({
  api: {
    listProducts: vi.fn(),
    getSettings: vi.fn(),
    updateProduct: vi.fn(),
    adjustVariantStock: vi.fn(),
    listStockMovements: vi.fn(),
    archiveProduct: vi.fn(),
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

const product: Product = {
  id: 'p1',
  name: 'Widget',
  description: 'A widget',
  isActive: true,
  options: [],
  variants: [
    {
      id: 'v1',
      productId: 'p1',
      label: '',
      options: {},
      sku: 'WIDGET-1',
      priceCents: 1500,
      stockQty: 7,
      isActive: true,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    },
  ],
  stockQty: 7,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

const variantsProduct: Product = {
  ...product,
  id: 'p2',
  name: 'Tee',
  options: [
    { key: 'color', name: 'Color', values: ['Red', 'Blue'] },
  ],
  variants: [
    {
      id: 'v-red',
      productId: 'p2',
      label: 'Red',
      options: { color: 'Red' },
      sku: 'TEE-RED',
      priceCents: 2000,
      stockQty: 3,
      isActive: true,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'v-blue',
      productId: 'p2',
      label: 'Blue',
      options: { color: 'Blue' },
      sku: 'TEE-BLUE',
      priceCents: 2200,
      stockQty: 0,
      isActive: true,
      sortOrder: 1,
      createdAt: '',
      updatedAt: '',
    },
  ],
  stockQty: 3,
}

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
  vi.mocked(mockedApi.listProducts).mockResolvedValue([product, variantsProduct])
  vi.mocked(mockedApi.updateProduct).mockImplementation(async (input) => ({
    ...product,
    name: input.name,
    description: input.description,
    variants: product.variants.map((v) => ({
      ...v,
      sku: input.variants[0]?.sku ?? v.sku,
      priceCents: input.variants[0]?.priceCents ?? v.priceCents,
      stockQty: input.variants[0]?.stockQty ?? v.stockQty,
    })),
  }))
  vi.mocked(mockedApi.adjustVariantStock).mockResolvedValue(product)
  vi.mocked(mockedApi.listStockMovements).mockResolvedValue(movements)
})

describe('ProductsPage stock editing', () => {
  it('submits the absolute stock quantity from Edit product and invalidates the ledger', async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithProviders(<ProductsPage />)
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    await screen.findByText('Widget')
    await user.click(screen.getByRole('button', { name: 'Edit Widget' }))
    const stock = screen.getByLabelText('Stock')
    await user.clear(stock)
    await user.type(stock, '9')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(mockedApi.updateProduct).toHaveBeenCalledWith({
        id: 'p1',
        name: 'Widget',
        description: 'A widget',
        isActive: true,
        options: [],
        variants: [
          {
            id: 'v1',
            options: {},
            sku: 'WIDGET-1',
            priceCents: 1500,
            stockQty: 9,
            isActive: true,
          },
        ],
      })
    })
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['stock-movements'] })
    })
  })

  it('rejects negative and non-whole stock values in Edit product', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProductsPage />)

    await screen.findByText('Widget')
    await user.click(screen.getByRole('button', { name: 'Edit Widget' }))
    const stock = screen.getByLabelText('Stock')
    await user.clear(stock)
    await user.type(stock, '-2')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(
      await screen.findByText('Stock must be a whole number of zero or more.'),
    ).toBeInTheDocument()

    await user.clear(stock)
    await user.type(stock, '1.5')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(
      await screen.findByText('Stock must be a whole number of zero or more.'),
    ).toBeInTheDocument()
    expect(mockedApi.updateProduct).not.toHaveBeenCalled()
  })

  it('expands multi-variant products to show read-only stock levels', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProductsPage />)

    await screen.findByText('Tee')
    await user.click(screen.getByRole('button', { name: 'Expand Tee' }))
    expect(screen.getAllByText(/TEE-BLUE/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Out of stock').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Adjust stock for Tee' })).not.toBeInTheDocument()
  })

  it('links across to the Inventory workspace when navigation is provided', async () => {
    const user = userEvent.setup()
    const onNavigate = vi.fn()
    renderWithProviders(<ProductsPage onNavigate={onNavigate} />)

    await screen.findByText('Widget')
    await user.click(screen.getByRole('button', { name: /Open inventory/i }))
    expect(onNavigate).toHaveBeenCalledWith('inventory')
  })
})
