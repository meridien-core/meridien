import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Database,
  Download,
  HardDriveDownload,
  Info,
  Languages,
  Loader2,
  MapPin,
  Save,
  ShoppingCart,
  Store,
  Truck,
  type LucideIcon,
} from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react'
import { api } from '../lib/api'
import { formatUnknownError, t, useLanguage } from '../lib/i18n'
import type { Settings } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { centsToInput, cn, formatBytes, parseMoneyToCents } from '../lib/utils'
import { RichText } from '../components/Bidi'
import { ErrorState, Field, LoadingState, PageHeader } from '../components/shared'
import { AddressFieldsCard } from '../components/settings/AddressFieldsCard'
import { CountriesCard } from '../components/settings/CountriesCard'
import { FontCard } from '../components/settings/FontCard'
import { ShippingCard } from '../components/settings/ShippingCard'
import { ThemeCard } from '../components/settings/ThemeCard'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Input, Textarea } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { useToast } from '../components/ui/toast'

const CURRENCIES = [
  { code: 'EGP', label: 'EGP — Egyptian Pound' },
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

type CategoryKey = 'business' | 'orders' | 'shipping' | 'appearance' | 'addresses' | 'data' | 'about'

export const CATEGORIES: Array<{
  key: CategoryKey
  label: string
  description: string
  icon: LucideIcon
}> = [
  { key: 'business', label: 'Business profile', description: 'Profile, contact & currency', icon: Store },
  { key: 'orders', label: 'Orders & inventory', description: 'Defaults & stock alerts', icon: ShoppingCart },
  { key: 'shipping', label: 'Shipping', description: 'Companies, datasets & zone pricing', icon: Truck },
  { key: 'appearance', label: 'Language & appearance', description: 'Language, theme & font', icon: Languages },
  { key: 'addresses', label: 'Addresses', description: 'Countries & address fields', icon: MapPin },
  { key: 'data', label: 'Data & backups', description: 'Local database & exports', icon: Database },
  { key: 'about', label: 'About', description: 'Version & license', icon: Info },
]

function useSaveSettings() {
  const queryClient = useQueryClient()
  const { toast } = useToast()

  return useMutation({
    mutationFn: (next: Settings) => api.saveSettings(next),
    onSuccess: (saved) => {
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
}

function BusinessSettingsForm({
  initial,
  onDirtyChange,
}: {
  initial: Settings
  onDirtyChange?: (dirty: boolean) => void
}) {
  const mutation = useSaveSettings()
  const [businessName, setBusinessName] = useState(initial.businessName)
  const [currency, setCurrency] = useState(initial.currency)
  const [phone, setPhone] = useState(initial.businessPhone)
  const [email, setEmail] = useState(initial.businessEmail)
  const [address, setAddress] = useState(initial.businessAddress)
  const [taxNumber, setTaxNumber] = useState(initial.taxRegistrationNumber)
  const [localError, setLocalError] = useState('')

  useEffect(() => {
    setBusinessName(initial.businessName)
    setCurrency(initial.currency)
    setPhone(initial.businessPhone)
    setEmail(initial.businessEmail)
    setAddress(initial.businessAddress)
    setTaxNumber(initial.taxRegistrationNumber)
  }, [
    initial.businessName,
    initial.currency,
    initial.businessPhone,
    initial.businessEmail,
    initial.businessAddress,
    initial.taxRegistrationNumber,
  ])

  const dirty =
    businessName !== initial.businessName ||
    currency !== initial.currency ||
    phone !== initial.businessPhone ||
    email !== initial.businessEmail ||
    address !== initial.businessAddress ||
    taxNumber !== initial.taxRegistrationNumber

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    if (!businessName.trim()) {
      setLocalError(t('Business name is required.'))
      return
    }
    const trimmedEmail = email.trim()
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setLocalError(t('Enter a valid business email or leave the field empty.'))
      return
    }
    mutation.mutate({
      ...initial,
      businessName: businessName.trim(),
      currency,
      businessPhone: phone.trim(),
      businessEmail: trimmedEmail,
      businessAddress: address.trim(),
      taxRegistrationNumber: taxNumber.trim(),
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {errorMessage && (
        <div className="rounded-[10px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
          {errorMessage}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('Business name')}
          htmlFor="settings-business"
          hint={t('Shown across the app and in exports.')}
          className="sm:col-span-2"
        >
          <Input
            id="settings-business"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder={t('e.g. Meridien Goods Co.')}
            maxLength={255}
            dir="auto"
          />
        </Field>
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
        <Field label={t('Phone')} htmlFor="settings-phone" hint={t('Optional.')}>
          <Input
            id="settings-phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder={t('e.g. +20 100 000 0000')}
            maxLength={50}
            dir="ltr"
          />
        </Field>
        <Field label={t('Business email')} htmlFor="settings-email" hint={t('Optional.')}>
          <Input
            id="settings-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('e.g. hello@business.com')}
            maxLength={255}
            dir="ltr"
          />
        </Field>
        <Field label={t('Tax registration number')} htmlFor="settings-tax" hint={t('Optional.')}>
          <Input
            id="settings-tax"
            value={taxNumber}
            onChange={(e) => setTaxNumber(e.target.value)}
            placeholder={t('e.g. VAT / TRN number')}
            maxLength={100}
            dir="ltr"
          />
        </Field>
        <Field
          label={t('Business address')}
          htmlFor="settings-address"
          hint={t('Optional. Shown on business documents and exports.')}
          className="sm:col-span-2"
        >
          <Textarea
            id="settings-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={t('e.g. 12 Nile Street, Cairo')}
            maxLength={500}
            rows={2}
            dir="auto"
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

function OperationsSettingsForm({
  initial,
  onDirtyChange,
}: {
  initial: Settings
  onDirtyChange?: (dirty: boolean) => void
}) {
  const mutation = useSaveSettings()
  const [threshold, setThreshold] = useState(String(initial.lowStockThreshold))
  const [deliveryFee, setDeliveryFee] = useState(centsToInput(initial.defaultDeliveryFeeCents))
  const [localError, setLocalError] = useState('')

  useEffect(() => {
    setThreshold(String(initial.lowStockThreshold))
    setDeliveryFee(centsToInput(initial.defaultDeliveryFeeCents))
  }, [initial.lowStockThreshold, initial.defaultDeliveryFeeCents])

  const dirty =
    threshold !== String(initial.lowStockThreshold) ||
    deliveryFee !== centsToInput(initial.defaultDeliveryFeeCents)

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    const parsedThreshold = Number(threshold)
    if (threshold.trim() === '' || !Number.isInteger(parsedThreshold) || parsedThreshold < 0) {
      setLocalError(t('Low-stock threshold must be a whole number of zero or more.'))
      return
    }
    const trimmedFee = deliveryFee.trim()
    const parsedFee = trimmedFee === '' ? 0 : parseMoneyToCents(trimmedFee)
    if (parsedFee === null) {
      setLocalError(t('Enter a valid default delivery fee with up to 2 decimal places.'))
      return
    }
    mutation.mutate({
      ...initial,
      lowStockThreshold: parsedThreshold,
      defaultDeliveryFeeCents: parsedFee,
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {errorMessage && (
        <div className="rounded-[10px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
          {errorMessage}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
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
            dir="ltr"
          />
        </Field>
        <Field
          label={t('Default delivery fee ({currency})', { currency: initial.currency })}
          htmlFor="settings-delivery-fee"
          hint={t('Pre-filled on new orders with a delivery address. Leave empty or 0.00 for free delivery.')}
        >
          <Input
            id="settings-delivery-fee"
            value={deliveryFee}
            onChange={(e) => setDeliveryFee(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            dir="ltr"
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

function LanguageCard() {
  const { language, setLanguage } = useLanguage()
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>{t('Language')}</CardTitle>
            <CardDescription>
              {t('Choose the app language. Arabic uses a right-to-left layout and English uses left-to-right.')}
            </CardDescription>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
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
        description: (
          <RichText
            template={t('Database backup saved to {dest}')}
            params={{ dest }}
            ltr={['dest']}
          />
        ),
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
        description: (
          <RichText template={t('Orders exported to {dest}')} params={{ dest }} ltr={['dest']} />
        ),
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
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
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
          <div className="rounded-[10px] border border-border bg-muted/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="mono-label">
                {t('Database file')}
              </p>
              <span className="rounded-[6px] border border-border bg-card px-2.5 py-0.5 font-mono text-[0.62rem] font-medium text-muted-foreground tabular-nums">
                {formatBytes(dbQuery.data.sizeBytes)}
              </span>
            </div>
            <p dir="ltr" className="mt-1.5 break-all text-start font-mono text-xs text-foreground">{dbQuery.data.path}</p>
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col rounded-[8px] border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <HardDriveDownload className="h-4 w-4 text-muted-foreground" />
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
          <div className="flex flex-col rounded-[8px] border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Download className="h-4 w-4 text-muted-foreground" />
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
    <div className="flex items-center justify-between gap-4 rounded-[8px] border border-border px-4 py-3">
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
  const [activeCategory, setActiveCategory] = useState<CategoryKey>('business')
  const [dirty, setDirty] = useState(false)
  const [pendingCategory, setPendingCategory] = useState<CategoryKey | null>(null)
  const { language } = useLanguage()
  const handleDirtyChange = useCallback((value: boolean) => setDirty(value), [])

  useEffect(() => () => setDirty(false), [])

  function requestCategory(next: CategoryKey, focus = false): boolean {
    if (next === activeCategory) return true
    if (dirty) {
      setPendingCategory(next)
      return false
    }
    setDirty(false)
    setActiveCategory(next)
    if (focus) {
      requestAnimationFrame(() => document.getElementById(`settings-tab-${next}`)?.focus())
    }
    return true
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLElement>) {
    const current = CATEGORIES.findIndex((category) => category.key === activeCategory)
    if (current < 0) return
    const step = language === 'ar' ? -1 : 1
    let next = current
    if (event.key === 'ArrowRight') next = (current + step + CATEGORIES.length) % CATEGORIES.length
    else if (event.key === 'ArrowLeft') next = (current - step + CATEGORIES.length) % CATEGORIES.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = CATEGORIES.length - 1
    else return
    event.preventDefault()
    requestCategory(CATEGORIES[next].key, true)
  }

  function confirmDiscard() {
    const next = pendingCategory
    setPendingCategory(null)
    setDirty(false)
    if (!next) return
    setActiveCategory(next)
    requestAnimationFrame(() => document.getElementById(`settings-tab-${next}`)?.focus())
  }

  function renderSettingsForm(Form: typeof BusinessSettingsForm | typeof OperationsSettingsForm) {
    if (settingsQuery.isLoading) return <LoadingState label={t('Loading settings…')} />
    if (settingsQuery.isError) {
      return (
        <ErrorState
          message={formatUnknownError(settingsQuery.error)}
          onRetry={() => void settingsQuery.refetch()}
        />
      )
    }
    if (!settingsQuery.data) return null
    return <Form initial={settingsQuery.data} onDirtyChange={handleDirtyChange} />
  }

  return (
    <div>
      <PageHeader title={t('Settings')} />

      <div className="grid gap-6 lg:grid-cols-[230px_minmax(0,1fr)] lg:items-start">
        <div
          role="tablist"
          aria-label={t('Settings categories')}
          onKeyDown={handleTabKeyDown}
          className="flex gap-2 overflow-x-auto pb-1 lg:sticky lg:top-6 lg:flex-col lg:overflow-visible lg:pb-0"
        >
          {CATEGORIES.map((category) => {
            const Icon = category.icon
            const active = activeCategory === category.key
            return (
              <button
                key={category.key}
                id={`settings-tab-${category.key}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`settings-panel-${category.key}`}
                tabIndex={active ? 0 : -1}
                onClick={() => requestCategory(category.key)}
                className={cn(
                  'flex shrink-0 items-center gap-2.5 rounded-[8px] border px-3 py-2 text-start transition-colors lg:w-full',
                  active
                    ? 'border-border bg-card text-foreground'
                    : 'border-transparent text-muted-foreground hover:border-border hover:bg-card hover:text-foreground',
                )}
              >
                <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-foreground' : 'text-muted-foreground')} />
                <span className="min-w-0 whitespace-nowrap text-sm font-semibold leading-tight">
                  {t(category.label)}
                </span>
              </button>
            )
          })}
        </div>

        <div
          role="tabpanel"
          id={`settings-panel-${activeCategory}`}
          aria-labelledby={`settings-tab-${activeCategory}`}
          className="min-w-0 space-y-6"
        >
          {activeCategory === 'business' && (
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <CardTitle>{t('Business profile')}</CardTitle>
                    <CardDescription>
                      {t('These preferences apply across the app immediately after saving.')}
                    </CardDescription>
                  </div>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
                    <Store className="h-5 w-5" />
                  </div>
                </div>
              </CardHeader>
              <CardContent>{renderSettingsForm(BusinessSettingsForm)}</CardContent>
            </Card>
          )}

          {activeCategory === 'orders' && (
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <CardTitle>{t('Orders & inventory defaults')}</CardTitle>
                    <CardDescription>
                      {t('Set stock alerts and the delivery fee suggested on new orders.')}
                    </CardDescription>
                  </div>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
                    <ShoppingCart className="h-5 w-5" />
                  </div>
                </div>
              </CardHeader>
              <CardContent>{renderSettingsForm(OperationsSettingsForm)}</CardContent>
            </Card>
          )}

          {activeCategory === 'shipping' && (
            <ShippingCard currency={settingsQuery.data?.currency ?? 'EGP'} />
          )}

          {activeCategory === 'appearance' && (
            <>
              <LanguageCard />
              <ThemeCard />
              <FontCard />
            </>
          )}

          {activeCategory === 'addresses' && (
            <>
              <CountriesCard />
              <AddressFieldsCard />
            </>
          )}

          {activeCategory === 'data' && <DataCard />}

          {activeCategory === 'about' && (
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <CardTitle>{t('About Meridien Core')}</CardTitle>
                    <CardDescription>{t('Version and licensing information.')}</CardDescription>
                  </div>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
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
          )}
        </div>
      </div>

      <AlertDialog
        open={pendingCategory !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCategory(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Discard unsaved settings?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('Your settings changes on this tab will be lost if you switch categories.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Keep editing')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDiscard}>
              {t('Discard changes')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
