import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  Boxes,
  CheckCircle2,
  ClipboardList,
  History,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react'
import { useState } from 'react'
import { AdjustStockDialog } from '../components/inventory/AdjustStockDialog'
import { StockMovementList } from '../components/inventory/MovementList'
import { StockHistoryDialog } from '../components/inventory/StockHistoryDialog'
import { EmptyState, ErrorState, PageHeader, Skeleton, StockBadge } from '../components/shared'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import type { InventoryItem, PageKey } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { cn } from '../lib/utils'

const MOVEMENT_SOURCES = [
  { value: 'all', label: 'All sources' },
  { value: 'manual_adjust', label: 'Manual adjustment' },
  { value: 'product_edit', label: 'Product edit' },
  { value: 'order_sale', label: 'Order sale' },
  { value: 'order_cancel', label: 'Order cancellation' },
  { value: 'order_edit', label: 'Order edit' },
  { value: 'opening', label: 'Opening stock' },
  { value: 'opening_balance', label: 'Opening balance' },
]

function itemLabel(item: InventoryItem): string {
  return `${item.productName}${item.variantLabel ? ` · ${item.variantLabel}` : ''}`
}

export default function InventoryPage({
  onNavigate,
}: {
  onNavigate?: (page: PageKey) => void
} = {}) {
  const { data: settings } = useSettingsQuery()
  const lowStockThreshold = settings?.lowStockThreshold ?? 5

  const [tab, setTab] = useState<'levels' | 'history'>('levels')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [includeInactive, setIncludeInactive] = useState(false)
  const [lowOnly, setLowOnly] = useState(false)

  const [historySearch, setHistorySearch] = useState('')
  const debouncedHistorySearch = useDebouncedValue(historySearch, 200)
  const [historySource, setHistorySource] = useState('all')

  const [adjusting, setAdjusting] = useState<InventoryItem | null>(null)
  const [historyTarget, setHistoryTarget] = useState<{ variantId: string; title: string } | null>(null)

  const inventoryQuery = useQuery({
    queryKey: ['inventory', debouncedSearch, includeInactive],
    queryFn: () => api.listInventory(debouncedSearch, includeInactive),
  })

  const historyQuery = useQuery({
    queryKey: ['stock-movements', 'search', debouncedHistorySearch, historySource],
    queryFn: () =>
      api.searchStockMovements({
        query: debouncedHistorySearch,
        source: historySource === 'all' ? '' : historySource,
        limit: 300,
      }),
    enabled: tab === 'history',
  })

  const items = inventoryQuery.data ?? []
  const lowStockItems = items.filter((item) => item.stockQty <= lowStockThreshold)
  const outOfStockCount = items.filter((item) => item.stockQty <= 0).length
  const visibleItems = lowOnly ? lowStockItems : items
  const totalUnits = items.reduce((sum, item) => sum + item.stockQty, 0)
  const reconciledCount = items.filter((item) => item.reconciled).length
  const movements = historyQuery.data ?? []
  const historyFiltered = historySearch.trim() !== '' || historySource !== 'all'

  return (
    <div>
      <PageHeader
        title="Inventory"
        description="Track live stock by variant, record manual adjustments and review every stock movement in the audit ledger. Catalog names, variants and prices stay in Products."
        actions={
          onNavigate ? (
            <Button variant="outline" onClick={() => onNavigate('products')}>
              <Boxes className="h-4 w-4" />
              View catalog
              <ArrowRight className="h-4 w-4" />
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 inline-flex rounded-full border border-border bg-card p-1" role="tablist" aria-label="Inventory views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'levels'}
          onClick={() => setTab('levels')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
            tab === 'levels'
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <ClipboardList className="h-3.5 w-3.5" />
          Stock levels
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'history'}
          onClick={() => setTab('history')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
            tab === 'history'
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <History className="h-3.5 w-3.5" />
          Movement history
        </button>
      </div>

      {tab === 'levels' && (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardContent className="p-4">
                <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Variants tracked
                </p>
                <p className="mt-2 font-display text-2xl font-semibold tracking-[-0.04em]">{items.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Units on hand
                </p>
                <p className="mt-2 font-display text-2xl font-semibold tracking-[-0.04em]">{totalUnits}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Low / out of stock
                </p>
                <p className="mt-2 font-display text-2xl font-semibold tracking-[-0.04em]">
                  {lowStockItems.length}
                  <span className="ms-2 text-sm font-medium text-muted-foreground">
                    {outOfStockCount} out
                  </span>
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Ledger reconciliation
                </p>
                <p className="mt-2 flex items-center gap-2 font-display text-2xl font-semibold tracking-[-0.04em]">
                  {reconciledCount} / {items.length}
                  {items.length > 0 && reconciledCount === items.length && (
                    <CheckCircle2 className="h-4 w-4 text-success" aria-label="All variants reconciled" />
                  )}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search product, variant or SKU…"
                    className="ps-9"
                    aria-label="Search stock levels"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={lowOnly}
                    onChange={(e) => setLowOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-[var(--primary)]"
                  />
                  Low stock only
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={includeInactive}
                    onChange={(e) => setIncludeInactive(e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-[var(--primary)]"
                  />
                  Show inactive
                </label>
              </div>
              <Button
                variant="outline"
                size="icon"
                title="Refresh inventory"
                aria-label="Refresh inventory"
                onClick={() => void inventoryQuery.refetch()}
              >
                <RefreshCw className={cn('h-4 w-4', inventoryQuery.isFetching && 'animate-spin')} />
              </Button>
            </div>

            {inventoryQuery.isLoading ? (
              <div className="space-y-3 p-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : inventoryQuery.isError ? (
              <ErrorState
                message={(inventoryQuery.error as Error).message}
                onRetry={() => void inventoryQuery.refetch()}
              />
            ) : visibleItems.length === 0 ? (
              <EmptyState
                icon={Boxes}
                title={lowOnly || search ? 'No matching stock levels' : 'No stocked variants yet'}
                description={
                  lowOnly
                    ? `No variants are at or below ${lowStockThreshold} units.`
                    : search
                      ? 'Try a different product name, variant or SKU.'
                      : 'Add a product with variants in Products to start tracking stock here.'
                }
                action={
                  (lowOnly || search) ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setLowOnly(false)
                        setSearch('')
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : onNavigate ? (
                    <Button onClick={() => onNavigate('products')}>
                      <Boxes className="h-4 w-4" />
                      Go to Products
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Product / variant</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead>Stock</TableHead>
                    <TableHead>Ledger</TableHead>
                    <TableHead>
                      <div className="text-end">Actions</div>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleItems.map((item) => {
                    const inactive = !item.productActive || !item.variantActive
                    return (
                      <TableRow key={item.variantId}>
                        <TableCell>
                          <div className="min-w-[180px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-medium text-foreground">{item.productName}</p>
                              {inactive && <Badge variant="outline">Inactive</Badge>}
                            </div>
                            {item.variantLabel && (
                              <p className="mt-0.5 text-xs text-muted-foreground">{item.variantLabel}</p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-xs font-semibold">{item.sku}</span>
                        </TableCell>
                        <TableCell>
                          <StockBadge stock={item.stockQty} threshold={lowStockThreshold} />
                        </TableCell>
                        <TableCell>
                          {item.reconciled ? (
                            <Badge variant="success">Matched</Badge>
                          ) : (
                            <Badge
                              variant="destructive"
                              title={`Ledger sums to ${item.ledgerQty}, live stock is ${item.stockQty}`}
                            >
                              Drift · {item.ledgerQty}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Adjust stock for ${itemLabel(item)}`}
                              onClick={() => setAdjusting(item)}
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                              Adjust
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Stock history"
                              aria-label={`Stock history for ${item.sku}`}
                              onClick={() =>
                                setHistoryTarget({
                                  variantId: item.variantId,
                                  title: `${itemLabel(item)} · ${item.sku}`,
                                })
                              }
                            >
                              <History className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
        </>
      )}

      {tab === 'history' && (
        <Card>
          <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search product, SKU, reason or note…"
                  className="ps-9"
                  aria-label="Search movement history"
                />
              </div>
              <Select value={historySource} onValueChange={setHistorySource}>
                <SelectTrigger className="w-full sm:w-52" aria-label="Filter by movement source">
                  <SelectValue placeholder="All sources" />
                </SelectTrigger>
                <SelectContent>
                  {MOVEMENT_SOURCES.map((source) => (
                    <SelectItem key={source.value} value={source.value}>
                      {source.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {historyFiltered && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setHistorySearch('')
                    setHistorySource('all')
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
            <Button
              variant="outline"
              size="icon"
              title="Refresh movement history"
              aria-label="Refresh movement history"
              onClick={() => void historyQuery.refetch()}
            >
              <RefreshCw className={cn('h-4 w-4', historyQuery.isFetching && 'animate-spin')} />
            </Button>
          </div>
          <div className="border-b border-border/70 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
            Every stock change is appended with product snapshots. Opening balances from before the ledger
            was introduced are recorded as opening entries and reconcile against live stock.
          </div>
          {historyQuery.isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : historyQuery.isError ? (
            <ErrorState
              message={(historyQuery.error as Error).message}
              onRetry={() => void historyQuery.refetch()}
            />
          ) : movements.length === 0 ? (
            <EmptyState
              icon={History}
              title={historyFiltered ? 'No matching movements' : 'No stock movements yet'}
              description={
                historyFiltered
                  ? 'Try a different search or movement source.'
                  : 'Stock adjustments, product edits and orders will appear here.'
              }
              action={
                historyFiltered ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setHistorySearch('')
                      setHistorySource('all')
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="p-4">
              <StockMovementList movements={movements} />
            </div>
          )}
        </Card>
      )}

      {adjusting && (
        <AdjustStockDialog item={adjusting} onOpenChange={(open) => !open && setAdjusting(null)} />
      )}

      {historyTarget && (
        <StockHistoryDialog
          variantId={historyTarget.variantId}
          title={historyTarget.title}
          onOpenChange={(open) => !open && setHistoryTarget(null)}
        />
      )}
    </div>
  )
}
