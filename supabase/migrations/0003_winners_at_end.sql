-- 0003 — winners are the players AT or above the target when the game ends.
-- A player who touched the target earlier but fell back below it is not a winner.
-- reached_target_round stays as the (informational) first arrival at the target.

create or replace function private.refresh_ranking(p_game uuid, p_finalize boolean) returns void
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

-- Same function as 0002 except the end condition counts players currently at/above the target.
create or replace function public.complete_round(p_round uuid, p_results jsonb, p_next_cards int, p_next_dealer uuid) returns jsonb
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
