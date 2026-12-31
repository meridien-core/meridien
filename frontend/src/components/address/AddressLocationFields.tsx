import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '../../lib/api'
import { t, useLanguage } from '../../lib/i18n'
import type { AddressLocation, CountryPack, CountrySummary } from '../../lib/types'
import {
  emptyLocation,
  hasAnyLocationText,
  isLegacyLocation,
  localizedName,
} from '../../lib/address'
import { AutoBidi } from '../Bidi'
import { Field } from '../shared'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

/** Fetches the installed country list and a country pack for address forms. */
export function useCountryData(countryCode: string) {
  const countriesQuery = useQuery({
    queryKey: ['countries'],
    queryFn: () => api.listCountries(),
    staleTime: 30_000,
  })
  const packQuery = useQuery({
    queryKey: ['country-pack', countryCode],
    queryFn: () => api.getCountryPack(countryCode),
    enabled: countryCode !== '',
    staleTime: 60_000,
  })
  return { countriesQuery, packQuery }
}

export function CountryLabel({
  pack,
  level,
  fallback,
  language,
}: {
  pack: CountryPack | undefined
  level: string
  fallback: string
  language: string
}) {
  const label = pack?.labels?.[level]?.[language] || pack?.labels?.[level]?.en || fallback
  return <>{t(label)}</>
}

export function AddressLocationFields({
  value,
  onChange,
  idPrefix,
  countries,
  pack,
  existing = false,
}: {
  value: AddressLocation
  onChange: (location: AddressLocation) => void
  idPrefix: string
  countries: CountrySummary[]
  pack: CountryPack | undefined
  /** Existing pre-geography saved addresses keep working as legacy text. */
  existing?: boolean
}) {
  const { language } = useLanguage()
  const legacy = !value.countryCode && (existing || (isLegacyLocation(value) && hasAnyLocationText(value)))

  // New addresses default to Egypt (or the first installed country) as soon as
  // country data is available.
  useEffect(() => {
    if (value.countryCode || legacy || countries.length === 0) return
    const preferred = countries.find((country) => country.code === 'EG') ?? countries[0]
    onChange({
      ...value,
      countryCode: preferred.code,
      countryName: localizedName(preferred.names, 'en'),
      countryNameAr: localizedName(preferred.names, 'ar'),
    })
  }, [countries, legacy, onChange, value])

  const region = pack?.regions.find((entry) => entry.id === value.governorateId)
  const city = region?.cities.find((entry) => entry.id === value.cityId)
  const areas = city?.areas ?? []

  function selectCountry(code: string) {
    const country = countries.find((entry) => entry.code === code)
    onChange({
      ...emptyLocation(code),
      postalCode: value.postalCode,
      countryName: localizedName(country?.names, 'en'),
      countryNameAr: localizedName(country?.names, 'ar'),
    })
  }

  function selectGovernorate(governorateId: string) {
    const selected = pack?.regions.find((entry) => entry.id === governorateId)
    const country = countries.find((entry) => entry.code === value.countryCode)
    onChange({
      ...emptyLocation(value.countryCode),
      countryName: value.countryName || localizedName(country?.names, 'en'),
      countryNameAr: value.countryNameAr || localizedName(country?.names, 'ar'),
      postalCode: value.postalCode,
      governorateId,
      governorateName: localizedName(selected?.names, 'en'),
      governorateNameAr: localizedName(selected?.names, 'ar'),
    })
  }

  function selectCity(cityId: string) {
    const selected = region?.cities.find((entry) => entry.id === cityId)
    onChange({
      ...value,
      cityId,
      cityName: localizedName(selected?.names, 'en'),
      cityNameAr: localizedName(selected?.names, 'ar'),
      areaId: '',
      areaName: '',
      areaNameAr: '',
    })
  }

  function selectArea(areaId: string) {
    if (areaId === '__other__') {
      onChange({ ...value, areaId: '', areaName: '', areaNameAr: '' })
      return
    }
    const selected = areas.find((entry) => entry.id === areaId)
    onChange({
      ...value,
      areaId,
      areaName: localizedName(selected?.names, 'en'),
      areaNameAr: localizedName(selected?.names, 'ar'),
    })
  }

  const regionLabel = pack?.labels?.admin1?.[language] || pack?.labels?.admin1?.en || t('Governorate / State / Province')
  const cityLabel = pack?.labels?.admin2?.[language] || pack?.labels?.admin2?.en || t('City / Locality')
  const areaLabel = pack?.labels?.area?.[language] || pack?.labels?.area?.en || t('Area / District')

  return (
    <div className="space-y-3">
      {legacy && (
        <p className="rounded-[8px] border border-warning/30 bg-warning-soft px-3 py-2 text-xs leading-relaxed text-foreground">
          {t('This is a legacy address. Choose a country and location below to upgrade it, or keep the existing text as-is.')}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Country')} htmlFor={`${idPrefix}-country`}>
          <Select value={value.countryCode || undefined} onValueChange={selectCountry}>
            <SelectTrigger id={`${idPrefix}-country`}>
              <SelectValue placeholder={t('Select country')} />
            </SelectTrigger>
            <SelectContent>
              {countries.map((country) => (
                <SelectItem key={country.code} value={country.code}>
                  <AutoBidi>
                    {localizedName(country.names, language)}
                    {localizedName(country.names, language) !== country.code ? ` (${country.code})` : ''}
                  </AutoBidi>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label={regionLabel} htmlFor={`${idPrefix}-governorate`}>
          <Select
            value={value.governorateId || undefined}
            onValueChange={selectGovernorate}
            disabled={!value.countryCode || !pack}
          >
            <SelectTrigger id={`${idPrefix}-governorate`}>
              <SelectValue placeholder={pack ? t('Select governorate / region') : t('Select country first')} />
            </SelectTrigger>
            <SelectContent>
              {(pack?.regions ?? []).map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  <AutoBidi>{localizedName(entry.names, language)}</AutoBidi>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label={cityLabel} htmlFor={`${idPrefix}-city`}>
          <Select
            value={value.cityId || undefined}
            onValueChange={selectCity}
            disabled={!region}
          >
            <SelectTrigger id={`${idPrefix}-city`}>
              <SelectValue placeholder={region ? t('Select city / locality') : t('Select governorate first')} />
            </SelectTrigger>
            <SelectContent>
              {(region?.cities ?? []).map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  <AutoBidi>{localizedName(entry.names, language)}</AutoBidi>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {areas.length > 0 ? (
          <Field label={areaLabel} htmlFor={`${idPrefix}-area`} hint={t('Optional. Choose Other to type a neighborhood not listed.')}>
            <Select
              value={value.areaId || (value.areaName ? '__other__' : undefined)}
              onValueChange={selectArea}
              disabled={!city}
            >
              <SelectTrigger id={`${idPrefix}-area`}>
                <SelectValue placeholder={t('Select area / district')} />
              </SelectTrigger>
              <SelectContent>
                {areas.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {localizedName(entry.names, language)}
                  </SelectItem>
                ))}
                <SelectItem value="__other__">{t('Other area')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        ) : (
          <Field label={areaLabel} htmlFor={`${idPrefix}-area-text`} hint={t('Optional.')}>
            <Input
              id={`${idPrefix}-area-text`}
              value={value.areaName}
              onChange={(e) =>
                onChange({ ...value, areaId: '', areaName: e.target.value, areaNameAr: e.target.value })
              }
              placeholder={t('e.g. Maadi, Zamalek, Downtown')}
              maxLength={120}
              dir="auto"
            />
          </Field>
        )}

        {areas.length > 0 && value.areaId === '' && (
          <Field label={t('Other area name')} htmlFor={`${idPrefix}-area-other`} hint={t('Optional free-text area.')}>
            <Input
              id={`${idPrefix}-area-other`}
              value={value.areaName}
              onChange={(e) =>
                onChange({ ...value, areaId: '', areaName: e.target.value, areaNameAr: e.target.value })
              }
              placeholder={t('Type the area / district')}
              maxLength={120}
              dir="auto"
            />
          </Field>
        )}

        <Field label={t('Postal code')} htmlFor={`${idPrefix}-postal`} hint={t('Optional.')}>
          <Input
            id={`${idPrefix}-postal`}
            value={value.postalCode}
            onChange={(e) => onChange({ ...value, postalCode: e.target.value })}
            placeholder={t('e.g. 11511')}
            maxLength={20}
            dir="ltr"
          />
        </Field>

        {legacy && (
          <Field label={t('Legacy city / area text')} htmlFor={`${idPrefix}-legacy`} hint={t('Kept from the old custom fields.')}>
            <Input
              id={`${idPrefix}-legacy`}
              value={[value.cityName, value.areaName].filter(Boolean).join(' · ')}
              readOnly
              dir="auto"
            />
          </Field>
        )}
      </div>
    </div>
  )
}
