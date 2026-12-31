import { Check, Sun, Moon } from 'lucide-react'
import { useTheme } from '../../lib/theme'
import { t } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
] as const

export function ThemeCard() {
  const { theme, setTheme } = useTheme()

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>{t('Theme')}</CardTitle>
            <CardDescription>
              {t('Choose a light or dark appearance. The choice is saved on this device and applies immediately.')}
            </CardDescription>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
            {theme === 'dark' ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div role="group" aria-label={t('Theme')} className="grid gap-3 sm:grid-cols-2">
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon
            const active = theme === option.value
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => setTheme(option.value)}
                className={cn(
                  'flex items-center justify-between gap-3 rounded-[10px] border px-4 py-3.5 text-start text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                  active
                    ? 'border-foreground/25 bg-muted/40 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:border-foreground/35 hover:bg-muted/40 hover:text-foreground',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={cn('h-4 w-4', active ? 'text-foreground' : 'text-muted-foreground')} />
                  {t(option.label)}
                </span>
                <span
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                    active
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border text-transparent',
                  )}
                >
                  <Check className="h-3 w-3" />
                </span>
              </button>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
