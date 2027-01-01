import { AlertTriangle } from 'lucide-react'
import { t } from '../../lib/i18n'
import type { ShippingImportBatchSummary } from '../../lib/types'
import { formatDateTime, shortId } from '../../lib/utils'
import { Ltr } from '../Bidi'
import { Badge } from '../ui/badge'

export function ImportNotice({
  batch,
  showFile,
}: {
  batch: ShippingImportBatchSummary
  showFile?: boolean
}) {
  return (
    <div className="flex items-start gap-2 rounded-[8px] border border-warning/25 bg-warning-soft px-3 py-2 text-sm text-warning">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="space-y-0.5">
        <p className="font-medium">{t('This report was imported before')}</p>
        <p className="text-xs opacity-90">
          {t('Last applied {date} · {count} rows applied', {
            date: formatDateTime(batch.appliedAt),
            count: batch.appliedCount,
          })}
        </p>
        {showFile && (
          <p className="text-xs opacity-90">
            <Ltr>{batch.fileName}</Ltr>
            {' · '}
            <Ltr>#{shortId(batch.id)}</Ltr>
          </p>
        )}
      </div>
    </div>
  )
}

export function OutcomeBadge({ outcome }: { outcome: string }) {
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
