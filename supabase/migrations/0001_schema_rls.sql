-- Rami Circle — schema, constraints and Row Level Security.
-- All writes to game tables go through SECURITY DEFINER functions (see 0002).

create schema if not exists private;

-- ───────────────────────── tables ─────────────────────────

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  invite_code_hash text not null,
  settings jsonb not null default '{}'::jsonb,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.players (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  name_normalized text generated always as (lower(btrim(display_name))) stored,
  avatar text not null default 'spade',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id, name_normalized)
);

create table public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  auth_user_id uuid not null references auth.users (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  role text not null default 'member' check (role in ('host', 'member')),
  joined_at timestamptz not null default now(),
  unique (group_id, auth_user_id),
  unique (group_id, player_id)
);
create index on public.group_members (auth_user_id);

create table public.games (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  name text,
  code text not null unique,
  status text not null default 'lobby' check (status in ('lobby', 'in_progress', 'finished', 'abandoned')),
  mode text not null default 'multi' check (mode in ('multi', 'single_device')),
  target_score int not null default 10 check (target_score > 0),
  required_winners int not null default 2 check (required_winners between 1 and 6),
  dealer_rotation text not null default 'clockwise' check (dealer_rotation in ('clockwise', 'manual')),
  scoring_config jsonb not null default '{"mode":"unconfigured"}'::jsonb,
  sequence_config jsonb not null default '{"minCards":1,"maxCards":5,"initialDirection":"desc","mode":"pingpong"}'::jsonb,
  host_user_id uuid not null references auth.users (id),
  first_dealer_player_id uuid references public.players (id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index on public.games (group_id, status);

create table public.game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  player_id uuid not null references public.players (id),
  seat_order int not null check (seat_order >= 0),
  starting_score int not null default 0,
  final_score int not null default 0,
  ready boolean not null default false,
  reached_target_round int,
  finish_rank int,
  unique (game_id, player_id),
  unique (game_id, seat_order)
);

create table public.rounds (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  round_number int not null check (round_number >= 1),
  cards_per_player int not null check (cards_per_player between 1 and 13),
  dealer_player_id uuid not null references public.players (id),
  first_bidder_player_id uuid not null references public.players (id),
  status text not null default 'predicting' check (status in ('predicting', 'revealed', 'playing', 'completed')),
  recording_mode text not null default 'live' check (recording_mode in ('live', 'quick')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (game_id, round_number)
);

-- Values are hidden by RLS until the round is revealed.
create table public.predictions (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.rounds (id) on delete cascade,
  player_id uuid not null references public.players (id),
  predicted_tricks int not null check (predicted_tricks >= 0),
  submitted_at timestamptz not null default now(),
  unique (round_id, player_id)
);

-- Who has submitted, without the value: readable by the whole group at any time.
create table public.prediction_submissions (
  round_id uuid not null references public.rounds (id) on delete cascade,
  player_id uuid not null references public.players (id),
  submitted_at timestamptz not null default now(),
  primary key (round_id, player_id)
);

create table public.tricks (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.rounds (id) on delete cascade,
  trick_number int not null check (trick_number >= 1),
  winner_player_id uuid not null references public.players (id),
  recorded_by uuid not null references auth.users (id),
  recorded_at timestamptz not null default now(),
  unique (round_id, trick_number)
);

create table public.round_results (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.rounds (id) on delete cascade,
  player_id uuid not null references public.players (id),
  predicted_tricks int not null check (predicted_tricks >= 0),
  actual_tricks int not null check (actual_tricks >= 0),
  points_earned int not null,
  score_before int not null,
  score_after int not null,
  unique (round_id, player_id),
  check (score_after = score_before + points_earned)
);

create table public.round_acks (
  round_id uuid not null references public.rounds (id) on delete cascade,
  player_id uuid not null references public.players (id),
  acked_at timestamptz not null default now(),
  primary key (round_id, player_id)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  game_id uuid references public.games (id) on delete cascade,
  round_id uuid references public.rounds (id) on delete cascade,
  actor_user_id uuid not null,
  action_type text not null,
  previous_value jsonb,
  new_value jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index on public.audit_logs (group_id, created_at desc);

-- Append-only audit trail.
create function private.audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'audit_logs is append-only'; end $$;
create trigger audit_no_update before update or delete on public.audit_logs
  for each row execute function private.audit_immutable();

-- ───────────────────────── helpers (RLS) ─────────────────────────

create function private.is_group_member(gid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = gid and auth_user_id = auth.uid())
$$;

create function private.is_group_host(gid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = gid and auth_user_id = auth.uid() and role = 'host')
$$;

create function private.my_player(gid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select player_id from group_members where group_id = gid and auth_user_id = auth.uid()
$$;

create function private.game_group(gid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select group_id from games where id = gid
$$;

create function private.round_group(rid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select g.group_id from rounds r join games g on g.id = r.game_id where r.id = rid
$$;

create function private.round_status(rid uuid) returns text
language sql stable security definer set search_path = public as $$
  select status from rounds where id = rid
$$;

grant usage on schema private to authenticated;
grant execute on all functions in schema private to authenticated;

-- ───────────────────────── RLS ─────────────────────────

alter table public.groups enable row level security;
alter table public.players enable row level security;
alter table public.group_members enable row level security;
alter table public.games enable row level security;
alter table public.game_players enable row level security;
alter table public.rounds enable row level security;
alter table public.predictions enable row level security;
alter table public.prediction_submissions enable row level security;
alter table public.tricks enable row level security;
alter table public.round_results enable row level security;
alter table public.round_acks enable row level security;
alter table public.audit_logs enable row level security;

create policy groups_read on public.groups for select to authenticated using (private.is_group_member(id));
create policy groups_host_update on public.groups for update to authenticated
  using (private.is_group_host(id)) with check (private.is_group_host(id));

create policy players_read on public.players for select to authenticated using (private.is_group_member(group_id));
create policy players_host_insert on public.players for insert to authenticated
  with check (private.is_group_host(group_id));
create policy players_update on public.players for update to authenticated
  using (private.is_group_host(group_id) or private.my_player(group_id) = id)
  with check (private.is_group_host(group_id) or private.my_player(group_id) = id);

create policy members_read on public.group_members for select to authenticated using (private.is_group_member(group_id));

create policy games_read on public.games for select to authenticated using (private.is_group_member(group_id));
create policy game_players_read on public.game_players for select to authenticated
  using (private.is_group_member(private.game_group(game_id)));
create policy rounds_read on public.rounds for select to authenticated
  using (private.is_group_member(private.game_group(game_id)));
create policy tricks_read on public.tricks for select to authenticated
  using (private.is_group_member(private.round_group(round_id)));
create policy results_read on public.round_results for select to authenticated
  using (private.is_group_member(private.round_group(round_id)));
create policy acks_read on public.round_acks for select to authenticated
  using (private.is_group_member(private.round_group(round_id)));
create policy submissions_read on public.prediction_submissions for select to authenticated
  using (private.is_group_member(private.round_group(round_id)));
create policy audit_read on public.audit_logs for select to authenticated using (private.is_group_member(group_id));

-- Hidden predictions: own value only, until the round is revealed.
create policy predictions_read on public.predictions for select to authenticated
  using (
    private.is_group_member(private.round_group(round_id))
    and (
      private.round_status(round_id) in ('revealed', 'playing', 'completed')
      or player_id = private.my_player(private.round_group(round_id))
    )
  );

-- ───────────────────────── grants ─────────────────────────

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant update (name, settings) on public.groups to authenticated;
grant insert (group_id, display_name, avatar) on public.players to authenticated;
grant update (display_name, avatar, updated_at) on public.players to authenticated;

create function private.touch_player() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger players_touch before update on public.players
  for each row execute function private.touch_player();

-- ───────────────────────── realtime ─────────────────────────

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['games','game_players','rounds','prediction_submissions','predictions','tricks','round_results','round_acks','players','group_members','audit_logs']
    loop
      execute format('alter publication supabase_realtime add table public.%I', t);
    end loop;
  end if;
end $$;
