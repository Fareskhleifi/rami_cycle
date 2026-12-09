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
   `0001_schema_rls`, `0002_functions`, `0003_winners_at_end`, `0004_penalty_elimination_rules` (rules v2), `0005_lifecycle`
   (cancel/abandon, archive, lobby editing, leave/withdrawal, idempotent tricks) — all in `supabase/migrations/`, strictly in this order.
   **Release rule:** a migration must be live on an environment BEFORE the frontend that needs it reaches that environment
   (Vercel deploys Production on every merge to `main`). 0001–0004 are on Production and Staging; **0005 is not applied anywhere yet**.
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
- **Rules v2 — fixed penalty scoring, direct elimination** (the only mode for new games; nothing to configure):
  - Each round, a player's points = `|prediction − actual tricks|`. With exactly one card per player, predicting 1 and
    winning the trick gives **−1**. Scores are cumulative, signed integers, never clamped; everyone starts at 0.
  - **Lower is better.** At the end of a completed round, every player at or above `target_score` (default 10) is
    **eliminated for good**: no cards, predictions or tricks in later rounds, and a later −1 cannot bring them back.
    Simultaneous eliminations are evaluated together after the whole round is scored.
  - The game ends when `required_winners` (default 2) players or fewer remain; the survivors win, ranked by ascending
    score. Equal scores share a rank (no arbitrary tiebreak). If simultaneous eliminations leave fewer survivors than
    `required_winners`, only those survivors win (possibly nobody). Eliminated players are ranked after the winners,
    the later eliminated first, then by ascending score.
  - **The database is authoritative online:** `complete_round` computes the points itself from the stored predictions and
    actual tricks (client points are ignored), marks eliminations, builds the next round with the remaining players only
    and moves the deal to the next active player. A retried completion is refused (`round_not_playing`), so a round can
    never be scored twice. `correct_round` re-scores the whole game and refuses a correction that would change who was
    eliminated, or when.
  - **Rules versions:** `games.rules_version` is 1 for every game created before migration 0004 (legacy configurable
    scoring, higher is better): those games keep their stored scores and behaviour and are never recalculated. Statistics
    aggregates only count version 2 games (lower is better); version 1 games stay visible in history.
- **Corrections** (`correct_round`) never overwrite silently: reason required, scores recomputed for the whole game,
  previous/new values written to the append-only `audit_logs`. A corrected round is flagged in the UI; its trick log is kept as originally recorded.
- **Offline**: the app shell is cached; multiplayer writes are disabled when offline and data resyncs on reconnect.
- **Recovery**: "Récupérer" lets a new device claim an existing profile using the group invite code (trusted-group model).
- Single-device mode shows a privacy screen between players.

## Languages
French by default, Arabic (RTL) partially translated — missing keys fall back to French (`src/locales`).

## PWA install
iPhone: open in Safari → Share → *Add to Home Screen*. Android/Chrome: menu → *Install app*.

## Tests
```bash
npm test                 # unit (rules, scoring, stats, i18n) + DB integration on an in-process Postgres (PGlite)
npm run test:e2e         # Playwright, iPhone viewport — needs a real Supabase project in .env
npm run test:e2e:local   # Playwright, local pass-and-play: offline, privacy between turns, one-card outcomes, full game, help center (no Supabase)
```
The DB integration tests run the real migrations and exercise RLS, hidden predictions, turn order, the last-bidder rule,
host-only actions, correction + audit, game completion, rules v2, one-card outcomes and the game lifecycle (0005).

## Game modes
| Mode | Cards | Devices | Status |
|---|---|---|---|
| Physical Table (`games.mode = multi`) | real deck | one phone per player, private announcements | available |
| Local pass-and-play (`/local`, browser only, offline) | real deck | one shared phone | available |
| Online Virtual | digital cards in the app | remote players | **not built** — its card rules are an open product decision |

Rules and scoring are shared (`src/features/game`); only the input/output differs. One-card rounds use **Je gagne / Je perds**
(win −1, lose 0, wrong announcement +1). A shared phone synchronised online is `games.mode = single_device`.

## Game lifecycle
Host: edit name/target/winners (lobby only), remove a seat (lobby), cancel (lobby → `cancelled`), abandon (in progress → `abandoned`,
results kept), archive/unarchive (hide only, never deletes). Player: leave in the lobby (removed) or in a game in progress
(withdrawal: stays in the current round, out afterwards, score frozen). The host cannot leave until the host-transfer decision
(see `PRODUCT_DECISIONS_REQUIRED.md`). These need migration 0005.

## Help, feedback and match story
- **Rules & help** (`/help`, `/local/help`): searchable, works offline; every worked example is computed by the real scoring function, plus a practice calculator.
- **Sound / haptics / animations** are optional and off-switchable (Settings, and the local home); reduced-motion is honoured. Play never depends on them.
- **Match Story**: highlights (winner, best announcer, first elimination, closest finish, one-card record, streak) computed only from recorded rounds; sharing is text-only and user-triggered.

## Local pass-and-play mode
Open `/local` (link on the home / onboarding screens): several players share ONE device. No invitation code, no Supabase session, no network.
- Rules, penalty scoring and elimination are the same shared engine as online (`src/features/game`); `src/features/local` only orchestrates them like the database functions do online. The app never deals cards (the deck is physical), so the only private information is a player's prediction.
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
