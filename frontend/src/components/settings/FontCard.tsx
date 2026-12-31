import { Check, Type } from 'lucide-react'
import { FONT_OPTIONS, useFont } from '../../lib/fonts'
import { t } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'

export function FontCard() {
  const { font, setFont } = useFont()

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>{t('Font')}</CardTitle>
            <CardDescription>
              {t(
                'Choose the typeface used for headings, labels and body text. The choice is saved on this device and applies immediately.',
              )}
            </CardDescription>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
            <Type className="h-5 w-5" />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div role="group" aria-label={t('Font')} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FONT_OPTIONS.map((option) => {
            const active = font === option.value
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                aria-label={t(option.label)}
                onClick={() => setFont(option.value)}
                className={cn(
                  'flex flex-col gap-2.5 rounded-[10px] border px-4 py-3.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                  active
                    ? 'border-foreground/25 bg-muted/40 text-foreground'
                    : 'border-border bg-card hover:border-foreground/35 hover:bg-muted/40',
                )}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{t(option.label)}</span>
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
                </span>
                <span
                  aria-hidden="true"
                  style={{ fontFamily: option.previewStack }}
                  className="block truncate text-[1.15rem] leading-snug text-foreground"
                >
                  Meridien · ميريديان 123
                </span>
              </button>
            )
          })}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          {t('All fonts are bundled with the app and work offline.')}
        </p>
      </CardContent>
    </Card>
  )
}
