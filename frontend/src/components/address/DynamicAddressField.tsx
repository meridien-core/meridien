import { CheckSquare } from 'lucide-react'
import { t } from '../../lib/i18n'
import type { AddressFieldDefinition } from '../../lib/types'
import { AutoBidi } from '../Bidi'
import { Field } from '../shared'
import { Input, Textarea } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

const UNSET = '__unset__'

/** Renders one user-defined address field (see Settings → Address fields). */
export function DynamicAddressField({
  def,
  value,
  onChange,
}: {
  def: AddressFieldDefinition
  value: string
  onChange: (value: string) => void
}) {
  const id = `address-field-${def.id}`
  const label = `${def.name}${def.required ? ' *' : ''}`

  if (def.fieldType === 'checkbox') {
    const checked = value === 'true'
    return (
      <label
        htmlFor={id}
        className="flex cursor-pointer items-center justify-between gap-3 self-end rounded-[8px] border border-border bg-card px-3.5 py-2.5"
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          <CheckSquare className="h-3.5 w-3.5 text-muted-foreground" />
          <AutoBidi>{label}</AutoBidi>
        </span>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked ? 'true' : '')}
          className="h-4 w-4 accent-[var(--primary)]"
        />
      </label>
    )
  }

  if (def.fieldType === 'textarea') {
    return (
      <Field label={label} htmlFor={id} className="sm:col-span-2">
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder={t('Enter {name}', { name: def.name.toLowerCase() })}
          dir="auto"
        />
      </Field>
    )
  }

  if (def.fieldType === 'dropdown') {
    return (
      <Field label={label} htmlFor={id}>
        <Select value={value || UNSET} onValueChange={(next) => onChange(next === UNSET ? '' : next)}>
          <SelectTrigger id={id}>
            <SelectValue placeholder={t('Select…')} />
          </SelectTrigger>
          <SelectContent>
            {!def.required && (
              <SelectItem value={UNSET}>
                <span className="text-muted-foreground">{t('Not set')}</span>
              </SelectItem>
            )}
            {def.options.map((option) => (
              <SelectItem key={option} value={option}>
                <AutoBidi>{option}</AutoBidi>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    )
  }

  return (
    <Field label={label} htmlFor={id}>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode={def.fieldType === 'number' ? 'decimal' : undefined}
        maxLength={def.fieldType === 'number' ? 50 : 255}
        placeholder={t('Enter {name}', { name: def.name.toLowerCase() })}
        dir={def.fieldType === 'number' ? 'ltr' : 'auto'}
      />
    </Field>
  )
}
