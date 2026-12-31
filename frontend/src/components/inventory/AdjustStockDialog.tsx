import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { formatUnknownError, t } from '../../lib/i18n'
import type { InventoryItem } from '../../lib/types'
import { cn } from '../../lib/utils'
import { AutoBidi, Ltr, RichText } from '../Bidi'
import { Field } from '../shared'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useToast } from '../ui/toast'

const STOCK_REASONS = ['Restock', 'Damaged / lost', 'Correction', 'Other']

export function AdjustStockDialog({
  item,
  onOpenChange,
}: {
  item: Pick<InventoryItem, 'variantId' | 'productName' | 'variantLabel' | 'sku' | 'stockQty'>
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('Restock')
  const [note, setNote] = useState('')
  const [localError, setLocalError] = useState('')

  const parsed = Number(delta)
  const validNumber = delta.trim() !== '' && Number.isInteger(parsed) && parsed !== 0
  const projected = item.stockQty + (Number.isFinite(parsed) ? parsed : 0)

  const mutation = useMutation({
    mutationFn: async () => {
      const value = Number(delta)
      if (!Number.isInteger(value) || value === 0) {
        throw new Error(t('Enter a non-zero whole number for the stock change.'))
      }
      if (item.stockQty + value < 0) {
        throw new Error(t('Stock cannot go below zero. Current stock is {stock}.', { stock: item.stockQty }))
      }
      return api.adjustVariantStock(item.variantId, value, reason, note.trim())
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['inventory'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
      toast({
        title: t('Stock adjusted'),
        description: (
          <RichText
            template={t('{name} now has {stock} units in stock. Logged as “{reason}”.')}
            params={{
              name: `${item.productName}${item.variantLabel ? ` · ${item.variantLabel}` : ''}`,
              stock: item.stockQty + Number(delta),
              reason: t(reason),
            }}
            auto={['name', 'reason']}
          />
        ),
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  function bump(amount: number) {
    const base = Number.isInteger(Number(delta)) ? Number(delta) : 0
    setDelta(String(base + amount))
    setLocalError('')
  }

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Adjust stock')}</DialogTitle>
          <DialogDescription>
            <AutoBidi>{item.productName}</AutoBidi>
            {item.variantLabel && (
              <>
                {' · '}
                <AutoBidi>{item.variantLabel}</AutoBidi>
              </>
            )}{' '}
            · <Ltr className="font-mono">{item.sku}</Ltr>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {errorMessage && (
            <div className="rounded-[10px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <div className="flex items-center justify-between rounded-[8px] border border-border bg-muted/40 px-4 py-3">
            <div>
              <p className="mono-label">{t('Current stock')}</p>
              <p className="mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em] tabular-nums">{item.stockQty}</p>
            </div>
            <div className="text-end">
              <p className="mono-label">{t('New stock')}</p>
              <p
                className={cn(
                  'mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em] tabular-nums',
                  validNumber && projected < 0 ? 'text-destructive' : 'text-foreground',
                )}
              >
                {validNumber ? projected : item.stockQty}
              </p>
            </div>
          </div>
          <Field
            label={t('Stock change')}
            htmlFor="stock-delta"
            hint={t('Positive values add stock, negative values remove it.')}
          >
            <Input
              id="stock-delta"
              value={delta}
              onChange={(e) => {
                setDelta(e.target.value)
                setLocalError('')
              }}
              placeholder={t('e.g. 10 or -3')}
              inputMode="numeric"
              autoFocus
              dir="ltr"
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {[10, 5, 1, -1, -5].map((amount) => (
              <Button
                key={amount}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => bump(amount)}
              >
                {amount > 0 ? `+${amount}` : amount}
              </Button>
            ))}
          </div>
          <Field label={t('Reason')}>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger aria-label={t('Stock adjustment reason')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STOCK_REASONS.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {t(entry)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('Note')} htmlFor="stock-note" hint={t('Optional details saved in stock history.')}>
            <Input
              id="stock-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('e.g. Supplier delivery #104')}
              maxLength={500}
              dir="auto"
            />
          </Field>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button
            type="button"
            disabled={mutation.isPending}
            onClick={() => {
              if (!validNumber) {
                setLocalError(t('Enter a non-zero whole number for the stock change.'))
                return
              }
              if (projected < 0) {
                setLocalError(t('Stock cannot go below zero. Current stock is {stock}.', { stock: item.stockQty }))
                return
              }
              mutation.mutate()
            }}
          >
            {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('Apply change')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

