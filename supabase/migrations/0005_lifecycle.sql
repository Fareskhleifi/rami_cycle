-- 0005 — game lifecycle (decisions D8, D10, D11, D12) and idempotent trick recording.
--
--  * status 'cancelled' (lobby cancelled by the host) next to 'abandoned' (game stopped while in progress).
--  * archive / unarchive (soft hide, never a delete) — host only, closed games only.
--  * lobby editing (update_game_settings, lobby_add_player, lobby_remove_player) — frozen as soon as the game starts.
--  * leave_game: lobby = removed + reseated; in progress (rules v2) = WITHDRAWAL: takes no part from the next round,
--    score frozen, ranked after the eliminated ("a quitté"), the normal end rule applies.
--  * the host cannot leave (host_transfer_required): host transfer (D9) needs a decision on a game-level host,
--    so NO group permission is changed here.
--  * record_trick / undo_trick accept an optional expected trick count: a retried or double-tapped request is refused
--    (trick_count_mismatch) instead of recording a second trick.
--  Nothing here modifies existing rows; every existing game keeps its rules version and its data.

alter table public.games drop constraint if exists games_status_check;
alter table public.games add constraint games_status_check
  check (status in ('lobby', 'in_progress', 'finished', 'abandoned', 'cancelled'));
alter table public.games add column archived_at timestamptz;
alter table public.games add column archived_by uuid references auth.users (id);
alter table public.game_players add column withdrawn boolean not null default false;
create index games_group_archived_idx on public.games (group_id, archived_at);

-- ───────────────────────── helpers ─────────────────────────

-- Removes a player from a LOBBY and keeps seat_order contiguous (0..n-1) and the first dealer valid.
create function private.remove_lobby_player(p_game uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from game_players where game_id = p_game and player_id = p_player;
  if not found then raise exception 'not_in_game'; end if;
  update game_players set seat_order = seat_order + 100 where game_id = p_game; -- avoid transient unique violations
  update game_players gp set seat_order = x.rn
  from (select id, row_number() over (order by seat_order) - 1 as rn from game_players where game_id = p_game) x
  where gp.id = x.id;
  update games g set first_dealer_player_id = (select player_id from game_players where game_id = p_game order by seat_order limit 1)
  where g.id = p_game and not exists (select 1 from game_players where game_id = p_game and player_id = g.first_dealer_player_id);
end $$;

-- ───────────────────────── cancel / abandon (D10) ─────────────────────────

create or replace function public.abandon_game(p_game uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare g games; new_status text;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status in ('finished', 'abandoned', 'cancelled') then raise exception 'game_closed'; end if;
  -- lobby cancelled before it started = 'cancelled' ; stopped while in progress = 'abandoned' (partial results are kept)
  new_status := case when g.status = 'lobby' then 'cancelled' else 'abandoned' end;
  update games set status = new_status, finished_at = now() where id = p_game;
  insert into audit_logs (group_id, game_id, actor_user_id, action_type, previous_value, new_value, reason)
  values (g.group_id, g.id, auth.uid(), 'game_' || new_status, jsonb_build_object('status', g.status),
          jsonb_build_object('status', new_status), nullif(btrim(coalesce(p_reason, '')), ''));
end $$;

-- ───────────────────────── archive (D11): hide, never delete ─────────────────────────

create function public.archive_game(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status not in ('finished', 'abandoned', 'cancelled') then raise exception 'game_not_closed'; end if;
  if g.archived_at is not null then raise exception 'already_archived'; end if;
  update games set archived_at = now(), archived_by = auth.uid() where id = p_game;
  insert into audit_logs (group_id, game_id, actor_user_id, action_type, previous_value, new_value)
  values (g.group_id, g.id, auth.uid(), 'game_archived', jsonb_build_object('archived', false), jsonb_build_object('archived', true));
end $$;

create function public.unarchive_game(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.archived_at is null then raise exception 'not_archived'; end if;
  update games set archived_at = null, archived_by = null where id = p_game;
  insert into audit_logs (group_id, game_id, actor_user_id, action_type, previous_value, new_value)
  values (g.group_id, g.id, auth.uid(), 'game_unarchived', jsonb_build_object('archived', true), jsonb_build_object('archived', false));
end $$;

-- ───────────────────────── lobby editing (D12): lobby only, frozen at start ─────────────────────────

create function public.update_game_settings(
  p_game uuid, p_name text, p_target int, p_required int, p_sequence jsonb, p_mode text
) returns void
language plpgsql security definer set search_path = public as $$
declare g games; n int;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if; -- every setting is frozen once the game starts
  select count(*) into n from game_players where game_id = p_game;
  if p_target is null or p_target < 1 then raise exception 'target_invalid'; end if;
  if p_required < 1 or (g.rules_version = 2 and p_required >= n) or p_required > 6 then raise exception 'required_winners_invalid'; end if;
  if (p_sequence->>'minCards')::int < 1 or (p_sequence->>'maxCards')::int < (p_sequence->>'minCards')::int
     or (p_sequence->>'maxCards')::int > 13 then raise exception 'sequence_invalid'; end if;
  if p_mode not in ('multi', 'single_device') then raise exception 'invalid_mode'; end if;
  update games set name = nullif(btrim(p_name), ''), target_score = p_target, required_winners = p_required,
                   sequence_config = p_sequence, mode = p_mode where id = p_game;
  insert into audit_logs (group_id, game_id, actor_user_id, action_type, previous_value, new_value)
  values (g.group_id, g.id, auth.uid(), 'settings_changed',
          jsonb_build_object('name', g.name, 'target', g.target_score, 'required', g.required_winners, 'sequence', g.sequence_config, 'mode', g.mode),
          jsonb_build_object('name', nullif(btrim(p_name), ''), 'target', p_target, 'required', p_required, 'sequence', p_sequence, 'mode', p_mode));
end $$;

create function public.lobby_add_player(p_game uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g games; n int;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if;
  if not exists (select 1 from players where id = p_player and group_id = g.group_id) then raise exception 'unknown_player'; end if;
  if exists (select 1 from game_players where game_id = p_game and player_id = p_player) then raise exception 'duplicate_players'; end if;
  select count(*) into n from game_players where game_id = p_game;
  if n >= 6 then raise exception 'player_count_invalid'; end if;
  insert into game_players (game_id, player_id, seat_order, ready) values (p_game, p_player, n, g.mode = 'single_device');
  insert into audit_logs (group_id, game_id, actor_user_id, action_type, new_value)
  values (g.group_id, g.id, auth.uid(), 'lobby_player_added', jsonb_build_object('player_id', p_player));
end $$;

create function public.lobby_remove_player(p_game uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if;
  if p_player = private.my_player(g.group_id) then raise exception 'host_transfer_required'; end if;
  perform private.remove_lobby_player(p_game, p_player);
  insert into audit_logs (group_id, game_id, actor_user_id, action_type, previous_value)
  values (g.group_id, g.id, auth.uid(), 'lobby_player_removed', jsonb_build_object('player_id', p_player));
end $$;

-- ───────────────────────── leave (D8) ─────────────────────────

create function public.leave_game(p_game uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g games; me uuid; gp game_players; r rounds;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_member(g.group_id);
  me := private.my_player(g.group_id);
  select * into gp from game_players where game_id = p_game and player_id = me;
  if not found then raise exception 'not_in_game'; end if;
  -- D9 (host auto-transfer) is not decided yet: the host cannot leave, and no group permission is changed here
  if private.is_group_host(g.group_id) then raise exception 'host_transfer_required'; end if;

  if g.status = 'lobby' then
    perform private.remove_lobby_player(p_game, me);
    insert into audit_logs (group_id, game_id, actor_user_id, action_type, previous_value)
    values (g.group_id, g.id, auth.uid(), 'player_left', jsonb_build_object('player_id', me, 'phase', 'lobby'));
    return jsonb_build_object('left', true, 'phase', 'lobby');
  elsif g.status = 'in_progress' then
    if g.rules_version <> 2 then raise exception 'not_supported_for_legacy_rules'; end if;
    if gp.eliminated_round is not null then raise exception 'already_out'; end if;
    select * into r from rounds where game_id = p_game order by round_number desc limit 1 for update;
    -- withdrawal: still counted in the CURRENT round (the host acts for them if needed), out from the next one
    update game_players set withdrawn = true, eliminated_round = r.round_number where id = gp.id;
    insert into audit_logs (group_id, game_id, round_id, actor_user_id, action_type, previous_value, new_value)
    values (g.group_id, g.id, r.id, auth.uid(), 'player_left', jsonb_build_object('player_id', me, 'phase', 'in_progress'),
            jsonb_build_object('out_from_round', r.round_number + 1, 'frozen_score', gp.final_score));
    return jsonb_build_object('left', true, 'phase', 'in_progress', 'out_from_round', r.round_number + 1);
  end if;
  raise exception 'game_closed';
end $$;

-- ───────────────────────── start (minimum players re-checked after lobby edits) ─────────────────────────

create or replace function public.start_game(p_game uuid, p_first_cards int) returns uuid
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if;
  -- the table must hold 3 to 6 players (the host may have edited it, or players may have left the lobby)
  if (select count(*) from game_players where game_id = p_game) < 3 then raise exception 'player_count_invalid'; end if;
  if g.rules_version = 2 and g.required_winners >= (select count(*) from game_players where game_id = p_game) then
    raise exception 'required_winners_invalid';
  end if;
  if g.rules_version = 1 and (g.scoring_config->>'mode' not in ('formula', 'matrix') or coalesce((g.scoring_config->>'confirmed')::boolean, false) is not true) then
    raise exception 'scoring_not_configured';
  end if;
  update games set status = 'in_progress', started_at = now() where id = p_game;
  -- v2: the first round's size comes from the sequence, never from the client
  return private.new_round(p_game, 1,
    case when g.rules_version = 2 then private.cards_for_round(g.sequence_config, 1) else p_first_cards end,
    g.first_dealer_player_id);
end $$;

-- ───────────────────────── predictions on behalf of a withdrawn player ─────────────────────────

create or replace function public.submit_prediction(p_round uuid, p_player uuid, p_value int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; n int; nall int; done int; nxt uuid; sum_others int; dealer_seat int;
begin
  select * into r from rounds where id = p_round for update; -- serializes concurrent submissions
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_member(g.group_id);
  if r.status <> 'predicting' then raise exception 'predictions_closed'; end if;

  if not (
    private.my_player(g.group_id) = p_player
    or (private.is_group_host(g.group_id)
        and (g.mode = 'single_device' or not exists (select 1 from group_members where player_id = p_player)
             or exists (select 1 from game_players wp where wp.game_id = g.id and wp.player_id = p_player and wp.withdrawn)))
  ) then raise exception 'not_allowed_for_player'; end if;

  -- an eliminated player takes no part in the round: no prediction
  if not private.is_participant(p_round, p_player) then raise exception 'unknown_player'; end if;
  if exists (select 1 from prediction_submissions where round_id = p_round and player_id = p_player) then
    raise exception 'already_submitted';
  end if;
  if p_value is null or p_value < 0 or p_value > r.cards_per_player then raise exception 'out_of_range'; end if;

  n := private.participant_count(p_round);
  select count(*) into nall from game_players where game_id = g.id;
  select seat_order into dealer_seat from game_players where game_id = g.id and player_id = r.dealer_player_id;
  select gp.player_id into nxt from game_players gp
    where gp.game_id = g.id and private.is_participant(p_round, gp.player_id)
      and not exists (select 1 from prediction_submissions s where s.round_id = p_round and s.player_id = gp.player_id)
    order by ((gp.seat_order - dealer_seat + nall) % nall) limit 1;
  if nxt is distinct from p_player then raise exception 'not_your_turn'; end if;

  select count(*), coalesce(sum(predicted_tricks), 0) into done, sum_others from predictions where round_id = p_round;
  if done = n - 1 and sum_others + p_value = r.cards_per_player then raise exception 'sum_equals_cards'; end if;

  insert into predictions (round_id, player_id, predicted_tricks) values (p_round, p_player, p_value);
  insert into prediction_submissions (round_id, player_id) values (p_round, p_player);
  if done + 1 = n then update rounds set status = 'revealed' where id = p_round; end if;
  return jsonb_build_object('revealed', done + 1 = n);
end $$;

create or replace function public.forbidden_prediction(p_round uuid, p_player uuid) returns int
language plpgsql stable security definer set search_path = public as $$
declare r rounds; g games; n int; done int; sum_others int; f int;
begin
  select * into r from rounds where id = p_round;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_member(g.group_id);
  if not (
    private.my_player(g.group_id) = p_player
    or (private.is_group_host(g.group_id)
        and (g.mode = 'single_device' or not exists (select 1 from group_members where player_id = p_player)
             or exists (select 1 from game_players wp where wp.game_id = g.id and wp.player_id = p_player and wp.withdrawn)))
  ) then raise exception 'not_allowed_for_player'; end if;
  if r.status <> 'predicting' then return null; end if;
  n := private.participant_count(p_round);
  select count(*), coalesce(sum(predicted_tricks), 0) into done, sum_others from predictions where round_id = p_round;
  if done <> n - 1 or exists (select 1 from prediction_submissions where round_id = p_round and player_id = p_player) then
    return null;
  end if;
  f := r.cards_per_player - sum_others;
  if f < 0 or f > r.cards_per_player then return null; end if;
  return f;
end $$;

-- ───────────────────────── ranking and corrections with withdrawn players ─────────────────────────

create or replace function private.refresh_ranking(p_game uuid, p_finalize boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  select rules_version into v from games where id = p_game;
  if v = 1 then
    perform private.refresh_ranking_v1(p_game, p_finalize);
    return;
  end if;
  -- v2: survivors first by ascending score, then the eliminated (later elimination first), then those who left ("a quitté").
  -- rank() gives equal keys the same rank: no arbitrary tiebreaker.
  if p_finalize then
    update game_players gp set finish_rank = x.rk
    from (
      select id, rank() over (
        order by (case when withdrawn then 2 when eliminated_round is not null then 1 else 0 end),
                 case when eliminated_round is not null then -eliminated_round end,
                 final_score) as rk
      from game_players where game_id = p_game
    ) x where gp.id = x.id;
  end if;
end $$;

create or replace function private.correct_round_v2(p_round uuid, p_actuals jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; before_vals jsonb; after_vals jsonb; n int;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id for update;
  perform private.assert_host(g.group_id);
  if r.status <> 'completed' then raise exception 'round_not_completed'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'reason_required'; end if;
  select count(*) into n from round_results where round_id = p_round;
  if jsonb_array_length(p_actuals) <> n
     or (select sum((x->>'actual')::int) from jsonb_array_elements(p_actuals) x) <> r.cards_per_player
     or exists (select 1 from jsonb_array_elements(p_actuals) x where (x->>'actual')::int < 0 or (x->>'actual')::int > r.cards_per_player)
     or exists (select 1 from jsonb_array_elements(p_actuals) x where not exists
                (select 1 from round_results rr where rr.round_id = p_round and rr.player_id = (x->>'player_id')::uuid)) then
    raise exception 'actuals_sum_mismatch';
  end if;

  select jsonb_agg(jsonb_build_object('player_id', player_id, 'actual', actual_tricks, 'points', points_earned,
                                      'score_after', score_after)) into before_vals
  from round_results where round_id = p_round;

  update round_results rr set actual_tricks = (x->>'actual')::int
  from jsonb_array_elements(p_actuals) x where rr.round_id = p_round and rr.player_id = (x->>'player_id')::uuid;

  -- one statement: new points and rebuilt running totals together (keeps score_after = score_before + points)
  with np as (
    select rr.id, rr.player_id, ro.round_number,
           private.penalty_delta(ro.cards_per_player, rr.predicted_tricks, rr.actual_tricks) as pts
    from round_results rr join rounds ro on ro.id = rr.round_id where ro.game_id = g.id
  ), cum as (
    select np.id, np.pts, sum(np.pts) over (partition by np.player_id order by np.round_number) as c from np
  )
  update round_results rr
  set points_earned = cum.pts, score_after = cum.c + gp.starting_score, score_before = cum.c + gp.starting_score - cum.pts
  from cum, game_players gp
  where rr.id = cum.id and gp.game_id = g.id and gp.player_id = rr.player_id;

  update game_players gp set final_score = coalesce((
    select rr.score_after from round_results rr join rounds ro on ro.id = rr.round_id
    where ro.game_id = g.id and rr.player_id = gp.player_id order by ro.round_number desc limit 1), gp.starting_score)
  where gp.game_id = g.id;

  -- the elimination history must be exactly the one the game was played with
  if exists (
    select 1 from game_players gp
    where gp.game_id = g.id and not gp.withdrawn and gp.eliminated_round is distinct from (
      select min(ro.round_number) from round_results rr join rounds ro on ro.id = rr.round_id
      where ro.game_id = g.id and rr.player_id = gp.player_id and rr.score_after >= g.target_score)
  ) then
    raise exception 'correction_changes_elimination';
  end if;

  perform private.refresh_ranking(g.id, g.status = 'finished');

  select jsonb_agg(jsonb_build_object('player_id', player_id, 'actual', actual_tricks, 'points', points_earned,
                                      'score_after', score_after)) into after_vals
  from round_results where round_id = p_round;
  insert into audit_logs (group_id, game_id, round_id, actor_user_id, action_type, previous_value, new_value, reason)
  values (g.group_id, g.id, p_round, auth.uid(), 'round_corrected', before_vals, after_vals, btrim(p_reason));
end $$;

-- ───────────────────────── idempotent trick recording ─────────────────────────

drop function public.record_trick(uuid, uuid);
drop function public.undo_trick(uuid);

-- p_expected_count: the number of tricks the caller believes are recorded. A retry or double tap carries the same
-- value, finds the count already moved on, and is refused instead of recording a second trick.
create function public.record_trick(p_round uuid, p_winner uuid, p_expected_count int default null) returns int
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; c int;
begin
  select * into r from rounds where id = p_round for update; -- one trick at a time
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_host(g.group_id);
  if r.status <> 'playing' then raise exception 'round_not_playing'; end if;
  if r.recording_mode <> 'live' then raise exception 'wrong_recording_mode'; end if;
  select count(*) into c from tricks where round_id = p_round;
  if p_expected_count is not null and p_expected_count <> c then raise exception 'trick_count_mismatch'; end if;
  if c >= r.cards_per_player then raise exception 'too_many_tricks'; end if;
  if not private.is_participant(p_round, p_winner) then raise exception 'unknown_player'; end if;
  insert into tricks (round_id, trick_number, winner_player_id, recorded_by) values (p_round, c + 1, p_winner, auth.uid());
  return c + 1;
end $$;

create function public.undo_trick(p_round uuid, p_expected_count int default null) returns int
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; c int;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_host(g.group_id);
  if r.status <> 'playing' then raise exception 'round_not_playing'; end if;
  select count(*) into c from tricks where round_id = p_round;
  if p_expected_count is not null and p_expected_count <> c then raise exception 'trick_count_mismatch'; end if;
  delete from tricks where round_id = p_round and trick_number = (select max(trick_number) from tricks where round_id = p_round);
  select count(*) into c from tricks where round_id = p_round;
  return c;
end $$;

-- ───────────────────────── execute grants (same pattern as 0002) ─────────────────────────

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
