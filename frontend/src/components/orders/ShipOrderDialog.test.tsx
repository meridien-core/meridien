import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { emptyLocation } from '../../lib/address'
import { setLanguage } from '../../lib/i18n'
import type {
  AddressLocation,
  Customer,
  Order,
  ShippingProvider,
  ShippingRegion,
  ShippingZone,
  ShippingArea,
  ShippingAddressResolution,
} from '../../lib/types'
import { renderWithProviders } from '../../test/utils'
import { ShipOrderDialog } from './ShipOrderDialog'

vi.mock('../../lib/api', () => ({
  api: {
    listShippingProviders: vi.fn(),
    resolveShippingAddress: vi.fn(),
    listShippingRegions: vi.fn(),
    listShippingZones: vi.fn(),
    listShippingAreas: vi.fn(),
    shipOrder: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

const bosta: ShippingProvider = {
  code: 'bosta',
  nameEn: 'Bosta',
  nameAr: 'بوسطة',
  isActive: true,
  isBuiltin: true,
  useDefaultMap: false,
  defaultPriceCents: 2500,
  isDefault: true,
  dataset: null,
  createdAt: '',
  updatedAt: '',
}

const abs: ShippingProvider = {
  ...bosta,
  code: 'abs',
  nameEn: 'ABS Courier',
  nameAr: '',
  isDefault: false,
}

const regions: ShippingRegion[] = [
  { id: 'r1', nameEn: 'Cairo', nameAr: 'القاهرة', zoneCount: 1, areaCount: 1 },
  { id: 'r2', nameEn: 'Alexandria', nameAr: 'الإسكندرية', zoneCount: 1, areaCount: 1 },
  { id: 'ar2', nameEn: 'Alexandria', nameAr: 'الإسكندرية', zoneCount: 1, areaCount: 1 },
  { id: 'ar1', nameEn: 'Cairo', nameAr: 'القاهرة', zoneCount: 1, areaCount: 1 },
]

const zones: ShippingZone[] = [
  {
    id: 'z1',
    regionId: 'r1',
    nameEn: 'Nasr City',
    nameAr: 'مدينة نصر',
    areaCount: 0,
    defaultPriceCents: 2500,
    priceCents: 4200,
    hasOverride: true,
  },
  {
    id: 'z2',
    regionId: 'r2',
    nameEn: 'Borg El Arab',
    nameAr: 'برج العرب',
    areaCount: 1,
    defaultPriceCents: 2500,
    priceCents: 4500,
    hasOverride: true,
  },
  {
    id: 'az2',
    regionId: 'ar2',
    nameEn: 'ABS Alexandria Zone',
    nameAr: '',
    areaCount: 1,
    defaultPriceCents: 3100,
    priceCents: 5200,
    hasOverride: true,
  },
  {
    id: 'az1',
    regionId: 'ar1',
    nameEn: 'ABS Cairo Zone',
    nameAr: '',
    areaCount: 1,
    defaultPriceCents: 3100,
    priceCents: 3100,
    hasOverride: false,
  },
]

const areas: ShippingArea[] = [
  {
    id: 'a1',
    zoneId: 'z1',
    nameEn: 'Downtown',
    nameAr: 'وسط البلد',
    pickupAvailable: true,
    dropoffAvailable: true,
  },
  {
    id: 'a2',
    zoneId: 'z2',
    nameEn: 'Borg District',
    nameAr: 'حي برج',
    pickupAvailable: true,
    dropoffAvailable: true,
  },
  {
    id: 'aa2',
    zoneId: 'az2',
    nameEn: 'ABS Alexandria Area',
    nameAr: '',
    pickupAvailable: true,
    dropoffAvailable: true,
  },
  {
    id: 'aa1',
    zoneId: 'az1',
    nameEn: 'ABS Cairo Area',
    nameAr: '',
    pickupAvailable: true,
    dropoffAvailable: true,
  },
]

function resolution(
  partial: Partial<ShippingAddressResolution>,
): ShippingAddressResolution {
  return {
    providerCode: 'bosta',
    providerName: 'Bosta',
    providerNameAr: 'بوسطة',
    regionId: '',
    regionName: '',
    regionNameAr: '',
    regionMatched: false,
    zoneId: '',
    zoneName: '',
    zoneNameAr: '',
    zoneMatched: false,
    areaId: '',
    areaName: '',
    areaNameAr: '',
    areaMatched: false,
    priceCents: 0,
    hasPrice: false,
    ...partial,
  }
}

function cairoLocation(): AddressLocation {
  return {
    ...emptyLocation('EG'),
    countryName: 'Egypt',
    countryNameAr: 'مصر',
    governorateId: 'EG-C',
    governorateName: 'Cairo',
    governorateNameAr: 'القاهرة',
    cityId: 'EG-C-city',
    cityName: 'Cairo',
    cityNameAr: 'القاهرة',
  }
}

function alexLocation(): AddressLocation {
  return {
    ...emptyLocation('EG'),
    countryName: 'Egypt',
    countryNameAr: 'مصر',
    governorateId: 'EG-ALX',
    governorateName: 'Alexandria',
    governorateNameAr: 'الإسكندرية',
    cityId: 'EG-ALX-city',
    cityName: 'Alexandria',
    cityNameAr: 'الإسكندرية',
  }
}

function makeOrder(): Order {
  return {
    id: 'order-1',
    customerId: 'c1',
    customerName: 'Dana',
    itemCount: 2,
    totalCents: 11500,
    deliveryFeeCents: 1500,
    status: 'processing',
    paymentMethod: '',
    paymentStatus: '',
    paymentUpdatedAt: '',
    notes: '',
    items: [],
    deliveryAddress: {
      label: 'Home',
      line1: '1 Order St',
      line2: '',
      location: cairoLocation(),
      attributes: [],
    },
    createdAt: '',
    updatedAt: '',
  }
}

const customer: Customer = {
  id: 'c1',
  type: 'individual',
  name: 'Dana',
  phone: '',
  phone2: '',
  email: '',
  notes: '',
  orderCount: 1,
  addresses: [
    {
      id: 'addr-1',
      customerId: 'c1',
      label: 'Branch',
      line1: '9 Branch Rd',
      line2: '',
      location: alexLocation(),
      isDefault: false,
      attributes: {},
      createdAt: '',
      updatedAt: '',
    },
  ],
  createdAt: '',
  updatedAt: '',
}

beforeEach(() => {
  window.localStorage.clear()
  setLanguage('en')
  vi.mocked(mockedApi.listShippingProviders).mockResolvedValue([bosta])
  vi.mocked(mockedApi.listShippingRegions).mockResolvedValue(regions)
  vi.mocked(mockedApi.listShippingZones).mockImplementation(async (_provider, regionId) =>
    zones.filter((zone) => zone.regionId === regionId),
  )
  vi.mocked(mockedApi.listShippingAreas).mockImplementation(async (_provider, zoneId) =>
    areas.filter((area) => area.zoneId === zoneId),
  )
  vi.mocked(mockedApi.resolveShippingAddress).mockResolvedValue(
    resolution({
      regionId: 'r1',
      regionName: 'Cairo',
      regionNameAr: 'القاهرة',
      regionMatched: true,
      zoneId: 'z1',
      zoneName: 'Nasr City',
      zoneNameAr: 'مدينة نصر',
      zoneMatched: true,
      areaId: 'a1',
      areaName: 'Downtown',
      areaNameAr: 'وسط البلد',
      areaMatched: true,
      priceCents: 4200,
      hasPrice: true,
    }),
  )
  vi.mocked(mockedApi.shipOrder).mockImplementation(async (_id, input) => ({
    ...makeOrder(),
    shipment: {
      id: 'shipment-1',
      orderId: 'order-1',
      providerCode: input.providerCode,
      providerName: input.providerCode === 'abs' ? 'ABS Courier' : 'Bosta',
      resolvedAt: '',
      regionId: input.regionId,
      regionName: '',
      regionNameAr: '',
      zoneId: input.zoneId,
      zoneName: '',
      zoneNameAr: '',
      areaId: input.areaId,
      areaName: '',
      areaNameAr: '',
      costCents: 4200,
      address: input.address ?? makeOrder().deliveryAddress!,
      createdAt: '',
      updatedAt: '',
    },
  }))
})

describe('ShipOrderDialog', () => {
  it('auto-fills matched destination fields and only asks for unresolved ones', async () => {
    const user = userEvent.setup()
    const order = makeOrder()
    vi.mocked(mockedApi.resolveShippingAddress).mockResolvedValue(
      resolution({
        regionId: 'r1',
        regionName: 'Cairo',
        regionNameAr: 'القاهرة',
        regionMatched: true,
      }),
    )
    const onShipped = vi.fn()

    renderWithProviders(
      <ShipOrderDialog
        order={order}
        customer={null}
        addressFields={[]}
        currency="EGP"
        onClose={() => {}}
        onShipped={onShipped}
      />,
    )

    await waitFor(() => {
      expect(mockedApi.resolveShippingAddress).toHaveBeenCalledWith('bosta', order.deliveryAddress!.location)
    })
    expect(await screen.findByText('Matched from address')).toBeInTheDocument()
    expect(screen.queryByLabelText('Region / governorate')).not.toBeInTheDocument()

    await user.click(await screen.findByLabelText('City / zone'))
    await user.click(await screen.findByRole('option', { name: 'Nasr City' }))
    expect(await screen.findByText(/42\.00/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark shipping resolved' }))
    await waitFor(() => {
      expect(mockedApi.shipOrder).toHaveBeenCalledWith(
        'order-1',
        expect.objectContaining({
          providerCode: 'bosta',
          regionId: 'r1',
          zoneId: 'z1',
          areaId: '',
          address: expect.objectContaining({ line1: '1 Order St' }),
        }),
      )
    })
    expect(order.deliveryFeeCents).toBe(1500)
    expect(screen.queryByText(/Standard shipping/i)).not.toBeInTheDocument()
    expect(onShipped).toHaveBeenCalled()
  })

  it('re-resolves automatically when the address or carrier changes and warns on address conflicts', async () => {
    const user = userEvent.setup()
    const order = makeOrder()
    vi.mocked(mockedApi.listShippingProviders).mockResolvedValue([bosta, abs])
    vi.mocked(mockedApi.resolveShippingAddress).mockImplementation(
      async (providerCode, location) => {
        if (location.cityId === 'EG-ALX-city') {
          if (providerCode === 'abs') {
            return resolution({
              providerCode: 'abs',
              providerName: 'ABS Courier',
              providerNameAr: '',
              regionId: 'ar2',
              regionName: 'Alexandria',
              regionNameAr: 'الإسكندرية',
              regionMatched: true,
              zoneId: 'az2',
              zoneName: 'ABS Alexandria Zone',
              zoneNameAr: '',
              zoneMatched: true,
              areaId: 'aa2',
              areaName: 'ABS Alexandria Area',
              areaNameAr: '',
              areaMatched: true,
              priceCents: 5200,
              hasPrice: true,
            })
          }
          return resolution({
            regionId: 'r2',
            regionName: 'Alexandria',
            regionNameAr: 'الإسكندرية',
            regionMatched: true,
            zoneId: 'z2',
            zoneName: 'Borg El Arab',
            zoneNameAr: 'برج العرب',
            zoneMatched: true,
            areaId: 'a2',
            areaName: 'Borg District',
            areaNameAr: 'حي برج',
            areaMatched: true,
            priceCents: 4500,
            hasPrice: true,
          })
        }
        if (providerCode === 'abs') {
          return resolution({
            providerCode: 'abs',
            providerName: 'ABS Courier',
            providerNameAr: '',
            regionId: 'ar1',
            regionName: 'Cairo',
            regionNameAr: 'القاهرة',
            regionMatched: true,
            zoneId: 'az1',
            zoneName: 'ABS Cairo Zone',
            zoneNameAr: '',
            zoneMatched: true,
            areaId: 'aa1',
            areaName: 'ABS Cairo Area',
            areaNameAr: '',
            areaMatched: true,
            priceCents: 3100,
            hasPrice: true,
          })
        }
        return resolution({
          regionId: 'r1',
          regionName: 'Cairo',
          regionNameAr: 'القاهرة',
          regionMatched: true,
          zoneId: 'z1',
          zoneName: 'Nasr City',
          zoneNameAr: 'مدينة نصر',
          zoneMatched: true,
          areaId: 'a1',
          areaName: 'Downtown',
          areaNameAr: 'وسط البلد',
          areaMatched: true,
          priceCents: 4200,
          hasPrice: true,
        })
      },
    )

    renderWithProviders(
      <ShipOrderDialog
        order={order}
        customer={customer}
        addressFields={[]}
        currency="EGP"
        onClose={() => {}}
        onShipped={() => {}}
      />,
    )

    await waitFor(() => {
      expect(mockedApi.resolveShippingAddress).toHaveBeenCalledWith('bosta', cairoLocation())
    })
    await waitFor(() => {
      expect(screen.getAllByText('Matched from address')).toHaveLength(3)
    })

    await user.click(screen.getByRole('button', { name: /Customer address — Branch/ }))
    await waitFor(() => {
      expect(mockedApi.resolveShippingAddress).toHaveBeenCalledWith('bosta', alexLocation())
    })
    expect(
      await screen.findByText(/This address differs from the order delivery address/),
    ).toBeInTheDocument()
    expect(await screen.findByText(/45\.00/)).toBeInTheDocument()

    await user.click(screen.getByLabelText('Shipping company'))
    await user.click(await screen.findByRole('option', { name: 'ABS Courier' }))
    await waitFor(() => {
      expect(mockedApi.resolveShippingAddress).toHaveBeenCalledWith('abs', alexLocation())
    })
    expect(await screen.findByText(/52\.00/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark shipping resolved' }))
    await waitFor(() => {
      expect(mockedApi.shipOrder).toHaveBeenCalledWith(
        'order-1',
        expect.objectContaining({
          providerCode: 'abs',
          regionId: 'ar2',
          zoneId: 'az2',
          areaId: 'aa2',
          address: expect.objectContaining({ line1: '9 Branch Rd' }),
        }),
      )
    })
  })
})
