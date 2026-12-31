import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileUp, Globe2, Loader2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../lib/api'
import { useLanguage, formatUnknownError, t } from '../../lib/i18n'
import { localizedName } from '../../lib/address'
import { RichText } from '../Bidi'
import { ErrorState, LoadingState } from '../shared'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { useToast } from '../ui/toast'

export function CountriesCard() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { language } = useLanguage()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [fileError, setFileError] = useState('')

  const countriesQuery = useQuery({
    queryKey: ['countries'],
    queryFn: () => api.listCountries(),
  })

  const importMutation = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error(t('Country file must be 5 MB or smaller.'))
      }
      const text = await file.text()
      return api.importCountryPack(text)
    },
    onSuccess: (country) => {
      setFileError('')
      queryClient.setQueryData(['country-pack', country.code], undefined)
      void queryClient.invalidateQueries({ queryKey: ['countries'] })
      void queryClient.invalidateQueries({ queryKey: ['country-pack', country.code] })
      toast({
        title: t('Country data imported'),
        description: (
          <RichText
            template={t('{name} — {regions} governorates/regions, {cities} cities.')}
            params={{
              name: localizedName(country.names, language),
              regions: country.regions,
              cities: country.cities,
            }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
    },
    onError: (error) => {
      const message = formatUnknownError(error)
      setFileError(message)
      toast({
        title: t('Could not import country data'),
        description: message,
        variant: 'error',
      })
    },
  })

  function chooseFile() {
    setFileError('')
    fileInputRef.current?.click()
  }

  function onFileChange(file: File | undefined) {
    if (!file) return
    importMutation.mutate(file)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>{t('Countries & regions')}</CardTitle>
            <CardDescription>
              {t('Government-level address data used by every order. Egypt is built in and works offline. Import more countries from a Meridien country pack file.')}
            </CardDescription>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
            <Globe2 className="h-5 w-5" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {countriesQuery.isLoading ? (
          <LoadingState label={t('Loading country data…')} />
        ) : countriesQuery.isError ? (
          <ErrorState
            message={formatUnknownError(countriesQuery.error)}
            onRetry={() => void countriesQuery.refetch()}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {(countriesQuery.data ?? []).map((country) => (
              <div key={country.code} className="rounded-[10px] border border-border p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold" dir="auto">{localizedName(country.names, language)}</p>
                  <Badge variant="outline">{country.code}</Badge>
                  {country.builtin ? (
                    <Badge variant="secondary">{t('Built in')}</Badge>
                  ) : (
                    <Badge variant="secondary">{t('Imported')}</Badge>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {t('{regions} governorates/regions · {cities} cities · {areas} areas', {
                    regions: country.regions,
                    cities: country.cities,
                    areas: country.areas,
                  })}
                </p>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground tabular-nums">
                  {t('Data version')} {country.version}
                </p>
                {country.attribution && (
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                    {country.attribution}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-dashed border-border p-3.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => onFileChange(event.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            onClick={chooseFile}
            disabled={importMutation.isPending}
          >
            {importMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileUp className="h-4 w-4" />
            )}
            {t('Import country file')}
          </Button>
          <p className="flex-1 text-xs leading-relaxed text-muted-foreground">
            {t('Pack format: JSON with formatVersion 1, country code, localized names and governorates → cities → areas. Downloadable country packs are planned for a future release.')}
          </p>
        </div>
        {fileError && <p className="text-xs font-medium text-destructive">{fileError}</p>}
      </CardContent>
    </Card>
  )
}
