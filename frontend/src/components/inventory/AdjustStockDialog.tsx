import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import type { InventoryItem } from '../../lib/types'
import { cn } from '../../lib/utils'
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
        throw new Error('Enter a non-zero whole number for the stock change.')
      }
      if (item.stockQty + value < 0) {
        throw new Error(`Stock cannot go below zero. Current stock is ${item.stockQty}.`)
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
        title: 'Stock adjusted',
        description: `${item.productName}${item.variantLabel ? ` · ${item.variantLabel}` : ''} now has ${
          item.stockQty + Number(delta)
        } units in stock. Logged as “${reason}”.`,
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

  const errorMessage = localError || (mutation.isError ? (mutation.error as Error).message : '')

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust stock</DialogTitle>
          <DialogDescription>
            {item.productName}
            {item.variantLabel ? ` · ${item.variantLabel}` : ''} ·{' '}
            <span className="font-mono">{item.sku}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-3">
            <div>
              <p className="font-mono text-[0.64rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Current stock</p>
              <p className="mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em]">{item.stockQty}</p>
            </div>
            <div className="text-end">
              <p className="font-mono text-[0.64rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">New stock</p>
              <p
                className={cn(
                  'mt-1 font-display text-[1.85rem] font-semibold leading-none tracking-[-0.04em]',
                  validNumber && projected < 0 ? 'text-destructive' : 'text-primary',
                )}
              >
                {validNumber ? projected : item.stockQty}
              </p>
            </div>
          </div>
          <Field
            label="Stock change"
            htmlFor="stock-delta"
            hint="Positive values add stock, negative values remove it."
          >
            <Input
              id="stock-delta"
              value={delta}
              onChange={(e) => {
                setDelta(e.target.value)
                setLocalError('')
              }}
              placeholder="e.g. 10 or -3"
              inputMode="numeric"
              autoFocus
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
          <Field label="Reason">
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger aria-label="Stock adjustment reason">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STOCK_REASONS.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Note" htmlFor="stock-note" hint="Optional details saved in stock history.">
            <Input
              id="stock-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Supplier delivery #104"
              maxLength={500}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={mutation.isPending}
            onClick={() => {
              if (!validNumber) {
                setLocalError('Enter a non-zero whole number for the stock change.')
                return
              }
              if (projected < 0) {
                setLocalError(`Stock cannot go below zero. Current stock is ${item.stockQty}.`)
                return
              }
              mutation.mutate()
            }}
          >
            {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Apply change
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

