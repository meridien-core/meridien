import type { Product, ProductOption, ProductVariant } from '../../lib/types'

export interface OptionChoice {
  value: string
  suffix: string
}

export function activeVariants(product: Product): ProductVariant[] {
  return product.variants.filter((variant) => variant.isActive)
}

/** Variants that match the selections made for options before optionIndex. */
export function branchVariants(
  product: Product,
  optionIndex: number,
  selections: Record<string, string>,
): ProductVariant[] {
  const earlier = product.options.slice(0, optionIndex)
  return activeVariants(product).filter((variant) =>
    earlier.every((option) => variant.options[option.key] === selections[option.key]),
  )
}

/**
 * Resolves the sellable variant for a line. Simple products resolve to their
 * single default variant; structured products need every option selected.
 */
export function resolveVariant(
  product: Product | undefined,
  selections: Record<string, string>,
): ProductVariant | undefined {
  if (!product) return undefined
  const active = activeVariants(product)
  if (product.options.length === 0) return active[0]
  if (!product.options.every((option) => !!selections[option.key])) return undefined
  return active.find((variant) =>
    product.options.every((option) => variant.options[option.key] === selections[option.key]),
  )
}

/** Values available under the current branch, in the option's declared order. */
export function choicesForOption(
  product: Product,
  option: ProductOption,
  optionIndex: number,
  selections: Record<string, string>,
): OptionChoice[] {
  const branch = branchVariants(product, optionIndex, selections)
  const isLast = optionIndex === product.options.length - 1
  const choices: OptionChoice[] = []
  for (const value of option.values) {
    const matching = branch.filter((variant) => variant.options[option.key] === value)
    // Hide values that have no active variant under the current branch.
    if (matching.length === 0) continue
    const outOfStock = matching.every((variant) => variant.stockQty <= 0)
    choices.push({
      value,
      // Out-of-stock leaves stay selectable so the user can explicitly pick
      // one and see the stock warning rather than having values disappear or
      // appear disabled with no explanation.
      suffix: isLast && outOfStock ? ' — Out of stock' : '',
    })
  }
  return choices
}
