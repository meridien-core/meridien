import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { t } from '../../lib/i18n'
import { cn } from '../../lib/utils'

type ToastVariant = 'default' | 'success' | 'error'

interface ToastItem {
  id: number
  title: ReactNode
  description?: ReactNode
  variant: ToastVariant
}

interface ToastContextValue {
  toast: (input: { title: ReactNode; description?: ReactNode; variant?: ToastVariant }) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

let nextToastId = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])

  const toast = useCallback<ToastContextValue['toast']>(
    ({ title, description, variant = 'default' }) => {
      const id = nextToastId++
      setToasts((current) => [...current.slice(-3), { id, title, description, variant }])
      window.setTimeout(() => dismiss(id), variant === 'error' ? 6500 : 4500)
    },
    [dismiss],
  )

  const value = useMemo(() => ({ toast }), [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-24 end-4 z-[200] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-4">
        {toasts.map((item) => (
          <div
            key={item.id}
            className={cn(
              'toast-item pointer-events-auto flex items-start gap-3 rounded-[10px] border border-border bg-popover p-4 text-popover-foreground shadow-[var(--shadow)]',
              item.variant === 'success' && 'border-success/30',
              item.variant === 'error' && 'border-destructive/30',
            )}
            role="status"
          >
            {item.variant === 'success' && <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />}
            {item.variant === 'error' && <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />}
            {item.variant === 'default' && <Info className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-tight">{item.title}</p>
              {item.description && (
                <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">
                  {item.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="rounded-[6px] p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
              aria-label={t('Dismiss notification')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}
