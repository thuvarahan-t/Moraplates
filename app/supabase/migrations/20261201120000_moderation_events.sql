-- Append-only audit trail for admin / moderation mutations.
create table public.moderation_events (
  id bigserial primary key,
  actor_id uuid,
  action text not null,
  resource text not null,
  target text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.moderation_events enable row level security;
revoke all on public.moderation_events from anon, authenticated;
grant select on public.moderation_events to authenticated;
grant all on public.moderation_events to service_role;
grant usage, select on sequence public.moderation_events_id_seq to authenticated, service_role;

create policy "admins read moderation events" on public.moderation_events
  for select to authenticated
  using (public.is_admin());

create function app_private.record_moderation_event(action text, resource text, target text, detail jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.moderation_events(actor_id, action, resource, target, detail)
  values (auth.uid(), action, resource, target, coalesce(detail, '{}'::jsonb));
$$;

revoke all on function app_private.record_moderation_event(text, text, text, jsonb) from public;

create or replace function public.moderate_delete(kind text, p jsonb) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  target text := nullif(p->>'id', '');
  visible boolean;
  paths text[];
begin
  if not public.is_content_moderator() then
    raise exception 'Content moderation access required' using errcode = '42501';
  end if;

  if target is not null and not public.is_admin() then
    visible := case
      when kind in ('posts', 'post_photos') then app_private.post_content_visible(target::uuid)
      when kind = 'profile_avatars' then app_private.account_content_visible(target::uuid)
      when kind in ('canteens', 'canteen_covers', 'canteen_status_reports') then app_private.canteen_content_visible(target)
      when kind in ('foods', 'food_photos') then app_private.food_content_visible(target::uuid)
      when kind = 'comments' then not exists (
        select 1 from public.comments c where c.id = target::uuid and (
          not app_private.account_content_visible(c.user_id) or not app_private.post_content_visible(c.post_id)
        )
      )
      when kind = 'canteen_photos' then not exists (
        select 1 from public.canteen_photos g where g.id = target::uuid and (
          not app_private.account_content_visible(g.user_id) or not app_private.canteen_content_visible(g.canteen_id)
        )
      )
      else true
    end;
    if not visible then raise exception 'This item changed or was already removed' using errcode = 'P0002'; end if;
  end if;

  paths := app_private.moderate_delete(kind, p);
  perform app_private.record_moderation_event('moderate_delete', kind, target, p);
  return paths;
end
$$;

create or replace function public.admin_delete(kind text, p jsonb) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  paths text[] := array[]::text[];
  target text := coalesce(nullif(p->>'id', ''), nullif(p->>'user_id', ''), nullif(p->>'post_id', ''), nullif(p->>'canteen_id', ''));
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  case kind
    when 'canteens', 'foods', 'posts', 'canteen_photos', 'comments' then
      paths := public.moderate_delete(kind, p);
      return paths;
    when 'votes' then
      delete from public.votes
      where user_id = (p->>'user_id')::uuid and week_start = (p->>'week_start')::date;
    when 'likes' then
      delete from public.likes
      where user_id = (p->>'user_id')::uuid and post_id = (p->>'post_id')::uuid;
    when 'canteen_closure_reports' then
      delete from public.canteen_closure_reports
      where user_id = (p->>'user_id')::uuid and canteen_id = p->>'canteen_id';
    else
      raise exception 'Resource cannot be deleted here' using errcode = '22023';
  end case;

  if not found then
    raise exception 'Record not found' using errcode = 'P0002';
  end if;
  perform app_private.record_moderation_event('admin_delete', kind, target, p);
  return array[]::text[];
end;
$$;

create or replace function public.admin_save(kind text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  target text := nullif(p->>'id', '');
  opening smallint;
  closing smallint;
  affected integer;
begin
  if not public.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  if kind = 'canteens' then
    opening := (p->>'opens_minute')::smallint;
    closing := (p->>'closes_minute')::smallint;
    if target is null then
      insert into public.canteens(name, location, lat, lng, opens_at, closes_at, opens_minute, closes_minute, known_for, colour)
      values (btrim(p->>'name'), btrim(p->>'location'), nullif(p->>'lat', '')::double precision,
        nullif(p->>'lng', '')::double precision, coalesce(opening / 60, (p->>'opens_at')::smallint),
        coalesce((closing + 59) / 60, (p->>'closes_at')::smallint), opening, closing,
        nullif(p->>'known_for', ''), coalesce(nullif(p->>'colour', ''), '#E8492F'));
      perform app_private.record_moderation_event('admin_save', kind, null, p);
      return;
    end if;
    update public.canteens set name = btrim(p->>'name'), location = btrim(p->>'location'),
      lat = nullif(p->>'lat', '')::double precision, lng = nullif(p->>'lng', '')::double precision,
      opens_at = coalesce(opening / 60, (p->>'opens_at')::smallint),
      closes_at = coalesce((closing + 59) / 60, (p->>'closes_at')::smallint),
      opens_minute = opening, closes_minute = closing, known_for = nullif(p->>'known_for', ''),
      colour = coalesce(nullif(p->>'colour', ''), '#E8492F'),
      primary_photo_id = case when p ? 'primary_photo_id' then nullif(p->>'primary_photo_id', '')::uuid else primary_photo_id end
    where id = target;
  elsif kind = 'foods' then
    if target is null then
      insert into public.foods(canteen_id, name, price) values(p->>'canteen_id', btrim(p->>'name'), (p->>'price')::integer);
      perform app_private.record_moderation_event('admin_save', kind, null, p);
      return;
    end if;
    update public.foods set name = btrim(p->>'name'), price = (p->>'price')::integer where id = target::uuid;
  elsif kind = 'posts' then
    update public.posts set caption = coalesce(p->>'caption', ''), rating = (p->>'rating')::public.rating where id = target::uuid;
  elsif kind = 'comments' then
    update public.comments set body = btrim(p->>'body') where id = target::uuid;
  elsif kind = 'profiles' then
    update public.profiles set full_name = btrim(p->>'full_name'), faculty = nullif(p->>'faculty', ''), batch = nullif(p->>'batch', '') where id = target::uuid;
  else raise exception 'Resource cannot be edited';
  end if;
  get diagnostics affected = row_count;
  if affected = 0 then raise exception 'Record not found'; end if;
  perform app_private.record_moderation_event('admin_save', kind, target, p);
end
$$;

create or replace function public.admin_set_account_ban(target_user_id uuid, banned boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare was_banned boolean;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_user_id is null or banned is null then
    raise exception 'Choose an account and ban status' using errcode = '22023';
  end if;

  select coalesce(banned_until > now(), false) into was_banned
    from auth.users where id = target_user_id and deleted_at is null for update;
  if not found then raise exception 'Account not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.admin_users where user_id = target_user_id) then
    raise exception 'Admin accounts cannot be banned here' using errcode = '42501';
  end if;

  update auth.users set
    banned_until = case when banned then now() + interval '100 years' else null end,
    updated_at = now()
  where id = target_user_id;

  if banned or was_banned then
    delete from auth.sessions where user_id = target_user_id;
  end if;

  perform app_private.record_moderation_event(
    case when banned then 'ban_account' else 'unban_account' end,
    'accounts',
    target_user_id::text,
    jsonb_build_object('banned', banned)
  );
end
$$;
