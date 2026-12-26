import { AlertTriangle, Loader2, RefreshCw, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { OrderStatus } from '../lib/types'
import { t } from '../lib/i18n'
import { cn } from '../lib/utils'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Label } from './ui/label'

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: string
  actions?: ReactNode
}) {
  return (
    <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div className="min-w-0">
        <span className="kicker mb-3">{t('Meridien Core')}</span>
        <h1 className="display text-[clamp(2.1rem,4vw,2.9rem)] font-semibold leading-[1.02] tracking-[-0.045em] text-foreground">
          {title}
        </h1>
        {description && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function LoadingState({ label = t('Loading…') }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {label}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <p className="max-w-md break-words text-sm text-muted-foreground">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" />
          {t('Try again')}
        </Button>
      )}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-lg bg-muted', className)} />
}

export function StatusBadge({ status }: { status: OrderStatus | string }) {
  const normalized = String(status).toLowerCase()
  if (normalized === 'completed') return <Badge variant="success">{t('Completed')}</Badge>
  if (normalized === 'pending') return <Badge variant="warning">{t('Pending')}</Badge>
  if (normalized === 'processing') return <Badge variant="default">{t('Processing')}</Badge>
  if (normalized === 'shipped') return <Badge variant="outline">{t('Shipped')}</Badge>
  if (normalized === 'delivered') return <Badge variant="success">{t('Delivered')}</Badge>
  if (normalized === 'returned') return <Badge variant="destructive">{t('Returned')}</Badge>
  if (normalized === 'cancelled') return <Badge variant="muted">{t('Cancelled')}</Badge>
  return <Badge variant="outline">{status}</Badge>
}

export function StockBadge({ stock, threshold }: { stock: number; threshold: number }) {
  if (stock <= 0) return <Badge variant="destructive">{t('Out of stock')}</Badge>
  if (stock <= threshold) return <Badge variant="warning">{t('Low')} · {stock}</Badge>
  return <Badge variant="success">{t('{stock} in stock', { stock })}</Badge>
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: string
  htmlFor?: string
  hint?: string
  error?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      {error && <p className="text-xs font-medium text-destructive">{error}</p>}
    </div>
  )
}
