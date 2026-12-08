-- Rami Circle — transactional game functions (SECURITY DEFINER).
-- Errors are raised as `raise exception '<code>'` so the client can map them to messages.

-- ───────────────────────── private helpers ─────────────────────────

create function private.gen_code(len int) returns text language plpgsql volatile as $$
declare chars text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; r text := ''; i int;
begin
  for i in 1..len loop r := r || substr(chars, 1 + floor(random() * length(chars))::int, 1); end loop;
  return r;
end $$;

create function private.hash_code(code text) returns text language sql immutable as $$
  select encode(sha256(convert_to(upper(btrim(code)), 'utf8')), 'hex')
$$;

create function private.assert_member(gid uuid) returns void language plpgsql stable security definer
set search_path = public as $$
begin if not private.is_group_member(gid) then raise exception 'not_member'; end if; end $$;

create function private.assert_host(gid uuid) returns void language plpgsql stable security definer
set search_path = public as $$
begin if not private.is_group_host(gid) then raise exception 'not_host'; end if; end $$;

-- Recompute who reached the target (kept once reached) and, when finalizing, the final ranking.
create function private.refresh_ranking(p_game uuid, p_finalize boolean) returns void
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
        order by (gp2.reached_target_round is null), gp2.reached_target_round,
          (select rr.score_after from round_results rr join rounds r on r.id = rr.round_id
            where r.game_id = gp2.game_id and r.round_number = gp2.reached_target_round and rr.player_id = gp2.player_id) desc nulls last,
          gp2.final_score desc, gp2.seat_order
      ) as rk
      from game_players gp2 where gp2.game_id = p_game
    ) x where gp.id = x.id;
  end if;
end $$;

create function private.new_round(p_game uuid, p_number int, p_cards int, p_dealer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare g games; rid uuid;
begin
  select * into g from games where id = p_game;
  if p_cards < (g.sequence_config->>'minCards')::int or p_cards > (g.sequence_config->>'maxCards')::int then
    raise exception 'cards_out_of_sequence';
  end if;
  if not exists (select 1 from game_players where game_id = p_game and player_id = p_dealer) then
    raise exception 'unknown_player';
  end if;
  insert into rounds (game_id, round_number, cards_per_player, dealer_player_id, first_bidder_player_id)
  values (p_game, p_number, p_cards, p_dealer, p_dealer) returning id into rid;
  return rid;
end $$;

-- ───────────────────────── groups & players ─────────────────────────

create function public.create_group(p_name text, p_host_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare gid uuid; pid uuid; code text := private.gen_code(8);
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if coalesce(btrim(p_name), '') = '' or coalesce(btrim(p_host_name), '') = '' then raise exception 'name_required'; end if;
  insert into groups (name, invite_code_hash, created_by) values (btrim(p_name), private.hash_code(code), auth.uid())
    returning id into gid;
  insert into players (group_id, display_name) values (gid, btrim(p_host_name)) returning id into pid;
  insert into group_members (group_id, auth_user_id, player_id, role) values (gid, auth.uid(), pid, 'host');
  return jsonb_build_object('group_id', gid, 'player_id', pid, 'invite_code', code);
end $$;

create function public.regenerate_invite_code(p_group uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text := private.gen_code(8);
begin
  perform private.assert_host(p_group);
  update groups set invite_code_hash = private.hash_code(code) where id = p_group;
  return code;
end $$;

-- Lets a newcomer see who can be claimed before joining.
create function public.preview_group(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g groups;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into g from groups where invite_code_hash = private.hash_code(p_code);
  if not found then raise exception 'invalid_code'; end if;
  return jsonb_build_object('group_id', g.id, 'group_name', g.name, 'players', coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'display_name', p.display_name, 'avatar', p.avatar,
      'claimed', exists (select 1 from group_members m where m.player_id = p.id)) order by p.display_name)
    from players p where p.group_id = g.id), '[]'::jsonb));
end $$;

-- Join as a new player (p_new_name) or take over / recover an existing profile (p_player_id).
create function public.join_group(p_code text, p_player_id uuid, p_new_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g groups; pid uuid; r text := 'member'; old_role text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into g from groups where invite_code_hash = private.hash_code(p_code);
  if not found then raise exception 'invalid_code'; end if;

  if p_player_id is not null then
    if not exists (select 1 from players where id = p_player_id and group_id = g.id) then raise exception 'unknown_player'; end if;
    pid := p_player_id;
    select role into old_role from group_members where group_id = g.id and player_id = pid;
    if old_role is not null then r := old_role; end if;
    delete from group_members where group_id = g.id and player_id = pid;
  else
    if coalesce(btrim(p_new_name), '') = '' then raise exception 'name_required'; end if;
    begin
      insert into players (group_id, display_name) values (g.id, btrim(p_new_name)) returning id into pid;
    exception when unique_violation then raise exception 'name_taken';
    end;
  end if;
  delete from group_members where group_id = g.id and auth_user_id = auth.uid();
  insert into group_members (group_id, auth_user_id, player_id, role) values (g.id, auth.uid(), pid, r);
  return jsonb_build_object('group_id', g.id, 'player_id', pid);
end $$;

-- ───────────────────────── games ─────────────────────────

create function public.create_game(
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
  if p_required < 1 or p_required > n then raise exception 'required_winners_invalid'; end if;
  if exists (select 1 from games where group_id = p_group and status in ('lobby', 'in_progress')) then
    raise exception 'active_game_exists';
  end if;
  if (p_sequence->>'minCards')::int < 1 or (p_sequence->>'maxCards')::int < (p_sequence->>'minCards')::int
     or (p_sequence->>'maxCards')::int > 13 then raise exception 'sequence_invalid'; end if;
  loop
    v_code := private.gen_code(6);
    exit when not exists (select 1 from games g2 where g2.code = v_code);
  end loop;
  insert into games (group_id, name, code, mode, target_score, required_winners, scoring_config, sequence_config,
                     host_user_id, first_dealer_player_id, dealer_rotation)
  values (p_group, nullif(btrim(p_name), ''), v_code, p_mode, p_target, p_required,
          coalesce(p_scoring, '{"mode":"unconfigured"}'::jsonb), p_sequence, auth.uid(), p_dealer, p_dealer_rotation)
  returning id into gid;
  for i in 1..n loop
    insert into game_players (game_id, player_id, seat_order, ready)
    values (gid, p_player_ids[i], i - 1, p_mode = 'single_device');
  end loop;
  return jsonb_build_object('game_id', gid, 'code', v_code);
end $$;

create function public.find_game_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where code = upper(btrim(p_code));
  if not found then raise exception 'invalid_code'; end if;
  perform private.assert_member(g.group_id);
  return g.id;
end $$;

create function public.set_ready(p_game uuid, p_ready boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g games; me uuid;
begin
  select * into g from games where id = p_game;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_member(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if;
  me := private.my_player(g.group_id);
  update game_players set ready = p_ready where game_id = p_game and player_id = me;
  if not found then raise exception 'not_in_game'; end if;
end $$;

create function public.update_game_scoring(p_game uuid, p_scoring jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if; -- never change rules mid-game
  update games set scoring_config = p_scoring where id = p_game;
end $$;

create function public.start_game(p_game uuid, p_first_cards int) returns uuid
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status <> 'lobby' then raise exception 'game_not_in_lobby'; end if;
  if g.scoring_config->>'mode' not in ('formula', 'matrix') or coalesce((g.scoring_config->>'confirmed')::boolean, false) is not true then
    raise exception 'scoring_not_configured';
  end if;
  update games set status = 'in_progress', started_at = now() where id = p_game;
  return private.new_round(p_game, 1, p_first_cards, g.first_dealer_player_id);
end $$;

create function public.abandon_game(p_game uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = p_game for update;
  if not found then raise exception 'game_not_found'; end if;
  perform private.assert_host(g.group_id);
  if g.status in ('finished', 'abandoned') then raise exception 'game_closed'; end if;
  update games set status = 'abandoned', finished_at = now() where id = p_game;
  insert into audit_logs (group_id, game_id, actor_user_id, action_type, previous_value, reason)
  values (g.group_id, g.id, auth.uid(), 'game_abandoned', jsonb_build_object('status', g.status), p_reason);
end $$;

-- ───────────────────────── rounds ─────────────────────────

create function public.set_dealer(p_round uuid, p_dealer uuid) returns void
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
  if not exists (select 1 from game_players where game_id = g.id and player_id = p_dealer) then raise exception 'unknown_player'; end if;
  update rounds set dealer_player_id = p_dealer, first_bidder_player_id = p_dealer where id = p_round;
  insert into audit_logs (group_id, game_id, round_id, actor_user_id, action_type, previous_value, new_value)
  values (g.group_id, g.id, p_round, auth.uid(), 'dealer_changed',
          jsonb_build_object('dealer', r.dealer_player_id), jsonb_build_object('dealer', p_dealer));
end $$;

create function public.submit_prediction(p_round uuid, p_player uuid, p_value int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; n int; done int; nxt uuid; sum_others int; dealer_seat int;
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

  if not exists (select 1 from game_players where game_id = g.id and player_id = p_player) then raise exception 'unknown_player'; end if;
  if exists (select 1 from prediction_submissions where round_id = p_round and player_id = p_player) then
    raise exception 'already_submitted';
  end if;
  if p_value is null or p_value < 0 or p_value > r.cards_per_player then raise exception 'out_of_range'; end if;

  select count(*) into n from game_players where game_id = g.id;
  select seat_order into dealer_seat from game_players where game_id = g.id and player_id = r.dealer_player_id;
  select gp.player_id into nxt from game_players gp
    where gp.game_id = g.id and not exists (select 1 from prediction_submissions s where s.round_id = p_round and s.player_id = gp.player_id)
    order by ((gp.seat_order - dealer_seat + n) % n) limit 1;
  if nxt is distinct from p_player then raise exception 'not_your_turn'; end if;

  select count(*), coalesce(sum(predicted_tricks), 0) into done, sum_others from predictions where round_id = p_round;
  if done = n - 1 and sum_others + p_value = r.cards_per_player then raise exception 'sum_equals_cards'; end if;

  insert into predictions (round_id, player_id, predicted_tricks) values (p_round, p_player, p_value);
  insert into prediction_submissions (round_id, player_id) values (p_round, p_player);
  if done + 1 = n then update rounds set status = 'revealed' where id = p_round; end if;
  return jsonb_build_object('revealed', done + 1 = n);
end $$;

create function public.start_playing(p_round uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r rounds; g games;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_host(g.group_id);
  if r.status <> 'revealed' then raise exception 'round_not_revealed'; end if;
  update rounds set status = 'playing' where id = p_round;
end $$;

create function public.set_recording_mode(p_round uuid, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare r rounds; g games;
begin
  if p_mode not in ('live', 'quick') then raise exception 'invalid_mode'; end if;
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_host(g.group_id);
  if r.status not in ('revealed', 'playing') then raise exception 'round_not_playing'; end if;
  if exists (select 1 from tricks where round_id = p_round) then raise exception 'tricks_already_recorded'; end if;
  update rounds set recording_mode = p_mode where id = p_round;
end $$;

create function public.record_trick(p_round uuid, p_winner uuid) returns int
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
  if not exists (select 1 from game_players where game_id = g.id and player_id = p_winner) then raise exception 'unknown_player'; end if;
  insert into tricks (round_id, trick_number, winner_player_id, recorded_by) values (p_round, c + 1, p_winner, auth.uid());
  return c + 1;
end $$;

create function public.undo_trick(p_round uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r rounds; g games; c int;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'round_not_found'; end if;
  select * into g from games where id = r.game_id;
  perform private.assert_host(g.group_id);
  if r.status <> 'playing' then raise exception 'round_not_playing'; end if;
  delete from tricks where round_id = p_round and trick_number = (select max(trick_number) from tricks where round_id = p_round);
  select count(*) into c from tricks where round_id = p_round;
  return c;
end $$;

-- p_results: [{player_id, actual, points}]  — points come from the client scoring engine.
create function public.complete_round(p_round uuid, p_results jsonb, p_next_cards int, p_next_dealer uuid) returns jsonb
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
  select count(*) into reached from game_players where game_id = g.id and reached_target_round is not null;

  if reached >= g.required_winners then
    update games set status = 'finished', finished_at = now() where id = g.id;
    perform private.refresh_ranking(g.id, true);
    return jsonb_build_object('finished', true, 'next_round_id', null);
  end if;
  next_id := private.new_round(g.id, r.round_number + 1, p_next_cards, p_next_dealer);
  return jsonb_build_object('finished', false, 'next_round_id', next_id);
end $$;

-- p_actuals: [{player_id, actual}] for the corrected round
-- p_points : [{round_id, player_id, points}] recalculated by the client scoring engine for the WHOLE game
create function public.correct_round(p_round uuid, p_actuals jsonb, p_points jsonb, p_reason text) returns void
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

create function public.ack_round(p_round uuid) returns void
language plpgsql security definer set search_path = public as $$
declare gid uuid := private.round_group(p_round); me uuid;
begin
  perform private.assert_member(gid);
  me := private.my_player(gid);
  insert into round_acks (round_id, player_id) values (p_round, me) on conflict do nothing;
end $$;

-- The only thing the last bidder learns about the hidden predictions: the one value they may not announce.
-- Returns null when the restriction does not apply (not the last bidder yet, or the value is out of range).
create function public.forbidden_prediction(p_round uuid, p_player uuid) returns int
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
  select count(*) into n from game_players where game_id = g.id;
  select count(*), coalesce(sum(predicted_tricks), 0) into done, sum_others from predictions where round_id = p_round;
  if done <> n - 1 or exists (select 1 from prediction_submissions where round_id = p_round and player_id = p_player) then
    return null;
  end if;
  f := r.cards_per_player - sum_others;
  if f < 0 or f > r.cards_per_player then return null; end if;
  return f;
end $$;

-- ───────────────────────── execute grants ─────────────────────────

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
