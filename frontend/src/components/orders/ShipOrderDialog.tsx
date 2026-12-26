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
import { cn, formatMoney } from '../../lib/utils'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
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
      return api.shipOrder(order.id, {
        providerCode: destination.providerCode,
        regionId: destination.regionId,
        zoneId: destination.zoneId,
        areaId: destination.areaId,
        address: selectedChoice.address,
      })
    },
    onSuccess: (updated) => {
      setLocalError('')
      toast({
        title: t('Shipping resolved'),
        description: t('Order #{id} is assigned to {provider} and ready to ship.', {
          id: order.id.slice(0, 8),
          provider: updated.shipment?.providerName || updated.shippingProviderName || '',
        }),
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
            <Truck className="h-5 w-5 text-primary" />
            {t('Resolve shipping')}
          </DialogTitle>
          <DialogDescription>
            {t('Resolve the customer address against the order address, then choose the carrier destination that will be frozen on the shipment.')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-2 rounded-[14px] border border-border bg-muted/20 p-3.5 text-xs sm:grid-cols-3">
            <div>
              <p className="font-semibold uppercase tracking-wider text-muted-foreground">
                {t('Order')}
              </p>
              <p className="mt-1 font-medium text-foreground">#{order.id.slice(0, 8)}</p>
              <p className="mt-0.5 text-muted-foreground">
                {order.customerName || t('Walk-in customer')}
              </p>
            </div>
            <div>
              <p className="font-semibold uppercase tracking-wider text-muted-foreground">
                {t('Order total')}
              </p>
              <p className="mt-1 font-medium text-foreground">
                {formatMoney(order.totalCents, currency)}
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {order.itemCount === 1
                  ? t('{count} item', { count: order.itemCount })
                  : t('{count} items', { count: order.itemCount })}
              </p>
            </div>
            <div>
              <p className="font-semibold uppercase tracking-wider text-muted-foreground">
                {t('Customer-facing delivery fee')}
              </p>
              <p className="mt-1 font-medium text-foreground">
                {formatMoney(order.deliveryFeeCents, currency)}
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {t('Snapshotted on the order — carrier rates do not change it.')}
              </p>
            </div>
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t('Address to ship to')}
            </p>
            {choices.length === 0 ? (
              <p className="mt-2 rounded-[12px] border border-dashed border-border bg-muted/20 px-3.5 py-3 text-xs text-muted-foreground">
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
                        'rounded-[14px] border p-3 text-start transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                        selected
                          ? 'border-primary/50 bg-primary/5 ring-1 ring-primary/25'
                          : 'border-border bg-card/70 hover:border-primary/30',
                      )}
                    >
                      <div className="mb-1.5 flex items-center gap-2">
                        <span
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            selected ? 'border-primary bg-primary' : 'border-border',
                          )}
                        >
                          {selected && <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />}
                        </span>
                        <span className="text-xs font-semibold">{choice.title}</span>
                      </div>
                      <p className="flex items-start gap-1.5 text-sm font-medium leading-relaxed">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span>{choice.address.line1}</span>
                      </p>
                      {choice.address.line2 && (
                        <p className="ms-5 mt-0.5 text-xs text-muted-foreground">{choice.address.line2}</p>
                      )}
                      <p className="ms-5 mt-1 text-xs text-muted-foreground">
                        {formatLocation(choice.address.location, language)}
                      </p>
                      {differsFromOrder && (
                        <p className="mt-2 text-[11px] font-medium text-amber-600 dark:text-amber-400">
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
            <div className="flex items-start gap-2 rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              {t('This address differs from the order delivery address. Confirm the address the carrier should use before saving the shipment.')}
            </div>
          )}

          <div className="rounded-[14px] border border-border bg-card/70 p-3.5">
            <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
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
              <div className="mt-3 rounded-[12px] border border-border bg-muted/30 px-3.5 py-2.5">
                <p className="text-xs font-medium text-foreground">
                  {t('Carrier zone cost (internal): {price}', {
                    price: formatMoney(selectedZone.priceCents, currency),
                  })}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t('Saved with the shipment separately from the customer-facing delivery fee.')}
                </p>
              </div>
            )}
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
