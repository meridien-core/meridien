import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Loader2, MapPin, Truck } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { formatLocation } from '../../lib/address'
import { formatUnknownError, t, useLanguage } from '../../lib/i18n'
import type {
  AddressFieldDefinition,
  Customer,
  Order,
  OrderAddress,
  ShippingProvider,
  ShippingZone,
} from '../../lib/types'
import { centsToInput, cn, parseMoneyToCents } from '../../lib/utils'
import { AutoBidi, Ltr, Money, RichText } from '../Bidi'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Input } from '../ui/input'
import { useToast } from '../ui/toast'
import { ShippingDestinationResolver } from './ShippingDestinationResolver'
import type { ShippingDestinationValue } from './ShippingDestinationPicker'

interface AddressChoice {
  key: string
  title: string
  address: OrderAddress
}

function addressComparisonKey(address: OrderAddress | null | undefined): string {
  if (!address) return ''
  const loc = address.location
  return [
    address.line1,
    address.line2,
    loc.governorateId || loc.governorateName,
    loc.cityId || loc.cityName,
    loc.areaId || loc.areaName,
  ]
    .map((part) => (part ?? '').trim().toLowerCase())
    .join('|')
}

function customerAddressToOrderAddress(
  address: Customer['addresses'][number],
  fields: AddressFieldDefinition[],
): OrderAddress {
  const nameByID = new Map(fields.map((field) => [field.id, field.name]))
  return {
    label: address.label,
    line1: address.line1,
    line2: address.line2,
    location: address.location,
    attributes: Object.entries(address.attributes)
      .filter(([, value]) => value.trim() !== '')
      .map(([fieldId, value]) => ({
        fieldId,
        name: nameByID.get(fieldId) ?? fieldId,
        value,
      })),
  }
}

export function ShipOrderDialog({
  order,
  customer,
  addressFields,
  currency,
  onClose,
  onShipped,
}: {
  order: Order
  customer: Customer | null
  addressFields: AddressFieldDefinition[]
  currency: string
  onClose: () => void
  onShipped: (order: Order) => void
}) {
  const { toast } = useToast()
  const { language } = useLanguage()
  const shippingProvidersQuery = useQuery({
    queryKey: ['shipping-providers'],
    queryFn: () =>
      typeof api.listShippingProviders === 'function'
        ? api.listShippingProviders()
        : Promise.resolve([] as ShippingProvider[]),
    staleTime: 30_000,
  })
  const providers = useMemo(
    () => (shippingProvidersQuery.data ?? []).filter((provider) => provider.isActive),
    [shippingProvidersQuery.data],
  )

  const choices = useMemo<AddressChoice[]>(() => {
    const out: AddressChoice[] = []
    if (order.deliveryAddress) {
      out.push({
        key: 'order',
        title: t('Order delivery address'),
        address: order.deliveryAddress,
      })
    }
    if (order.shipment?.address) {
      const prev = order.shipment.address
      if (!out.some((choice) => addressComparisonKey(choice.address) === addressComparisonKey(prev))) {
        out.push({
          key: 'shipment',
          title: t('Previous shipment address'),
          address: prev,
        })
      }
    }
    const seen = new Set(out.map((choice) => addressComparisonKey(choice.address)))
    for (const address of customer?.addresses ?? []) {
      const converted = customerAddressToOrderAddress(address, addressFields)
      const key = addressComparisonKey(converted)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        key: `customer:${address.id}`,
        title: address.label
          ? t('Customer address — {label}', { label: address.label })
          : t('Customer address'),
        address: converted,
      })
    }
    return out
  }, [order.deliveryAddress, order.shipment, customer, addressFields])

  const [selectedAddressKey, setSelectedAddressKey] = useState('')
  const [destination, setDestination] = useState<ShippingDestinationValue>({
    providerCode:
      order.shipment?.providerCode ||
      order.shippingProviderCode ||
      '',
    regionId: order.shipment?.regionId || order.shippingRegionId || '',
    zoneId: order.shipment?.zoneId || order.shippingZoneId || '',
    areaId: order.shipment?.areaId || order.shippingAreaId || '',
  })
  const [selectedZone, setSelectedZone] = useState<ShippingZone | null>(null)
  const [trackingNumber, setTrackingNumber] = useState(order.shipment?.trackingNumber ?? '')
  const [actualCostInput, setActualCostInput] = useState(
    order.shipment?.actualCostCents != null
      ? centsToInput(order.shipment.actualCostCents)
      : '',
  )
  const [localError, setLocalError] = useState('')

  useEffect(() => {
    if (choices.length === 0) return
    if (choices.some((choice) => choice.key === selectedAddressKey)) return
    setSelectedAddressKey(choices[0].key)
  }, [choices, selectedAddressKey])

  useEffect(() => {
    if (providers.length === 0) return
    if (providers.some((provider) => provider.code === destination.providerCode)) return
    const preferred = providers.find((provider) => provider.isDefault) ?? providers[0]
    setDestination({
      providerCode: preferred.code,
      regionId: '',
      zoneId: '',
      areaId: '',
    })
  }, [providers, destination.providerCode])

  const selectedChoice = choices.find((choice) => choice.key === selectedAddressKey) ?? null
  const hasConflict = Boolean(
    selectedChoice &&
      order.deliveryAddress &&
      addressComparisonKey(selectedChoice.address) !== addressComparisonKey(order.deliveryAddress) &&
      choices.length > 1,
  )

  const mutation = useMutation({
    mutationFn: () => {
      if (!selectedChoice) {
        throw new Error(t('Choose an address to ship to.'))
      }
      if (!destination.providerCode || !destination.regionId || !destination.zoneId) {
        throw new Error(t('Select a shipping company, region and zone before shipping.'))
      }
      let actualCostCents: number | null = null
      const rawCost = actualCostInput.trim()
      if (rawCost !== '') {
        const parsed = parseMoneyToCents(rawCost)
        if (parsed === null) {
          throw new Error(t('Enter a valid carrier cost with up to 2 decimal places.'))
        }
        actualCostCents = parsed
      }
      return api.shipOrder(order.id, {
        providerCode: destination.providerCode,
        regionId: destination.regionId,
        zoneId: destination.zoneId,
        areaId: destination.areaId,
        address: selectedChoice.address,
        trackingNumber: trackingNumber.trim(),
        actualCostCents,
      })
    },
    onSuccess: (updated) => {
      setLocalError('')
      toast({
        title: t('Shipping resolved'),
        description: (
          <RichText
            template={t('Order #{id} is assigned to {provider} and ready to ship.')}
            params={{
              id: order.id.slice(0, 8),
              provider: updated.shipment?.providerName || updated.shippingProviderName || '',
            }}
            ltr={['id']}
            auto={['provider']}
          />
        ),
        variant: 'success',
      })
      onShipped(updated)
      onClose()
    },
    onError: (error) => setLocalError(formatUnknownError(error)),
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Truck className="h-5 w-5 text-muted-foreground" />
            {t('Resolve shipping')}
          </DialogTitle>
          <DialogDescription>
            {t('Resolve the customer address against the order address, then choose the carrier destination that will be frozen on the shipment.')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-2 rounded-[10px] border border-border bg-muted/20 p-3.5 text-xs sm:grid-cols-3">
            <div>
              <p className="mono-label">
                {t('Order')}
              </p>
              <p className="mt-1 font-medium text-foreground"><Ltr>#{order.id.slice(0, 8)}</Ltr></p>
              <p className="mt-0.5 text-muted-foreground">
                {order.customerName ? <AutoBidi>{order.customerName}</AutoBidi> : t('Walk-in customer')}
              </p>
            </div>
            <div>
              <p className="mono-label">
                {t('Order total')}
              </p>
              <p className="mt-1 font-medium text-foreground tabular-nums">
                <Money cents={order.totalCents} currency={currency} />
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {order.itemCount === 1
                  ? t('{count} item', { count: order.itemCount })
                  : t('{count} items', { count: order.itemCount })}
              </p>
            </div>
            <div>
              <p className="mono-label">
                {t('Customer-facing delivery fee')}
              </p>
              <p className="mt-1 font-medium text-foreground tabular-nums">
                <Money cents={order.deliveryFeeCents} currency={currency} />
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {t('Snapshotted on the order — carrier rates do not change it.')}
              </p>
            </div>
          </div>

          <div>
            <p className="mono-label">
              {t('Address to ship to')}
            </p>
            {choices.length === 0 ? (
              <p className="mt-2 rounded-[10px] border border-dashed border-border bg-muted/20 px-3.5 py-3 text-xs text-muted-foreground">
                {t('No address is available. Add a delivery address to the order or the customer first.')}
              </p>
            ) : (
              <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                {choices.map((choice) => {
                  const selected = choice.key === selectedAddressKey
                  const differsFromOrder =
                    Boolean(order.deliveryAddress) &&
                    addressComparisonKey(choice.address) !==
                      addressComparisonKey(order.deliveryAddress)
                  return (
                    <button
                      key={choice.key}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setSelectedAddressKey(choice.key)
                        setDestination((current) => ({
                          providerCode: current.providerCode,
                          regionId: '',
                          zoneId: '',
                          areaId: '',
                        }))
                        setSelectedZone(null)
                        setLocalError('')
                      }}
                      className={cn(
                        'rounded-[10px] border p-3 text-start transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                        selected
                          ? 'border-foreground/30 bg-muted/50 ring-1 ring-foreground/15'
                          : 'border-border bg-card/70 hover:border-foreground/25',
                      )}
                    >
                      <div className="mb-1.5 flex items-center gap-2">
                        <span
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            selected ? 'border-foreground bg-foreground' : 'border-border',
                          )}
                        >
                          {selected && <span className="h-1.5 w-1.5 rounded-full bg-background" />}
                        </span>
                        <AutoBidi className="text-xs font-semibold">{choice.title}</AutoBidi>
                      </div>
                      <p className="flex items-start gap-1.5 text-sm font-medium leading-relaxed">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span dir="auto">{choice.address.line1}</span>
                      </p>
                      {choice.address.line2 && (
                        <p dir="auto" className="ms-5 mt-0.5 text-xs text-muted-foreground">{choice.address.line2}</p>
                      )}
                      <p className="ms-5 mt-1 text-xs text-muted-foreground">
                        <AutoBidi>{formatLocation(choice.address.location, language)}</AutoBidi>
                      </p>
                      {differsFromOrder && (
                        <p className="mt-2 text-[11px] font-medium text-warning">
                          {t('Differs from the order delivery address')}
                        </p>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {hasConflict && (
            <div className="flex items-start gap-2 rounded-[10px] border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              {t('This address differs from the order delivery address. Confirm the address the carrier should use before saving the shipment.')}
            </div>
          )}

          <div className="rounded-[10px] border border-border bg-card/70 p-3.5">
            <p className="mono-label mb-3">
              {t('Carrier destination')}
            </p>
            {providers.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t('Add or activate a shipping company in Settings before shipping orders.')}
              </p>
            ) : (
              <ShippingDestinationResolver
                value={destination}
                onChange={(next) => {
                  setDestination(next)
                  setLocalError('')
                }}
                address={selectedChoice?.address ?? null}
                providers={providers}
                onZoneChange={setSelectedZone}
                idPrefix="ship-order-destination"
              />
            )}
            {selectedZone && (
              <div className="mt-3 rounded-[8px] border border-border bg-muted/30 px-3.5 py-2.5">
                <p className="text-xs font-medium text-foreground">
                  {t('Carrier zone cost (internal):')} <Money cents={selectedZone.priceCents} currency={currency} />
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t('Saved with the shipment separately from the customer-facing delivery fee.')}
                </p>
              </div>
            )}
          </div>

          <div className="grid gap-3 rounded-[10px] border border-border bg-card/70 p-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ship-order-tracking"
                className="mono-label mb-1.5 block"
              >
                {t('Tracking / AWB')}
              </label>
              <Input
                id="ship-order-tracking"
                value={trackingNumber}
                onChange={(event) => {
                  setTrackingNumber(event.target.value)
                  setLocalError('')
                }}
                maxLength={255}
                placeholder={t('e.g. AWB-12345')}
                dir="ltr"
              />
            </div>
            <div>
              <label
                htmlFor="ship-order-actual-cost"
                className="mono-label mb-1.5 block"
              >
                {t('Actual carrier cost')} ({currency})
              </label>
              <Input
                id="ship-order-actual-cost"
                value={actualCostInput}
                onChange={(event) => {
                  setActualCostInput(event.target.value)
                  setLocalError('')
                }}
                inputMode="decimal"
                placeholder={t('Optional — defaults to zone cost')}
                dir="ltr"
              />
            </div>
          </div>

          {localError && <p className="text-xs font-medium text-destructive">{localError}</p>}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t('Cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || choices.length === 0 || providers.length === 0}
          >
            {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('Mark shipping resolved')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
