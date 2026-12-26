import { useQuery } from '@tanstack/react-query'
import { Check, Loader2, Pencil, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { t, useLanguage } from '../../lib/i18n'
import type {
  OrderAddress,
  ShippingProvider,
  ShippingZone,
} from '../../lib/types'
import { Field } from '../shared'
import { Button } from '../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import type { ShippingDestinationValue } from './ShippingDestinationPicker'

const ANY_AREA = '__any_area__'

function locationKey(address: OrderAddress | null): string {
  if (!address) return ''
  const l = address.location
  return [
    l.governorateId,
    l.governorateName,
    l.governorateNameAr,
    l.cityId,
    l.cityName,
    l.cityNameAr,
    l.areaId,
    l.areaName,
    l.areaNameAr,
  ].join('|')
}

function displayName(
  item: { nameEn: string; nameAr: string } | undefined,
  language: string,
): string {
  if (!item) return ''
  return language === 'ar' ? item.nameAr || item.nameEn : item.nameEn || item.nameAr
}

/**
 * Resolves the chosen address against the selected carrier's frozen local
 * zoning dataset. Fully matched fields are filled automatically; only missing,
 * ambiguous or overridden fields are shown as selectors.
 */
export function ShippingDestinationResolver({
  providers,
  address,
  value,
  onChange,
  onZoneChange,
  idPrefix = 'ship-order-destination',
  disabled = false,
}: {
  providers: ShippingProvider[]
  address: OrderAddress | null
  value: ShippingDestinationValue
  onChange: (next: ShippingDestinationValue) => void
  onZoneChange?: (zone: ShippingZone | null) => void
  idPrefix?: string
  disabled?: boolean
}) {
  const { language } = useLanguage()
  const providerCode = value.providerCode
  const regionId = value.regionId
  const zoneId = value.zoneId
  const [manualFields, setManualFields] = useState<Set<'region' | 'zone' | 'area'>>(
    () => new Set(),
  )
  const lastAppliedKey = useRef('')
  const addressLookupKey = useMemo(() => locationKey(address), [address])
  const resolutionKey = `${providerCode}|${addressLookupKey}`

  const resolutionQuery = useQuery({
    queryKey: ['shipping-address-resolution', providerCode, addressLookupKey],
    queryFn: () =>
      api.resolveShippingAddress(providerCode, address!.location),
    enabled:
      providerCode !== '' &&
      !!address &&
      typeof api.resolveShippingAddress === 'function',
    staleTime: 30_000,
  })

  const regionsQuery = useQuery({
    queryKey: ['shipping-regions', providerCode],
    queryFn: () => api.listShippingRegions(providerCode),
    enabled: providerCode !== '',
    staleTime: 30_000,
  })
  const zonesQuery = useQuery({
    queryKey: ['shipping-zones', providerCode, regionId],
    queryFn: () => api.listShippingZones(providerCode, regionId),
    enabled: providerCode !== '' && regionId !== '',
    staleTime: 30_000,
  })
  const areasQuery = useQuery({
    queryKey: ['shipping-areas', providerCode, zoneId],
    queryFn: () => api.listShippingAreas(providerCode, zoneId),
    enabled: providerCode !== '' && zoneId !== '',
    staleTime: 30_000,
  })

  const regions = regionsQuery.data ?? []
  const zones = zonesQuery.data ?? []
  const areas = areasQuery.data ?? []
  const resolution = resolutionQuery.data
  const selectedRegion = regions.find((region) => region.id === regionId)
  const selectedZone = zones.find((zone) => zone.id === zoneId) ?? null
  const selectedArea = areas.find((area) => area.id === value.areaId)

  useEffect(() => {
    setManualFields(new Set())
  }, [providerCode, addressLookupKey])

  useEffect(() => {
    onZoneChange?.(selectedZone)
    // Only notify when the resolved zone identity/price changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedZone?.id, selectedZone?.priceCents, selectedZone?.defaultPriceCents])

  useEffect(() => {
    if (!resolutionQuery.isSuccess || !resolution) return
    if (lastAppliedKey.current === resolutionKey) return
    lastAppliedKey.current = resolutionKey
    setManualFields(new Set())
    const next: ShippingDestinationValue = { ...value, providerCode }
    if (!next.regionId && resolution.regionMatched) {
      next.regionId = resolution.regionId
    }
    if (
      next.regionId === resolution.regionId &&
      !next.zoneId &&
      resolution.zoneMatched
    ) {
      next.zoneId = resolution.zoneId
    }
    if (
      next.regionId === resolution.regionId &&
      next.zoneId === resolution.zoneId &&
      !next.areaId &&
      resolution.areaMatched
    ) {
      next.areaId = resolution.areaId
    }
    if (
      next.regionId !== value.regionId ||
      next.zoneId !== value.zoneId ||
      next.areaId !== value.areaId
    ) {
      onChange(next)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolutionQuery.isSuccess, resolution, resolutionKey])

  const regionMatched =
    !!resolution &&
    resolution.regionMatched &&
    resolution.regionId === value.regionId &&
    selectedRegion !== undefined
  const zoneMatched =
    !!resolution &&
    resolution.zoneMatched &&
    resolution.regionId === value.regionId &&
    resolution.zoneId === value.zoneId &&
    selectedZone !== null
  const areaMatched =
    !!resolution &&
    resolution.areaMatched &&
    resolution.zoneId === value.zoneId &&
    resolution.areaId === value.areaId &&
    selectedArea !== undefined
  const fullyMatched = regionMatched && zoneMatched
  const missingRegion = !!resolution && !regionMatched
  const missingZone = !!resolution && regionMatched && !zoneMatched

  function overrideField(field: 'region' | 'zone' | 'area') {
    setManualFields((current) => new Set(current).add(field))
  }

  function clearManual(field: 'region' | 'zone' | 'area') {
    setManualFields((current) => {
      const next = new Set(current)
      next.delete(field)
      return next
    })
  }

  const showRegionSelect =
    !regionId || !regionMatched || manualFields.has('region')
  const showZoneSelect = !!regionId && (!zoneId || !zoneMatched || manualFields.has('zone'))
  const showAreaSelect =
    !!zoneId &&
    (manualFields.has('area') ||
      !areaMatched ||
      areasQuery.isLoading ||
      areas.length > 0)

  return (
    <div className="space-y-3">
      {providers.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('Add or activate a shipping company in Settings before shipping orders.')}
        </p>
      ) : (
        <Field label={t('Shipping company')} htmlFor={`${idPrefix}-provider`}>
          <Select
            value={providerCode || undefined}
            onValueChange={(next) => {
              setManualFields(new Set())
              lastAppliedKey.current = ''
              onChange({ providerCode: next, regionId: '', zoneId: '', areaId: '' })
            }}
            disabled={disabled || providers.length === 0}
          >
            <SelectTrigger id={`${idPrefix}-provider`}>
              <SelectValue placeholder={t('Select shipping company')} />
            </SelectTrigger>
            <SelectContent>
              {providers.map((provider) => (
                <SelectItem key={provider.code} value={provider.code}>
                  {language === 'ar'
                    ? provider.nameAr || provider.nameEn
                    : provider.nameEn || provider.nameAr}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      {!address && (
        <p className="rounded-[12px] border border-dashed border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          {t('Choose an address to resolve the carrier destination.')}
        </p>
      )}

      {address && resolutionQuery.isFetching && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('Matching the address against the local carrier dataset…')}
        </p>
      )}

      {address && resolutionQuery.isError && (
        <p className="rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          {t('Could not match the address automatically. Choose the destination fields manually.')}
        </p>
      )}

      {address && resolution && fullyMatched && (
        <p className="flex items-start gap-1.5 rounded-[12px] border border-success/30 bg-success/10 px-3 py-2 text-xs text-foreground">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
          {t('Address matched automatically. Confirm or change only what differs.')}
        </p>
      )}

      {address && resolution && !fullyMatched && (
        <p className="flex items-start gap-1.5 rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          {missingRegion
            ? t('The region could not be matched. Choose it below.')
            : missingZone
              ? t('The zone could not be matched. Choose it below.')
              : t('Some destination fields need attention. Choose the missing values below.')}
        </p>
      )}

      {providers.length > 0 && address && (
        <div className="space-y-2.5">
          {showRegionSelect ? (
            <Field label={t('Region / governorate')} htmlFor={`${idPrefix}-region`}>
              <Select
                value={regionId || undefined}
                onValueChange={(next) => {
                  clearManual('region')
                  onChange({ ...value, regionId: next, zoneId: '', areaId: '' })
                }}
                disabled={disabled || providerCode === '' || regionsQuery.isLoading}
              >
                <SelectTrigger id={`${idPrefix}-region`}>
                  <SelectValue
                    placeholder={
                      providerCode === ''
                        ? t('Select shipping company first')
                        : regionsQuery.isLoading
                          ? t('Loading regions…')
                          : t('Select region')
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {regions.map((region) => (
                    <SelectItem key={region.id} value={region.id}>
                      {displayName(region, language)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <MatchedField
              label={t('Region / governorate')}
              value={displayName(selectedRegion, language)}
              meta={t('Matched from address')}
              onChange={() => overrideField('region')}
              idPrefix={`${idPrefix}-region`}
            />
          )}

          {regionId !== '' &&
            (showZoneSelect ? (
              <Field label={t('City / zone')} htmlFor={`${idPrefix}-zone`}>
                <Select
                  value={zoneId || undefined}
                  onValueChange={(next) => {
                    clearManual('zone')
                    onChange({ ...value, zoneId: next, areaId: '' })
                  }}
                  disabled={disabled || zonesQuery.isLoading}
                >
                  <SelectTrigger id={`${idPrefix}-zone`}>
                    <SelectValue
                      placeholder={
                        zonesQuery.isLoading ? t('Loading zones…') : t('Select zone')
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {zones.map((zone) => (
                      <SelectItem key={zone.id} value={zone.id}>
                        {language === 'ar'
                          ? zone.nameAr || zone.nameEn
                          : zone.nameEn || zone.nameAr}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : (
              <MatchedField
                label={t('City / zone')}
                value={displayName(selectedZone ?? undefined, language)}
                meta={t('Matched from address')}
                onChange={() => overrideField('zone')}
                idPrefix={`${idPrefix}-zone`}
              />
            ))}

          {zoneId !== '' && showAreaSelect && (
            isAreaConfirmed({
              manual: manualFields.has('area'),
              areaMatched,
              selectedArea,
            }) ? (
              <MatchedField
                label={t('Area / district (optional)')}
                value={displayName(selectedArea, language)}
                meta={t('Matched from address')}
                onChange={() => overrideField('area')}
                idPrefix={`${idPrefix}-area`}
              />
            ) : (
              <Field label={t('Area / district (optional)')} htmlFor={`${idPrefix}-area`}>
                <Select
                  value={value.areaId || ANY_AREA}
                  onValueChange={(next) => {
                    clearManual('area')
                    onChange({ ...value, areaId: next === ANY_AREA ? '' : next })
                  }}
                  disabled={disabled || areasQuery.isLoading}
                >
                  <SelectTrigger id={`${idPrefix}-area`}>
                    <SelectValue placeholder={t('Whole zone')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY_AREA}>{t('Whole zone')}</SelectItem>
                    {areas.map((area) => (
                      <SelectItem key={area.id} value={area.id}>
                        {displayName(area, language)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )
          )}

          {areasQuery.isLoading && zoneId !== '' && (
            <p className="text-xs text-muted-foreground">{t('Loading areas…')}</p>
          )}
        </div>
      )}

      {(regionsQuery.isError || zonesQuery.isError || areasQuery.isError) && (
        <p className="text-xs font-medium text-destructive">
          {t('Could not load shipping destinations for this carrier.')}
        </p>
      )}
    </div>
  )
}

function isAreaConfirmed({
  manual,
  areaMatched,
  selectedArea,
}: {
  manual: boolean
  areaMatched: boolean
  selectedArea: unknown
}): boolean {
  return !manual && areaMatched && !!selectedArea
}

function MatchedField({
  label,
  value,
  meta,
  onChange,
  idPrefix,
}: {
  label: string
  value: string
  meta: string
  onChange: () => void
  idPrefix: string
}) {
  return (
    <div className="rounded-[12px] border border-success/30 bg-success/5 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {label}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Check className="h-3.5 w-3.5 shrink-0 text-success" />
            <span className="break-words">{value}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{meta}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onChange}
          aria-label={`Change ${label} ${idPrefix}`}
        >
          <Pencil className="h-3.5 w-3.5" />
          {t('Change')}
        </Button>
      </div>
    </div>
  )
}
