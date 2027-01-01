import { CheckCircle2, Loader2, MapPin, Truck } from 'lucide-react'
import { t } from '../../lib/i18n'
import type { Order } from '../../lib/types'
import { formatDateTime, shortId } from '../../lib/utils'
import { AutoBidi, Ltr, Money } from '../Bidi'
import { StatusBadge } from '../shared'
import { Button } from '../ui/button'
import { TableCell, TableRow } from '../ui/table'

export function ShippingRow({
  order,
  currency,
  language,
  selected,
  onSelectedChange,
  onResolve,
  onMarkShipped,
  markingShipped,
}: {
  order: Order
  currency: string
  language: string
  selected: boolean
  onSelectedChange: (checked: boolean) => void
  onResolve: () => void
  onMarkShipped: () => void
  markingShipped: boolean
}) {
  const shipment = order.shipment
  const isProcessing = order.status === 'processing'
  const resolved = isProcessing && !!shipment && shipment.resolvedAt !== ''
  const displayAddress =
    shipment && (resolved || !isProcessing) ? shipment.address : order.deliveryAddress
  const location = shipment
    ? [
        language === 'ar' ? shipment.regionNameAr || shipment.regionName : shipment.regionName,
        language === 'ar' ? shipment.zoneNameAr || shipment.zoneName : shipment.zoneName,
        language === 'ar' ? shipment.areaNameAr || shipment.areaName : shipment.areaName,
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  return (
    <TableRow>
      <TableCell>
        {resolved && (
          <input
            type="checkbox"
            aria-label={t('Select order {id}', { id: shortId(order.id) })}
            checked={selected}
            onChange={(event) => onSelectedChange(event.target.checked)}
            className="h-4 w-4 cursor-pointer rounded-[6px] border-border accent-primary"
          />
        )}
      </TableCell>
      <TableCell>
        <Ltr className="font-mono text-xs font-semibold">{`#${shortId(order.id)}`}</Ltr>
        <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
          {formatDateTime(order.createdAt)}
        </p>
        <div className="mt-1">
          <StatusBadge status={order.status} />
        </div>
      </TableCell>
      <TableCell>
        {order.customerName ? (
          <AutoBidi className="text-sm font-medium">{order.customerName}</AutoBidi>
        ) : (
          <span className="text-sm font-medium">{t('Walk-in')}</span>
        )}
      </TableCell>
      <TableCell>
        <div className="max-w-[260px]">
          {displayAddress ? (
            <>
              <p className="flex items-start gap-1.5 text-sm">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span dir="auto" className="break-words">{displayAddress.line1}</span>
              </p>
              {displayAddress.line2 && (
                <p dir="auto" className="ms-5 text-xs text-muted-foreground">
                  {displayAddress.line2}
                </p>
              )}
            </>
          ) : (
            <span className="text-xs font-medium text-destructive">
              {t('No delivery address')}
            </span>
          )}
        </div>
      </TableCell>
      <TableCell className="text-end text-sm font-medium tabular-nums">
        <Money cents={order.deliveryFeeCents} currency={currency} />
      </TableCell>
      <TableCell>
        {shipment && (resolved || !isProcessing) ? (
          <div className="max-w-[240px] text-xs">
            <p className="font-medium text-foreground"><AutoBidi>{shipment.providerName}</AutoBidi></p>
            {location && <p className="mt-0.5 text-muted-foreground"><AutoBidi>{location}</AutoBidi></p>}
            <p className="mt-0.5 text-muted-foreground">
              {t('Carrier cost (internal):')}{' '}
              <Money cents={shipment.costCents} currency={currency} />
            </p>
            {shipment.actualCostCents != null && (
              <p className="mt-0.5 text-muted-foreground">
                {t('Actual carrier cost:')}{' '}
                <Money cents={shipment.actualCostCents} currency={currency} />
              </p>
            )}
            {shipment.trackingNumber && (
              <p className="mt-0.5 break-all text-muted-foreground">
                {t('Tracking / AWB:')} <Ltr>{shipment.trackingNumber}</Ltr>
              </p>
            )}
            <p className="mt-1 inline-flex items-center gap-1 font-medium text-success">
              <CheckCircle2 className="h-3 w-3" />
              {t('Shipping resolved')}
            </p>
          </div>
        ) : isProcessing ? (
          <span className="text-xs text-muted-foreground">
            {t('Needs resolution')}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="text-end">
        {isProcessing && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onResolve}>
              <Truck className="h-3.5 w-3.5" />
              {shipment ? t('Update resolution') : t('Resolve shipping')}
            </Button>
            {resolved && (
              <Button
                type="button"
                size="sm"
                disabled={markingShipped}
                onClick={onMarkShipped}
              >
                {markingShipped && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('Mark shipped')}
              </Button>
            )}
          </div>
        )}
      </TableCell>
    </TableRow>
  )
}
