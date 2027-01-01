import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { t } from '../../lib/i18n'
import { paymentStatusLabel, shipmentEventLabel } from '../../lib/payment'
import type {
  ShippingImportPreview,
  ShippingImportRow,
  ShippingImportRowState,
} from '../../lib/types'
import { shortId } from '../../lib/utils'
import { AutoBidi, Ltr, Money } from '../Bidi'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { actionLabel, errorMessageForCode } from './shippingImport'
import { ImportNotice, OutcomeBadge } from './ShippingImportUi'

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

export function ShippingImportPreviewStep({
  preview,
  currency,
  busy,
  previewPending,
  applyPending,
  previewError,
  applyError,
  readyRows,
  selectedRows,
  selectedReadyCount,
  allReadySelected,
  onBackToMapping,
  onRefreshPreview,
  onToggleRow,
  onToggleAllReady,
  onCancel,
  onApply,
}: {
  preview: ShippingImportPreview
  currency: string
  busy: boolean
  previewPending: boolean
  applyPending: boolean
  previewError: string | null
  applyError: string | null
  readyRows: ShippingImportRow[]
  selectedRows: Set<number>
  selectedReadyCount: number
  allReadySelected: boolean
  onBackToMapping: () => void
  onRefreshPreview: () => void
  onToggleRow: (rowNumber: number, checked: boolean) => void
  onToggleAllReady: (checked: boolean) => void
  onCancel: () => void
  onApply: () => void
}) {
  return (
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
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onBackToMapping}>
          {t('Back to mapping')}
        </Button>
      </div>

      {preview.previouslyImported && <ImportNotice batch={preview.previouslyImported} />}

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
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRefreshPreview}>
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
                      onChange={(event) => onToggleAllReady(event.target.checked)}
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
                        onChange={(event) => onToggleRow(row.rowNumber, event.target.checked)}
                        className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary disabled:cursor-not-allowed"
                      />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {row.rowNumber}
                    </TableCell>
                    <TableCell>
                      {row.orderId ? (
                        <Ltr className="font-mono text-xs font-semibold" title={row.orderId}>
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
                        <p
                          className="mt-0.5 max-w-[180px] truncate text-[11px] text-muted-foreground"
                          title={row.note}
                        >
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
                        <OutcomeBadge outcome={row.outcome} />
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
              onClick={() => onToggleAllReady(!(selectedRows.size === readyRows.length))}
            >
              {selectedReadyCount === readyRows.length
                ? t('Clear selection')
                : t('Select all ready rows')}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <Button
            type="button"
            disabled={selectedReadyCount === 0 || busy || Boolean(previewError)}
            onClick={onApply}
          >
            {applyPending || previewPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            {previewPending
              ? t('Refreshing preview…')
              : selectedReadyCount === 1
                ? t('Apply 1 row')
                : t('Apply {count} rows', { count: selectedReadyCount })}
          </Button>
        </div>
      </DialogFooter>
    </div>
  )
}
