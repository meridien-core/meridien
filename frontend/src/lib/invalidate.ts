import type { QueryClient } from '@tanstack/react-query'

export function invalidateCatalog(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['products'] })
  void queryClient.invalidateQueries({ queryKey: ['inventory'] })
  void queryClient.invalidateQueries({ queryKey: ['overview'] })
  void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
  void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
  void queryClient.invalidateQueries({ queryKey: ['shipping-orders'] })
  void queryClient.invalidateQueries({ queryKey: ['awaiting-settlement'] })
}

export function invalidateOrderData(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['orders'] })
  void queryClient.invalidateQueries({ queryKey: ['order'] })
  void queryClient.invalidateQueries({ queryKey: ['overview'] })
  void queryClient.invalidateQueries({ queryKey: ['low-stock'] })
  void queryClient.invalidateQueries({ queryKey: ['inventory'] })
  void queryClient.invalidateQueries({ queryKey: ['products'] })
  void queryClient.invalidateQueries({ queryKey: ['revenue'] })
  void queryClient.invalidateQueries({ queryKey: ['customer-orders'] })
  void queryClient.invalidateQueries({ queryKey: ['customers'] })
  void queryClient.invalidateQueries({ queryKey: ['stock-movements'] })
  void queryClient.invalidateQueries({ queryKey: ['shipping-orders'] })
  void queryClient.invalidateQueries({ queryKey: ['awaiting-settlement'] })
}
