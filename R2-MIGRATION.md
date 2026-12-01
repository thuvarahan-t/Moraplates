# MoraPlates photo delivery

## Checklist

- [x] Back up the Supabase photos with original paths, checksums and source version fingerprints.
- [x] Export the Supabase database and Auth records and verify the backup locally.
- [x] Add the source version RPC and route photo delivery and social previews through the Worker.
- [x] Verify the seed manifest locally and test the Worker and database changes.
- [ ] Complete Cloudflare R2 activation and create the private Standard bucket `moraplates-photos`.
- [ ] Copy the verified objects to R2 and compare their SHA-256 hashes after reading them back.
- [ ] Apply `20261201190000_photo_source_version.sql` on the Supabase project.
- [ ] Deploy and check that live feed photos and share previews use R2.

## Storage and access

The existing Supabase Storage upload path remains the source of truth for post, avatar, canteen, and report writes. The Worker serves a private R2 mirror at `/api/photo`. Before serving image bytes or a conditional response, it asks Supabase whether the current object exists and has a visible reference. The fingerprint returned by the check prefixes the original object path in R2. A later upload to the same path produces a different key. Cache misses use the guarded Supabase photo endpoint and populate R2 for subsequent requests.

Keep the bucket private, with its `r2.dev` URL off and no public custom domain. A delete or moderation action revokes delivery through the live check. Backup and historical mirrored copies remain private.

## Release and rollback

Use the backup manifest to verify the seed before uploading. The seed script checks that the target bucket is private before copying. Apply the source version SQL before deploying the binding. Verify Worker responses and test source deletion in a disposable Supabase project. Keep the original objects for rollback.

The seed preflight verified 79 files totaling 21,706,076 bytes. The production migration dry run listed only the source version RPC migration. The local Supabase integration suite and the Worker runtime smoke test passed, including revocation after a successful cached photo read.

The prior Worker version uses the Supabase photo endpoint. With the R2 binding absent, the same-origin photo endpoint redirects to that endpoint. The frontend can also be built with `VITE_USE_WORKER_PHOTOS=0` for direct Supabase photo URLs. A Supabase API restriction can still affect login, live data and the photo visibility check.
