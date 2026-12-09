import { supabase } from '@/lib/supabase/client';
import type { DbAudit, DbGame, DbGroup, DbMember, DbPlayer } from '@/types/db';
import type { RoundSequenceConfig, ScoringConfig } from '@/features/game';

/** Error whose `code` is the exception raised by the database (e.g. "sum_equals_cards"). */
export class ApiError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new ApiError(error.message || 'unknown');
  return data as T;
}
async function must<T>(q: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new ApiError(error.message);
  return data as T;
}

const GAME_SELECT =
  '*, game_players(*), rounds(*, prediction_submissions(*), predictions(*), tricks(*), round_results(*), round_acks(*))';

export const api = {
  // ── identity ──
  getMe: async () => {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return null;
    const rows = await must(
      supabase
        .from('group_members')
        .select('*, group:groups(*), player:players(*)')
        .eq('auth_user_id', u.user.id)
        .order('joined_at', { ascending: false })
        .limit(1),
    );
    const r = (rows as unknown as (DbMember & { group: DbGroup; player: DbPlayer })[])[0];
    return r ? { member: r as DbMember, group: r.group, player: r.player } : null;
  },
  createGroup: (name: string, hostName: string) =>
    rpc<{ group_id: string; player_id: string; invite_code: string }>('create_group', { p_name: name, p_host_name: hostName }),
  previewGroup: (code: string) =>
    rpc<{ group_id: string; group_name: string; players: (DbPlayer & { claimed: boolean })[] }>('preview_group', { p_code: code }),
  joinGroup: (code: string, playerId: string | null, newName: string | null) =>
    rpc<{ group_id: string; player_id: string }>('join_group', { p_code: code, p_player_id: playerId, p_new_name: newName }),
  regenerateInvite: (groupId: string) => rpc<string>('regenerate_invite_code', { p_group: groupId }),

  // ── group ──
  listPlayers: (groupId: string) =>
    must(supabase.from('players').select('*').eq('group_id', groupId).order('display_name')) as Promise<DbPlayer[]>,
  listMembers: (groupId: string) => must(supabase.from('group_members').select('*').eq('group_id', groupId)) as Promise<DbMember[]>,
  addPlayer: (groupId: string, name: string, avatar: string) =>
    must(supabase.from('players').insert({ group_id: groupId, display_name: name.trim(), avatar }).select().single()),
  updatePlayer: (id: string, patch: { display_name?: string; avatar?: string }) =>
    must(supabase.from('players').update(patch).eq('id', id).select().single()),
  updateGroup: (id: string, patch: { name?: string; settings?: unknown }) =>
    must(supabase.from('groups').update(patch).eq('id', id).select().single()),

  // ── games ──
  getGame: async (id: string) => (await must(supabase.from('games').select(GAME_SELECT).eq('id', id).single())) as unknown as DbGame,
  listGames: async (groupId: string) =>
    (await must(supabase.from('games').select(GAME_SELECT).eq('group_id', groupId).order('created_at', { ascending: false }))) as unknown as DbGame[],
  listAudit: (gameId: string) =>
    must(supabase.from('audit_logs').select('*').eq('game_id', gameId).order('created_at')) as Promise<DbAudit[]>,
  findGameByCode: (code: string) => rpc<string>('find_game_by_code', { p_code: code }),
  createGame: (a: {
    groupId: string; name: string; playerIds: string[]; dealer: string; target: number; required: number;
    scoring: ScoringConfig; sequence: RoundSequenceConfig; mode: 'multi' | 'single_device'; dealerRotation: string;
  }) =>
    rpc<{ game_id: string; code: string }>('create_game', {
      p_group: a.groupId, p_name: a.name, p_player_ids: a.playerIds, p_dealer: a.dealer, p_target: a.target,
      p_required: a.required, p_scoring: a.scoring, p_sequence: a.sequence, p_mode: a.mode, p_dealer_rotation: a.dealerRotation,
    }),
  setReady: (gameId: string, ready: boolean) => rpc('set_ready', { p_game: gameId, p_ready: ready }),
  updateGameScoring: (gameId: string, scoring: ScoringConfig) => rpc('update_game_scoring', { p_game: gameId, p_scoring: scoring }),
  startGame: (gameId: string, firstCards: number) => rpc<string>('start_game', { p_game: gameId, p_first_cards: firstCards }),
  leaveGame: (gameId: string) => rpc('leave_game', { p_game: gameId }),
  archiveGame: (gameId: string) => rpc('archive_game', { p_game: gameId }),
  unarchiveGame: (gameId: string) => rpc('unarchive_game', { p_game: gameId }),
  updateGameSettings: (gameId: string, s: { name: string; target: number; required: number; sequence: unknown; mode: string }) =>
    rpc('update_game_settings', { p_game: gameId, p_name: s.name, p_target: s.target, p_required: s.required, p_sequence: s.sequence, p_mode: s.mode }),
  lobbyAddPlayer: (gameId: string, playerId: string) => rpc('lobby_add_player', { p_game: gameId, p_player: playerId }),
  lobbyRemovePlayer: (gameId: string, playerId: string) => rpc('lobby_remove_player', { p_game: gameId, p_player: playerId }),
  abandonGame: (gameId: string, reason?: string) => rpc('abandon_game', { p_game: gameId, p_reason: reason ?? null }),

  // ── rounds ──
  setDealer: (roundId: string, dealer: string) => rpc('set_dealer', { p_round: roundId, p_dealer: dealer }),
  submitPrediction: (roundId: string, playerId: string, value: number) =>
    rpc<{ revealed: boolean }>('submit_prediction', { p_round: roundId, p_player: playerId, p_value: value }),
  forbiddenPrediction: (roundId: string, playerId: string) => rpc<number | null>('forbidden_prediction', { p_round: roundId, p_player: playerId }),
  startPlaying: (roundId: string) => rpc('start_playing', { p_round: roundId }),
  setRecordingMode: (roundId: string, mode: 'live' | 'quick') => rpc('set_recording_mode', { p_round: roundId, p_mode: mode }),
  // expectedCount (migration 0005): a retried or double-tapped request is refused instead of recording a second trick
  recordTrick: (roundId: string, winner: string, expectedCount: number) => rpc<number>('record_trick', { p_round: roundId, p_winner: winner, p_expected_count: expectedCount }),
  undoTrick: (roundId: string, expectedCount: number) => rpc<number>('undo_trick', { p_round: roundId, p_expected_count: expectedCount }),
  completeRound: (roundId: string, results: { player_id: string; actual: number; points?: number }[], nextCards: number, nextDealer: string) =>
    rpc<{ finished: boolean; next_round_id: string | null }>('complete_round', {
      p_round: roundId, p_results: results, p_next_cards: nextCards, p_next_dealer: nextDealer,
    }),
  correctRound: (
    roundId: string, actuals: { player_id: string; actual: number }[],
    points: { round_id: string; player_id: string; points: number }[], reason: string,
  ) => rpc('correct_round', { p_round: roundId, p_actuals: actuals, p_points: points, p_reason: reason }),
  ackRound: (roundId: string) => rpc('ack_round', { p_round: roundId }),
};
