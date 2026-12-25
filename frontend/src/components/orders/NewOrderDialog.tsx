import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus, ShoppingCart, Trash2 } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import type { Product } from '../../lib/types'
import { formatMoney, shortId } from '../../lib/utils'
import { Field, LoadingState, ErrorState } from '../shared'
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
import { Input, Textarea } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useToast } from '../ui/toast'

interface LineDraft {
  key: number
  sku: string
  quantity: string
}

let lineKeySeed = 1
function newLine(): LineDraft {
  return { key: lineKeySeed++, sku: '', quantity: '1' }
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
  })
  const addressFieldsQuery = useQuery({
    queryKey: ['address-fields'],
    queryFn: () => api.listAddressFields(),
  })

  const products = productsQuery.data ?? []
  const customers = customersQuery.data ?? []
  const addressFields = addressFieldsQuery.data ?? []
  const productBySku = useMemo(() => {
    const map = new Map<string, Product>()
    for (const product of products) map.set(product.sku, product)
    return map
  }, [products])

  const [customerId, setCustomerId] = useState(WALK_IN)
  const [addressSelection, setAddressSelection] = useState<OrderAddressSelection>({ mode: 'none' })
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<LineDraft[]>(() => [newLine()])
  const [localError, setLocalError] = useState('')

  const selectedCustomer = customers.find((customer) => customer.id === customerId) ?? null

  function handleCustomerChange(nextId: string) {
    setCustomerId(nextId)
    if (nextId === WALK_IN) {
      setAddressSelection({ mode: 'none' })
      return
    }
    const customer = customers.find((entry) => entry.id === nextId)
    const preferred =
      customer?.addresses.find((address) => address.isDefault) ?? customer?.addresses[0]
    setAddressSelection(preferred ? { mode: 'saved', addressId: preferred.id } : { mode: 'none' })
  }

  const parsedLines = lines.map((line) => {
    const product = line.sku ? productBySku.get(line.sku) : undefined
    const rawQty = line.quantity.trim()
    const qty = /^\d+$/.test(rawQty) ? Number(rawQty) : 0
    return { line, product, qty, valid: !!product && qty > 0 }
  })
  const previewTotal = parsedLines.reduce(
    (sum, entry) => sum + (entry.product ? entry.product.priceCents * entry.qty : 0),
    0,
  )

  const mutation = useMutation({
    mutationFn: async () => {
      if (lines.length === 0) throw new Error('Add at least one product to the order.')
      for (const entry of parsedLines) {
        if (!entry.product) throw new Error('Select a product for every line item.')
        if (entry.qty <= 0) throw new Error(`Enter a positive whole quantity for ${entry.product.sku}.`)
        if (entry.qty > entry.product.stockQty) {
          throw new Error(
            `Only ${entry.product.stockQty} unit${entry.product.stockQty === 1 ? '' : 's'} of ${entry.product.name} are in stock.`,
          )
        }
      }
      const addressError = validateOrderAddressSelection(addressSelection, addressFields)
      if (addressError) throw new Error(addressError)
      return api.placeOrder({
        customerId: customerId === WALK_IN ? '' : customerId,
        notes: notes.trim(),
        lines: parsedLines.map((entry) => ({ sku: entry.product!.sku, quantity: entry.qty })),
        deliveryAddress: selectionToInput(addressSelection),
      })
    },
    onSuccess: (order) => {
      invalidateOrderData(queryClient)
      toast({
        title: `Order #${shortId(order.id)} placed`,
        description: `${order.itemCount} item${order.itemCount === 1 ? '' : 's'} · ${formatMoney(order.totalCents, currency)}`,
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  const errorMessage = localError || (mutation.isError ? (mutation.error as Error).message : '')

  function updateLine(key: number, patch: Partial<LineDraft>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)))
    setLocalError('')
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
          <DialogTitle>New order</DialogTitle>
          <DialogDescription>
            Choose products and quantities. Prices and stock are resolved from the catalog when the order is placed.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Customer" htmlFor="order-customer" hint="Optional — leave as walk-in for anonymous sales.">
              <Select value={customerId} onValueChange={handleCustomerChange}>
                <SelectTrigger id="order-customer">
                  <SelectValue placeholder="Select customer" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={WALK_IN}>Walk-in customer</SelectItem>
                  {customers.map((customer) => (
                    <SelectItem key={customer.id} value={customer.id}>
                      {customer.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Notes" htmlFor="order-notes" hint="Optional note saved with the order.">
              <Input
                id="order-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Deliver after 5pm"
                maxLength={500}
              />
            </Field>
          </div>

          <section className="space-y-2.5">
            <div>
              <p className="text-sm font-medium">Delivery address</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Optional — pick one of the customer’s saved addresses, enter a new one, or leave
                empty for pickup.
              </p>
            </div>
            <OrderAddressPicker
              customer={selectedCustomer}
              value={addressSelection}
              onChange={setAddressSelection}
              fields={addressFields}
            />
          </section>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">Line items</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((current) => [...current, newLine()])}
                disabled={products.length === 0}
              >
                <Plus className="h-3.5 w-3.5" />
                Add line
              </Button>
            </div>

            {productsQuery.isLoading ? (
              <div className="rounded-lg border border-border">
                <LoadingState label="Loading catalog…" />
              </div>
            ) : productsQuery.isError ? (
              <div className="rounded-lg border border-border">
                <ErrorState
                  message={(productsQuery.error as Error).message}
                  onRetry={() => void productsQuery.refetch()}
                />
              </div>
            ) : products.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
                <ShoppingCart className="mx-auto mb-2 h-5 w-5" />
                No active products available. Add a product to the catalog first.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-12 gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <div className="col-span-7">Product</div>
                  <div className="col-span-2">Quantity</div>
                  <div className="col-span-3 text-end">Line total</div>
                </div>
                {lines.map((line, index) => {
                  const entry = parsedLines[index]
                  const lineTotal = entry?.product ? entry.product.priceCents * entry.qty : 0
                  return (
                    <div key={line.key} className="grid grid-cols-12 items-start gap-2">
                      <div className="col-span-7">
                        <Select value={line.sku} onValueChange={(value) => updateLine(line.key, { sku: value })}>
                          <SelectTrigger aria-label={`Product for line ${index + 1}`}>
                            <SelectValue placeholder="Select a product…" />
                          </SelectTrigger>
                          <SelectContent>
                            {products.map((product) => (
                              <SelectItem
                                key={product.id}
                                value={product.sku}
                                disabled={product.stockQty <= 0}
                              >
                                {product.name} · {product.sku} — {formatMoney(product.priceCents, currency)}
                                {product.stockQty <= 0
                                  ? ' (out of stock)'
                                  : ` (${product.stockQty} in stock)`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="col-span-2">
                        <Input
                          value={line.quantity}
                          onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                          inputMode="numeric"
                          aria-label={`Quantity for line ${index + 1}`}
                        />
                      </div>
                      <div className="col-span-2 flex h-9 items-center justify-end text-sm font-medium">
                        {entry?.product ? formatMoney(lineTotal, currency) : '—'}
                      </div>
                      <div className="col-span-1 flex h-9 items-center justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive"
                          title="Remove line"
                          aria-label={`Remove line ${index + 1}`}
                          onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  )
                })}
                {lines.length === 0 && (
                  <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                    No line items. Add a product to continue.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-3">
            <div>
              <p className="text-sm font-medium">Estimated total</p>
              <p className="text-xs text-muted-foreground">
                Final prices are calculated by the server from the catalog.
              </p>
            </div>
            <p className="text-lg font-semibold">{formatMoney(previewTotal, currency)}</p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending || products.length === 0 || lines.length === 0}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Place order
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
