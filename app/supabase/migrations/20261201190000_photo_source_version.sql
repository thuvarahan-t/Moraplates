-- A mirror can serve bytes only for the current, visible Storage object.
-- Keep the version calculation stable across sessions and time zones.
create function public.photo_source_version(photo_path text) returns text
language sql stable security definer set search_path = '' as $$
  select case when app_private.photo_content_visible($1) then (
    select md5(concat_ws(':', o.id::text, o.version::text, extract(epoch from o.updated_at)::text))
    from storage.objects o
    where o.bucket_id = 'photos' and o.name = $1
  ) end
$$;

revoke all on function public.photo_source_version(text) from public, anon, authenticated;
grant execute on function public.photo_source_version(text) to anon;
