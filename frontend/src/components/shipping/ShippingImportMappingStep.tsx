import { AlertTriangle, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react'
import { t } from '../../lib/i18n'
import type {
  ShippingImportInspection,
  ShippingImportMapping,
  ShippingProvider,
} from '../../lib/types'
import { AutoBidi, Ltr } from '../Bidi'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Label } from '../ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { MAPPING_FIELDS, type MappingField } from './shippingImport'
import { ImportNotice } from './ShippingImportUi'

export function ShippingImportMappingStep({
  inspection,
  mapping,
  providerCode,
  providers,
  language,
  mappingError,
  previewError,
  busy,
  previewPending,
  onChooseFile,
  onUpdateMappingField,
  onProviderChange,
  onCancel,
  onPreview,
}: {
  inspection: ShippingImportInspection
  mapping: ShippingImportMapping
  providerCode: string
  providers: ShippingProvider[]
  language: string
  mappingError: string | null
  previewError: string | null
  busy: boolean
  previewPending: boolean
  onChooseFile: () => void
  onUpdateMappingField: (field: MappingField, raw: string) => void
  onProviderChange: (code: string) => void
  onCancel: () => void
  onPreview: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-muted/40 px-3 py-2 text-sm">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex min-w-0 items-center gap-2 font-medium">
            <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Ltr className="truncate">{inspection.fileName}</Ltr>
          </span>
          <Badge variant="outline">{inspection.format.toUpperCase()}</Badge>
          <span className="text-xs text-muted-foreground tabular-nums">
            {t('{count} rows', { count: inspection.rowCount })}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {t('{count} columns', { count: inspection.columns.length })}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={onChooseFile}
        >
          {t('Change file')}
        </Button>
      </div>

      {inspection.previouslyImported && (
        <ImportNotice batch={inspection.previouslyImported} showFile />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {MAPPING_FIELDS.map((field) => {
          const value = mapping[field.key]
          return (
            <div key={field.key} className="flex flex-col gap-1.5">
              <Label htmlFor={`import-map-${field.key}`}>{t(field.label)}</Label>
              <select
                id={`import-map-${field.key}`}
                value={value === null || value === undefined ? '' : String(value)}
                onChange={(event) => onUpdateMappingField(field.key, event.target.value)}
                className="flex h-10 w-full rounded-[8px] border border-input bg-card px-3 py-1 text-sm text-foreground transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
              >
                <option value="">{t('Not mapped')}</option>
                {inspection.columns.map((column, index) => (
                  <option key={`${field.key}-${index}`} value={String(index)}>
                    {index + 1}. {column || t('Column {number}', { number: index + 1 })}
                  </option>
                ))}
              </select>
            </div>
          )
        })}
      </div>

      <div className="grid gap-1.5 sm:max-w-xs">
        <Label htmlFor="import-provider-filter">{t('Carrier filter (optional)')}</Label>
        <select
          id="import-provider-filter"
          value={providerCode}
          onChange={(event) => onProviderChange(event.target.value)}
          className="flex h-10 w-full rounded-[8px] border border-input bg-card px-3 py-1 text-sm text-foreground transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
        >
          <option value="">{t('Any carrier')}</option>
          {providers.map((provider) => (
            <option key={provider.code} value={provider.code}>
              {language === 'ar' ? provider.nameAr || provider.nameEn : provider.nameEn}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          {t('When set, rows for orders shipped with another carrier are rejected.')}
        </p>
      </div>

      {mappingError && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
          <AlertTriangle className="h-3.5 w-3.5" />
          {t(mappingError)}
        </p>
      )}

      {inspection.columns.length > 0 && (
        <div className="overflow-hidden rounded-[8px] border border-border">
          <div className="border-b border-border bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
            {t('Sample rows')}
          </div>
          <div className="max-h-48 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-12">{t('Row')}</TableHead>
                  {inspection.columns.map((column, index) => (
                    <TableHead key={`${column}-${index}`}>
                      <AutoBidi>{column || t('Column {number}', { number: index + 1 })}</AutoBidi>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {inspection.sampleRows.slice(0, 5).map((row, rowIndex) => (
                  <TableRow key={rowIndex}>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {rowIndex + 2}
                    </TableCell>
                    {inspection.columns.map((_, columnIndex) => (
                      <TableCell key={columnIndex} className="max-w-[220px] truncate text-xs">
                        <AutoBidi>{row[columnIndex] ?? ''}</AutoBidi>
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {previewError && (
        <div className="flex items-start gap-2 rounded-[8px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="break-words">{previewError}</span>
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button type="button" disabled={Boolean(mappingError) || busy} onClick={onPreview}>
          {previewPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          {t('Preview')}
        </Button>
      </DialogFooter>
    </div>
  )
}
