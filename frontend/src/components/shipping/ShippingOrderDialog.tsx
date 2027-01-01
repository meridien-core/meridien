import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { formatUnknownError, t } from '../../lib/i18n'
import type { AddressFieldDefinition, Customer } from '../../lib/types'
import { ErrorState, LoadingState } from '../shared'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import { ShipOrderDialog } from '../orders/ShipOrderDialog'

export function ShippingOrderDialog({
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
  if (orderQuery.isLoading) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Resolve shipping')}</DialogTitle>
          </DialogHeader>
          <LoadingState label={t('Loading order…')} />
        </DialogContent>
      </Dialog>
    )
  }
  if (orderQuery.isError || !order) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Resolve shipping')}</DialogTitle>
          </DialogHeader>
          <ErrorState
            message={formatUnknownError(orderQuery.error ?? new Error(t('Could not load')))}
            onRetry={() => void orderQuery.refetch()}
          />
          <div className="flex justify-end">
            <Button variant="outline" onClick={onClose}>
              {t('Close')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }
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
