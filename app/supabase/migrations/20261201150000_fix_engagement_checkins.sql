-- Repair engagement checkins / streak objects if an earlier draft migration partially applied.

drop index if exists public.canteen_checkins_active_idx;

create index if not exists canteen_checkins_canteen_expires_idx
  on public.canteen_checkins (canteen_id, expires_at);

drop policy if exists "Read active canteen checkins" on public.canteen_checkins;
revoke all on public.canteen_checkins from anon, authenticated;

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

  while dow > 5 loop
    cursor_day := cursor_day - 1;
    dow := extract(isodow from cursor_day)::integer;
  end loop;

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

  if weekday > 5 or minute_of_day < lunch_start or minute_of_day >= lunch_end then
    return public.lunch_streak_for(viewer);
  end if;

  insert into public.lunch_engagement_days (user_id, day)
  values (viewer, today)
  on conflict do nothing;

  return public.lunch_streak_for(viewer);
end;
$$;

-- Drop and recreate so lunch_streak is appended last even if a bad draft reordered columns.
drop view if exists public.profile_stats;
create view public.profile_stats with (security_invoker = true) as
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

grant select on public.profile_stats to anon, authenticated;
