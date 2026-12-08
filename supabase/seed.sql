-- DEMO DATA — local development only. Never run against a real group.
-- One demo group "DEMO – Les Amis", 4 demo players, one finished 2-round game (formula: exact 3 / wrong 0 / -1 per trick).
-- The demo user cannot be signed into; it only owns the rows. Use create_group from the app for a real group.

insert into auth.users (id) values ('d0000000-0000-0000-0000-000000000001') on conflict do nothing;

insert into public.groups (id, name, invite_code_hash, created_by)
values ('d1000000-0000-0000-0000-000000000001', 'DEMO – Les Amis', 'demo-not-joinable', 'd0000000-0000-0000-0000-000000000001');

insert into public.players (id, group_id, display_name, avatar) values
  ('d2000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', 'Alice (démo)', '♠️'),
  ('d2000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000001', 'Bob (démo)', '♥️'),
  ('d2000000-0000-0000-0000-000000000003', 'd1000000-0000-0000-0000-000000000001', 'Carl (démo)', '♦️'),
  ('d2000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000001', 'Dana (démo)', '♣️');

insert into public.games (id, group_id, name, code, status, target_score, required_winners, scoring_config,
                          host_user_id, first_dealer_player_id, started_at, finished_at)
values ('d3000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', 'DEMO – partie courte', 'DEMO01', 'finished', 5, 2,
        '{"mode":"formula","confirmed":true,"exactPoints":3,"wrongPoints":0,"penaltyPerTrick":1}',
        'd0000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001', now() - interval '1 hour', now() - interval '20 minutes');

-- Final: Bob 6 and Carl 6 reached the target (5) in round 2 → finished; Alice 2, Dana -2.
insert into public.game_players (game_id, player_id, seat_order, final_score, reached_target_round, finish_rank) values
  ('d3000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000002', 1, 6, 2, 1),
  ('d3000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000003', 2, 6, 2, 2),
  ('d3000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001', 0, 2, null, 3),
  ('d3000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000004', 3, -2, null, 4);

insert into public.rounds (id, game_id, round_number, cards_per_player, dealer_player_id, first_bidder_player_id, status, completed_at) values
  ('d4000000-0000-0000-0000-000000000001', 'd3000000-0000-0000-0000-000000000001', 1, 2, 'd2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001', 'completed', now() - interval '40 minutes'),
  ('d4000000-0000-0000-0000-000000000002', 'd3000000-0000-0000-0000-000000000001', 2, 1, 'd2000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000002', 'completed', now() - interval '20 minutes');

insert into public.predictions (round_id, player_id, predicted_tricks) values
  ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001', 1), ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000002', 0), ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000003', 1), ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000004', 1),
  ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000001', 1), ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000002', 1), ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000003', 0), ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000004', 1);

insert into public.prediction_submissions (round_id, player_id)
select round_id, player_id from public.predictions;

insert into public.round_results (round_id, player_id, predicted_tricks, actual_tricks, points_earned, score_before, score_after) values
  ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001', 1, 1, 3, 0, 3),
  ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000002', 0, 0, 3, 0, 3),
  ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000003', 1, 1, 3, 0, 3),
  ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000004', 1, 0, -1, 0, -1),
  ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000001', 1, 0, -1, 3, 2),
  ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000002', 1, 1, 3, 3, 6),
  ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000003', 0, 0, 3, 3, 6),
  ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000004', 1, 0, -1, -1, -2);
