# Post and canteen improvements

Development branch `feat/post-and-canteen-improvements` starts at the restored production commit `83e3a01`.

## Checklist

- [x] Inspect the current composer, report, rating, photo, and sharing entry points.
- [x] Create a separate branch and worktree for development.
- [ ] Store optional side dishes on a plate and show them in the composer and feed.
- [ ] Make canteen reports use the standard dropdown and accept a description for Other.
- [ ] Reproduce comment flicker and verify that comments stay visible during updates.
- [ ] Give the five rating choices distinct labels and preserve existing rating totals.
- [ ] Add direct Android camera capture while keeping gallery selection.
- [ ] Restore unfinished post details and the selected photo after an interruption.
- [ ] Accept an image from the Android share sheet in the installed app.
- [ ] Generate post and canteen link previews with a relevant photo.
- [ ] Run the unit tests, production build, browser suite, and isolated Supabase integration suite.

## Implementation notes

- A post keeps one main menu item. Optional side dishes belong to that post. Existing menu entries, prices, and rating totals continue to describe the main item.
- New schema changes are additive to the restored app. Verify that older posts and older clients still work.
- Browser coverage exercises the composer and share handoff. Android's native camera chooser and gallery share destinations require a physical-device check.

## Progress

| Milestone | Status | Evidence |
| --- | --- | --- |
| Branch and scope | Complete | Restored `main` used as the base |
| Individual changes | In progress | Small commits on development branches |
| Integrated verification | Pending | Record checks and any limits below |
