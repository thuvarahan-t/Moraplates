-- Reports share the post feed and social interactions without food or ratings.
alter table public.posts
  add column report_type text,
  alter column food_id drop not null,
  alter column rating drop not null,
  add constraint posts_canteen_id_fkey foreign key (canteen_id) references public.canteens on delete cascade,
  add constraint posts_plate_or_report_check check (
    (report_type is null and food_id is not null and rating is not null)
    or (report_type is not null and report_type in ('crowd', 'food_issue')
      and food_id is null and rating is null and photo_path is not null
      and photo_path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9_-][a-z0-9_.-]{0,159}\.(jpe?g|png|webp)$')
  );

drop policy "post about visible food" on public.posts;
create policy "post about visible food or canteen" on public.posts as restrictive for insert to authenticated
  with check (
    case when report_type is null then exists (select 1 from public.foods f where f.id = food_id)
    else exists (select 1 from public.canteens c where c.id = canteen_id)
      and exists (select 1 from storage.objects o where o.bucket_id = 'photos' and o.name = photo_path)
    end
  );

-- Evidence stays attached until the report itself is removed.
create index posts_report_photo_idx on public.posts (photo_path) where report_type is not null;

create function app_private.report_uses_photo(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.posts p where p.report_type is not null and p.photo_path = $1)
$$;
revoke all on function app_private.report_uses_photo(text) from public, anon, authenticated;
grant execute on function app_private.report_uses_photo(text) to authenticated;

create policy "keep photos attached to reports" on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'photos' or not app_private.report_uses_photo(name));

create or replace function public.edit_own_post(
  target_post uuid, target_canteen text, target_food uuid, target_rating public.rating,
  target_caption text, target_photo_path text default null
)
returns text
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.posts p where p.id = target_post and p.user_id = auth.uid() and p.report_type is not null) then
    raise exception 'Canteen reports cannot be edited' using errcode = '22023';
  end if;
  if not app_private.canteen_content_visible(target_canteen) or not app_private.food_content_visible(target_food) then
    raise exception 'Food not found' using errcode = 'P0002';
  end if;
  return app_private.edit_own_post(target_post, target_canteen, target_food, target_rating, target_caption, target_photo_path);
end
$$;

-- Reports should not earn plate badges, count as visits, or add plate likes.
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
  pr.avatar_path
from public.profiles pr;
