import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Truck,
  Upload,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { formatUnknownError, t } from '../../lib/i18n'
import type { ShippingProvider, ShippingZone } from '../../lib/types'
import { centsToInput, formatMoney, parseMoneyToCents } from '../../lib/utils'
import { AutoBidi, Ltr, Money, RichText } from '../Bidi'
import { ErrorState, Field, LoadingState } from '../shared'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useToast } from '../ui/toast'

function invalidateShipping(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['shipping-providers'] })
  void queryClient.invalidateQueries({ queryKey: ['shipping-regions'] })
  void queryClient.invalidateQueries({ queryKey: ['shipping-zones'] })
  void queryClient.invalidateQueries({ queryKey: ['shipping-areas'] })
}

function ProviderEditor({
  provider,
  currency,
}: {
  provider: ShippingProvider
  currency: string
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [nameEn, setNameEn] = useState(provider.nameEn)
  const [nameAr, setNameAr] = useState(provider.nameAr)
  const [isActive, setIsActive] = useState(provider.isActive)
  const [priceInput, setPriceInput] = useState(centsToInput(provider.defaultPriceCents))
  const [localError, setLocalError] = useState('')

  useEffect(() => {
    setNameEn(provider.nameEn)
    setNameAr(provider.nameAr)
    setIsActive(provider.isActive)
    setPriceInput(centsToInput(provider.defaultPriceCents))
    setLocalError('')
  }, [provider.code, provider.nameEn, provider.nameAr, provider.isActive, provider.defaultPriceCents])

  const saveMutation = useMutation({
    mutationFn: () => {
      const cents = parseMoneyToCents(priceInput || '0')
      if (cents === null) throw new Error(t('Enter a valid default price with up to 2 decimal places.'))
      return api.updateShippingProvider({
        code: provider.code,
        nameEn: nameEn.trim(),
        nameAr: nameAr.trim(),
        isActive,
        defaultPriceCents: cents,
      })
    },
    onSuccess: () => {
      invalidateShipping(queryClient)
      toast({ title: t('Shipping company saved'), variant: 'success' })
    },
    onError: (error) => setLocalError(formatUnknownError(error)),
  })

  const defaultMutation = useMutation({
    mutationFn: () => api.setDefaultShippingProvider(provider.code),
    onSuccess: () => {
      invalidateShipping(queryClient)
      toast({
        title: t('Default shipping company updated'),
        description: (
          <RichText
            template={t('{name} is now the default shipping company.')}
            params={{ name: provider.nameEn }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Could not update default shipping company'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const importMutation = useMutation({
    mutationFn: async (file: File) => {
      const text = await file.text()
      if (text.length > 8 * 1024 * 1024) {
        throw new Error(t('Dataset file must be 8 MB or smaller.'))
      }
      return api.importShippingDataset(provider.code, text)
    },
    onSuccess: (dataset) => {
      invalidateShipping(queryClient)
      toast({
        title: t('Shipping dataset imported'),
        description: t('{regions} regions · {zones} zones · {areas} areas frozen locally.', {
          regions: dataset.regionCount,
          zones: dataset.cityCount,
          areas: dataset.areaCount,
        }),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Could not import dataset'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const resetMutation = useMutation({
    mutationFn: () => api.resetShippingDataset(provider.code),
    onSuccess: () => {
      invalidateShipping(queryClient)
      toast({
        title: t('Dataset removed'),
        description: (
          <RichText
            template={t('{name} now falls back to the canonical Egypt address map.')}
            params={{ name: provider.nameEn }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Could not reset dataset'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const busy = saveMutation.isPending || importMutation.isPending || resetMutation.isPending

  return (
    <div className="rounded-[10px] border border-border bg-card/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <Truck className="h-4 w-4 text-muted-foreground" />
            <AutoBidi>{provider.nameEn}</AutoBidi>
            {provider.isDefault && (
              <span className="badge inline-block shrink-0 whitespace-nowrap rounded-[6px] border border-border bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {t('Default')}
              </span>
            )}
            {provider.isBuiltin && (
              <span className="badge inline-block shrink-0 whitespace-nowrap rounded-[6px] border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {t('Built in')}
              </span>
            )}
            {!provider.isActive && (
              <span className="badge inline-block shrink-0 whitespace-nowrap rounded-[6px] border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {t('Inactive')}
              </span>
            )}
          </p>
          {provider.nameAr && (
            <p className="mt-0.5 text-xs text-muted-foreground" dir="auto">{provider.nameAr}</p>
          )}
        </div>
        {!provider.isDefault && provider.isActive && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={defaultMutation.isPending}
            onClick={() => defaultMutation.mutate()}
          >
            {defaultMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t('Set as default')}
          </Button>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label={t('Company name (English)')} htmlFor={`shipping-name-en-${provider.code}`}>
          <Input
            id={`shipping-name-en-${provider.code}`}
            value={nameEn}
            onChange={(event) => {
              setNameEn(event.target.value)
              setLocalError('')
            }}
            maxLength={120}
            dir="auto"
          />
        </Field>
        <Field label={t('Company name (Arabic)')} htmlFor={`shipping-name-ar-${provider.code}`}>
          <Input
            id={`shipping-name-ar-${provider.code}`}
            value={nameAr}
            onChange={(event) => setNameAr(event.target.value)}
            maxLength={120}
            dir="rtl"
          />
        </Field>
        <Field
          label={t('Default zone price ({currency})', { currency })}
          htmlFor={`shipping-default-price-${provider.code}`}
          hint={t('Used for any zone without a custom price override.')}
        >
          <Input
            id={`shipping-default-price-${provider.code}`}
            value={priceInput}
            onChange={(event) => {
              setPriceInput(event.target.value)
              setLocalError('')
            }}
            inputMode="decimal"
            placeholder="0.00"
            dir="ltr"
          />
        </Field>
        <div className="flex items-end justify-between gap-3">
          <label className="flex cursor-pointer items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
              className="h-4 w-4 accent-[var(--color-primary)]"
            />
            {t('Available for new orders')}
          </label>
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {t('Save company')}
          </Button>
        </div>
      </div>
      {localError && <p className="mt-2 text-xs font-medium text-destructive">{localError}</p>}

      <div className="mt-4 rounded-[8px] border border-border/80 bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs">
            <p className="font-semibold">{t('Frozen zoning dataset')}</p>
            {provider.dataset ? (
              <p className="mt-1 text-muted-foreground">
                {t('{kind} · v{version} · {regions} regions · {zones} zones · {areas} districts', {
                  kind: provider.dataset.kind || 'carrier_dataset',
                  version: provider.dataset.version,
                  regions: provider.dataset.regionCount,
                  zones: provider.dataset.cityCount,
                  areas: provider.dataset.areaCount,
                })}
                {provider.dataset.partial ? ` · ${t('Partial dataset')}` : ''}
              </p>
            ) : (
              <p className="mt-1 text-muted-foreground">
                {t('No carrier dataset imported. Using the canonical Egypt address map.')}
              </p>
            )}
            {provider.dataset?.licenseNote && (
              <p className="mt-1 text-[11px] text-muted-foreground">{provider.dataset.licenseNote}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) importMutation.mutate(file)
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              {importMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              {t('Import zoning JSON')}
            </Button>
            {provider.dataset && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => resetMutation.mutate()}
              >
                {resetMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                {t('Remove dataset')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function ZonePriceRow({
  providerCode,
  regionId,
  zone,
  currency,
}: {
  providerCode: string
  regionId: string
  zone: ShippingZone
  currency: string
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [value, setValue] = useState(centsToInput(zone.priceCents))
  const [error, setError] = useState('')

  useEffect(() => {
    setValue(centsToInput(zone.priceCents))
    setError('')
  }, [zone.id, zone.priceCents])

  const saveMutation = useMutation({
    mutationFn: () => {
      const cents = parseMoneyToCents(value || '0')
      if (cents === null) throw new Error(t('Enter a valid zone price with up to 2 decimal places.'))
      return api.setShippingZonePrice({
        providerCode,
        regionId,
        zoneId: zone.id,
        priceCents: cents,
      })
    },
    onSuccess: () => {
      invalidateShipping(queryClient)
      toast({ title: t('Zone price saved'), variant: 'success' })
    },
    onError: (err) => setError(formatUnknownError(err)),
  })

  const resetMutation = useMutation({
    mutationFn: () =>
      api.clearShippingZonePrice({ providerCode, regionId, zoneId: zone.id, priceCents: 0 }),
    onSuccess: () => {
      invalidateShipping(queryClient)
      setError('')
      toast({ title: t('Zone price reset to default'), variant: 'success' })
    },
    onError: (err) => setError(formatUnknownError(err)),
  })

  return (
    <div className="rounded-[10px] border border-border bg-card/70 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <AutoBidi className="text-sm font-medium">{zone.nameEn}</AutoBidi>
          {zone.nameAr && (
            <p className="mt-0.5 text-xs text-muted-foreground" dir="auto">{zone.nameAr}</p>
          )}
          <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
            {zone.areaCount} · {t('Default')}{' '}
            <Money cents={zone.defaultPriceCents} currency={currency} />
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Input
              aria-label={t('Price for {zone}', { zone: zone.nameEn })}
              value={value}
              onChange={(event) => {
                setValue(event.target.value)
                setError('')
              }}
              inputMode="decimal"
              className="h-8 w-28"
              dir="ltr"
            />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={saveMutation.isPending || resetMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {t('Save')}
          </Button>
          {zone.hasOverride && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saveMutation.isPending || resetMutation.isPending}
              onClick={() => resetMutation.mutate()}
            >
              {resetMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              {t('Use default')}
            </Button>
          )}
        </div>
      </div>
      {zone.hasOverride && (
        <p className="mt-1 text-[11px] text-muted-foreground">{t('Custom price override')}</p>
      )}
      {error && <p className="mt-1 text-xs font-medium text-destructive">{error}</p>}
    </div>
  )
}

function ZonePricesCard({
  providers,
  currency,
}: {
  providers: ShippingProvider[]
  currency: string
}) {
  const [providerCode, setProviderCode] = useState('')
  const [regionId, setRegionId] = useState('')

  useEffect(() => {
    if (providers.length === 0) return
    if (providers.some((provider) => provider.code === providerCode)) return
    const preferred = providers.find((provider) => provider.isDefault) ?? providers[0]
    setProviderCode(preferred.code)
    setRegionId('')
  }, [providers, providerCode])

  const regionsQuery = useQuery({
    queryKey: ['shipping-regions', providerCode],
    queryFn: () => api.listShippingRegions(providerCode),
    enabled: providerCode !== '',
  })
  const regions = regionsQuery.data ?? []

  useEffect(() => {
    if (regions.length === 0) return
    if (regions.some((region) => region.id === regionId)) return
    setRegionId(regions[0].id)
  }, [regions, regionId])

  const zonesQuery = useQuery({
    queryKey: ['shipping-zones', providerCode, regionId],
    queryFn: () => api.listShippingZones(providerCode, regionId),
    enabled: providerCode !== '' && regionId !== '',
  })
  const zones = zonesQuery.data ?? []

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>{t('Zone pricing')}</CardTitle>
            <CardDescription>
              {t('Set your own delivery prices per carrier zone. Zones without an override use the shipping company default price.')}
            </CardDescription>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
            <Truck className="h-5 w-5" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Shipping company')} htmlFor="zone-price-provider">
            <Select
              value={providerCode || undefined}
              onValueChange={(next) => {
                setProviderCode(next)
                setRegionId('')
              }}
            >
              <SelectTrigger id="zone-price-provider">
                <SelectValue placeholder={t('Select shipping company')} />
              </SelectTrigger>
              <SelectContent>
                {providers.map((provider) => (
                  <SelectItem key={provider.code} value={provider.code}>
                    {provider.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('Region / governorate')} htmlFor="zone-price-region">
            <Select
              value={regionId || undefined}
              onValueChange={setRegionId}
              disabled={providerCode === '' || regionsQuery.isLoading}
            >
              <SelectTrigger id="zone-price-region">
                <SelectValue placeholder={t('Select region')} />
              </SelectTrigger>
              <SelectContent>
                {regions.map((region) => (
                  <SelectItem key={region.id} value={region.id}>
                    {region.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        {zonesQuery.isLoading ? (
          <LoadingState label={t('Loading zones…')} />
        ) : zonesQuery.isError ? (
          <ErrorState message={formatUnknownError(zonesQuery.error)} onRetry={() => void zonesQuery.refetch()} />
        ) : zones.length === 0 ? (
          <p className="rounded-[10px] border border-dashed border-border px-3.5 py-3 text-xs text-muted-foreground">
            {t('Select a shipping company and region to manage zone prices.')}
          </p>
        ) : (
          <div className="space-y-2">
            {zones.map((zone) => (
              <ZonePriceRow
                key={zone.id}
                providerCode={providerCode}
                regionId={regionId}
                zone={zone}
                currency={currency}
              />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function ShippingCard({ currency }: { currency: string }) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [nameEn, setNameEn] = useState('')
  const [nameAr, setNameAr] = useState('')
  const [addError, setAddError] = useState('')

  const providersQuery = useQuery({
    queryKey: ['shipping-providers'],
    queryFn: () => api.listShippingProviders(),
  })
  const providers = providersQuery.data ?? []
  const defaultProvider = providers.find((provider) => provider.isDefault)

  const defaultMutation = useMutation({
    mutationFn: (code: string) => api.setDefaultShippingProvider(code),
    onSuccess: () => {
      invalidateShipping(queryClient)
      toast({ title: t('Default shipping company updated'), variant: 'success' })
    },
    onError: (error) => {
      toast({ title: t('Could not update default shipping company'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const createMutation = useMutation({
    mutationFn: () => {
      if (!nameEn.trim()) throw new Error(t('Shipping company name is required.'))
      return api.createShippingProvider({ nameEn: nameEn.trim(), nameAr: nameAr.trim() })
    },
    onSuccess: (created) => {
      setNameEn('')
      setNameAr('')
      setAddError('')
      invalidateShipping(queryClient)
      toast({
        title: t('Shipping company added'),
        description: (
          <RichText
            template={t('{name} is available for shipping configuration.')}
            params={{ name: created.nameEn }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
    },
    onError: (error) => setAddError(formatUnknownError(error)),
  })

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div>
              <CardTitle>{t('Shipping companies')}</CardTitle>
              <CardDescription>
                {t('Manage local shipping companies, the default company for new orders, and frozen zoning datasets. No carrier API is called.')}
              </CardDescription>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
              <Truck className="h-5 w-5" />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {providersQuery.isLoading ? (
            <LoadingState label={t('Loading shipping companies…')} />
          ) : providersQuery.isError ? (
            <ErrorState
              message={formatUnknownError(providersQuery.error)}
              onRetry={() => void providersQuery.refetch()}
            />
          ) : (
            <>
              <div className="rounded-[10px] border border-border bg-muted/20 p-4">
                <Field label={t('Default shipping company')} htmlFor="default-shipping-provider">
                  <Select
                    value={defaultProvider?.code ?? '__none__'}
                    onValueChange={(next) =>
                      defaultMutation.mutate(next === '__none__' ? '' : next)
                    }
                    disabled={defaultMutation.isPending}
                  >
                    <SelectTrigger id="default-shipping-provider" className="sm:max-w-sm">
                      <SelectValue placeholder={t('No default shipping company')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">{t('No default shipping company')}</SelectItem>
                      {providers
                        .filter((provider) => provider.isActive)
                        .map((provider) => (
                          <SelectItem key={provider.code} value={provider.code}>
                            {provider.nameEn}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </Field>
                <p className="mt-2 text-xs text-muted-foreground">
                  {t('The Shipping workspace uses this company by default when preparing orders.')}
                </p>
              </div>

              <div className="space-y-3">
                {providers.map((provider) => (
                  <ProviderEditor key={provider.code} provider={provider} currency={currency} />
                ))}
                {providers.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t('No shipping companies yet. Add your first carrier below.')}
                  </p>
                )}
              </div>

              <div className="rounded-[10px] border border-dashed border-border bg-card/50 p-4">
                <p className="flex items-center gap-1.5 text-sm font-semibold">
                  <Plus className="h-4 w-4 text-muted-foreground" />
                  {t('Add shipping company')}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('Add your own local carrier, then import its normalized zoning JSON if you have one.')}
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label={t('Company name (English)')} htmlFor="new-shipping-name-en">
                    <Input
                      id="new-shipping-name-en"
                      value={nameEn}
                      onChange={(event) => {
                        setNameEn(event.target.value)
                        setAddError('')
                      }}
                      placeholder={t('e.g. Nile Express')}
                      maxLength={120}
                      dir="auto"
                    />
                  </Field>
                  <Field label={t('Company name (Arabic)')} htmlFor="new-shipping-name-ar">
                    <Input
                      id="new-shipping-name-ar"
                      value={nameAr}
                      onChange={(event) => setNameAr(event.target.value)}
                      placeholder={t('Optional Arabic name')}
                      dir="rtl"
                      maxLength={120}
                    />
                  </Field>
                </div>
                {addError && <p className="mt-2 text-xs font-medium text-destructive">{addError}</p>}
                <Button
                  type="button"
                  className="mt-3"
                  size="sm"
                  disabled={createMutation.isPending}
                  onClick={() => createMutation.mutate()}
                >
                  {createMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {t('Add shipping company')}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <ZonePricesCard providers={providers} currency={currency} />
    </>
  )
}
