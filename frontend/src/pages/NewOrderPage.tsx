import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronDown,
  Loader2,
  MapPin,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  User,
  UserPlus,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { invalidateOrderData } from '../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import type { Customer, CustomerType, PaymentMethod, Product } from '../lib/types'
import {
  derivedPaymentStatus,
  PAYMENT_METHODS,
  paymentMethodLabel,
  paymentStatusLabel,
} from '../lib/payment'
import { centsToInput, cn, formatMoney, parseMoneyToCents, shortId } from '../lib/utils'
import { formatLocation } from '../lib/address'
import { AutoBidi, Ltr, Money, RichText } from '../components/Bidi'
import { Field, LoadingState, ErrorState, PageHeader } from '../components/shared'
import { DeliveryFeeControl } from '../components/orders/DeliveryFeeControl'
import { activeVariants, choicesForOption, resolveVariant } from '../components/orders/orderLines'
import {
  OrderAddressPicker,
  selectionToInput,
  validateOrderAddressSelection,
  type OrderAddressSelection,
} from '../components/orders/OrderAddressPicker'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Input, Textarea } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { useToast } from '../components/ui/toast'

interface LineDraft {
  key: number
  productId: string
  selections: Record<string, string>
  quantity: string
}

let lineKeySeed = 1
function newLine(): LineDraft {
  return { key: lineKeySeed++, productId: '', selections: {}, quantity: '1' }
}

const WALK_IN = '__walkin__'

function ProductSearchPicker({
  products,
  value,
  currency,
  onSelect,
  lineNumber,
}: {
  products: Product[]
  value: string
  currency: string
  onSelect: (productId: string) => void
  lineNumber: number
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const selected = products.find((product) => product.id === value)

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return products
    return products.filter((product) => {
      const inName = product.name.toLowerCase().includes(query)
      const inDescription = product.description.toLowerCase().includes(query)
      const inSku = product.variants.some((variant) => variant.sku.toLowerCase().includes(query))
      return inName || inDescription || inSku
    })
  }, [products, search])

  return (
    <div className="min-w-[190px] flex-1">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={open ? search : selected?.name ?? ''}
          onFocus={() => {
            setOpen(true)
            setSearch('')
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onChange={(event) => {
            setSearch(event.target.value)
            setOpen(true)
          }}
          placeholder={t('Search products by name, description or SKU…')}
          className="ps-8"
          aria-label={t('Search products for line {count}', { count: lineNumber })}
          dir="auto"
        />
        <ChevronDown className="pointer-events-none absolute end-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      </div>
      {open && (
        <div
          className="mt-1 max-h-64 overflow-y-auto rounded-[10px] border border-border bg-card p-1 shadow-[var(--shadow)]"
          role="listbox"
          aria-label={t('Product results')}
          onMouseDown={(event) => event.preventDefault()}
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">
              {t('No matching products.')}
            </p>
          ) : (
            filtered.map((product) => {
              const active = activeVariants(product)
              const totalStock = active.reduce((sum, variant) => sum + variant.stockQty, 0)
              const simple = product.options.length === 0
              const simpleVariant = simple ? active[0] : undefined
              const soldOut =
                active.length === 0 ||
                (simple && !!simpleVariant && simpleVariant.stockQty <= 0) ||
                (!simple && totalStock <= 0)
              const isSelected = product.id === value
              return (
                <button
                  key={product.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onSelect(product.id)
                    setOpen(false)
                    setSearch('')
                  }}
                  className={cn(
                    'flex w-full items-start justify-between gap-3 rounded-[6px] px-3 py-2 text-start text-sm transition-colors hover:bg-muted',
                    isSelected && 'bg-muted/60',
                  )}
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 font-medium">
                      {isSelected && <Check className="h-3.5 w-3.5 text-foreground" />}
                      <AutoBidi className="truncate">{product.name}</AutoBidi>
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                      {simple && simpleVariant ? (
                        <>
                          <Ltr className="font-mono">{simpleVariant.sku}</Ltr> ·{' '}
                          <Money cents={simpleVariant.priceCents} currency={currency} /> ·{' '}
                          {t('{stock} in stock', { stock: simpleVariant.stockQty })}
                        </>
                      ) : (
                        <>
                          {active.length === 1
                            ? t('{count} variant', { count: active.length })
                            : t('{count} variants', { count: active.length })}{' '}
                          · {t('{stock} in stock', { stock: totalStock })}
                        </>
                      )}
                    </span>
                  </span>
                  {soldOut && (
                    <span className="badge inline-block shrink-0 whitespace-nowrap rounded-[6px] bg-destructive-soft px-2 py-0.5 text-[10px] font-semibold text-destructive">
                      {t('Out of stock')}
                    </span>
                  )}
                </button>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}

function StepLabel({ step }: { step: number }) {
  return (
    <p className="mono-label mb-1">
      {t('Step {count}', { count: step })}
    </p>
  )
}

export default function NewOrderPage({
  currency,
  defaultDeliveryFeeCents = 0,
  onBack,
  onPlaced,
}: {
  currency: string
  defaultDeliveryFeeCents?: number
  onBack: () => void
  onPlaced: (orderId: string) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { language } = useLanguage()

  const productsQuery = useQuery({
    queryKey: ['products', '', false],
    queryFn: () => api.listProducts('', false),
  })
  const customersQuery = useQuery({
    queryKey: ['customers', ''],
    queryFn: () => api.listCustomers(''),
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const addressFieldsQuery = useQuery({
    queryKey: ['address-fields'],
    queryFn: () => api.listAddressFields(),
  })

  const products = productsQuery.data ?? []
  const customers = customersQuery.data ?? []
  const addressFields = addressFieldsQuery.data ?? []
  const productByID = useMemo(() => {
    const map = new Map<string, Product>()
    for (const product of products) map.set(product.id, product)
    return map
  }, [products])

  const [customerId, setCustomerId] = useState(WALK_IN)
  const [customerSearch, setCustomerSearch] = useState('')
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false)
  const [newCustomerOpen, setNewCustomerOpen] = useState(false)
  const [newCustomerType, setNewCustomerType] = useState<CustomerType>('individual')
  const [newCustomerName, setNewCustomerName] = useState('')
  const [newCustomerPhone, setNewCustomerPhone] = useState('')
  const [newCustomerPhone2, setNewCustomerPhone2] = useState('')
  const [newCustomerEmail, setNewCustomerEmail] = useState('')
  const [newCustomerNotes, setNewCustomerNotes] = useState('')
  const [addressSelection, setAddressSelection] = useState<OrderAddressSelection>({ mode: 'none' })
  const [deliveryFeeEnabled, setDeliveryFeeEnabled] = useState(defaultDeliveryFeeCents > 0)
  const [deliveryFeeInput, setDeliveryFeeInput] = useState(
    defaultDeliveryFeeCents > 0 ? centsToInput(defaultDeliveryFeeCents) : '',
  )
  const [notes, setNotes] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cod')
  const [lines, setLines] = useState<LineDraft[]>(() => [newLine()])
  const [localError, setLocalError] = useState('')

  const selectedCustomer = customers.find((customer) => customer.id === customerId) ?? null

  const filteredCustomers = useMemo(() => {
    const query = customerSearch.trim().toLowerCase()
    if (!query) return customers
    return customers.filter((customer) => {
      const addressText = customer.addresses
        .map((address) =>
          [address.label, address.line1, address.line2, formatLocation(address.location, language)].join(' '),
        )
        .join(' ')
      return (
        customer.name.toLowerCase().includes(query) ||
        customer.phone.toLowerCase().includes(query) ||
        customer.phone2.toLowerCase().includes(query) ||
        customer.email.toLowerCase().includes(query) ||
        addressText.toLowerCase().includes(query)
      )
    })
  }, [customers, customerSearch, language])

  function resetDeliveryFee() {
    const preset = defaultDeliveryFeeCents > 0 ? defaultDeliveryFeeCents : 0
    setDeliveryFeeEnabled(preset > 0)
    setDeliveryFeeInput(preset > 0 ? centsToInput(preset) : '')
  }

  function applyCustomer(nextId: string, customerList: Customer[] = customers) {
    setCustomerId(nextId)
    setCustomerPickerOpen(false)
    setCustomerSearch('')
    if (nextId === WALK_IN) {
      setAddressSelection({ mode: 'none' })
      resetDeliveryFee()
      return
    }
    const customer = customerList.find((entry) => entry.id === nextId)
    const preferred =
      customer?.addresses.find((address) => address.isDefault) ?? customer?.addresses[0]
    if (preferred) {
      setAddressSelection({ mode: 'saved', addressId: preferred.id })
      resetDeliveryFee()
    } else {
      setAddressSelection({ mode: 'none' })
      resetDeliveryFee()
    }
  }

  function handleAddressChange(next: OrderAddressSelection) {
    const hadAddress = addressSelection.mode !== 'none'
    const hasAddress = next.mode !== 'none'
    setAddressSelection(next)
    setLocalError('')
    if (!hasAddress) resetDeliveryFee()
    else if (!hadAddress) resetDeliveryFee()
  }

  const createCustomerMutation = useMutation({
    mutationFn: () => {
      const name = newCustomerName.trim()
      if (!name) throw new Error(t('Customer name is required.'))
      const email = newCustomerEmail.trim()
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error(t('Enter a valid email address or leave the field empty.'))
      }
      return api.createCustomer({
        type: newCustomerType,
        name,
        phone: newCustomerPhone.trim(),
        phone2: newCustomerPhone2.trim(),
        email,
        notes: newCustomerNotes.trim(),
        addresses: [],
      })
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
      queryClient.setQueryData<Customer[]>(['customers', ''], (current) => {
        if (!current) return [saved]
        if (current.some((entry) => entry.id === saved.id)) return current
        return [...current, saved].sort((a, b) => a.name.localeCompare(b.name))
      })
      setNewCustomerOpen(false)
      setNewCustomerType('individual')
      setNewCustomerName('')
      setNewCustomerPhone('')
      setNewCustomerPhone2('')
      setNewCustomerEmail('')
      setNewCustomerNotes('')
      setLocalError('')
      const nextList = [...customers, saved]
      applyCustomer(saved.id, nextList)
      toast({
        title: t('Customer added'),
        description: (
          <RichText
            template={t('{name} is selected for this order.')}
            params={{ name: saved.name }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
    },
    onError: (error) => setLocalError(formatUnknownError(error)),
  })

  const hasDeliveryAddress = addressSelection.mode !== 'none'
  const chargeDeliveryFee = hasDeliveryAddress && deliveryFeeEnabled
  const parsedDeliveryFee = chargeDeliveryFee ? parseMoneyToCents(deliveryFeeInput) : 0
  const deliveryFeeCents = parsedDeliveryFee ?? 0

  const parsedLines = lines.map((line) => {
    const product = line.productId ? productByID.get(line.productId) : undefined
    const variant = resolveVariant(product, line.selections)
    const rawQty = line.quantity.trim()
    const qty = /^\d+$/.test(rawQty) ? Number(rawQty) : 0
    return { line, product, variant, qty, valid: !!variant && qty > 0 }
  })
  const previewSubtotal = parsedLines.reduce(
    (sum, entry) => sum + (entry.variant ? entry.variant.priceCents * entry.qty : 0),
    0,
  )
  const previewTotal = previewSubtotal + deliveryFeeCents

  const mutation = useMutation({
    mutationFn: async () => {
      if (lines.length === 0) throw new Error(t('Add at least one product to the order.'))
      for (const entry of parsedLines) {
        if (!entry.product) throw new Error(t('Select a product for every line item.'))
        if (!entry.variant) {
          throw new Error(t('Select all options for {name}.', { name: entry.product.name }))
        }
        if (entry.variant.stockQty <= 0) {
          const label = entry.variant.label
            ? `${entry.product.name} — ${entry.variant.label}`
            : `${entry.product.name} (${entry.variant.sku})`
          throw new Error(t('{label} is out of stock.', { label }))
        }
        if (entry.qty <= 0) {
          throw new Error(t('Enter a positive whole quantity for {sku}.', { sku: entry.variant.sku }))
        }
        if (entry.qty > entry.variant.stockQty) {
          throw new Error(
            entry.variant.stockQty === 1
              ? t('Only {count} unit of {name} are in stock.', {
                  count: entry.variant.stockQty,
                  name: `${entry.product.name}${entry.variant.label ? ` (${entry.variant.label})` : ''}`,
                })
              : t('Only {count} units of {name} are in stock.', {
                  count: entry.variant.stockQty,
                  name: `${entry.product.name}${entry.variant.label ? ` (${entry.variant.label})` : ''}`,
                }),
          )
        }
      }
      const addressError = validateOrderAddressSelection(addressSelection, addressFields)
      if (addressError) throw new Error(addressError)
      if (chargeDeliveryFee && parsedDeliveryFee === null) {
        throw new Error(t('Enter a valid delivery fee with up to 2 decimal places.'))
      }
      const payload: import('../lib/types').PlaceOrderInput = {
        customerId: customerId === WALK_IN ? '' : customerId,
        notes: notes.trim(),
        paymentMethod,
        paymentStatus: derivedPaymentStatus(paymentMethod),
        lines: parsedLines.map((entry) => ({ sku: entry.variant!.sku, quantity: entry.qty })),
        deliveryAddress: selectionToInput(addressSelection),
        deliveryFeeCents,
      }
      if (chargeDeliveryFee) {
        payload.shippingMethod = 'fixed'
      }
      return api.placeOrder(payload)
    },
    onSuccess: (order) => {
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['customers'] })
      toast({
        title: (
          <RichText
            template={t('Order #{id} placed')}
            params={{ id: shortId(order.id) }}
            ltr={['id']}
          />
        ),
        description:
          order.itemCount === 1 ? (
            <RichText
              template={t('{count} item · {total}')}
              params={{
                count: order.itemCount,
                total: <Money cents={order.totalCents} currency={currency} />,
              }}
            />
          ) : (
            <RichText
              template={t('{count} items · {total}')}
              params={{
                count: order.itemCount,
                total: <Money cents={order.totalCents} currency={currency} />,
              }}
            />
          ),
        variant: 'success',
      })
      onPlaced(order.id)
    },
  })

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

  function updateLine(key: number, patch: Partial<LineDraft>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)))
    setLocalError('')
  }

  function selectProduct(line: LineDraft, productId: string) {
    updateLine(line.key, { productId, selections: {} })
  }

  function selectOption(line: LineDraft, product: Product, optionIndex: number, value: string) {
    const option = product.options[optionIndex]
    if (!option) return
    const nextSelections: Record<string, string> = {}
    for (let i = 0; i < optionIndex; i += 1) {
      const earlier = product.options[i]
      if (line.selections[earlier.key]) nextSelections[earlier.key] = line.selections[earlier.key]
    }
    nextSelections[option.key] = value
    updateLine(line.key, { selections: nextSelections })
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    mutation.mutate()
  }

  const placeOrderButton = (
    <Button
      type="submit"
      size="lg"
      className="w-full"
      disabled={mutation.isPending || products.length === 0 || lines.length === 0}
    >
      {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
      {t('Place order')}
    </Button>
  )

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <PageHeader
        title={t('New order')}
        actions={
          <Button type="button" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />
            {t('Back to orders')}
          </Button>
        }
      />

      {errorMessage && (
        <div
          role="alert"
          className="rounded-[10px] border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {errorMessage}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <StepLabel step={1} />
                  <CardTitle>{t('Customer')}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('Search existing customers or add a new person/business right here.')}
                  </p>
                </div>
                <Button
                  type="button"
                  variant={newCustomerOpen ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={() => {
                    setNewCustomerOpen((current) => !current)
                    setLocalError('')
                  }}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {newCustomerOpen ? t('Close new customer') : t('New customer')}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="order-customer-search"
                  value={customerPickerOpen ? customerSearch : selectedCustomer?.name ?? ''}
                  onFocus={() => {
                    setCustomerPickerOpen(true)
                    setCustomerSearch('')
                  }}
                  onBlur={() => window.setTimeout(() => setCustomerPickerOpen(false), 150)}
                  onChange={(event) => {
                    setCustomerSearch(event.target.value)
                    setCustomerPickerOpen(true)
                  }}
                  placeholder={t('Search customers by name, phone, email or address…')}
                  className="ps-9"
                  aria-label={t('Search customers')}
                  dir="auto"
                />
                {customerPickerOpen && (
                  <div
                    className="mt-1 max-h-72 overflow-y-auto rounded-[10px] border border-border bg-card p-1 shadow-[var(--shadow)]"
                    role="listbox"
                    aria-label={t('Customer results')}
                    onMouseDown={(event) => event.preventDefault()}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={customerId === WALK_IN}
                      onClick={() => applyCustomer(WALK_IN)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-[6px] px-3 py-2 text-start text-sm hover:bg-muted',
                        customerId === WALK_IN && 'bg-muted/60',
                      )}
                    >
                      {customerId === WALK_IN && <Check className="h-3.5 w-3.5 text-foreground" />}
                      <span className="font-medium">{t('Walk-in customer')}</span>
                      <span className="text-xs text-muted-foreground">{t('Anonymous sale')}</span>
                    </button>
                    {filteredCustomers.length === 0 ? (
                      <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                        {t('No matching customers. Add a new customer above.')}
                      </p>
                    ) : (
                      filteredCustomers.map((customer) => (
                        <button
                          key={customer.id}
                          type="button"
                          role="option"
                          aria-selected={customerId === customer.id}
                          onClick={() => applyCustomer(customer.id)}
                          className={cn(
                            'flex w-full items-start gap-2 rounded-[6px] px-3 py-2 text-start text-sm hover:bg-muted',
                            customerId === customer.id && 'bg-muted/60',
                          )}
                        >
                          {customerId === customer.id && (
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
                          )}
                          <span className="min-w-0">
                            <AutoBidi className="block truncate font-medium">{customer.name}</AutoBidi>
                            <span className="block truncate text-xs text-muted-foreground">
                              {customer.phone && <Ltr className="tabular-nums">{customer.phone}</Ltr>}
                              {customer.phone && customer.email && ' · '}
                              {customer.email && <Ltr>{customer.email}</Ltr>}
                              {!customer.phone && !customer.email && t('No contact details')}
                              {customer.addresses.length > 0
                                ? ` · ${customer.addresses.length === 1 ? t('{count} address', { count: customer.addresses.length }) : t('{count} addresses', { count: customer.addresses.length })}`
                                : ''}
                            </span>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {selectedCustomer ? (
                <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-border bg-muted/40 px-3 py-2 text-xs">
                  <User className="h-3.5 w-3.5 text-muted-foreground" />
                  <AutoBidi className="font-semibold text-foreground">{selectedCustomer.name}</AutoBidi>
                  {selectedCustomer.type === 'business' && <Building2 className="h-3.5 w-3.5 text-muted-foreground" />}
                  <span className="text-muted-foreground">
                    {selectedCustomer.phone && <Ltr className="tabular-nums">{selectedCustomer.phone}</Ltr>}
                    {selectedCustomer.phone && selectedCustomer.email && ' · '}
                    {selectedCustomer.email && <Ltr>{selectedCustomer.email}</Ltr>}
                    {!selectedCustomer.phone && !selectedCustomer.email && t('No contact details')}
                  </span>
                  <button
                    type="button"
                    className="ms-auto font-medium text-primary hover:underline"
                    onClick={() => applyCustomer(WALK_IN)}
                  >
                    {t('Use walk-in')}
                  </button>
                </div>
              ) : (
                <p className="rounded-[10px] border border-dashed border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                  {t('Walk-in customer — optional. Search above to link this order to a customer.')}
                </p>
              )}

              {newCustomerOpen && (
                <div className="space-y-3 rounded-[10px] border border-border bg-muted/20 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{t('New customer')}</p>
                    <div className="inline-flex rounded-[8px] border border-border bg-muted p-1">
                      {(
                        [
                          { value: 'individual', label: t('Individual'), icon: User },
                          { value: 'business', label: t('Business'), icon: Building2 },
                        ] as const
                      ).map((option) => {
                        const Icon = option.icon
                        const active = newCustomerType === option.value
                        return (
                          <button
                            key={option.value}
                            type="button"
                            onClick={() => setNewCustomerType(option.value)}
                            aria-pressed={active}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1 text-xs font-semibold transition-colors',
                              active ? 'bg-card text-foreground' : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            <Icon className="h-3 w-3" />
                            {option.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      label={newCustomerType === 'business' ? t('Business name *') : t('Full name *')}
                      htmlFor="new-order-customer-name"
                      className="sm:col-span-2"
                    >
                      <Input
                        id="new-order-customer-name"
                        value={newCustomerName}
                        onChange={(event) => setNewCustomerName(event.target.value)}
                        placeholder={newCustomerType === 'business' ? t('e.g. Meridien Goods Co.') : t('e.g. Ada Lovelace')}
                        maxLength={255}
                        dir="auto"
                      />
                    </Field>
                    <Field label={t('Phone')} htmlFor="new-order-customer-phone" hint={t('Optional.')}>
                      <Input
                        id="new-order-customer-phone"
                        value={newCustomerPhone}
                        onChange={(event) => setNewCustomerPhone(event.target.value)}
                        maxLength={50}
                        dir="ltr"
                      />
                    </Field>
                    <Field label={t('Second phone')} htmlFor="new-order-customer-phone2" hint={t('Optional.')}>
                      <Input
                        id="new-order-customer-phone2"
                        value={newCustomerPhone2}
                        onChange={(event) => setNewCustomerPhone2(event.target.value)}
                        maxLength={50}
                        dir="ltr"
                      />
                    </Field>
                    <Field label={t('Email')} htmlFor="new-order-customer-email" hint={t('Optional.')}>
                      <Input
                        id="new-order-customer-email"
                        type="email"
                        value={newCustomerEmail}
                        onChange={(event) => setNewCustomerEmail(event.target.value)}
                        maxLength={255}
                        dir="ltr"
                      />
                    </Field>
                    <Field label={t('Notes')} htmlFor="new-order-customer-notes" hint={t('Optional.')} className="sm:col-span-2">
                      <Textarea
                        id="new-order-customer-notes"
                        value={newCustomerNotes}
                        onChange={(event) => setNewCustomerNotes(event.target.value)}
                        rows={2}
                        placeholder={t('e.g. Prefers pickup after 5pm')}
                        dir="auto"
                      />
                    </Field>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      disabled={createCustomerMutation.isPending || !newCustomerName.trim()}
                      onClick={() => createCustomerMutation.mutate()}
                    >
                      {createCustomerMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      {t('Add and select customer')}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <StepLabel step={2} />
                  <CardTitle>{t('Delivery address')}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('Pick a saved address, add a new one with built-in governorate/city data, or leave empty for pickup.')}
                  </p>
                </div>
                <MapPin className="h-5 w-5 shrink-0 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <OrderAddressPicker
                customer={selectedCustomer}
                value={addressSelection}
                onChange={handleAddressChange}
                fields={addressFields}
              />
              {hasDeliveryAddress && (
                <DeliveryFeeControl
                  currency={currency}
                  enabled={deliveryFeeEnabled}
                  amount={deliveryFeeInput}
                  onEnabledChange={(enabled) => {
                    setDeliveryFeeEnabled(enabled)
                    if (!enabled) setDeliveryFeeInput('')
                    else if (!deliveryFeeInput.trim() && defaultDeliveryFeeCents > 0) {
                      setDeliveryFeeInput(centsToInput(defaultDeliveryFeeCents))
                    }
                    setLocalError('')
                  }}
                  onAmountChange={(amount) => {
                    setDeliveryFeeInput(amount)
                    setLocalError('')
                  }}
                  idPrefix="new-order-delivery-fee"
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <StepLabel step={3} />
                  <CardTitle>{t('Items')}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('Search products, choose options and set quantities. Prices and stock come from the catalog.')}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setLines((current) => [...current, newLine()])}
                  disabled={products.length === 0}
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('Add another item')}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {productsQuery.isLoading ? (
                <LoadingState label={t('Loading catalog…')} />
              ) : productsQuery.isError ? (
                <ErrorState
                  message={formatUnknownError(productsQuery.error)}
                  onRetry={() => void productsQuery.refetch()}
                />
              ) : products.length === 0 ? (
                <div className="rounded-[10px] border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
                  <ShoppingBag className="mx-auto mb-2 h-5 w-5" />
                  {t('No active products available. Add a product to the catalog first.')}
                </div>
              ) : (
                <div className="space-y-3">
                  {lines.map((line, index) => {
                    const entry = parsedLines[index]
                    const product = entry?.product
                    const variant = entry?.variant
                    const lineTotal = variant ? variant.priceCents * entry.qty : 0
                    return (
                      <div
                        key={line.key}
                        className="rounded-[10px] border border-border bg-card/60 p-3"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-muted-foreground">
                            {t('Item {count}', { count: index + 1 })}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-destructive"
                            title={t('Remove line')}
                            aria-label={t('Remove line {count}', { count: index + 1 })}
                            onClick={() =>
                              setLines((current) => current.filter((item) => item.key !== line.key))
                            }
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                        <div className="flex flex-wrap items-start gap-2">
                          <ProductSearchPicker
                            products={products}
                            value={line.productId}
                            currency={currency}
                            lineNumber={index + 1}
                            onSelect={(productId) => selectProduct(line, productId)}
                          />
                          {product &&
                            product.options.map((option, optionIndex) => {
                              const choices = choicesForOption(
                                product,
                                option,
                                optionIndex,
                                line.selections,
                              )
                              return (
                                <Select
                                  key={`${product.id}:${option.key}:${optionIndex}`}
                                  value={line.selections[option.key] ?? ''}
                                  onValueChange={(value) =>
                                    selectOption(line, product, optionIndex, value)
                                  }
                                >
                                  <SelectTrigger
                                    className="min-w-[130px] flex-1"
                                    aria-label={t('{option} for line {count}', {
                                      option: option.name,
                                      count: index + 1,
                                    })}
                                  >
                                    <SelectValue placeholder={option.name} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {choices.map((choice) => (
                                      <SelectItem key={choice.value} value={choice.value}>
                                        {choice.value}
                                        {choice.suffix}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )
                            })}
                          <div className="w-24">
                            <Input
                              value={line.quantity}
                              onChange={(event) =>
                                updateLine(line.key, { quantity: event.target.value })
                              }
                              inputMode="numeric"
                              aria-label={t('Quantity for line {count}', { count: index + 1 })}
                              dir="ltr"
                            />
                          </div>
                          <div className="flex min-w-[110px] flex-1 flex-col items-end justify-center">
                            <span className="text-sm font-medium tabular-nums">
                              {variant ? <Money cents={lineTotal} currency={currency} /> : '—'}
                            </span>
                            {variant && (
                              <span
                                className={cn(
                                  'max-w-full truncate text-[10px]',
                                  variant.stockQty <= 0
                                    ? 'font-semibold text-destructive'
                                    : 'text-muted-foreground',
                                )}
                              >
                                <Ltr className="font-mono">{variant.sku}</Ltr> ·{' '}
                                {variant.stockQty <= 0
                                  ? t('Out of stock')
                                  : t('{stock} in stock', { stock: variant.stockQty })}
                              </span>
                            )}
                          </div>
                        </div>
                        {product &&
                          product.options.length > 0 &&
                          !variant &&
                          product.options.every((option) => !!line.selections[option.key]) && (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {t('This combination is not available.')}
                            </p>
                          )}
                      </div>
                    )
                  })}
                  {lines.length === 0 && (
                    <p className="rounded-[10px] border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                      {t('No line items. Add a product to continue.')}
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <StepLabel step={4} />
                <CardTitle>{t('Notes & review')}</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t('Add optional notes, then review the summary before placing the order.')}
                </p>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <Field label={t('Order notes')} htmlFor="order-notes" hint={t('Optional note saved with the order.')}>
                <Textarea
                  id="order-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder={t('e.g. Deliver after 5pm')}
                  maxLength={500}
                  rows={2}
                  dir="auto"
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('Payment method')} htmlFor="order-payment-method">
                  <Select
                    value={paymentMethod}
                    onValueChange={(value) => setPaymentMethod(value as PaymentMethod)}
                  >
                    <SelectTrigger id="order-payment-method" aria-label={t('Payment method')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAYMENT_METHODS.map((method) => (
                        <SelectItem key={method} value={method}>
                          {paymentMethodLabel(method)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                    {t('Payment status')}
                  </p>
                  <div className="flex h-9 items-center rounded-[8px] border border-border bg-muted/30 px-3 text-sm font-medium">
                    {paymentStatusLabel(derivedPaymentStatus(paymentMethod))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {paymentMethod === 'cod'
                      ? t('COD orders start unpaid and become collected when delivered or completed.')
                      : t('Non-COD orders are recorded as paid unless changed later.')}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-3 lg:sticky lg:top-8">
          <Card>
            <CardHeader>
              <CardTitle>{t('Order summary')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between gap-4 text-sm">
                <span className="text-muted-foreground">{t('Items subtotal')}</span>
                <span className="tabular-nums"><Money cents={previewSubtotal} currency={currency} /></span>
              </div>
              <div className="flex items-center justify-between gap-4 text-sm">
                <span className="text-muted-foreground">{t('Delivery fee')}</span>
                <span className="tabular-nums">
                  {!hasDeliveryAddress ? (
                    t('Pickup')
                  ) : chargeDeliveryFee ? (
                    parsedDeliveryFee === null ? (
                      '—'
                    ) : (
                      <Money cents={deliveryFeeCents} currency={currency} />
                    )
                  ) : (
                    t('Free')
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
                <span className="text-sm font-medium">{t('Estimated total')}</span>
                <span className="text-xl font-semibold tabular-nums">
                  <Money cents={previewTotal} currency={currency} />
                </span>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t('Final prices, stock checks and totals are confirmed by the server when the order is placed.')}
              </p>
              <div className="hidden lg:block">{placeOrderButton}</div>
            </CardContent>
          </Card>
          <div className="hidden lg:block">
            <Button type="button" variant="outline" className="w-full" onClick={onBack}>
              {t('Cancel')}
            </Button>
          </div>
          <div className="lg:hidden">{placeOrderButton}</div>
          <div className="lg:hidden">
            <Button type="button" variant="outline" className="w-full" onClick={onBack}>
              {t('Cancel')}
            </Button>
          </div>
        </aside>
      </div>
    </form>
  )
}
