import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2,
  Eye,
  Loader2,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Star,
  Trash2,
  User,
  UserPlus,
  Users,
} from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import type {
  AddressFieldDefinition,
  AddressInput,
  AddressLocation,
  Customer,
  CustomerType,
} from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import { formatDate, formatDateTime, formatMoney, initials, shortId } from '../lib/utils'
import { emptyLocation, formatLocation, normalizeLocation } from '../lib/address'
import { DynamicAddressField } from '../components/address/DynamicAddressField'
import {
  AddressLocationFields,
  useCountryData,
} from '../components/address/AddressLocationFields'
import { AutoBidi, Ltr, Money, RichText } from '../components/Bidi'
import { OrderDetailDialog } from '../components/orders/OrderDetailDialog'
import { EmptyState, ErrorState, Field, LoadingState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Input, Textarea } from '../components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { cn } from '../lib/utils'

interface AddressDraft {
  key: string
  id?: string
  label: string
  line1: string
  line2: string
  location: AddressLocation
  isDefault: boolean
  attributes: Record<string, string>
}

let addressKeySeed = 0
function newAddressDraft(isDefault: boolean): AddressDraft {
  addressKeySeed += 1
  return {
    key: `new-${addressKeySeed}`,
    label: '',
    line1: '',
    line2: '',
    location: emptyLocation(),
    isDefault,
    attributes: {},
  }
}

function draftFromCustomer(customer: Customer | null): AddressDraft[] {
  if (!customer) return []
  return customer.addresses.map((address) => ({
    key: address.id,
    id: address.id,
    label: address.label,
    line1: address.line1,
    line2: address.line2,
    location: normalizeLocation(address.location),
    isDefault: address.isDefault,
    attributes: { ...address.attributes },
  }))
}

function AddressEditorCard({
  address,
  fields,
  onChange,
  onSetDefault,
  onRemove,
}: {
  address: AddressDraft
  fields: AddressFieldDefinition[]
  onChange: (patch: Partial<AddressDraft>) => void
  onSetDefault: () => void
  onRemove: () => void
}) {
  const Icon = MapPin
  const { countriesQuery, packQuery } = useCountryData(address.location?.countryCode ?? '')
  return (
    <div
      className={cn(
        'space-y-3 rounded-[10px] border border-border bg-card/70 p-3.5 sm:p-4',
        address.isDefault && 'bg-muted/30',
      )}
    >
      <div className="flex items-center gap-2">
        <div
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground"
        >
          <Icon className="h-4 w-4" />
        </div>
        <Input
          value={address.label}
          onChange={(e) => onChange({ label: e.target.value })}
          placeholder={t('Label — e.g. Home, Shop, Warehouse')}
          maxLength={100}
          aria-label={t('Address label')}
          className="h-9"
          dir="auto"
        />
        <Button
          type="button"
          variant={address.isDefault ? 'secondary' : 'ghost'}
          size="sm"
          onClick={onSetDefault}
          disabled={address.isDefault}
          title={address.isDefault ? t('Default address') : t('Make default address')}
          aria-label={address.isDefault ? t('Default address') : t('Make default address')}
          aria-pressed={address.isDefault}
          className={cn(address.isDefault && 'text-foreground')}
        >
          <Star className={cn('h-3.5 w-3.5', address.isDefault && 'fill-current')} />
          <span className="hidden sm:inline">{address.isDefault ? t('Default') : t('Set default')}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onRemove}
          title={t('Remove address')}
          aria-label={t('Remove address')}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      <div>
        <p className="mono-label mb-2">{t('Location')}</p>
        <AddressLocationFields
          value={address.location}
          onChange={(location) => onChange({ location })}
          idPrefix={`${address.key}-location`}
          countries={countriesQuery.data ?? []}
          pack={packQuery.data}
          existing={Boolean(address.id)}
        />
      </div>
      <Field label={t('Address line 1 *')} htmlFor={`${address.key}-line1`}>
        <Input
          id={`${address.key}-line1`}
          value={address.line1}
          onChange={(e) => onChange({ line1: e.target.value })}
          placeholder={t('Street, building, apartment…')}
          maxLength={255}
          dir="auto"
        />
      </Field>
      <Field
        label={t('Address line 2 / Landmark')}
        htmlFor={`${address.key}-line2`}
        hint={t('Optional — nearby landmark or extra address details.')}
      >
        <Input
          id={`${address.key}-line2`}
          value={address.line2}
          onChange={(e) => onChange({ line2: e.target.value })}
          placeholder={t('e.g. Next to the central pharmacy')}
          maxLength={255}
          dir="auto"
        />
      </Field>

      {fields.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((def) => (
            <DynamicAddressField
              key={def.id}
              def={def}
              value={address.attributes[def.id] ?? ''}
              onChange={(value) =>
                onChange({ attributes: { ...address.attributes, [def.id]: value } })
              }
            />
          ))}
        </div>
      )}
    </div>
  )
}

function CustomerFormDialog({
  customer,
  onOpenChange,
}: {
  customer: Customer | null
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [type, setType] = useState<CustomerType>(customer?.type ?? 'individual')
  const [name, setName] = useState(customer?.name ?? '')
  const [phone, setPhone] = useState(customer?.phone ?? '')
  const [phone2, setPhone2] = useState(customer?.phone2 ?? '')
  const [email, setEmail] = useState(customer?.email ?? '')
  const [notes, setNotes] = useState(customer?.notes ?? '')
  const [addresses, setAddresses] = useState<AddressDraft[]>(() => draftFromCustomer(customer))
  const [localError, setLocalError] = useState('')

  const fieldsQuery = useQuery({
    queryKey: ['address-fields'],
    queryFn: () => api.listAddressFields(),
  })
  const activeFields = (fieldsQuery.data ?? []).filter((f) => f.enabled)

  const mutation = useMutation({
    mutationFn: () => {
      const trimmedName = name.trim()
      if (!trimmedName) throw new Error(t('Customer name is required.'))
      const trimmedEmail = email.trim()
      if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        throw new Error(t('Enter a valid email address or leave the field empty.'))
      }
      if (addresses.some((address) => !address.line1.trim())) {
        throw new Error(t('Every address needs an address line 1, or remove the empty address.'))
      }
      for (const address of addresses) {
        if (!address.id && !address.location.countryCode) {
          throw new Error(t('Every new address needs a country, governorate / region and city.'))
        }
        if (address.location.countryCode && !address.location.governorateId) {
          throw new Error(t('Every new address needs a country, governorate / region and city.'))
        }
        if (address.location.countryCode && !address.location.cityId) {
          throw new Error(t('Every new address needs a country, governorate / region and city.'))
        }
      }
      for (const address of addresses) {
        for (const def of activeFields) {
          if (!def.required) continue
          const value = (address.attributes[def.id] ?? '').trim()
          if (def.fieldType === 'checkbox' ? value !== 'true' : !value) {
            throw new Error(t('“{name}” is required on every address.', { name: def.name }))
          }
        }
      }
      let normalized = addresses
      if (normalized.length > 0 && !normalized.some((address) => address.isDefault)) {
        normalized = normalized.map((address, index) => ({ ...address, isDefault: index === 0 }))
      }
      const payloadAddresses: AddressInput[] = normalized.map((address) => ({
        ...(address.id ? { id: address.id } : {}),
        label: address.label.trim(),
        line1: address.line1.trim(),
        line2: address.line2.trim(),
        location: address.location,
        isDefault: address.isDefault,
        attributes: address.attributes,
      }))
      const payload = {
        type,
        name: trimmedName,
        phone: phone.trim(),
        phone2: phone2.trim(),
        email: trimmedEmail,
        notes: notes.trim(),
        addresses: payloadAddresses,
      }
      return customer
        ? api.updateCustomer({ id: customer.id, ...payload })
        : api.createCustomer(payload)
    },
    onSuccess: (saved) => {
      queryClient.setQueriesData<Customer[]>({ queryKey: ['customers'] }, (current) => {
        if (!current) return current
        if (current.some((entry) => entry.id === saved.id)) {
          return current.map((entry) => (entry.id === saved.id ? saved : entry))
        }
        return [...current, saved].sort((a, b) => a.name.localeCompare(b.name))
      })
      void queryClient.invalidateQueries({ queryKey: ['customers'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      toast({
        title: customer ? t('Customer updated') : t('Customer added'),
        description: (
          <RichText
            template={t('{name} has been saved.')}
            params={{ name: saved.name }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    mutation.mutate()
  }

  function addAddress() {
    setAddresses((prev) => [...prev, newAddressDraft(!prev.some((a) => a.isDefault))])
  }

  function updateAddress(key: string, patch: Partial<AddressDraft>) {
    setAddresses((prev) => prev.map((a) => (a.key === key ? { ...a, ...patch } : a)))
  }

  function makeDefault(key: string) {
    setAddresses((prev) => prev.map((a) => ({ ...a, isDefault: a.key === key })))
  }

  function removeAddress(key: string) {
    setAddresses((prev) => {
      const next = prev.filter((a) => a.key !== key)
      if (next.length > 0 && !next.some((a) => a.isDefault)) {
        return next.map((a, index) => ({ ...a, isDefault: index === 0 }))
      }
      return next
    })
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{customer ? t('Edit customer') : t('Add customer')}</DialogTitle>
          <DialogDescription>
            {customer
              ? t('Update this customer’s details, addresses and notes.')
              : t('Keep a record of the people and businesses you sell to, with as many addresses as they need.')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage && (
            <div className="rounded-[10px] border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}

          <section className="space-y-4">
            <div>
              <p className="mono-label mb-2">{t('Identity')}</p>
              <div className="inline-flex rounded-[8px] border border-border bg-muted p-1">
                {(
                  [
                    { value: 'individual', label: t('Individual'), icon: User },
                    { value: 'business', label: t('Business'), icon: Building2 },
                  ] as const
                ).map((option) => {
                  const Icon = option.icon
                  const active = type === option.value
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setType(option.value)}
                      aria-pressed={active}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-[6px] px-3.5 py-1.5 text-xs font-semibold transition-colors',
                        active
                          ? 'bg-card text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </div>
            <Field
              label={type === 'business' ? t('Business name *') : t('Full name *')}
              htmlFor="customer-name"
            >
              <Input
                id="customer-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={type === 'business' ? t('e.g. Meridien Goods Co.') : t('e.g. Ada Lovelace')}
                maxLength={255}
                autoFocus
                dir="auto"
              />
            </Field>
          </section>

          <section className="space-y-3">
            <p className="mono-label">{t('Contact')}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Phone')} htmlFor="customer-phone" hint={t('Optional.')}>
                <Input
                  id="customer-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 555 0100"
                  maxLength={50}
                  dir="ltr"
                />
              </Field>
              <Field label={t('Second phone')} htmlFor="customer-phone2" hint={t('Optional.')}>
                <Input
                  id="customer-phone2"
                  value={phone2}
                  onChange={(e) => setPhone2(e.target.value)}
                  placeholder="+1 555 0101"
                  maxLength={50}
                  dir="ltr"
                />
              </Field>
              <Field label={t('Email')} htmlFor="customer-email" hint={t('Optional.')} className="sm:col-span-2">
                <Input
                  id="customer-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ada@example.com"
                  maxLength={255}
                  dir="ltr"
                />
              </Field>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="mono-label">{t('Addresses')}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('Optional — a customer can have zero or many addresses.')}
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={addAddress}>
                <Plus className="h-3.5 w-3.5" />
                {t('Add address')}
              </Button>
            </div>

            {addresses.length === 0 ? (
              <button
                type="button"
                onClick={addAddress}
                className="flex w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-border bg-muted/20 px-4 py-5 text-sm font-medium text-muted-foreground transition hover:border-foreground hover:bg-muted/60 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <Plus className="h-4 w-4" />
                {t('Add an address')}
              </button>
            ) : (
              <div className="space-y-3">
                {addresses.map((address) => (
                  <AddressEditorCard
                    key={address.key}
                    address={address}
                    fields={activeFields}
                    onChange={(patch) => updateAddress(address.key, patch)}
                    onSetDefault={() => makeDefault(address.key)}
                    onRemove={() => removeAddress(address.key)}
                  />
                ))}
              </div>
            )}

            {fieldsQuery.isLoading && (
              <Skeleton className="h-16 w-full" />
            )}
            {fieldsQuery.isError && (
              <p className="text-xs text-destructive">
                {t('Could not load custom fields: {message}', { message: formatUnknownError(fieldsQuery.error) })}
              </p>
            )}
          </section>

          <section className="space-y-3">
            <p className="mono-label">{t('Notes')}</p>
            <Field label={t('Notes')} htmlFor="customer-notes" hint={t('Optional preferences or delivery details.')}>
              <Textarea
                id="customer-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('e.g. Prefers pickup after 5pm')}
                rows={3}
                dir="auto"
              />
            </Field>
          </section>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {customer ? t('Save changes') : t('Add customer')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function formatAttributeValue(def: AddressFieldDefinition, value: string): string {
  if (def.fieldType === 'checkbox') return value === 'true' ? t('Yes') : ''
  return value
}

function AddressDisplay({
  address,
  fields,
}: {
  address: Customer['addresses'][number]
  fields: AddressFieldDefinition[]
}) {
  const { language } = useLanguage()
  const locationText = formatLocation(address.location, language)
  const attributeRows = fields
    .map((def) => ({ def, value: formatAttributeValue(def, address.attributes[def.id] ?? '') }))
    .filter((row) => row.value)

  return (
    <div
      className={cn(
        'rounded-[10px] border border-border bg-card/70 p-3.5',
        address.isDefault && 'bg-muted/30',
      )}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {address.label && <Badge variant="secondary"><AutoBidi>{address.label}</AutoBidi></Badge>}
        {address.isDefault && (
          <Badge variant="secondary">
            <Star className="h-3 w-3 fill-current" />
            {t('Default')}
          </Badge>
        )}
      </div>
      <p dir="auto" className="text-sm font-medium leading-relaxed">{address.line1}</p>
      {address.line2 && <p dir="auto" className="mt-0.5 text-sm text-muted-foreground">{address.line2}</p>}
      {locationText && (
        <p className="mt-1 text-xs font-medium text-muted-foreground">{locationText}</p>
      )}
      {attributeRows.length > 0 && (
        <dl className="mt-3 grid gap-x-4 gap-y-1.5 border-t border-border/70 pt-2.5 text-xs sm:grid-cols-2">
          {attributeRows.map(({ def, value }) => (
            <div key={def.id} className="min-w-0">
              <dt className="text-muted-foreground">{def.name}</dt>
              <dd dir="auto" className="break-words font-medium text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

function CustomerDetailDialog({
  customer,
  onOpenChange,
}: {
  customer: Customer
  onOpenChange: (open: boolean) => void
}) {
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'EGP'
  const [detailId, setDetailId] = useState<string | null>(null)

  const fieldsQuery = useQuery({
    queryKey: ['address-fields'],
    queryFn: () => api.listAddressFields(),
  })
  const activeFields = (fieldsQuery.data ?? []).filter((f) => f.enabled)

  const ordersQuery = useQuery({
    queryKey: ['customer-orders', customer.id],
    queryFn: () => api.listOrdersByCustomer(customer.id),
  })

  const orders = [...(ordersQuery.data ?? [])].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  )

  return (
    <>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle><AutoBidi>{customer.name}</AutoBidi></DialogTitle>
              <Badge variant="secondary">
                {customer.type === 'business' ? (
                  <Building2 className="h-3 w-3" />
                ) : (
                  <User className="h-3 w-3" />
                )}
                {customer.type === 'business' ? t('Business') : t('Individual')}
              </Badge>
            </div>
            <DialogDescription>
              {customer.orderCount === 1
                ? t('Added {date} · {count} order', { date: formatDate(customer.createdAt), count: customer.orderCount })
                : t('Added {date} · {count} orders', { date: formatDate(customer.createdAt), count: customer.orderCount })}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            {(customer.phone || customer.phone2 || customer.email) && (
              <div className="grid gap-2 rounded-[10px] border border-border p-3.5 text-sm sm:grid-cols-2">
                {customer.phone && (
                  <p className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <Ltr className="tabular-nums">{customer.phone}</Ltr>
                  </p>
                )}
                {customer.phone2 && (
                  <p className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <Ltr className="tabular-nums">{customer.phone2}</Ltr>
                  </p>
                )}
                {customer.email && (
                  <p className="flex items-center gap-2 break-all sm:col-span-2">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <Ltr>{customer.email}</Ltr>
                  </p>
                )}
              </div>
            )}

            <div>
              <p className="mono-label mb-2">{t('Addresses')}</p>
              {customer.addresses.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('No addresses on file.')}</p>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {customer.addresses.map((address) => (
                    <AddressDisplay key={address.id} address={address} fields={activeFields} />
                  ))}
                </div>
              )}
            </div>

            {customer.notes && (
              <div>
                <p className="mono-label mb-2">{t('Notes')}</p>
                <p dir="auto" className="whitespace-pre-wrap rounded-[10px] border border-border p-3.5 text-sm leading-relaxed text-muted-foreground">
                  {customer.notes}
                </p>
              </div>
            )}

            <div>
              <p className="mono-label mb-2">{t('Order history')}</p>
              {ordersQuery.isLoading ? (
                <LoadingState label={t('Loading orders…')} />
              ) : ordersQuery.isError ? (
                <ErrorState
                  message={formatUnknownError(ordersQuery.error)}
                  onRetry={() => void ordersQuery.refetch()}
                />
              ) : orders.length === 0 ? (
                <div className="rounded-[10px] border border-dashed border-border py-7 text-center text-sm text-muted-foreground">
                  <ShoppingBag className="mx-auto mb-2 h-5 w-5" />
                  {t('This customer has no linked orders yet. Walk-in orders can be assigned to a customer from the Orders page.')}
                </div>
              ) : (
                <div className="overflow-hidden rounded-[10px] border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>{t('Order')}</TableHead>
                        <TableHead>{t('Date')}</TableHead>
                        <TableHead>{t('Status')}</TableHead>
                        <TableHead className="text-end">{t('Total')}</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {orders.map((order) => (
                        <TableRow key={order.id} className="hover:bg-transparent">
                          <TableCell>
                            <Ltr className="font-mono text-xs font-semibold">{`#${shortId(order.id)}`}</Ltr>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm text-muted-foreground tabular-nums">
                            {formatDateTime(order.createdAt)}
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={order.status} />
                          </TableCell>
                          <TableCell className="text-end text-sm font-medium tabular-nums">
                            <Money cents={order.totalCents} currency={currency} />
                          </TableCell>
                          <TableCell className="text-end">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDetailId(order.id)}
                              aria-label={t('View order {id}', { id: shortId(order.id) })}
                            >
                              <Eye className="h-3.5 w-3.5" />
                              {t('View')}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {detailId && (
        <OrderDetailDialog
          orderId={detailId}
          currency={currency}
          onOpenChange={(open) => {
            if (!open) setDetailId(null)
          }}
        />
      )}
    </>
  )
}

function defaultAddress(customer: Customer) {
  return customer.addresses.find((a) => a.isDefault) ?? customer.addresses[0]
}

export default function CustomersPage() {
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [viewing, setViewing] = useState<Customer | null>(null)

  const customersQuery = useQuery({
    queryKey: ['customers', debouncedSearch],
    queryFn: () => api.listCustomers(debouncedSearch),
  })

  const customers = customersQuery.data ?? []

  return (
    <div>
      <PageHeader
        title={t('Customers')}
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setFormOpen(true)
            }}
          >
            <UserPlus className="h-4 w-4" />
            {t('Add customer')}
          </Button>
        }
      />

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search name, phone, address or landmark…')}
            className="ps-9"
            dir="auto"
          />
        </div>
        <Button
          variant="outline"
          size="icon"
          title={t('Refresh customers')}
          aria-label={t('Refresh customers')}
          onClick={() => void customersQuery.refetch()}
        >
          <RefreshCw className={cn('h-4 w-4', customersQuery.isFetching && 'animate-spin')} />
        </Button>
      </div>

      <div className="overflow-hidden rounded-[10px] border border-border bg-card">
        {customersQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : customersQuery.isError ? (
          <ErrorState
            message={formatUnknownError(customersQuery.error)}
            onRetry={() => void customersQuery.refetch()}
          />
        ) : customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={search ? t('No matching customers') : t('No customers yet')}
            description={
              search
                ? t('Try a different name, phone number, address or landmark.')
                : t('Add customers to speed up repeat orders and keep their order history in one place.')
            }
            action={
              !search ? (
                <Button
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  <UserPlus className="h-4 w-4" />
                  {t('Add customer')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Customer')}</TableHead>
                <TableHead>{t('Contact')}</TableHead>
                <TableHead>{t('Address')}</TableHead>
                <TableHead>{t('Orders')}</TableHead>
                <TableHead className="text-end">{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((customer) => {
                const address = defaultAddress(customer)
                return (
                  <TableRow key={customer.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
                          {initials(customer.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <AutoBidi className="truncate text-sm font-medium">{customer.name}</AutoBidi>
                            <Badge variant="secondary">
                              {customer.type === 'business' ? t('Business') : t('Individual')}
                            </Badge>
                          </div>
                          <p className="text-[11px] leading-tight text-muted-foreground">
                            {t('Added {date}', { date: formatDate(customer.createdAt) })}
                            {customer.notes && (
                              <>
                                {' · '}
                                <AutoBidi>{customer.notes}</AutoBidi>
                              </>
                            )}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="space-y-0.5 text-xs text-muted-foreground">
                        {customer.email && (
                          <p className="flex items-center gap-1.5">
                            <Mail className="h-3 w-3 shrink-0" />
                            <Ltr className="truncate">{customer.email}</Ltr>
                          </p>
                        )}
                        {customer.phone && (
                          <p className="flex items-center gap-1.5">
                            <Phone className="h-3 w-3 shrink-0" />
                            <Ltr className="tabular-nums">{customer.phone}</Ltr>
                          </p>
                        )}
                        {customer.phone2 && (
                          <p className="flex items-center gap-1.5">
                            <Phone className="h-3 w-3 shrink-0" />
                            <Ltr className="tabular-nums">{customer.phone2}</Ltr>
                          </p>
                        )}
                        {!customer.email && !customer.phone && !customer.phone2 && <span>—</span>}
                      </div>
                    </TableCell>
                    <TableCell>
                      {address ? (
                        <div className="max-w-[240px] text-xs">
                          <p className="flex items-center gap-1.5 text-foreground">
                            <MapPin className="h-3 w-3 shrink-0 text-muted-foreground" />
                            <span className="truncate font-medium">
                              <AutoBidi>{address.line1}</AutoBidi>
                            </span>
                          </p>
                          <p className="mt-0.5 truncate text-muted-foreground">
                            {address.label || address.line2 ? (
                              <>
                                {address.label && <AutoBidi>{address.label}</AutoBidi>}
                                {address.label && address.line2 && ' · '}
                                {address.line2 && <AutoBidi>{address.line2}</AutoBidi>}
                              </>
                            ) : customer.addresses.length > 1 ? (
                              t('{count} addresses', { count: customer.addresses.length })
                            ) : (
                              ''
                            )}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('No address')}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant={customer.orderCount > 0 ? 'secondary' : 'ghost'}
                        size="sm"
                        onClick={() => setViewing(customer)}
                        title={t('View customer details and order history')}
                        aria-label={customer.orderCount === 1
                          ? t('View {count} order for {name}', { count: customer.orderCount, name: customer.name })
                          : t('View {count} orders for {name}', { count: customer.orderCount, name: customer.name })}
                      >
                        <ShoppingBag className="h-3.5 w-3.5" />
                        <span className="tabular-nums">{customer.orderCount}</span>
                      </Button>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setViewing(customer)}
                          title={t('Customer details')}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {t('View')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => {
                            setEditing(customer)
                            setFormOpen(true)
                          }}
                          title={t('Edit customer')}
                          aria-label={t('Edit {name}', { name: customer.name })}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {formOpen && (
        <CustomerFormDialog
          customer={editing}
          onOpenChange={(open) => {
            setFormOpen(open)
            if (!open) setEditing(null)
          }}
        />
      )}
      {viewing && (
        <CustomerDetailDialog
          customer={viewing}
          onOpenChange={(open) => {
            if (!open) setViewing(null)
          }}
        />
      )}
    </div>
  )
}
