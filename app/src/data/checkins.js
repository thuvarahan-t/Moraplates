import { supabase } from '../lib/supabase'

export async function setHeadingThere(canteenId) {
  if (!supabase) return 1
  const { data, error } = await supabase.rpc('set_heading_there', { target_canteen: canteenId })
  if (error) throw error
  return data ?? 1
}

export async function clearHeadingThere() {
  if (!supabase) return
  const { error } = await supabase.rpc('clear_heading_there')
  if (error) throw error
}

export async function fetchHeadingThereCount(canteenId) {
  if (!supabase) return 0
  const { data, error } = await supabase.rpc('heading_there_count', { target_canteen: canteenId })
  if (error) throw error
  return data ?? 0
}

export async function fetchMyHeadingThere() {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('my_heading_there')
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  return row?.canteen_id ? { canteenId: row.canteen_id, expiresAt: row.expires_at } : null
}

/** True when a my_heading_there row is still within its 90-minute window. */
export function headingStillActive(mine, now = Date.now()) {
  if (!mine?.canteenId) return false
  if (!mine.expiresAt) return true
  const expires = typeof mine.expiresAt === 'number' ? mine.expiresAt : Date.parse(mine.expiresAt)
  return Number.isFinite(expires) ? expires > now : true
}

export async function recordLunchEngagement() {
  if (!supabase) return 0
  const { data, error } = await supabase.rpc('record_lunch_engagement')
  if (error) throw error
  return data ?? 0
}

export async function fetchMyLunchStreak() {
  if (!supabase) return 0
  const { data, error } = await supabase.rpc('my_lunch_streak')
  if (error) throw error
  return data ?? 0
}
