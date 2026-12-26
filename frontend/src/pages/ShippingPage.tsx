import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Filter,
  Loader2,
  MapPin,
  RefreshCw,
  Truck,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { ShipOrderDialog } from '../components/orders/ShipOrderDialog'
import { EmptyState, ErrorState, LoadingState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { api } from '../lib/api'
import { invalidateOrderData } from '../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import type { AddressFieldDefinition, Customer, Order } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { cn, formatDateTime, formatMoney, shortId } from '../lib/utils'

type ShippingFilter = 'needs' | 'ready' | 'shipped' | 'all'
type ExportFormat = 'csv' | 'xlsx'

const PAGE_SIZE = 50

async function loadAllOrders(status: string): Promise<Order[]> {
  const all: Order[] = []
  let offset = 0
  for (;;) {
    const page = await api.listOrders('', status, 200, offset)
    all.push(...page.orders)
    if (page.orders.length === 0 || all.length >= page.total) break
    offset += page.orders.length
  }
  return all
}

function ShippingOrderDialog({
  orderId,
  currency,
  onClose,
}: {
  orderId: string
  currency: string
  onClose: () => void
}) {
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

  const order = orderQuery.data
  if (orderQuery.isLoading) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Resolve shipping')}</DialogTitle>
          </DialogHeader>
          <LoadingState label={t('Loading order…')} />
        </DialogContent>
      </Dialog>
    )
  }
  if (orderQuery.isError || !order) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Resolve shipping')}</DialogTitle>
          </DialogHeader>
          <ErrorState
            message={formatUnknownError(orderQuery.error ?? new Error(t('Could not load')))}
            onRetry={() => void orderQuery.refetch()}
          />
          <div className="flex justify-end">
            <Button variant="outline" onClick={onClose}>
              {t('Close')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }
  const customer: Customer | null =
    (customersQuery.data ?? []).find((entry) => entry.id === order.customerId) ?? null
  const addressFields: AddressFieldDefinition[] = addressFieldsQuery.data ?? []
  return (
    <ShipOrderDialog
      order={order}
      customer={customer}
      addressFields={addressFields}
      currency={currency}
      onClose={onClose}
      onShipped={() => onClose()}
    />
  )
}

export default function ShippingPage() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { language } = useLanguage()
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'EGP'
  const [filter, setFilter] = useState<ShippingFilter>('needs')
  const [page, setPage] = useState(0)
  const [shipOrderId, setShipOrderId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())

  const processingQuery = useQuery({
    queryKey: ['shipping-orders', 'processing'],
    queryFn: () => loadAllOrders('processing'),
  })
  const shippedQuery = useQuery({
    queryKey: ['shipping-orders', 'shipped'],
    queryFn: () => loadAllOrders('shipped'),
  })

  const processingOrders = useMemo(
    () => processingQuery.data ?? [],
    [processingQuery.data],
  )
  const shippedOrders = useMemo(() => shippedQuery.data ?? [], [shippedQuery.data])
  const isResolved = (order: Order) =>
    Boolean(order.shipment && order.shipment.resolvedAt !== '')
  const needs = useMemo(
    () => processingOrders.filter((order) => !isResolved(order)),
    [processingOrders],
  )
  const ready = useMemo(
    () => processingOrders.filter((order) => isResolved(order)),
    [processingOrders],
  )
  const counts = useMemo(
    () => ({
      needs: needs.length,
      ready: ready.length,
      shipped: shippedOrders.length,
      all: processingOrders.length + shippedOrders.length,
    }),
    [needs.length, ready.length, shippedOrders.length, processingOrders.length],
  )
  const orders = useMemo(() => {
    if (filter === 'needs') return needs
    if (filter === 'ready') return ready
    if (filter === 'shipped') return shippedOrders
    return [...processingOrders, ...shippedOrders]
  }, [filter, needs, ready, shippedOrders, processingOrders])
  const pageCount = Math.max(1, Math.ceil(orders.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const pageOrders = useMemo(
    () => orders.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE),
    [orders, currentPage],
  )
  const rangeStart = orders.length === 0 ? 0 : currentPage * PAGE_SIZE + 1
  const rangeEnd = Math.min(orders.length, (currentPage + 1) * PAGE_SIZE)

  const selectableIds = useMemo(
    () =>
      pageOrders
        .filter((order) => order.status === 'processing' && isResolved(order))
        .map((order) => order.id),
    [pageOrders],
  )
  const allSelectableSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id))
  const isLoading = processingQuery.isLoading || shippedQuery.isLoading
  const isError = processingQuery.isError || shippedQuery.isError
  const error = processingQuery.error ?? shippedQuery.error
  const isFetching = processingQuery.isFetching || shippedQuery.isFetching

  useEffect(() => {
    setSelectedIds(new Set())
  }, [filter, currentPage])

  useEffect(() => {
    const valid = new Set(selectableIds)
    setSelectedIds((current) => {
      const next = new Set<string>()
      for (const id of current) {
        if (valid.has(id)) next.add(id)
      }
      return next.size === current.size ? current : next
    })
  }, [selectableIds])

  const filters: Array<{ key: ShippingFilter; label: string; count: number }> = [
    { key: 'needs', label: t('Needs resolution'), count: counts.needs },
    { key: 'ready', label: t('Ready to ship'), count: counts.ready },
    { key: 'shipped', label: t('Shipped'), count: counts.shipped },
    { key: 'all', label: t('All'), count: counts.all },
  ]

  const mutation = useMutation({
    mutationFn: (ids: string[]) => api.updateOrdersStatus(ids, 'shipped'),
    onSuccess: (result) => {
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['shipping-orders'] })
      setSelectedIds((current) => {
        const next = new Set(current)
        for (const order of result.updated) next.delete(order.id)
        return next
      })
      const updatedCount = result.updated.length
      const skippedCount = result.skipped.length
      const updatedText =
        updatedCount === 1
          ? t('1 order marked as shipped')
          : t('{count} orders marked as shipped', { count: updatedCount })
      const skippedText =
        skippedCount === 1
          ? t('1 order skipped')
          : t('{count} orders skipped', { count: skippedCount })
      const skippedDetails = result.skipped
        .map(
          (item) =>
            `#${shortId(item.orderId)}: ${formatUnknownError(new Error(item.reason))}`,
        )
        .join(' · ')
      let title = updatedText
      if (updatedCount > 0 && skippedCount > 0) {
        title = `${updatedText} · ${skippedText}`
      } else if (updatedCount === 0 && skippedCount > 0) {
        title = skippedText
      }
      toast({
        title,
        description: skippedDetails,
        variant: updatedCount === 0 && skippedCount > 0 ? 'error' : 'success',
      })
    },
    onError: (error) => {
      toast({
        title: t('Could not mark orders as shipped'),
        description: formatUnknownError(error),
        variant: 'error',
      })
    },
  })

  const exportMutation = useMutation({
    mutationFn: (input: { format: ExportFormat; orderIds: string[] }) =>
      api.exportShippingOrders(input.orderIds, input.format),
    onSuccess: (dest, input) => {
      if (!dest) {
        toast({ title: t('Export cancelled') })
        return
      }
      const formatLabel = input.format === 'xlsx' ? t('Excel workbook') : t('CSV file')
      toast({
        title: t('Ready-to-ship orders exported to {format}', { format: formatLabel }),
        description: dest,
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({
        title: t('Could not export ready-to-ship orders'),
        description: formatUnknownError(error),
        variant: 'error',
      })
    },
  })

  function exportOrders(format: ExportFormat) {
    exportMutation.mutate({ format, orderIds: Array.from(selectedIds) })
  }

  function refresh() {
    void processingQuery.refetch()
    void shippedQuery.refetch()
  }

  function closeDialog() {
    setShipOrderId(null)
    invalidateOrderData(queryClient)
    void queryClient.invalidateQueries({ queryKey: ['shipping-orders'] })
  }

  function toggleSelected(id: string, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function toggleAllVisible(checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current)
      for (const id of selectableIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function emptyTitle() {
    if (filter === 'shipped') return t('No shipped orders yet')
    if (filter === 'ready') return t('No orders are ready to ship')
    if (filter === 'needs') return t('No orders need shipping resolution')
    return t('No orders in the shipping workflow')
  }

  return (
    <div>
      <PageHeader
        title={t('Shipping')}
        description={t('Resolve delivery destinations for processing orders against the frozen local carrier dataset, then mark resolved orders as shipped. Carrier cost stays separate from the customer-facing delivery fee.')}
        actions={
          <Button
            variant="outline"
            size="icon"
            title={t('Refresh shipping queue')}
            aria-label={t('Refresh shipping queue')}
            onClick={refresh}
          >
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
          </Button>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Filter className="h-4 w-4 text-muted-foreground" />
            {t('Shipping queue')}
          </div>
          <div className="inline-flex flex-wrap gap-1 rounded-full border border-border bg-muted/50 p-1">
            {filters.map((entry) => (
              <button
                key={entry.key}
                type="button"
                aria-pressed={filter === entry.key}
                onClick={() => {
                  setFilter(entry.key)
                  setPage(0)
                }}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                  filter === entry.key
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {entry.label} · {entry.count}
              </button>
            ))}
          </div>
        </div>

        {((filter === 'ready' && ready.length > 0) || selectedIds.size > 0) && (
          <div className="flex flex-col gap-3 border-b border-border bg-primary/[0.04] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium">
              {selectedIds.size > 0
                ? selectedIds.size === 1
                  ? t('1 resolved order selected')
                  : t('{count} resolved orders selected', { count: selectedIds.size })
                : ready.length === 1
                  ? t('1 order ready to ship')
                  : t('{count} orders ready to ship', { count: ready.length })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {(filter === 'ready' || selectedIds.size > 0) && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={exportMutation.isPending}
                    onClick={() => exportOrders('csv')}
                  >
                    {exportMutation.isPending && exportMutation.variables?.format === 'csv' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {t('Export CSV')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={exportMutation.isPending}
                    onClick={() => exportOrders('xlsx')}
                  >
                    {exportMutation.isPending && exportMutation.variables?.format === 'xlsx' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    )}
                    {t('Export Excel (.xlsx)')}
                  </Button>
                </>
              )}
              {(filter === 'ready' || selectedIds.size > 0) && (
                <Button
                  type="button"
                  size="sm"
                  disabled={selectedIds.size === 0 || mutation.isPending}
                  onClick={() => mutation.mutate(Array.from(selectedIds))}
                >
                  {mutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Truck className="h-3.5 w-3.5" />
                  )}
                  {t('Mark shipped')}
                </Button>
              )}
              {selectedIds.size > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={mutation.isPending}
                  onClick={() => setSelectedIds(new Set())}
                >
                  {t('Clear selection')}
                </Button>
              )}
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : isError ? (
          <ErrorState message={formatUnknownError(error)} onRetry={refresh} />
        ) : orders.length === 0 ? (
          <EmptyState
            icon={Truck}
            title={emptyTitle()}
            description={t('Processing orders appear here. Resolve their carrier destination first, then mark the ready orders as shipped.')}
          />
        ) : (
          <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>
                    {selectableIds.length > 0 && (
                      <input
                        type="checkbox"
                        aria-label={t('Select all resolved orders')}
                        checked={allSelectableSelected}
                        onChange={(event) => toggleAllVisible(event.target.checked)}
                        className="h-4 w-4 cursor-pointer rounded border-border accent-primary"
                      />
                    )}
                  </TableHead>
                  <TableHead>{t('Order')}</TableHead>
                  <TableHead>{t('Customer')}</TableHead>
                  <TableHead>{t('Delivery address')}</TableHead>
                  <TableHead className="text-end">{t('Customer delivery fee')}</TableHead>
                  <TableHead>{t('Carrier shipment')}</TableHead>
                  <TableHead className="text-end">{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageOrders.map((order) => (
                  <ShippingRow
                    key={order.id}
                    order={order}
                    currency={currency}
                    language={language}
                    selected={selectedIds.has(order.id)}
                    onSelectedChange={(checked) => toggleSelected(order.id, checked)}
                    onResolve={() => setShipOrderId(order.id)}
                    onMarkShipped={() => mutation.mutate([order.id])}
                    markingShipped={mutation.isPending && mutation.variables?.includes(order.id)}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground sm:flex-row">
            <span>
              {orders.length === 1
                ? t('Showing {start}–{end} of {total} order', { start: rangeStart, end: rangeEnd, total: orders.length })
                : t('Showing {start}–{end} of {total} orders', { start: rangeStart, end: rangeEnd, total: orders.length })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage === 0}
                onClick={() => setPage((value) => Math.max(0, value - 1))}
              >
                <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
                {t('Previous')}
              </Button>
              <span className="px-1 text-xs font-medium">
                {t('Page {page} of {pages}', { page: currentPage + 1, pages: pageCount })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage >= pageCount - 1}
                onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}
              >
                {t('Next')}
                <ChevronRight className="h-4 w-4 rtl:rotate-180" />
              </Button>
            </div>
          </div>
          </>
        )}
      </Card>

      {shipOrderId && (
        <ShippingOrderDialog
          orderId={shipOrderId}
          currency={currency}
          onClose={closeDialog}
        />
      )}
    </div>
  )
}

function ShippingRow({
  order,
  currency,
  language,
  selected,
  onSelectedChange,
  onResolve,
  onMarkShipped,
  markingShipped,
}: {
  order: Order
  currency: string
  language: string
  selected: boolean
  onSelectedChange: (checked: boolean) => void
  onResolve: () => void
  onMarkShipped: () => void
  markingShipped: boolean
}) {
  const shipment = order.shipment
  const isProcessing = order.status === 'processing'
  const resolved = isProcessing && !!shipment && shipment.resolvedAt !== ''
  const displayAddress =
    shipment && (resolved || !isProcessing) ? shipment.address : order.deliveryAddress
  const location = shipment
    ? [
        language === 'ar' ? shipment.regionNameAr || shipment.regionName : shipment.regionName,
        language === 'ar' ? shipment.zoneNameAr || shipment.zoneName : shipment.zoneName,
        language === 'ar' ? shipment.areaNameAr || shipment.areaName : shipment.areaName,
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  return (
    <TableRow>
      <TableCell>
        {resolved && (
          <input
            type="checkbox"
            aria-label={t('Select order {id}', { id: shortId(order.id) })}
            checked={selected}
            onChange={(event) => onSelectedChange(event.target.checked)}
            className="h-4 w-4 cursor-pointer rounded border-border accent-primary"
          />
        )}
      </TableCell>
      <TableCell>
        <p className="font-mono text-xs font-semibold">#{shortId(order.id)}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {formatDateTime(order.createdAt)}
        </p>
        <div className="mt-1">
          <StatusBadge status={order.status} />
        </div>
      </TableCell>
      <TableCell>
        <span className="text-sm font-medium">{order.customerName || t('Walk-in')}</span>
      </TableCell>
      <TableCell>
        <div className="max-w-[260px]">
          {displayAddress ? (
            <>
              <p className="flex items-start gap-1.5 text-sm">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="break-words">{displayAddress.line1}</span>
              </p>
              {displayAddress.line2 && (
                <p className="ms-5 text-xs text-muted-foreground">
                  {displayAddress.line2}
                </p>
              )}
            </>
          ) : (
            <span className="text-xs font-medium text-destructive">
              {t('No delivery address')}
            </span>
          )}
        </div>
      </TableCell>
      <TableCell className="text-end text-sm font-medium">
        {formatMoney(order.deliveryFeeCents, currency)}
      </TableCell>
      <TableCell>
        {shipment && (resolved || !isProcessing) ? (
          <div className="max-w-[240px] text-xs">
            <p className="font-medium text-foreground">{shipment.providerName}</p>
            {location && <p className="mt-0.5 text-muted-foreground">{location}</p>}
            <p className="mt-0.5 text-muted-foreground">
              {t('Carrier cost (internal): {price}', {
                price: formatMoney(shipment.costCents, currency),
              })}
            </p>
            <p className="mt-1 inline-flex items-center gap-1 font-medium text-success">
              <CheckCircle2 className="h-3 w-3" />
              {t('Shipping resolved')}
            </p>
          </div>
        ) : isProcessing ? (
          <span className="text-xs text-muted-foreground">
            {t('Needs resolution')}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="text-end">
        {isProcessing && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onResolve}>
              <Truck className="h-3.5 w-3.5" />
              {shipment ? t('Update resolution') : t('Resolve shipping')}
            </Button>
            {resolved && (
              <Button
                type="button"
                size="sm"
                disabled={markingShipped}
                onClick={onMarkShipped}
              >
                {markingShipped && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('Mark shipped')}
              </Button>
            )}
          </div>
        )}
      </TableCell>
    </TableRow>
  )
}
