import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileUp,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../../lib/i18n'
import { paymentStatusLabel, shipmentEventLabel } from '../../lib/payment'
import type {
  ShippingImportInspection,
  ShippingImportMapping,
  ShippingImportPreview,
  ShippingImportResult,
  ShippingImportRow,
  ShippingImportRowState,
  ShippingProvider,
} from '../../lib/types'
import { cn, formatDateTime, shortId } from '../../lib/utils'
import { AutoBidi, Ltr, Money } from '../Bidi'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Label } from '../ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { useToast } from '../ui/toast'

type Stage = 'choose' | 'map' | 'preview' | 'result'

type MappingField =
  | 'orderIdColumn'
  | 'trackingColumn'
  | 'statusColumn'
  | 'occurredAtColumn'
  | 'actualCostColumn'
  | 'codCollectedColumn'
  | 'codSettledColumn'
  | 'noteColumn'

const EMPTY_MAPPING: ShippingImportMapping = {
  orderIdColumn: null,
  trackingColumn: null,
  statusColumn: null,
  occurredAtColumn: null,
  actualCostColumn: null,
  codCollectedColumn: null,
  codSettledColumn: null,
  noteColumn: null,
}

const MAPPING_FIELDS: Array<{
  key: MappingField
  label: string
  update?: boolean
}> = [
  { key: 'orderIdColumn', label: 'Order ID' },
  { key: 'trackingColumn', label: 'Tracking number' },
  { key: 'statusColumn', label: 'Carrier status', update: true },
  { key: 'occurredAtColumn', label: 'Occurred at' },
  { key: 'actualCostColumn', label: 'Actual carrier cost', update: true },
  { key: 'codCollectedColumn', label: 'COD collected', update: true },
  { key: 'codSettledColumn', label: 'COD settled', update: true },
  { key: 'noteColumn', label: 'Note', update: true },
]

const ERROR_MESSAGES: Record<string, string> = {
  order_not_found: 'Order not found',
  tracking_not_found: 'Tracking number not found',
  ambiguous_tracking: 'Tracking number matches multiple orders',
  order_tracking_mismatch: 'Order ID and tracking number refer to different orders',
  shipment_not_resolved: 'Resolve shipping before importing updates',
  provider_mismatch: 'Order belongs to a different carrier',
  duplicate_row: 'Duplicate row',
  duplicate_order_conflict: 'Conflicting rows for the same order',
  invalid_status: 'Unsupported carrier status',
  status_not_allowed: 'Status change is not allowed for the current order',
  invalid_date: 'Invalid date',
  invalid_money: 'Invalid amount',
  invalid_boolean: 'Invalid yes/no value',
  invalid_tracking: 'Invalid tracking number',
  not_cod_order: 'Order is not cash on delivery',
  cod_amount_mismatch: 'COD amount does not match the order total',
  cod_not_delivered: 'Deliver the order before collecting or settling COD',
  tracking_mismatch: 'Tracking number does not match the order',
  conflicting_terminal_state: 'Order is in a terminal state that cannot be changed',
  invalid_mapping: 'Invalid column mapping',
  invalid_row: 'Invalid row',
  invalid_import: 'Invalid import file or mapping',
  file_too_large: 'File is too large',
  too_many_rows: 'Too many rows',
  malformed_file: 'Malformed file',
}

const ACTION_MESSAGES: Record<string, string> = {
  set_tracking: 'Set tracking number',
  set_actual_cost: 'Update actual carrier cost',
  record_event: 'Record shipment event',
  mark_delivered: 'Mark delivered',
  collect_cod: 'Record COD collected',
  settle_cod: 'Mark COD settled',
  mark_returned: 'Mark returned and restore stock',
  add_note: 'Attach import note',
}

function validateMapping(
  mapping: ShippingImportMapping,
  columnCount: number,
): string | null {
  const seen = new Set<number>()
  let hasUpdate = false
  for (const field of MAPPING_FIELDS) {
    const value = mapping[field.key]
    if (value === null || value === undefined) continue
    if (!Number.isInteger(value) || value < 0 || value >= columnCount) {
      return 'A mapped column is outside the detected report columns.'
    }
    if (seen.has(value)) {
      return 'Each column can only be mapped once.'
    }
    seen.add(value)
    if (field.update) hasUpdate = true
  }
  if (mapping.orderIdColumn === null && mapping.trackingColumn === null) {
    return 'Map an order ID or tracking column.'
  }
  if (!hasUpdate) {
    return 'Map at least one update column.'
  }
  return null
}

function errorMessageForCode(code?: string): string | null {
  if (!code) return null
  const key = ERROR_MESSAGES[code]
  return key ? t(key) : code
}

function actionLabel(action: string): string {
  const key = ACTION_MESSAGES[action]
  return key ? t(key) : action
}

function outcomeBadge(outcome: string) {
  if (outcome === 'ready' || outcome === 'applied') {
    return <Badge variant="success">{t(outcome === 'ready' ? 'Ready' : 'Applied')}</Badge>
  }
  if (outcome === 'unchanged') {
    return <Badge variant="muted">{t('Unchanged')}</Badge>
  }
  if (outcome === 'skipped') {
    return <Badge variant="warning">{t('Skipped')}</Badge>
  }
  return <Badge variant="destructive">{t('Error')}</Badge>
}

function isStaleImportError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    message.includes('IMPORT_PREVIEW_STALE') ||
    message.toLowerCase().includes('preview is stale')
  )
}

function formatCost(state: ShippingImportRowState, currency: string) {
  if (state.actualCostCents === null || state.actualCostCents === undefined) {
    return <span className="text-muted-foreground">—</span>
  }
  return <Money cents={state.actualCostCents} currency={currency} />
}

function StateChange({
  before,
  after,
  render,
}: {
  before: string
  after: string
  render: (value: string) => React.ReactNode
}) {
  const changed = Boolean(after) && after !== before
  if (!changed) return <>{before ? render(before) : <span className="text-muted-foreground">—</span>}</>
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
      <span className="opacity-70">{render(before)}</span>
      <span className="text-muted-foreground" aria-hidden="true">
        →
      </span>
      {render(after)}
    </span>
  )
}

function costChange(row: ShippingImportRow, currency: string) {
  const before = row.before.actualCostCents
  const after = row.after.actualCostCents
  const same =
    (before === null || before === undefined) && (after === null || after === undefined)
      ? true
      : before === after
  if (same) return formatCost(row.before, currency)
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
      <span className="opacity-70">{formatCost(row.before, currency)}</span>
      <span className="text-muted-foreground" aria-hidden="true">
        →
      </span>
      {formatCost(row.after, currency)}
    </span>
  )
}

function trackingChange(row: ShippingImportRow) {
  const before = row.before.trackingNumber
  const after = row.after.trackingNumber || before
  if (!after) return <span className="text-muted-foreground">—</span>
  if (before && after !== before) {
    return (
      <span className="inline-flex flex-col gap-0.5">
        <Ltr className="font-mono text-[11px] text-muted-foreground line-through">{before}</Ltr>
        <Ltr className="font-mono text-[11px]">{after}</Ltr>
      </span>
    )
  }
  return <Ltr className="font-mono text-[11px]">{after}</Ltr>
}

export function ShippingImportDialog({
  open,
  onOpenChange,
  currency,
  onApplied,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  currency: string
  onApplied?: () => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { language } = useLanguage()
  const [stage, setStage] = useState<Stage>('choose')
  const [filePath, setFilePath] = useState('')
  const [inspection, setInspection] = useState<ShippingImportInspection | null>(null)
  const [mapping, setMapping] = useState<ShippingImportMapping>(EMPTY_MAPPING)
  const [providerCode, setProviderCode] = useState('')
  const [preview, setPreview] = useState<ShippingImportPreview | null>(null)
  const [selectedRows, setSelectedRows] = useState<Set<number>>(() => new Set())
  const [result, setResult] = useState<ShippingImportResult | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [choosingFile, setChoosingFile] = useState(false)

  const providersQuery = useQuery({
    queryKey: ['shipping-providers'],
    queryFn: () =>
      typeof api.listShippingProviders === 'function'
        ? api.listShippingProviders()
        : Promise.resolve([] as ShippingProvider[]),
    enabled: open,
    staleTime: 30_000,
  })
  const providers = useMemo(
    () => (providersQuery.data ?? []).filter((provider) => provider.isActive),
    [providersQuery.data],
  )

  function resetState() {
    setStage('choose')
    setFilePath('')
    setInspection(null)
    setMapping(EMPTY_MAPPING)
    setProviderCode('')
    setPreview(null)
    setSelectedRows(new Set())
    setResult(null)
    setFileError(null)
    setPreviewError(null)
    setApplyError(null)
    setChoosingFile(false)
  }

  useEffect(() => {
    if (!open) resetState()
  }, [open])

  const mappingError = useMemo(() => {
    if (!inspection) return null
    return validateMapping(mapping, inspection.columns.length)
  }, [inspection, mapping])

  const previewMutation = useMutation({
    mutationFn: (inputMapping: ShippingImportMapping) =>
      api.previewShippingReconciliation({
        filePath,
        mapping: inputMapping,
        options: { providerCode },
      }),
    onSuccess: (data) => {
      setPreview(data)
      setPreviewError(null)
      setApplyError(null)
      setSelectedRows(
        new Set(
          data.rows
            .filter((row) => row.outcome === 'ready')
            .map((row) => row.rowNumber),
        ),
      )
      setStage('preview')
    },
    onError: (error) => {
      setPreviewError(formatUnknownError(error))
    },
  })

  const applyMutation = useMutation({
    mutationFn: (input: {
      mapping: ShippingImportMapping
      previewDigest: string
      selectedRows: number[]
    }) =>
      api.applyShippingReconciliation({
        filePath,
        mapping: input.mapping,
        options: { providerCode },
        previewDigest: input.previewDigest,
        selectedRows: input.selectedRows,
      }),
    onSuccess: (data) => {
      setResult(data)
      setApplyError(null)
      setStage('result')
      invalidateOrderData(queryClient)
      onApplied?.()
      toast({
        title: t('Courier report applied'),
        description:
          data.applied === 1
            ? t('1 row applied')
            : t('{count} rows applied', { count: data.applied }),
        variant: 'success',
      })
    },
    onError: (error) => {
      if (isStaleImportError(error)) {
        setApplyError(null)
        toast({
          title: t('Preview was stale'),
          description: t(
            'Order data changed after preview. The preview was refreshed; review it and apply again.',
          ),
          variant: 'error',
        })
        previewMutation.mutate(mapping)
        return
      }
      const message = formatUnknownError(error)
      setApplyError(message)
      toast({
        title: t('Could not apply import'),
        description: message,
        variant: 'error',
      })
    },
  })

  async function chooseFile() {
    setFileError(null)
    setChoosingFile(true)
    try {
      const selected = await api.selectShippingReconciliationFile(language)
      if (!selected) return
      const inspected = await api.inspectShippingReconciliation(selected)
      setFilePath(selected)
      setInspection(inspected)
      setMapping(inspected.suggestedMapping)
      setPreview(null)
      setSelectedRows(new Set())
      setResult(null)
      setPreviewError(null)
      setApplyError(null)
      setStage('map')
    } catch (error) {
      setFileError(formatUnknownError(error))
    } finally {
      setChoosingFile(false)
    }
  }

  function updateMappingField(field: MappingField, raw: string) {
    const value = raw === '' ? null : Number(raw)
    setMapping((current) => ({ ...current, [field]: value }))
    setPreview(null)
    setPreviewError(null)
    setSelectedRows(new Set())
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetState()
    onOpenChange(next)
  }

  const readyRows = useMemo(
    () => (preview?.rows ?? []).filter((row) => row.outcome === 'ready'),
    [preview],
  )
  const selectedReadyCount = readyRows.filter((row) => selectedRows.has(row.rowNumber)).length
  const allReadySelected =
    readyRows.length > 0 && readyRows.every((row) => selectedRows.has(row.rowNumber))

  function toggleRow(rowNumber: number, checked: boolean) {
    setSelectedRows((current) => {
      const next = new Set(current)
      if (checked) next.add(rowNumber)
      else next.delete(rowNumber)
      return next
    })
  }

  function toggleAllReady(checked: boolean) {
    setSelectedRows(
      checked ? new Set(readyRows.map((row) => row.rowNumber)) : new Set(),
    )
  }

  function runPreview() {
    if (mappingError) return
    setPreviewError(null)
    setApplyError(null)
    previewMutation.mutate(mapping)
  }

  function applyImport() {
    if (!preview || selectedReadyCount === 0) return
    setApplyError(null)
    applyMutation.mutate({
      mapping,
      previewDigest: preview.previewDigest,
      selectedRows: Array.from(selectedRows).sort((a, b) => a - b),
    })
  }

  const busy =
    choosingFile || previewMutation.isPending || applyMutation.isPending

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t('Import courier report')}</DialogTitle>
          <DialogDescription>
            {t(
              'Reconcile a courier CSV or Excel report. Preview every row before applying updates to orders.',
            )}
          </DialogDescription>
        </DialogHeader>

        {stage === 'choose' && (
          <div className="flex flex-col gap-4">
            <div className="rounded-[10px] border border-dashed border-border bg-muted/30 px-5 py-8 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-[8px] border border-border bg-card text-muted-foreground">
                {choosingFile ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <FileUp className="h-5 w-5" />
                )}
              </div>
              <p className="text-sm font-semibold text-foreground">
                {t('Choose a courier reconciliation report')}
              </p>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
                {t('CSV and Excel (.xlsx) files up to 10 MB and 5,000 rows are supported.')}
              </p>
              <Button
                type="button"
                className="mt-4"
                disabled={busy}
                onClick={() => void chooseFile()}
              >
                {choosingFile ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-4 w-4" />
                )}
                {t('Choose report file')}
              </Button>
            </div>
            {fileError && (
              <div className="flex items-start gap-2 rounded-[8px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="break-words">{fileError}</span>
              </div>
            )}
          </div>
        )}

        {stage === 'map' && inspection && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-muted/40 px-3 py-2 text-sm">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <Ltr className="truncate">{inspection.fileName}</Ltr>
                </span>
                <Badge variant="outline">{inspection.format.toUpperCase()}</Badge>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t('{count} rows', { count: inspection.rowCount })}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t('{count} columns', { count: inspection.columns.length })}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void chooseFile()}
              >
                {t('Change file')}
              </Button>
            </div>

            {inspection.previouslyImported && (
              <div className="flex items-start gap-2 rounded-[8px] border border-warning/25 bg-warning-soft px-3 py-2 text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-0.5">
                  <p className="font-medium">{t('This report was imported before')}</p>
                  <p className="text-xs opacity-90">
                    {t('Last applied {date} · {count} rows applied', {
                      date: formatDateTime(inspection.previouslyImported.appliedAt),
                      count: inspection.previouslyImported.appliedCount,
                    })}
                  </p>
                  <p className="text-xs opacity-90">
                    <Ltr>{inspection.previouslyImported.fileName}</Ltr>
                    {' · '}
                    <Ltr>#{shortId(inspection.previouslyImported.id)}</Ltr>
                  </p>
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {MAPPING_FIELDS.map((field) => {
                const value = mapping[field.key]
                return (
                  <div key={field.key} className="flex flex-col gap-1.5">
                    <Label htmlFor={`import-map-${field.key}`}>{t(field.label)}</Label>
                    <select
                      id={`import-map-${field.key}`}
                      value={value === null || value === undefined ? '' : String(value)}
                      onChange={(event) => updateMappingField(field.key, event.target.value)}
                      className="flex h-10 w-full rounded-[8px] border border-input bg-card px-3 py-1 text-sm text-foreground transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
                    >
                      <option value="">{t('Not mapped')}</option>
                      {inspection.columns.map((column, index) => (
                        <option key={`${field.key}-${index}`} value={String(index)}>
                          {index + 1}. {column || t('Column {number}', { number: index + 1 })}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              })}
            </div>

            <div className="grid gap-1.5 sm:max-w-xs">
              <Label htmlFor="import-provider-filter">{t('Carrier filter (optional)')}</Label>
              <select
                id="import-provider-filter"
                value={providerCode}
                onChange={(event) => {
                  setProviderCode(event.target.value)
                  setPreview(null)
                  setSelectedRows(new Set())
                }}
                className="flex h-10 w-full rounded-[8px] border border-input bg-card px-3 py-1 text-sm text-foreground transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
              >
                <option value="">{t('Any carrier')}</option>
                {providers.map((provider) => (
                  <option key={provider.code} value={provider.code}>
                    {language === 'ar' ? provider.nameAr || provider.nameEn : provider.nameEn}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {t('When set, rows for orders shipped with another carrier are rejected.')}
              </p>
            </div>

            {mappingError && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" />
                {t(mappingError)}
              </p>
            )}

            {inspection.columns.length > 0 && (
              <div className="overflow-hidden rounded-[8px] border border-border">
                <div className="border-b border-border bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
                  {t('Sample rows')}
                </div>
                <div className="max-h-48 overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="w-12">{t('Row')}</TableHead>
                        {inspection.columns.map((column, index) => (
                          <TableHead key={`${column}-${index}`}>
                            <AutoBidi>{column || t('Column {number}', { number: index + 1 })}</AutoBidi>
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {inspection.sampleRows.slice(0, 5).map((row, rowIndex) => (
                        <TableRow key={rowIndex}>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {rowIndex + 2}
                          </TableCell>
                          {inspection.columns.map((_, columnIndex) => (
                            <TableCell key={columnIndex} className="max-w-[220px] truncate text-xs">
                              <AutoBidi>{row[columnIndex] ?? ''}</AutoBidi>
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            {previewError && (
              <div className="flex items-start gap-2 rounded-[8px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="break-words">{previewError}</span>
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => handleOpenChange(false)}
              >
                {t('Cancel')}
              </Button>
              <Button
                type="button"
                disabled={Boolean(mappingError) || busy}
                onClick={runPreview}
              >
                {previewMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                {t('Preview')}
              </Button>
            </DialogFooter>
          </div>
        )}

        {stage === 'preview' && preview && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-muted/40 px-3 py-2 text-sm">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <Ltr className="truncate">{preview.fileName}</Ltr>
                </span>
                <Badge variant="outline">{preview.format.toUpperCase()}</Badge>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t('{count} rows', { count: preview.rowCount })}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setStage('map')
                  setPreview(null)
                  setSelectedRows(new Set())
                  setPreviewError(null)
                  setApplyError(null)
                }}
              >
                {t('Back to mapping')}
              </Button>
            </div>

            {preview.previouslyImported && (
              <div className="flex items-start gap-2 rounded-[8px] border border-warning/25 bg-warning-soft px-3 py-2 text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-0.5">
                  <p className="font-medium">{t('This report was imported before')}</p>
                  <p className="text-xs opacity-90">
                    {t('Last applied {date} · {count} rows applied', {
                      date: formatDateTime(preview.previouslyImported.appliedAt),
                      count: preview.previouslyImported.appliedCount,
                    })}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-[8px] border border-success/25 bg-success-soft px-3 py-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-success">
                  {t('Ready to apply')}
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                  {preview.summary.ready}
                </p>
              </div>
              <div className="rounded-[8px] border border-border bg-muted/50 px-3 py-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t('Unchanged')}
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                  {preview.summary.unchanged}
                </p>
              </div>
              <div className="rounded-[8px] border border-destructive/25 bg-destructive-soft px-3 py-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-destructive">
                  {t('Errors')}
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                  {preview.summary.errors}
                </p>
              </div>
            </div>

            {previewError && (
              <div className="flex flex-col gap-2 rounded-[8px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
                <span className="flex items-start gap-2 break-words">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {previewError}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={runPreview}
                >
                  {t('Refresh preview')}
                </Button>
              </div>
            )}

            {applyError && (
              <div className="flex items-start gap-2 rounded-[8px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="break-words">{applyError}</span>
              </div>
            )}

            <div className="overflow-hidden rounded-[8px] border border-border">
              <div className="max-h-[45vh] overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-10">
                        {readyRows.length > 0 && (
                          <input
                            type="checkbox"
                            aria-label={t('Select all ready rows')}
                            checked={allReadySelected}
                            disabled={busy}
                            onChange={(event) => toggleAllReady(event.target.checked)}
                            className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
                          />
                        )}
                      </TableHead>
                      <TableHead className="w-12">{t('Row')}</TableHead>
                      <TableHead>{t('Order')}</TableHead>
                      <TableHead>{t('Tracking')}</TableHead>
                      <TableHead>{t('Status')}</TableHead>
                      <TableHead className="text-end">{t('Carrier cost')}</TableHead>
                      <TableHead>{t('COD')}</TableHead>
                      <TableHead>{t('Outcome')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.rows.map((row) => {
                      const selectable = row.outcome === 'ready'
                      const codeMessage = errorMessageForCode(row.errorCode)
                      return (
                        <TableRow key={row.rowNumber}>
                          <TableCell>
                            <input
                              type="checkbox"
                              aria-label={t('Select row {row}', { row: row.rowNumber })}
                              checked={selectable && selectedRows.has(row.rowNumber)}
                              disabled={!selectable || busy}
                              onChange={(event) =>
                                toggleRow(row.rowNumber, event.target.checked)
                              }
                              className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary disabled:cursor-not-allowed"
                            />
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {row.rowNumber}
                          </TableCell>
                          <TableCell>
                            {row.orderId ? (
                              <Ltr
                                className="font-mono text-xs font-semibold"
                                title={row.orderId}
                              >
                                #{shortId(row.orderId)}
                              </Ltr>
                            ) : (
                              <span className="font-mono text-xs text-muted-foreground">
                                {row.reference || '—'}
                              </span>
                            )}
                            {row.customerName && (
                              <p className="mt-0.5 text-xs text-muted-foreground">
                                <AutoBidi>{row.customerName}</AutoBidi>
                              </p>
                            )}
                            {row.note && (
                              <p className="mt-0.5 max-w-[180px] truncate text-[11px] text-muted-foreground" title={row.note}>
                                <AutoBidi>{row.note}</AutoBidi>
                              </p>
                            )}
                          </TableCell>
                          <TableCell>{trackingChange(row)}</TableCell>
                          <TableCell className="text-xs">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StateChange
                                before={row.before.status}
                                after={row.after.status}
                                render={(value) => <span>{value}</span>}
                              />
                              {row.after.eventStatus && row.after.eventStatus !== row.after.status && (
                                <Badge variant="outline">
                                  {shipmentEventLabel(row.after.eventStatus)}
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-end text-xs">
                            {costChange(row, currency)}
                          </TableCell>
                          <TableCell className="text-xs">
                            <StateChange
                              before={row.before.paymentStatus}
                              after={row.after.paymentStatus}
                              render={(value) => <span>{paymentStatusLabel(value)}</span>}
                            />
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="flex flex-col items-start gap-1">
                              {outcomeBadge(row.outcome)}
                              {row.outcome === 'error' ? (
                                <>
                                  <span className="font-medium text-destructive">
                                    {codeMessage ?? t('Error')}
                                  </span>
                                  {row.detail && (
                                    <span
                                      className="max-w-[180px] text-[11px] leading-snug text-muted-foreground"
                                      title={row.detail}
                                    >
                                      {row.detail}
                                    </span>
                                  )}
                                </>
                              ) : row.actions.length > 0 ? (
                                <span className="max-w-[180px] text-[11px] leading-snug text-muted-foreground">
                                  {row.actions.map(actionLabel).join(' · ')}
                                </span>
                              ) : (
                                <span className="text-[11px] text-muted-foreground">
                                  {t('No changes needed')}
                                </span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>

            <DialogFooter className="items-stretch sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>
                  {readyRows.length === 1
                    ? t('1 row is ready to apply')
                    : t('{count} rows are ready to apply', { count: readyRows.length })}
                </span>
                {readyRows.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      toggleAllReady(!(selectedRows.size === readyRows.length))
                    }
                  >
                    {selectedReadyCount === readyRows.length
                      ? t('Clear selection')
                      : t('Select all ready rows')}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => handleOpenChange(false)}
                >
                  {t('Cancel')}
                </Button>
                <Button
                  type="button"
                  disabled={selectedReadyCount === 0 || busy || Boolean(previewError)}
                  onClick={applyImport}
                >
                  {applyMutation.isPending || previewMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  {previewMutation.isPending
                    ? t('Refreshing preview…')
                    : selectedReadyCount === 1
                      ? t('Apply 1 row')
                      : t('Apply {count} rows', { count: selectedReadyCount })}
                </Button>
              </div>
            </DialogFooter>
          </div>
        )}

        {stage === 'result' && result && (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3 rounded-[10px] border border-success/25 bg-success-soft px-4 py-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {t('Courier report applied')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('Batch reference')}:{' '}
                  <Ltr className="font-mono" title={result.batchId}>
                    {result.batchId}
                  </Ltr>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: t('Applied'), value: result.applied },
                { label: t('Unchanged'), value: result.unchanged },
                { label: t('Skipped'), value: result.skipped },
                { label: t('Errors'), value: result.errors },
              ].map((entry) => (
                <div
                  key={entry.label}
                  className="rounded-[8px] border border-border bg-muted/40 px-3 py-2"
                >
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {entry.label}
                  </p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                    {entry.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="overflow-hidden rounded-[8px] border border-border">
              <div className="max-h-[40vh] overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-12">{t('Row')}</TableHead>
                      <TableHead>{t('Order')}</TableHead>
                      <TableHead>{t('Outcome')}</TableHead>
                      <TableHead>{t('Details')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.rows.map((row) => {
                      const codeMessage = errorMessageForCode(row.errorCode)
                      return (
                        <TableRow key={row.rowNumber}>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {row.rowNumber}
                          </TableCell>
                          <TableCell>
                            {row.orderId ? (
                              <Ltr
                                className="font-mono text-xs font-semibold"
                                title={row.orderId}
                              >
                                #{shortId(row.orderId)}
                              </Ltr>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell>{outcomeBadge(row.outcome)}</TableCell>
                          <TableCell className="text-xs">
                            {row.outcome === 'error' ? (
                              <div className="flex flex-col gap-0.5">
                                <span className="font-medium text-destructive">
                                  {codeMessage ?? t('Error')}
                                </span>
                                {row.detail && (
                                  <span className="text-[11px] text-muted-foreground">
                                    {row.detail}
                                  </span>
                                )}
                              </div>
                            ) : row.actions.length > 0 ? (
                              <span className="text-muted-foreground">
                                {row.actions.map(actionLabel).join(' · ')}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">
                                {row.outcome === 'skipped'
                                  ? t('Not selected for import')
                                  : t('No changes needed')}
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>

            <DialogFooter className="sm:justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  resetState()
                  onOpenChange(true)
                }}
              >
                {t('Import another report')}
              </Button>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                {t('Close')}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
