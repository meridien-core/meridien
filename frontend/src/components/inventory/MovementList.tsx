import { t } from '../../lib/i18n'
import type { StockMovement } from '../../lib/types'
import { cn, formatDateTime, shortId } from '../../lib/utils'
import { AutoBidi, Ltr } from '../Bidi'
import { Badge } from '../ui/badge'

const SOURCE_LABELS: Record<string, string> = {
  manual_adjust: 'Manual adjustment',
  product_edit: 'Product edit',
  order_sale: 'Order sale',
  order_cancel: 'Order cancellation',
  order_edit: 'Order edit',
  opening: 'Opening stock',
  opening_balance: 'Opening balance',
}

export function StockMovementList({ movements }: { movements: StockMovement[] }) {
  return (
    <div className="space-y-2">
      {movements.map((movement) => (
        <div key={movement.id} className="rounded-[8px] border border-border bg-card/70 p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                <AutoBidi>{movement.productName}</AutoBidi>
                {movement.variantLabel && (
                  <>
                    {' · '}
                    <AutoBidi>{movement.variantLabel}</AutoBidi>
                  </>
                )}
              </p>
              <Ltr className="mt-0.5 font-mono text-[11px] text-muted-foreground">{movement.sku}</Ltr>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {formatDateTime(movement.createdAt)}
                {movement.orderId && (
                  <>
                    {' · '}
                    {t('Order')} <Ltr>#{shortId(movement.orderId)}</Ltr>
                  </>
                )}
              </p>
            </div>
            <div className="text-end">
              <p
                className={cn(
                  'font-mono text-sm font-semibold tabular-nums',
                  movement.delta > 0
                    ? 'text-success'
                    : movement.delta < 0
                      ? 'text-destructive'
                      : 'text-muted-foreground',
                )}
              >
                <Ltr>{movement.delta > 0 ? `+${movement.delta}` : movement.delta}</Ltr>
              </p>
              <AutoBidi className="mt-0.5 block text-[11px] text-muted-foreground tabular-nums">
                {t('{count} → {next} in stock', {
                  count: movement.previousStock,
                  next: movement.newStock,
                })}
              </AutoBidi>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border/70 pt-2">
            <Badge variant="outline">{movement.reason ? t(movement.reason) : t(SOURCE_LABELS[movement.source] ?? movement.source)}</Badge>
            {movement.note && <AutoBidi className="text-xs text-muted-foreground">{movement.note}</AutoBidi>}
          </div>
        </div>
      ))}
    </div>
  )
}
