-- 0004 — rules version 2: fixed penalty scoring + direct elimination.
--
--  * games.rules_version: 1 = legacy rules (configurable scoring, higher is better, target = winner).
--                         2 = penalty scoring computed by the DATABASE, lower is better, direct elimination.
--    Every existing game stays at 1 and keeps EXACTLY its previous behaviour: the legacy function bodies are copied
--    below as private.*_v1. No existing score, rank or row is modified by this migration.
--  * game_players.eliminated_round: the round after which a player was eliminated (score >= target_score).
--    A player takes part in a round while eliminated_round is null or >= that round's number.
--  * Penalty: |predicted - actual|; exactly one card and prediction 1 and actual 1 => -1. Cumulative, signed, never clamped.
--  * The game ends after the first round that leaves required_winners or fewer active players; the survivors win.
--  * Retries cannot score a round twice: the round row is locked and a second completion fails with round_not_playing.

alter table public.games add column rules_version int not null default 1 check (rules_version in (1, 2));
alter table public.game_players add column eliminated_round int check (eliminated_round >= 1);

-- ───────────────────────── helpers ─────────────────────────

create function private.penalty_delta(cards int, predicted int, actual int) returns int
language sql immutable as $$
  select case when cards = 1 and predicted = 1 and actual = 1 then -1 else abs(predicted - actual) end
$$;

-- Mirror of src/features/game/roundSequence.ts (ping-pong between max and min cards).
create function private.cards_for_round(seq jsonb, n int) returns int
language plpgsql immutable as $$
declare mn int := (seq->>'minCards')::int; mx int := (seq->>'maxCards')::int; span int; i int; off int;
begin
  span := mx - mn;
  if span = 0 then return mn; end if;
  i := (n - 1) % (2 * span);
  off := case when i <= span then i else 2 * span - i end;
  return case when seq->>'initialDirection' = 'desc' then mx - off else mn + off end;
end $$;

create function private.is_participant(p_round uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rounds r join game_players gp on gp.game_id = r.game_id
    where r.id = p_round and gp.player_id = p_player and (gp.eliminated_round is null or gp.eliminated_round >= r.round_number))
$$;

create function private.participant_count(p_round uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from rounds r join game_players gp on gp.game_id = r.game_id
  where r.id = p_round and (gp.eliminated_round is null or gp.eliminated_round >= r.round_number)
$$;

-- ───────────────────────── legacy bodies (rules v1), unchanged ─────────────────────────

create function private.complete_round_v1(p_round uuid, p_results jsonb, p_next_cards int, p_next_dealer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; n int; reached int; next_id uuid;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id for update;
  perform private.assert_host(g.group_id);
  if r.status <> 'playing' then raise exception 'round_not_playing'; end if;

  select count(*) into n from game_players where game_id = g.id;
  if jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) <> n then raise exception 'results_incomplete'; end if;
  if (select count(distinct (x->>'player_id')::uuid) from jsonb_array_elements(p_results) x
        join game_players gp on gp.game_id = g.id and gp.player_id = (x->>'player_id')::uuid) <> n then
    raise exception 'results_invalid_players';
  end if;
  if exists (select 1 from jsonb_array_elements(p_results) x
             where (x->>'actual')::int < 0 or (x->>'actual')::int > r.cards_per_player) then
    raise exception 'invalid_actual';
  end if;
  if (select sum((x->>'actual')::int) from jsonb_array_elements(p_results) x) <> r.cards_per_player then
    raise exception 'actuals_sum_mismatch';
  end if;
  if r.recording_mode = 'live' then
    if (select count(*) from tricks where round_id = p_round) <> r.cards_per_player then raise exception 'tricks_incomplete'; end if;
    if exists (select 1 from jsonb_array_elements(p_results) x
               where (x->>'actual')::int <> (select count(*) from tricks t where t.round_id = p_round and t.winner_player_id = (x->>'player_id')::uuid)) then
      raise exception 'actuals_differ_from_tricks';
    end if;
  end if;

  insert into round_results (round_id, player_id, predicted_tricks, actual_tricks, points_earned, score_before, score_after)
  select p_round, gp.player_id, pr.predicted_tricks, (x->>'actual')::int, (x->>'points')::int,
         gp.final_score, gp.final_score + (x->>'points')::int
  from jsonb_array_elements(p_results) x
  join game_players gp on gp.game_id = g.id and gp.player_id = (x->>'player_id')::uuid
  join predictions pr on pr.round_id = p_round and pr.player_id = gp.player_id;
  if (select count(*) from round_results where round_id = p_round) <> n then raise exception 'predictions_missing'; end if;

  update game_players gp set final_score = rr.score_after
  from round_results rr where rr.round_id = p_round and rr.player_id = gp.player_id and gp.game_id = g.id;
  update rounds set status = 'completed', completed_at = now() where id = p_round;

  perform private.refresh_ranking(g.id, false);
  select count(*) into reached from game_players where game_id = g.id and final_score >= g.target_score;

  if reached >= g.required_winners then
    update games set status = 'finished', finished_at = now() where id = g.id;
    perform private.refresh_ranking(g.id, true);
    return jsonb_build_object('finished', true, 'next_round_id', null);
  end if;
  next_id := private.new_round(g.id, r.round_number + 1, p_next_cards, p_next_dealer);
  return jsonb_build_object('finished', false, 'next_round_id', next_id);
end $$;

create function private.correct_round_v1(p_round uuid, p_actuals jsonb, p_points jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; before_vals jsonb; after_vals jsonb; total int;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id for update;
  perform private.assert_host(g.group_id);
  if r.status <> 'completed' then raise exception 'round_not_completed'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'reason_required'; end if;
  if (select sum((x->>'actual')::int) from jsonb_array_elements(p_actuals) x) <> r.cards_per_player
     or exists (select 1 from jsonb_array_elements(p_actuals) x where (x->>'actual')::int < 0 or (x->>'actual')::int > r.cards_per_player)
     or jsonb_array_length(p_actuals) <> (select count(*) from round_results where round_id = p_round) then
    raise exception 'actuals_sum_mismatch';
  end if;
  select count(*) into total from round_results rr join rounds ro on ro.id = rr.round_id where ro.game_id = g.id;
  if jsonb_array_length(p_points) <> total then raise exception 'points_incomplete'; end if;

  select jsonb_agg(jsonb_build_object('player_id', player_id, 'actual', actual_tricks, 'points', points_earned,
                                      'score_after', score_after)) into before_vals
  from round_results where round_id = p_round;

  update round_results rr set actual_tricks = (x->>'actual')::int
  from jsonb_array_elements(p_actuals) x where rr.round_id = p_round and rr.player_id = (x->>'player_id')::uuid;

  -- one statement: new points and rebuilt running totals together (keeps score_after = score_before + points)
  with np as (
    select rr.id, rr.player_id, ro.round_number, (x->>'points')::int as pts
    from round_results rr join rounds ro on ro.id = rr.round_id
    join jsonb_array_elements(p_points) x on (x->>'round_id')::uuid = rr.round_id and (x->>'player_id')::uuid = rr.player_id
    where ro.game_id = g.id
  ), cum as (
    select np.id, np.pts, sum(np.pts) over (partition by np.player_id order by np.round_number) as c from np
  )
  update round_results rr
  set points_earned = cum.pts, score_after = cum.c + gp.starting_score, score_before = cum.c + gp.starting_score - cum.pts
  from cum, game_players gp
  where rr.id = cum.id and gp.game_id = g.id and gp.player_id = rr.player_id;
  get diagnostics total = row_count;
  if total <> jsonb_array_length(p_points) then raise exception 'points_incomplete'; end if;

  update game_players gp set final_score = coalesce((
    select rr.score_after from round_results rr join rounds ro on ro.id = rr.round_id
    where ro.game_id = g.id and rr.player_id = gp.player_id order by ro.round_number desc limit 1), gp.starting_score)
  where gp.game_id = g.id;

  perform private.refresh_ranking(g.id, g.status = 'finished');

  select jsonb_agg(jsonb_build_object('player_id', player_id, 'actual', actual_tricks, 'points', points_earned,
                                      'score_after', score_after)) into after_vals
  from round_results where round_id = p_round;
  insert into audit_logs (group_id, game_id, round_id, actor_user_id, action_type, previous_value, new_value, reason)
  values (g.group_id, g.id, p_round, auth.uid(), 'round_corrected', before_vals, after_vals, btrim(p_reason));
end $$;

create function private.refresh_ranking_v1(p_game uuid, p_finalize boolean) returns void
language plpgsql security definer set search_path = public as $$
declare tgt int;
begin
  select target_score into tgt from games where id = p_game;
  update game_players gp set reached_target_round = q.rn
  from (
    select gp2.id, (
      select min(r.round_number) from round_results rr join rounds r on r.id = rr.round_id
      where r.game_id = gp2.game_id and rr.player_id = gp2.player_id and rr.score_after >= tgt
    ) as rn
    from game_players gp2 where gp2.game_id = p_game
  ) q where gp.id = q.id;

  if p_finalize then
    update game_players gp set finish_rank = x.rk
    from (
      select gp2.id, row_number() over (
        order by (gp2.final_score < tgt),                                          -- winners first
          case when gp2.final_score >= tgt then gp2.reached_target_round end,      -- by arrival
          case when gp2.final_score >= tgt then (
            select rr.score_after from round_results rr join rounds r on r.id = rr.round_id
            where r.game_id = gp2.game_id and r.round_number = gp2.reached_target_round and rr.player_id = gp2.player_id) end desc nulls last,
          gp2.final_score desc, gp2.seat_order
      ) as rk
      from game_players gp2 where gp2.game_id = p_game
    ) x where gp.id = x.id;
  end if;
end $$;

-- ───────────────────────── ranking dispatcher + v2 ranking ─────────────────────────

create or replace function private.refresh_ranking(p_game uuid, p_finalize boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  select rules_version into v from games where id = p_game;
  if v = 1 then
    perform private.refresh_ranking_v1(p_game, p_finalize);
    return;
  end if;
  -- v2: survivors first by ascending score, then the eliminated (later elimination first, then ascending score).
  -- rank() gives equal keys the same rank: no arbitrary tiebreaker.
  if p_finalize then
    update game_players gp set finish_rank = x.rk
    from (
      select id, rank() over (
        order by (eliminated_round is not null),
                 case when eliminated_round is not null then -eliminated_round end,
                 final_score) as rk
      from game_players where game_id = p_game
    ) x where gp.id = x.id;
  end if;
end $$;

-- ───────────────────────── participants-aware round functions ─────────────────────────

create or replace function private.new_round(p_game uuid, p_number int, p_cards int, p_dealer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare g games; rid uuid;
begin
  select * into g from games where id = p_game;
  if p_cards < (g.sequence_config->>'minCards')::int or p_cards > (g.sequence_config->>'maxCards')::int then
    raise exception 'cards_out_of_sequence';
  end if;
  -- the dealer must still be in the game
  if not exists (select 1 from game_players where game_id = p_game and player_id = p_dealer and eliminated_round is null) then
    raise exception 'unknown_player';
  end if;
  insert into rounds (game_id, round_number, cards_per_player, dealer_player_id, first_bidder_player_id)
  values (p_game, p_number, p_cards, p_dealer, p_dealer) returning id into rid;
  return rid;
end $$;

create or replace function public.set_dealer(p_round uuid, p_dealer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r rounds; g games;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_host(g.group_id);
  if r.status <> 'predicting' or exists (select 1 from prediction_submissions where round_id = p_round) then
    raise exception 'predictions_started';
  end if;
  if not private.is_participant(p_round, p_dealer) then raise exception 'unknown_player'; end if;
  update rounds set dealer_player_id = p_dealer, first_bidder_player_id = p_dealer where id = p_round;
  insert into audit_logs (group_id, game_id, round_id, actor_user_id, action_type, previous_value, new_value)
  values (g.group_id, g.id, p_round, auth.uid(), 'dealer_changed',
          jsonb_build_object('dealer', r.dealer_player_id), jsonb_build_object('dealer', p_dealer));
end $$;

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
        and (g.mode = 'single_device' or not exists (select 1 from group_members where player_id = p_player)))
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
        and (g.mode = 'single_device' or not exists (select 1 from group_members where player_id = p_player)))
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

create or replace function public.record_trick(p_round uuid, p_winner uuid) returns int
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
  if c >= r.cards_per_player then raise exception 'too_many_tricks'; end if;
  if not private.is_participant(p_round, p_winner) then raise exception 'unknown_player'; end if;
  insert into tricks (round_id, trick_number, winner_player_id, recorded_by) values (p_round, c + 1, p_winner, auth.uid());
  return c + 1;
end $$;

-- ───────────────────────── game creation / start (no more scoring configuration) ─────────────────────────

create or replace function public.create_game(
  p_group uuid, p_name text, p_player_ids uuid[], p_dealer uuid, p_target int, p_required int,
  p_scoring jsonb, p_sequence jsonb, p_mode text, p_dealer_rotation text default 'clockwise'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare gid uuid; n int := coalesce(array_length(p_player_ids, 1), 0); i int; v_code text;
begin
  perform private.assert_host(p_group);
  if n < 3 or n > 6 then raise exception 'player_count_invalid'; end if;
  if (select count(distinct x) from unnest(p_player_ids) x) <> n then raise exception 'duplicate_players'; end if;
  if (select count(*) from players where group_id = p_group and id = any (p_player_ids)) <> n then raise exception 'unknown_player'; end if;
  if not (p_dealer = any (p_player_ids)) then raise exception 'dealer_not_in_game'; end if;
  -- rules v2: required_winners = number of players who must SURVIVE, so it must be lower than the player count
  if p_required < 1 or p_required >= n then raise exception 'required_winners_invalid'; end if;
  if p_target is null or p_target < 1 then raise exception 'target_invalid'; end if;
  if exists (select 1 from games where group_id = p_group and status in ('lobby', 'in_progress')) then
    raise exception 'active_game_exists';
  end if;
  if (p_sequence->>'minCards')::int < 1 or (p_sequence->>'maxCards')::int < (p_sequence->>'minCards')::int
     or (p_sequence->>'maxCards')::int > 13 then raise exception 'sequence_invalid'; end if;
  loop
    v_code := private.gen_code(6);
    exit when not exists (select 1 from games g2 where g2.code = v_code);
  end loop;
  -- p_scoring is ignored: the penalty rule is fixed and computed here, never configured by a client
  insert into games (group_id, name, code, mode, target_score, required_winners, scoring_config, sequence_config,
                     host_user_id, first_dealer_player_id, dealer_rotation, rules_version)
  values (p_group, nullif(btrim(p_name), ''), v_code, p_mode, p_target, p_required,
          '{"mode":"penalty"}'::jsonb, p_sequence, auth.uid(), p_dealer, p_dealer_rotation, 2)
  returning id into gid;
  for i in 1..n loop
    insert into game_players (game_id, player_id, seat_order, ready)
    values (gid, p_player_ids[i], i - 1, p_mode = 'single_device');
  end loop;
  return jsonb_build_object('game_id', gid, 'code', v_code);
end $$;

create or replace function public.update_game_scoring(p_game uuid, p_scoring jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if; -- never change rules mid-game
  if g.rules_version = 2 then raise exception 'scoring_is_fixed'; end if;
  update games set scoring_config = p_scoring where id = p_game;
end $$;

create or replace function public.start_game(p_game uuid, p_first_cards int) returns uuid
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if;
  if g.rules_version = 1 and (g.scoring_config->>'mode' not in ('formula', 'matrix') or coalesce((g.scoring_config->>'confirmed')::boolean, false) is not true) then
    raise exception 'scoring_not_configured';
  end if;
  update games set status = 'in_progress', started_at = now() where id = p_game;
  -- v2: the first round's size comes from the sequence, never from the client
  return private.new_round(p_game, 1,
    case when g.rules_version = 2 then private.cards_for_round(g.sequence_config, 1) else p_first_cards end,
    g.first_dealer_player_id);
end $$;

-- ───────────────────────── round completion (rules v2: the database scores) ─────────────────────────

create function private.complete_round_v2(p_round uuid, p_results jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; n int; nall int; active_left int; next_id uuid; dealer_seat int; next_dealer uuid;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id for update;
  perform private.assert_host(g.group_id);
  -- a retry (reconnection, double tap) finds the round already completed and is refused: no double scoring
  if r.status <> 'playing' then raise exception 'round_not_playing'; end if;

  n := private.participant_count(p_round);
  if jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) <> n then raise exception 'results_incomplete'; end if;
  if (select count(distinct (x->>'player_id')::uuid) from jsonb_array_elements(p_results) x
        where private.is_participant(p_round, (x->>'player_id')::uuid)) <> n then
    raise exception 'results_invalid_players';
  end if;
  if exists (select 1 from jsonb_array_elements(p_results) x
             where (x->>'actual')::int < 0 or (x->>'actual')::int > r.cards_per_player) then
    raise exception 'invalid_actual';
  end if;
  if (select sum((x->>'actual')::int) from jsonb_array_elements(p_results) x) <> r.cards_per_player then
    raise exception 'actuals_sum_mismatch';
  end if;
  if r.recording_mode = 'live' then
    if (select count(*) from tricks where round_id = p_round) <> r.cards_per_player then raise exception 'tricks_incomplete'; end if;
    if exists (select 1 from jsonb_array_elements(p_results) x
               where (x->>'actual')::int <> (select count(*) from tricks t where t.round_id = p_round and t.winner_player_id = (x->>'player_id')::uuid)) then
      raise exception 'actuals_differ_from_tricks';
    end if;
  end if;

  -- points are computed HERE from the stored prediction and the actual tricks; any client-sent points are ignored
  insert into round_results (round_id, player_id, predicted_tricks, actual_tricks, points_earned, score_before, score_after)
  select p_round, gp.player_id, pr.predicted_tricks, (x->>'actual')::int,
         private.penalty_delta(r.cards_per_player, pr.predicted_tricks, (x->>'actual')::int),
         gp.final_score,
         gp.final_score + private.penalty_delta(r.cards_per_player, pr.predicted_tricks, (x->>'actual')::int)
  from jsonb_array_elements(p_results) x
  join game_players gp on gp.game_id = g.id and gp.player_id = (x->>'player_id')::uuid
  join predictions pr on pr.round_id = p_round and pr.player_id = gp.player_id;
  if (select count(*) from round_results where round_id = p_round) <> n then raise exception 'predictions_missing'; end if;

  update game_players gp set final_score = rr.score_after
  from round_results rr where rr.round_id = p_round and rr.player_id = gp.player_id and gp.game_id = g.id;
  update rounds set status = 'completed', completed_at = now() where id = p_round;

  -- direct elimination: only now that the WHOLE round is scored; simultaneous crossings are all eliminated together
  update game_players set eliminated_round = r.round_number
  where game_id = g.id and eliminated_round is null and final_score >= g.target_score
    and player_id in (select player_id from round_results where round_id = p_round);
  select count(*) into active_left from game_players where game_id = g.id and eliminated_round is null;

  if active_left <= g.required_winners then
    update games set status = 'finished', finished_at = now() where id = g.id;
    perform private.refresh_ranking(g.id, true);
    return jsonb_build_object('finished', true, 'next_round_id', null);
  end if;

  -- next round: only the players still in the game; the deal moves clockwise to the next ACTIVE player
  select count(*) into nall from game_players where game_id = g.id;
  select seat_order into dealer_seat from game_players where game_id = g.id and player_id = r.dealer_player_id;
  select gp.player_id into next_dealer from game_players gp
    where gp.game_id = g.id and gp.eliminated_round is null
    order by (case when ((gp.seat_order - dealer_seat + nall) % nall) = 0 then nall else ((gp.seat_order - dealer_seat + nall) % nall) end)
    limit 1;
  next_id := private.new_round(g.id, r.round_number + 1, private.cards_for_round(g.sequence_config, r.round_number + 1), next_dealer);
  return jsonb_build_object('finished', false, 'next_round_id', next_id);
end $$;

create or replace function public.complete_round(p_round uuid, p_results jsonb, p_next_cards int, p_next_dealer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  select g.rules_version into v from rounds r join games g on g.id = r.game_id where r.id = p_round;
  if v is null then raise exception 'round_not_found'; end if;
  if v = 1 then return private.complete_round_v1(p_round, p_results, p_next_cards, p_next_dealer); end if;
  return private.complete_round_v2(p_round, p_results);
end $$;

-- ───────────────────────── correction (rules v2) ─────────────────────────
-- Re-scores the WHOLE game from the stored predictions and actuals (client points are ignored). A correction that would
-- change who was eliminated, or when, is refused: later rounds were played with the original set of players.

create function private.correct_round_v2(p_round uuid, p_actuals jsonb, p_reason text) returns void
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
    where gp.game_id = g.id and gp.eliminated_round is distinct from (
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

create or replace function public.correct_round(p_round uuid, p_actuals jsonb, p_points jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  select g.rules_version into v from rounds r join games g on g.id = r.game_id where r.id = p_round;
  if v is null then raise exception 'round_not_found'; end if;
  if v = 1 then perform private.correct_round_v1(p_round, p_actuals, p_points, p_reason); return; end if;
  perform private.correct_round_v2(p_round, p_actuals, p_reason);
end $$;
