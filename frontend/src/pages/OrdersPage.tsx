import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
  Loader2,
  MapPin,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
} from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { OrderDetailDialog } from '../components/orders/OrderDetailDialog'
import { AutoBidi, Ltr, Money } from '../components/Bidi'
import { EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { api } from '../lib/api'
import { invalidateOrderData } from '../lib/invalidate'
import { useDebouncedValue } from '../lib/hooks'
import type { Order, OrderStatus, PageKey, UpdateOrdersStatusResult } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { formatUnknownError, t } from '../lib/i18n'
import { paymentMethodLabel, paymentStatusLabel } from '../lib/payment'
import { cn, formatDateTime, formatMoney, shortId } from '../lib/utils'

const PAGE_SIZE = 10

const STATUS_OPTIONS: Array<{ value: OrderStatus; label: string }> = [
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'shipped', label: 'Shipped' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'returned', label: 'Returned' },
]

interface OrderAction {
  status: OrderStatus
  label: string
  destructive?: boolean
}

function actionsForStatus(status: OrderStatus): OrderAction[] {
  switch (status) {
    case 'pending':
      return [
        { status: 'processing', label: 'Start processing' },
        { status: 'completed', label: 'Complete order' },
        { status: 'cancelled', label: 'Cancel order', destructive: true },
      ]
    case 'processing':
      return [
        { status: 'completed', label: 'Complete order' },
        { status: 'cancelled', label: 'Cancel order', destructive: true },
      ]
    case 'shipped':
      return [
        { status: 'delivered', label: 'Mark delivered' },
        { status: 'returned', label: 'Mark returned', destructive: true },
      ]
    case 'delivered':
      return [
        { status: 'completed', label: 'Complete order' },
        { status: 'returned', label: 'Mark returned', destructive: true },
      ]
    case 'completed':
      return [{ status: 'returned', label: 'Mark returned', destructive: true }]
    default:
      return []
  }
}

const BULK_ACTIONS: OrderAction[] = [
  { status: 'processing', label: 'Start processing' },
  { status: 'completed', label: 'Complete order' },
  { status: 'delivered', label: 'Mark delivered' },
  { status: 'cancelled', label: 'Cancel order', destructive: true },
  { status: 'returned', label: 'Mark returned', destructive: true },
]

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
        'sort-button inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground',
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

export default function OrdersPage({ onNavigate }: { onNavigate: (page: PageKey) => void }) {
  const { data: settings } = useSettingsQuery()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const currency = settings?.currency ?? 'EGP'

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(0)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'createdAt', desc: true }])
  const [detailId, setDetailId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<{
    ids: string[]
    status: 'cancelled' | 'returned'
  } | null>(null)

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

  const statusMutation = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: OrderStatus }) =>
      api.updateOrdersStatus(ids, status),
    onSuccess: (result: UpdateOrdersStatusResult, variables) => {
      invalidateOrderData(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['shipping-orders'] })
      setSelectedIds((current) => {
        const next = new Set(current)
        for (const updated of result.updated) next.delete(updated.id)
        return next
      })
      const updatedCount = result.updated.length
      const skippedCount = result.skipped.length
      const actionLabel =
        BULK_ACTIONS.find((action) => action.status === variables.status)?.label ??
        variables.status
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
      const updatedText =
        updatedCount === 1
          ? t('1 order updated')
          : t('{count} orders updated', { count: updatedCount })
      const skippedText =
        skippedCount === 1
          ? t('1 order skipped')
          : t('{count} orders skipped', { count: skippedCount })
      let title = t(updatedText)
      if (updatedCount > 0 && skippedCount > 0) {
        title = `${t(updatedText)} · ${t(skippedText)}`
      } else if (updatedCount === 0 && skippedCount > 0) {
        title = t(skippedText)
      }
      toast({
        title,
        description:
          skippedDetails ?? t('{action} was applied to the selected orders.', { action: t(actionLabel) }),
        variant: updatedCount === 0 && skippedCount > 0 ? 'error' : 'success',
      })
      setPendingConfirm(null)
    },
    onError: (error) => {
      toast({
        title: t('Could not update orders'),
        description: formatUnknownError(error),
        variant: 'error',
      })
    },
  })

  function runStatus(ids: string[], status: OrderStatus) {
    if (ids.length === 0) return
    if (status === 'cancelled' || status === 'returned') {
      setPendingConfirm({ ids, status })
      return
    }
    statusMutation.mutate({ ids, status })
  }

  const orders = ordersQuery.data?.orders ?? []
  const total = ordersQuery.data?.total ?? 0
  const isFiltered = search.trim() !== '' || statusFilter !== 'all'
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const rangeStart = total === 0 ? 0 : page * PAGE_SIZE + 1
  const rangeEnd = Math.min(total, (page + 1) * PAGE_SIZE)
  const allPageSelected = orders.length > 0 && orders.every((order) => selectedIds.has(order.id))

  useEffect(() => {
    setSelectedIds(new Set())
  }, [debouncedSearch, statusFilter, page])

  useEffect(() => {
    const visible = new Set(orders.map((order) => order.id))
    setSelectedIds((current) => {
      const next = new Set<string>()
      for (const id of current) {
        if (visible.has(id)) next.add(id)
      }
      return next.size === current.size ? current : next
    })
  }, [orders])

  useEffect(() => {
    if (!openMenuId) return
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Element | null
      if (!target?.closest(`[data-order-menu="${openMenuId}"]`)) {
        setOpenMenuId(null)
      }
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpenMenuId(null)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [openMenuId])

  function toggleSelected(id: string, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function togglePageSelection(checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current)
      for (const order of orders) {
        if (checked) next.add(order.id)
        else next.delete(order.id)
      }
      return next
    })
  }

  const columns = useMemo<ColumnDef<Order>[]>(
    () => [
      {
        id: 'select',
        header: () => (
          <input
            type="checkbox"
            aria-label={t('Select all orders on this page')}
            checked={allPageSelected}
            onChange={(event) => togglePageSelection(event.target.checked)}
            className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={t('Select order {id}', { id: shortId(row.original.id) })}
            checked={selectedIds.has(row.original.id)}
            onChange={(event) => toggleSelected(row.original.id, event.target.checked)}
            className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
          />
        ),
      },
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
          <Ltr className="font-mono text-xs font-semibold" title={row.original.id}>
            {`#${shortId(row.original.id)}`}
          </Ltr>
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
          <span className="whitespace-nowrap text-sm text-muted-foreground tabular-nums">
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
              <AutoBidi className="text-sm font-medium">{row.original.customerName}</AutoBidi>
            ) : (
              <span className="text-sm text-muted-foreground">{t('Walk-in')}</span>
            )}
            <p className="mt-0.5 flex items-center gap-1 text-[11px] leading-tight text-muted-foreground">
              <MapPin className="h-3 w-3 shrink-0" />
              <span className="block max-w-[190px] truncate">
                {row.original.deliveryAddress ? (
                  <>
                    {row.original.deliveryAddress.label && (
                      <>
                        <AutoBidi>{row.original.deliveryAddress.label}</AutoBidi>
                        {' · '}
                      </>
                    )}
                    <AutoBidi>{row.original.deliveryAddress.line1}</AutoBidi>
                  </>
                ) : (
                  t('Pickup')
                )}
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
        cell: ({ row }) => <div className="text-end text-sm tabular-nums">{row.original.itemCount}</div>,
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
          <div className="text-end text-sm font-medium tabular-nums">
            <Money cents={row.original.totalCents} currency={currency} />
            {(row.original.paymentMethod || row.original.paymentStatus) && (
              <p className="mt-0.5 text-[11px] font-normal leading-tight text-muted-foreground">
                {paymentMethodLabel(row.original.paymentMethod)} ·{' '}
                {paymentStatusLabel(row.original.paymentStatus)}
              </p>
            )}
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
        cell: ({ row }) => {
          const actions = actionsForStatus(row.original.status)
          return (
            <div className="flex items-center justify-end gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDetailId(row.original.id)}
                aria-label={t('View order {id}', { id: shortId(row.original.id) })}
              >
                <Eye className="h-3.5 w-3.5" />
                {t('View')}
              </Button>
              {actions.length > 0 && (
                <div className="relative" data-order-menu={row.original.id}>
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={openMenuId === row.original.id}
                    aria-label={t('Order actions for {id}', { id: shortId(row.original.id) })}
                    onClick={(event) => {
                      const next = openMenuId === row.original.id ? null : row.original.id
                      setOpenMenuId(next)
                      if (next) {
                        const container = event.currentTarget.parentElement
                        requestAnimationFrame(() => {
                          container?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
                        })
                      }
                    }}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] border border-border bg-card text-sm font-medium transition-colors hover:bg-accent"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {openMenuId === row.original.id && (
                    <div
                      role="menu"
                      className="absolute end-0 z-30 mt-1 min-w-[170px] rounded-[10px] border border-border bg-popover p-1 shadow-[var(--shadow)]"
                    >
                      {actions.map((action) => (
                        <button
                          key={action.status}
                          type="button"
                          role="menuitem"
                          disabled={statusMutation.isPending}
                          onClick={() => {
                            setOpenMenuId(null)
                            runStatus([row.original.id], action.status)
                          }}
                          className={cn(
                            'flex w-full items-center rounded-[6px] px-3 py-2 text-start text-sm transition-colors hover:bg-accent disabled:opacity-40',
                            action.destructive && 'text-destructive hover:bg-destructive/10',
                          )}
                        >
                          {t(action.label)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        },
      },
    ],
    // Selection, mutation and currency drive the rendered cells.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currency, selectedIds, allPageSelected, orders, statusMutation.isPending, openMenuId],
  )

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
        actions={
          <Button onClick={() => onNavigate('new-order')}>
            <Plus className="h-4 w-4" />
            {t('New order')}
          </Button>
        }
      />

      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(0)
                }}
                placeholder={t('Search order ID, customer or tracking…')}
                className="ps-9"
                dir="auto"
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
                {STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {t(option.label)}
                  </SelectItem>
                ))}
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

      <div className="overflow-hidden rounded-[10px] border border-border bg-card">
        {selectedIds.size > 0 && (
          <div className="flex flex-col gap-3 border-b border-border bg-muted/50 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
            <p className="text-sm font-medium">
              {selectedIds.size === 1
                ? t('1 order selected')
                : t('{count} orders selected', { count: selectedIds.size })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {BULK_ACTIONS.map((action) => (
                <Button
                  key={action.status}
                  type="button"
                  variant={action.destructive ? 'outline' : 'secondary'}
                  size="sm"
                  disabled={statusMutation.isPending}
                  className={cn(
                    action.destructive &&
                      'text-destructive hover:bg-destructive/10 hover:text-destructive',
                  )}
                  onClick={() => runStatus(Array.from(selectedIds), action.status)}
                >
                  {statusMutation.isPending && statusMutation.variables?.status === action.status && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  {t(action.label)}
                </Button>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedIds(new Set())}
              >
                {t('Clear selection')}
              </Button>
            </div>
          </div>
        )}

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
                <Button onClick={() => onNavigate('new-order')}>
                  <Plus className="h-4 w-4" />
                  {t('New order')}
                </Button>
              )
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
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
                  disabled={page === 0}
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  {t('Previous')}
                </Button>
                <span className="px-1 text-xs font-medium tabular-nums">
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
      </div>

      <AlertDialog
        open={pendingConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingConfirm?.status === 'returned'
                ? t('Mark selected orders as returned?')
                : t('Cancel selected orders?')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingConfirm?.status === 'returned'
                ? t('Item quantities will be returned to stock. Orders that cannot be returned will be skipped and reported.')
                : t('Item quantities will be returned to stock. Orders that cannot be cancelled will be skipped and reported.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={statusMutation.isPending}>
              {t('Keep order')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={statusMutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (!pendingConfirm) return
                statusMutation.mutate({
                  ids: pendingConfirm.ids,
                  status: pendingConfirm.status,
                })
              }}
            >
              {statusMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {pendingConfirm?.status === 'returned'
                ? t('Yes, mark returned & restock')
                : t('Yes, cancel & restock')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
