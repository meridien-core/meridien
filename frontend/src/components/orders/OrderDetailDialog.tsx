import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock, Loader2, MapPin, Pencil, RotateCcw, XCircle } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import { centsToInput, formatDateTime, formatMoney, parseMoneyToCents, shortId } from '../../lib/utils'
import { ErrorState, LoadingState, StatusBadge } from '../shared'
import { DeliveryFeeControl } from './DeliveryFeeControl'
import { Button } from '../ui/button'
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
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [addressEditing, setAddressEditing] = useState(false)
  const [addressSelection, setAddressSelection] = useState<OrderAddressSelection>({ mode: 'none' })
  const [addressError, setAddressError] = useState('')
  const [feeEditing, setFeeEditing] = useState(false)
  const [feeEnabled, setFeeEnabled] = useState(false)
  const [feeInput, setFeeInput] = useState('')
  const [feeError, setFeeError] = useState('')

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api.getOrder(orderId),
  })
  const customersQuery = useQuery({
    queryKey: ['customers', ''],
    queryFn: () => api.listCustomers(''),
  })
  const addressFieldsQuery = useQuery({
    queryKey: ['address-fields'],
    queryFn: () => api.listAddressFields(),
  })
  const addressFields = addressFieldsQuery.data ?? []

  const customerMutation = useMutation({
    mutationFn: (nextCustomerId: string) =>
      api.updateOrderCustomer(orderId, nextCustomerId === WALK_IN ? '' : nextCustomerId),
    onSuccess: (updated) => {
      setAddressEditing(false)
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
      toast({
        title: 'Customer updated',
        description: updated.customerId
          ? `Order #${shortId(updated.id)} is now linked to ${updated.customerName}.`
          : `Order #${shortId(updated.id)} is now a walk-in order.`,
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: 'Could not update customer', description: (error as Error).message, variant: 'error' })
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
        title: updated.deliveryAddress ? 'Delivery address updated' : 'Delivery address removed',
        description: updated.deliveryAddress
          ? `Order #${shortId(updated.id)} will be delivered to ${updated.deliveryAddress.line1}.`
          : `Order #${shortId(updated.id)} is now marked for pickup.`,
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: 'Could not update address', description: (error as Error).message, variant: 'error' })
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
        title: updated.deliveryFeeCents > 0 ? 'Delivery fee updated' : 'Delivery set to free',
        description:
          updated.deliveryFeeCents > 0
            ? `Order #${shortId(updated.id)} has a delivery fee of ${formatMoney(updated.deliveryFeeCents, currency)}.`
            : `Order #${shortId(updated.id)} now has free delivery.`,
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: 'Could not update delivery fee', description: (error as Error).message, variant: 'error' })
    },
  })

  const mutation = useMutation({
    mutationFn: (status: 'completed' | 'cancelled') => api.updateOrderStatus(orderId, status),
    onSuccess: (order) => {
      invalidateOrderData(queryClient)
      toast({
        title: order.status === 'completed' ? 'Order completed' : 'Order cancelled',
        description:
          order.status === 'completed'
            ? `Order #${shortId(order.id)} was marked as completed.`
            : `Order #${shortId(order.id)} was cancelled and stock was restored.`,
        variant: 'success',
      })
      setConfirmCancel(false)
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] })
    },
    onError: (error) => {
      toast({ title: 'Could not update order', description: (error as Error).message, variant: 'error' })
    },
  })

  const order = orderQuery.data
  const selectedCustomer =
    (customersQuery.data ?? []).find((customer) => customer.id === order?.customerId) ?? null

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
        setFeeError('Enter a valid delivery fee with up to 2 decimal places.')
        return
      }
      setFeeError('')
      feeMutation.mutate(cents)
      return
    }
    setFeeError('')
    feeMutation.mutate(0)
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle>Order #{shortId(order?.id ?? orderId)}</DialogTitle>
            {order && <StatusBadge status={order.status} />}
          </div>
          <DialogDescription className="break-all font-mono text-xs">{orderId}</DialogDescription>
        </DialogHeader>

        {orderQuery.isLoading ? (
          <LoadingState label="Loading order…" />
        ) : orderQuery.isError ? (
          <ErrorState
            message={(orderQuery.error as Error).message}
            onRetry={() => void orderQuery.refetch()}
          />
        ) : order ? (
          <div className="space-y-5">
            <div className="grid gap-3 rounded-lg border border-border bg-muted/30 p-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Customer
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
                    aria-label="Order customer"
                  >
                    <SelectValue placeholder="Walk-in customer" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={WALK_IN}>Walk-in customer</SelectItem>
                    {(customersQuery.data ?? []).map((customer) => (
                      <SelectItem key={customer.id} value={customer.id}>
                        {customer.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Assigning a customer updates this order’s history without changing its items or total.
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Placed
                </p>
                <p className="mt-1 text-sm font-medium">{formatDateTime(order.createdAt)}</p>
              </div>
              {order.notes && (
                <div className="sm:col-span-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Notes
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{order.notes}</p>
                </div>
              )}

              <div className="border-t border-border/70 pt-3 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" />
                    Delivery address
                  </p>
                  {order.status === 'pending' && !addressEditing && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={startAddressEdit}
                      disabled={addressFieldsQuery.isLoading}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {order.deliveryAddress ? 'Change address' : 'Add address'}
                    </Button>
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
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={addressMutation.isPending}
                        onClick={saveAddress}
                      >
                        {addressMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Save address
                      </Button>
                    </div>
                  </div>
                ) : order.deliveryAddress ? (
                  <>
                    <div className="mt-2">
                      <OrderAddressSnapshot address={order.deliveryAddress} />
                    </div>
                    {order.status !== 'pending' && (
                      <p className="mt-1.5 text-[11px] text-muted-foreground">
                        Locked — completed and cancelled orders keep their address snapshot.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    {order.status === 'pending'
                      ? 'No delivery address — pickup order. Add one if you plan to deliver.'
                      : 'No delivery address — this was a pickup order.'}
                  </p>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Product</TableHead>
                    <TableHead className="text-end">Qty</TableHead>
                    <TableHead className="text-end">Unit price</TableHead>
                    <TableHead className="text-end">Line total</TableHead>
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
                    <span className="text-muted-foreground">Items subtotal</span>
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
                        <span className="text-muted-foreground">Delivery fee</span>
                        <span className="flex items-center gap-1.5">
                          <span>
                            {order.deliveryFeeCents > 0
                              ? formatMoney(order.deliveryFeeCents, currency)
                              : 'Free'}
                          </span>
                          {order.status === 'pending' && !feeEditing && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={startFeeEdit}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              {order.deliveryFeeCents > 0 ? 'Edit fee' : 'Add fee'}
                            </Button>
                          )}
                        </span>
                      </div>
                      {order.status !== 'pending' && (
                        <p className="text-[11px] text-muted-foreground">
                          Locked — completed and cancelled orders keep their delivery fee.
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
                              Cancel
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
                              Save fee
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5">
                    <span className="text-sm font-medium text-muted-foreground">Total</span>
                    <span className="text-base font-semibold">
                      {formatMoney(order.totalCents, currency)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {order.status === 'pending' && (
              <div className="border-t border-border pt-4">
                {confirmCancel ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                    <div className="flex items-start gap-3">
                      <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold">Cancel this order?</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          All item quantities will be returned to stock. This cannot be undone.
                        </p>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => setConfirmCancel(false)}
                          >
                            Keep order
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={mutation.isPending}
                            onClick={() => mutation.mutate('cancelled')}
                          >
                            {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            Yes, cancel & restock
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-2 text-sm text-muted-foreground">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                      Pending order. Mark it complete after fulfilment, or cancel to return stock.
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={mutation.isPending}
                        onClick={() => setConfirmCancel(true)}
                      >
                        <XCircle className="h-4 w-4" />
                        Cancel order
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
                        Mark completed
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {order.status === 'completed' && (
              <div className="flex items-center gap-2 rounded-lg border border-success/25 bg-success/5 px-4 py-3 text-sm text-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                This order is completed. Stock remains deducted from the catalog.
              </div>
            )}
            {order.status === 'cancelled' && (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                <XCircle className="h-4 w-4 shrink-0" />
                This order was cancelled and its stock was restored.
              </div>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
