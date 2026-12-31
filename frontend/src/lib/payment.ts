import { t } from './i18n'
import type { PaymentMethod, PaymentStatus, ShipmentEventStatus } from './types'

export const PAYMENT_METHODS: PaymentMethod[] = ['cod', 'cash', 'instapay', 'wallet', 'card']
export const PAYMENT_STATUSES: PaymentStatus[] = [
  'unpaid',
  'paid',
  'cod_collected',
  'settled',
  'refunded',
]
export const SHIPMENT_EVENT_STATUSES: ShipmentEventStatus[] = [
  'prepared',
  'shipped',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'failed_attempt',
  'returned',
]

const METHOD_LABELS: Record<string, string> = {
  cod: 'Cash on delivery',
  cash: 'Cash',
  instapay: 'InstaPay',
  wallet: 'Wallet',
  card: 'Card',
}

const STATUS_LABELS: Record<string, string> = {
  unpaid: 'Unpaid',
  paid: 'Paid',
  cod_collected: 'COD collected',
  settled: 'Settled',
  refunded: 'Refunded',
}

const EVENT_LABELS: Record<string, string> = {
  prepared: 'Prepared',
  shipped: 'Shipped',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  failed_attempt: 'Failed attempt',
  returned: 'Returned',
}

export function paymentMethodLabel(method: string): string {
  if (!method) return t('Not recorded')
  return t(METHOD_LABELS[method] ?? method)
}

export function paymentStatusLabel(status: string): string {
  if (!status) return t('Not recorded')
  return t(STATUS_LABELS[status] ?? status)
}

export function shipmentEventLabel(status: string): string {
  return t(EVENT_LABELS[status] ?? status)
}

export function paymentStatusOptionsForMethod(method: string, current = ''): PaymentStatus[] {
  const base: PaymentStatus[] =
    method === 'cod'
      ? ['unpaid', 'cod_collected', 'settled', 'refunded']
      : ['unpaid', 'paid', 'refunded']
  const existing = PAYMENT_STATUSES.find((status) => status === current)
  return existing && !base.includes(existing) ? [...base, existing] : base
}

export function derivedPaymentStatus(method: string, current = ''): PaymentStatus | '' {
  if (!method) return ''
  const allowed = paymentStatusOptionsForMethod(method, current)
  if (current && allowed.includes(current as PaymentStatus)) {
    return current as PaymentStatus
  }
  return method === 'cod' ? 'unpaid' : 'paid'
}
