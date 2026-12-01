# Verification
From app:
- `npm ci`
- `npm test` (unit: service worker timeout, motion media query, feed/domain)
- `npm run build`
- Playwright (optional install — keep lockfile clean):
  - `npm install --no-save --package-lock=false @playwright/test@1.51.1`
  - `npx playwright install chromium`
  - `npx playwright test`
- UX polish coverage includes BottomNav long-press tap, ConfirmDialog Cancel focus + Escape, skip link, offline banner, PostDialog viewport CSS vars (`tests/browser/navigation.spec.js`, `tests/browser/ux-polish.spec.js`).

Browser tests use demo data (leave VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY unset) or mocked Supabase responses for moderation. They exercise mobile routes, seen history, sharing, profile search, image cropping and deletion controls. The local Supabase integration test verifies database permissions and Storage cleanup.

Live smoke after deploy: hard-reload guest + signed-in on https://moraplates.live; check first-plate density, Profile vs Helena z-order, install copy, and OG unfurl for a `/posts/:id` or `/canteens/:id` link.

Run `node tests/integration/helena-conversations.mjs` from `app` with the Gemini and Supabase settings configured. It uses fixture menus for multilingual conversation checks and reads the configured public catalog for the budget and recommendation conversation.

For an isolated local Supabase project, run `supabase init` if needed, `supabase start`, then `supabase db reset`. Load the local environment using `set -a; source <(supabase status -o env); set +a` and run `node tests/integration/supabase.mjs`. The integration script refuses non-local URLs and creates disposable test accounts. Never run it against production.
