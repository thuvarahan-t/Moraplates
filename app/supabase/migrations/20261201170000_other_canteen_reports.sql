-- Other reports use the existing caption as their required description.
alter table public.posts
  drop constraint posts_plate_or_report_check,
  add constraint posts_plate_or_report_check check (
    (report_type is null and food_id is not null and rating is not null)
    or (report_type is not null and report_type in ('crowd', 'food_issue', 'other')
      and (report_type <> 'other' or caption ~ '[^[:space:]]')
      and food_id is null and rating is null and photo_path is not null
      and photo_path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9_-][a-z0-9_.-]{0,159}\.(jpe?g|png|webp)$')
  );
