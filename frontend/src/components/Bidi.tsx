import { Fragment, type ReactNode } from 'react'
import { cn, formatMoney } from '../lib/utils'

/** Forces left-to-right ordering for structured tokens such as IDs, SKUs, phones, and emails. */
export function Ltr({
  children,
  className,
  title,
}: {
  children: ReactNode
  className?: string
  title?: string
}) {
  return (
    <bdi dir="ltr" title={title} className={cn('bidi-ltr', className)}>
      {children}
    </bdi>
  )
}

/** Isolates free-form user text while letting its own direction resolve naturally. */
export function AutoBidi({
  children,
  className,
  title,
}: {
  children: ReactNode
  className?: string
  title?: string
}) {
  return (
    <bdi dir="auto" title={title} className={cn('bidi-auto', className)}>
      {children}
    </bdi>
  )
}

/**
 * Renders a translated template string with isolated inline tokens.
 * Keys listed in `ltr` also absorb a leading `#` (e.g. `Order #{id}`).
 */
export function RichText({
  template,
  params,
  ltr = [],
  auto = [],
}: {
  template: string
  params?: Record<string, ReactNode>
  ltr?: string[]
  auto?: string[]
}) {
  if (!params) return <>{template}</>
  const parts: ReactNode[] = []
  const pattern = /(#?)\{(\w+)\}/g
  let last = 0
  let index = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(template)) !== null) {
    if (match.index > last) parts.push(template.slice(last, match.index))
    const prefix = match[1]
    const key = match[2]
    const value = params[key]
    if (value === undefined) {
      parts.push(match[0])
    } else if (ltr.includes(key)) {
      parts.push(
        <Ltr key={index++}>
          {prefix}
          {value}
        </Ltr>,
      )
    } else {
      if (prefix) parts.push(prefix)
      if (auto.includes(key)) {
        parts.push(<AutoBidi key={index++}>{value}</AutoBidi>)
      } else {
        parts.push(<Fragment key={index++}>{value}</Fragment>)
      }
    }
    last = match.index + match[0].length
  }
  if (last < template.length) parts.push(template.slice(last))
  return <>{parts}</>
}

/** Renders a localized currency amount without forcing LTR on Arabic currency output. */
export function Money({
  cents,
  currency,
  className,
}: {
  cents: number
  currency: string
  className?: string
}) {
  return (
    <bdi dir="auto" className={cn('bidi-auto whitespace-nowrap tabular-nums', className)}>
      {formatMoney(cents, currency)}
    </bdi>
  )
}
