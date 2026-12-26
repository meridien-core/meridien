import { useQuery } from '@tanstack/react-query'
import {
  Boxes,
  Compass,
  LayoutDashboard,
  Languages,
  Moon,
  Package,
  Settings as SettingsIcon,
  ShoppingCart,
  Sun,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import DashboardPage from './pages/DashboardPage'
import ProductsPage from './pages/ProductsPage'
import InventoryPage from './pages/InventoryPage'
import OrdersPage from './pages/OrdersPage'
import CustomersPage from './pages/CustomersPage'
import SettingsPage from './pages/SettingsPage'
import NewOrderPage from './pages/NewOrderPage'
import { api, isBackendAvailable } from './lib/api'
import { useLanguage, t, type Language } from './lib/i18n'
import { useSettingsQuery } from './lib/use-settings'
import type { PageKey } from './lib/types'
import { cn } from './lib/utils'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './components/ui/alert-dialog'

type Theme = 'light' | 'dark'

interface NavItem {
  key: PageKey
  label: string
  icon: LucideIcon
  description: string
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, description: 'Overview & sales' },
  { key: 'products', label: 'Products', icon: Package, description: 'Catalog & pricing' },
  { key: 'inventory', label: 'Inventory', icon: Boxes, description: 'Stock & ledger' },
  { key: 'orders', label: 'Orders', icon: ShoppingCart, description: 'Checkout & fulfilment' },
  { key: 'customers', label: 'Customers', icon: Users, description: 'People & history' },
  { key: 'settings', label: 'Settings', icon: SettingsIcon, description: 'Profile & backups' },
]

const MOBILE_NAV_ITEMS = NAV_ITEMS.filter((item) => item.key !== 'inventory')

const PAGE_KEYS = new Set<PageKey>(NAV_ITEMS.map((item) => item.key))

function readHash(): PageKey {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  if (raw === 'orders/new') return 'new-order'
  return PAGE_KEYS.has(raw as PageKey) ? (raw as PageKey) : 'dashboard'
}

function initialTheme(): Theme {
  const stored = window.localStorage.getItem('meridien-theme')
  if (stored === 'light' || stored === 'dark') return stored
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function useTheme() {
  const [theme, setTheme] = useState<Theme>(initialTheme)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    window.localStorage.setItem('meridien-theme', theme)
  }, [theme])

  return {
    theme,
    toggle: () => setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
  }
}

function BackendUnavailable() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12 text-foreground">
      <div className="w-full max-w-lg rounded-[18px] border border-border bg-card p-8 text-center shadow-[var(--shadow-soft)]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] bg-foreground text-background">
          <Compass className="h-6 w-6" />
        </div>
        <h1 className="mt-5 text-[1.5rem] font-semibold tracking-[-0.035em]">{t('Meridien ERP desktop backend is not connected')}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {t('This screen needs the local Go backend provided by Wails. Launch the desktop app with')}{' '}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">wails dev</code>{' '}
          {t('or run a built Meridien ERP binary instead of opening the frontend dev server directly.')}
        </p>
        <div className="mt-5 rounded-lg border border-border bg-muted/40 px-4 py-3 text-start text-xs leading-relaxed text-muted-foreground">
          <p className="font-semibold text-foreground">{t('Building from source')}</p>
          <p className="mt-1 font-mono">go install github.com/wailsapp/wails/v2/cmd/wails@latest</p>
          <p className="font-mono">wails dev</p>
        </div>
      </div>
    </div>
  )
}

function Sidebar({
  page,
  onNavigate,
  theme,
  onToggleTheme,
  language,
  onToggleLanguage,
  version,
}: {
  page: PageKey
  onNavigate: (page: PageKey) => void
  theme: Theme
  onToggleTheme: () => void
  language: Language
  onToggleLanguage: () => void
  version?: string
}) {
  return (
    <aside className="fixed inset-y-0 start-0 z-40 hidden w-64 flex-col border-e border-sidebar-border bg-sidebar/95 text-sidebar-foreground backdrop-blur lg:flex">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-foreground text-background">
          <Compass className="h-[18px] w-[18px]" />
        </div>
        <div className="min-w-0">
          <p className="font-display text-[1.05rem] font-semibold leading-tight tracking-[-0.03em] text-foreground">{t('Meridien ERP')}</p>
          <p className="mt-0.5 truncate font-mono text-[0.58rem] font-medium uppercase tracking-[0.1em] text-muted-foreground">
            {t('Local workspace')}
          </p>
        </div>
      </div>

      <div className="mx-5 mb-3 h-px bg-border" />

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-1" aria-label={t('Main navigation')}>
        {NAV_ITEMS.map((item) => {
          const active = page === item.key || (page === 'new-order' && item.key === 'orders')
          const Icon = item.icon
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate(item.key)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'group relative flex w-full items-center gap-3 rounded-full px-3.5 py-2.5 text-start text-sm transition-colors',
                active
                  ? 'bg-primary/10 font-semibold text-primary'
                  : 'font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              {active && (
                <span className="absolute start-0 top-1/2 h-1.5 w-1.5 -ms-1.5 -translate-y-1/2 rounded-full bg-primary" />
              )}
              <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground')} />
              <span className="min-w-0 flex-1">
                <span className="block leading-tight">{t(item.label)}</span>
                <span
                  className={cn(
                    'mt-0.5 block truncate font-mono text-[0.58rem] font-medium uppercase tracking-[0.08em]',
                    active ? 'text-primary/75' : 'text-muted-foreground',
                  )}
                >
                  {t(item.description)}
                </span>
              </span>
            </button>
          )
        })}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            title={theme === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')}
            className="flex h-10 flex-1 items-center justify-center gap-2 rounded-full border border-border px-3 text-sm font-medium text-sidebar-foreground transition-colors hover:border-foreground hover:bg-card hover:text-foreground"
          >
            {theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            {theme === 'dark' ? t('Dark') : t('Light')}
          </button>
          <button
            type="button"
            onClick={onToggleLanguage}
            title={t('Switch language')}
            aria-label={t('Switch language')}
            className="flex h-10 flex-1 items-center justify-center gap-2 rounded-full border border-border px-3 text-sm font-medium text-sidebar-foreground transition-colors hover:border-foreground hover:bg-card hover:text-foreground"
          >
            <Languages className="h-4 w-4" />
            {language === 'ar' ? 'English' : 'العربية'}
          </button>
        </div>
        <p className="px-3 pb-1 pt-3 font-mono text-[0.58rem] leading-relaxed tracking-[0.04em] text-muted-foreground">
          {version ? `${t('MERIDIEN ERP')} v${version}` : t('MERIDIEN ERP')} · {t('DATA STAYS ON THIS DEVICE')}
        </p>
      </div>
    </aside>
  )
}

export default function App() {
  const backendAvailable = isBackendAvailable()
  const { theme, toggle } = useTheme()
  const { language, setLanguage } = useLanguage()
  const { data: settings } = useSettingsQuery()
  const [page, setPage] = useState<PageKey>(readHash)
  const [pendingNavigation, setPendingNavigation] = useState<PageKey | null>(null)

  useEffect(() => {
    if (!backendAvailable) return
    const onHashChange = () => setPage(readHash())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [backendAvailable])

  const versionQuery = useQuery({
    queryKey: ['app-version'],
    queryFn: () => api.getAppVersion(),
    enabled: backendAvailable,
    staleTime: Infinity,
  })

  function commitNavigation(next: PageKey) {
    setPage(next)
    const hash = next === 'new-order' ? '#/orders/new' : `#/${next}`
    if (window.location.hash !== hash) {
      window.history.replaceState(null, '', hash)
    }
  }

  function navigate(next: PageKey, force = false) {
    if (!force && page === 'new-order' && next !== 'new-order') {
      setPendingNavigation(next)
      return
    }
    commitNavigation(next)
  }

  if (!backendAvailable) {
    return <BackendUnavailable />
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Sidebar
        page={page}
        onNavigate={navigate}
        theme={theme}
        onToggleTheme={toggle}
        language={language}
        onToggleLanguage={() => setLanguage(language === 'ar' ? 'en' : 'ar')}
        version={versionQuery.data}
      />

      <div className="flex min-h-screen flex-col lg:ps-64">
        <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-foreground text-background">
                <Compass className="h-4 w-4" />
              </div>
              <span className="font-display text-[1rem] font-semibold tracking-[-0.03em]">{t('Meridien ERP')}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}
                className="flex h-9 items-center gap-1.5 rounded-full border border-border px-3 font-mono text-[0.62rem] font-semibold uppercase tracking-[0.06em] text-muted-foreground transition-colors hover:border-foreground hover:bg-card hover:text-foreground"
                aria-label={t('Switch language')}
              >
                <Languages className="h-4 w-4" />
                {language === 'ar' ? 'English' : 'العربية'}
              </button>
              <button
                type="button"
                onClick={toggle}
                className="rounded-full border border-border p-2 text-muted-foreground transition-colors hover:border-foreground hover:bg-card hover:text-foreground"
                aria-label={theme === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')}
              >
                {theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-8 lg:pt-8">
          {(page === 'products' || page === 'inventory') && (
            <div className="mb-5 inline-flex rounded-full border border-border bg-card p-1 lg:hidden" role="tablist" aria-label={t('Catalog and inventory')}>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'products'}
                onClick={() => navigate('products')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
                  page === 'products'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Package className="h-3.5 w-3.5" />
                {t('Catalog')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'inventory'}
                onClick={() => navigate('inventory')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
                  page === 'inventory'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Boxes className="h-3.5 w-3.5" />
                {t('Inventory')}
              </button>
            </div>
          )}
          {page === 'dashboard' && <DashboardPage onNavigate={navigate} />}
          {page === 'products' && <ProductsPage onNavigate={navigate} />}
          {page === 'inventory' && <InventoryPage onNavigate={navigate} />}
          {page === 'orders' && <OrdersPage onNavigate={navigate} />}
          {page === 'new-order' && (
            <NewOrderPage
              currency={settings?.currency ?? 'USD'}
              onBack={() => navigate('orders')}
              onPlaced={() => navigate('orders', true)}
            />
          )}
          {page === 'customers' && <CustomersPage />}
          {page === 'settings' && <SettingsPage />}
        </main>

        {page !== 'new-order' && (
        <nav
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-sidebar/95 pb-[max(0.4rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur lg:hidden"
          aria-label={t('Main navigation')}
        >
          {MOBILE_NAV_ITEMS.map((item) => {
            const active =
              page === item.key ||
              (item.key === 'products' && page === 'inventory')
            const Icon = item.icon
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate(item.key)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-1 px-1 py-1.5 text-[0.62rem] font-medium leading-none transition-colors',
                  active ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {active && (
                  <span className="absolute left-1/2 top-0 h-0.5 w-6 -translate-x-1/2 rounded-full bg-primary" />
                )}
                <Icon className={cn('h-[19px] w-[19px]', active && 'stroke-[2.2]')} />
                {t(item.label)}
              </button>
            )
          })}
        </nav>
        )}
      </div>

      <AlertDialog
        open={pendingNavigation !== null}
        onOpenChange={(open) => {
          if (!open) setPendingNavigation(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Discard this unsaved order?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('Your changes to this order will be lost if you leave this page.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Keep editing')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const next = pendingNavigation
                setPendingNavigation(null)
                if (next) commitNavigation(next)
              }}
            >
              {t('Discard and leave')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
