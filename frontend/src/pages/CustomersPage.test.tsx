import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { emptyLocation } from '../lib/address'
import type { AddressInput, CountryPack, CountrySummary, Customer } from '../lib/types'
import { renderWithProviders } from '../test/utils'
import CustomersPage from './CustomersPage'

vi.mock('../lib/api', () => ({
  api: {
    listCustomers: vi.fn(),
    listAddressFields: vi.fn(),
    listOrdersByCustomer: vi.fn(),
    listCountries: vi.fn(),
    getCountryPack: vi.fn(),
    createCustomer: vi.fn(),
    updateCustomer: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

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
      id: 'a1',
      customerId: 'c1',
      label: 'Home',
      line1: '1 Home St',
      line2: '',
      location: emptyLocation(),
      isDefault: true,
      attributes: {},
      createdAt: '',
      updatedAt: '',
    },
  ],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

let customersState: Customer[] = []

function addressesFor(customerId: string, input: AddressInput[]) {
  return input.map((address, index) => ({
    id: address.id ?? `new-${index}`,
    customerId,
    label: address.label,
    line1: address.line1,
    line2: address.line2,
    location: address.location,
    isDefault: address.isDefault,
    attributes: address.attributes,
    createdAt: '',
    updatedAt: '',
  }))
}

beforeEach(() => {
  customersState = [customer]
  vi.mocked(mockedApi.listCustomers).mockImplementation(async () => customersState)
  vi.mocked(mockedApi.listAddressFields).mockResolvedValue([])
  vi.mocked(mockedApi.listCountries).mockResolvedValue([egypt])
  vi.mocked(mockedApi.getCountryPack).mockResolvedValue(egyptPack)
  vi.mocked(mockedApi.updateCustomer).mockImplementation(async (input) => {
    const existing = customersState.find((entry) => entry.id === input.id) ?? customer
    const saved: Customer = {
      ...existing,
      type: input.type,
      name: input.name,
      phone: input.phone,
      phone2: input.phone2,
      email: input.email,
      notes: input.notes,
      addresses: addressesFor(input.id, input.addresses),
    }
    customersState = customersState.map((entry) => (entry.id === saved.id ? saved : entry))
    return saved
  })
  vi.mocked(mockedApi.createCustomer).mockImplementation(async (input) => {
    const saved: Customer = {
      ...customer,
      id: 'c-new',
      type: input.type,
      name: input.name,
      phone: input.phone,
      phone2: input.phone2,
      email: input.email,
      notes: input.notes,
      addresses: addressesFor('c-new', input.addresses),
    }
    customersState = [...customersState, saved].sort((a, b) => a.name.localeCompare(b.name))
    return saved
  })
})

describe('CustomersPage form cache handling', () => {
  it('saves edited customer addresses, trims values and updates the customers cache immediately', async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithProviders(<CustomersPage />)
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    await screen.findByText('Dana')
    await user.click(screen.getByRole('button', { name: 'Edit Dana' }))

    const name = screen.getByLabelText(/Full name/)
    await user.clear(name)
    await user.type(name, ' Dana Updated ')
    const line1 = screen.getByLabelText(/Address line 1/)
    await user.clear(line1)
    await user.type(line1, ' 9 New Ave ')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(mockedApi.updateCustomer).toHaveBeenCalledWith({
        id: 'c1',
        type: 'individual',
        name: 'Dana Updated',
        phone: '',
        phone2: '',
        email: '',
        notes: '',
        addresses: [
          {
            id: 'a1',
            label: 'Home',
            line1: '9 New Ave',
            line2: '',
            location: emptyLocation(),
            isDefault: true,
            attributes: {},
          },
        ],
      })
    })
    await waitFor(() => {
      expect(queryClient.getQueryData<Customer[]>(['customers', ''])?.[0]?.name).toBe(
        'Dana Updated',
      )
    })
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['customers'] })
    })
  })

  it('requires address line 1 before saving a customer address', async () => {
    const user = userEvent.setup()
    renderWithProviders(<CustomersPage />)

    await screen.findByText('Dana')
    await user.click(screen.getByRole('button', { name: 'Edit Dana' }))
    const line1 = screen.getByLabelText(/Address line 1/)
    await user.clear(line1)
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(
      await screen.findByText('Every address needs an address line 1, or remove the empty address.'),
    ).toBeInTheDocument()
    expect(mockedApi.updateCustomer).not.toHaveBeenCalled()
  })

  it('adds a new customer with a default address into the cached customer list', async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithProviders(<CustomersPage />)

    await screen.findByText('Dana')
    await user.click(screen.getAllByRole('button', { name: 'Add customer' })[0])
    await user.type(screen.getByLabelText(/Full name/), 'New Person')
    await user.click(screen.getByRole('button', { name: /Add address/ }))
    await user.click(await screen.findByLabelText(/Governorate/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.click(screen.getByLabelText(/City/))
    await user.click(await screen.findByRole('option', { name: 'Cairo' }))
    await user.type(screen.getByLabelText(/Address line 1/), ' 7 Fresh St ')
    await user.click(screen.getByRole('button', { name: 'Add customer' }))

    await waitFor(() => {
      expect(mockedApi.createCustomer).toHaveBeenCalledWith({
        type: 'individual',
        name: 'New Person',
        phone: '',
        phone2: '',
        email: '',
        notes: '',
        addresses: [
          {
            label: '',
            line1: '7 Fresh St',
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
            },
            isDefault: true,
            attributes: {},
          },
        ],
      })
    })
    await waitFor(() => {
      const cached = queryClient.getQueryData<Customer[]>(['customers', ''])
      expect(cached?.map((entry) => entry.name)).toEqual(['Dana', 'New Person'])
    })
  })
})
