import { describe, expect, it } from 'vitest'
import type { Product, ProductVariant } from '../../lib/types'
import { activeVariants, choicesForOption, resolveVariant } from './orderLines'

function variant(overrides: Partial<ProductVariant>): ProductVariant {
  return {
    id: overrides.id ?? 'v',
    productId: 'p1',
    label: overrides.label ?? '',
    options: overrides.options ?? {},
    sku: overrides.sku ?? 'SKU',
    priceCents: overrides.priceCents ?? 100,
    stockQty: overrides.stockQty ?? 1,
    isActive: overrides.isActive ?? true,
    sortOrder: 0,
    createdAt: '',
    updatedAt: '',
  }
}

function product(overrides: Partial<Product>): Product {
  return {
    id: 'p1',
    name: 'Tee',
    description: '',
    isActive: true,
    options: [],
    variants: [],
    stockQty: 0,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

describe('order line helpers', () => {
  it('resolves a simple product to its single active variant', () => {
    const simple = product({
      variants: [
        variant({ id: 'v1', sku: 'SIMPLE-1', stockQty: 0 }),
        variant({ id: 'v2', sku: 'OLD', isActive: false }),
      ],
    })
    expect(activeVariants(simple)).toHaveLength(1)
    expect(resolveVariant(simple, {})?.id).toBe('v1')
  })

  it('requires every option selection for structured products', () => {
    const structured = product({
      options: [
        { key: 'color', name: 'Color', values: ['Red', 'Blue'] },
        { key: 'size', name: 'Size', values: ['S', 'M'] },
      ],
      variants: [
        variant({ id: 'red-s', sku: 'RED-S', options: { color: 'Red', size: 'S' }, stockQty: 2 }),
        variant({ id: 'blue-m', sku: 'BLUE-M', options: { color: 'Blue', size: 'M' }, stockQty: 0 }),
      ],
    })
    expect(resolveVariant(structured, { color: 'Red' })).toBeUndefined()
    expect(resolveVariant(structured, { color: 'Red', size: 'S' })?.id).toBe('red-s')
    expect(resolveVariant(structured, { color: 'Red', size: 'M' })).toBeUndefined()
  })

  it('keeps out-of-stock leaf values selectable with a clear suffix', () => {
    const structured = product({
      options: [{ key: 'color', name: 'Color', values: ['Red', 'Blue'] }],
      variants: [
        variant({ id: 'red', options: { color: 'Red' }, stockQty: 4 }),
        variant({ id: 'blue', options: { color: 'Blue' }, stockQty: 0 }),
      ],
    })
    const choices = choicesForOption(structured, structured.options[0], 0, {})
    expect(choices).toEqual([
      { value: 'Red', suffix: '' },
      { value: 'Blue', suffix: ' — Out of stock' },
    ])
  })

  it('hides values with no active variants under the current branch', () => {
    const structured = product({
      options: [
        { key: 'color', name: 'Color', values: ['Red', 'Blue', 'Green'] },
        { key: 'size', name: 'Size', values: ['S', 'M'] },
      ],
      variants: [
        variant({ id: 'red-s', options: { color: 'Red', size: 'S' }, stockQty: 1 }),
        variant({ id: 'red-m', options: { color: 'Red', size: 'M' }, stockQty: 2 }),
        variant({ id: 'blue-s', options: { color: 'Blue', size: 'S' }, stockQty: 0 }),
      ],
    })
    const colorChoices = choicesForOption(structured, structured.options[0], 0, {})
    expect(colorChoices.map((choice) => choice.value)).toEqual(['Red', 'Blue'])

    const sizeChoicesForRed = choicesForOption(structured, structured.options[1], 1, {
      color: 'Red',
    })
    expect(sizeChoicesForRed.map((choice) => choice.value)).toEqual(['S', 'M'])

    const sizeChoicesForBlue = choicesForOption(structured, structured.options[1], 1, {
      color: 'Blue',
    })
    expect(sizeChoicesForBlue).toEqual([{ value: 'S', suffix: ' — Out of stock' }])
  })
})
