import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { NewOrderDialog } from '../components/orders/NewOrderDialog'
import { OrderDetailDialog } from '../components/orders/OrderDetailDialog'
import { EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import type { Order } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { formatUnknownError, t } from '../lib/i18n'
import { cn, formatDateTime, formatMoney, shortId } from '../lib/utils'

const PAGE_SIZE = 10

function SortButton({
  label,
  sorted,
  onClick,
  align = 'left',
}: {
  label: string
  sorted: false | 'asc' | 'desc'
  onClick?: (event: unknown) => void
  align?: 'left' | 'right'
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground',
        align === 'right' && 'justify-end',
      )}
    >
      {label}
      {sorted === 'asc' ? (
        <ArrowUp className="h-3 w-3" />
      ) : sorted === 'desc' ? (
        <ArrowDown className="h-3 w-3" />
      ) : (
        <ArrowUpDown className="h-3 w-3 opacity-50" />
      )}
    </button>
  )
}

export default function OrdersPage() {
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'USD'

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(0)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'createdAt', desc: true }])
  const [newOrderOpen, setNewOrderOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)

  const ordersQuery = useQuery({
    queryKey: ['orders', { query: debouncedSearch, status: statusFilter, page }],
    queryFn: () =>
      api.listOrders(
        debouncedSearch,
        statusFilter === 'all' ? '' : statusFilter,
        PAGE_SIZE,
        page * PAGE_SIZE,
      ),
    placeholderData: keepPreviousData,
  })

  const columns = useMemo<ColumnDef<Order>[]>(
    () => [
      {
        accessorKey: 'id',
        header: ({ column }) => (
          <SortButton
            label={t('Order')}
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold" title={row.original.id}>
            #{shortId(row.original.id)}
          </span>
        ),
      },
      {
        accessorKey: 'createdAt',
        header: ({ column }) => (
          <SortButton
            label={t('Date')}
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm text-muted-foreground">
            {formatDateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'customer',
        accessorFn: (row) => row.customerName || t('Walk-in'),
        header: ({ column }) => (
          <SortButton
            label={t('Customer')}
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => (
          <div>
            {row.original.customerName ? (
              <span className="text-sm font-medium">{row.original.customerName}</span>
            ) : (
              <span className="text-sm text-muted-foreground">{t('Walk-in')}</span>
            )}
            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
              <MapPin className="h-3 w-3 shrink-0" />
              <span className="max-w-[190px] truncate">
                {row.original.deliveryAddress
                  ? `${row.original.deliveryAddress.label ? `${row.original.deliveryAddress.label} · ` : ''}${row.original.deliveryAddress.line1}`
                  : t('Pickup')}
              </span>
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'itemCount',
        header: ({ column }) => (
          <div className="flex justify-end">
            <SortButton
              label={t('Items')}
              align="right"
              sorted={column.getIsSorted()}
              onClick={column.getToggleSortingHandler()}
            />
          </div>
        ),
        cell: ({ row }) => <div className="text-end text-sm">{row.original.itemCount}</div>,
      },
      {
        accessorKey: 'totalCents',
        header: ({ column }) => (
          <div className="flex justify-end">
            <SortButton
              label={t('Total')}
              align="right"
              sorted={column.getIsSorted()}
              onClick={column.getToggleSortingHandler()}
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className="text-end text-sm font-medium">
            {formatMoney(row.original.totalCents, currency)}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: ({ column }) => (
          <SortButton
            label={t('Status')}
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: 'actions',
        header: () => <div className="text-end">{t('Actions')}</div>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDetailId(row.original.id)}
              aria-label={t('View order {id}', { id: shortId(row.original.id) })}
            >
              <Eye className="h-3.5 w-3.5" />
              {t('View')}
            </Button>
          </div>
        ),
      },
    ],
    [currency],
  )

  const orders = ordersQuery.data?.orders ?? []
  const total = ordersQuery.data?.total ?? 0
  const isFiltered = search.trim() !== '' || statusFilter !== 'all'
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const rangeStart = total === 0 ? 0 : page * PAGE_SIZE + 1
  const rangeEnd = Math.min(total, (page + 1) * PAGE_SIZE)

  const table = useReactTable({
    data: orders,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  return (
    <div>
      <PageHeader
        title={t('Orders')}
        description={t('Create orders, track fulfilment and review historical order snapshots.')}
        actions={
          <Button onClick={() => setNewOrderOpen(true)}>
            <Plus className="h-4 w-4" />
            {t('New order')}
          </Button>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(0)
                }}
                placeholder={t('Search order ID or customer…')}
                className="ps-9"
              />
            </div>
            <Select
              value={statusFilter}
              onValueChange={(value) => {
                setStatusFilter(value)
                setPage(0)
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label={t('Filter by status')}>
                <SelectValue placeholder={t('All statuses')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('All statuses')}</SelectItem>
                <SelectItem value="pending">{t('Pending')}</SelectItem>
                <SelectItem value="completed">{t('Completed')}</SelectItem>
                <SelectItem value="cancelled">{t('Cancelled')}</SelectItem>
              </SelectContent>
            </Select>
            {isFiltered && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('')
                  setStatusFilter('all')
                  setPage(0)
                }}
              >
                {t('Clear filters')}
              </Button>
            )}
          </div>
          <Button
            variant="outline"
            size="icon"
            title={t('Refresh orders')}
            aria-label={t('Refresh orders')}
            onClick={() => void ordersQuery.refetch()}
          >
            <RefreshCw className={cn('h-4 w-4', ordersQuery.isFetching && 'animate-spin')} />
          </Button>
        </div>

        {ordersQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : ordersQuery.isError ? (
          <ErrorState
            message={formatUnknownError(ordersQuery.error)}
            onRetry={() => void ordersQuery.refetch()}
          />
        ) : orders.length === 0 ? (
          <EmptyState
            icon={ShoppingBag}
            title={isFiltered ? t('No matching orders') : t('No orders yet')}
            description={
              isFiltered
                ? t('Try adjusting your search or status filter.')
                : t('Create your first order to start tracking sales and stock movement.')
            }
            action={
              isFiltered ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch('')
                    setStatusFilter('all')
                    setPage(0)
                  }}
                >
                  {t('Clear filters')}
                </Button>
              ) : (
                <Button onClick={() => setNewOrderOpen(true)}>
                  <Plus className="h-4 w-4" />
                  {t('New order')}
                </Button>
              )
            }
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} className="hover:bg-transparent">
                    {headerGroup.headers.map((header) => (
                      <TableHead key={header.id}>
                        {header.isPlaceholder
                          ? null
                          : flexRender(header.column.columnDef.header, header.getContext())}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground sm:flex-row">
              <span>
                {total === 1
                  ? t('Showing {start}–{end} of {total} order', { start: rangeStart, end: rangeEnd, total })
                  : t('Showing {start}–{end} of {total} orders', { start: rangeStart, end: rangeEnd, total })}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page === 0}
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  {t('Previous')}
                </Button>
                <span className="px-1 text-xs font-medium">
                  {t('Page {page} of {pages}', { page: page + 1, pages: pageCount })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pageCount - 1}
                  onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                >
                  {t('Next')}
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {newOrderOpen && (
        <NewOrderDialog currency={currency} onOpenChange={(open) => setNewOrderOpen(open)} />
      )}
      {detailId && (
        <OrderDetailDialog
          orderId={detailId}
          currency={currency}
          onOpenChange={(open) => {
            if (!open) setDetailId(null)
          }}
        />
      )}
    </div>
  )
}
