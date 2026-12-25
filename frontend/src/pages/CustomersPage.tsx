import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2,
  CheckSquare,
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
  Customer,
  CustomerType,
} from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { formatDate, formatDateTime, formatMoney, initials, shortId } from '../lib/utils'
import { OrderDetailDialog } from '../components/orders/OrderDetailDialog'
import { EmptyState, ErrorState, Field, LoadingState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Input, Textarea } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { cn } from '../lib/utils'

interface AddressDraft {
  key: string
  id?: string
  label: string
  line1: string
  line2: string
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
    isDefault: address.isDefault,
    attributes: { ...address.attributes },
  }))
}

function AddressFieldInput({
  def,
  value,
  onChange,
}: {
  def: AddressFieldDefinition
  value: string
  onChange: (value: string) => void
}) {
  const id = `address-field-${def.id}`
  const label = `${def.name}${def.required ? ' *' : ''}`

  if (def.fieldType === 'checkbox') {
    const checked = value === 'true'
    return (
      <label
        htmlFor={id}
        className="flex cursor-pointer items-center justify-between gap-3 self-end rounded-[12px] border border-border bg-card px-3.5 py-2.5"
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          <CheckSquare className="h-3.5 w-3.5 text-muted-foreground" />
          {label}
        </span>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked ? 'true' : '')}
          className="h-4 w-4 accent-[var(--primary)]"
        />
      </label>
    )
  }

  if (def.fieldType === 'textarea') {
    return (
      <Field label={label} htmlFor={id} className="sm:col-span-2">
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder={`Enter ${def.name.toLowerCase()}`}
        />
      </Field>
    )
  }

  if (def.fieldType === 'dropdown') {
    const UNSET = '__unset__'
    return (
      <Field label={label} htmlFor={id}>
        <Select
          value={value || UNSET}
          onValueChange={(next) => onChange(next === UNSET ? '' : next)}
        >
          <SelectTrigger id={id}>
            <SelectValue placeholder="Select…" />
          </SelectTrigger>
          <SelectContent>
            {!def.required && (
              <SelectItem value={UNSET}>
                <span className="text-muted-foreground">Not set</span>
              </SelectItem>
            )}
            {def.options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    )
  }

  return (
    <Field label={label} htmlFor={id}>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode={def.fieldType === 'number' ? 'decimal' : undefined}
        maxLength={def.fieldType === 'number' ? 50 : 255}
        placeholder={`Enter ${def.name.toLowerCase()}`}
      />
    </Field>
  )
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
  return (
    <div
      className={cn(
        'space-y-3 rounded-[14px] border bg-card/70 p-3.5 sm:p-4',
        address.isDefault ? 'border-primary/35' : 'border-border',
      )}
    >
      <div className="flex items-center gap-2">
        <div
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]',
            address.isDefault ? 'bg-primary/12 text-primary' : 'bg-muted text-muted-foreground',
          )}
        >
          <Icon className="h-4 w-4" />
        </div>
        <Input
          value={address.label}
          onChange={(e) => onChange({ label: e.target.value })}
          placeholder="Label — e.g. Home, Shop, Warehouse"
          maxLength={100}
          aria-label="Address label"
          className="h-9"
        />
        <Button
          type="button"
          variant={address.isDefault ? 'secondary' : 'ghost'}
          size="sm"
          onClick={onSetDefault}
          disabled={address.isDefault}
          title={address.isDefault ? 'Default address' : 'Make default address'}
          aria-label={address.isDefault ? 'Default address' : 'Make default address'}
          aria-pressed={address.isDefault}
          className={cn(address.isDefault && 'text-primary')}
        >
          <Star className={cn('h-3.5 w-3.5', address.isDefault && 'fill-current')} />
          <span className="hidden sm:inline">{address.isDefault ? 'Default' : 'Set default'}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onRemove}
          title="Remove address"
          aria-label="Remove address"
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      <Field label="Address line 1 *" htmlFor={`${address.key}-line1`}>
        <Input
          id={`${address.key}-line1`}
          value={address.line1}
          onChange={(e) => onChange({ line1: e.target.value })}
          placeholder="Street, building, apartment…"
          maxLength={255}
        />
      </Field>
      <Field
        label="Address line 2 / Landmark"
        htmlFor={`${address.key}-line2`}
        hint="Optional — nearby landmark or extra address details."
      >
        <Input
          id={`${address.key}-line2`}
          value={address.line2}
          onChange={(e) => onChange({ line2: e.target.value })}
          placeholder="e.g. Next to the central pharmacy"
          maxLength={255}
        />
      </Field>

      {fields.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((def) => (
            <AddressFieldInput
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
      if (!trimmedName) throw new Error('Customer name is required.')
      const trimmedEmail = email.trim()
      if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        throw new Error('Enter a valid email address or leave the field empty.')
      }
      if (addresses.some((address) => !address.line1.trim())) {
        throw new Error('Every address needs an address line 1, or remove the empty address.')
      }
      for (const address of addresses) {
        for (const def of activeFields) {
          if (!def.required) continue
          const value = (address.attributes[def.id] ?? '').trim()
          if (def.fieldType === 'checkbox' ? value !== 'true' : !value) {
            throw new Error(`“${def.name}” is required on every address.`)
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
      void queryClient.invalidateQueries({ queryKey: ['customers'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      toast({
        title: customer ? 'Customer updated' : 'Customer added',
        description: `${saved.name} has been saved.`,
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  const errorMessage = localError || (mutation.isError ? (mutation.error as Error).message : '')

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
          <DialogTitle>{customer ? 'Edit customer' : 'Add customer'}</DialogTitle>
          <DialogDescription>
            {customer
              ? 'Update this customer’s details, addresses and notes.'
              : 'Keep a record of the people and businesses you sell to, with as many addresses as they need.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}

          <section className="space-y-4">
            <div>
              <p className="kicker mb-2">Identity</p>
              <div className="inline-flex rounded-full border border-border bg-muted/50 p-1">
                {(
                  [
                    { value: 'individual', label: 'Individual', icon: User },
                    { value: 'business', label: 'Business', icon: Building2 },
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
                        'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                        active
                          ? 'bg-card text-foreground shadow-sm'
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
              label={type === 'business' ? 'Business name *' : 'Full name *'}
              htmlFor="customer-name"
            >
              <Input
                id="customer-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={type === 'business' ? 'e.g. Meridien Goods Co.' : 'e.g. Ada Lovelace'}
                maxLength={255}
                autoFocus
              />
            </Field>
          </section>

          <section className="space-y-3">
            <p className="kicker">Contact</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Phone" htmlFor="customer-phone" hint="Optional.">
                <Input
                  id="customer-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 555 0100"
                  maxLength={50}
                />
              </Field>
              <Field label="Second phone" htmlFor="customer-phone2" hint="Optional.">
                <Input
                  id="customer-phone2"
                  value={phone2}
                  onChange={(e) => setPhone2(e.target.value)}
                  placeholder="+1 555 0101"
                  maxLength={50}
                />
              </Field>
              <Field label="Email" htmlFor="customer-email" hint="Optional." className="sm:col-span-2">
                <Input
                  id="customer-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ada@example.com"
                  maxLength={255}
                />
              </Field>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="kicker">Addresses</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Optional — a customer can have zero or many addresses.
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={addAddress}>
                <Plus className="h-3.5 w-3.5" />
                Add address
              </Button>
            </div>

            {addresses.length === 0 ? (
              <button
                type="button"
                onClick={addAddress}
                className="flex w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-border bg-muted/20 px-4 py-5 text-sm font-medium text-muted-foreground transition hover:border-primary/40 hover:bg-primary/5 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <Plus className="h-4 w-4" />
                Add an address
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
                Could not load custom fields: {(fieldsQuery.error as Error).message}
              </p>
            )}
          </section>

          <section className="space-y-3">
            <p className="kicker">Notes</p>
            <Field label="Notes" htmlFor="customer-notes" hint="Optional preferences or delivery details.">
              <Textarea
                id="customer-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Prefers pickup after 5pm"
                rows={3}
              />
            </Field>
          </section>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {customer ? 'Save changes' : 'Add customer'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function formatAttributeValue(def: AddressFieldDefinition, value: string): string {
  if (def.fieldType === 'checkbox') return value === 'true' ? 'Yes' : ''
  return value
}

function AddressDisplay({
  address,
  fields,
}: {
  address: Customer['addresses'][number]
  fields: AddressFieldDefinition[]
}) {
  const attributeRows = fields
    .map((def) => ({ def, value: formatAttributeValue(def, address.attributes[def.id] ?? '') }))
    .filter((row) => row.value)

  return (
    <div
      className={cn(
        'rounded-[14px] border bg-card/70 p-3.5',
        address.isDefault ? 'border-primary/35' : 'border-border',
      )}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {address.label && <Badge>{address.label}</Badge>}
        {address.isDefault && (
          <Badge variant="secondary">
            <Star className="h-3 w-3 fill-current" />
            Default
          </Badge>
        )}
      </div>
      <p className="text-sm font-medium leading-relaxed">{address.line1}</p>
      {address.line2 && <p className="mt-0.5 text-sm text-muted-foreground">{address.line2}</p>}
      {attributeRows.length > 0 && (
        <dl className="mt-3 grid gap-x-4 gap-y-1.5 border-t border-border/70 pt-2.5 text-xs sm:grid-cols-2">
          {attributeRows.map(({ def, value }) => (
            <div key={def.id} className="min-w-0">
              <dt className="text-muted-foreground">{def.name}</dt>
              <dd className="break-words font-medium text-foreground">{value}</dd>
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
  const currency = settings?.currency ?? 'USD'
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
              <DialogTitle>{customer.name}</DialogTitle>
              <Badge variant={customer.type === 'business' ? 'default' : 'secondary'}>
                {customer.type === 'business' ? (
                  <Building2 className="h-3 w-3" />
                ) : (
                  <User className="h-3 w-3" />
                )}
                {customer.type === 'business' ? 'Business' : 'Individual'}
              </Badge>
            </div>
            <DialogDescription>
              Added {formatDate(customer.createdAt)} · {customer.orderCount}{' '}
              {customer.orderCount === 1 ? 'order' : 'orders'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            {(customer.phone || customer.phone2 || customer.email) && (
              <div className="grid gap-2 rounded-[14px] border border-border p-3.5 text-sm sm:grid-cols-2">
                {customer.phone && (
                  <p className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span>{customer.phone}</span>
                  </p>
                )}
                {customer.phone2 && (
                  <p className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span>{customer.phone2}</span>
                  </p>
                )}
                {customer.email && (
                  <p className="flex items-center gap-2 break-all sm:col-span-2">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span>{customer.email}</span>
                  </p>
                )}
              </div>
            )}

            <div>
              <p className="kicker mb-2">Addresses</p>
              {customer.addresses.length === 0 ? (
                <p className="text-sm text-muted-foreground">No addresses on file.</p>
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
                <p className="kicker mb-2">Notes</p>
                <p className="whitespace-pre-wrap rounded-[14px] border border-border p-3.5 text-sm leading-relaxed text-muted-foreground">
                  {customer.notes}
                </p>
              </div>
            )}

            <div>
              <p className="kicker mb-2">Order history</p>
              {ordersQuery.isLoading ? (
                <LoadingState label="Loading orders…" />
              ) : ordersQuery.isError ? (
                <ErrorState
                  message={(ordersQuery.error as Error).message}
                  onRetry={() => void ordersQuery.refetch()}
                />
              ) : orders.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-border py-7 text-center text-sm text-muted-foreground">
                  <ShoppingBag className="mx-auto mb-2 h-5 w-5" />
                  This customer has no linked orders yet. Walk-in orders can be assigned to a
                  customer from the Orders page.
                </div>
              ) : (
                <div className="overflow-hidden rounded-[14px] border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Order</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-end">Total</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {orders.map((order) => (
                        <TableRow key={order.id} className="hover:bg-transparent">
                          <TableCell className="font-mono text-xs font-semibold">
                            #{shortId(order.id)}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {formatDateTime(order.createdAt)}
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={order.status} />
                          </TableCell>
                          <TableCell className="text-end text-sm font-medium">
                            {formatMoney(order.totalCents, currency)}
                          </TableCell>
                          <TableCell className="text-end">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDetailId(order.id)}
                              aria-label={`View order ${shortId(order.id)}`}
                            >
                              <Eye className="h-3.5 w-3.5" />
                              View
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
        title="Customers"
        description="Track the people and businesses you sell to, with multiple addresses and custom fields. Customers are optional at checkout."
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setFormOpen(true)
            }}
          >
            <UserPlus className="h-4 w-4" />
            Add customer
          </Button>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, address or landmark…"
              className="ps-9"
            />
          </div>
          <Button
            variant="outline"
            size="icon"
            title="Refresh customers"
            aria-label="Refresh customers"
            onClick={() => void customersQuery.refetch()}
          >
            <RefreshCw className={cn('h-4 w-4', customersQuery.isFetching && 'animate-spin')} />
          </Button>
        </div>

        {customersQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : customersQuery.isError ? (
          <ErrorState
            message={(customersQuery.error as Error).message}
            onRetry={() => void customersQuery.refetch()}
          />
        ) : customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={search ? 'No matching customers' : 'No customers yet'}
            description={
              search
                ? 'Try a different name, phone number, address or landmark.'
                : 'Add customers to speed up repeat orders and keep their order history in one place.'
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
                  Add customer
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Customer</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Address</TableHead>
                <TableHead>Orders</TableHead>
                <TableHead className="text-end">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((customer) => {
                const address = defaultAddress(customer)
                return (
                  <TableRow key={customer.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                          {initials(customer.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-medium">{customer.name}</p>
                            <Badge variant={customer.type === 'business' ? 'default' : 'outline'}>
                              {customer.type === 'business' ? 'Business' : 'Individual'}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Added {formatDate(customer.createdAt)}
                            {customer.notes ? ` · ${customer.notes}` : ''}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="space-y-0.5 text-xs text-muted-foreground">
                        {customer.email && (
                          <p className="flex items-center gap-1.5">
                            <Mail className="h-3 w-3 shrink-0" />
                            <span className="truncate">{customer.email}</span>
                          </p>
                        )}
                        {customer.phone && (
                          <p className="flex items-center gap-1.5">
                            <Phone className="h-3 w-3 shrink-0" />
                            <span>{customer.phone}</span>
                          </p>
                        )}
                        {customer.phone2 && (
                          <p className="flex items-center gap-1.5">
                            <Phone className="h-3 w-3 shrink-0" />
                            <span>{customer.phone2}</span>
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
                            <span className="truncate font-medium">{address.line1}</span>
                          </p>
                          <p className="mt-0.5 truncate text-muted-foreground">
                            {[address.label, address.line2].filter(Boolean).join(' · ') ||
                              (customer.addresses.length > 1
                                ? `${customer.addresses.length} addresses`
                                : '')}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">No address</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant={customer.orderCount > 0 ? 'secondary' : 'ghost'}
                        size="sm"
                        onClick={() => setViewing(customer)}
                        title="View customer details and order history"
                        aria-label={`View ${customer.orderCount} order${customer.orderCount === 1 ? '' : 's'} for ${customer.name}`}
                      >
                        <ShoppingBag className="h-3.5 w-3.5" />
                        {customer.orderCount}
                      </Button>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setViewing(customer)}
                          title="Customer details"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => {
                            setEditing(customer)
                            setFormOpen(true)
                          }}
                          title="Edit customer"
                          aria-label={`Edit ${customer.name}`}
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
      </Card>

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
