import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  Loader2,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import {
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  Skeleton,
  StockBadge,
} from '../components/shared'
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
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Input, Textarea } from '../components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import type { Product } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { centsToInput, cn, formatMoney, parseMoneyToCents } from '../lib/utils'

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

function ProductFormDialog({
  product,
  currency,
  onOpenChange,
}: {
  product: Product | null
  currency: string
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [sku, setSku] = useState(product?.sku ?? '')
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [price, setPrice] = useState(product ? centsToInput(product.priceCents) : '')
  const [stock, setStock] = useState(product ? String(product.stockQty) : '0')
  const [isActive, setIsActive] = useState(product?.isActive ?? true)
  const [localError, setLocalError] = useState('')

  const mutation = useMutation({
    mutationFn: async () => {
      const priceCents = parseMoneyToCents(price)
      if (!sku.trim()) throw new Error('SKU is required.')
      if (!name.trim()) throw new Error('Product name is required.')
      if (priceCents === null) throw new Error('Enter a valid price with up to 2 decimal places.')
      if (product) {
        return api.updateProduct({
          id: product.id,
          sku: sku.trim(),
          name: name.trim(),
          description: description.trim(),
          priceCents,
          isActive,
        })
      }
      const stockQty = Number(stock)
      if (!Number.isInteger(stockQty) || stockQty < 0) {
        throw new Error('Initial stock must be a whole number of zero or more.')
      }
      return api.createProduct({
        sku: sku.trim(),
        name: name.trim(),
        description: description.trim(),
        priceCents,
        stockQty,
        isActive,
      })
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      toast({
        title: product ? 'Product updated' : 'Product added',
        description: `${saved.name} (${saved.sku}) has been saved.`,
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  const errorMessage = localError || (mutation.isError ? (mutation.error as Error).message : '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    mutation.mutate()
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{product ? 'Edit product' : 'Add product'}</DialogTitle>
          <DialogDescription>
            {product
              ? 'Update catalog details. Stock changes are tracked separately.'
              : 'Create a catalog item with its price and opening stock.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="SKU" htmlFor="product-sku" hint="Unique code used to identify the product.">
              <Input
                id="product-sku"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="e.g. WIDGET-001"
                maxLength={100}
                autoFocus
              />
            </Field>
            <Field label="Product name" htmlFor="product-name">
              <Input
                id="product-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Premium Widget"
                maxLength={255}
              />
            </Field>
          </div>
          <Field label="Description" htmlFor="product-description" hint="Optional details shown in the catalog.">
            <Textarea
              id="product-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short description…"
              rows={3}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Price (${currency})`} htmlFor="product-price" hint="Up to 2 decimal places.">
              <Input
                id="product-price"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="0.00"
                inputMode="decimal"
              />
            </Field>
            {!product ? (
              <Field label="Opening stock" htmlFor="product-stock" hint="Whole units available now.">
                <Input
                  id="product-stock"
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                  inputMode="numeric"
                  placeholder="0"
                />
              </Field>
            ) : (
              <div className="flex items-end pb-1">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-[var(--primary)]"
                  />
                  Product is active and available for sale
                </label>
              </div>
            )}
          </div>
          {!product && (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-[var(--primary)]"
              />
              Product is active and available for sale
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {product ? 'Save changes' : 'Add product'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function AdjustStockDialog({
  product,
  onOpenChange,
}: {
  product: Product
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [delta, setDelta] = useState('')
  const [localError, setLocalError] = useState('')

  const parsed = Number(delta)
  const validNumber = delta.trim() !== '' && Number.isInteger(parsed) && parsed !== 0
  const projected = product.stockQty + (Number.isFinite(parsed) ? parsed : 0)

  const mutation = useMutation({
    mutationFn: async () => {
      const value = Number(delta)
      if (!Number.isInteger(value) || value === 0) {
        throw new Error('Enter a non-zero whole number for the stock change.')
      }
      if (product.stockQty + value < 0) {
        throw new Error(`Stock cannot go below zero. Current stock is ${product.stockQty}.`)
      }
      return api.adjustStock(product.id, value)
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      toast({
        title: 'Stock adjusted',
        description: `${updated.name} now has ${updated.stockQty} units in stock.`,
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  function bump(amount: number) {
    const base = Number.isInteger(Number(delta)) ? Number(delta) : 0
    setDelta(String(base + amount))
    setLocalError('')
  }

  const errorMessage = localError || (mutation.isError ? (mutation.error as Error).message : '')

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust stock</DialogTitle>
          <DialogDescription>
            {product.name} · <span className="font-mono">{product.sku}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-3">
            <div>
              <p className="font-mono text-[0.64rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Current stock</p>
              <p className="mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em]">{product.stockQty}</p>
            </div>
            <div className="text-right">
              <p className="font-mono text-[0.64rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">New stock</p>
              <p
                className={cn(
                  'mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em]',
                  validNumber && projected < 0 ? 'text-destructive' : 'text-primary',
                )}
              >
                {validNumber ? projected : product.stockQty}
              </p>
            </div>
          </div>
          <Field
            label="Stock change"
            htmlFor="stock-delta"
            hint="Positive values add stock, negative values remove it."
          >
            <Input
              id="stock-delta"
              value={delta}
              onChange={(e) => {
                setDelta(e.target.value)
                setLocalError('')
              }}
              placeholder="e.g. 10 or -3"
              inputMode="numeric"
              autoFocus
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {[10, 5, 1, -1, -5].map((amount) => (
              <Button
                key={amount}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => bump(amount)}
              >
                {amount > 0 ? `+${amount}` : amount}
              </Button>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={mutation.isPending}
            onClick={() => {
              if (!validNumber) {
                setLocalError('Enter a non-zero whole number for the stock change.')
                return
              }
              if (projected < 0) {
                setLocalError(`Stock cannot go below zero. Current stock is ${product.stockQty}.`)
                return
              }
              mutation.mutate()
            }}
          >
            {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Apply change
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function ProductsPage() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'USD'
  const lowStockThreshold = settings?.lowStockThreshold ?? 5

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [includeInactive, setIncludeInactive] = useState(false)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'name', desc: false }])

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Product | null>(null)
  const [adjusting, setAdjusting] = useState<Product | null>(null)
  const [archiving, setArchiving] = useState<Product | null>(null)

  const productsQuery = useQuery({
    queryKey: ['products', debouncedSearch, includeInactive],
    queryFn: () => api.listProducts(debouncedSearch, includeInactive),
  })

  const archiveMutation = useMutation({
    mutationFn: (product: Product) => api.archiveProduct(product.id),
    onSuccess: (_data, product) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      toast({ title: 'Product archived', description: `${product.name} was removed from the catalog.`, variant: 'success' })
    },
    onError: (error) => {
      toast({ title: 'Could not archive product', description: (error as Error).message, variant: 'error' })
    },
  })

  const columns = useMemo<ColumnDef<Product>[]>(
    () => [
      {
        accessorKey: 'sku',
        header: ({ column }) => (
          <SortButton
            label="SKU"
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => <span className="font-mono text-xs font-semibold">{row.original.sku}</span>,
      },
      {
        accessorKey: 'name',
        header: ({ column }) => (
          <SortButton
            label="Product"
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => (
          <div className="min-w-[180px] max-w-[360px]">
            <p className="truncate font-medium text-foreground">{row.original.name}</p>
            {row.original.description && (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{row.original.description}</p>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'priceCents',
        header: ({ column }) => (
          <div className="flex justify-end">
            <SortButton
              label="Price"
              align="right"
              sorted={column.getIsSorted()}
              onClick={column.getToggleSortingHandler()}
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className="text-right font-medium">{formatMoney(row.original.priceCents, currency)}</div>
        ),
      },
      {
        accessorKey: 'stockQty',
        header: ({ column }) => (
          <SortButton
            label="Stock"
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => <StockBadge stock={row.original.stockQty} threshold={lowStockThreshold} />,
      },
      {
        accessorKey: 'isActive',
        header: 'Status',
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">Active</Badge>
          ) : (
            <Badge variant="outline">Inactive</Badge>
          ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              title="Edit product"
              aria-label={`Edit ${row.original.name}`}
              onClick={() => setEditing(row.original)}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="Adjust stock"
              aria-label={`Adjust stock for ${row.original.name}`}
              onClick={() => setAdjusting(row.original)}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="Archive product"
              aria-label={`Archive ${row.original.name}`}
              className="text-muted-foreground hover:text-destructive"
              onClick={() => setArchiving(row.original)}
            >
              <Archive className="h-4 w-4" />
            </Button>
          </div>
        ),
      },
    ],
    [currency, lowStockThreshold],
  )

  const products = productsQuery.data ?? []
  const table = useReactTable({
    data: products,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  return (
    <div>
      <PageHeader
        title="Products"
        description="Manage your catalog, pricing and stock levels. Prices are always resolved from this catalog at checkout."
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setFormOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            Add product
          </Button>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search SKU or product name…"
                className="pl-9"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-[var(--primary)]"
              />
              Show inactive products
            </label>
          </div>
          <Button
            variant="outline"
            size="icon"
            title="Refresh products"
            aria-label="Refresh products"
            onClick={() => void productsQuery.refetch()}
          >
            <RefreshCw className={cn('h-4 w-4', productsQuery.isFetching && 'animate-spin')} />
          </Button>
        </div>

        {productsQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : productsQuery.isError ? (
          <ErrorState
            message={(productsQuery.error as Error).message}
            onRetry={() => void productsQuery.refetch()}
          />
        ) : products.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={search ? 'No matching products' : 'No products yet'}
            description={
              search
                ? 'Try a different SKU or product name, or include inactive products.'
                : 'Add your first product to start building your catalog and taking orders.'
            }
            action={
              !search ? (
                <Button
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  <PackagePlus className="h-4 w-4" />
                  Add product
                </Button>
              ) : undefined
            }
          />
        ) : (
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
        )}
      </Card>

      {formOpen && (
        <ProductFormDialog
          product={editing}
          currency={currency}
          onOpenChange={(open) => {
            setFormOpen(open)
            if (!open) setEditing(null)
          }}
        />
      )}

      {adjusting && (
        <AdjustStockDialog product={adjusting} onOpenChange={(open) => !open && setAdjusting(null)} />
      )}

      <AlertDialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive product?</AlertDialogTitle>
            <AlertDialogDescription>
              {archiving
                ? `${archiving.name} (${archiving.sku}) will be hidden from the catalog and can no longer be ordered. Existing orders keep their historical snapshots.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={archiveMutation.isPending}
              onClick={() => {
                if (archiving) archiveMutation.mutate(archiving)
                setArchiving(null)
              }}
            >
              Archive product
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
