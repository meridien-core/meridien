import { Building2, MapPin, Plus, Star } from 'lucide-react'
import type {
  AddressFieldDefinition,
  AddressLocation,
  Customer,
  OrderAddress,
  OrderAddressInput,
} from '../../lib/types'
import { t, useLanguage } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import {
  emptyLocation,
  formatLocation,
  normalizeLocation,
} from '../../lib/address'
import { DynamicAddressField } from '../address/DynamicAddressField'
import { AddressLocationFields, useCountryData } from '../address/AddressLocationFields'
import { AutoBidi } from '../Bidi'
import { Field } from '../shared'
import { Badge } from '../ui/badge'
import { Input } from '../ui/input'

export type OrderAddressSelection =
  | { mode: 'none' }
  | { mode: 'saved'; addressId: string }
  | {
      mode: 'new'
      label: string
      line1: string
      line2: string
      location: AddressLocation
      attributes: Record<string, string>
    }

export function emptyNewAddressSelection(countryCode = ''): OrderAddressSelection {
  return {
    mode: 'new',
    label: '',
    line1: '',
    line2: '',
    location: emptyLocation(countryCode),
    attributes: {},
  }
}

export function selectionToInput(selection: OrderAddressSelection): OrderAddressInput | null {
  if (selection.mode === 'none') return null
  if (selection.mode === 'saved') {
    return {
      addressId: selection.addressId,
      label: '',
      line1: '',
      line2: '',
      location: emptyLocation(),
      attributes: {},
    }
  }
  return {
    addressId: '',
    label: selection.label.trim(),
    line1: selection.line1.trim(),
    line2: selection.line2.trim(),
    location: selection.location,
    attributes: selection.attributes,
  }
}

export function validateOrderAddressSelection(
  selection: OrderAddressSelection,
  fields: AddressFieldDefinition[],
): string | null {
  if (selection.mode !== 'new') return null
  if (!selection.location.countryCode) return t('Select a country for the delivery address.')
  if (!selection.location.governorateId) return t('Select a governorate / region for the delivery address.')
  if (!selection.location.cityId) return t('Select a city for the delivery address.')
  if (!selection.line1.trim()) return t('Delivery address line 1 is required.')
  for (const def of fields) {
    if (!def.enabled || !def.required) continue
    const value = (selection.attributes[def.id] ?? '').trim()
    if (def.fieldType === 'checkbox' ? value !== 'true' : !value) {
      return t('“{name}” is required for the delivery address.', { name: def.name })
    }
  }
  return null
}

/** Turns an existing order address snapshot into an editable draft. */
export function selectionFromOrderAddress(
  address: OrderAddress | null,
  fields: AddressFieldDefinition[],
): OrderAddressSelection {
  if (!address) return { mode: 'none' }
  const known = new Set(fields.map((field) => field.id))
  const attributes: Record<string, string> = {}
  for (const attr of address.attributes) {
    if (known.has(attr.fieldId)) attributes[attr.fieldId] = attr.value
  }
  return {
    mode: 'new',
    label: address.label,
    line1: address.line1,
    line2: address.line2,
    location: normalizeLocation(address.location),
    attributes,
  }
}

function OrderAddressLocationLine({
  location,
  className,
}: {
  location: AddressLocation | null | undefined
  className?: string
}) {
  const { language } = useLanguage()
  const text = formatLocation(location, language)
  if (!text) return null
  return (
    <p className={cn('text-xs font-medium text-muted-foreground', className)}>
      <AutoBidi>{text}</AutoBidi>
    </p>
  )
}

/** Read-only renderer for an order's frozen delivery address snapshot. */
export function OrderAddressSnapshot({ address }: { address: OrderAddress }) {
  return (
    <div className="rounded-[10px] border border-border bg-card/70 p-3.5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {address.label && (
          <Badge variant="secondary">
            <MapPin className="h-3 w-3" />
            <AutoBidi>{address.label}</AutoBidi>
          </Badge>
        )}
      </div>
      <p dir="auto" className="text-sm font-medium leading-relaxed">{address.line1}</p>
      {address.line2 && <p dir="auto" className="mt-0.5 text-sm text-muted-foreground">{address.line2}</p>}
      <OrderAddressLocationLine location={address.location} />
      {address.attributes.length > 0 && (
        <dl className="mt-3 grid gap-x-4 gap-y-1.5 border-t border-border/70 pt-2.5 text-xs sm:grid-cols-2">
          {address.attributes.map((attr) => (
            <div key={`${attr.fieldId}-${attr.name}`} className="min-w-0">
              <dt className="text-muted-foreground"><AutoBidi>{attr.name}</AutoBidi></dt>
              <dd dir="auto" className="break-words font-medium text-foreground">{attr.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function OrderAddressPicker({
  customer,
  value,
  onChange,
  fields,
}: {
  customer: Customer | null
  value: OrderAddressSelection
  onChange: (selection: OrderAddressSelection) => void
  fields: AddressFieldDefinition[]
}) {
  const savedAddresses = customer?.addresses ?? []
  const activeFields = fields.filter((field) => field.enabled)
  const hasSaved = savedAddresses.length > 0
  const selectedSavedId = value.mode === 'saved' ? value.addressId : ''
  const selectedCountry =
    value.mode === 'new'
      ? value.location.countryCode
      : savedAddresses.find((a) => a.id === selectedSavedId)?.location?.countryCode ?? ''
  const { countriesQuery, packQuery } = useCountryData(selectedCountry)
  const countries = countriesQuery.data ?? []

  function pickSavedMode() {
    const current = value.mode === 'saved' ? value.addressId : ''
    const preferred =
      savedAddresses.find((address) => address.id === current) ??
      savedAddresses.find((address) => address.isDefault) ??
      savedAddresses[0]
    if (preferred) onChange({ mode: 'saved', addressId: preferred.id })
  }

  const modes: Array<{ key: OrderAddressSelection['mode']; label: string }> = [
    { key: 'none', label: t('No address') },
    ...(hasSaved ? [{ key: 'saved' as const, label: t('Saved address') }] : []),
    { key: 'new', label: t('New address') },
  ]

  return (
    <div className="space-y-3">
      <div className="inline-flex flex-wrap gap-1 rounded-[8px] border border-border bg-muted p-1">
        {modes.map((mode) => {
          const active = value.mode === mode.key
          return (
            <button
              key={mode.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (mode.key === 'none') onChange({ mode: 'none' })
                else if (mode.key === 'saved') pickSavedMode()
                else {
                  const preferredCountry =
                    countries.find((entry) => entry.code === 'EG')?.code ?? countries[0]?.code ?? ''
                  onChange(emptyNewAddressSelection(preferredCountry))
                }
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[6px] px-3.5 py-1.5 text-xs font-semibold transition-colors',
                active
                  ? 'bg-card text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {mode.key === 'none' ? (
                <Building2 className="h-3.5 w-3.5" />
              ) : mode.key === 'saved' ? (
                <Star className="h-3.5 w-3.5" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {mode.label}
            </button>
          )
        })}
      </div>

      {value.mode === 'none' && (
        <p className="rounded-[10px] border border-dashed border-border bg-muted/20 px-3.5 py-3 text-xs text-muted-foreground">
          {customer
            ? t('No delivery address for this order — useful for pickup.')
            : t('Walk-in / pickup order — no delivery address needed.')}
        </p>
      )}

      {value.mode === 'saved' && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {[...savedAddresses]
            .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
            .map((address) => {
              const selected = value.addressId === address.id
              const attrs = activeFields
                .map((def) => {
                  const raw = address.attributes[def.id] ?? ''
                  const display = def.fieldType === 'checkbox' ? (raw === 'true' ? t('Yes') : '') : raw
                  return display ? { name: def.name, value: display } : null
                })
                .filter((entry): entry is { name: string; value: string } => entry !== null)
              return (
                <button
                  key={address.id}
                  type="button"
                  onClick={() => onChange({ mode: 'saved', addressId: address.id })}
                  aria-pressed={selected}
                  className={cn(
                    'rounded-[10px] border p-3.5 text-start transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                    selected
                      ? 'border-foreground/30 bg-muted/50 ring-1 ring-foreground/15'
                      : 'border-border bg-card/70 hover:border-foreground/25',
                  )}
                >
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    {address.label && (
                      <Badge variant="secondary">
                        <AutoBidi>{address.label}</AutoBidi>
                      </Badge>
                    )}
                    {address.isDefault && (
                      <Badge variant="secondary">
                        <Star className="h-3 w-3 fill-current" />
                        {t('Default')}
                      </Badge>
                    )}
                    <span
                      className={cn(
                        'ms-auto flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        selected ? 'border-foreground bg-foreground' : 'border-border',
                      )}
                    >
                      {selected && <span className="h-1.5 w-1.5 rounded-full bg-background" />}
                    </span>
                  </div>
                  <p dir="auto" className="text-sm font-medium leading-relaxed">{address.line1}</p>
                  {address.line2 && (
                    <p dir="auto" className="mt-0.5 text-xs text-muted-foreground">{address.line2}</p>
                  )}
                  <OrderAddressLocationLine location={address.location} className="mt-1" />
                  {attrs.length > 0 && (
                    <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                      {attrs.map((entry, index) => (
                        <span key={`${entry.name}-${index}`}>
                          {index > 0 && ' · '}
                          <AutoBidi>{entry.name}</AutoBidi>: <AutoBidi>{entry.value}</AutoBidi>
                        </span>
                      ))}
                    </p>
                  )}
                </button>
              )
            })}
        </div>
      )}

      {value.mode === 'new' && (
        <div className="space-y-3 rounded-[10px] border border-border bg-card/70 p-3.5 sm:p-4">
          <div>
            <p className="mono-label mb-2">
              {t('Location')}
            </p>
            <AddressLocationFields
              value={value.location}
              onChange={(location) => onChange({ ...value, location })}
              idPrefix="order-address-location"
              countries={countries}
              pack={packQuery.data}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Label')} htmlFor="order-address-label" hint={t('Optional — e.g. Home, Shop, Warehouse.')}>
              <Input
                id="order-address-label"
                value={value.label}
                onChange={(e) => onChange({ ...value, label: e.target.value })}
                placeholder={t('Home')}
                maxLength={100}
                dir="auto"
              />
            </Field>
            <Field label={t('Address line 1 *')} htmlFor="order-address-line1">
              <Input
                id="order-address-line1"
                value={value.line1}
                onChange={(e) => onChange({ ...value, line1: e.target.value })}
                placeholder={t('Street, building, apartment…')}
                maxLength={255}
                dir="auto"
              />
            </Field>
            <Field
              label={t('Address line 2 / Landmark')}
              htmlFor="order-address-line2"
              hint={t('Optional nearby landmark or extra details.')}
              className="sm:col-span-2"
            >
              <Input
                id="order-address-line2"
                value={value.line2}
                onChange={(e) => onChange({ ...value, line2: e.target.value })}
                placeholder={t('e.g. Next to the central pharmacy')}
                maxLength={255}
                dir="auto"
              />
            </Field>
          </div>
          {activeFields.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {activeFields.map((def) => (
                <DynamicAddressField
                  key={def.id}
                  def={def}
                  value={value.attributes[def.id] ?? ''}
                  onChange={(next) =>
                    onChange({ ...value, attributes: { ...value.attributes, [def.id]: next } })
                  }
                />
              ))}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            {customer
              ? t('This address is saved to the customer’s profile (if not already there) and snapshotted on this order.')
              : t('This address is saved as a snapshot on this walk-in order only. Select a customer to add it to their profile.')}
          </p>
        </div>
      )}
    </div>
  )
}
