# Rami Circle

*Play together. Track every round. Remember every game.*

Private PWA for a group of friends playing a physical, prediction-based trick-taking card game.
It replaces paper scorekeeping: players, dealer, hidden predictions, trick winners, automatic scores, full history and
statistics, synchronised in real time across phones. It is **not** a digital card game (no dealing, no cards on screen).

## Stack
React + TypeScript + Vite, Tailwind CSS v4, shadcn-style components (cva), Lucide, React Router, TanStack Query,
React Hook Form + Zod · Supabase (PostgreSQL, Realtime, Anonymous Auth, RLS, RPC) · vite-plugin-pwa · Vercel.

## Prerequisites
Node 20+, a Supabase project (free tier is fine), optionally the Supabase CLI.

## Setup
```bash
npm install
cp .env.example .env     # fill VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (anon key only — never the service-role key)
```

### Supabase
1. **Authentication → Providers → Anonymous sign-ins: enable.**
2. Apply the migrations in order (SQL editor, or `supabase db push` with the CLI):
   `supabase/migrations/0001_schema_rls.sql`, `supabase/migrations/0002_functions.sql`.
3. **Realtime:** migration 0001 adds the tables to the `supabase_realtime` publication. Nothing else to enable.
4. Optional demo data for a *local* database only: `supabase/seed.sql` (clearly marked DEMO, not joinable).

```bash
npm run dev      # http://localhost:5173
npm run build    # production build + service worker
```

## Architecture
- `src/features/game` — pure rules, no React: round sequence, dealer rotation, prediction validation (last-bidder rule),
  trick tallying, **scoring engine**, end condition, statistics. Fully unit-tested.
- `supabase/migrations` — normalised schema, RLS on every table, `SECURITY DEFINER` functions for every write
  (locks rows → no race conditions). Tables are read-only from the client.
- `src/services/api.ts` — the only place that talks to Supabase; `src/hooks/useApp.tsx` — session, realtime, connection state.

### Key behaviours
- **Hidden predictions**: `predictions` RLS only returns your own value until the round is `revealed`; the public
  `prediction_submissions` table shows who has submitted. The last bidder learns only the single forbidden value
  (`forbidden_prediction`), enforced again in `submit_prediction` (`sum(predictions) ≠ cards`).
- **Scoring is never assumed.** Games cannot start until the host configures a formula or a full matrix *and* confirms it.
  Points are computed by the TypeScript engine and stored per round with score before/after, so any score can be
  re-derived from the recorded results.
- **Corrections** (`correct_round`) never overwrite silently: reason required, scores recomputed for the whole game,
  previous/new values written to the append-only `audit_logs`. A corrected round is flagged in the UI; its trick log is kept as originally recorded (it is the evidence of the entry that was corrected). A correction can change who reached the target earlier; the finished game's status is not re-opened.
- **Game end**: the game ends after the round in which `required_winners` players are at or above `target_score`. Winners are the players at or above the target at that moment (someone who touched it earlier but fell back is not a winner), ranked by arrival, then score, then seat.
- **Offline**: the app shell is cached; multiplayer writes are disabled when offline and data resyncs on reconnect.
- **Recovery**: "Récupérer" lets a new device claim an existing profile using the group invite code (trusted-group model).
- Single-device mode shows a privacy screen between players.

> Trust model: the host's client supplies computed points to `complete_round`/`correct_round`; the database validates
> trick sums, turn order, roles and the prediction rule but does not re-implement the scoring formula.

## Languages
French by default, Arabic (RTL) partially translated — missing keys fall back to French (`src/locales`).

## PWA install
iPhone: open in Safari → Share → *Add to Home Screen*. Android/Chrome: menu → *Install app*.

## Tests
```bash
npm test                 # unit (rules, scoring, stats, i18n) + DB integration on an in-process Postgres (PGlite)
npm run test:e2e         # Playwright, iPhone viewport — needs a real Supabase project in .env
```
The DB integration tests run the real migrations and exercise RLS, hidden predictions, turn order, the last-bidder rule,
host-only actions, correction + audit, and game completion.

## Local pass-and-play mode
Open `/local` (link on the home / onboarding screens): several players share ONE device. No invitation code, no Supabase session, no network.
- Rules and scoring are the same shared engine as online (`src/features/game`); `src/features/local` only orchestrates them like the database functions do online. The app never deals cards (the deck is physical), so the only private information is a player's prediction.
- **Privacy:** before each announcement a hand-off screen ("Passez le téléphone à X — Je suis X") names the next player and nothing else; the selector is re-created for each player, predictions stay hidden until the last one is in, and after a page refresh nobody holds the phone (hand-off again).
- **Storage:** this browser only, versioned keys `rc.local.v1.current|history|quarantine|defaults`; unreadable or outdated data is moved to quarantine instead of crashing. Local history is separate from online history.
- The online app is a lazy chunk (`src/OnlineApp.tsx`): visiting `/local` never loads the Supabase client.

## Environments (staging vs production)
Use two separate Supabase projects: **production** (real group) and **staging** (everything else: previews, E2E).
- Vercel: set `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` twice — values of the production project scoped to
  *Production* only, values of the staging project scoped to *Preview* (and Development).
- Local `.env` should point to **staging**. Never run E2E tests against production.
- Initialise a new staging project from the committed migrations only: `supabase link --project-ref <staging-ref>`,
  then `supabase db push --dry-run --remote` (check the printed `Target:` line!) and finally `supabase db push --remote`.
  Also enable *Anonymous sign-ins* in the dashboard. Never run `db reset --remote`.
- `scripts/seed-test-smoke.mjs` creates the `TEST smoke` group and its four labelled players in staging (it refuses to
  run against `PROTECTED_REF`, the production project ref). Its output `E2E_GROUP_CODE` is what `npm run test:e2e` needs.

## Deploy
Vercel: import the repo, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, add a rewrite of all paths to `/index.html`
(`vercel.json` included). In Supabase → Authentication → URL configuration, add the Vercel domain.
