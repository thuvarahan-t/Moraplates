create table app_private.catalog_cache_revision (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0
);
insert into app_private.catalog_cache_revision default values;
revoke all on app_private.catalog_cache_revision from public, anon, authenticated, service_role;

create function app_private.advance_catalog_cache_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update app_private.catalog_cache_revision set revision = revision + 1 where singleton;
  return null;
end
$$;
revoke all on function app_private.advance_catalog_cache_revision() from public, anon, authenticated, service_role;

-- Advance on real row changes, including admin operations and foreign key cascades.
-- Defer the revision lock to commit so regular catalog writes can proceed in parallel.
create constraint trigger refresh_catalog_on_canteen_change
after insert or update or delete on public.canteens
deferrable initially deferred for each row
execute function app_private.advance_catalog_cache_revision();

create constraint trigger refresh_catalog_on_food_change
after insert or update or delete on public.foods
deferrable initially deferred for each row
execute function app_private.advance_catalog_cache_revision();

-- Choosing or deleting a cover changes its canteen's foreign key. A direct edit
-- of the photo or its author's name can change the projected cover independently.
create constraint trigger refresh_catalog_on_cover_edit
after update on public.canteen_photos
deferrable initially deferred for each row
when (old.photo_path is distinct from new.photo_path or old.user_id is distinct from new.user_id)
execute function app_private.advance_catalog_cache_revision();

create constraint trigger refresh_catalog_on_cover_credit_change
after update on public.profiles
deferrable initially deferred for each row
when (old.full_name is distinct from new.full_name)
execute function app_private.advance_catalog_cache_revision();

create constraint trigger refresh_catalog_on_closure_change
after insert or update or delete on public.canteen_closure_reports
deferrable initially deferred for each row
execute function app_private.advance_catalog_cache_revision();

create constraint trigger refresh_catalog_on_reopening_change
after insert or update or delete on public.canteen_open_reports
deferrable initially deferred for each row
execute function app_private.advance_catalog_cache_revision();

-- Read only the public cache inputs in the privileged function. Treat revisions
-- as strings so JavaScript can compare bigint versions exactly.
create function public.catalog_cache_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'visibilityRevision', public.content_visibility_version()::text,
    'catalogRevision', r.revision::text,
    'voteWeek', public.vote_week()
  )
  from app_private.catalog_cache_revision r
  where r.singleton
$$;

-- One transaction snapshot for both projections and their revisions. Keep this
-- function invoker so the anonymous call reads the same rows as guest browsing.
create function public.public_catalog_snapshot() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select public.catalog_cache_state() || jsonb_build_object(
    'observedAt', now(),
    'canteens', coalesce((
      select jsonb_agg(c order by c.name, c.id)
      from (
        select id, name, location, lat, lng, opens_at, closes_at, known_for, colour, photo_path,
          votes_this_week, reported_closed_until, reported_open_until, reported_closed_today_until,
          last_reported_at, last_reported_status, opens_minute, closes_minute,
          primary_photo_id, primary_photo_path, primary_photo_user_id, primary_photo_author
        from public.canteen_standings
      ) c
    ), '[]'::jsonb),
    'foods', coalesce((
      select jsonb_agg(f order by f.name, f.id)
      from (
        select id, canteen_id, name, price, photo_path, super_count, okay_count, avoid_count
        from public.food_stats
      ) f
    ), '[]'::jsonb)
  )
$$;

revoke all on function public.catalog_cache_state(), public.public_catalog_snapshot()
  from public, anon, authenticated, service_role;
grant execute on function public.catalog_cache_state(), public.public_catalog_snapshot() to anon;
