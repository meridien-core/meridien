import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  ShoppingCart,
  Trash2,
  Truck,
  XCircle,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../../lib/i18n'
import type { Order, OrderItemInput, OrderItemOption, OrderStatus, Product } from '../../lib/types'
import {
  centsToInput,
  cn,
  formatDateTime,
  formatMoney,
  parseMoneyToCents,
  shortId,
} from '../../lib/utils'
import { ErrorState, LoadingState, StatusBadge } from '../shared'
import { DeliveryFeeControl } from './DeliveryFeeControl'
import { activeVariants, choicesForOption, resolveVariant } from './orderLines'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useToast } from '../ui/toast'
import {
  OrderAddressPicker,
  OrderAddressSnapshot,
  selectionFromOrderAddress,
  selectionToInput,
  validateOrderAddressSelection,
  type OrderAddressSelection,
} from './OrderAddressPicker'

const WALK_IN = '__walkin__'

interface ItemDraft {
  key: number
  itemId?: string
  sku?: string
  name?: string
  variantLabel?: string
  variantOptions?: OrderItemOption[]
  unitPriceCents?: number
  productId: string
  selections: Record<string, string>
  quantity: string
}

let itemDraftKey = 1
function newItemDraft(): ItemDraft {
  return { key: itemDraftKey++, productId: '', selections: {}, quantity: '1' }
}

export function OrderDetailDialog({
  orderId,
  currency,
  onOpenChange,
}: {
  orderId: string
  currency: string
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { language } = useLanguage()
  const [confirmAction, setConfirmAction] = useState<'cancelled' | 'returned' | null>(null)
  const [addressEditing, setAddressEditing] = useState(false)
  const [addressSelection, setAddressSelection] = useState<OrderAddressSelection>({ mode: 'none' })
  const [addressError, setAddressError] = useState('')
  const [feeEditing, setFeeEditing] = useState(false)
  const [feeEnabled, setFeeEnabled] = useState(false)
  const [feeInput, setFeeInput] = useState('')
  const [feeError, setFeeError] = useState('')
  const [itemEditing, setItemEditing] = useState(false)
  const [itemLines, setItemLines] = useState<ItemDraft[]>([])
  const [itemError, setItemError] = useState('')

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api.getOrder(orderId),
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
  const addressFields = addressFieldsQuery.data ?? []
  const productsQuery = useQuery({
    queryKey: ['products', '', false],
    queryFn: () => api.listProducts('', false),
    enabled: orderQuery.data?.status === 'pending',
  })
  const products = productsQuery.data ?? []
  const productByID = useMemo(() => {
    const map = new Map<string, Product>()
    for (const product of products) map.set(product.id, product)
    return map
  }, [products])

  const customerMutation = useMutation({
    mutationFn: (nextCustomerId: string) =>
      api.updateOrderCustomer(orderId, nextCustomerId === WALK_IN ? '' : nextCustomerId),
    onSuccess: (updated) => {
      setAddressEditing(false)
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      toast({
        title: t('Customer updated'),
        description: updated.customerId
          ? t('Order #{id} is now linked to {name}.', { id: shortId(updated.id), name: updated.customerName })
          : t('Order #{id} is now a walk-in order.', { id: shortId(updated.id) }),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Could not update customer'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const addressMutation = useMutation({
    mutationFn: (selection: OrderAddressSelection) =>
      selection.mode === 'none'
        ? api.clearOrderAddress(orderId)
        : api.updateOrderAddress(orderId, selectionToInput(selection)!),
    onSuccess: (updated) => {
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      queryClient.setQueryData(['order', orderId], updated)
      setAddressEditing(false)
      setFeeEditing(false)
      setAddressError('')
      toast({
        title: updated.deliveryAddress ? t('Delivery address updated') : t('Delivery address removed'),
        description: updated.deliveryAddress
          ? t('Order #{id} will be delivered to {line}.', { id: shortId(updated.id), line: updated.deliveryAddress.line1 })
          : t('Order #{id} is now marked for pickup.', { id: shortId(updated.id) }),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Could not update address'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const feeMutation = useMutation({
    mutationFn: (feeCents: number) => api.updateOrderDeliveryFee(orderId, feeCents),
    onSuccess: (updated) => {
      invalidateOrderData(queryClient)
      queryClient.setQueryData(['order', orderId], updated)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      setFeeEditing(false)
      setFeeError('')
      toast({
        title: updated.deliveryFeeCents > 0 ? t('Delivery fee updated') : t('Delivery set to free'),
        description:
          updated.deliveryFeeCents > 0
            ? t('Order #{id} has a delivery fee of {fee}.', { id: shortId(updated.id), fee: formatMoney(updated.deliveryFeeCents, currency) })
            : t('Order #{id} now has free delivery.', { id: shortId(updated.id) }),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Could not update delivery fee'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const itemMutation = useMutation({
    mutationFn: (items: OrderItemInput[]) => api.updateOrderItems(orderId, items),
    onSuccess: (updated) => {
      invalidateOrderData(queryClient)
      queryClient.setQueryData(['order', orderId], updated)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      setItemEditing(false)
      setItemError('')
      toast({
        title: t('Order items updated'),
        description: updated.itemCount === 1
          ? t('Order #{id} now has {count} item · {total}. Stock changes were logged.', { id: shortId(updated.id), count: updated.itemCount, total: formatMoney(updated.totalCents, currency) })
          : t('Order #{id} now has {count} items · {total}. Stock changes were logged.', { id: shortId(updated.id), count: updated.itemCount, total: formatMoney(updated.totalCents, currency) }),
        variant: 'success',
      })
    },
    onError: (error) => {
      setItemError(formatUnknownError(error))
    },
  })

  const mutation = useMutation({
    mutationFn: (status: OrderStatus) => api.updateOrderStatus(orderId, status),
    onSuccess: (order) => {
      invalidateOrderData(queryClient)
      const statusCopy: Record<string, { title: string; description: string }> = {
        processing: {
          title: t('Order moved to processing'),
          description: t('Order #{id} is now processing.', { id: shortId(order.id) }),
        },
        shipped: {
          title: t('Order marked as shipped'),
          description: t('Order #{id} is now shipped.', { id: shortId(order.id) }),
        },
        delivered: {
          title: t('Order marked as delivered'),
          description: t('Order #{id} was marked as delivered.', { id: shortId(order.id) }),
        },
        completed: {
          title: t('Order completed'),
          description: t('Order #{id} was marked as completed.', { id: shortId(order.id) }),
        },
        cancelled: {
          title: t('Order cancelled'),
          description: t('Order #{id} was cancelled and stock was restored.', { id: shortId(order.id) }),
        },
        returned: {
          title: t('Order returned'),
          description: t('Order #{id} was marked as returned and stock was restored.', { id: shortId(order.id) }),
        },
      }
      const copy = statusCopy[order.status] ?? {
        title: t('Order updated'),
        description: t('Order #{id} was updated.', { id: shortId(order.id) }),
      }
      toast({ title: copy.title, description: copy.description, variant: 'success' })
      setConfirmAction(null)
      queryClient.setQueryData(['order', orderId], order)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
    },
    onError: (error) => {
      toast({ title: t('Could not update order'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const order = orderQuery.data
  const selectedCustomer =
    (customersQuery.data ?? []).find((customer) => customer.id === order?.customerId) ?? null

  const itemDrafts = itemLines.map((line) => {
    const rawQty = line.quantity.trim()
    const qty = /^\d+$/.test(rawQty) ? Number(rawQty) : 0
    if (line.itemId) {
      return {
        line,
        existing: true,
        product: undefined as Product | undefined,
        variant: undefined as ReturnType<typeof resolveVariant>,
        qty,
        valid: qty > 0,
        priceCents: line.unitPriceCents ?? 0,
      }
    }
    const product = line.productId ? productByID.get(line.productId) : undefined
    const variant = resolveVariant(product, line.selections)
    return {
      line,
      existing: false,
      product,
      variant,
      qty,
      valid: !!variant && qty > 0,
      priceCents: variant?.priceCents ?? 0,
    }
  })
  const itemPreviewSubtotal = itemDrafts.reduce(
    (sum, entry) => sum + entry.priceCents * (entry.qty > 0 ? entry.qty : 0),
    0,
  )
  const itemPreviewTotal = itemPreviewSubtotal + (order?.deliveryFeeCents ?? 0)

  function startAddressEdit() {
    if (!order) return
    setAddressSelection(selectionFromOrderAddress(order.deliveryAddress, addressFields))
    setAddressError('')
    setFeeEditing(false)
    setFeeError('')
    setAddressEditing(true)
  }

  function saveAddress() {
    const error = validateOrderAddressSelection(addressSelection, addressFields)
    if (error) {
      setAddressError(error)
      return
    }
    setAddressError('')
    addressMutation.mutate(addressSelection)
  }

  function startFeeEdit() {
    if (!order) return
    setFeeEnabled(order.deliveryFeeCents > 0)
    setFeeInput(order.deliveryFeeCents > 0 ? centsToInput(order.deliveryFeeCents) : '')
    setFeeError('')
    setFeeEditing(true)
  }

  function saveFee() {
    if (feeEnabled) {
      const cents = parseMoneyToCents(feeInput)
      if (cents === null) {
        setFeeError(t('Enter a valid delivery fee with up to 2 decimal places.'))
        return
      }
      setFeeError('')
      feeMutation.mutate(cents)
      return
    }
    setFeeError('')
    feeMutation.mutate(0)
  }

  function startItemEdit(current: Order) {
    setItemLines(
      current.items.map((item) => ({
        key: itemDraftKey++,
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        variantLabel: item.variantLabel,
        variantOptions: item.variantOptions,
        unitPriceCents: item.unitPriceCents,
        productId: '',
        selections: {},
        quantity: String(item.quantity),
      })),
    )
    setItemError('')
    setItemEditing(true)
  }

  function updateItemLine(key: number, patch: Partial<ItemDraft>) {
    setItemLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    )
    setItemError('')
  }

  function selectItemProduct(line: ItemDraft, productId: string) {
    updateItemLine(line.key, { productId, selections: {} })
  }

  function selectItemOption(
    line: ItemDraft,
    product: Product,
    optionIndex: number,
    value: string,
  ) {
    const option = product.options[optionIndex]
    if (!option) return
    const nextSelections: Record<string, string> = {}
    for (let i = 0; i < optionIndex; i += 1) {
      const earlier = product.options[i]
      if (line.selections[earlier.key]) nextSelections[earlier.key] = line.selections[earlier.key]
    }
    nextSelections[option.key] = value
    updateItemLine(line.key, { selections: nextSelections })
  }

  function saveItems() {
    if (itemLines.length === 0) {
      setItemError(t('An order needs at least one line item.'))
      return
    }
    const payload: OrderItemInput[] = []
    for (const [index, line] of itemLines.entries()) {
      const raw = line.quantity.trim()
      if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
        setItemError(t('Enter a positive whole quantity for line {count}.', { count: index + 1 }))
        return
      }
      const quantity = Number(raw)
      if (line.itemId) {
        payload.push({ itemId: line.itemId, sku: '', quantity })
        continue
      }
      const product = line.productId ? productByID.get(line.productId) : undefined
      const variant = resolveVariant(product, line.selections)
      if (!product) {
        setItemError(t('Select a product for line {count}.', { count: index + 1 }))
        return
      }
      if (!variant) {
        setItemError(t('Select all options for {name}.', { name: product.name }))
        return
      }
      if (variant.stockQty <= 0) {
        setItemError(
          t('{label} is out of stock.', { label: `${product.name}${variant.label ? ` — ${variant.label}` : ''}` }),
        )
        return
      }
      if (quantity > variant.stockQty) {
        const stockName = `${product.name}${variant.label ? ` (${variant.label})` : ''}`
        setItemError(
          variant.stockQty === 1
            ? t('Only {count} unit of {name} are in stock.', { count: variant.stockQty, name: stockName })
            : t('Only {count} units of {name} are in stock.', { count: variant.stockQty, name: stockName }),
        )
        return
      }
      payload.push({ itemId: '', sku: variant.sku, quantity })
    }
    setItemError('')
    itemMutation.mutate(payload)
  }

  const itemErrorMessage =
    itemError || (itemMutation.isError ? formatUnknownError(itemMutation.error) : '')

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle>{t('Order #{id}', { id: shortId(order?.id ?? orderId) })}</DialogTitle>
            {order && <StatusBadge status={order.status} />}
          </div>
          <DialogDescription className="break-all font-mono text-xs">{orderId}</DialogDescription>
        </DialogHeader>

        {orderQuery.isLoading ? (
          <LoadingState label={t('Loading order…')} />
        ) : orderQuery.isError ? (
          <ErrorState
            message={formatUnknownError(orderQuery.error)}
            onRetry={() => void orderQuery.refetch()}
          />
        ) : order ? (
          <div className="space-y-5">
            <div className="grid gap-3 rounded-lg border border-border bg-muted/30 p-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t('Customer')}
                  </p>
                  {customerMutation.isPending && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                  )}
                </div>
                <Select
                  value={order.customerId || WALK_IN}
                  onValueChange={(value) => customerMutation.mutate(value)}
                  disabled={customerMutation.isPending}
                >
                  <SelectTrigger
                    className="mt-1.5 h-8 bg-card"
                    aria-label={t('Order customer')}
                  >
                    <SelectValue placeholder={t('Walk-in customer')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={WALK_IN}>{t('Walk-in customer')}</SelectItem>
                    {(customersQuery.data ?? []).map((customer) => (
                      <SelectItem key={customer.id} value={customer.id}>
                        {customer.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t('Assigning a customer updates this order’s history without changing its items or total.')}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {t('Placed')}
                </p>
                <p className="mt-1 text-sm font-medium">{formatDateTime(order.createdAt)}</p>
              </div>
              {order.notes && (
                <div className="sm:col-span-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t('Notes')}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{order.notes}</p>
                </div>
              )}

              <div className="border-t border-border/70 pt-3 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" />
                    {t('Delivery address')}
                  </p>
                  {order.status === 'pending' && !addressEditing && (
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={startAddressEdit}
                        disabled={addressFieldsQuery.isLoading}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        {order.deliveryAddress ? t('Change address') : t('Add address')}
                      </Button>
                    </div>
                  )}
                </div>

                {addressEditing ? (
                  <div className="mt-2 space-y-3">
                    <OrderAddressPicker
                      customer={selectedCustomer}
                      value={addressSelection}
                      onChange={(next) => {
                        setAddressSelection(next)
                        setAddressError('')
                      }}
                      fields={addressFields}
                    />
                    {addressError && (
                      <p className="text-xs font-medium text-destructive">{addressError}</p>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={addressMutation.isPending}
                        onClick={() => {
                          setAddressEditing(false)
                          setAddressError('')
                        }}
                      >
                        {t('Cancel')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={addressMutation.isPending}
                        onClick={saveAddress}
                      >
                        {addressMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {t('Save address')}
                      </Button>
                    </div>
                  </div>
                ) : order.deliveryAddress ? (
                  <>
                    <div className="mt-2">
                      <OrderAddressSnapshot address={order.deliveryAddress} />
                    </div>
                    {order.shipment && (
                      <div className="mt-2 rounded-[12px] border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs">
                        <p className="flex items-center gap-1.5 font-semibold text-foreground">
                          <Truck className="h-3.5 w-3.5 text-primary" />
                          {order.shipment.providerName}
                          <span className="rounded-full border border-success/25 bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success">
                            {t('Shipping resolved')}
                          </span>
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {
                            [
                              language === 'ar'
                                ? order.shipment.regionNameAr || order.shipment.regionName
                                : order.shipment.regionName,
                              language === 'ar'
                                ? order.shipment.zoneNameAr || order.shipment.zoneName
                                : order.shipment.zoneName,
                              language === 'ar'
                                ? order.shipment.areaNameAr || order.shipment.areaName
                                : order.shipment.areaName,
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          }
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {order.shipment.address.line1}
                          {order.shipment.address.line2 ? ` — ${order.shipment.address.line2}` : ''}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {t('Carrier cost (internal): {price}', {
                            price: formatMoney(order.shipment.costCents, currency),
                          })}
                        </p>
                      </div>
                    )}
                    {order.status !== 'pending' && (
                      <p className="mt-1.5 text-[11px] text-muted-foreground">
                        {t('Locked — only pending orders can change the address snapshot.')}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    {order.status === 'pending'
                      ? t('No delivery address — pickup order. Add one if you plan to deliver.')
                      : t('No delivery address — this was a pickup order.')}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{t('Line items')}</p>
                {order.status === 'pending' && !itemEditing && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => startItemEdit(order)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {t('Edit items')}
                  </Button>
                )}
              </div>

              {order.status === 'pending' && itemEditing ? (
                <div className="space-y-3 rounded-lg border border-border p-3 sm:p-4">
                  <p className="text-xs text-muted-foreground">
                    {t('Existing lines keep their original price and product snapshot; new lines use current catalog prices. Stock is adjusted and logged when you save.')}
                  </p>
                  {itemErrorMessage && (
                    <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                      {itemErrorMessage}
                    </div>
                  )}
                  {productsQuery.isLoading ? (
                    <LoadingState label={t('Loading catalog…')} />
                  ) : (
                    <div className="space-y-2.5">
                      {itemDrafts.map((entry, index) => {
                        const { line, product, variant } = entry
                        const lineTotal = entry.priceCents * (entry.qty > 0 ? entry.qty : 0)
                        return (
                          <div
                            key={line.key}
                            className="rounded-[12px] border border-border bg-card/60 p-2.5"
                          >
                            {entry.existing ? (
                              <div className="flex flex-wrap items-start gap-2">
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-medium">{line.name}</p>
                                  {line.variantLabel && (
                                    <p className="mt-0.5 text-xs font-medium text-foreground/80">
                                      {line.variantLabel}
                                    </p>
                                  )}
                                  {line.variantOptions && line.variantOptions.length > 0 && (
                                    <div className="mt-1 flex flex-wrap gap-1">
                                      {line.variantOptions.map((option) => (
                                        <span
                                          key={`${option.key}:${option.value}`}
                                          className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground"
                                        >
                                          {option.name}: {option.value}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                                    {line.sku} · {formatMoney(line.unitPriceCents ?? 0, currency)}{' '}
                                    {t('each')}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <Input
                                    value={line.quantity}
                                    onChange={(e) =>
                                      updateItemLine(line.key, { quantity: e.target.value })
                                    }
                                    inputMode="numeric"
                                    aria-label={t('Quantity for line {count}', { count: index + 1 })}
                                    className="h-9 w-20 text-end"
                                  />
                                  <span className="w-20 text-end text-sm font-medium">
                                    {formatMoney(lineTotal, currency)}
                                  </span>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    className="text-muted-foreground hover:text-destructive"
                                    title={t('Remove line')}
                                    aria-label={t('Remove line {count}', { count: index + 1 })}
                                    onClick={() =>
                                      setItemLines((current) =>
                                        current.filter((entryLine) => entryLine.key !== line.key),
                                      )
                                    }
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-start gap-2">
                                  <div className="flex min-w-[180px] flex-1 flex-wrap gap-2">
                                    <Select
                                      value={line.productId}
                                      onValueChange={(value) => selectItemProduct(line, value)}
                                    >
                                      <SelectTrigger
                                        className="min-w-[180px] flex-1"
                                        aria-label={t('Product for new line {count}', { count: index + 1 })}
                                      >
                                        <SelectValue placeholder={t('Select a product…')} />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {products.map((productOption) => {
                                          const active = activeVariants(productOption)
                                          const totalStock = active.reduce(
                                            (sum, v) => sum + v.stockQty,
                                            0,
                                          )
                                          const simple = productOption.options.length === 0
                                          const simpleVariant = simple ? active[0] : undefined
                                          const hasActive = active.length > 0
                                          const outOfStock =
                                            !hasActive ||
                                            (simple &&
                                              !!simpleVariant &&
                                              simpleVariant.stockQty <= 0) ||
                                            (!simple && totalStock <= 0)
                                          return (
                                            <SelectItem
                                              key={productOption.id}
                                              value={productOption.id}
                                              disabled={!hasActive}
                                            >
                                              {productOption.name}
                                              {simple && simpleVariant
                                                ? ` · ${simpleVariant.sku}`
                                                : ''}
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
                                            key={`${line.key}:${option.key}:${optionIndex}`}
                                            value={line.selections[option.key] ?? ''}
                                            onValueChange={(value) =>
                                              selectItemOption(line, product, optionIndex, value)
                                            }
                                          >
                                            <SelectTrigger
                                              className="min-w-[130px] flex-1"
                                              aria-label={t('{option} for new line {count}', { option: option.name, count: index + 1 })}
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
                                  <div className="flex items-center gap-2">
                                    <Input
                                      value={line.quantity}
                                      onChange={(e) =>
                                        updateItemLine(line.key, { quantity: e.target.value })
                                      }
                                      inputMode="numeric"
                                      aria-label={t('Quantity for new line {count}', { count: index + 1 })}
                                      className="h-9 w-20 text-end"
                                    />
                                    <span className="w-20 text-end text-sm font-medium">
                                      {variant ? formatMoney(lineTotal, currency) : '—'}
                                    </span>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-sm"
                                      className="text-muted-foreground hover:text-destructive"
                                      title={t('Remove line')}
                                      aria-label={t('Remove new line {count}', { count: index + 1 })}
                                      onClick={() =>
                                        setItemLines((current) =>
                                          current.filter(
                                            (entryLine) => entryLine.key !== line.key,
                                          ),
                                        )
                                      }
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </Button>
                                  </div>
                                </div>
                                {variant ? (
                                  <p
                                    className={cn(
                                      'font-mono text-[11px]',
                                      variant.stockQty <= 0
                                        ? 'font-semibold text-destructive'
                                        : 'text-muted-foreground',
                                    )}
                                  >
                                    {variant.sku} ·{' '}
                                    {variant.stockQty <= 0
                                      ? t('Out of stock')
                                      : t('{stock} in stock', { stock: variant.stockQty })}
                                  </p>
                                ) : product &&
                                  product.options.length > 0 &&
                                  product.options.every(
                                    (option) => !!line.selections[option.key],
                                  ) ? (
                                  <p className="text-[11px] text-muted-foreground">
                                    {t('This combination is not available.')}
                                  </p>
                                ) : null}
                              </div>
                            )}
                          </div>
                        )
                      })}
                      {itemLines.length === 0 && (
                        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                          <ShoppingCart className="mx-auto mb-1.5 h-4 w-4" />
                          {t('No line items. Add a product to continue.')}
                        </p>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setItemLines((current) => [...current, newItemDraft()])}
                        disabled={products.length === 0}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {t('Add item')}
                      </Button>
                    </div>
                  )}

                  <div className="space-y-1.5 border-t border-border/70 pt-3 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-muted-foreground">{t('Items subtotal')}</span>
                      <span>{formatMoney(itemPreviewSubtotal, currency)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-muted-foreground">{t('Delivery fee')}</span>
                      <span>
                        {order.deliveryFeeCents > 0
                          ? formatMoney(order.deliveryFeeCents, currency)
                          : t('Free')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5">
                      <span className="font-medium">{t('Preview total')}</span>
                      <span className="text-base font-semibold">
                        {formatMoney(itemPreviewTotal, currency)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={itemMutation.isPending}
                      onClick={() => {
                        setItemEditing(false)
                        setItemError('')
                      }}
                    >
                      {t('Cancel')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={itemMutation.isPending || productsQuery.isLoading}
                      onClick={saveItems}
                    >
                      {itemMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {t('Save items')}
                    </Button>
                  </div>
                </div>
              ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t('Product')}</TableHead>
                    <TableHead className="text-end">{t('Qty')}</TableHead>
                    <TableHead className="text-end">{t('Unit price')}</TableHead>
                    <TableHead className="text-end">{t('Line total')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item) => (
                    <TableRow key={item.id} className="hover:bg-transparent">
                      <TableCell>
                        <p className="text-sm font-medium">{item.name}</p>
                        {item.variantLabel && (
                          <p className="mt-0.5 text-xs font-medium text-foreground/80">
                            {item.variantLabel}
                          </p>
                        )}
                        {item.variantOptions.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.variantOptions.map((option) => (
                              <span
                                key={`${option.key}:${option.value}`}
                                className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground"
                              >
                                {option.name}: {option.value}
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{item.sku}</p>
                      </TableCell>
                      <TableCell className="text-end">{item.quantity}</TableCell>
                      <TableCell className="text-end text-muted-foreground">
                        {formatMoney(item.unitPriceCents, currency)}
                      </TableCell>
                      <TableCell className="text-end font-medium">
                        {formatMoney(item.unitPriceCents * item.quantity, currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="border-t border-border bg-muted/30 px-4 py-3">
                <div className="space-y-1.5 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">{t('Items subtotal')}</span>
                    <span>
                      {formatMoney(
                        order.items.reduce(
                          (sum, item) => sum + item.unitPriceCents * item.quantity,
                          0,
                        ),
                        currency,
                      )}
                    </span>
                  </div>
                  {order.deliveryAddress && (
                    <>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-muted-foreground">{t('Delivery fee')}</span>
                        <span className="flex items-center gap-1.5">
                          <span>
                            {order.deliveryFeeCents > 0
                              ? formatMoney(order.deliveryFeeCents, currency)
                              : t('Free')}
                          </span>
                          {order.status === 'pending' && !feeEditing && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={startFeeEdit}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              {order.deliveryFeeCents > 0 ? t('Edit fee') : t('Add fee')}
                            </Button>
                          )}
                        </span>
                      </div>
                      {order.status !== 'pending' && (
                        <p className="text-[11px] text-muted-foreground">
                          {t('Locked — only pending orders can change the delivery fee.')}
                        </p>
                      )}
                      {feeEditing && order.status === 'pending' && (
                        <div className="space-y-3 pt-1">
                          <DeliveryFeeControl
                            currency={currency}
                            enabled={feeEnabled}
                            amount={feeInput}
                            onEnabledChange={(enabled) => {
                              setFeeEnabled(enabled)
                              if (!enabled) setFeeInput('')
                              setFeeError('')
                            }}
                            onAmountChange={(amount) => {
                              setFeeInput(amount)
                              setFeeError('')
                            }}
                            disabled={feeMutation.isPending}
                            idPrefix="order-delivery-fee"
                          />
                          {feeError && (
                            <p className="text-xs font-medium text-destructive">{feeError}</p>
                          )}
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={feeMutation.isPending}
                              onClick={() => {
                                setFeeEditing(false)
                                setFeeError('')
                              }}
                            >
                              {t('Cancel')}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={feeMutation.isPending}
                              onClick={saveFee}
                            >
                              {feeMutation.isPending && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              )}
                              {t('Save fee')}
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5">
                    <span className="text-sm font-medium text-muted-foreground">{t('Total')}</span>
                    <span className="text-base font-semibold">
                      {formatMoney(order.totalCents, currency)}
                    </span>
                  </div>
                  {(order.status === 'completed' ||
                    order.status === 'delivered' ||
                    order.status === 'shipped') && (
                    <div className="mt-2 space-y-1 rounded-lg border border-border/70 bg-card/60 px-3 py-2">
                      <div className="flex items-center justify-between gap-4 text-xs">
                        <span className="text-muted-foreground">{t('Collected from customer')}</span>
                        <span className="font-medium">
                          {formatMoney(order.totalCents, currency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-xs">
                        <span className="text-muted-foreground">{t('Carrier shipping fare')}</span>
                        <span className="font-medium">
                          {order.shipment
                            ? formatMoney(order.shipment.costCents, currency)
                            : t('Not resolved')}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1 text-sm">
                        <span className="font-medium">{t('Net collected')}</span>
                        <span className="font-semibold">
                          {formatMoney(
                            order.totalCents - (order.shipment?.costCents ?? 0),
                            currency,
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

              )}
            </div>

            {order.status === 'pending' && (
              <div className="border-t border-border pt-4">
                {confirmAction === 'cancelled' ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                    <div className="flex items-start gap-3">
                      <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold">{t('Cancel this order?')}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t('All item quantities will be returned to stock. This cannot be undone.')}
                        </p>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => setConfirmAction(null)}
                          >
                            {t('Keep order')}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => mutation.mutate('cancelled')}
                          >
                            {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {t('Yes, cancel & restock')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-2 text-sm text-muted-foreground">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                      {t('Pending order. Start processing, complete it instantly, or cancel to return stock.')}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={mutation.isPending}
                        onClick={() => setConfirmAction('cancelled')}
                      >
                        <XCircle className="h-4 w-4" />
                        {t('Cancel order')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate('processing')}
                      >
                        {mutation.isPending && mutation.variables === 'processing' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : null}
                        {t('Start processing')}
                      </Button>
                      <Button
                        type="button"
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate('completed')}
                      >
                        {mutation.isPending && mutation.variables === 'completed' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        {t('Mark completed')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {order.status === 'processing' && (
              <div className="border-t border-border pt-4">
                {confirmAction === 'cancelled' ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                    <div className="flex items-start gap-3">
                      <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold">{t('Cancel this order?')}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t('All item quantities will be returned to stock. This cannot be undone.')}
                        </p>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => setConfirmAction(null)}
                          >
                            {t('Keep order')}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => mutation.mutate('cancelled')}
                          >
                            {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {t('Yes, cancel & restock')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-2 text-sm text-muted-foreground">
                      <Truck className="mt-0.5 h-4 w-4 shrink-0" />
                      {t('Processing order. Resolve shipping in the Shipping workspace, then mark it shipped there.')}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={mutation.isPending}
                        onClick={() => setConfirmAction('cancelled')}
                      >
                        <XCircle className="h-4 w-4" />
                        {t('Cancel order')}
                      </Button>
                      <Button
                        type="button"
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate('completed')}
                      >
                        {mutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        {t('Mark completed')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {order.status === 'shipped' && (
              <div className="border-t border-border pt-4">
                {confirmAction === 'returned' ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                    <div className="flex items-start gap-3">
                      <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold">{t('Mark this order as returned?')}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t('All item quantities will be returned to stock. This cannot be undone.')}
                        </p>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => setConfirmAction(null)}
                          >
                            {t('Keep order')}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => mutation.mutate('returned')}
                          >
                            {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {t('Yes, mark returned & restock')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-2 text-sm text-muted-foreground">
                      <Truck className="mt-0.5 h-4 w-4 shrink-0" />
                      {t('Order shipped. Mark it delivered when it arrives, or returned if it comes back.')}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={mutation.isPending}
                        onClick={() => setConfirmAction('returned')}
                      >
                        <RotateCcw className="h-4 w-4" />
                        {t('Mark returned')}
                      </Button>
                      <Button
                        type="button"
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate('delivered')}
                      >
                        {mutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        {t('Mark delivered')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {order.status === 'delivered' && (
              <div className="border-t border-border pt-4">
                {confirmAction === 'returned' ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                    <div className="flex items-start gap-3">
                      <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold">{t('Mark this order as returned?')}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t('All item quantities will be returned to stock. This cannot be undone.')}
                        </p>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => setConfirmAction(null)}
                          >
                            {t('Keep order')}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => mutation.mutate('returned')}
                          >
                            {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {t('Yes, mark returned & restock')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-2 text-sm text-muted-foreground">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      {t('Order delivered. Complete it to recognize the net collected amount, or mark it returned.')}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={mutation.isPending}
                        onClick={() => setConfirmAction('returned')}
                      >
                        <RotateCcw className="h-4 w-4" />
                        {t('Mark returned')}
                      </Button>
                      <Button
                        type="button"
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate('completed')}
                      >
                        {mutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        {t('Mark completed')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {order.status === 'completed' && (
              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center gap-2 rounded-lg border border-success/25 bg-success/5 px-4 py-3 text-sm text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {t('This order is completed. Stock remains deducted from the catalog.')}
                </div>
                {confirmAction === 'returned' ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                    <div className="flex items-start gap-3">
                      <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold">{t('Mark this order as returned?')}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t('All item quantities will be returned to stock. This cannot be undone.')}
                        </p>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => setConfirmAction(null)}
                          >
                            {t('Keep order')}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => mutation.mutate('returned')}
                          >
                            {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {t('Yes, mark returned & restock')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={mutation.isPending}
                      onClick={() => setConfirmAction('returned')}
                    >
                      <RotateCcw className="h-4 w-4" />
                      {t('Mark returned')}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {order.status === 'cancelled' && (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                <XCircle className="h-4 w-4 shrink-0" />
                {t('This order was cancelled and its stock was restored.')}
              </div>
            )}
            {order.status === 'returned' && (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                <RotateCcw className="h-4 w-4 shrink-0" />
                {t('This order was returned and its stock was restored.')}
              </div>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
