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
  ChevronDown,
  ChevronRight,
  ChevronUp,
  History,
  Layers,
  Loader2,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { Fragment, useMemo, useState, type FormEvent } from 'react'
import {
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import type { Product, ProductOptionInput, ProductVariant, ProductVariantInput } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { centsToInput, cn, formatDateTime, formatMoney, parseMoneyToCents, shortId } from '../lib/utils'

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

// ─── Product form helpers ────────────────────────────────────────────────────

const SIMPLE_KEY = '__simple__'

interface OptionDraft {
  key: string
  name: string
  valuesText: string
}

interface VariantDraft {
  id?: string
  options: Record<string, string>
  sku: string
  price: string
  stock: string
  isActive: boolean
  skuTouched: boolean
  priceTouched: boolean
}

interface NormalizedOption {
  key: string
  name: string
  values: string[]
}

interface Combination {
  key: string
  label: string
  values: string[]
  optionMap: Record<string, string>
}

let optionKeySeed = 0
function newOptionKey() {
  optionKeySeed += 1
  return `option-${Date.now().toString(36)}-${optionKeySeed}`
}

/** Parses comma-separated option values, trimming and de-duplicating. */
function parseValues(text: string): string[] {
  const seen = new Set<string>()
  const values: string[] = []
  for (const raw of text.split(',')) {
    const value = raw.trim()
    if (!value) continue
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    values.push(value)
  }
  return values
}

function mappingKey(keys: string[], selections: Record<string, string>): string {
  // Sort by option key so reordering option groups keeps variant identity.
  return JSON.stringify(
    keys
      .map((key) => [key, selections[key] ?? ''] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  )
}

function buildCombinations(options: NormalizedOption[]): Combination[] {
  if (options.length === 0 || options.some((opt) => opt.values.length === 0)) return []
  let combos: Array<{ values: string[]; optionMap: Record<string, string> }> = [
    { values: [], optionMap: {} },
  ]
  for (const option of options) {
    const next: typeof combos = []
    for (const combo of combos) {
      for (const value of option.values) {
        next.push({
          values: [...combo.values, value],
          optionMap: { ...combo.optionMap, [option.key]: value },
        })
      }
    }
    combos = next
  }
  return combos.map((combo) => ({
    key: mappingKey(
      options.map((opt) => opt.key),
      combo.optionMap,
    ),
    label: combo.values.join(' / '),
    values: combo.values,
    optionMap: combo.optionMap,
  }))
}

function sanitizeSkuPart(value: string): string {
  return value
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function suggestedSku(baseSku: string, values: string[]): string {
  const base = baseSku.trim()
  if (!base) return ''
  const parts = values.map(sanitizeSkuPart).filter(Boolean)
  return parts.length > 0 ? `${base}-${parts.join('-')}` : base
}

function initialVariantDrafts(product: Product | null): Record<string, VariantDraft> {
  if (!product) return {}
  const drafts: Record<string, VariantDraft> = {}
  if (product.options.length === 0) {
    const variant = product.variants[0]
    if (variant) {
      drafts[SIMPLE_KEY] = {
        id: variant.id,
        options: {},
        sku: variant.sku,
        price: centsToInput(variant.priceCents),
        stock: String(variant.stockQty),
        isActive: true,
        skuTouched: true,
        priceTouched: true,
      }
    }
    return drafts
  }
  const keys = product.options.map((opt) => opt.key)
  for (const variant of product.variants) {
    const key = mappingKey(keys, variant.options)
    drafts[key] = {
      id: variant.id,
      options: variant.options,
      sku: variant.sku,
      price: centsToInput(variant.priceCents),
      stock: String(variant.stockQty),
      isActive: variant.isActive,
      skuTouched: true,
      priceTouched: true,
    }
  }
  return drafts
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
  const isEditing = product !== null

  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [isActive, setIsActive] = useState(product?.isActive ?? true)
  const [optionDrafts, setOptionDrafts] = useState<OptionDraft[]>(() =>
    (product?.options ?? []).map((opt) => ({
      key: opt.key,
      name: opt.name,
      valuesText: opt.values.join(', '),
    })),
  )
  const [baseSku, setBaseSku] = useState('')
  const [basePrice, setBasePrice] = useState(
    product && product.options.length > 0
      ? centsToInput(product.variants[0]?.priceCents ?? 0)
      : '',
  )
  const [variantDrafts, setVariantDrafts] = useState<Record<string, VariantDraft>>(() =>
    initialVariantDrafts(product),
  )
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const [localError, setLocalError] = useState('')

  const activeOptions = optionDrafts.filter(
    (opt) => opt.name.trim() !== '' || opt.valuesText.trim() !== '',
  )
  const hasOptions = activeOptions.length > 0
  const normalizedOptions: NormalizedOption[] = activeOptions.map((opt) => ({
    key: opt.key,
    name: opt.name.trim(),
    values: parseValues(opt.valuesText),
  }))
  const combinations = hasOptions ? buildCombinations(normalizedOptions) : []
  const removedCount = combinations.filter((combo) => excluded.has(combo.key)).length

  function simpleDraft(): VariantDraft {
    return (
      variantDrafts[SIMPLE_KEY] ?? {
        options: {},
        sku: '',
        price: '',
        stock: '0',
        isActive: true,
        skuTouched: true,
        priceTouched: true,
      }
    )
  }

  function draftForCombo(combo: Combination): VariantDraft {
    const existing = variantDrafts[combo.key]
    const autoSku = suggestedSku(baseSku, combo.values)
    if (existing) {
      return {
        ...existing,
        options: combo.optionMap,
        sku: existing.skuTouched ? existing.sku : autoSku,
        price: existing.priceTouched ? existing.price : basePrice,
      }
    }
    return {
      options: combo.optionMap,
      sku: autoSku,
      price: basePrice,
      stock: '0',
      isActive: true,
      skuTouched: false,
      priceTouched: false,
    }
  }

  function patchComboDraft(combo: Combination, patch: Partial<VariantDraft>) {
    const current = draftForCombo(combo)
    setVariantDrafts((drafts) => ({
      ...drafts,
      [combo.key]: { ...current, ...patch, options: combo.optionMap },
    }))
    setLocalError('')
  }

  function patchSimpleDraft(patch: Partial<VariantDraft>) {
    const current = simpleDraft()
    setVariantDrafts((drafts) => ({
      ...drafts,
      [SIMPLE_KEY]: { ...current, ...patch, options: {} },
    }))
    setLocalError('')
  }

  const mutation = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error('Product name is required.')

      const trimmedOptions = optionDrafts.filter(
        (opt) => opt.name.trim() !== '' || opt.valuesText.trim() !== '',
      )
      const optionsInput: ProductOptionInput[] = []
      for (const opt of trimmedOptions) {
        const optionName = opt.name.trim()
        const values = parseValues(opt.valuesText)
        if (!optionName) throw new Error('Every option needs a name (e.g. Color or Size).')
        if (values.length === 0) {
          throw new Error(`Add at least one comma-separated value for option “${optionName}”.`)
        }
        optionsInput.push({ key: opt.key, name: optionName, values })
      }

      const variantsInput: ProductVariantInput[] = []
      if (optionsInput.length === 0) {
        const draft = simpleDraft()
        const sku = draft.sku.trim()
        if (!sku) throw new Error('SKU is required.')
        const priceCents = parseMoneyToCents(draft.price)
        if (priceCents === null) {
          throw new Error('Enter a valid price with up to 2 decimal places.')
        }
        const stockQty = Number(draft.stock)
        if (draft.stock.trim() === '' || !Number.isInteger(stockQty) || stockQty < 0) {
          throw new Error(
            product
              ? 'Stock must be a whole number of zero or more.'
              : 'Opening stock must be a whole number of zero or more.',
          )
        }
        variantsInput.push({
          id: draft.id,
          options: {},
          sku,
          priceCents,
          stockQty,
          isActive: true,
        })
      } else {
        const activeCombos = combinations.filter((combo) => !excluded.has(combo.key))
        if (activeCombos.length === 0) {
          throw new Error('Add at least one variant combination.')
        }
        const seenSkus = new Set<string>()
        for (const combo of activeCombos) {
          const draft = draftForCombo(combo)
          const sku = draft.sku.trim()
          if (!sku) throw new Error(`SKU is required for ${combo.label}.`)
          const skuKey = sku.toLowerCase()
          if (seenSkus.has(skuKey)) {
            throw new Error(`SKU “${sku}” is used by more than one variant.`)
          }
          seenSkus.add(skuKey)
          const priceCents = parseMoneyToCents(draft.price)
          if (priceCents === null) {
            throw new Error(`Enter a valid price for ${combo.label}.`)
          }
          const stockQty = Number(draft.stock)
          if (draft.stock.trim() === '' || !Number.isInteger(stockQty) || stockQty < 0) {
            throw new Error(
              `${product ? 'Stock' : 'Opening stock'} for ${combo.label} must be a whole number of zero or more.`,
            )
          }
          variantsInput.push({
            id: draft.id,
            options: combo.optionMap,
            sku,
            priceCents,
            stockQty,
            isActive: draft.isActive,
          })
        }
      }

      const common = {
        name: name.trim(),
        description: description.trim(),
        isActive,
        options: optionsInput,
        variants: variantsInput,
      }
      if (product) return api.updateProduct({ id: product.id, ...common })
      return api.createProduct(common)
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
      toast({
        title: product ? 'Product updated' : 'Product added',
        description:
          saved.variants.length === 1
            ? `${saved.name} (${saved.variants[0].sku}) has been saved.`
            : `${saved.name} with ${saved.variants.length} variants has been saved.`,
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

  const simple = simpleDraft()

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{product ? 'Edit product' : 'Add product'}</DialogTitle>
          <DialogDescription>
            {product
              ? 'Update catalog details, options, variants and stock. Stock changes are logged in the stock history.'
              : 'Create a simple product, or define up to three options and let variants generate automatically.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Product name" htmlFor="product-name">
              <Input
                id="product-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Cotton T-Shirt"
                maxLength={255}
                autoFocus
              />
            </Field>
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
          </div>
          <Field label="Description" htmlFor="product-description" hint="Optional details shown in the catalog.">
            <Textarea
              id="product-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short description…"
              rows={2}
            />
          </Field>

          <section className="space-y-3 rounded-[14px] border border-border bg-muted/20 p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium">Options and variants</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Add up to 3 options. Enter values comma-separated and every combination generates below.
                  Leave empty for a simple single-SKU product.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={optionDrafts.length >= 3}
                onClick={() => {
                  setOptionDrafts((current) => [
                    ...current,
                    { key: newOptionKey(), name: '', valuesText: '' },
                  ])
                  setLocalError('')
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add option
              </Button>
            </div>

            {optionDrafts.length > 0 && (
              <div className="space-y-2">
                {optionDrafts.map((opt, index) => (
                  <div
                    key={opt.key}
                    className="grid gap-2 rounded-[12px] border border-border bg-card/70 p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)_auto]"
                  >
                    <Input
                      value={opt.name}
                      aria-label={`Option ${index + 1} name`}
                      placeholder="Option name, e.g. Color"
                      maxLength={100}
                      onChange={(e) => {
                        const nextName = e.target.value
                        setOptionDrafts((current) =>
                          current.map((entry) =>
                            entry.key === opt.key ? { ...entry, name: nextName } : entry,
                          ),
                        )
                        setLocalError('')
                      }}
                    />
                    <Input
                      value={opt.valuesText}
                      aria-label={`Option ${index + 1} values`}
                      placeholder="Values, comma separated: Red, Blue"
                      onChange={(e) => {
                        const nextValues = e.target.value
                        setOptionDrafts((current) =>
                          current.map((entry) =>
                            entry.key === opt.key ? { ...entry, valuesText: nextValues } : entry,
                          ),
                        )
                        setLocalError('')
                      }}
                    />
                    <div className="flex items-center justify-end gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground"
                        title="Move option up"
                        aria-label={`Move option ${index + 1} up`}
                        disabled={index === 0}
                        onClick={() => {
                          setOptionDrafts((current) => {
                            if (index === 0) return current
                            const next = [...current]
                            ;[next[index - 1], next[index]] = [next[index], next[index - 1]]
                            return next
                          })
                          setLocalError('')
                        }}
                      >
                        <ChevronUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground"
                        title="Move option down"
                        aria-label={`Move option ${index + 1} down`}
                        disabled={index === optionDrafts.length - 1}
                        onClick={() => {
                          setOptionDrafts((current) => {
                            if (index >= current.length - 1) return current
                            const next = [...current]
                            ;[next[index], next[index + 1]] = [next[index + 1], next[index]]
                            return next
                          })
                          setLocalError('')
                        }}
                      >
                        <ChevronDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        title="Remove option"
                        aria-label={`Remove option ${index + 1}`}
                        onClick={() => {
                          setOptionDrafts((current) => current.filter((entry) => entry.key !== opt.key))
                          setLocalError('')
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {!hasOptions ? (
            <section className="space-y-3 rounded-[14px] border border-border bg-card/70 p-3.5">
              <p className="text-sm font-medium">Product details</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="SKU" htmlFor="product-sku" hint="Unique code used to identify the product.">
                  <Input
                    id="product-sku"
                    value={simple.sku}
                    onChange={(e) => patchSimpleDraft({ sku: e.target.value })}
                    placeholder="e.g. WIDGET-001"
                    maxLength={100}
                  />
                </Field>
                <Field label={`Price (${currency})`} htmlFor="product-price" hint="Up to 2 decimal places.">
                  <Input
                    id="product-price"
                    value={simple.price}
                    onChange={(e) => patchSimpleDraft({ price: e.target.value })}
                    placeholder="0.00"
                    inputMode="decimal"
                  />
                </Field>
                <Field
                  label={isEditing ? 'Stock' : 'Opening stock'}
                  htmlFor="product-stock"
                  hint={isEditing ? 'New absolute quantity. Changes are logged in stock history.' : 'Whole units available now.'}
                >
                  <Input
                    id="product-stock"
                    value={simple.stock}
                    onChange={(e) => patchSimpleDraft({ stock: e.target.value })}
                    inputMode="numeric"
                    placeholder="0"
                  />
                </Field>
              </div>
            </section>
          ) : (
            <section className="space-y-3 rounded-[14px] border border-border bg-card/70 p-3.5">
              <div>
                <p className="text-sm font-medium">Variants</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {combinations.length} combination{combinations.length === 1 ? '' : 's'} generated.
                  Editing SKUs, prices and stock is per variant. Stock changes are logged. Removing a
                  combination keeps it on past orders and archives sold variants.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Base SKU"
                  htmlFor="variant-base-sku"
                  hint="Used to suggest variant SKUs until you edit a row."
                >
                  <Input
                    id="variant-base-sku"
                    value={baseSku}
                    onChange={(e) => {
                      setBaseSku(e.target.value)
                      setLocalError('')
                    }}
                    placeholder="e.g. TS"
                    maxLength={60}
                  />
                </Field>
                <Field
                  label={`Default price (${currency})`}
                  htmlFor="variant-base-price"
                  hint="Fills new variant rows until you edit their price."
                >
                  <Input
                    id="variant-base-price"
                    value={basePrice}
                    onChange={(e) => {
                      setBasePrice(e.target.value)
                      setLocalError('')
                    }}
                    placeholder="0.00"
                    inputMode="decimal"
                  />
                </Field>
              </div>

              {normalizedOptions.some((opt) => opt.name === '') && (
                <p className="text-xs font-medium text-destructive">Every option needs a name.</p>
              )}
              {normalizedOptions.some((opt) => opt.values.length === 0) && (
                <p className="text-xs font-medium text-destructive">
                  Every option needs at least one comma-separated value.
                </p>
              )}

              {combinations.length > 0 && (
                <div className="overflow-x-auto rounded-[12px] border border-border bg-card">
                  <div className="min-w-[640px]">
                    <div className="grid grid-cols-[minmax(120px,1.1fr)_minmax(130px,1.2fr)_100px_110px_58px_36px] gap-2 border-b border-border bg-muted/40 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <span>Variant</span>
                      <span>SKU</span>
                      <span>Price</span>
                      <span>Stock</span>
                      <span>Active</span>
                      <span />
                    </div>
                    {combinations
                      .filter((combo) => !excluded.has(combo.key))
                      .map((combo) => {
                        const draft = draftForCombo(combo)
                        return (
                          <div
                            key={combo.key}
                            className="grid grid-cols-[minmax(120px,1.1fr)_minmax(130px,1.2fr)_100px_110px_58px_36px] items-center gap-2 border-b border-border/70 px-3 py-2 last:border-b-0"
                          >
                            <span className="truncate text-sm font-medium" title={combo.label}>
                              {combo.label}
                            </span>
                            <Input
                              value={draft.sku}
                              onChange={(e) =>
                                patchComboDraft(combo, { sku: e.target.value, skuTouched: true })
                              }
                              aria-label={`SKU for ${combo.label}`}
                              placeholder="SKU"
                              maxLength={100}
                              className="h-8 font-mono text-xs"
                            />
                            <Input
                              value={draft.price}
                              onChange={(e) =>
                                patchComboDraft(combo, { price: e.target.value, priceTouched: true })
                              }
                              aria-label={`Price for ${combo.label}`}
                              placeholder="0.00"
                              inputMode="decimal"
                              className="h-8"
                            />
                            <Input
                              value={draft.stock}
                              onChange={(e) => patchComboDraft(combo, { stock: e.target.value })}
                              aria-label={`${isEditing ? 'Stock' : 'Opening stock'} for ${combo.label}`}
                              inputMode="numeric"
                              className="h-8"
                            />
                            <label className="flex items-center justify-center">
                              <input
                                type="checkbox"
                                checked={draft.isActive}
                                onChange={(e) =>
                                  patchComboDraft(combo, { isActive: e.target.checked })
                                }
                                aria-label={`Active for ${combo.label}`}
                                className="h-4 w-4 rounded border-input accent-[var(--primary)]"
                              />
                            </label>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground hover:text-destructive"
                              title="Remove variant"
                              aria-label={`Remove variant ${combo.label}`}
                              onClick={() => {
                                setExcluded((current) => new Set(current).add(combo.key))
                                setLocalError('')
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )
                      })}
                    {removedCount === combinations.length && (
                      <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                        Every combination is removed. Restore some or add values.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {removedCount > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setExcluded(new Set())}
                >
                  Restore {removedCount} removed combination{removedCount === 1 ? '' : 's'}
                </Button>
              )}
            </section>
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

const STOCK_REASONS = ['Restock', 'Damaged / lost', 'Correction', 'Other']

function AdjustStockDialog({
  product,
  variant,
  onOpenChange,
}: {
  product: Product
  variant: ProductVariant
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('Restock')
  const [note, setNote] = useState('')
  const [localError, setLocalError] = useState('')

  const parsed = Number(delta)
  const validNumber = delta.trim() !== '' && Number.isInteger(parsed) && parsed !== 0
  const projected = variant.stockQty + (Number.isFinite(parsed) ? parsed : 0)

  const mutation = useMutation({
    mutationFn: async () => {
      const value = Number(delta)
      if (!Number.isInteger(value) || value === 0) {
        throw new Error('Enter a non-zero whole number for the stock change.')
      }
      if (variant.stockQty + value < 0) {
        throw new Error(`Stock cannot go below zero. Current stock is ${variant.stockQty}.`)
      }
      return api.adjustVariantStock(variant.id, value, reason, note.trim())
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
      toast({
        title: 'Stock adjusted',
        description: `${product.name}${variant.label ? ` · ${variant.label}` : ''} now has ${
          variant.stockQty + Number(delta)
        } units in stock. Logged as “${reason}”.`,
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
            {product.name}
            {variant.label ? ` · ${variant.label}` : ''} ·{' '}
            <span className="font-mono">{variant.sku}</span>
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
              <p className="mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em]">{variant.stockQty}</p>
            </div>
            <div className="text-end">
              <p className="font-mono text-[0.64rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">New stock</p>
              <p
                className={cn(
                  'mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em]',
                  validNumber && projected < 0 ? 'text-destructive' : 'text-primary',
                )}
              >
                {validNumber ? projected : variant.stockQty}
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
          <Field label="Reason">
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger aria-label="Stock adjustment reason">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STOCK_REASONS.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Note" htmlFor="stock-note" hint="Optional details saved in stock history.">
            <Input
              id="stock-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Supplier delivery #104"
              maxLength={500}
            />
          </Field>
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
                setLocalError(`Stock cannot go below zero. Current stock is ${variant.stockQty}.`)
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

function StockHistoryDialog({
  variantId,
  title,
  onOpenChange,
}: {
  variantId: string
  title: string
  onOpenChange: (open: boolean) => void
}) {
  const query = useQuery({
    queryKey: ['stock-movements', variantId || 'all'],
    queryFn: () => api.listStockMovements(variantId, 200),
  })
  const movements = query.data ?? []

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-4 w-4" />
            {title}
          </DialogTitle>
          <DialogDescription>
            Every stock change is logged with the reason, note and linked order where applicable.
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <LoadingState label="Loading stock history…" />
        ) : query.isError ? (
          <ErrorState
            message={(query.error as Error).message}
            onRetry={() => void query.refetch()}
          />
        ) : movements.length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-sm text-muted-foreground">
            No stock movements recorded yet.
          </div>
        ) : (
          <div className="max-h-[65vh] space-y-2 overflow-y-auto pe-1">
            {movements.map((movement) => (
              <div
                key={movement.id}
                className="rounded-[12px] border border-border bg-card/70 p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {movement.productName}
                      {movement.variantLabel ? ` · ${movement.variantLabel}` : ''}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {movement.sku}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatDateTime(movement.createdAt)}
                      {movement.orderId ? ` · Order #${shortId(movement.orderId)}` : ''}
                    </p>
                  </div>
                  <div className="text-end">
                    <p
                      className={cn(
                        'font-mono text-sm font-semibold',
                        movement.delta > 0
                          ? 'text-success'
                          : movement.delta < 0
                            ? 'text-destructive'
                            : 'text-muted-foreground',
                      )}
                    >
                      {movement.delta > 0 ? `+${movement.delta}` : movement.delta}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {movement.previousStock} → {movement.newStock} in stock
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border/70 pt-2">
                  <Badge variant="outline">{movement.reason || movement.source}</Badge>
                  {movement.note && (
                    <p className="text-xs text-muted-foreground">{movement.note}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function priceSummary(product: Product, currency: string): string {
  if (product.variants.length === 0) return '—'
  const prices = product.variants.map((variant) => variant.priceCents)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  if (min === max) return formatMoney(min, currency)
  return `${formatMoney(min, currency)} – ${formatMoney(max, currency)}`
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
  const [adjusting, setAdjusting] = useState<{ product: Product; variant: ProductVariant } | null>(null)
  const [archiving, setArchiving] = useState<Product | null>(null)
  const [historyTarget, setHistoryTarget] = useState<{ variantId: string; title: string } | null>(null)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())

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
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
      toast({ title: 'Product archived', description: `${product.name} was removed from the catalog.`, variant: 'success' })
    },
    onError: (error) => {
      toast({ title: 'Could not archive product', description: (error as Error).message, variant: 'error' })
    },
  })

  function toggleExpanded(productId: string) {
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(productId)) next.delete(productId)
      else next.add(productId)
      return next
    })
  }

  const columns = useMemo<ColumnDef<Product>[]>(
    () => [
      {
        accessorKey: 'name',
        header: ({ column }) => (
          <SortButton
            label="Product"
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => {
          const product = row.original
          const expandable = product.variants.length > 1
          const expanded = expandedIds.has(product.id)
          return (
            <div className="flex min-w-[200px] max-w-[380px] items-start gap-2">
              {expandable ? (
                <button
                  type="button"
                  onClick={() => toggleExpanded(product.id)}
                  aria-label={expanded ? `Collapse ${product.name}` : `Expand ${product.name}`}
                  aria-expanded={expanded}
                  className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                >
                  {expanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
                  )}
                </button>
              ) : (
                <span className="mt-0.5 h-6 w-6 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{product.name}</p>
                {product.description && (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{product.description}</p>
                )}
                {product.options.length > 0 && (
                  <p className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                    <Layers className="h-3 w-3" />
                    {product.options.map((option) => option.name).join(' · ')}
                  </p>
                )}
              </div>
            </div>
          )
        },
      },
      {
        id: 'sku',
        accessorFn: (row) => row.variants.map((variant) => variant.sku).join(' '),
        header: ({ column }) => (
          <SortButton
            label="SKU"
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => {
          const variants = row.original.variants
          if (variants.length === 1) {
            return <span className="font-mono text-xs font-semibold">{variants[0].sku}</span>
          }
          return (
            <div>
              <span className="text-sm font-medium">{variants.length} variants</span>
              <p className="font-mono text-[11px] text-muted-foreground">
                {variants
                  .slice(0, 2)
                  .map((variant) => variant.sku)
                  .join(', ')}
                {variants.length > 2 ? '…' : ''}
              </p>
            </div>
          )
        },
      },
      {
        id: 'priceCents',
        accessorFn: (row) =>
          row.variants.length > 0 ? Math.min(...row.variants.map((variant) => variant.priceCents)) : 0,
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
          <div className="whitespace-nowrap text-end font-medium">
            {priceSummary(row.original, currency)}
          </div>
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
        cell: ({ row }) => (
          <div className="space-y-1">
            <StockBadge stock={row.original.stockQty} threshold={lowStockThreshold} />
            {row.original.variants.length > 1 && (
              <p className="text-[11px] text-muted-foreground">
                total across {row.original.variants.length} variants
              </p>
            )}
          </div>
        ),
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
        header: () => <div className="text-end">Actions</div>,
        cell: ({ row }) => {
          const product = row.original
          const singleVariant = product.variants.length === 1
          return (
            <div className="flex items-center justify-end gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                title="Edit product"
                aria-label={`Edit ${product.name}`}
                onClick={() => {
                  setEditing(product)
                  setFormOpen(true)
                }}
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title={singleVariant ? 'Adjust stock' : 'Expand to adjust variant stock'}
                aria-label={`Adjust stock for ${product.name}`}
                onClick={() => {
                  if (singleVariant && product.variants[0]) {
                    setAdjusting({ product, variant: product.variants[0] })
                  } else {
                    toggleExpanded(product.id)
                  }
                }}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </Button>
              {singleVariant && product.variants[0] && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Stock history"
                  aria-label={`Stock history for ${product.name}`}
                  onClick={() =>
                    setHistoryTarget({
                      variantId: product.variants[0].id,
                      title: `${product.name} · ${product.variants[0].sku}`,
                    })
                  }
                >
                  <History className="h-4 w-4" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                title="Archive product"
                aria-label={`Archive ${product.name}`}
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setArchiving(product)}
              >
                <Archive className="h-4 w-4" />
              </Button>
            </div>
          )
        },
      },
    ],
    [currency, expandedIds, lowStockThreshold],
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
        description="Manage your catalog, variant pricing and stock levels. Prices are always resolved from this catalog at checkout."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() =>
                setHistoryTarget({ variantId: '', title: 'Stock history — all movements' })
              }
            >
              <History className="h-4 w-4" />
              Stock history
            </Button>
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <Plus className="h-4 w-4" />
              Add product
            </Button>
          </div>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search product, variant or SKU…"
                className="ps-9"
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
                ? 'Try a different name, variant or SKU, or include inactive products.'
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
              {table.getRowModel().rows.map((row) => {
                const product = row.original
                const expanded = expandedIds.has(product.id)
                return (
                  <Fragment key={row.id}>
                    <TableRow>
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                    {expanded && product.variants.length > 1 && (
                      <TableRow className="bg-muted/20 hover:bg-muted/20">
                        <TableCell colSpan={columns.length} className="p-0">
                          <div className="space-y-2 px-4 py-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                {product.name} variants
                              </p>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => toggleExpanded(product.id)}
                              >
                                Collapse
                              </Button>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                              {product.variants.map((variant) => (
                                <div
                                  key={variant.id}
                                  className="flex items-center justify-between gap-3 rounded-[12px] border border-border bg-card px-3 py-2.5"
                                >
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="truncate text-sm font-medium">
                                        {variant.label || 'Default'}
                                      </p>
                                      {!variant.isActive && <Badge variant="outline">Inactive</Badge>}
                                    </div>
                                    <p className="font-mono text-[11px] text-muted-foreground">
                                      {variant.sku} · {formatMoney(variant.priceCents, currency)}
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <StockBadge stock={variant.stockQty} threshold={lowStockThreshold} />
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-sm"
                                      title="Stock history"
                                      aria-label={`Stock history for ${variant.sku}`}
                                      onClick={() =>
                                        setHistoryTarget({
                                          variantId: variant.id,
                                          title: `${product.name}${variant.label ? ` · ${variant.label}` : ''} · ${variant.sku}`,
                                        })
                                      }
                                    >
                                      <History className="h-4 w-4" />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => setAdjusting({ product, variant })}
                                    >
                                      Adjust
                                    </Button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      {formOpen && (
        <ProductFormDialog
          key={editing?.id ?? 'new'}
          product={editing}
          currency={currency}
          onOpenChange={(open) => {
            setFormOpen(open)
            if (!open) setEditing(null)
          }}
        />
      )}

      {adjusting && (
        <AdjustStockDialog
          product={adjusting.product}
          variant={adjusting.variant}
          onOpenChange={(open) => !open && setAdjusting(null)}
        />
      )}

      {historyTarget && (
        <StockHistoryDialog
          variantId={historyTarget.variantId}
          title={historyTarget.title}
          onOpenChange={(open) => !open && setHistoryTarget(null)}
        />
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
                ? `${archiving.name}${
                    archiving.variants.length > 1 ? ` and its ${archiving.variants.length} variants` : ''
                  } will be hidden from the catalog and can no longer be ordered. Existing orders keep their historical snapshots.`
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
