# MoraPlates photo delivery

## Checklist

- [x] Back up the Supabase photos with original paths, checksums and source version fingerprints.
- [x] Export the Supabase database and Auth records and verify the backup locally.
- [x] Add the source version RPC and route photo delivery and social previews through the Worker.
- [x] Verify the seed manifest locally and test the Worker and database changes.
- [x] Complete Cloudflare R2 activation and create the private Standard bucket `moraplates-photos`.
- [x] Copy the verified objects to R2 and compare their SHA-256 hashes after reading them back.
- [x] Apply `20261201190000_photo_source_version.sql` on the Supabase project.

## Storage and access

The existing Supabase Storage upload path remains the source of truth for post, avatar, canteen, and report writes. The Worker serves a private R2 mirror at `/api/photo`. Before serving image bytes or a conditional response, it asks Supabase whether the current object exists and has a visible reference. The fingerprint returned by the check prefixes the original object path in R2. A later upload to the same path produces a different key. Cache misses use the guarded Supabase photo endpoint and populate R2 for subsequent requests.

Keep the bucket private, with its `r2.dev` URL off and no public custom domain. A delete or moderation action revokes delivery through the live check. Backup and historical mirrored copies remain private.

## Release and rollback

Use the backup manifest to verify the seed before uploading. The seed script checks that the target bucket is private before copying. Apply the source version SQL before deploying the binding. After deployment, check that the Home banner, feed and post and canteen share photos return `Server-Timing: photo-store;desc="r2"` from `/api/photo`. Keep the original objects for rollback.

All 79 backup files, totaling 21,706,076 bytes, matched their SHA-256 hashes after readback from the production R2 bucket. The local Supabase integration suite and the Worker runtime smoke test passed, including revocation after a successful cached photo read.

The prior Worker version uses the Supabase photo endpoint. With the R2 binding absent, the same-origin photo endpoint redirects to that endpoint. The frontend can also be built with `VITE_USE_WORKER_PHOTOS=0` for direct Supabase photo URLs. A Supabase API restriction can still affect login, live data and the photo visibility check.

## Supabase outage

The campus canteen directory at `/campus-canteens` is an independent Cloudflare asset. Home, Canteens and canteen detail pages link to it when their live canteen request fails. The directory uses public campus information. Live student posts and permission-checked photos require the main app and its backend. Once Supabase responds again, `Retry canteens` loads the live catalog.

Run `npx playwright test canteen-outage.spec.js` against a built app to exercise the HTTP 402 and recovery flow with a mock backend.
