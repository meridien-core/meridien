import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus, ShoppingCart, Trash2 } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import { formatUnknownError, t } from '../../lib/i18n'
import type { Product } from '../../lib/types'
import { cn, formatMoney, parseMoneyToCents, shortId } from '../../lib/utils'
import { Field, LoadingState, ErrorState } from '../shared'
import { DeliveryFeeControl } from './DeliveryFeeControl'
import { activeVariants, choicesForOption, resolveVariant } from './orderLines'
import {
  OrderAddressPicker,
  selectionToInput,
  validateOrderAddressSelection,
  type OrderAddressSelection,
} from './OrderAddressPicker'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useToast } from '../ui/toast'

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

export function NewOrderDialog({
  currency,
  onOpenChange,
}: {
  currency: string
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()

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
  const [addressSelection, setAddressSelection] = useState<OrderAddressSelection>({ mode: 'none' })
  const [deliveryFeeEnabled, setDeliveryFeeEnabled] = useState(false)
  const [deliveryFeeInput, setDeliveryFeeInput] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<LineDraft[]>(() => [newLine()])
  const [localError, setLocalError] = useState('')

  const selectedCustomer = customers.find((customer) => customer.id === customerId) ?? null

  function resetDeliveryFee() {
    setDeliveryFeeEnabled(false)
    setDeliveryFeeInput('')
  }

  function handleAddressChange(next: OrderAddressSelection) {
    setAddressSelection(next)
    setLocalError('')
    if (next.mode === 'none') resetDeliveryFee()
  }

  function handleCustomerChange(nextId: string) {
    setCustomerId(nextId)
    if (nextId === WALK_IN) {
      setAddressSelection({ mode: 'none' })
      resetDeliveryFee()
      return
    }
    const customer = customers.find((entry) => entry.id === nextId)
    const preferred =
      customer?.addresses.find((address) => address.isDefault) ?? customer?.addresses[0]
    if (preferred) {
      setAddressSelection({ mode: 'saved', addressId: preferred.id })
    } else {
      setAddressSelection({ mode: 'none' })
      resetDeliveryFee()
    }
  }

  const hasDeliveryAddress = addressSelection.mode !== 'none'
  const parsedDeliveryFee =
    hasDeliveryAddress && deliveryFeeEnabled ? parseMoneyToCents(deliveryFeeInput) : 0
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
        if (!entry.variant) throw new Error(t('Select all options for {name}.', { name: entry.product.name }))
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
      if (hasDeliveryAddress && deliveryFeeEnabled && parsedDeliveryFee === null) {
        throw new Error(t('Enter a valid delivery fee with up to 2 decimal places.'))
      }
      return api.placeOrder({
        customerId: customerId === WALK_IN ? '' : customerId,
        notes: notes.trim(),
        lines: parsedLines.map((entry) => ({ sku: entry.variant!.sku, quantity: entry.qty })),
        deliveryAddress: selectionToInput(addressSelection),
        deliveryFeeCents,
      })
    },
    onSuccess: (order) => {
      invalidateOrderData(queryClient)
      toast({
        title: t('Order #{id} placed', { id: shortId(order.id) }),
        description: order.itemCount === 1
          ? t('{count} item · {total}', { count: order.itemCount, total: formatMoney(order.totalCents, currency) })
          : t('{count} items · {total}', { count: order.itemCount, total: formatMoney(order.totalCents, currency) }),
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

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
    // Changing an option invalidates later cascade levels.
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

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('New order')}</DialogTitle>
          <DialogDescription>
            {t('Choose products and variant options. Prices and stock are resolved from the catalog when the order is placed.')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Customer')} htmlFor="order-customer" hint={t('Optional — leave as walk-in for anonymous sales.')}>
              <Select value={customerId} onValueChange={handleCustomerChange}>
                <SelectTrigger id="order-customer">
                  <SelectValue placeholder={t('Select customer')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={WALK_IN}>{t('Walk-in customer')}</SelectItem>
                  {customers.map((customer) => (
                    <SelectItem key={customer.id} value={customer.id}>
                      {customer.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t('Notes')} htmlFor="order-notes" hint={t('Optional note saved with the order.')}>
              <Input
                id="order-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('e.g. Deliver after 5pm')}
                maxLength={500}
              />
            </Field>
          </div>

          <section className="space-y-2.5">
            <div>
              <p className="text-sm font-medium">{t('Delivery address')}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t('Optional — pick one of the customer’s saved addresses, enter a new one, or leave empty for pickup.')}
              </p>
            </div>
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
                  setLocalError('')
                }}
                onAmountChange={(amount) => {
                  setDeliveryFeeInput(amount)
                  setLocalError('')
                }}
                idPrefix="new-order-delivery-fee"
              />
            )}
          </section>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">{t('Line items')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((current) => [...current, newLine()])}
                disabled={products.length === 0}
              >
                <Plus className="h-3.5 w-3.5" />
                {t('Add line')}
              </Button>
            </div>

            {productsQuery.isLoading ? (
              <div className="rounded-lg border border-border">
                <LoadingState label={t('Loading catalog…')} />
              </div>
            ) : productsQuery.isError ? (
              <div className="rounded-lg border border-border">
                <ErrorState
                  message={formatUnknownError(productsQuery.error)}
                  onRetry={() => void productsQuery.refetch()}
                />
              </div>
            ) : products.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
                <ShoppingCart className="mx-auto mb-2 h-5 w-5" />
                {t('No active products available. Add a product to the catalog first.')}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="hidden grid-cols-12 gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground lg:grid">
                  <div className="col-span-7">{t('Product & options')}</div>
                  <div className="col-span-2">{t('Quantity')}</div>
                  <div className="col-span-2 text-end">{t('Line total')}</div>
                  <div className="col-span-1" />
                </div>
                {lines.map((line, index) => {
                  const entry = parsedLines[index]
                  const product = entry?.product
                  const variant = entry?.variant
                  const lineTotal = variant ? variant.priceCents * entry.qty : 0
                  return (
                    <div
                      key={line.key}
                      className="rounded-[14px] border border-border bg-card/60 p-2.5 lg:border-0 lg:bg-transparent lg:p-0"
                    >
                      <div className="grid grid-cols-12 items-start gap-2">
                        <div className="col-span-12 flex flex-wrap gap-2 lg:col-span-7">
                          <Select
                            value={line.productId ?? ''}
                            onValueChange={(value) => selectProduct(line, value)}
                          >
                            <SelectTrigger
                              className="min-w-[180px] flex-1"
                              aria-label={t('Product for line {count}', { count: index + 1 })}
                            >
                              <SelectValue placeholder={t('Select a product…')} />
                            </SelectTrigger>
                            <SelectContent>
                              {products.map((productOption) => {
                                const active = activeVariants(productOption)
                                const totalStock = active.reduce((sum, v) => sum + v.stockQty, 0)
                                const simple = productOption.options.length === 0
                                const simpleVariant = simple ? active[0] : undefined
                                const hasActive = active.length > 0
                                const outOfStock =
                                  !hasActive ||
                                  (simple && !!simpleVariant && simpleVariant.stockQty <= 0) ||
                                  (!simple && totalStock <= 0)
                                // Structured products and out-of-stock simple
                                // products stay selectable so users can reach a
                                // variant and see the clear out-of-stock error.
                                return (
                                  <SelectItem
                                    key={productOption.id}
                                    value={productOption.id}
                                    disabled={!hasActive}
                                  >
                                    {productOption.name}
                                    {simple && simpleVariant ? ` · ${simpleVariant.sku}` : ''}
                                    {outOfStock
                                      ? ` — ${t('Out of stock')}`
                                      : simple && simpleVariant
                                        ? ` — ${formatMoney(simpleVariant.priceCents, currency)} (${t('{stock} in stock', { stock: simpleVariant.stockQty })})`
                                        : ` — ${active.length === 1
                                            ? t('{count} variant', { count: active.length })
                                            : t('{count} variants', { count: active.length })} (${t('{stock} in stock', { stock: totalStock })})`}
                                  </SelectItem>
                                )
                              })}
                            </SelectContent>
                          </Select>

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
                                    aria-label={t('{option} for line {count}', { option: option.name, count: index + 1 })}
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
                        </div>
                        <div className="col-span-4 lg:col-span-2">
                          <Input
                            value={line.quantity}
                            onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                            inputMode="numeric"
                            aria-label={t('Quantity for line {count}', { count: index + 1 })}
                          />
                        </div>
                        <div className="col-span-5 flex h-10 flex-col items-end justify-center lg:col-span-2">
                          <span className="text-sm font-medium">
                            {variant ? formatMoney(lineTotal, currency) : '—'}
                          </span>
                          {variant && (
                            <span
                              className={cn(
                                'max-w-full truncate font-mono text-[10px]',
                                variant.stockQty <= 0
                                  ? 'font-semibold text-destructive'
                                  : 'text-muted-foreground',
                              )}
                            >
                              {variant.sku} ·{' '}
                              {variant.stockQty <= 0 ? t('Out of stock') : t('{stock} in stock', { stock: variant.stockQty })}
                            </span>
                          )}
                        </div>
                        <div className="col-span-3 flex h-10 items-center justify-end lg:col-span-1">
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
                      </div>
                      {product &&
                        product.options.length > 0 &&
                        !variant &&
                        product.options.every((option) => !!line.selections[option.key]) && (
                          <p className="mt-1 px-1 text-[11px] text-muted-foreground">
                            {t('This combination is not available.')}
                          </p>
                        )}
                    </div>
                  )
                })}
                {lines.length === 0 && (
                  <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                    {t('No line items. Add a product to continue.')}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-border bg-muted/40 px-4 py-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">{t('Estimated total')}</p>
                <p className="text-xs text-muted-foreground">
                  {t('Final prices are calculated by the server from the catalog.')}
                </p>
              </div>
              {!hasDeliveryAddress && (
                <p className="text-lg font-semibold">{formatMoney(previewTotal, currency)}</p>
              )}
            </div>
            {hasDeliveryAddress && (
              <div className="mt-3 space-y-1.5 border-t border-border/70 pt-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-muted-foreground">{t('Items subtotal')}</span>
                  <span>{formatMoney(previewSubtotal, currency)}</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-muted-foreground">{t('Delivery fee')}</span>
                  <span>
                    {deliveryFeeEnabled
                      ? parsedDeliveryFee === null
                        ? '—'
                        : formatMoney(deliveryFeeCents, currency)
                      : t('Free')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5">
                  <span className="font-medium">{t('Estimated total')}</span>
                  <span className="text-lg font-semibold">
                    {formatMoney(previewTotal, currency)}
                  </span>
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={mutation.isPending || products.length === 0 || lines.length === 0}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('Place order')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
