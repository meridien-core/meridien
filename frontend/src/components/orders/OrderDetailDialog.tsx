import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Clock,
  History,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  ShoppingCart,
  Trash2,
  Truck,
  Wallet,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../../lib/i18n'
import type {
  Order,
  OrderItemInput,
  OrderItemOption,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Product,
  ShipmentEventStatus,
} from '../../lib/types'
import {
  derivedPaymentStatus,
  PAYMENT_METHODS,
  paymentMethodLabel,
  paymentStatusLabel,
  paymentStatusOptionsForMethod,
  SHIPMENT_EVENT_STATUSES,
  shipmentEventLabel,
} from '../../lib/payment'
import {
  centsToInput,
  cn,
  formatDateTime,
  formatMoney,
  parseMoneyToCents,
  shortId,
} from '../../lib/utils'
import { AutoBidi, Ltr, Money, RichText } from '../Bidi'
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
  const [trackingInput, setTrackingInput] = useState('')
  const [actualCostInput, setActualCostInput] = useState('')
  const [shipmentDetailError, setShipmentDetailError] = useState('')
  const [eventStatus, setEventStatus] = useState<ShipmentEventStatus>('in_transit')
  const [eventNote, setEventNote] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('')
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | ''>('')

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
        description: updated.customerId ? (
          <RichText
            template={t('Order #{id} is now linked to {name}.')}
            params={{ id: shortId(updated.id), name: updated.customerName }}
            ltr={['id']}
            auto={['name']}
          />
        ) : (
          <RichText
            template={t('Order #{id} is now a walk-in order.')}
            params={{ id: shortId(updated.id) }}
            ltr={['id']}
          />
        ),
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
        description: updated.deliveryAddress ? (
          <RichText
            template={t('Order #{id} will be delivered to {line}.')}
            params={{ id: shortId(updated.id), line: updated.deliveryAddress.line1 }}
            ltr={['id']}
            auto={['line']}
          />
        ) : (
          <RichText
            template={t('Order #{id} is now marked for pickup.')}
            params={{ id: shortId(updated.id) }}
            ltr={['id']}
          />
        ),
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
          updated.deliveryFeeCents > 0 ? (
            <RichText
              template={t('Order #{id} has a delivery fee of {fee}.')}
              params={{
                id: shortId(updated.id),
                fee: <Money cents={updated.deliveryFeeCents} currency={currency} />,
              }}
              ltr={['id']}
            />
          ) : (
            <RichText
              template={t('Order #{id} now has free delivery.')}
              params={{ id: shortId(updated.id) }}
              ltr={['id']}
            />
          ),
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
        description:
          updated.itemCount === 1 ? (
            <RichText
              template={t('Order #{id} now has {count} item · {total}. Stock changes were logged.')}
              params={{
                id: shortId(updated.id),
                count: updated.itemCount,
                total: <Money cents={updated.totalCents} currency={currency} />,
              }}
              ltr={['id']}
            />
          ) : (
            <RichText
              template={t('Order #{id} now has {count} items · {total}. Stock changes were logged.')}
              params={{
                id: shortId(updated.id),
                count: updated.itemCount,
                total: <Money cents={updated.totalCents} currency={currency} />,
              }}
              ltr={['id']}
            />
          ),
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
      const statusDescription = (template: string) => (
        <RichText template={template} params={{ id: shortId(order.id) }} ltr={['id']} />
      )
      const statusCopy: Record<string, { title: string; description: ReactNode }> = {
        processing: {
          title: t('Order moved to processing'),
          description: statusDescription(t('Order #{id} is now processing.')),
        },
        shipped: {
          title: t('Order marked as shipped'),
          description: statusDescription(t('Order #{id} is now shipped.')),
        },
        delivered: {
          title: t('Order marked as delivered'),
          description: statusDescription(t('Order #{id} was marked as delivered.')),
        },
        completed: {
          title: t('Order completed'),
          description: statusDescription(t('Order #{id} was marked as completed.')),
        },
        cancelled: {
          title: t('Order cancelled'),
          description: statusDescription(t('Order #{id} was cancelled and stock was restored.')),
        },
        returned: {
          title: t('Order returned'),
          description: statusDescription(t('Order #{id} was marked as returned and stock was restored.')),
        },
      }
      const copy = statusCopy[order.status] ?? {
        title: t('Order updated'),
        description: statusDescription(t('Order #{id} was updated.')),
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

  const loadedOrder = orderQuery.data
  useEffect(() => {
    if (!loadedOrder) return
    setTrackingInput(loadedOrder.shipment?.trackingNumber ?? '')
    setActualCostInput(
      loadedOrder.shipment?.actualCostCents != null
        ? centsToInput(loadedOrder.shipment.actualCostCents)
        : '',
    )
    setPaymentMethod(loadedOrder.paymentMethod ?? '')
    setPaymentStatus(loadedOrder.paymentStatus ?? '')
  }, [
    loadedOrder?.id,
    loadedOrder?.shipment?.trackingNumber,
    loadedOrder?.shipment?.actualCostCents,
    loadedOrder?.paymentMethod,
    loadedOrder?.paymentStatus,
  ])

  const shipmentDetailsMutation = useMutation({
    mutationFn: (input: { trackingNumber: string; actualCostCents: number | null }) =>
      api.updateShipmentDetails(orderId, input),
    onSuccess: (updated) => {
      invalidateOrderData(queryClient)
      queryClient.setQueryData(['order', orderId], updated)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      setShipmentDetailError('')
      setTrackingInput(updated.shipment?.trackingNumber ?? '')
      setActualCostInput(
        updated.shipment?.actualCostCents != null
          ? centsToInput(updated.shipment.actualCostCents)
          : '',
      )
      toast({ title: t('Shipment details updated'), variant: 'success' })
    },
    onError: (error) => {
      setShipmentDetailError(formatUnknownError(error))
    },
  })

  const shipmentEventMutation = useMutation({
    mutationFn: (input: { status: ShipmentEventStatus; note: string }) =>
      api.recordShipmentEvent(orderId, input),
    onSuccess: (updated) => {
      invalidateOrderData(queryClient)
      queryClient.setQueryData(['order', orderId], updated)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      setEventNote('')
      toast({ title: t('Shipment event added'), variant: 'success' })
    },
    onError: (error) => {
      toast({
        title: t('Could not add shipment event'),
        description: formatUnknownError(error),
        variant: 'error',
      })
    },
  })

  const paymentMutation = useMutation({
    mutationFn: (input: { paymentMethod: PaymentMethod | ''; paymentStatus: PaymentStatus | '' }) =>
      api.updateOrderPayment(orderId, input),
    onSuccess: (updated) => {
      invalidateOrderData(queryClient)
      queryClient.setQueryData(['order', orderId], updated)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      setPaymentMethod(updated.paymentMethod)
      setPaymentStatus(updated.paymentStatus)
      toast({ title: t('Payment updated'), variant: 'success' })
    },
    onError: (error) => {
      toast({
        title: t('Could not update payment'),
        description: formatUnknownError(error),
        variant: 'error',
      })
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

  function saveShipmentDetails() {
    const raw = actualCostInput.trim()
    let actualCostCents: number | null = null
    if (raw !== '') {
      const cents = parseMoneyToCents(raw)
      if (cents === null) {
        setShipmentDetailError(t('Enter a valid carrier cost with up to 2 decimal places.'))
        return
      }
      actualCostCents = cents
    }
    setShipmentDetailError('')
    shipmentDetailsMutation.mutate({
      trackingNumber: trackingInput.trim(),
      actualCostCents,
    })
  }

  function changePaymentMethod(method: string) {
    const next = method as PaymentMethod | ''
    setPaymentMethod(next)
    setPaymentStatus(derivedPaymentStatus(next, paymentStatus))
  }

  function savePayment() {
    if (!paymentMethod || !paymentStatus) return
    paymentMutation.mutate({ paymentMethod, paymentStatus })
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
            <DialogTitle>
              {t('Order')} <Ltr>#{shortId(order?.id ?? orderId)}</Ltr>
            </DialogTitle>
            {order && <StatusBadge status={order.status} />}
          </div>
          <DialogDescription className="break-all text-xs"><Ltr className="font-mono">{orderId}</Ltr></DialogDescription>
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
            <div className="grid gap-3 rounded-[10px] border border-border bg-muted/30 p-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="mono-label">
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
                        <AutoBidi>{customer.name}</AutoBidi>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t('Assigning a customer updates this order’s history without changing its items or total.')}
                </p>
              </div>
              <div>
                <p className="mono-label">
                  {t('Placed')}
                </p>
                <p className="mt-1 text-sm font-medium tabular-nums">{formatDateTime(order.createdAt)}</p>
              </div>
              {order.notes && (
                <div className="sm:col-span-2">
                  <p className="mono-label">
                    {t('Notes')}
                  </p>
                  <p dir="auto" className="mt-1 whitespace-pre-wrap text-sm">{order.notes}</p>
                </div>
              )}

              <div className="border-t border-border/70 pt-3 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="mono-label flex items-center gap-1.5">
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
                      <div className="mt-2 rounded-[10px] border border-border bg-muted/40 px-3.5 py-2.5 text-xs">
                        <p className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                          <Truck className="h-3.5 w-3.5 text-muted-foreground" />
                          <AutoBidi>{order.shipment.providerName}</AutoBidi>
                          <span className="badge inline-block shrink-0 whitespace-nowrap rounded-[6px] border border-border bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {t('Shipping resolved')}
                          </span>
                        </p>
                        <p className="mt-1 text-muted-foreground">
                        {[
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
                          .map((part, index) => (
                            <span key={`${part}-${index}`}>
                              {index > 0 && ' · '}
                              <AutoBidi>{part}</AutoBidi>
                            </span>
                          ))}
                      </p>
                        <p className="mt-1 text-muted-foreground">
                          <AutoBidi>{order.shipment.address.line1}</AutoBidi>
                          {order.shipment.address.line2 && (
                            <>
                              {' — '}
                              <AutoBidi>{order.shipment.address.line2}</AutoBidi>
                            </>
                          )}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {t('Carrier cost (internal):')}{' '}
                          <Money cents={order.shipment.costCents} currency={currency} />
                        </p>
                        {order.shipment.actualCostCents != null && (
                          <p className="mt-0.5 text-muted-foreground">
                            {t('Actual carrier cost:')}{' '}
                            <Money cents={order.shipment.actualCostCents} currency={currency} />
                          </p>
                        )}
                        <p className="mt-0.5 text-muted-foreground">
                          {t('Tracking / AWB:')}{' '}
                          {order.shipment.trackingNumber ? (
                            <Ltr className="font-mono">{order.shipment.trackingNumber}</Ltr>
                          ) : (
                            t('Not recorded')
                          )}
                        </p>

                        <div className="mt-3 space-y-2 border-t border-border pt-3">
                          <p className="flex items-center gap-1.5 font-semibold text-foreground">
                            <Pencil className="h-3 w-3 text-muted-foreground" />
                            {t('Tracking & carrier cost')}
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div>
                              <label
                                htmlFor="order-shipment-tracking"
                                className="mb-1 block text-[11px] font-medium text-muted-foreground"
                              >
                                {t('Tracking / AWB')}
                              </label>
                              <Input
                                id="order-shipment-tracking"
                                value={trackingInput}
                                onChange={(event) => setTrackingInput(event.target.value)}
                                maxLength={255}
                                placeholder={t('e.g. AWB-12345')}
                                dir="ltr"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="order-shipment-actual-cost"
                                className="mb-1 block text-[11px] font-medium text-muted-foreground"
                              >
                                {t('Actual carrier cost')} ({currency})
                              </label>
                              <Input
                                id="order-shipment-actual-cost"
                                value={actualCostInput}
                                onChange={(event) => setActualCostInput(event.target.value)}
                                inputMode="decimal"
                                placeholder={formatMoney(order.shipment.costCents, currency)}
                                dir="ltr"
                              />
                            </div>
                          </div>
                          {shipmentDetailError && (
                            <p className="text-xs font-medium text-destructive">
                              {shipmentDetailError}
                            </p>
                          )}
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={shipmentDetailsMutation.isPending}
                              onClick={saveShipmentDetails}
                            >
                              {shipmentDetailsMutation.isPending && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              )}
                              {t('Save shipment details')}
                            </Button>
                          </div>
                        </div>

                        <div className="mt-3 space-y-2 border-t border-border pt-3">
                          <p className="flex items-center gap-1.5 font-semibold text-foreground">
                            <History className="h-3 w-3 text-muted-foreground" />
                            {t('Shipment history')}
                          </p>
                          {order.shipment.events.length === 0 ? (
                            <p className="text-muted-foreground">{t('No shipment events yet.')}</p>
                          ) : (
                            <ol className="space-y-1.5">
                              {order.shipment.events.map((event) => (
                                <li
                                  key={event.id}
                                  className="rounded-[8px] border border-border/70 bg-card/70 px-2.5 py-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium text-foreground">
                                      {shipmentEventLabel(event.status)}
                                    </span>
                                    <span className="text-[10px] text-muted-foreground tabular-nums">
                                      {formatDateTime(event.createdAt)}
                                    </span>
                                  </div>
                                  {event.note && (
                                    <p dir="auto" className="mt-0.5 text-muted-foreground">{event.note}</p>
                                  )}
                                </li>
                              ))}
                            </ol>
                          )}
                          <div className="grid gap-2 sm:grid-cols-[minmax(0,150px)_minmax(0,1fr)_auto]">
                            <Select
                              value={eventStatus}
                              onValueChange={(value) =>
                                setEventStatus(value as ShipmentEventStatus)
                              }
                            >
                              <SelectTrigger aria-label={t('Shipment event status')}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {SHIPMENT_EVENT_STATUSES.map((status) => (
                                  <SelectItem key={status} value={status}>
                                    {shipmentEventLabel(status)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Input
                              value={eventNote}
                              onChange={(event) => setEventNote(event.target.value)}
                              maxLength={500}
                              aria-label={t('Shipment event note')}
                              placeholder={t('Optional note')}
                              dir="auto"
                            />
                            <Button
                              type="button"
                              size="sm"
                              disabled={shipmentEventMutation.isPending}
                              onClick={() =>
                                shipmentEventMutation.mutate({
                                  status: eventStatus,
                                  note: eventNote.trim(),
                                })
                              }
                            >
                              {shipmentEventMutation.isPending ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Plus className="h-3.5 w-3.5" />
                              )}
                              {t('Add event')}
                            </Button>
                          </div>
                        </div>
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

              <div className="border-t border-border/70 pt-3 sm:col-span-2">
                <p className="mono-label flex items-center gap-1.5">
                  <Wallet className="h-3.5 w-3.5" />
                  {t('Payment')}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('Current: {method} · {status}', {
                    method: paymentMethodLabel(order.paymentMethod),
                    status: paymentStatusLabel(order.paymentStatus),
                  })}
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                  <div>
                    <label
                      htmlFor="order-payment-method"
                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                    >
                      {t('Payment method')}
                    </label>
                    <Select value={paymentMethod || undefined} onValueChange={changePaymentMethod}>
                      <SelectTrigger
                        id="order-payment-method"
                        className="h-9 bg-card"
                        aria-label={t('Payment method')}
                      >
                        <SelectValue placeholder={t('Select payment method')} />
                      </SelectTrigger>
                      <SelectContent>
                        {PAYMENT_METHODS.map((method) => (
                          <SelectItem key={method} value={method}>
                            {paymentMethodLabel(method)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label
                      htmlFor="order-payment-status"
                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                    >
                      {t('Payment status')}
                    </label>
                    <Select
                      value={paymentStatus || undefined}
                      onValueChange={(value) => setPaymentStatus(value as PaymentStatus)}
                      disabled={!paymentMethod}
                    >
                      <SelectTrigger
                        id="order-payment-status"
                        className="h-9 bg-card"
                        aria-label={t('Payment status')}
                      >
                        <SelectValue placeholder={t('Select payment status')} />
                      </SelectTrigger>
                      <SelectContent>
                        {paymentStatusOptionsForMethod(paymentMethod, paymentStatus).map(
                          (status) => (
                            <SelectItem key={status} value={status}>
                              {paymentStatusLabel(status)}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!paymentMethod || !paymentStatus || paymentMutation.isPending}
                    onClick={savePayment}
                  >
                    {paymentMutation.isPending && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {t('Save payment')}
                  </Button>
                </div>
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
                <div className="space-y-3 rounded-[10px] border border-border p-3 sm:p-4">
                  <p className="text-xs text-muted-foreground">
                    {t('Existing lines keep their original price and product snapshot; new lines use current catalog prices. Stock is adjusted and logged when you save.')}
                  </p>
                  {itemErrorMessage && (
                    <div className="rounded-[10px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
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
                            className="rounded-[10px] border border-border bg-card/60 p-2.5"
                          >
                            {entry.existing ? (
                              <div className="flex flex-wrap items-start gap-2">
                                <div className="min-w-0 flex-1">
                                  <AutoBidi className="text-sm font-medium">{line.name}</AutoBidi>
                                  {line.variantLabel && (
                                    <p className="mt-0.5 text-xs font-medium text-foreground/80">
                                      <AutoBidi>{line.variantLabel}</AutoBidi>
                                    </p>
                                  )}
                                  {line.variantOptions && line.variantOptions.length > 0 && (
                                    <div className="mt-1 flex flex-wrap gap-1">
                                      {line.variantOptions.map((option) => (
                                        <span
                                          key={`${option.key}:${option.value}`}
                                          className="badge inline-block shrink-0 whitespace-nowrap rounded-[6px] border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground"
                                        >
                                          <AutoBidi>{option.name}</AutoBidi>: <AutoBidi>{option.value}</AutoBidi>
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                                    <Ltr className="font-mono">{line.sku}</Ltr> ·{' '}
                                    <Money cents={line.unitPriceCents ?? 0} currency={currency} />{' '}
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
                                    dir="ltr"
                                  />
                                  <span className="w-20 text-end text-sm font-medium tabular-nums">
                                    <Money cents={lineTotal} currency={currency} />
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
                                              <AutoBidi>{productOption.name}</AutoBidi>
                                              {simple && simpleVariant ? (
                                                <>
                                                  {' · '}
                                                  <Ltr className="font-mono">{simpleVariant.sku}</Ltr>
                                                </>
                                              ) : (
                                                ''
                                              )}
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
                                      dir="ltr"
                                    />
                                    <span className="w-20 text-end text-sm font-medium tabular-nums">
                                      {variant ? <Money cents={lineTotal} currency={currency} /> : '—'}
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
                                      'text-[11px]',
                                      variant.stockQty <= 0
                                        ? 'font-semibold text-destructive'
                                        : 'text-muted-foreground',
                                    )}
                                  >
                                    <Ltr className="font-mono">{variant.sku}</Ltr> ·{' '}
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
                        <p className="rounded-[10px] border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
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
                      <span className="tabular-nums"><Money cents={itemPreviewSubtotal} currency={currency} /></span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-muted-foreground">{t('Delivery fee')}</span>
                      <span className="tabular-nums">
                        {order.deliveryFeeCents > 0 ? (
                          <Money cents={order.deliveryFeeCents} currency={currency} />
                        ) : (
                          t('Free')
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5">
                      <span className="font-medium">{t('Preview total')}</span>
                      <span className="text-base font-semibold tabular-nums">
                        <Money cents={itemPreviewTotal} currency={currency} />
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
            <div className="overflow-hidden rounded-[10px] border border-border">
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
                        <AutoBidi className="text-sm font-medium">{item.name}</AutoBidi>
                        {item.variantLabel && (
                          <p className="mt-0.5 text-xs font-medium text-foreground/80">
                            <AutoBidi>{item.variantLabel}</AutoBidi>
                          </p>
                        )}
                        {item.variantOptions.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.variantOptions.map((option) => (
                              <span
                                key={`${option.key}:${option.value}`}
                                className="badge rounded-[6px] border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground"
                              >
                                <AutoBidi>{option.name}</AutoBidi>: <AutoBidi>{option.value}</AutoBidi>
                              </span>
                            ))}
                          </div>
                        )}
                        <Ltr className="mt-0.5 block font-mono text-[11px] text-muted-foreground">{item.sku}</Ltr>
                      </TableCell>
                      <TableCell className="text-end tabular-nums">{item.quantity}</TableCell>
                      <TableCell className="text-end text-muted-foreground tabular-nums">
                        <Money cents={item.unitPriceCents} currency={currency} />
                      </TableCell>
                      <TableCell className="text-end font-medium tabular-nums">
                        <Money cents={item.unitPriceCents * item.quantity} currency={currency} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="border-t border-border bg-muted/30 px-4 py-3">
                <div className="space-y-1.5 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">{t('Items subtotal')}</span>
                    <span className="tabular-nums">
                      <Money
                        cents={order.items.reduce(
                          (sum, item) => sum + item.unitPriceCents * item.quantity,
                          0,
                        )}
                        currency={currency}
                      />
                    </span>
                  </div>
                  {order.deliveryAddress && (
                    <>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-muted-foreground">{t('Delivery fee')}</span>
                        <span className="flex items-center gap-1.5">
                          <span className="tabular-nums">
                            {order.deliveryFeeCents > 0 ? (
                              <Money cents={order.deliveryFeeCents} currency={currency} />
                            ) : (
                              t('Free')
                            )}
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
                    <span className="text-base font-semibold tabular-nums">
                      <Money cents={order.totalCents} currency={currency} />
                    </span>
                  </div>
                  {(order.status === 'completed' ||
                    order.status === 'delivered' ||
                    order.status === 'shipped') && (
                    <div className="mt-2 space-y-1 rounded-[8px] border border-border/70 bg-card/60 px-3 py-2">
                      <div className="flex items-center justify-between gap-4 text-xs">
                        <span className="text-muted-foreground">{t('Order total')}</span>
                        <span className="font-medium tabular-nums">
                          <Money cents={order.totalCents} currency={currency} />
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-xs">
                        <span className="text-muted-foreground">{t('Carrier shipping fare')}</span>
                        <span className="font-medium tabular-nums">
                          {order.shipment ? (
                            <Money
                              cents={order.shipment.actualCostCents ?? order.shipment.costCents}
                              currency={currency}
                            />
                          ) : (
                            t('Not resolved')
                          )}
                        </span>
                      </div>
                      <p className="pt-1 text-[11px] text-muted-foreground">
                        {t('Carrier costs stay separate from customer sales.')}
                      </p>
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
                  <div className="rounded-[10px] border border-destructive/30 bg-destructive-soft p-4">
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
                  <div className="rounded-[10px] border border-destructive/30 bg-destructive-soft p-4">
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
                  <div className="rounded-[10px] border border-destructive/30 bg-destructive-soft p-4">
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
                  <div className="rounded-[10px] border border-destructive/30 bg-destructive-soft p-4">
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
                      {t('Order delivered. Complete it to recognize the sale, or mark it returned.')}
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
                <div className="flex items-center gap-2 rounded-[10px] border border-success/25 bg-success/5 px-4 py-3 text-sm text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {t('This order is completed. Stock remains deducted from the catalog.')}
                </div>
                {confirmAction === 'returned' ? (
                  <div className="rounded-[10px] border border-destructive/30 bg-destructive-soft p-4">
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
              <div className="flex items-center gap-2 rounded-[10px] border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                <XCircle className="h-4 w-4 shrink-0" />
                {t('This order was cancelled and its stock was restored.')}
              </div>
            )}
            {order.status === 'returned' && (
              <div className="flex items-center gap-2 rounded-[10px] border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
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
