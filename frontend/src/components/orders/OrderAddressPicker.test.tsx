import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { api } from '../../lib/api'
import type {
  AddressFieldDefinition,
  AddressLocation,
  CountryPack,
  CountrySummary,
  Customer,
  OrderAddress,
} from '../../lib/types'
import { emptyLocation } from '../../lib/address'
import { renderWithProviders } from '../../test/utils'
import {
  OrderAddressPicker,
  emptyNewAddressSelection,
  selectionFromOrderAddress,
  selectionToInput,
  validateOrderAddressSelection,
  type OrderAddressSelection,
} from './OrderAddressPicker'

vi.mock('../../lib/api', () => ({
  api: {
    listCountries: vi.fn(),
    getCountryPack: vi.fn(),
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
  areas: 1,
  updatedAt: '',
}

const pack: CountryPack = {
  formatVersion: 1,
  code: 'EG',
  version: '1',
  names: { en: 'Egypt', ar: 'مصر' },
  labels: {
    admin1: { en: 'Governorate', ar: 'المحافظة' },
    admin2: { en: 'City / Markaz', ar: 'المدينة / المركز' },
    area: { en: 'Area / District', ar: 'المنطقة / الحي' },
  },
  source: '',
  attribution: '',
  regions: [
    {
      id: 'EG-C',
      names: { en: 'Cairo', ar: 'القاهرة' },
      cities: [
        {
          id: 'EG-C-new-cairo',
          names: { en: 'New Cairo', ar: 'القاهرة الجديدة' },
          areas: [{ id: 'EG-C-nc-1', names: { en: 'Fifth Settlement', ar: 'التجمع الخامس' } }],
        },
      ],
    },
  ],
}

const cairoLocation: AddressLocation = {
  ...emptyLocation('EG'),
  countryName: 'Egypt',
  countryNameAr: 'مصر',
  governorateId: 'EG-C',
  governorateName: 'Cairo',
  governorateNameAr: 'القاهرة',
  cityId: 'EG-C-new-cairo',
  cityName: 'New Cairo',
  cityNameAr: 'القاهرة الجديدة',
  areaId: 'EG-C-nc-1',
  areaName: 'Fifth Settlement',
  areaNameAr: 'التجمع الخامس',
}

const fields: AddressFieldDefinition[] = [
  {
    id: 'building',
    name: 'Building',
    fieldType: 'text',
    required: true,
    enabled: true,
    sortOrder: 0,
    options: [],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'disabled',
    name: 'Hidden',
    fieldType: 'text',
    required: false,
    enabled: false,
    sortOrder: 1,
    options: [],
    createdAt: '',
    updatedAt: '',
  },
]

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
      id: 'a-home',
      customerId: 'c1',
      label: 'Home',
      line1: '1 Home St',
      line2: '',
      location: { ...cairoLocation, areaId: '', areaName: '', areaNameAr: '' },
      isDefault: true,
      attributes: { building: 'B2' },
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'a-shop',
      customerId: 'c1',
      label: 'Shop',
      line1: '2 Shop St',
      line2: 'Floor 2',
      location: emptyLocation(),
      isDefault: false,
      attributes: {},
      createdAt: '',
      updatedAt: '',
    },
  ],
  createdAt: '',
  updatedAt: '',
}

function PickerHarness({
  initial = { mode: 'none' },
  currentCustomer = customer,
  onChangeSpy,
}: {
  initial?: OrderAddressSelection
  currentCustomer?: Customer | null
  onChangeSpy?: (next: OrderAddressSelection) => void
}) {
  const [value, setValue] = useState<OrderAddressSelection>(initial)
  return (
    <OrderAddressPicker
      customer={currentCustomer}
      value={value}
      fields={fields}
      onChange={(next) => {
        setValue(next)
        onChangeSpy?.(next)
      }}
    />
  )
}

beforeEach(() => {
  vi.mocked(mockedApi.listCountries).mockResolvedValue([egypt])
  vi.mocked(mockedApi.getCountryPack).mockResolvedValue(pack)
})

describe('OrderAddressPicker', () => {
  it('switches between saved and new address modes with controlled selection', async () => {
    const user = userEvent.setup()
    const spy = vi.fn()
    renderWithProviders(<PickerHarness onChangeSpy={spy} />)

    await user.click(screen.getByRole('button', { name: /Saved address/i }))
    expect(spy).toHaveBeenLastCalledWith({ mode: 'saved', addressId: 'a-home' })
    expect(screen.getByRole('button', { name: /Home/ })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: /Shop/ }))
    expect(spy).toHaveBeenLastCalledWith({ mode: 'saved', addressId: 'a-shop' })

    await user.click(screen.getByRole('button', { name: /New address/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'new' }))
    expect(screen.getByLabelText(/Address line 1/)).toHaveValue('')
  })

  it('shows saved address summaries with built-in geographic names', async () => {
    const user = userEvent.setup()
    renderWithProviders(<PickerHarness />)
    await user.click(screen.getByRole('button', { name: /Saved address/i }))
    await screen.findByText('New Cairo, Cairo, Egypt')
  })

  it('requires country, governorate and city for new addresses and saves customer addresses to profile', async () => {
    const user = userEvent.setup()
    renderWithProviders(<PickerHarness />)
    await user.click(screen.getByRole('button', { name: /New address/i }))
    expect(
      screen.getByText(/saved to the customer’s profile.*snapshotted on this order/i),
    ).toBeInTheDocument()

    await user.type(screen.getByLabelText(/Address line 1/), '5 New Rd')
    expect(
      validateOrderAddressSelection(
        {
          mode: 'new',
          label: '',
          line1: '5 New Rd',
          line2: '',
          location: { ...emptyLocation('EG') },
          attributes: {},
        },
        [],
      ),
    ).toBe('Select a governorate / region for the delivery address.')
  })

  it('saves snapshot-only copy for walk-in and hides saved mode', async () => {
    renderWithProviders(
      <PickerHarness
        currentCustomer={null}
        initial={{
          mode: 'new',
          label: '',
          line1: '',
          line2: '',
          location: emptyLocation('EG'),
          attributes: {},
        }}
      />,
    )
    expect(
      screen.getByText(/This address is saved as a snapshot on this walk-in order only/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Saved address/i })).not.toBeInTheDocument()
  })
})

describe('order address helpers', () => {
  it('validates geographic fields, line 1 and required custom fields', () => {
    expect(validateOrderAddressSelection({ mode: 'none' }, fields)).toBeNull()
    expect(
      validateOrderAddressSelection(
        {
          mode: 'new',
          label: '',
          line1: '',
          line2: '',
          location: { ...emptyLocation(), countryCode: '' },
          attributes: {},
        },
        fields,
      ),
    ).toBe('Select a country for the delivery address.')
    expect(
      validateOrderAddressSelection(
        {
          mode: 'new',
          label: '',
          line1: '5 New Rd',
          line2: '',
          location: { ...emptyLocation('EG'), governorateId: 'EG-C' },
          attributes: {},
        },
        fields,
      ),
    ).toBe('Select a city for the delivery address.')
    expect(
      validateOrderAddressSelection(
        { mode: 'new', label: '', line1: '   ', line2: '', location: cairoLocation, attributes: {} },
        fields,
      ),
    ).toBe('Delivery address line 1 is required.')
    expect(
      validateOrderAddressSelection(
        { mode: 'new', label: '', line1: '5 New Rd', line2: '', location: cairoLocation, attributes: {} },
        fields,
      ),
    ).toBe('“Building” is required for the delivery address.')
    expect(
      validateOrderAddressSelection(
        {
          mode: 'new',
          label: '',
          line1: '5 New Rd',
          line2: '',
          location: cairoLocation,
          attributes: { building: 'B2' },
        },
        fields,
      ),
    ).toBeNull()
  })

  it('converts selections into API payloads including location', () => {
    expect(selectionToInput({ mode: 'none' })).toBeNull()
    expect(selectionToInput({ mode: 'saved', addressId: 'a1' })).toEqual({
      addressId: 'a1',
      label: '',
      line1: '',
      line2: '',
      location: emptyLocation(),
      attributes: {},
    })
    expect(
      selectionToInput({
        mode: 'new',
        label: ' Home ',
        line1: ' 10 Main St ',
        line2: ' Apt 2 ',
        location: cairoLocation,
        attributes: { building: 'B2' },
      }),
    ).toEqual({
      addressId: '',
      label: 'Home',
      line1: '10 Main St',
      line2: 'Apt 2',
      location: cairoLocation,
      attributes: { building: 'B2' },
    })
  })

  it('turns snapshots into editable drafts and ignores removed custom fields', () => {
    const snapshot: OrderAddress = {
      label: 'Home',
      line1: '1 Home St',
      line2: '',
      location: cairoLocation,
      attributes: [
        { fieldId: 'building', name: 'Building', value: 'B2' },
        { fieldId: 'removed', name: 'Old', value: 'Value' },
      ],
    }
    expect(selectionFromOrderAddress(snapshot, fields)).toEqual({
      mode: 'new',
      label: 'Home',
      line1: '1 Home St',
      line2: '',
      location: cairoLocation,
      attributes: { building: 'B2' },
    })
    expect(selectionFromOrderAddress(null, fields)).toEqual({ mode: 'none' })
  })
})
