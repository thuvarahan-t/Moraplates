# Post and canteen improvements

Development branch `feat/post-and-canteen-improvements` starts at the restored production commit `83e3a01`.

## Checklist

- [x] Inspect the current composer, report, rating, photo, and sharing entry points.
- [x] Create a separate branch and worktree for development.
- [x] Store optional side dishes on a plate and show them in the composer and feed.
- [x] Make canteen reports use the standard dropdown and accept a description for Other.
- [x] Reproduce comment flicker and keep comments visible during updates.
- [x] Give the five rating choices distinct labels and preserve existing rating totals.
- [x] Add direct Android camera capture and keep gallery selection available.
- [x] Restore unfinished post details and the selected photo after an interruption.
- [x] Receive a shared image in the installed app and open it in the composer.
- [x] Generate post and canteen link previews with a relevant photo.
- [x] Run the unit tests, production build, and isolated Supabase integration suite.
- [x] Run the final integrated browser suite.
- [ ] Verify the native camera and Gallery share sheet on a supported Android device.

## Implementation notes

- A post keeps one main menu item. The optional **Add side dish** control accepts up to three names of 40 characters each. Side dishes belong to the plate, so menu prices and rating totals still describe the main item.
- **Other** reuses the report description field and requires a description and photo. The database keeps its legacy food issue type with a marker for updated clients, so older open or installed apps can render the same report.
- The comment sheet reuses the session-scoped query cache and keeps the last loaded thread visible while refreshing. It groups visual viewport updates into one animation frame.
- The composer shows **Terrible**, **Poor**, **Okay**, **Good**, and **Excellent** for 1–5 stars. It still uses the existing Avoid, Okay, and Super categories when saving and calculating totals.
- Each account has its own new-post draft in the current browser. Small fields save as they change. Original and cropped photos use IndexedDB only when the photo changes. A confirmed discard or successful post clears the draft.
- The installed app receives a shared file through its service worker and consumes it once in the composer. The draft preview goes through the existing photo processing path. Shared links use the public post photo or the canteen cover or gallery, with the site icon as a fallback.

## Progress

| Milestone | Status | Evidence |
| --- | --- | --- |
| Branch and scope | Complete | Restored `main` used as the base |
| Individual changes | Complete | Separate commits for schema, composer, reports, rating, comments, camera, drafts, and sharing |
| Production build | Passed | Vite build on Node.js 22 |
| Unit tests | Passed | 79 of 79, including Worker previews and service-worker sharing |
| Browser tests | Passed | 61 of 61 in Chromium, including the notification link refresh and shared-photo sign-in and guest flows |
| Supabase | Passed | Full integration suite passed against a fresh schema and with the already-applied production migration versions in an isolated database |
| Android native check | Pending | Automatic review blocked opening the isolated fixture in Chrome through Android Debug Bridge |

## Release notes

- This work is staged on the feature branch. The two new database migrations add Other reports and side dishes. Apply them before releasing the corresponding app code.
- Production has migration versions from the earlier rollout that are recorded in the local rollback backup. Reconcile the migration history during release preparation. The isolated compatibility run applied those versions before the two new migrations.
- Android photo receiving requires installation in a browser that supports Web Share Target. Browser tests cover the capture input, service-worker form handoff, sign-in, and draft preview. On a device, check **Take photo** and **Gallery → Share → MoraPlates** from the installed app.
