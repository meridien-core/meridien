import { keepPreviousData, useIsFetching, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, FileUp, Filter, Loader2, RefreshCw, Search, Truck } from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Ltr } from '../components/Bidi'
import { ShippingOrderDialog } from '../components/shipping/ShippingOrderDialog'
import { ShippingQueueTable } from '../components/shipping/ShippingQueueTable'
import { SettlementQueueCard } from '../components/shipping/SettlementQueueCard'
import { ShippingImportDialog } from '../components/shipping/ShippingImportDialog'
import { PageHeader } from '../components/shared'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { useToast } from '../components/ui/toast'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import { invalidateOrderData } from '../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import type { Order, ShippingQueueView } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { cn, shortId } from '../lib/utils'

type ExportFormat = 'csv' | 'xlsx'

const PAGE_SIZE = 50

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
  const [shipOrderId, setShipOrderId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())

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
  const settlementFetching = useIsFetching({ queryKey: ['settlement-queue'] }) > 0

  const queuePage = shippingQuery.data
  const orders = useMemo(() => queuePage?.orders ?? [], [queuePage?.orders])
  const total = queuePage?.total ?? 0
  const counts = queuePage?.counts ?? { needs: 0, ready: 0, shipped: 0, all: 0 }
  const serverPage = queuePage?.page ?? page + 1
  const pageSize = queuePage?.pageSize ?? PAGE_SIZE
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const rangeStart = total === 0 ? 0 : (serverPage - 1) * pageSize + 1
  const rangeEnd = Math.min(total, serverPage * pageSize)

  const isResolved = (order: Order) =>
    Boolean(order.shipment && order.shipment.resolvedAt !== '')

  // Keep local page state aligned when the backend clamps an out-of-range page.
  useEffect(() => {
    if (!shippingQuery.isPlaceholderData && queuePage && queuePage.page - 1 !== page) {
      setPage(queuePage.page - 1)
    }
  }, [shippingQuery.isPlaceholderData, queuePage, page])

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
  const isFetching = shippingQuery.isFetching || settlementFetching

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

  function exportOrders(format: ExportFormat) {
    exportMutation.mutate({ format, orderIds: Array.from(selectedIds) })
  }

  function refresh() {
    void shippingQuery.refetch()
    void queryClient.refetchQueries({ queryKey: ['settlement-queue'] })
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

        <ShippingQueueTable
          orders={orders}
          currency={currency}
          language={language}
          selectedIds={selectedIds}
          selectableIds={selectableIds}
          allSelectableSelected={allSelectableSelected}
          total={total}
          serverPage={serverPage}
          pageCount={pageCount}
          rangeStart={rangeStart}
          rangeEnd={rangeEnd}
          isLoading={isLoading}
          isError={isError}
          error={error}
          emptyTitle={emptyTitle()}
          onRetry={refresh}
          onToggleSelected={toggleSelected}
          onToggleAllVisible={toggleAllVisible}
          onResolve={setShipOrderId}
          onMarkShipped={(orderId) => mutation.mutate([orderId])}
          isMarkingShipped={(orderId) =>
            mutation.isPending && Boolean(mutation.variables?.includes(orderId))
          }
          onPageChange={setPage}
        />
      </div>

      <SettlementQueueCard currency={currency} />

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
