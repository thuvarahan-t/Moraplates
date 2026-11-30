import { useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useFx } from '../lib/fx'
import { usePost } from '../lib/post'
import { fetchCatalog, fetchPlatesToday } from './api'
import { COLOMBO_DAY_MS, startOfColomboDay } from './freshness'
import { CATALOG_KEY, PLATES_TODAY_KEY } from './readKeys'
import { SAMPLE_CANTEENS, SAMPLE_FOODS, SAMPLE_PLATES_TODAY } from './sample'
import { useQuery } from './useQuery'

const EMPTY = { canteens: [], foods: [] }
const SAMPLE = { canteens: SAMPLE_CANTEENS, foods: SAMPLE_FOODS }

export function useCatalogData() {
  const { session } = useAuth()
  const { cache } = usePost()
  return useQuery(CATALOG_KEY, () => fetchCatalog(session?.user?.id, cache), {
    enabled: !!supabase,
    initialData: supabase ? undefined : SAMPLE,
    expiresAt: data => data.expiresAt,
    refreshOnExpiry: true,
    hideExpired: true,
  })
}

export function useCanteenDirectory() {
  const { toast } = useFx()
  const { data, loading, error } = useCatalogData()
  useEffect(() => {
    if (error) toast("Couldn't load canteens. Check your connection.")
  }, [error, toast])
  return { data: data ?? EMPTY, loading }
}

export function useHomeData() {
  const catalog = useCanteenDirectory()
  const plates = useQuery(PLATES_TODAY_KEY, async () => {
    const day = startOfColomboDay()
    return { count: await fetchPlatesToday(day), expiresAt: day + COLOMBO_DAY_MS }
  }, {
    enabled: !!supabase,
    expiresAt: data => data.expiresAt,
    refreshAt: data => data?.expiresAt,
  })
  return {
    ...catalog,
    data: { ...catalog.data, platesToday: supabase ? plates.data?.count : SAMPLE_PLATES_TODAY },
  }
}
