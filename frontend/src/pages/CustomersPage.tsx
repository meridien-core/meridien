import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Eye,
  Loader2,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  ShoppingBag,
  UserPlus,
  Users,
} from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { useDebouncedValue } from '../lib/hooks'
import type { Customer } from '../lib/types'
import { useSettingsQuery } from '../lib/use-settings'
import { formatDate, formatDateTime, formatMoney, initials, shortId } from '../lib/utils'
import { OrderDetailDialog } from '../components/orders/OrderDetailDialog'
import { EmptyState, ErrorState, Field, LoadingState, PageHeader, Skeleton, StatusBadge } from '../components/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Input, Textarea } from '../components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { useToast } from '../components/ui/toast'
import { cn } from '../lib/utils'

function CustomerFormDialog({
  customer,
  onOpenChange,
}: {
  customer: Customer | null
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [name, setName] = useState(customer?.name ?? '')
  const [phone, setPhone] = useState(customer?.phone ?? '')
  const [email, setEmail] = useState(customer?.email ?? '')
  const [notes, setNotes] = useState(customer?.notes ?? '')
  const [localError, setLocalError] = useState('')

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        notes: notes.trim(),
      }
      if (!payload.name) throw new Error('Customer name is required.')
      if (payload.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
        throw new Error('Enter a valid email address or leave the field empty.')
      }
      return customer
        ? api.updateCustomer({ id: customer.id, ...payload })
        : api.createCustomer(payload)
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      toast({
        title: customer ? 'Customer updated' : 'Customer added',
        description: `${saved.name} has been saved.`,
        variant: 'success',
      })
      onOpenChange(false)
    },
  })

  const errorMessage = localError || (mutation.isError ? (mutation.error as Error).message : '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setLocalError('')
    mutation.mutate()
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{customer ? 'Edit customer' : 'Add customer'}</DialogTitle>
          <DialogDescription>
            {customer
              ? 'Update this customer’s contact details and notes.'
              : 'Keep a lightweight record of repeat buyers for faster checkout.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
          <Field label="Full name" htmlFor="customer-name">
            <Input
              id="customer-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ada Lovelace"
              maxLength={255}
              autoFocus
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone" htmlFor="customer-phone" hint="Optional.">
              <Input
                id="customer-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 555 0100"
                maxLength={50}
              />
            </Field>
            <Field label="Email" htmlFor="customer-email" hint="Optional.">
              <Input
                id="customer-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ada@example.com"
                maxLength={255}
              />
            </Field>
          </div>
          <Field label="Notes" htmlFor="customer-notes" hint="Optional preferences or delivery details.">
            <Textarea
              id="customer-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Prefers pickup after 5pm"
              rows={3}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {customer ? 'Save changes' : 'Add customer'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CustomerOrdersDialog({
  customer,
  onOpenChange,
}: {
  customer: Customer
  onOpenChange: (open: boolean) => void
}) {
  const { data: settings } = useSettingsQuery()
  const currency = settings?.currency ?? 'USD'
  const [detailId, setDetailId] = useState<string | null>(null)

  const ordersQuery = useQuery({
    queryKey: ['customer-orders', customer.id],
    queryFn: () => api.listOrdersByCustomer(customer.id),
  })

  const orders = [...(ordersQuery.data ?? [])].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  )

  return (
    <>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{customer.name} — order history</DialogTitle>
            <DialogDescription>
              {customer.email || customer.phone || 'No contact details on file'}
            </DialogDescription>
          </DialogHeader>

          {ordersQuery.isLoading ? (
            <LoadingState label="Loading orders…" />
          ) : ordersQuery.isError ? (
            <ErrorState
              message={(ordersQuery.error as Error).message}
              onRetry={() => void ordersQuery.refetch()}
            />
          ) : orders.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              <ShoppingBag className="mx-auto mb-2 h-5 w-5" />
              This customer has no linked orders yet. Walk-in orders can be assigned to a customer from the Orders page.
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Order</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map((order) => (
                    <TableRow key={order.id} className="hover:bg-transparent">
                      <TableCell className="font-mono text-xs font-semibold">
                        #{shortId(order.id)}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDateTime(order.createdAt)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={order.status} />
                      </TableCell>
                      <TableCell className="text-right text-sm font-medium">
                        {formatMoney(order.totalCents, currency)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDetailId(order.id)}
                          aria-label={`View order ${shortId(order.id)}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {detailId && (
        <OrderDetailDialog
          orderId={detailId}
          currency={currency}
          onOpenChange={(open) => {
            if (!open) setDetailId(null)
          }}
        />
      )}
    </>
  )
}

export default function CustomersPage() {
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [viewing, setViewing] = useState<Customer | null>(null)

  const customersQuery = useQuery({
    queryKey: ['customers', debouncedSearch],
    queryFn: () => api.listCustomers(debouncedSearch),
  })

  const customers = customersQuery.data ?? []

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Track the people and businesses you sell to. Customers are optional at checkout."
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setFormOpen(true)
            }}
          >
            <UserPlus className="h-4 w-4" />
            Add customer
          </Button>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email or phone…"
              className="pl-9"
            />
          </div>
          <Button
            variant="outline"
            size="icon"
            title="Refresh customers"
            aria-label="Refresh customers"
            onClick={() => void customersQuery.refetch()}
          >
            <RefreshCw className={cn('h-4 w-4', customersQuery.isFetching && 'animate-spin')} />
          </Button>
        </div>

        {customersQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : customersQuery.isError ? (
          <ErrorState
            message={(customersQuery.error as Error).message}
            onRetry={() => void customersQuery.refetch()}
          />
        ) : customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={search ? 'No matching customers' : 'No customers yet'}
            description={
              search
                ? 'Try a different name, email address or phone number.'
                : 'Add customers to speed up repeat orders and keep their order history in one place.'
            }
            action={
              !search ? (
                <Button
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  <UserPlus className="h-4 w-4" />
                  Add customer
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Customer</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Orders</TableHead>
                <TableHead>Notes</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((customer) => (
                <TableRow key={customer.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                        {initials(customer.name)}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{customer.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Added {formatDate(customer.createdAt)}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="space-y-0.5 text-xs text-muted-foreground">
                      {customer.email && (
                        <p className="flex items-center gap-1.5">
                          <Mail className="h-3 w-3 shrink-0" />
                          <span className="truncate">{customer.email}</span>
                        </p>
                      )}
                      {customer.phone && (
                        <p className="flex items-center gap-1.5">
                          <Phone className="h-3 w-3 shrink-0" />
                          <span>{customer.phone}</span>
                        </p>
                      )}
                      {!customer.email && !customer.phone && <span>—</span>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Button
                      variant={customer.orderCount > 0 ? 'secondary' : 'ghost'}
                      size="sm"
                      onClick={() => setViewing(customer)}
                      title="View order history"
                      aria-label={`View ${customer.orderCount} order${customer.orderCount === 1 ? '' : 's'} for ${customer.name}`}
                    >
                      <ShoppingBag className="h-3.5 w-3.5" />
                      {customer.orderCount}
                    </Button>
                  </TableCell>
                  <TableCell>
                    <p className="line-clamp-2 max-w-[260px] text-xs text-muted-foreground">
                      {customer.notes || '—'}
                    </p>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {formatDate(customer.createdAt)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setViewing(customer)}
                        title="Order history"
                      >
                        <ShoppingBag className="h-3.5 w-3.5" />
                        Orders
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => {
                          setEditing(customer)
                          setFormOpen(true)
                        }}
                        title="Edit customer"
                        aria-label={`Edit ${customer.name}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {formOpen && (
        <CustomerFormDialog
          customer={editing}
          onOpenChange={(open) => {
            setFormOpen(open)
            if (!open) setEditing(null)
          }}
        />
      )}
      {viewing && (
        <CustomerOrdersDialog
          customer={viewing}
          onOpenChange={(open) => {
            if (!open) setViewing(null)
          }}
        />
      )}
    </div>
  )
}
