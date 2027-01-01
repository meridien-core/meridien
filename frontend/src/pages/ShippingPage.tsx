import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Banknote,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileUp,
  Filter,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Truck,
} from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { AutoBidi, Ltr, Money } from '../components/Bidi'
import { ShipOrderDialog } from '../components/orders/ShipOrderDialog'
import { ShippingImportDialog } from '../components/shipping/ShippingImportDialog'
import { EmptyState, ErrorState, LoadingState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Input } from '../components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import { invalidateOrderData } from '../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import { paymentMethodLabel, paymentStatusLabel } from '../lib/payment'
import type {
  AddressFieldDefinition,
  Customer,
  Order,
  ShippingQueueView,
} from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { cn, formatDateTime, shortId } from '../lib/utils'

type ExportFormat = 'csv' | 'xlsx'

// Main queue page size; the compact settlement card uses a shorter page.
const PAGE_SIZE = 50
const SETTLEMENT_PAGE_SIZE = 10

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
  const [filter, setFilter] = useState<ShippingQueueView>('needs')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [page, setPage] = useState(0)
  const [settlementSearch, setSettlementSearch] = useState('')
  const debouncedSettlementSearch = useDebouncedValue(settlementSearch, 200)
  const [settlementPage, setSettlementPage] = useState(0)
  const [shipOrderId, setShipOrderId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [settlementSelectedIds, setSettlementSelectedIds] = useState<Set<string>>(
    () => new Set(),
  )

  const shippingQuery = useQuery({
    queryKey: ['shipping-queue', filter, debouncedSearch, page],
    queryFn: () =>
      api.listShippingQueue({
        view: filter,
        query: debouncedSearch,
        page: page + 1,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  })
  const settlementQuery = useQuery({
    queryKey: ['settlement-queue', debouncedSettlementSearch, settlementPage],
    queryFn: () =>
      api.listSettlementQueue({
        query: debouncedSettlementSearch,
        page: settlementPage + 1,
        pageSize: SETTLEMENT_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  })

  const queuePage = shippingQuery.data
  const orders = useMemo(() => queuePage?.orders ?? [], [queuePage?.orders])
  const total = queuePage?.total ?? 0
  const counts = queuePage?.counts ?? { needs: 0, ready: 0, shipped: 0, all: 0 }
  const serverPage = queuePage?.page ?? page + 1
  const pageSize = queuePage?.pageSize ?? PAGE_SIZE
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const rangeStart = total === 0 ? 0 : (serverPage - 1) * pageSize + 1
  const rangeEnd = Math.min(total, serverPage * pageSize)

  const settlementOrders = useMemo(
    () => settlementQuery.data?.orders ?? [],
    [settlementQuery.data?.orders],
  )
  const settlementTotal = settlementQuery.data?.total ?? 0
  const settlementTotalCents = settlementQuery.data?.totalCents ?? 0
  const settlementServerPage = settlementQuery.data?.page ?? settlementPage + 1
  const settlementPageSize = settlementQuery.data?.pageSize ?? SETTLEMENT_PAGE_SIZE
  const settlementPageCount = Math.max(1, Math.ceil(settlementTotal / settlementPageSize))
  const settlementRangeStart =
    settlementTotal === 0 ? 0 : (settlementServerPage - 1) * settlementPageSize + 1
  const settlementRangeEnd = Math.min(
    settlementTotal,
    settlementServerPage * settlementPageSize,
  )
  const settlementIds = useMemo(
    () => settlementOrders.map((order) => order.id),
    [settlementOrders],
  )
  const isResolved = (order: Order) =>
    Boolean(order.shipment && order.shipment.resolvedAt !== '')

  // Keep local page state aligned when the backend clamps an out-of-range page.
  useEffect(() => {
    if (!shippingQuery.isPlaceholderData && queuePage && queuePage.page - 1 !== page) {
      setPage(queuePage.page - 1)
    }
  }, [shippingQuery.isPlaceholderData, queuePage, page])

  useEffect(() => {
    if (
      !settlementQuery.isPlaceholderData &&
      settlementQuery.data &&
      settlementQuery.data.page - 1 !== settlementPage
    ) {
      setSettlementPage(settlementQuery.data.page - 1)
    }
  }, [settlementQuery.isPlaceholderData, settlementQuery.data, settlementPage])

  const selectableIds = useMemo(
    () =>
      orders
        .filter((order) => order.status === 'processing' && isResolved(order))
        .map((order) => order.id),
    [orders],
  )
  const allSelectableSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id))
  const isLoading = shippingQuery.isLoading
  const isError = shippingQuery.isError
  const error = shippingQuery.error
  const isFetching = shippingQuery.isFetching || settlementQuery.isFetching

  useEffect(() => {
    setSelectedIds(new Set())
  }, [filter, debouncedSearch, page])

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

  useEffect(() => {
    setSettlementSelectedIds(new Set())
  }, [debouncedSettlementSearch, settlementPage])

  useEffect(() => {
    const valid = new Set(settlementIds)
    setSettlementSelectedIds((current) => {
      const next = new Set<string>()
      for (const id of current) {
        if (valid.has(id)) next.add(id)
      }
      return next.size === current.size ? current : next
    })
  }, [settlementIds])

  const filters: Array<{ key: ShippingQueueView; label: string; count: number }> = [
    { key: 'needs', label: t('Needs resolution'), count: counts.needs },
    { key: 'ready', label: t('Ready to ship'), count: counts.ready },
    { key: 'shipped', label: t('Shipped'), count: counts.shipped },
    { key: 'all', label: t('All'), count: counts.all },
  ]

  const mutation = useMutation({
    mutationFn: (ids: string[]) => api.updateOrdersStatus(ids, 'shipped'),
    onSuccess: (result) => {
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['shipping-queue'] })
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
      const skippedDetails =
        result.skipped.length > 0 ? (
          <span>
            {result.skipped.map((item, index) => (
              <Fragment key={`${item.orderId}-${index}`}>
                {index > 0 && ' · '}
                <Ltr>#{shortId(item.orderId)}</Ltr>
                {': '}
                {formatUnknownError(new Error(item.reason))}
              </Fragment>
            ))}
          </span>
        ) : null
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
        description: <Ltr>{dest}</Ltr>,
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

  const settlementMutation = useMutation({
    mutationFn: (ids: string[]) => api.settleCODOrders(ids),
    onSuccess: (result) => {
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['settlement-queue'] })
      void queryClient.invalidateQueries({ queryKey: ['shipping-queue'] })
      setSettlementSelectedIds((current) => {
        const next = new Set(current)
        for (const order of result.updated) next.delete(order.id)
        return next
      })
      const updatedCount = result.updated.length
      const skippedCount = result.skipped.length
      const updatedText =
        updatedCount === 1
          ? t('1 COD order marked settled')
          : t('{count} COD orders marked settled', { count: updatedCount })
      const skippedText =
        skippedCount === 1
          ? t('1 order skipped')
          : t('{count} orders skipped', { count: skippedCount })
      const skippedDetails =
        result.skipped.length > 0 ? (
          <span>
            {result.skipped.map((item, index) => (
              <Fragment key={`${item.orderId}-${index}`}>
                {index > 0 && ' · '}
                <Ltr>#{shortId(item.orderId)}</Ltr>
                {': '}
                {formatUnknownError(new Error(item.reason))}
              </Fragment>
            ))}
          </span>
        ) : null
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
        title: t('Could not settle COD orders'),
        description: formatUnknownError(error),
        variant: 'error',
      })
    },
  })

  function exportOrders(format: ExportFormat) {
    exportMutation.mutate({ format, orderIds: Array.from(selectedIds) })
  }

  function refresh() {
    void shippingQuery.refetch()
    void settlementQuery.refetch()
  }

  function closeDialog() {
    setShipOrderId(null)
    invalidateOrderData(queryClient)
    void queryClient.invalidateQueries({ queryKey: ['shipping-queue'] })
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

  function toggleSettlementSelected(id: string, checked: boolean) {
    setSettlementSelectedIds((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function toggleAllSettlement(checked: boolean) {
    setSettlementSelectedIds((current) => {
      const next = new Set(current)
      for (const id of settlementIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  const allSettlementSelected =
    settlementIds.length > 0 && settlementIds.every((id) => settlementSelectedIds.has(id))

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
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setImportOpen(true)}
            >
              <FileUp className="h-4 w-4" />
              {t('Import courier report')}
            </Button>
            <Button
              variant="outline"
              size="icon"
              title={t('Refresh shipping queue')}
              aria-label={t('Refresh shipping queue')}
              onClick={refresh}
            >
              <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
            </Button>
          </>
        }
      />

      <div className="mb-3 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Filter className="h-4 w-4 text-muted-foreground" />
          {t('Shipping queue')}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setPage(0)
              }}
              placeholder={t('Search tracking, order or customer…')}
              aria-label={t('Search shipping queue')}
              className="h-9 ps-8 sm:w-64"
              dir="auto"
            />
          </div>
          <div className="inline-flex flex-wrap gap-1 rounded-[8px] border border-border bg-muted p-1">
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
                  'rounded-[6px] px-3.5 py-1.5 text-xs font-semibold tabular-nums transition-colors',
                  filter === entry.key
                    ? 'bg-card text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {entry.label} · {entry.count}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-[10px] border border-border bg-card">
        {((filter === 'ready' && counts.ready > 0) || selectedIds.size > 0) && (
          <div className="flex flex-col gap-3 border-b border-border bg-muted/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium">
              {selectedIds.size > 0
                ? selectedIds.size === 1
                  ? t('1 resolved order selected')
                  : t('{count} resolved orders selected', { count: selectedIds.size })
                : counts.ready === 1
                  ? t('1 order ready to ship')
                  : t('{count} orders ready to ship', { count: counts.ready })}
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
                          className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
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
                  {orders.map((order) => (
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
              <span className="tabular-nums">
                {total === 1
                  ? t('Showing {start}–{end} of {total} order', { start: rangeStart, end: rangeEnd, total })
                  : t('Showing {start}–{end} of {total} orders', { start: rangeStart, end: rangeEnd, total })}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={serverPage <= 1}
                  onClick={() => setPage(Math.max(0, serverPage - 2))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  {t('Previous')}
                </Button>
                <span className="px-1 text-xs font-medium tabular-nums">
                  {t('Page {page} of {pages}', { page: serverPage, pages: pageCount })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={serverPage >= pageCount}
                  onClick={() => setPage(serverPage)}
                >
                  {t('Next')}
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      <Card className="mt-6">
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="flex items-center gap-2 text-sm font-medium">
              <Banknote className="h-4 w-4 text-muted-foreground" />
              {t('COD awaiting settlement')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('Delivered or completed COD orders whose cash has not yet been settled by the carrier.')}
            </p>
            {settlementTotal > 0 && (
              <p className="mt-1 text-xs font-medium text-foreground">
                {t('Awaiting total')}:{' '}
                <Money cents={settlementTotalCents} currency={currency} />
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={settlementSearch}
                onChange={(event) => {
                  setSettlementSearch(event.target.value)
                  setSettlementPage(0)
                }}
                placeholder={t('Search order, customer, phone or tracking…')}
                aria-label={t('Search settlement queue')}
                className="h-9 ps-8 sm:w-64"
                dir="auto"
              />
            </div>
            {settlementOrders.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {settlementSelectedIds.size > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={settlementMutation.isPending}
                    onClick={() => setSettlementSelectedIds(new Set())}
                  >
                    {t('Clear selection')}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={settlementSelectedIds.size === 0 || settlementMutation.isPending}
                  onClick={() => settlementMutation.mutate(Array.from(settlementSelectedIds))}
                >
                  {settlementMutation.isPending && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  {settlementSelectedIds.size > 1
                    ? t('Mark {count} settled', { count: settlementSelectedIds.size })
                    : t('Mark settled')}
                </Button>
              </div>
            )}
          </div>
        </div>
        {settlementQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : settlementQuery.isError ? (
          <ErrorState
            message={formatUnknownError(settlementQuery.error)}
            onRetry={() => void settlementQuery.refetch()}
          />
        ) : settlementOrders.length === 0 ? (
          <EmptyState
            icon={Banknote}
            title={t('No COD orders awaiting settlement')}
            description={t('Delivered and completed cash-on-delivery orders appear here until their cash is marked settled.')}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>
                      <input
                        type="checkbox"
                        aria-label={t('Select all COD orders')}
                        checked={allSettlementSelected}
                        onChange={(event) => toggleAllSettlement(event.target.checked)}
                        className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
                      />
                    </TableHead>
                    <TableHead>{t('Order')}</TableHead>
                    <TableHead>{t('Customer')}</TableHead>
                    <TableHead>{t('Status')}</TableHead>
                    <TableHead>{t('Payment')}</TableHead>
                    <TableHead className="text-end">{t('Total')}</TableHead>
                    <TableHead className="text-end">{t('Actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {settlementOrders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell>
                        <input
                          type="checkbox"
                          aria-label={t('Select COD order {id}', { id: shortId(order.id) })}
                          checked={settlementSelectedIds.has(order.id)}
                          onChange={(event) =>
                            toggleSettlementSelected(order.id, event.target.checked)
                          }
                          className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
                        />
                      </TableCell>
                      <TableCell>
                        <Ltr className="font-mono text-xs font-semibold">{`#${shortId(order.id)}`}</Ltr>
                        <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {formatDateTime(order.createdAt)}
                        </p>
                      </TableCell>
                      <TableCell>
                        {order.customerName ? (
                          <AutoBidi className="text-sm">{order.customerName}</AutoBidi>
                        ) : (
                          <span className="text-sm">{t('Walk-in')}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={order.status} />
                      </TableCell>
                      <TableCell className="text-xs">
                        <p className="font-medium">{paymentMethodLabel(order.paymentMethod)}</p>
                        <p className="mt-0.5 text-muted-foreground">
                          {paymentStatusLabel(order.paymentStatus)}
                        </p>
                      </TableCell>
                      <TableCell className="text-end text-sm font-medium tabular-nums">
                        <Money cents={order.totalCents} currency={currency} />
                      </TableCell>
                      <TableCell className="text-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={settlementMutation.isPending}
                          onClick={() => settlementMutation.mutate([order.id])}
                        >
                          {settlementMutation.isPending &&
                          settlementMutation.variables?.includes(order.id) ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          {t('Mark settled')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {settlementTotal > settlementPageSize && (
              <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground sm:flex-row">
                <span className="tabular-nums">
                  {settlementTotal === 1
                    ? t('Showing {start}–{end} of {total} order', {
                        start: settlementRangeStart,
                        end: settlementRangeEnd,
                        total: settlementTotal,
                      })
                    : t('Showing {start}–{end} of {total} orders', {
                        start: settlementRangeStart,
                        end: settlementRangeEnd,
                        total: settlementTotal,
                      })}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={settlementServerPage <= 1}
                    onClick={() => setSettlementPage(Math.max(0, settlementServerPage - 2))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    {t('Previous')}
                  </Button>
                  <span className="px-1 text-xs font-medium tabular-nums">
                    {t('Page {page} of {pages}', {
                      page: settlementServerPage,
                      pages: settlementPageCount,
                    })}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={settlementServerPage >= settlementPageCount}
                    onClick={() => setSettlementPage(settlementServerPage)}
                  >
                    {t('Next')}
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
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

      <ShippingImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        currency={currency}
        onApplied={() => invalidateOrderData(queryClient)}
      />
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
            className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
          />
        )}
      </TableCell>
      <TableCell>
        <Ltr className="font-mono text-xs font-semibold">{`#${shortId(order.id)}`}</Ltr>
        <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
          {formatDateTime(order.createdAt)}
        </p>
        <div className="mt-1">
          <StatusBadge status={order.status} />
        </div>
      </TableCell>
      <TableCell>
        {order.customerName ? (
          <AutoBidi className="text-sm font-medium">{order.customerName}</AutoBidi>
        ) : (
          <span className="text-sm font-medium">{t('Walk-in')}</span>
        )}
      </TableCell>
      <TableCell>
        <div className="max-w-[260px]">
          {displayAddress ? (
            <>
              <p className="flex items-start gap-1.5 text-sm">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span dir="auto" className="break-words">{displayAddress.line1}</span>
              </p>
              {displayAddress.line2 && (
                <p dir="auto" className="ms-5 text-xs text-muted-foreground">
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
      <TableCell className="text-end text-sm font-medium tabular-nums">
        <Money cents={order.deliveryFeeCents} currency={currency} />
      </TableCell>
      <TableCell>
        {shipment && (resolved || !isProcessing) ? (
          <div className="max-w-[240px] text-xs">
            <p className="font-medium text-foreground"><AutoBidi>{shipment.providerName}</AutoBidi></p>
            {location && <p className="mt-0.5 text-muted-foreground"><AutoBidi>{location}</AutoBidi></p>}
            <p className="mt-0.5 text-muted-foreground">
              {t('Carrier cost (internal):')}{' '}
              <Money cents={shipment.costCents} currency={currency} />
            </p>
            {shipment.actualCostCents != null && (
              <p className="mt-0.5 text-muted-foreground">
                {t('Actual carrier cost:')}{' '}
                <Money cents={shipment.actualCostCents} currency={currency} />
              </p>
            )}
            {shipment.trackingNumber && (
              <p className="mt-0.5 break-all text-muted-foreground">
                {t('Tracking / AWB:')} <Ltr>{shipment.trackingNumber}</Ltr>
              </p>
            )}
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
