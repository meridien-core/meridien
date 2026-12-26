import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AddressFieldDefinition, Customer } from '../../lib/types'
import {
  OrderAddressPicker,
  emptyNewAddressSelection,
  selectionFromOrderAddress,
  selectionToInput,
  validateOrderAddressSelection,
  type OrderAddressSelection,
} from './OrderAddressPicker'

const fields: AddressFieldDefinition[] = [
  {
    id: 'city',
    name: 'City',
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
      isDefault: true,
      attributes: { city: 'Cairo' },
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'a-shop',
      customerId: 'c1',
      label: 'Shop',
      line1: '2 Shop St',
      line2: 'Floor 2',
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

describe('OrderAddressPicker', () => {
  it('switches between saved and new address modes with controlled selection', async () => {
    const user = userEvent.setup()
    const spy = vi.fn()
    render(<PickerHarness onChangeSpy={spy} />)

    await user.click(screen.getByRole('button', { name: /Saved address/i }))

    expect(spy).toHaveBeenLastCalledWith({ mode: 'saved', addressId: 'a-home' })
    expect(screen.getByRole('button', { name: /Home/ })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: /Shop/ }))
    expect(spy).toHaveBeenLastCalledWith({ mode: 'saved', addressId: 'a-shop' })

    await user.click(screen.getByRole('button', { name: /New address/i }))
    expect(spy).toHaveBeenLastCalledWith(emptyNewAddressSelection())
    expect(screen.getByLabelText(/Address line 1/)).toHaveValue('')
  })

  it('saves new customer addresses to the profile while walk-in keeps snapshot-only copy', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PickerHarness />)
    await user.click(screen.getByRole('button', { name: /New address/i }))
    expect(
      screen.getByText(/saved to the customer’s profile.*snapshotted on this order/i),
    ).toBeInTheDocument()
    unmount()

    render(
      <PickerHarness
        currentCustomer={null}
        initial={{ mode: 'new', label: '', line1: '', line2: '', attributes: {} }}
      />,
    )
    expect(
      screen.getByText(/snapshot on this walk-in order only\. Select a customer/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Saved address/i })).not.toBeInTheDocument()
  })

  it('updates new address fields including enabled custom fields only', async () => {
    const user = userEvent.setup()
    const spy = vi.fn()
    render(
      <PickerHarness
        initial={{ mode: 'new', label: '', line1: '', line2: '', attributes: {} }}
        onChangeSpy={spy}
      />,
    )

    await user.type(screen.getByLabelText(/Address line 1/), '5 New Rd')
    await user.type(screen.getByLabelText(/City/), 'Luxor')
    expect(screen.getByLabelText(/Address line 1/)).toHaveValue('5 New Rd')
    expect(screen.getByLabelText(/City/)).toHaveValue('Luxor')
    expect(screen.queryByLabelText(/Hidden/)).not.toBeInTheDocument()
    expect(spy).toHaveBeenLastCalledWith({
      mode: 'new',
      label: '',
      line1: '5 New Rd',
      line2: '',
      attributes: { city: 'Luxor' },
    })
  })
})

describe('order address helpers', () => {
  it('validates required line 1 and required custom fields', () => {
    expect(validateOrderAddressSelection({ mode: 'none' }, fields)).toBeNull()
    expect(
      validateOrderAddressSelection(
        { mode: 'new', label: '', line1: '   ', line2: '', attributes: {} },
        fields,
      ),
    ).toBe('Delivery address line 1 is required.')
    expect(
      validateOrderAddressSelection(
        { mode: 'new', label: '', line1: '5 New Rd', line2: '', attributes: {} },
        fields,
      ),
    ).toBe('“City” is required for the delivery address.')
    expect(
      validateOrderAddressSelection(
        { mode: 'new', label: '', line1: '5 New Rd', line2: '', attributes: { city: ' Cairo ' } },
        fields,
      ),
    ).toBeNull()
  })

  it('converts selections into API payloads without sending address ID for new addresses', () => {
    expect(selectionToInput({ mode: 'none' })).toBeNull()
    expect(selectionToInput({ mode: 'saved', addressId: 'a1' })).toEqual({
      addressId: 'a1',
      label: '',
      line1: '',
      line2: '',
      attributes: {},
    })
    expect(
      selectionToInput({
        mode: 'new',
        label: ' Home ',
        line1: ' 10 Main St ',
        line2: ' Apt 2 ',
        attributes: { city: 'Cairo' },
      }),
    ).toEqual({
      addressId: '',
      label: 'Home',
      line1: '10 Main St',
      line2: 'Apt 2',
      attributes: { city: 'Cairo' },
    })
  })

  it('turns snapshots into editable drafts and ignores removed custom fields', () => {
    const selection = selectionFromOrderAddress(
      {
        label: 'Home',
        line1: '1 Home St',
        line2: '',
        attributes: [
          { fieldId: 'city', name: 'City', value: 'Cairo' },
          { fieldId: 'removed', name: 'Old', value: 'Value' },
        ],
      },
      fields,
    )
    expect(selection).toEqual({
      mode: 'new',
      label: 'Home',
      line1: '1 Home St',
      line2: '',
      attributes: { city: 'Cairo' },
    })
    expect(selectionFromOrderAddress(null, fields)).toEqual({ mode: 'none' })
  })
})
