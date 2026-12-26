import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  PackagePlus,
  ShoppingBag,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts'
import { ErrorState, LoadingState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { api } from '../lib/api'
import { useDirection } from '../lib/direction'
import { formatUnknownError, t, tp } from '../lib/i18n'
import type { PageKey, RevenuePoint } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import {
  cn,
  formatDateTime,
  formatDayLabel,
  formatMoney,
  formatMoneyCompact,
  shortId,
} from '../lib/utils'

type Range = 7 | 30

const statTones = {
  primary: 'bg-primary/10 text-primary',
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  neutral: 'bg-muted text-muted-foreground',
}

function StatCard({
  title,
  value,
  hint,
  icon: Icon,
  tone = 'primary',
}: {
  title: string
  value: string
  hint: string
  icon: LucideIcon
  tone?: keyof typeof statTones
}) {
  return (
    <Card className="group">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <p className="mono-label">{title}</p>
          <div className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', statTones[tone])}>
            <Icon className="h-4 w-4" />
          </div>
        </div>
        <p className="mt-4 truncate font-display text-[2.15rem] font-semibold leading-none tracking-[-0.05em] text-foreground">
          {value}
        </p>
        <p className="mt-2.5 text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  )
}

function RevenueTooltip({
  active,
  payload,
  currency,
}: TooltipContentProps & { currency: string }) {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0]?.payload as (RevenuePoint & { label: string }) | undefined
  if (!point) return null
  return (
    <div className="rounded-[12px] border border-border bg-popover px-3 py-2 text-popover-foreground shadow-[var(--shadow)]">
      <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{point.label}</p>
      <p className="mt-1 font-display text-[1.05rem] font-semibold tracking-[-0.02em]">{formatMoney(point.revenueCents, currency)}</p>
      <p className="text-xs text-muted-foreground">
        {point.orderCount} {point.orderCount === 1 ? t('order') : t('orders')}
      </p>
    </div>
  )
}

export default function DashboardPage({ onNavigate }: { onNavigate: (page: PageKey) => void }) {
  const [range, setRange] = useState<Range>(7)
  const { direction } = useDirection()
  const isRtl = direction === 'rtl'
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'EGP'

  const overviewQuery = useQuery({
    queryKey: ['overview'],
    queryFn: () => api.getOverview(),
  })
  const revenueQuery = useQuery({
    queryKey: ['revenue', range],
    queryFn: () => api.getRevenueSeries(range),
  })
  const lowStockQuery = useQuery({
    queryKey: ['low-stock'],
    queryFn: () => api.getLowStock(0),
  })
  const recentQuery = useQuery({
    queryKey: ['orders', 'recent'],
    queryFn: () => api.listOrders('', '', 5, 0),
  })

  const overview = overviewQuery.data
  const lowStock = lowStockQuery.data ?? []
  const recent = recentQuery.data?.orders ?? []
  const chartData = (revenueQuery.data ?? []).map((point) => ({
    ...point,
    label: formatDayLabel(point.date),
  }))

  return (
    <div>
      <PageHeader
        title={t('Dashboard')}
        description={t('A live snapshot of sales, orders and inventory health for your business.')}
      />

      {overview && overview.totalProducts === 0 && (
        <Card className="mb-6 border-primary/25 bg-primary/[0.04]">
          <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <PackagePlus className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold">{t('Set up your catalog')}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {t('Add your first product to start taking orders. Everything is stored locally on this computer.')}
                </p>
              </div>
            </div>
            <Button onClick={() => onNavigate('products')}>
              {t('Add a product')}
              <ArrowRight className="h-4 w-4 rtl:rotate-180" />
            </Button>
          </CardContent>
        </Card>
      )}

      {overviewQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[116px]" />
          ))}
        </div>
      ) : overviewQuery.isError ? (
        <Card>
          <ErrorState
            message={formatUnknownError(overviewQuery.error)}
            onRetry={() => void overviewQuery.refetch()}
          />
        </Card>
      ) : overview ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            title={t('Total revenue')}
            value={formatMoney(overview.totalRevenueCents, currency)}
            hint={t('Completed orders, net of carrier shipping fare')}
            icon={Wallet}
            tone="primary"
          />
          <StatCard
            title={t('Orders')}
            value={String(overview.totalOrders)}
            hint={`${overview.pendingOrders} ${t('pending')} · ${overview.processingOrders} ${t('processing')} · ${overview.shippedOrders} ${t('shipped')} · ${overview.deliveredOrders} ${t('delivered')} · ${overview.completedOrders} ${t('completed')}`}
            icon={ShoppingBag}
            tone="success"
          />
          <StatCard
            title={t('Customers')}
            value={String(overview.totalCustomers)}
            hint={t('{count} active products in catalog', { count: overview.totalProducts })}
            icon={Users}
            tone="neutral"
          />
          <StatCard
            title={t('Low stock')}
            value={String(overview.lowStockCount)}
            hint={t('At or below {count} units', { count: overview.lowStockThreshold })}
            icon={AlertTriangle}
            tone={overview.lowStockCount > 0 ? 'warning' : 'success'}
          />
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
            <div>
              <CardTitle>{t('Revenue')}</CardTitle>
              <CardDescription>{t('Daily completed sales net of carrier shipping fare.')}</CardDescription>
            </div>
            <div className="flex rounded-full border border-border bg-muted/60 p-0.5">
              {([7, 30] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setRange(value)}
                  className={cn(
                    'rounded-full px-3 py-1 font-mono text-[0.66rem] font-semibold uppercase tracking-[0.06em] transition-colors',
                    range === value
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('{count} days', { count: value })}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {revenueQuery.isLoading ? (
              <Skeleton className="h-[280px] w-full" />
            ) : revenueQuery.isError ? (
              <ErrorState
                message={formatUnknownError(revenueQuery.error)}
                onRetry={() => void revenueQuery.refetch()}
              />
            ) : (
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={chartData}
                    margin={
                      isRtl
                        ? { top: 10, right: 0, left: 6, bottom: 0 }
                        : { top: 10, right: 6, left: 0, bottom: 0 }
                    }
                  >
                    <defs>
                      <linearGradient id="revenueGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="var(--primary)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis
                      dataKey="label"
                      reversed={isRtl}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
                      minTickGap={24}
                    />
                    <YAxis
                      orientation={isRtl ? 'right' : 'left'}
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
                      tickFormatter={(value: number) => formatMoneyCompact(value, currency)}
                    />
                    <Tooltip content={(props) => <RevenueTooltip {...props} currency={currency} />} />
                    <Area
                      type="monotone"
                      dataKey="revenueCents"
                      stroke="var(--primary)"
                      strokeWidth={2.5}
                      fill="url(#revenueGradient)"
                      dot={false}
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle>{t('Low stock')}</CardTitle>
              <CardDescription>
                {t('At or below {count} units.', { count: overview?.lowStockThreshold ?? 5 })}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('inventory')}>
              {t('Manage')}
              <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </Button>
          </CardHeader>
          <CardContent>
            {lowStockQuery.isLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : lowStockQuery.isError ? (
              <ErrorState
                message={formatUnknownError(lowStockQuery.error)}
                onRetry={() => void lowStockQuery.refetch()}
              />
            ) : lowStock.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-success/10 text-success">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <p className="text-sm font-medium">{t('Inventory looks healthy')}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('Every active variant is above the low-stock threshold.')}
                </p>
              </div>
            ) : (
              <ul className="space-y-2">
                {lowStock.slice(0, 6).map((item) => (
                  <li
                    key={item.variantId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border/70 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {item.productName}
                        {item.variantLabel ? ` · ${item.variantLabel}` : ''}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">{item.sku}</p>
                    </div>
                    <Badge variant={item.stockQty === 0 ? 'destructive' : 'warning'}>
                      {t('{count} left', { count: item.stockQty })}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>{t('Recent orders')}</CardTitle>
            <CardDescription>{t('The latest orders placed in your business.')}</CardDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onNavigate('orders')}>
            {t('View all')}
            <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {recentQuery.isLoading ? (
            <LoadingState label={t('Loading orders…')} />
          ) : recentQuery.isError ? (
            <ErrorState
              message={formatUnknownError(recentQuery.error)}
              onRetry={() => void recentQuery.refetch()}
            />
          ) : recent.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <ShoppingBag className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium">{t('No orders yet')}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('Create an order from the Orders page to see it here.')}
              </p>
              <Button variant="outline" size="sm" className="mt-4" onClick={() => onNavigate('orders')}>
                {t('Go to orders')}
              </Button>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('Order')}</TableHead>
                  <TableHead>{t('Customer')}</TableHead>
                  <TableHead>{t('Date')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className="text-end">{t('Total')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recent.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell className="font-mono text-xs font-semibold">{shortId(order.id)}</TableCell>
                    <TableCell>{order.customerName || <span className="text-muted-foreground">{t('Walk-in')}</span>}</TableCell>
                    <TableCell className="text-muted-foreground">{formatDateTime(order.createdAt)}</TableCell>
                    <TableCell>
                      <StatusBadge status={order.status} />
                    </TableCell>
                    <TableCell className="text-end font-medium">
                      {formatMoney(order.totalCents, currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
