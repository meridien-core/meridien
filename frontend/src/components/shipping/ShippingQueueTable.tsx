import { ChevronLeft, ChevronRight, Truck } from 'lucide-react'
import { formatUnknownError, t } from '../../lib/i18n'
import type { Order } from '../../lib/types'
import { EmptyState, ErrorState, Skeleton } from '../shared'
import { Button } from '../ui/button'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '../ui/table'
import { ShippingRow } from './ShippingRow'

export function ShippingQueueTable({
  orders,
  currency,
  language,
  selectedIds,
  selectableIds,
  allSelectableSelected,
  total,
  serverPage,
  pageCount,
  rangeStart,
  rangeEnd,
  isLoading,
  isError,
  error,
  emptyTitle,
  onRetry,
  onToggleSelected,
  onToggleAllVisible,
  onResolve,
  onMarkShipped,
  isMarkingShipped,
  onPageChange,
}: {
  orders: Order[]
  currency: string
  language: string
  selectedIds: Set<string>
  selectableIds: string[]
  allSelectableSelected: boolean
  total: number
  serverPage: number
  pageCount: number
  rangeStart: number
  rangeEnd: number
  isLoading: boolean
  isError: boolean
  error: unknown
  emptyTitle: string
  onRetry: () => void
  onToggleSelected: (id: string, checked: boolean) => void
  onToggleAllVisible: (checked: boolean) => void
  onResolve: (orderId: string) => void
  onMarkShipped: (orderId: string) => void
  isMarkingShipped: (orderId: string) => boolean
  onPageChange: (zeroBasedPage: number) => void
}) {
  if (isLoading) {
    return (
      <div className="space-y-3 p-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    )
  }
  if (isError) {
    return <ErrorState message={formatUnknownError(error)} onRetry={onRetry} />
  }
  if (orders.length === 0) {
    return (
      <EmptyState
        icon={Truck}
        title={emptyTitle}
        description={t('Processing orders appear here. Resolve their carrier destination first, then mark the ready orders as shipped.')}
      />
    )
  }
  return (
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
                    onChange={(event) => onToggleAllVisible(event.target.checked)}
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
                onSelectedChange={(checked) => onToggleSelected(order.id, checked)}
                onResolve={() => onResolve(order.id)}
                onMarkShipped={() => onMarkShipped(order.id)}
                markingShipped={isMarkingShipped(order.id)}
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
            onClick={() => onPageChange(Math.max(0, serverPage - 2))}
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
            onClick={() => onPageChange(serverPage)}
          >
            {t('Next')}
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </>
  )
}
