import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { Settings } from './types'

export function useSettingsQuery() {
  return useQuery<Settings>({
    queryKey: ['settings'],
    queryFn: () => api.getSettings(),
  })
}

export function useCurrency(): string {
  const { data } = useSettingsQuery()
  return data?.currency ?? 'EGP'
}
