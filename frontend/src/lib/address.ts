import type { AddressLocation, CustomerAddress, OrderAddress } from './types'

export function emptyLocation(countryCode = ''): AddressLocation {
  return {
    countryCode,
    countryName: '',
    countryNameAr: '',
    governorateId: '',
    governorateName: '',
    governorateNameAr: '',
    cityId: '',
    cityName: '',
    cityNameAr: '',
    areaId: '',
    areaName: '',
    areaNameAr: '',
    postalCode: '',
  }
}

export function normalizeLocation(location?: Partial<AddressLocation> | null): AddressLocation {
  return {
    ...emptyLocation(),
    ...(location ?? {}),
  }
}

export function localizedName(names: Record<string, string> | undefined, language: string): string {
  if (!names) return ''
  return names[language] || names.en || Object.values(names)[0] || ''
}

export function locationCountryName(location: AddressLocation, language: string): string {
  return language === 'ar'
    ? location.countryNameAr || location.countryName
    : location.countryName
}

export function locationGovernorateName(location: AddressLocation, language: string): string {
  return language === 'ar'
    ? location.governorateNameAr || location.governorateName
    : location.governorateName
}

export function locationCityName(location: AddressLocation, language: string): string {
  return language === 'ar' ? location.cityNameAr || location.cityName : location.cityName
}

export function locationAreaName(location: AddressLocation, language: string): string {
  return language === 'ar' ? location.areaNameAr || location.areaName : location.areaName
}

/** Formats a built-in geographic location from most-specific to country. */
export function formatLocation(location: AddressLocation | null | undefined, language: string): string {
  if (!location) return ''
  const parts = [
    locationAreaName(location, language),
    locationCityName(location, language),
    locationGovernorateName(location, language),
    locationCountryName(location, language),
  ].filter((part) => part.trim() !== '')
  return parts.join(language === 'ar' ? '، ' : ', ')
}

export function isLegacyLocation(location: AddressLocation): boolean {
  return !location.countryCode && !location.governorateId && !location.cityId
}

export function hasAnyLocationText(location: AddressLocation): boolean {
  return Boolean(
    location.countryName ||
      location.governorateName ||
      location.cityName ||
      location.areaName ||
      location.postalCode,
  )
}

export function locationForDisplay(
  address: Pick<CustomerAddress | OrderAddress, 'location'> | null | undefined,
  language: string,
): string {
  return formatLocation(address?.location, language)
}
