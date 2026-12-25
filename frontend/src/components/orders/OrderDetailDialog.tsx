import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock, Loader2, RotateCcw, XCircle } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import { formatDateTime, formatMoney, shortId } from '../../lib/utils'
import { ErrorState, LoadingState, StatusBadge } from '../shared'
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

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api.getOrder(orderId),
  })
  const customersQuery = useQuery({
    queryKey: ['customers', ''],
    queryFn: () => api.listCustomers(''),
  })

  const customerMutation = useMutation({
    mutationFn: (nextCustomerId: string) =>
      api.updateOrderCustomer(orderId, nextCustomerId === WALK_IN ? '' : nextCustomerId),
    onSuccess: (updated) => {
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
            </div>

            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Unit price</TableHead>
                    <TableHead className="text-right">Line total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item) => (
                    <TableRow key={item.id} className="hover:bg-transparent">
                      <TableCell>
                        <p className="text-sm font-medium">{item.name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{item.sku}</p>
                      </TableCell>
                      <TableCell className="text-right">{item.quantity}</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {formatMoney(item.unitPriceCents, currency)}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatMoney(item.unitPriceCents * item.quantity, currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-3">
                <span className="text-sm font-medium text-muted-foreground">Total</span>
                <span className="text-base font-semibold">{formatMoney(order.totalCents, currency)}</span>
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
