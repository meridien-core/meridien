import { Truck } from 'lucide-react'
import { t } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { Field } from '../shared'
import { Input } from '../ui/input'

/**
 * Customer-facing delivery charge control for an order with a delivery
 * address. New Order offers only free delivery or a manual fixed fee; carrier
 * destination resolution and carrier cost live in the Shipping workflow.
 */
export function DeliveryFeeControl({
  currency,
  enabled,
  amount,
  onEnabledChange,
  onAmountChange,
  disabled = false,
  idPrefix = 'delivery-fee',
}: {
  currency: string
  enabled: boolean
  amount: string
  onEnabledChange: (enabled: boolean) => void
  onAmountChange: (amount: string) => void
  disabled?: boolean
  idPrefix?: string
}) {
  return (
    <div className="rounded-[10px] border border-border bg-card/70 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Truck className="h-3.5 w-3.5" />
            {t('Delivery fee')}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('Choose free delivery or add a fee for this delivery address.')}
          </p>
        </div>
        <div className="inline-flex flex-wrap gap-1 rounded-[8px] border border-border bg-muted p-1">
          {[
            { value: false, label: t('Free') },
            { value: true, label: t('Add fee') },
          ].map((choice) => {
            const active = enabled === choice.value
            return (
              <button
                key={choice.label}
                type="button"
                aria-pressed={active}
                disabled={disabled}
                onClick={() => onEnabledChange(choice.value)}
                className={cn(
                  'rounded-[6px] px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                  active
                    ? 'bg-card text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {choice.label}
              </button>
            )
          })}
        </div>
      </div>
      {enabled && (
        <div className="mt-3 max-w-xs">
          <Field
            label={t('Delivery fee ({currency})', { currency })}
            htmlFor={`${idPrefix}-amount`}
            hint={t('Up to 2 decimal places.')}
          >
            <Input
              id={`${idPrefix}-amount`}
              value={amount}
              onChange={(e) => onAmountChange(e.target.value)}
              disabled={disabled}
              placeholder="0.00"
              inputMode="decimal"
              autoFocus
              dir="ltr"
            />
          </Field>
        </div>
      )}
    </div>
  )
}
