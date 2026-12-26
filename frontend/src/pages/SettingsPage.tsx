import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Database,
  Download,
  HardDriveDownload,
  Info,
  Languages,
  Loader2,
  Save,
  Store,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import type { Settings } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { formatBytes } from '../lib/utils'
import { ErrorState, Field, LoadingState, PageHeader } from '../components/shared'
import { AddressFieldsCard } from '../components/settings/AddressFieldsCard'
import { CountriesCard } from '../components/settings/CountriesCard'
import { FontCard } from '../components/settings/FontCard'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { useToast } from '../components/ui/toast'

const CURRENCIES = [
  { code: 'USD', label: 'USD — US Dollar' },
  { code: 'EUR', label: 'EUR — Euro' },
  { code: 'GBP', label: 'GBP — British Pound' },
  { code: 'CAD', label: 'CAD — Canadian Dollar' },
  { code: 'AUD', label: 'AUD — Australian Dollar' },
  { code: 'INR', label: 'INR — Indian Rupee' },
  { code: 'PKR', label: 'PKR — Pakistani Rupee' },
  { code: 'AED', label: 'AED — UAE Dirham' },
  { code: 'SAR', label: 'SAR — Saudi Riyal' },
  { code: 'NGN', label: 'NGN — Nigerian Naira' },
  { code: 'ZAR', label: 'ZAR — South African Rand' },
  { code: 'BRL', label: 'BRL — Brazilian Real' },
  { code: 'MXN', label: 'MXN — Mexican Peso' },
  { code: 'SGD', label: 'SGD — Singapore Dollar' },
]

function SettingsForm({ initial }: { initial: Settings }) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [businessName, setBusinessName] = useState(initial.businessName)
  const [currency, setCurrency] = useState(initial.currency)
  const [threshold, setThreshold] = useState(String(initial.lowStockThreshold))
  const [localError, setLocalError] = useState('')

  useEffect(() => {
    setBusinessName(initial.businessName)
    setCurrency(initial.currency)
    setThreshold(String(initial.lowStockThreshold))
  }, [initial.businessName, initial.currency, initial.lowStockThreshold])

  const mutation = useMutation({
    mutationFn: () => {
      if (!businessName.trim()) throw new Error(t('Business name is required.'))
      const parsedThreshold = Number(threshold)
      if (threshold.trim() === '' || !Number.isInteger(parsedThreshold) || parsedThreshold < 0) {
        throw new Error(t('Low-stock threshold must be a whole number of zero or more.'))
      }
      return api.saveSettings({
        businessName: businessName.trim(),
        currency,
        lowStockThreshold: parsedThreshold,
      })
    },
    onSuccess: (saved) => {
      setBusinessName(saved.businessName)
      setCurrency(saved.currency)
      setThreshold(String(saved.lowStockThreshold))
      queryClient.setQueryData(['settings'], saved)
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      toast({
        title: t('Settings saved'),
        description: t('Your business profile and preferences are up to date.'),
        variant: 'success',
      })
    },
  })

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    mutation.mutate()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {errorMessage && (
        <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMessage}
        </div>
      )}
      <Field label={t('Business name')} htmlFor="settings-business" hint={t('Shown across the app and in exports.')}>
        <Input
          id="settings-business"
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
          placeholder={t('e.g. Meridien Goods Co.')}
          maxLength={255}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('Currency')}
          htmlFor="settings-currency"
          hint={t('Used to format every price, order total and export.')}
        >
          <Select value={currency} onValueChange={setCurrency}>
            <SelectTrigger id="settings-currency">
              <SelectValue placeholder={t('Select currency')} />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((option) => (
                <SelectItem key={option.code} value={option.code}>
                  {t(option.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          label={t('Low-stock threshold')}
          htmlFor="settings-threshold"
          hint={t('Products at or below this many units are flagged as low stock.')}
        >
          <Input
            id="settings-threshold"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            inputMode="numeric"
            placeholder="5"
          />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          {t('Save settings')}
        </Button>
      </div>
    </form>
  )
}

function DataCard() {
  const { toast } = useToast()

  const dbQuery = useQuery({
    queryKey: ['database-info'],
    queryFn: () => api.getDatabaseInfo(),
  })

  const backupMutation = useMutation({
    mutationFn: () => api.backupDatabase(),
    onSuccess: (dest) => {
      if (!dest) return
      toast({
        title: t('Backup created'),
        description: t('Database backup saved to {dest}', { dest }),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Backup failed'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  const exportMutation = useMutation({
    mutationFn: () => api.exportOrdersCsv(),
    onSuccess: (dest) => {
      if (!dest) return
      toast({
        title: t('CSV exported'),
        description: t('Orders exported to {dest}', { dest }),
        variant: 'success',
      })
    },
    onError: (error) => {
      toast({ title: t('Export failed'), description: formatUnknownError(error), variant: 'error' })
    },
  })

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>{t('Data & backups')}</CardTitle>
            <CardDescription>
              {t('Everything lives in a single SQLite file on this computer. Back it up regularly and export orders whenever you need them in a spreadsheet.')}
            </CardDescription>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Database className="h-5 w-5" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {dbQuery.isLoading ? (
          <LoadingState label={t('Inspecting local database…')} />
        ) : dbQuery.isError ? (
          <ErrorState
            message={formatUnknownError(dbQuery.error)}
            onRetry={() => void dbQuery.refetch()}
          />
        ) : dbQuery.data ? (
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[0.64rem] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                {t('Database file')}
              </p>
              <span className="rounded-full border border-border bg-card px-2.5 py-0.5 font-mono text-[0.62rem] font-medium text-muted-foreground">
                {formatBytes(dbQuery.data.sizeBytes)}
              </span>
            </div>
            <p className="mt-1.5 break-all font-mono text-xs text-foreground">{dbQuery.data.path}</p>
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col rounded-lg border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <HardDriveDownload className="h-4 w-4 text-primary" />
              {t('Backup database')}
            </div>
            <p className="mt-1.5 flex-1 text-xs leading-relaxed text-muted-foreground">
              {t('Writes a consistent snapshot of the database to a file you choose.')}
            </p>
            <Button
              className="mt-4 self-start"
              variant="outline"
              disabled={backupMutation.isPending}
              onClick={() => backupMutation.mutate()}
            >
              {backupMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {t('Choose backup file…')}
            </Button>
          </div>
          <div className="flex flex-col rounded-lg border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Download className="h-4 w-4 text-primary" />
              {t('Export orders to CSV')}
            </div>
            <p className="mt-1.5 flex-1 text-xs leading-relaxed text-muted-foreground">
              {t('Exports all orders with statuses, totals and line items for spreadsheets.')}
            </p>
            <Button
              className="mt-4 self-start"
              variant="outline"
              disabled={exportMutation.isPending}
              onClick={() => exportMutation.mutate()}
            >
              {exportMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {t('Choose CSV file…')}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function InfoRow({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-4 py-3">
      <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <Icon className="h-4 w-4" />
        {label}
      </div>
      <span className="text-sm font-medium">{value}</span>
    </div>
  )
}

export default function SettingsPage() {
  const settingsQuery = useSettingsQuery()
  const versionQuery = useQuery({
    queryKey: ['app-version'],
    queryFn: () => api.getAppVersion(),
  })
  const { language, setLanguage } = useLanguage()

  return (
    <div>
      <PageHeader
        title={t('Settings')}
        description={t('Configure your business profile, currency preference and local data backups.')}
      />

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle>{t('Business profile')}</CardTitle>
                <CardDescription>
                  {t('These preferences apply across the app immediately after saving.')}
                </CardDescription>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Store className="h-5 w-5" />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {settingsQuery.isLoading ? (
              <LoadingState label={t('Loading settings…')} />
            ) : settingsQuery.isError ? (
              <ErrorState
                message={formatUnknownError(settingsQuery.error)}
                onRetry={() => void settingsQuery.refetch()}
              />
            ) : settingsQuery.data ? (
              <SettingsForm initial={settingsQuery.data} />
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle>{t('Language')}</CardTitle>
                <CardDescription>
                  {t('Choose the app language. Arabic uses a right-to-left layout and English uses left-to-right.')}
                </CardDescription>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Languages className="h-5 w-5" />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={language === 'en' ? 'default' : 'outline'}
                onClick={() => setLanguage('en')}
                aria-pressed={language === 'en'}
              >
                English
              </Button>
              <Button
                type="button"
                variant={language === 'ar' ? 'default' : 'outline'}
                onClick={() => setLanguage('ar')}
                aria-pressed={language === 'ar'}
              >
                العربية
              </Button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              {t('The selected language is saved on this device and applies immediately.')}
            </p>
          </CardContent>
        </Card>

        <FontCard />

        <CountriesCard />

        <AddressFieldsCard />

        <DataCard />

        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle>{t('About Meridien Core')}</CardTitle>
                <CardDescription>{t('Version and licensing information.')}</CardDescription>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <Info className="h-5 w-5" />
              </div>
            </div>
          </CardHeader>
          <CardContent className="grid gap-2.5">
            <InfoRow icon={Info} label={t('Version')} value={versionQuery.data ? `v${versionQuery.data}` : '—'} />
            <InfoRow icon={CheckCircle2} label={t('License')} value={t('MIT (open source)')} />
            <InfoRow icon={Database} label={t('Storage')} value={t('Local SQLite · offline-first')} />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
