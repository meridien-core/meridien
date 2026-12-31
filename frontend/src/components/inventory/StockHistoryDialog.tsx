import { useQuery } from '@tanstack/react-query'
import { History } from 'lucide-react'
import { api } from '../../lib/api'
import { formatUnknownError, t } from '../../lib/i18n'
import { ErrorState, LoadingState } from '../shared'
import { AutoBidi } from '../Bidi'
import { StockMovementList } from './MovementList'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'

export function StockHistoryDialog({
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
            <AutoBidi>{title}</AutoBidi>
          </DialogTitle>
          <DialogDescription>
            {t('Every stock change is logged with the reason, note and linked order where applicable.')}
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <LoadingState label={t('Loading stock history…')} />
        ) : query.isError ? (
          <ErrorState
            message={formatUnknownError(query.error)}
            onRetry={() => void query.refetch()}
          />
        ) : movements.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-sm text-muted-foreground">
            {t('No stock movements recorded yet.')}
          </div>
        ) : (
          <div className="max-h-[65vh] overflow-y-auto pe-1">
            <StockMovementList movements={movements} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

