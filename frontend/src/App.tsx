import { useQuery } from '@tanstack/react-query'
import {
  Compass,
  LayoutDashboard,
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
import OrdersPage from './pages/OrdersPage'
import CustomersPage from './pages/CustomersPage'
import SettingsPage from './pages/SettingsPage'
import { api, isBackendAvailable } from './lib/api'
import type { PageKey } from './lib/types'
import { cn } from './lib/utils'

type Theme = 'light' | 'dark'

interface NavItem {
  key: PageKey
  label: string
  icon: LucideIcon
  description: string
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, description: 'Overview & sales' },
  { key: 'products', label: 'Products', icon: Package, description: 'Catalog & stock' },
  { key: 'orders', label: 'Orders', icon: ShoppingCart, description: 'Checkout & fulfilment' },
  { key: 'customers', label: 'Customers', icon: Users, description: 'People & history' },
  { key: 'settings', label: 'Settings', icon: SettingsIcon, description: 'Profile & backups' },
]

const PAGE_KEYS = new Set<PageKey>(NAV_ITEMS.map((item) => item.key))

function readHash(): PageKey {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0] as PageKey
  return PAGE_KEYS.has(raw) ? raw : 'dashboard'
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
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Compass className="h-6 w-6" />
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight">Meridien ERP desktop backend is not connected</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          This screen needs the local Go backend provided by Wails. Launch the desktop app with{' '}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">wails dev</code> or run a built
          Meridien ERP binary instead of opening the frontend dev server directly.
        </p>
        <div className="mt-5 rounded-lg border border-border bg-muted/40 px-4 py-3 text-left text-xs leading-relaxed text-muted-foreground">
          <p className="font-semibold text-foreground">Building from source</p>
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
  version,
}: {
  page: PageKey
  onNavigate: (page: PageKey) => void
  theme: Theme
  onToggleTheme: () => void
  version?: string
}) {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex">
      <div className="flex items-center gap-3 px-5 pb-4 pt-6">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <Compass className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-semibold leading-tight tracking-tight text-foreground">Meridien ERP</p>
          <p className="text-[11px] text-muted-foreground">Local business workspace</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const active = page === item.key
          const Icon = item.icon
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate(item.key)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors',
                active
                  ? 'bg-primary/10 font-semibold text-primary'
                  : 'font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground')} />
              <span className="min-w-0 flex-1">
                <span className="block leading-tight">{item.label}</span>
                <span
                  className={cn(
                    'mt-0.5 block truncate text-[11px] font-normal',
                    active ? 'text-primary/75' : 'text-muted-foreground',
                  )}
                >
                  {item.description}
                </span>
              </span>
            </button>
          )
        })}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <button
          type="button"
          onClick={onToggleTheme}
          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <span className="flex items-center gap-2.5">
            {theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            {theme === 'dark' ? 'Dark theme' : 'Light theme'}
          </span>
          <span className="text-[11px] font-normal text-muted-foreground">Switch</span>
        </button>
        <p className="px-3 pb-1 pt-2 text-[11px] text-muted-foreground">
          {version ? `Meridien ERP v${version}` : 'Meridien ERP'} · data stays on this device
        </p>
      </div>
    </aside>
  )
}

export default function App() {
  const backendAvailable = isBackendAvailable()
  const { theme, toggle } = useTheme()
  const [page, setPage] = useState<PageKey>(readHash)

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

  function navigate(next: PageKey) {
    setPage(next)
    if (window.location.hash !== `#/${next}`) {
      window.history.replaceState(null, '', `#/${next}`)
    }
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
        version={versionQuery.data}
      />

      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Compass className="h-4 w-4" />
              </div>
              <span className="text-sm font-semibold tracking-tight">Meridien ERP</span>
            </div>
            <button
              type="button"
              onClick={toggle}
              className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
          <nav
            className="flex gap-1 overflow-x-auto px-3 pb-2.5"
            aria-label="Mobile navigation"
          >
            {NAV_ITEMS.map((item) => {
              const active = page === item.key
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigate(item.key)}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary/10 text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              )
            })}
          </nav>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {page === 'dashboard' && <DashboardPage onNavigate={navigate} />}
          {page === 'products' && <ProductsPage />}
          {page === 'orders' && <OrdersPage />}
          {page === 'customers' && <CustomersPage />}
          {page === 'settings' && <SettingsPage />}
        </main>
      </div>
    </div>
  )
}
