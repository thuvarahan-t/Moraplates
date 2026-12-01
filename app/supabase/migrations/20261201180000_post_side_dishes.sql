-- Side dishes describe an individual plate without creating menu items or ratings.
create function app_private.valid_side_dishes(dishes text[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(dishes) <= 3
    and coalesce(array_ndims(dishes), 1) = 1
    and coalesce(array_lower(dishes, 1), 1) = 1
    and not exists (
      select 1 from unnest(dishes) as side(dish)
      where dish is null or char_length(dish) not between 1 and 40
        or dish ~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]'
    )
    and not exists (
      select 1 from unnest(dishes) as side(dish)
      group by lower(dish) having count(*) > 1
    )
$$;

revoke all on function app_private.valid_side_dishes(text[]) from public, anon, authenticated;
grant execute on function app_private.valid_side_dishes(text[]) to authenticated, service_role;

alter table public.posts
  add column side_dishes text[] not null default '{}',
  add constraint posts_side_dishes_check check (
    app_private.valid_side_dishes(side_dishes)
    and (report_type is null or cardinality(side_dishes) = 0)
  );

-- Reuse the original ownership, visibility, photo bookkeeping and row lock.
-- Both updates share a transaction, so invalid sides also roll back the plate edit.
create function public.edit_own_post_with_sides(
  target_post uuid, target_canteen text, target_food uuid, target_rating public.rating,
  target_caption text, target_photo_path text, target_side_dishes text[]
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  previous_path text;
begin
  previous_path := public.edit_own_post(
    target_post, target_canteen, target_food, target_rating, target_caption, target_photo_path
  );
  update public.posts set side_dishes = target_side_dishes
    where id = target_post and user_id = auth.uid();
  return previous_path;
end
$$;

revoke all on function public.edit_own_post_with_sides(uuid, text, uuid, public.rating, text, text, text[])
  from public, anon, authenticated;
grant execute on function public.edit_own_post_with_sides(uuid, text, uuid, public.rating, text, text, text[])
  to authenticated;
