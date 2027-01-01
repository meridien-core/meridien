import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Banknote,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
} from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { useDebouncedValue } from '../../lib/hooks'
import { invalidateOrderData } from '../../lib/invalidate'
import { formatUnknownError, t } from '../../lib/i18n'
import { paymentMethodLabel, paymentStatusLabel } from '../../lib/payment'
import { formatDateTime, shortId } from '../../lib/utils'
import { AutoBidi, Ltr, Money } from '../Bidi'
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '../shared'
import { Button } from '../ui/button'
import { Card } from '../ui/card'
import { Input } from '../ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { useToast } from '../ui/toast'

const SETTLEMENT_PAGE_SIZE = 10

export function SettlementQueueCard({ currency }: { currency: string }) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [settlementSearch, setSettlementSearch] = useState('')
  const debouncedSettlementSearch = useDebouncedValue(settlementSearch, 200)
  const [settlementPage, setSettlementPage] = useState(0)
  const [settlementSelectedIds, setSettlementSelectedIds] = useState<Set<string>>(
    () => new Set(),
  )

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

  // Keep local page state aligned when the backend clamps an out-of-range page.
  useEffect(() => {
    if (
      !settlementQuery.isPlaceholderData &&
      settlementQuery.data &&
      settlementQuery.data.page - 1 !== settlementPage
    ) {
      setSettlementPage(settlementQuery.data.page - 1)
    }
  }, [settlementQuery.isPlaceholderData, settlementQuery.data, settlementPage])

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

  return (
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
  )
}
