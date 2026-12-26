import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Filter, MapPin, RefreshCw, Truck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ShipOrderDialog } from '../components/orders/ShipOrderDialog'
import { EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { api } from '../lib/api'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import type { AddressFieldDefinition, Customer, Order } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { cn, formatDateTime, formatMoney, shortId } from '../lib/utils'
import { invalidateOrderData } from '../lib/invalidate'

type ShippingFilter = 'needs' | 'shipped' | 'all'

function ShippingOrderDialog({
  orderId,
  currency,
  onClose,
}: {
  orderId: string
  currency: string
  onClose: () => void
}) {
  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api.getOrder(orderId),
  })
  const customersQuery = useQuery({
    queryKey: ['customers', ''],
    queryFn: () => api.listCustomers(''),
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const addressFieldsQuery = useQuery({
    queryKey: ['address-fields'],
    queryFn: () => api.listAddressFields(),
  })

  const order = orderQuery.data
  if (!order) return null
  const customer: Customer | null =
    (customersQuery.data ?? []).find((entry) => entry.id === order.customerId) ?? null
  const addressFields: AddressFieldDefinition[] = addressFieldsQuery.data ?? []
  return (
    <ShipOrderDialog
      order={order}
      customer={customer}
      addressFields={addressFields}
      currency={currency}
      onClose={onClose}
      onShipped={() => onClose()}
    />
  )
}

export default function ShippingPage() {
  const queryClient = useQueryClient()
  const { language } = useLanguage()
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'EGP'
  const [filter, setFilter] = useState<ShippingFilter>('needs')
  const [shipOrderId, setShipOrderId] = useState<string | null>(null)

  const ordersQuery = useQuery({
    queryKey: ['shipping-orders'],
    queryFn: () => api.listOrders('', 'pending', 100, 0),
  })

  const allPending = ordersQuery.data?.orders ?? []
  const eligible = useMemo(
    () => allPending.filter((order) => order.deliveryAddress !== null),
    [allPending],
  )
  const counts = useMemo(
    () => ({
      needs: eligible.filter((order) => !order.shipment).length,
      shipped: eligible.filter((order) => !!order.shipment).length,
      all: eligible.length,
    }),
    [eligible],
  )
  const orders = useMemo(() => {
    if (filter === 'needs') return eligible.filter((order) => !order.shipment)
    if (filter === 'shipped') return eligible.filter((order) => !!order.shipment)
    return eligible
  }, [eligible, filter])

  const filters: Array<{ key: ShippingFilter; label: string; count: number }> = [
    { key: 'needs', label: t('Needs shipping'), count: counts.needs },
    { key: 'shipped', label: t('Shipped'), count: counts.shipped },
    { key: 'all', label: t('All with address'), count: counts.all },
  ]

  function refresh() {
    void ordersQuery.refetch()
  }

  function closeDialog() {
    setShipOrderId(null)
    invalidateOrderData(queryClient)
    void queryClient.invalidateQueries({ queryKey: ['shipping-orders'] })
  }

  return (
    <div>
      <PageHeader
        title={t('Shipping')}
        description={t('Prepare pending orders for carrier shipment. Resolve the delivery destination against the frozen local carrier dataset and save carrier cost separately from the customer-facing delivery fee.')}
        actions={
          <Button
            variant="outline"
            size="icon"
            title={t('Refresh shipping queue')}
            aria-label={t('Refresh shipping queue')}
            onClick={() => void ordersQuery.refetch()}
          >
            <RefreshCw className={cn('h-4 w-4', ordersQuery.isFetching && 'animate-spin')} />
          </Button>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Filter className="h-4 w-4 text-muted-foreground" />
            {t('Shipping queue')}
          </div>
          <div className="inline-flex flex-wrap gap-1 rounded-full border border-border bg-muted/50 p-1">
            {filters.map((entry) => (
              <button
                key={entry.key}
                type="button"
                aria-pressed={filter === entry.key}
                onClick={() => setFilter(entry.key)}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                  filter === entry.key
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {entry.label} · {entry.count}
              </button>
            ))}
          </div>
        </div>

        {ordersQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : ordersQuery.isError ? (
          <ErrorState
            message={formatUnknownError(ordersQuery.error)}
            onRetry={refresh}
          />
        ) : orders.length === 0 ? (
          <EmptyState
            icon={Truck}
            title={
              filter === 'shipped'
                ? t('No shipped orders yet')
                : filter === 'needs'
                  ? t('No orders need shipping')
                  : t('No pending orders with a delivery address')
            }
            description={
              filter === 'shipped'
                ? t('Prepared shipments will appear here with their frozen carrier destination and cost.')
                : t('Pending orders with a delivery address will appear here when they need carrier preparation.')
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Order')}</TableHead>
                <TableHead>{t('Customer')}</TableHead>
                <TableHead>{t('Delivery address')}</TableHead>
                <TableHead className="text-end">{t('Customer delivery fee')}</TableHead>
                <TableHead>{t('Carrier shipment')}</TableHead>
                <TableHead className="text-end">{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order) => (
                <ShippingRow
                  key={order.id}
                  order={order}
                  currency={currency}
                  language={language}
                  onShip={() => setShipOrderId(order.id)}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {shipOrderId && (
        <ShippingOrderDialog
          orderId={shipOrderId}
          currency={currency}
          onClose={closeDialog}
        />
      )}
    </div>
  )
}

function ShippingRow({
  order,
  currency,
  language,
  onShip,
}: {
  order: Order
  currency: string
  language: string
  onShip: () => void
}) {
  const shipment = order.shipment
  const location = shipment
    ? [
        language === 'ar'
          ? shipment.regionNameAr || shipment.regionName
          : shipment.regionName,
        language === 'ar'
          ? shipment.zoneNameAr || shipment.zoneName
          : shipment.zoneName,
        language === 'ar'
          ? shipment.areaNameAr || shipment.areaName
          : shipment.areaName,
      ]
          .filter(Boolean)
          .join(' · ')
    : ''
  return (
    <TableRow>
      <TableCell>
        <p className="font-mono text-xs font-semibold">#{shortId(order.id)}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {formatDateTime(order.createdAt)}
        </p>
        <div className="mt-1">
          <StatusBadge status={order.status} />
        </div>
      </TableCell>
      <TableCell>
        <span className="text-sm font-medium">
          {order.customerName || t('Walk-in')}
        </span>
      </TableCell>
      <TableCell>
        <div className="max-w-[260px]">
          <p className="flex items-start gap-1.5 text-sm">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="break-words">{order.deliveryAddress?.line1}</span>
          </p>
          {order.deliveryAddress?.line2 && (
            <p className="ms-5 text-xs text-muted-foreground">
              {order.deliveryAddress.line2}
            </p>
          )}
        </div>
      </TableCell>
      <TableCell className="text-end text-sm font-medium">
        {formatMoney(order.deliveryFeeCents, currency)}
      </TableCell>
      <TableCell>
        {shipment ? (
          <div className="max-w-[220px] text-xs">
            <p className="font-medium text-foreground">{shipment.providerName}</p>
            {location && <p className="mt-0.5 text-muted-foreground">{location}</p>}
            <p className="mt-0.5 text-muted-foreground">
              {t('Carrier cost (internal): {price}', {
                price: formatMoney(shipment.costCents, currency),
              })}
            </p>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">{t('Not shipped')}</span>
        )}
      </TableCell>
      <TableCell className="text-end">
        <Button type="button" variant="outline" size="sm" onClick={onShip}>
          <Truck className="h-3.5 w-3.5" />
          {shipment ? t('Update shipment') : t('Prepare for shipping')}
        </Button>
      </TableCell>
    </TableRow>
  )
}
