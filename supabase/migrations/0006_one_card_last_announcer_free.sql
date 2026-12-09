-- 0006 — one-card rounds: the last announcer is FREE (Je gagne or Je perds).
-- The "sum of announcements must not equal the number of cards" rule applies only to rounds of 2 cards or more.
-- Replaces two functions (same signatures, same grants); no table, column or row is touched.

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
  -- the last announcer is constrained ONLY in rounds of 2+ cards; in a one-card round (Je gagne / Je perds) both answers are always allowed
  if r.cards_per_player > 1 and done = n - 1 and sum_others + p_value = r.cards_per_player then raise exception 'sum_equals_cards'; end if;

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
  if r.cards_per_player <= 1 then return null; end if; -- one-card round: nothing is forbidden
  n := private.participant_count(p_round);
  select count(*), coalesce(sum(predicted_tricks), 0) into done, sum_others from predictions where round_id = p_round;
  if done <> n - 1 or exists (select 1 from prediction_submissions where round_id = p_round and player_id = p_player) then
    return null;
  end if;
  f := r.cards_per_player - sum_others;
  if f < 0 or f > r.cards_per_player then return null; end if;
  return f;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
