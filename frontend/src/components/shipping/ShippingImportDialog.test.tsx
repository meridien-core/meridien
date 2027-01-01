import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { setLanguage } from '../../lib/i18n'
import type {
  ShippingImportInspection,
  ShippingImportMapping,
  ShippingImportPreview,
  ShippingImportResult,
  ShippingProvider,
} from '../../lib/types'
import { renderWithProviders } from '../../test/utils'
import { ShippingImportDialog } from './ShippingImportDialog'

vi.mock('../../lib/api', () => ({
  api: {
    listShippingProviders: vi.fn(),
    selectShippingReconciliationFile: vi.fn(),
    inspectShippingReconciliation: vi.fn(),
    previewShippingReconciliation: vi.fn(),
    applyShippingReconciliation: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

const provider: ShippingProvider = {
  code: 'bosta',
  nameEn: 'Bosta',
  nameAr: 'بوسطة',
  isActive: true,
  isBuiltin: true,
  useDefaultMap: false,
  defaultPriceCents: 2500,
  isDefault: true,
  dataset: null,
  createdAt: '',
  updatedAt: '',
}

const mapping: ShippingImportMapping = {
  orderIdColumn: 0,
  trackingColumn: 1,
  statusColumn: 2,
  occurredAtColumn: 3,
  actualCostColumn: 4,
  codCollectedColumn: 5,
  codSettledColumn: 6,
  noteColumn: 7,
}

const inspection: ShippingImportInspection = {
  fileName: 'courier-report.csv',
  format: 'csv',
  sha256: 'a'.repeat(64),
  columns: [
    'Order ID',
    'Tracking',
    'Status',
    'Occurred At',
    'Actual Carrier Cost',
    'COD Collected',
    'COD Settled',
    'Note',
  ],
  sampleRows: [
    [
      'order-1',
      'AWB-1',
      'delivered',
      '2026-02-01',
      '45.50',
      '100.00',
      'yes',
      'handed over',
    ],
  ],
  suggestedMapping: mapping,
  rowCount: 1,
  previouslyImported: {
    id: 'batch-previous-123456',
    fileName: 'courier-report.csv',
    format: 'csv',
    rowCount: 1,
    appliedCount: 1,
    unchangedCount: 0,
    errorCount: 0,
    skippedCount: 0,
    appliedAt: '2026-01-30T10:15:00Z',
  },
}

const preview: ShippingImportPreview = {
  fileName: 'courier-report.csv',
  format: 'csv',
  sha256: inspection.sha256,
  rowCount: 3,
  summary: { total: 3, ready: 1, unchanged: 1, errors: 1 },
  previewDigest: 'digest-one',
  previouslyImported: inspection.previouslyImported,
  rows: [
    {
      rowNumber: 2,
      reference: 'order-1',
      orderId: 'order-1-1234567890',
      customerName: 'Dana',
      outcome: 'ready',
      actions: ['set_actual_cost', 'mark_delivered', 'collect_cod', 'settle_cod'],
      before: {
        status: 'shipped',
        paymentStatus: 'unpaid',
        trackingNumber: 'AWB-1',
        actualCostCents: null,
      },
      after: {
        status: 'delivered',
        paymentStatus: 'settled',
        trackingNumber: 'AWB-1',
        actualCostCents: 4550,
      },
      note: 'handed over',
    },
    {
      rowNumber: 3,
      reference: 'order-2',
      orderId: 'order-2-1234567890',
      customerName: 'Nour',
      outcome: 'unchanged',
      actions: [],
      before: {
        status: 'delivered',
        paymentStatus: 'settled',
        trackingNumber: 'AWB-2',
        actualCostCents: 4000,
      },
      after: {
        status: 'delivered',
        paymentStatus: 'settled',
        trackingNumber: 'AWB-2',
        actualCostCents: 4000,
      },
    },
    {
      rowNumber: 4,
      reference: 'missing',
      orderId: '',
      customerName: '',
      outcome: 'error',
      errorCode: 'order_not_found',
      detail: 'Order "missing" was not found',
      actions: [],
      before: {
        status: '',
        paymentStatus: '',
        trackingNumber: '',
        actualCostCents: null,
      },
      after: {
        status: '',
        paymentStatus: '',
        trackingNumber: '',
        actualCostCents: null,
      },
    },
  ],
}

const result: ShippingImportResult = {
  batchId: 'batch-apply-1234567890',
  applied: 1,
  unchanged: 1,
  skipped: 0,
  errors: 1,
  rows: [
    {
      rowNumber: 2,
      orderId: 'order-1-1234567890',
      outcome: 'applied',
      actions: ['set_actual_cost', 'mark_delivered', 'collect_cod', 'settle_cod'],
    },
    {
      rowNumber: 3,
      orderId: 'order-2-1234567890',
      outcome: 'unchanged',
      actions: [],
    },
    {
      rowNumber: 4,
      orderId: '',
      outcome: 'error',
      errorCode: 'order_not_found',
      detail: 'Order "missing" was not found',
      actions: [],
    },
  ],
}

beforeEach(() => {
  window.localStorage.clear()
  setLanguage('en')
  vi.mocked(mockedApi.listShippingProviders).mockResolvedValue([provider])
  vi.mocked(mockedApi.selectShippingReconciliationFile).mockResolvedValue('/tmp/courier-report.csv')
  vi.mocked(mockedApi.inspectShippingReconciliation).mockResolvedValue(inspection)
  vi.mocked(mockedApi.previewShippingReconciliation).mockResolvedValue(preview)
  vi.mocked(mockedApi.applyShippingReconciliation).mockResolvedValue(result)
})

async function advanceToPreview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Choose report file' }))
  await user.click(await screen.findByRole('button', { name: 'Preview' }))
  expect(await screen.findByText('Ready to apply')).toBeInTheDocument()
}

describe('ShippingImportDialog', () => {
  it('runs the file, mapping, preview and apply flow and notifies on success', async () => {
    const user = userEvent.setup()
    const onApplied = vi.fn()
    const { queryClient } = renderWithProviders(
      <ShippingImportDialog open onOpenChange={vi.fn()} currency="EGP" onApplied={onApplied} />,
    )
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    await user.click(screen.getByRole('button', { name: 'Choose report file' }))
    expect(await screen.findByLabelText('Order ID')).toHaveValue('0')
    expect(screen.getByLabelText('Tracking number')).toHaveValue('1')
    expect(screen.getByLabelText('Carrier status')).toHaveValue('2')
    expect(screen.getByText('This report was imported before')).toBeInTheDocument()
    expect(screen.getByText('#BATCH-PR')).toBeInTheDocument()
    expect(mockedApi.selectShippingReconciliationFile).toHaveBeenCalledWith('en')
    expect(mockedApi.inspectShippingReconciliation).toHaveBeenCalledWith(
      '/tmp/courier-report.csv',
    )

    // The carrier filter is populated from active providers.
    const filter = screen.getByLabelText('Carrier filter (optional)')
    await waitFor(() => expect(within(filter).getByRole('option', { name: 'Bosta' })).toBeInTheDocument())
    await user.selectOptions(filter, 'bosta')

    await user.click(screen.getByRole('button', { name: 'Preview' }))
    await waitFor(() => {
      expect(mockedApi.previewShippingReconciliation).toHaveBeenCalledWith({
        filePath: '/tmp/courier-report.csv',
        mapping,
        options: { providerCode: 'bosta' },
      })
    })
    expect(await screen.findByText('Ready to apply')).toBeInTheDocument()
    expect(screen.getByText('Dana')).toBeInTheDocument()
    expect(screen.getByText('Order "missing" was not found')).toBeInTheDocument()
    expect(screen.getByText('Order not found')).toBeInTheDocument()
    expect(screen.getByText(/45\.50/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Apply 1 row' }))
    await waitFor(() => {
      expect(mockedApi.applyShippingReconciliation).toHaveBeenCalledWith({
        filePath: '/tmp/courier-report.csv',
        mapping,
        options: { providerCode: 'bosta' },
        previewDigest: 'digest-one',
        selectedRows: [2],
      })
    })
    expect((await screen.findAllByText('Courier report applied')).length).toBeGreaterThan(0)
    expect(screen.getByText('batch-apply-1234567890')).toBeInTheDocument()
    expect(onApplied).toHaveBeenCalledTimes(1)
    for (const key of ['shipping-queue', 'settlement-queue', 'orders', 'overview']) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] })
    }
  })

  it('validates column mapping before allowing preview', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <ShippingImportDialog open onOpenChange={vi.fn()} currency="EGP" />,
    )

    await user.click(screen.getByRole('button', { name: 'Choose report file' }))
    expect(await screen.findByLabelText('Order ID')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Tracking number'), '0')
    expect(screen.getByText('Each column can only be mapped once.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled()

    await user.selectOptions(screen.getByLabelText('Tracking number'), '1')
    await user.selectOptions(screen.getByLabelText('Order ID'), '')
    await user.selectOptions(screen.getByLabelText('Tracking number'), '')
    expect(screen.getByText('Map an order ID or tracking column.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled()

    await user.selectOptions(screen.getByLabelText('Order ID'), '0')
    await user.selectOptions(screen.getByLabelText('Tracking number'), '1')
    await user.selectOptions(screen.getByLabelText('Carrier status'), '')
    await user.selectOptions(screen.getByLabelText('Actual carrier cost'), '')
    await user.selectOptions(screen.getByLabelText('COD collected'), '')
    await user.selectOptions(screen.getByLabelText('COD settled'), '')
    await user.selectOptions(screen.getByLabelText('Note'), '')
    expect(screen.getByText('Map at least one update column.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled()
  })

  it('refreshes the preview and does not apply when the preview is stale', async () => {
    const user = userEvent.setup()
    const onApplied = vi.fn()
    vi.mocked(mockedApi.applyShippingReconciliation).mockRejectedValueOnce(
      new Error('IMPORT_PREVIEW_STALE: the file or order data changed after preview; refresh the preview'),
    )
    renderWithProviders(
      <ShippingImportDialog open onOpenChange={vi.fn()} currency="EGP" onApplied={onApplied} />,
    )

    await advanceToPreview(user)
    await user.click(screen.getByRole('button', { name: 'Apply 1 row' }))

    await waitFor(() => {
      expect(mockedApi.previewShippingReconciliation).toHaveBeenCalledTimes(2)
    })
    expect(mockedApi.applyShippingReconciliation).toHaveBeenCalledTimes(1)
    expect(onApplied).not.toHaveBeenCalled()
    expect(await screen.findByText('Ready to apply')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply 1 row' })).toBeEnabled()
  })

  it('applies only selected ready rows and shows general apply errors', async () => {
    const user = userEvent.setup()
    const twoReady: ShippingImportPreview = {
      ...preview,
      summary: { total: 2, ready: 2, unchanged: 0, errors: 0 },
      rows: [
        preview.rows[0],
        {
          ...preview.rows[0],
          rowNumber: 3,
          reference: 'order-2',
          orderId: 'order-2-1234567890',
          customerName: 'Nour',
        },
      ],
    }
    vi.mocked(mockedApi.previewShippingReconciliation).mockResolvedValue(twoReady)
    vi.mocked(mockedApi.applyShippingReconciliation)
      .mockRejectedValueOnce(new Error('invalid import: selected row 3 is not in the preview'))
      .mockResolvedValueOnce({
        ...result,
        applied: 1,
        unchanged: 0,
        errors: 0,
        rows: [result.rows[0]],
      })

    renderWithProviders(
      <ShippingImportDialog open onOpenChange={vi.fn()} currency="EGP" />,
    )

    await advanceToPreview(user)
    const rowThree = screen.getByRole('checkbox', { name: 'Select row 3' })
    await user.click(rowThree)
    expect(rowThree).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Apply 1 row' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Apply 1 row' }))
    await waitFor(() => {
      expect(mockedApi.applyShippingReconciliation).toHaveBeenLastCalledWith(
        expect.objectContaining({ selectedRows: [2] }),
      )
    })

    // First apply failed and kept the preview with an inline error.
    const dialog = screen.getByRole('dialog')
    expect(await within(dialog).findByText(/selected row 3 is not in the preview/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply 1 row' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Apply 1 row' }))
    expect((await screen.findAllByText('Courier report applied')).length).toBeGreaterThan(0)
  })

  it('does nothing when the file picker is cancelled', async () => {
    const user = userEvent.setup()
    vi.mocked(mockedApi.selectShippingReconciliationFile).mockResolvedValueOnce('')
    renderWithProviders(
      <ShippingImportDialog open onOpenChange={vi.fn()} currency="EGP" />,
    )

    await user.click(screen.getByRole('button', { name: 'Choose report file' }))
    expect(mockedApi.selectShippingReconciliationFile).toHaveBeenCalledTimes(1)
    expect(mockedApi.inspectShippingReconciliation).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Choose report file' })).toBeInTheDocument()
  })
})
