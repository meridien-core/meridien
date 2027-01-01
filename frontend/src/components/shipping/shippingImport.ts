import { t } from '../../lib/i18n'
import type { ShippingImportMapping } from '../../lib/types'

export type MappingField =
  | 'orderIdColumn'
  | 'trackingColumn'
  | 'statusColumn'
  | 'occurredAtColumn'
  | 'actualCostColumn'
  | 'codCollectedColumn'
  | 'codSettledColumn'
  | 'noteColumn'

export const EMPTY_MAPPING: ShippingImportMapping = {
  orderIdColumn: null,
  trackingColumn: null,
  statusColumn: null,
  occurredAtColumn: null,
  actualCostColumn: null,
  codCollectedColumn: null,
  codSettledColumn: null,
  noteColumn: null,
}

export const MAPPING_FIELDS: Array<{
  key: MappingField
  label: string
  update?: boolean
}> = [
  { key: 'orderIdColumn', label: 'Order ID' },
  { key: 'trackingColumn', label: 'Tracking number' },
  { key: 'statusColumn', label: 'Carrier status', update: true },
  { key: 'occurredAtColumn', label: 'Occurred at' },
  { key: 'actualCostColumn', label: 'Actual carrier cost', update: true },
  { key: 'codCollectedColumn', label: 'COD collected', update: true },
  { key: 'codSettledColumn', label: 'COD settled', update: true },
  { key: 'noteColumn', label: 'Note', update: true },
]

const ERROR_MESSAGES: Record<string, string> = {
  order_not_found: 'Order not found',
  tracking_not_found: 'Tracking number not found',
  ambiguous_tracking: 'Tracking number matches multiple orders',
  order_tracking_mismatch: 'Order ID and tracking number refer to different orders',
  shipment_not_resolved: 'Resolve shipping before importing updates',
  provider_mismatch: 'Order belongs to a different carrier',
  duplicate_row: 'Duplicate row',
  duplicate_order_conflict: 'Conflicting rows for the same order',
  invalid_status: 'Unsupported carrier status',
  status_not_allowed: 'Status change is not allowed for the current order',
  invalid_date: 'Invalid date',
  invalid_money: 'Invalid amount',
  invalid_boolean: 'Invalid yes/no value',
  invalid_tracking: 'Invalid tracking number',
  not_cod_order: 'Order is not cash on delivery',
  cod_amount_mismatch: 'COD amount does not match the order total',
  cod_not_delivered: 'Deliver the order before collecting or settling COD',
  tracking_mismatch: 'Tracking number does not match the order',
  conflicting_terminal_state: 'Order is in a terminal state that cannot be changed',
  invalid_mapping: 'Invalid column mapping',
  invalid_row: 'Invalid row',
  invalid_import: 'Invalid import file or mapping',
  file_too_large: 'File is too large',
  too_many_rows: 'Too many rows',
  malformed_file: 'Malformed file',
}

const ACTION_MESSAGES: Record<string, string> = {
  set_tracking: 'Set tracking number',
  set_actual_cost: 'Update actual carrier cost',
  record_event: 'Record shipment event',
  mark_delivered: 'Mark delivered',
  collect_cod: 'Record COD collected',
  settle_cod: 'Mark COD settled',
  mark_returned: 'Mark returned and restore stock',
  add_note: 'Attach import note',
}

export function validateMapping(
  mapping: ShippingImportMapping,
  columnCount: number,
): string | null {
  const seen = new Set<number>()
  let hasUpdate = false
  for (const field of MAPPING_FIELDS) {
    const value = mapping[field.key]
    if (value === null || value === undefined) continue
    if (!Number.isInteger(value) || value < 0 || value >= columnCount) {
      return 'A mapped column is outside the detected report columns.'
    }
    if (seen.has(value)) {
      return 'Each column can only be mapped once.'
    }
    seen.add(value)
    if (field.update) hasUpdate = true
  }
  if (mapping.orderIdColumn === null && mapping.trackingColumn === null) {
    return 'Map an order ID or tracking column.'
  }
  if (!hasUpdate) {
    return 'Map at least one update column.'
  }
  return null
}

export function errorMessageForCode(code?: string): string | null {
  if (!code) return null
  const key = ERROR_MESSAGES[code]
  return key ? t(key) : code
}

export function actionLabel(action: string): string {
  const key = ACTION_MESSAGES[action]
  return key ? t(key) : action
}

export function isStaleImportError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    message.includes('IMPORT_PREVIEW_STALE') ||
    message.toLowerCase().includes('preview is stale')
  )
}
