import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, FileSpreadsheet, FileUp, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { invalidateOrderData } from '../../lib/invalidate'
import { formatUnknownError, t, useLanguage } from '../../lib/i18n'
import type {
  ShippingImportInspection,
  ShippingImportMapping,
  ShippingImportPreview,
  ShippingImportResult,
  ShippingProvider,
} from '../../lib/types'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { useToast } from '../ui/toast'
import { ShippingImportMappingStep } from './ShippingImportMappingStep'
import { ShippingImportPreviewStep } from './ShippingImportPreviewStep'
import { ShippingImportResultStep } from './ShippingImportResultStep'
import { EMPTY_MAPPING, isStaleImportError, validateMapping, type MappingField } from './shippingImport'

type Stage = 'choose' | 'map' | 'preview' | 'result'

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

  function handleProviderChange(code: string) {
    setProviderCode(code)
    setPreview(null)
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

  function backToMapping() {
    setStage('map')
    setPreview(null)
    setSelectedRows(new Set())
    setPreviewError(null)
    setApplyError(null)
  }

  function importAnother() {
    resetState()
    onOpenChange(true)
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
          <ShippingImportMappingStep
            inspection={inspection}
            mapping={mapping}
            providerCode={providerCode}
            providers={providers}
            language={language}
            mappingError={mappingError}
            previewError={previewError}
            busy={busy}
            previewPending={previewMutation.isPending}
            onChooseFile={() => void chooseFile()}
            onUpdateMappingField={updateMappingField}
            onProviderChange={handleProviderChange}
            onCancel={() => handleOpenChange(false)}
            onPreview={runPreview}
          />
        )}

        {stage === 'preview' && preview && (
          <ShippingImportPreviewStep
            preview={preview}
            currency={currency}
            busy={busy}
            previewPending={previewMutation.isPending}
            applyPending={applyMutation.isPending}
            previewError={previewError}
            applyError={applyError}
            readyRows={readyRows}
            selectedRows={selectedRows}
            selectedReadyCount={selectedReadyCount}
            allReadySelected={allReadySelected}
            onBackToMapping={backToMapping}
            onRefreshPreview={runPreview}
            onToggleRow={toggleRow}
            onToggleAllReady={toggleAllReady}
            onCancel={() => handleOpenChange(false)}
            onApply={applyImport}
          />
        )}

        {stage === 'result' && result && (
          <ShippingImportResultStep
            result={result}
            onImportAnother={importAnother}
            onClose={() => handleOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
