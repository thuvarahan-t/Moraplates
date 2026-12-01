-- Lightweight “Heading there” signal: one active check-in per student, ~90 minutes.

create table public.canteen_checkins (
  user_id uuid not null references public.profiles(id) on delete cascade,
  canteen_id text not null references public.canteens(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  primary key (user_id)
);

-- Immutable predicate required: do not use clock_timestamp() in index WHERE.
create index canteen_checkins_canteen_expires_idx
  on public.canteen_checkins (canteen_id, expires_at);

alter table public.canteen_checkins enable row level security;
revoke all on public.canteen_checkins from anon, authenticated;
-- Counts only via security-definer RPCs (no public row SELECT).

create or replace function public.set_heading_there(target_canteen text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
  live integer;
begin
  if viewer is null or not public.is_student() then
    raise exception 'Only signed-in @uom.lk accounts can check in' using errcode = '42501';
  end if;

  if not exists (select 1 from public.canteens where id = target_canteen) then
    raise exception 'Canteen not found';
  end if;

  insert into public.canteen_checkins (user_id, canteen_id, expires_at)
  values (viewer, target_canteen, clock_timestamp() + interval '90 minutes')
  on conflict (user_id) do update
    set canteen_id = excluded.canteen_id,
        created_at = clock_timestamp(),
        expires_at = excluded.expires_at;

  select count(*)::integer into live
  from public.canteen_checkins
  where canteen_id = target_canteen and expires_at > clock_timestamp();

  return live;
end;
$$;

create or replace function public.clear_heading_there()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  delete from public.canteen_checkins where user_id = auth.uid();
end;
$$;

create or replace function public.heading_there_count(target_canteen text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.canteen_checkins
  where canteen_id = target_canteen and expires_at > clock_timestamp();
$$;

create or replace function public.my_heading_there()
returns table (canteen_id text, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select c.canteen_id, c.expires_at
  from public.canteen_checkins c
  where c.user_id = auth.uid() and c.expires_at > clock_timestamp();
$$;

revoke all on function public.set_heading_there(text), public.clear_heading_there(),
  public.heading_there_count(text), public.my_heading_there() from public, anon, authenticated;
grant execute on function public.set_heading_there(text), public.clear_heading_there(),
  public.heading_there_count(text), public.my_heading_there() to authenticated;
grant execute on function public.heading_there_count(text) to anon;

-- Weekday lunch engagement for streak / badge (weekends do not break streaks).
create table public.lunch_engagement_days (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);

alter table public.lunch_engagement_days enable row level security;
revoke all on public.lunch_engagement_days from anon, authenticated;
grant select on public.lunch_engagement_days to authenticated;
create policy "Read own lunch engagement" on public.lunch_engagement_days
  for select to authenticated using ((select auth.uid()) = user_id);

create or replace function public.lunch_streak_for(target uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  now_colombo timestamptz := clock_timestamp() at time zone 'Asia/Colombo';
  today date := now_colombo::date;
  minute_of_day integer := extract(hour from now_colombo)::integer * 60
    + extract(minute from now_colombo)::integer;
  lunch_end integer := 14 * 60 + 15;
  cursor_day date;
  streak integer := 0;
  found boolean;
  dow integer;
begin
  if target is null then return 0; end if;
  cursor_day := today;
  dow := extract(isodow from cursor_day)::integer;

  -- Weekend: start from Friday.
  while dow > 5 loop
    cursor_day := cursor_day - 1;
    dow := extract(isodow from cursor_day)::integer;
  end loop;

  -- Weekday before lunch ends with no row yet: keep prior streak (Mon AM keeps Fri).
  if cursor_day = today and dow <= 5 and minute_of_day < lunch_end then
    select exists (
      select 1 from public.lunch_engagement_days d
      where d.user_id = target and d.day = today
    ) into found;
    if not found then
      cursor_day := cursor_day - 1;
      dow := extract(isodow from cursor_day)::integer;
      while dow > 5 loop
        cursor_day := cursor_day - 1;
        dow := extract(isodow from cursor_day)::integer;
      end loop;
    end if;
  end if;

  loop
    select exists (
      select 1 from public.lunch_engagement_days d
      where d.user_id = target and d.day = cursor_day
    ) into found;
    exit when not found;
    streak := streak + 1;
    cursor_day := cursor_day - 1;
    dow := extract(isodow from cursor_day)::integer;
    while dow > 5 loop
      cursor_day := cursor_day - 1;
      dow := extract(isodow from cursor_day)::integer;
    end loop;
  end loop;

  return streak;
end;
$$;

create or replace function public.record_lunch_engagement()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
  now_colombo timestamptz := clock_timestamp() at time zone 'Asia/Colombo';
  today date := now_colombo::date;
  weekday integer := extract(isodow from today)::integer;
  minute_of_day integer := extract(hour from now_colombo)::integer * 60
    + extract(minute from now_colombo)::integer;
  lunch_start integer := 11 * 60 + 15;
  lunch_end integer := 14 * 60 + 15;
begin
  if viewer is null or not public.is_student() then
    raise exception 'Only signed-in @uom.lk accounts can record lunch engagement' using errcode = '42501';
  end if;

  -- Only count Mon–Fri during the lunch window.
  if weekday > 5 or minute_of_day < lunch_start or minute_of_day >= lunch_end then
    return public.lunch_streak_for(viewer);
  end if;

  insert into public.lunch_engagement_days (user_id, day)
  values (viewer, today)
  on conflict do nothing;

  return public.lunch_streak_for(viewer);
end;
$$;

create or replace function public.my_lunch_streak()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select public.lunch_streak_for(auth.uid());
$$;

revoke all on function public.record_lunch_engagement(), public.lunch_streak_for(uuid), public.my_lunch_streak()
  from public, anon, authenticated;
grant execute on function public.lunch_streak_for(uuid) to anon, authenticated;
grant execute on function public.record_lunch_engagement(), public.my_lunch_streak() to authenticated;

-- Append lunch_streak as the LAST column (CREATE OR REPLACE VIEW cannot reorder).
create or replace view public.profile_stats with (security_invoker = true) as
select pr.id as user_id,
  (select count(*) from public.posts p where p.user_id = pr.id and p.report_type is null)::int as plates,
  (select count(distinct p.canteen_id) from public.posts p where p.user_id = pr.id and p.report_type is null)::int as canteens_tried,
  (select count(*) from public.posts p join public.foods f on f.id = p.food_id
     where p.user_id = pr.id and f.name ilike '%kottu%')::int as kottu_plates,
  (select count(*) from public.posts p where p.user_id = pr.id and p.rating = 'super')::int as super_given,
  (select count(*) from public.posts p where p.user_id = pr.id and p.report_type is null
     and extract(hour from p.created_at at time zone 'Asia/Colombo') >= 21)::int as night_plates,
  (select count(*) from public.posts p where p.user_id = pr.id and p.report_type is null
     and extract(hour from p.created_at at time zone 'Asia/Colombo') < 8)::int as early_plates,
  (select count(*) from public.likes l join public.posts p on p.id = l.post_id
     where p.user_id = pr.id and p.report_type is null)::int as likes_received,
  (select count(*) from public.comments c where c.user_id = pr.id)::int as comments_made,
  (select count(*) from public.canteens c where c.created_by = pr.id)::int as canteens_added,
  (select count(*) from public.foods f where f.created_by = pr.id)::int as foods_added,
  pr.full_name,
  pr.avatar_path,
  (select public.lunch_streak_for(pr.id))::int as lunch_streak
from public.profiles pr;
