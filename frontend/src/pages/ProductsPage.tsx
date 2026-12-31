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
  Layers,
  Loader2,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { Fragment, useMemo, useState, type FormEvent } from 'react'
import { AutoBidi, Ltr, Money, RichText } from '../components/Bidi'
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
import type { PageKey, Product, ProductOptionInput, ProductVariantInput } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { formatUnknownError, t } from '../lib/i18n'
import { centsToInput, cn, formatDateTime, parseMoneyToCents, shortId } from '../lib/utils'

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
      if (!name.trim()) throw new Error(t('Product name is required.'))

      const trimmedOptions = optionDrafts.filter(
        (opt) => opt.name.trim() !== '' || opt.valuesText.trim() !== '',
      )
      const optionsInput: ProductOptionInput[] = []
      for (const opt of trimmedOptions) {
        const optionName = opt.name.trim()
        const values = parseValues(opt.valuesText)
        if (!optionName) throw new Error(t('Every option needs a name (e.g. Color or Size).'))
        if (values.length === 0) {
          throw new Error(t('Add at least one comma-separated value for option “{name}”.', { name: optionName }))
        }
        optionsInput.push({ key: opt.key, name: optionName, values })
      }

      const variantsInput: ProductVariantInput[] = []
      if (optionsInput.length === 0) {
        const draft = simpleDraft()
        const sku = draft.sku.trim()
        if (!sku) throw new Error(t('SKU is required.'))
        const priceCents = parseMoneyToCents(draft.price)
        if (priceCents === null) {
          throw new Error(t('Enter a valid price with up to 2 decimal places.'))
        }
        const stockQty = Number(draft.stock)
        if (draft.stock.trim() === '' || !Number.isInteger(stockQty) || stockQty < 0) {
          throw new Error(
            product
              ? t('Stock must be a whole number of zero or more.')
              : t('Opening stock must be a whole number of zero or more.'),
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
          throw new Error(t('Add at least one variant combination.'))
        }
        const seenSkus = new Set<string>()
        for (const combo of activeCombos) {
          const draft = draftForCombo(combo)
          const sku = draft.sku.trim()
          if (!sku) throw new Error(t('SKU is required for {label}.', { label: combo.label }))
          const skuKey = sku.toLowerCase()
          if (seenSkus.has(skuKey)) {
            throw new Error(t('SKU “{sku}” is used by more than one variant.', { sku }))
          }
          seenSkus.add(skuKey)
          const priceCents = parseMoneyToCents(draft.price)
          if (priceCents === null) {
            throw new Error(t('Enter a valid price for {label}.', { label: combo.label }))
          }
          const stockQty = Number(draft.stock)
          if (draft.stock.trim() === '' || !Number.isInteger(stockQty) || stockQty < 0) {
            throw new Error(
              product
                ? t('Stock for {label} must be a whole number of zero or more.', { label: combo.label })
                : t('Opening stock for {label} must be a whole number of zero or more.', { label: combo.label }),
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
      void queryClient.invalidateQueries({ queryKey: ['inventory'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
      toast({
        title: product ? t('Product updated') : t('Product added'),
        description:
          saved.variants.length === 1 ? (
            <RichText
              template={t('{name} ({sku}) has been saved.')}
              params={{ name: saved.name, sku: saved.variants[0].sku }}
              auto={['name']}
              ltr={['sku']}
            />
          ) : (
            <RichText
              template={t('{name} with {count} variants has been saved.')}
              params={{ name: saved.name, count: saved.variants.length }}
              auto={['name']}
            />
          ),
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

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
          <DialogTitle>{product ? t('Edit product') : t('Add product')}</DialogTitle>
          <DialogDescription>
            {product
              ? t('Update catalog details, options, variants and stock. Stock changes are logged in the stock history.')
              : t('Create a simple product, or define up to three options and let variants generate automatically.')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMessage && (
            <div className="rounded-[10px] border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Product name')} htmlFor="product-name">
              <Input
                id="product-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('e.g. Cotton T-Shirt')}
                maxLength={255}
                autoFocus
                dir="auto"
              />
            </Field>
            <div className="flex items-end pb-1">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 rounded-[6px] border-input accent-[var(--primary)]"
                />
                {t('Product is active and available for sale')}
              </label>
            </div>
          </div>
          <Field label={t('Description')} htmlFor="product-description" hint={t('Optional details shown in the catalog.')}>
            <Textarea
              id="product-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('Short description…')}
              rows={2}
              dir="auto"
            />
          </Field>

          <section className="space-y-3 rounded-[10px] border border-border bg-muted/20 p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{t('Options and variants')}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t('Add up to 3 options. Enter values comma-separated and every combination generates below. Leave empty for a simple single-SKU product.')}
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
                {t('Add option')}
              </Button>
            </div>

            {optionDrafts.length > 0 && (
              <div className="space-y-2">
                {optionDrafts.map((opt, index) => (
                  <div
                    key={opt.key}
                    className="grid gap-2 rounded-[8px] border border-border bg-card/70 p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)_auto]"
                  >
                    <Input
                      value={opt.name}
                      aria-label={t('Option {count} name', { count: index + 1 })}
                      placeholder={t('Option name, e.g. Color')}
                      maxLength={100}
                      dir="auto"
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
                      aria-label={t('Option {count} values', { count: index + 1 })}
                      placeholder={t('Values, comma separated: Red, Blue')}
                      dir="auto"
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
                        title={t('Move option up')}
                        aria-label={t('Move option {count} up', { count: index + 1 })}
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
                        title={t('Move option down')}
                        aria-label={t('Move option {count} down', { count: index + 1 })}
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
                        title={t('Remove option')}
                        aria-label={t('Remove option {count}', { count: index + 1 })}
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
            <section className="space-y-3 rounded-[10px] border border-border bg-card/70 p-3.5">
              <p className="text-sm font-medium">{t('Product details')}</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t('SKU')} htmlFor="product-sku" hint={t('Unique code used to identify the product.')}>
                  <Input
                    id="product-sku"
                    value={simple.sku}
                    onChange={(e) => patchSimpleDraft({ sku: e.target.value })}
                    placeholder={t('e.g. WIDGET-001')}
                    maxLength={100}
                    dir="ltr"
                  />
                </Field>
                <Field label={t('Price ({currency})', { currency })} htmlFor="product-price" hint={t('Up to 2 decimal places.')}>
                  <Input
                    id="product-price"
                    value={simple.price}
                    onChange={(e) => patchSimpleDraft({ price: e.target.value })}
                    placeholder="0.00"
                    inputMode="decimal"
                    dir="ltr"
                  />
                </Field>
                <Field
                  label={isEditing ? t('Stock') : t('Opening stock')}
                  htmlFor="product-stock"
                  hint={isEditing ? t('New absolute quantity. Changes are logged in stock history.') : t('Whole units available now.')}
                >
                  <Input
                    id="product-stock"
                    value={simple.stock}
                    onChange={(e) => patchSimpleDraft({ stock: e.target.value })}
                    inputMode="numeric"
                    placeholder="0"
                    dir="ltr"
                  />
                </Field>
              </div>
            </section>
          ) : (
            <section className="space-y-3 rounded-[10px] border border-border bg-card/70 p-3.5">
              <div>
                <p className="text-sm font-medium">{t('Variants')}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {combinations.length === 1
                    ? t('{count} combination generated.', { count: combinations.length })
                    : t('{count} combinations generated.', { count: combinations.length })}
                  {' '}
                  {t('Editing SKUs, prices and stock is per variant. Stock changes are logged. Removing a combination keeps it on past orders and archives sold variants.')}
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={t('Base SKU')}
                  htmlFor="variant-base-sku"
                  hint={t('Used to suggest variant SKUs until you edit a row.')}
                >
                  <Input
                    id="variant-base-sku"
                    value={baseSku}
                    onChange={(e) => {
                      setBaseSku(e.target.value)
                      setLocalError('')
                    }}
                    placeholder={t('e.g. TS')}
                    maxLength={60}
                    dir="ltr"
                  />
                </Field>
                <Field
                  label={t('Default price ({currency})', { currency })}
                  htmlFor="variant-base-price"
                  hint={t('Fills new variant rows until you edit their price.')}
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
                    dir="ltr"
                  />
                </Field>
              </div>

              {normalizedOptions.some((opt) => opt.name === '') && (
                <p className="text-xs font-medium text-destructive">{t('Every option needs a name.')}</p>
              )}
              {normalizedOptions.some((opt) => opt.values.length === 0) && (
                <p className="text-xs font-medium text-destructive">
                  {t('Every option needs at least one comma-separated value.')}
                </p>
              )}

              {combinations.length > 0 && (
                <div className="overflow-x-auto rounded-[8px] border border-border bg-card">
                  <div className="min-w-[640px]">
                    <div className="grid grid-cols-[minmax(120px,1.1fr)_minmax(130px,1.2fr)_100px_110px_58px_36px] gap-2 border-b border-border bg-muted/40 px-3 py-2 rtl-reset text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <span>{t('Variant')}</span>
                      <span>{t('SKU')}</span>
                      <span>{t('Price')}</span>
                      <span>{t('Stock')}</span>
                      <span>{t('Active')}</span>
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
                              aria-label={t('SKU for {label}', { label: combo.label })}
                              placeholder="SKU"
                              maxLength={100}
                              className="h-8 font-mono text-xs" dir="ltr"
                            />
                            <Input
                              value={draft.price}
                              onChange={(e) =>
                                patchComboDraft(combo, { price: e.target.value, priceTouched: true })
                              }
                              aria-label={t('Price for {label}', { label: combo.label })}
                              placeholder="0.00"
                              inputMode="decimal"
                              className="h-8"
                              dir="ltr"
                            />
                            <Input
                              value={draft.stock}
                              onChange={(e) => patchComboDraft(combo, { stock: e.target.value })}
                              aria-label={isEditing ? t('Stock for {label}', { label: combo.label }) : t('Opening stock for {label}', { label: combo.label })}
                              inputMode="numeric"
                              className="h-8"
                              dir="ltr"
                            />
                            <label className="flex items-center justify-center">
                              <input
                                type="checkbox"
                                checked={draft.isActive}
                                onChange={(e) =>
                                  patchComboDraft(combo, { isActive: e.target.checked })
                                }
                                aria-label={t('Active for {label}', { label: combo.label })}
                                className="h-4 w-4 rounded-[6px] border-input accent-[var(--primary)]"
                              />
                            </label>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground hover:text-destructive"
                              title={t('Remove variant')}
                              aria-label={t('Remove variant {label}', { label: combo.label })}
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
                        {t('Every combination is removed. Restore some or add values.')}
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
                  {removedCount === 1
                    ? t('Restore {count} removed combination', { count: removedCount })
                    : t('Restore {count} removed combinations', { count: removedCount })}
                </Button>
              )}
            </section>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {product ? t('Save changes') : t('Add product')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PriceSummary({ product, currency }: { product: Product; currency: string }) {
  if (product.variants.length === 0) return <>—</>
  const prices = product.variants.map((variant) => variant.priceCents)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  if (min === max) return <Money cents={min} currency={currency} />
  return (
    <>
      <Money cents={min} currency={currency} /> – <Money cents={max} currency={currency} />
    </>
  )
}

export default function ProductsPage({
  onNavigate,
}: {
  onNavigate?: (page: PageKey) => void
} = {}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'EGP'
  const lowStockThreshold = settings?.lowStockThreshold ?? 5

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [includeInactive, setIncludeInactive] = useState(false)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'name', desc: false }])

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Product | null>(null)
  const [archiving, setArchiving] = useState<Product | null>(null)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())

  const productsQuery = useQuery({
    queryKey: ['products', debouncedSearch, includeInactive],
    queryFn: () => api.listProducts(debouncedSearch, includeInactive),
  })

  const archiveMutation = useMutation({
    mutationFn: (product: Product) => api.archiveProduct(product.id),
    onSuccess: (_data, product) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['inventory'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
      toast({
        title: t('Product archived'),
        description: (
          <RichText
            template={t('{name} was removed from the catalog.')}
            params={{ name: product.name }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Could not archive product'), description: formatUnknownError(error), variant: 'error' })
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
            label={t('Product')}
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
                  aria-label={expanded ? t('Collapse {name}', { name: product.name }) : t('Expand {name}', { name: product.name })}
                  aria-expanded={expanded}
                  className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-border text-muted-foreground transition-colors hover:border-foreground hover:text-foreground"
                >
                  {expanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
              ) : (
                <span className="mt-0.5 h-6 w-6 shrink-0" />
              )}
              <div className="min-w-0">
                <AutoBidi className="truncate font-medium text-foreground">{product.name}</AutoBidi>
                {product.description && (
                  <p dir="auto" className="mt-0.5 truncate text-xs leading-tight text-muted-foreground">{product.description}</p>
                )}
                {product.options.length > 0 && (
                  <p className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                    <Layers className="h-3 w-3" />
                    {product.options.map((option, index) => (
                      <Fragment key={option.name}>
                        {index > 0 && ' · '}
                        <AutoBidi>{option.name}</AutoBidi>
                      </Fragment>
                    ))}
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
            label={t('SKU')}
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => {
          const variants = row.original.variants
          if (variants.length === 1) {
            return <Ltr className="font-mono text-xs font-semibold">{variants[0].sku}</Ltr>
          }
          return (
            <div>
              <span className="block text-sm font-medium">{t('{count} variants', { count: variants.length })}</span>
              <Ltr className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                {variants
                  .slice(0, 2)
                  .map((variant) => variant.sku)
                  .join(', ')}
                {variants.length > 2 ? '…' : ''}
              </Ltr>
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
              label={t('Price')}
              align="right"
              sorted={column.getIsSorted()}
              onClick={column.getToggleSortingHandler()}
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className="whitespace-nowrap text-end font-medium tabular-nums">
            <PriceSummary product={row.original} currency={currency} />
          </div>
        ),
      },
      {
        accessorKey: 'stockQty',
        header: ({ column }) => (
          <SortButton
            label={t('Stock')}
            sorted={column.getIsSorted()}
            onClick={column.getToggleSortingHandler()}
          />
        ),
        cell: ({ row }) => (
          <div className="space-y-1">
            <StockBadge stock={row.original.stockQty} threshold={lowStockThreshold} />
            {row.original.variants.length > 1 && (
              <p className="text-[11px] text-muted-foreground">
                {t('total across {count} variants', { count: row.original.variants.length })}
              </p>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'isActive',
        header: t('Status'),
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">{t('Active')}</Badge>
          ) : (
            <Badge variant="outline">{t('Inactive')}</Badge>
          ),
      },
      {
        id: 'actions',
        header: () => <div className="text-end">{t('Actions')}</div>,
        cell: ({ row }) => {
          const product = row.original
          return (
            <div className="flex items-center justify-end gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                title={t('Edit product')}
                aria-label={t('Edit {name}', { name: product.name })}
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
                title={t('Archive product')}
                aria-label={t('Archive {name}', { name: product.name })}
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
        title={t('Products')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {onNavigate && (
              <Button variant="outline" onClick={() => onNavigate('inventory')}>
                <Boxes className="h-4 w-4" />
                {t('Open inventory')}
              </Button>
            )}
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <Plus className="h-4 w-4" />
              {t('Add product')}
            </Button>
          </div>
        }
      />

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search product, variant or SKU…')}
              className="ps-9"
              dir="auto"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
              className="h-4 w-4 rounded-[6px] border-input accent-[var(--primary)]"
            />
            {t('Show inactive products')}
          </label>
        </div>
        <Button
          variant="outline"
          size="icon"
          title={t('Refresh products')}
          aria-label={t('Refresh products')}
          onClick={() => void productsQuery.refetch()}
        >
          <RefreshCw className={cn('h-4 w-4', productsQuery.isFetching && 'animate-spin')} />
        </Button>
      </div>

      <div className="overflow-hidden rounded-[10px] border border-border bg-card">
        {productsQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : productsQuery.isError ? (
          <ErrorState
            message={formatUnknownError(productsQuery.error)}
            onRetry={() => void productsQuery.refetch()}
          />
        ) : products.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={search ? t('No matching products') : t('No products yet')}
            description={
              search
                ? t('Try a different name, variant or SKU, or include inactive products.')
                : t('Add your first product to start building your catalog and taking orders.')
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
                  {t('Add product')}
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
                              <p className="mono-label flex items-center gap-1.5">
                                <AutoBidi>{product.name}</AutoBidi>
                                <span>· {t('{count} variants', { count: product.variants.length })}</span>
                              </p>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => toggleExpanded(product.id)}
                              >
                                {t('Collapse')}
                              </Button>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                              {product.variants.map((variant) => (
                                <div
                                  key={variant.id}
                                  className="flex items-center justify-between gap-3 border-b border-border/70 px-1 py-2 last:border-b-0"
                                >
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <AutoBidi className="truncate text-sm font-medium">
                                        {variant.label || t('Default')}
                                      </AutoBidi>
                                      {!variant.isActive && <Badge variant="outline">{t('Inactive')}</Badge>}
                                    </div>
                                    <p className="text-[11px] leading-tight text-muted-foreground">
                                      <Ltr className="font-mono">{variant.sku}</Ltr> · <Money cents={variant.priceCents} currency={currency} />
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <StockBadge stock={variant.stockQty} threshold={lowStockThreshold} />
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
      </div>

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

      <AlertDialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Archive product?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {archiving
                ? archiving.variants.length > 1
                  ? t('{name} and its {count} variants will be hidden from the catalog and can no longer be ordered. Existing orders keep their historical snapshots.', { name: archiving.name, count: archiving.variants.length })
                  : t('{name} will be hidden from the catalog and can no longer be ordered. Existing orders keep their historical snapshot.', { name: archiving.name })
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={archiveMutation.isPending}
              onClick={() => {
                if (archiving) archiveMutation.mutate(archiving)
                setArchiving(null)
              }}
            >
              {t('Archive product')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
