import { t } from '../lib/i18n'
import { cn } from '../lib/utils'

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 800 800"
      className={cn('shrink-0', className)}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-testid="brand-mark"
    >
      <polygon points="162,621 303,260 408,412 227,609" />
      <polygon points="282,599 553,260 683,621 586,601 513,507 537,450 419,574" />
      <polygon points="445,576 490,524 544,592" />
    </svg>
  )
}

export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'font-display font-semibold leading-tight tracking-[-0.03em] text-foreground',
        className,
      )}
    >
      {t('Meridien')}{' '}
      <span className="text-[0.72em] font-semibold leading-none tracking-[-0.01em] text-primary">
        {t('Core')}
      </span>
    </span>
  )
}
