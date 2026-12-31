import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { emptyLocation } from '../lib/address'
import type { Customer, Order, Product } from '../lib/types'
import { renderWithProviders } from '../test/utils'
import NewOrderPage from './NewOrderPage'

vi.mock('../lib/api', () => ({
  api: {
    listProducts: vi.fn(),
    listCustomers: vi.fn(),
    listAddressFields: vi.fn(),
    listCountries: vi.fn(),
    getCountryPack: vi.fn(),
    createCustomer: vi.fn(),
    placeOrder: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

const egypt = {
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

const egyptPack = {
  formatVersion: 1,
  code: 'EG',
  version: '1',
  names: { en: 'Egypt', ar: 'مصر' },
  labels: {
    admin1: { en: 'Governorate', ar: 'المحافظة' },
    admin2: { en: 'City', ar: 'المدينة' },
    area: { en: 'Area', ar: 'المنطقة' },
  },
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

const product: Product = {
  id: 'p1',
  name: 'Widget',
  description: 'A useful widget',
  isActive: true,
  options: [],
  variants: [
    {
      id: 'v1',
      productId: 'p1',
      label: '',
      options: {},
      sku: 'WID-1',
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

const existingCustomer: Customer = {
  id: 'c1',
  type: 'individual',
  name: 'Dana',
  phone: '555-0100',
  phone2: '',
  email: 'dana@example.com',
  notes: '',
  orderCount: 0,
  addresses: [],
  createdAt: '',
  updatedAt: '',
}

function placedOrder(customerId: string): Order {
  return {
    id: 'order-new',
    customerId,
    customerName: 'Customer',
    itemCount: 1,
    totalCents: 1000,
    deliveryFeeCents: 0,
    status: 'pending',
    paymentMethod: 'cod',
    paymentStatus: 'unpaid',
    paymentUpdatedAt: '',
    notes: '',
    items: [],
    deliveryAddress: null,
    createdAt: '',
    updatedAt: '',
  }
}

let customersState: Customer[] = []

beforeEach(() => {
  customersState = [existingCustomer]
  vi.mocked(mockedApi.listProducts).mockResolvedValue([product])
  vi.mocked(mockedApi.listCustomers).mockImplementation(async () => customersState)
  vi.mocked(mockedApi.listAddressFields).mockResolvedValue([])
  vi.mocked(mockedApi.listCountries).mockResolvedValue([egypt])
  vi.mocked(mockedApi.getCountryPack).mockResolvedValue(egyptPack)
  vi.mocked(mockedApi.createCustomer).mockImplementation(async (input) => {
    const saved: Customer = {
      id: 'c-new',
      type: input.type,
      name: input.name,
      phone: input.phone,
      phone2: input.phone2,
      email: input.email,
      notes: input.notes,
      orderCount: 0,
      addresses: [],
      createdAt: '',
      updatedAt: '',
    }
    customersState = [...customersState, saved]
    return saved
  })
  vi.mocked(mockedApi.placeOrder).mockResolvedValue(placedOrder('c-new'))
})

describe('NewOrderPage', () => {
  it('adds a customer inline, searches products and places the order on one page', async () => {
    const user = userEvent.setup()
    const onPlaced = vi.fn()
    renderWithProviders(
      <NewOrderPage currency="USD" onBack={() => {}} onPlaced={onPlaced} />,
    )

    await screen.findByRole('heading', { name: /New order/i })

    await user.click(screen.getByRole('button', { name: /^New customer$/i }))
    await user.type(screen.getByLabelText(/Full name/), 'Layla Hassan')
    await user.type(screen.getByLabelText(/^Phone$/), '555-0101')
    await user.type(screen.getByLabelText(/Second phone/), '555-0102')
    await user.type(screen.getByLabelText(/^Email$/), 'layla@example.com')
    await user.type(screen.getByLabelText(/^Notes$/), 'Call before delivery')
    await user.click(screen.getByRole('button', { name: 'Add and select customer' }))

    await waitFor(() => {
      expect(mockedApi.createCustomer).toHaveBeenCalledWith({
        type: 'individual',
        name: 'Layla Hassan',
        phone: '555-0101',
        phone2: '555-0102',
        email: 'layla@example.com',
        notes: 'Call before delivery',
        addresses: [],
      })
    })
    await waitFor(() => {
      expect(screen.getAllByText('Layla Hassan').length).toBeGreaterThan(0)
    })

    const productSearch = screen.getByLabelText('Search products for line 1')
    await user.click(productSearch)
    await user.type(productSearch, 'wid')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    expect(screen.getAllByText('$10.00').length).toBeGreaterThan(0)

    await user.click(screen.getAllByRole('button', { name: 'Place order' })[0])

    await waitFor(() => {
      expect(mockedApi.placeOrder).toHaveBeenCalledWith({
        customerId: 'c-new',
        notes: '',
        paymentMethod: 'cod',
        paymentStatus: 'unpaid',
        lines: [{ sku: 'WID-1', quantity: 1 }],
        deliveryAddress: null,
        deliveryFeeCents: 0,
      })
    })
    expect(onPlaced).toHaveBeenCalledWith('order-new')
  })

  it('pre-fills the workspace default delivery fee once an address is added', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <NewOrderPage
        currency="EGP"
        defaultDeliveryFeeCents={3250}
        onBack={() => {}}
        onPlaced={() => {}}
      />,
    )
    await screen.findByRole('heading', { name: /New order/i })

    await user.click(screen.getByRole('button', { name: /New address/i }))
    await user.click(await screen.findByLabelText(/Governorate/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.click(screen.getByLabelText(/City/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.type(screen.getByLabelText(/Address line 1/), '5 Nile St')

    const fee = await screen.findByLabelText('Delivery fee (EGP)')
    expect(fee).toHaveValue('32.50')
  })

  it('offers only free/fixed customer-facing delivery fees with no carrier setup', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <NewOrderPage
        currency="EGP"
        defaultDeliveryFeeCents={3250}
        onBack={() => {}}
        onPlaced={() => {}}
      />,
    )
    await screen.findByRole('heading', { name: /New order/i })
    expect(screen.queryByText('Standard')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Shipping company/i)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /New address/i }))
    await user.click(await screen.findByLabelText(/Governorate/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.click(screen.getByLabelText(/City/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.type(screen.getByLabelText(/Address line 1/), '5 Nile St')

    expect(await screen.findByLabelText('Delivery fee (EGP)')).toHaveValue('32.50')
    expect(screen.getByRole('button', { name: 'Add fee' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByLabelText('Search products for line 1'))
    await user.type(screen.getByLabelText('Search products for line 1'), 'wid')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    await user.click(screen.getAllByRole('button', { name: 'Place order' })[0])

    await waitFor(() => {
      expect(mockedApi.placeOrder).toHaveBeenCalledWith({
        customerId: '',
        notes: '',
        paymentMethod: 'cod',
        paymentStatus: 'unpaid',
        lines: [{ sku: 'WID-1', quantity: 1 }],
        deliveryAddress: {
          addressId: '',
          label: '',
          line1: '5 Nile St',
          line2: '',
          location: {
            ...emptyLocation('EG'),
            countryName: 'Egypt',
            countryNameAr: 'مصر',
            governorateId: 'EG-C',
            governorateName: 'Cairo',
            governorateNameAr: 'القاهرة',
            cityId: 'EG-C-city',
            cityName: 'Cairo',
            cityNameAr: 'القاهرة',
            postalCode: '',
          },
          attributes: {},
        },
        deliveryFeeCents: 3250,
        shippingMethod: 'fixed',
      })
    })
  })

  it('submits a free delivery fee without carrier fields', async () => {
    const user = userEvent.setup()
    mockedApi.placeOrder.mockClear()
    renderWithProviders(
      <NewOrderPage currency="EGP" onBack={() => {}} onPlaced={() => {}} />,
    )
    await screen.findByRole('heading', { name: /New order/i })

    await user.click(screen.getByRole('button', { name: /New address/i }))
    await user.click(await screen.findByLabelText(/Governorate/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.click(screen.getByLabelText(/City/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.type(screen.getByLabelText(/Address line 1/), '5 Nile St')

    await user.click(screen.getByRole('button', { name: 'Free' }))
    await user.click(screen.getByLabelText('Search products for line 1'))
    await user.type(screen.getByLabelText('Search products for line 1'), 'wid')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    await user.click(screen.getAllByRole('button', { name: 'Place order' })[0])

    await waitFor(() => {
      const payload = mockedApi.placeOrder.mock.calls.at(-1)?.[0]
      expect(payload).toMatchObject({
        customerId: '',
        lines: [{ sku: 'WID-1', quantity: 1 }],
        deliveryFeeCents: 0,
      })
      expect(payload).not.toHaveProperty('shippingMethod')
      expect(payload).not.toHaveProperty('shippingProviderCode')
    })
  })

  it('searches an existing customer and submits a new geographic delivery address', async () => {
    const user = userEvent.setup()
    const onPlaced = vi.fn()
    renderWithProviders(
      <NewOrderPage currency="USD" onBack={() => {}} onPlaced={onPlaced} />,
    )
    await screen.findByRole('heading', { name: /New order/i })

    const customerSearch = screen.getByLabelText('Search customers')
    await user.click(customerSearch)
    await user.type(customerSearch, '555')
    await user.click(await screen.findByRole('option', { name: /Dana/ }))
    expect(screen.getByText('Dana')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /New address/i }))
    await user.click(await screen.findByLabelText(/Governorate/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.click(screen.getByLabelText(/City/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.type(screen.getByLabelText(/Address line 1/), '5 Nile St')
    await user.type(screen.getByLabelText(/Postal code/), '11511')

    const productSearch = screen.getByLabelText('Search products for line 1')
    await user.click(productSearch)
    await user.type(productSearch, 'WID')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))

    await user.click(screen.getAllByRole('button', { name: 'Place order' })[0])

    await waitFor(() => {
      expect(mockedApi.placeOrder).toHaveBeenCalledWith({
        customerId: 'c1',
        notes: '',
        paymentMethod: 'cod',
        paymentStatus: 'unpaid',
        lines: [{ sku: 'WID-1', quantity: 1 }],
        deliveryAddress: {
          addressId: '',
          label: '',
          line1: '5 Nile St',
          line2: '',
          location: {
            ...emptyLocation('EG'),
            countryName: 'Egypt',
            countryNameAr: 'مصر',
            governorateId: 'EG-C',
            governorateName: 'Cairo',
            governorateNameAr: 'القاهرة',
            cityId: 'EG-C-city',
            cityName: 'Cairo',
            cityNameAr: 'القاهرة',
            postalCode: '11511',
          },
          attributes: {},
        },
        deliveryFeeCents: 0,
      })
    })
  })

  it('places non-COD orders as paid with the selected payment method', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <NewOrderPage currency="EGP" onBack={() => {}} onPlaced={() => {}} />,
    )
    await screen.findByRole('heading', { name: /New order/i })

    const productSearch = await screen.findByLabelText('Search products for line 1')
    await user.click(productSearch)
    await user.type(productSearch, 'wid')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))

    await user.click(screen.getByLabelText('Payment method'))
    await user.click(await screen.findByRole('option', { name: 'Cash' }))
    expect(screen.getByText('Paid')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Place order' })[0])

    await waitFor(() => {
      expect(mockedApi.placeOrder).toHaveBeenCalledWith({
        customerId: '',
        notes: '',
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        lines: [{ sku: 'WID-1', quantity: 1 }],
        deliveryAddress: null,
        deliveryFeeCents: 0,
      })
    })
  })
})
