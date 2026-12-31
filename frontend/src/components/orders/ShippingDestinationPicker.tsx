import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '../../lib/api'
import { t, useLanguage } from '../../lib/i18n'
import type { ShippingProvider, ShippingZone } from '../../lib/types'
import { AutoBidi } from '../Bidi'
import { Field } from '../shared'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

const ANY_AREA = '__any_area__'

export interface ShippingDestinationValue {
  providerCode: string
  regionId: string
  zoneId: string
  areaId: string
}

export function shippingLabel(
  item: { nameEn: string; nameAr: string } | undefined,
  language: string,
): string {
  if (!item) return ''
  if (language === 'ar') return item.nameAr || item.nameEn
  return item.nameEn || item.nameAr
}

export function ShippingDestinationPicker({
  value,
  onChange,
  providers,
  showProvider = true,
  onZoneChange,
  idPrefix = 'shipping-destination',
  disabled = false,
}: {
  value: ShippingDestinationValue
  onChange: (next: ShippingDestinationValue) => void
  providers: ShippingProvider[]
  showProvider?: boolean
  onZoneChange?: (zone: ShippingZone | null) => void
  idPrefix?: string
  disabled?: boolean
}) {
  const { language } = useLanguage()
  const providerCode = value.providerCode
  const regionId = value.regionId
  const zoneId = value.zoneId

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
  const selectedZone = zones.find((zone) => zone.id === zoneId) ?? null

  useEffect(() => {
    onZoneChange?.(selectedZone)
    // Only notify when the resolved zone identity/price changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedZone?.id, selectedZone?.priceCents, selectedZone?.defaultPriceCents])

  const providerDisabled = disabled || providers.length === 0
  const regionDisabled = disabled || providerCode === '' || regionsQuery.isLoading
  const zoneDisabled = disabled || regionId === '' || zonesQuery.isLoading

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {showProvider && (
        <Field label={t('Shipping company')} htmlFor={`${idPrefix}-provider`}>
          <Select
            value={providerCode || undefined}
            onValueChange={(next) =>
              onChange({ providerCode: next, regionId: '', zoneId: '', areaId: '' })
            }
            disabled={providerDisabled}
          >
            <SelectTrigger id={`${idPrefix}-provider`}>
              <SelectValue placeholder={t('Select shipping company')} />
            </SelectTrigger>
            <SelectContent>
              {providers.map((provider) => (
                <SelectItem key={provider.code} value={provider.code}>
                  <AutoBidi>{shippingLabel(provider, language)}</AutoBidi>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      <Field label={t('Region / governorate')} htmlFor={`${idPrefix}-region`}>
        <Select
          value={regionId || undefined}
          onValueChange={(next) =>
            onChange({ ...value, regionId: next, zoneId: '', areaId: '' })
          }
          disabled={regionDisabled}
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
                <AutoBidi>
                  {language === 'ar' ? region.nameAr || region.nameEn : region.nameEn || region.nameAr}
                </AutoBidi>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t('City / zone')} htmlFor={`${idPrefix}-zone`}>
        <Select
          value={zoneId || undefined}
          onValueChange={(next) =>
            onChange({ ...value, zoneId: next, areaId: '' })
          }
          disabled={zoneDisabled}
        >
          <SelectTrigger id={`${idPrefix}-zone`}>
            <SelectValue
              placeholder={
                regionId === ''
                  ? t('Select region first')
                  : zonesQuery.isLoading
                    ? t('Loading zones…')
                    : t('Select zone')
              }
            />
          </SelectTrigger>
          <SelectContent>
            {zones.map((zone) => (
              <SelectItem key={zone.id} value={zone.id}>
                <AutoBidi>
                  {language === 'ar' ? zone.nameAr || zone.nameEn : zone.nameEn || zone.nameAr}
                </AutoBidi>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      {zoneId !== '' && (areas.length > 0 || areasQuery.isLoading) && (
        <Field label={t('Area / district (optional)')} htmlFor={`${idPrefix}-area`}>
          <Select
            value={value.areaId || ANY_AREA}
            onValueChange={(next) =>
              onChange({ ...value, areaId: next === ANY_AREA ? '' : next })
            }
            disabled={disabled || areasQuery.isLoading}
          >
            <SelectTrigger id={`${idPrefix}-area`}>
              <SelectValue placeholder={t('Whole zone')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_AREA}>{t('Whole zone')}</SelectItem>
              {areas.map((area) => (
                <SelectItem key={area.id} value={area.id}>
                  <AutoBidi>
                    {language === 'ar' ? area.nameAr || area.nameEn : area.nameEn || area.nameAr}
                  </AutoBidi>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      {(regionsQuery.isError || zonesQuery.isError || areasQuery.isError) && (
        <p className="text-xs font-medium text-destructive sm:col-span-2">
          {t('Could not load shipping destinations for this carrier.')}
        </p>
      )}
    </div>
  )
}
