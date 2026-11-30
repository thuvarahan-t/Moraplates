import { createPhotoHandler } from './serve.mjs'

Deno.serve(createPhotoHandler({
  url: Deno.env.get('SUPABASE_URL'),
  anonKey: Deno.env.get('SUPABASE_ANON_KEY'),
}))
