import { CheckCircle2 } from 'lucide-react'
import { t } from '../../lib/i18n'
import type { ShippingImportResult } from '../../lib/types'
import { shortId } from '../../lib/utils'
import { Ltr } from '../Bidi'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { actionLabel, errorMessageForCode } from './shippingImport'
import { OutcomeBadge } from './ShippingImportUi'

export function ShippingImportResultStep({
  result,
  onImportAnother,
  onClose,
}: {
  result: ShippingImportResult
  onImportAnother: () => void
  onClose: () => void
}) {
  return (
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
                        <Ltr className="font-mono text-xs font-semibold" title={row.orderId}>
                          #{shortId(row.orderId)}
                        </Ltr>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <OutcomeBadge outcome={row.outcome} />
                    </TableCell>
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
        <Button type="button" variant="outline" onClick={onImportAnother}>
          {t('Import another report')}
        </Button>
        <Button type="button" onClick={onClose}>
          {t('Close')}
        </Button>
      </DialogFooter>
    </div>
  )
}
