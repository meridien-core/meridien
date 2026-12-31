import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlignLeft,
  CheckSquare,
  ChevronDown,
  Eye,
  EyeOff,
  GripVertical,
  Hash,
  ListFilter,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Type,
  type LucideIcon,
} from 'lucide-react'
import { Fragment, useState, type FormEvent } from 'react'
import { api } from '../../lib/api'
import { formatUnknownError, t } from '../../lib/i18n'
import type { AddressFieldDefinition, AddressFieldType } from '../../lib/types'
import { cn } from '../../lib/utils'
import { AutoBidi, Ltr, RichText } from '../Bidi'
import { EmptyState, ErrorState, Field, Skeleton } from '../shared'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Input, Textarea } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useToast } from '../ui/toast'

export const FIELD_TYPE_META: Record<AddressFieldType, { label: string; icon: LucideIcon }> = {
  text: { label: 'Text', icon: Type },
  textarea: { label: 'Long text', icon: AlignLeft },
  number: { label: 'Number', icon: Hash },
  dropdown: { label: 'Dropdown', icon: ListFilter },
  checkbox: { label: 'Checkbox', icon: CheckSquare },
}

const FIELD_TYPES: AddressFieldType[] = ['text', 'textarea', 'number', 'dropdown', 'checkbox']

function FieldFormDialog({
  field,
  onOpenChange,
}: {
  field: AddressFieldDefinition | null
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [name, setName] = useState(field?.name ?? '')
  const [fieldType, setFieldType] = useState<AddressFieldType>(field?.fieldType ?? 'text')
  const [required, setRequired] = useState(field?.required ?? false)
  const [optionsText, setOptionsText] = useState((field?.options ?? []).join('\n'))
  const [localError, setLocalError] = useState('')

  const mutation = useMutation({
    mutationFn: () => {
      const trimmedName = name.trim()
      if (!trimmedName) throw new Error(t('Field name is required.'))
      const options = optionsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      if (fieldType === 'dropdown' && options.length === 0) {
        throw new Error(t('Add at least one dropdown option, one per line.'))
      }
      const payload = {
        name: trimmedName,
        fieldType,
        required,
        enabled: field?.enabled ?? true,
        options: fieldType === 'dropdown' ? options : [],
      }
      return field
        ? api.updateAddressField({ id: field.id, ...payload })
        : api.createAddressField(payload)
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['address-fields'] })
      toast({
        title: field ? t('Field updated') : t('Field added'),
        description: (
          <RichText
            template={t('“{name}” is now available on customer addresses.')}
            params={{ name: saved.name }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  const errorMessage = localError || (mutation.isError ? formatUnknownError(mutation.error) : '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    mutation.mutate()
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{field ? t('Edit address field') : t('Add address field')}</DialogTitle>
          <DialogDescription>
            {t('Custom fields appear on every customer address form in the order shown here.')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMessage && (
            <div className="rounded-[10px] border border-destructive/25 bg-destructive-soft px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <Field label={t('Field name')} htmlFor="address-field-name">
            <Input
              id="address-field-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('e.g. City')}
              maxLength={100}
              autoFocus
              dir="auto"
            />
          </Field>
          <Field label={t('Field type')} htmlFor="address-field-type">
            <Select value={fieldType} onValueChange={(value) => setFieldType(value as AddressFieldType)}>
              <SelectTrigger id="address-field-type">
                <SelectValue placeholder={t('Select type')} />
              </SelectTrigger>
              <SelectContent>
                {FIELD_TYPES.map((type) => {
                  const Icon = FIELD_TYPE_META[type].icon
                  return (
                    <SelectItem key={type} value={type}>
                      <span className="flex items-center gap-2">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                        {t(FIELD_TYPE_META[type].label)}
                      </span>
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          </Field>
          {fieldType === 'dropdown' && (
            <Field
              label={t('Options')}
              htmlFor="address-field-options"
              hint={t('One option per line. These become the dropdown choices.')}
            >
              <Textarea
                id="address-field-options"
                value={optionsText}
                onChange={(e) => setOptionsText(e.target.value)}
                placeholder={'North\nSouth\nEast'}
                rows={4}
                dir="auto"
              />
            </Field>
          )}
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[8px] border border-border px-3.5 py-3">
            <span>
              <span className="block text-sm font-medium">{t('Required')}</span>
              <span className="block text-xs text-muted-foreground">
                {t('Every address must fill this field.')}
              </span>
            </span>
            <input
              type="checkbox"
              checked={required}
              onChange={(e) => setRequired(e.target.checked)}
              className="h-4 w-4 accent-[var(--primary)]"
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {field ? t('Save changes') : t('Add field')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function SortableFieldRow({
  field,
  onEdit,
  onRemove,
  onToggle,
  busy,
}: {
  field: AddressFieldDefinition
  onEdit: () => void
  onRemove: () => void
  onToggle: () => void
  busy: boolean
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: field.id,
  })
  const Icon = FIELD_TYPE_META[field.fieldType].icon

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'flex items-center gap-2 rounded-[8px] border border-border bg-card px-2.5 py-2.5 sm:gap-3 sm:px-3',
        isDragging && 'relative z-10 shadow-[var(--shadow)] ring-2 ring-ring/30',
        !field.enabled && 'bg-muted/40',
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="flex h-8 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-[6px] text-muted-foreground transition hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 active:cursor-grabbing"
        aria-label={t('Reorder {name}', { name: field.name })}
        title={t('Drag to reorder')}
      >
        <GripVertical className="h-4 w-4" />
      </button>

      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
        <Icon className="h-4 w-4" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <AutoBidi className={cn('truncate text-sm font-semibold', !field.enabled && 'text-muted-foreground')}>
            {field.name}
          </AutoBidi>
          <Badge variant="outline">{t(FIELD_TYPE_META[field.fieldType].label)}</Badge>
          {field.required && <Badge variant="warning">{t('Required')}</Badge>}
          {!field.enabled && <Badge variant="muted">{t('Hidden')}</Badge>}
        </div>
        {field.fieldType === 'dropdown' && field.options.length > 0 && (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {field.options.map((option, index) => (
              <Fragment key={option}>
                {index > 0 && ' · '}
                <AutoBidi>{option}</AutoBidi>
              </Fragment>
            ))}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggle}
          disabled={busy}
          title={field.enabled ? t('Hide field from forms') : t('Show field on forms')}
          aria-label={field.enabled ? t('Hide {name}', { name: field.name }) : t('Show {name}', { name: field.name })}
          aria-pressed={field.enabled}
        >
          {field.enabled ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onEdit}
          title={t('Edit field')}
          aria-label={t('Edit {name}', { name: field.name })}
        >
          <Pencil className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onRemove}
          title={t('Remove field')}
          aria-label={t('Remove {name}', { name: field.name })}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}

export function AddressFieldsCard() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AddressFieldDefinition | null>(null)
  const [removing, setRemoving] = useState<AddressFieldDefinition | null>(null)
  const [dragEnabled, setDragEnabled] = useState(true)

  const fieldsQuery = useQuery({
    queryKey: ['address-fields'],
    queryFn: () => api.listAddressFields(),
  })

  const fields = fieldsQuery.data ?? []

  const reorderMutation = useMutation({
    mutationFn: (ids: string[]) => api.reorderAddressFields(ids),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['address-fields'] })
    },
    onError: (error) => {
      toast({
        title: t('Could not reorder fields'),
        description: formatUnknownError(error),
        variant: 'error',
      })
      void queryClient.invalidateQueries({ queryKey: ['address-fields'] })
    },
  })

  const toggleMutation = useMutation({
    mutationFn: (field: AddressFieldDefinition) =>
      api.updateAddressField({
        id: field.id,
        name: field.name,
        fieldType: field.fieldType,
        required: field.required,
        enabled: !field.enabled,
        options: field.options,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['address-fields'] })
    },
    onError: (error) => {
      toast({
        title: t('Could not update field'),
        description: formatUnknownError(error),
        variant: 'error',
      })
    },
  })

  const removeMutation = useMutation({
    mutationFn: (id: string) => api.removeAddressField(id),
    onSuccess: (deleted, id) => {
      const field = fields.find((f) => f.id === id)
      void queryClient.invalidateQueries({ queryKey: ['address-fields'] })
      const fieldName = field?.name ?? t('Field')
      toast({
        title: deleted ? t('Field removed') : t('Field hidden'),
        description: deleted ? (
          <RichText
            template={t('“{name}” was deleted.')}
            params={{ name: fieldName }}
            auto={['name']}
          />
        ) : (
          <RichText
            template={t('“{name}” had saved values, so it was hidden from forms and its data is preserved.')}
            params={{ name: fieldName }}
            auto={['name']}
          />
        ),
        variant: 'success',
      })
      setRemoving(null)
    },
    onError: (error) => {
      toast({
        title: t('Could not remove field'),
        description: formatUnknownError(error),
        variant: 'error',
      })
    },
  })

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    setDragEnabled(true)
    if (!over || active.id === over.id) return
    const oldIndex = fields.findIndex((f) => f.id === active.id)
    const newIndex = fields.findIndex((f) => f.id === over.id)
    if (oldIndex < 0 || newIndex < 0) return
    const next = arrayMove(fields, oldIndex, newIndex)
    queryClient.setQueryData(['address-fields'], next)
    reorderMutation.mutate(next.map((f) => f.id))
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>{t('Address fields')}</CardTitle>
            <CardDescription>
              {t('Add or remove extra fields shown on every customer address — like City, Area or a delivery zone. Drag rows to change their order.')}
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditing(null)
              setFormOpen(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            {t('Add field')}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {fieldsQuery.isLoading ? (
          <div className="space-y-2.5">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-[62px] w-full" />
            ))}
          </div>
        ) : fieldsQuery.isError ? (
          <ErrorState
            message={formatUnknownError(fieldsQuery.error)}
            onRetry={() => void fieldsQuery.refetch()}
          />
        ) : fields.length === 0 ? (
          <EmptyState
            icon={ListFilter}
            title={t('No custom address fields')}
            description={t('Addresses always include Label, Address line 1 and Address line 2 / Landmark. Add fields here for anything else you want to record.')}
            className="py-10"
            action={
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                {t('Add field')}
              </Button>
            }
          />
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={() => setDragEnabled(false)}
            onDragEnd={handleDragEnd}
            onDragCancel={() => setDragEnabled(true)}
          >
            <SortableContext items={fields.map((f) => f.id)} strategy={verticalListSortingStrategy}>
              <div className={cn('space-y-2.5', !dragEnabled && 'select-none')}>
                {fields.map((field) => (
                  <SortableFieldRow
                    key={field.id}
                    field={field}
                    busy={toggleMutation.isPending || removeMutation.isPending}
                    onEdit={() => {
                      setEditing(field)
                      setFormOpen(true)
                    }}
                    onRemove={() => setRemoving(field)}
                    onToggle={() => toggleMutation.mutate(field)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <ChevronDown className="h-3.5 w-3.5" />
          {t('Removing a field that already has values hides it instead of deleting those values.')}
        </p>
      </CardContent>

      {formOpen && (
        <FieldFormDialog
          field={editing}
          onOpenChange={(open) => {
            setFormOpen(open)
            if (!open) setEditing(null)
          }}
        />
      )}

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Remove “{name}”?', { name: removing?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('If no addresses use this field it is deleted permanently. If any address already has a value, the field is hidden from forms and the saved values are kept.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={removeMutation.isPending}
              onClick={() => removing && removeMutation.mutate(removing.id)}
            >
              {removeMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('Remove field')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
