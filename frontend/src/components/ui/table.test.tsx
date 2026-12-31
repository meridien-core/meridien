import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Badge } from './badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'

describe('TableHead alignment', () => {
  it('defaults to text-start and allows explicit text-end override', () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Order</TableHead>
            <TableHead className="text-end">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>#1234</TableCell>
            <TableCell className="text-end">200.00</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    )

    const orderHeader = screen.getByRole('columnheader', { name: 'Order' })
    const totalHeader = screen.getByRole('columnheader', { name: 'Total' })
    expect(orderHeader).toHaveClass('text-start', 'table-head', 'rtl-reset')
    expect(totalHeader).toHaveClass('text-end')
    expect(totalHeader).not.toHaveClass('text-start')
  })
})

describe('Badge wrapping', () => {
  it('stays single-line and non-shrinking in flex rows', () => {
    render(<Badge>متبقي 4</Badge>)
    const badge = screen.getByText('متبقي 4')
    expect(badge).toHaveClass('badge', 'inline-flex', 'shrink-0', 'whitespace-nowrap')
  })
})
