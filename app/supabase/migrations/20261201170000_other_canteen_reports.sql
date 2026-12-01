-- Older open clients understand food_issue. Keep that type for Other reports
-- and distinguish them with a separate marker for updated clients.
alter table public.posts
  add column report_other boolean not null default false,
  add constraint posts_other_report_check check (
    not report_other or (report_type is not distinct from 'food_issue' and caption ~ '[^[:space:]]')
  );
