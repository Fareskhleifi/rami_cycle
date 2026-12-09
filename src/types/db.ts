import type { RoundSequenceConfig, ScoringConfig } from '@/features/game';

export interface DbGroupSettings {
  targetScore?: number;
  requiredWinners?: number;
  sequence?: RoundSequenceConfig;
  scoring?: ScoringConfig;
  dealerRotation?: 'clockwise' | 'manual';
  gameMode?: 'multi' | 'single_device';
}
export interface DbGroup { id: string; name: string; settings: DbGroupSettings; created_at: string }
export interface DbPlayer { id: string; group_id: string; display_name: string; avatar: string }
export interface DbMember { id: string; group_id: string; auth_user_id: string; player_id: string; role: 'host' | 'member' }
export interface DbGamePlayer {
  id: string; game_id: string; player_id: string; seat_order: number; starting_score: number;
  final_score: number; ready: boolean; reached_target_round: number | null; finish_rank: number | null;
  /** rules v2: round after which the player was eliminated (null = still in the game). Absent on databases without migration 0004. */
  eliminated_round?: number | null;
  /** migration 0005: the player left a game in progress (out from the next round, score frozen). */
  withdrawn?: boolean;
}
export interface DbTrick { id: string; round_id: string; trick_number: number; winner_player_id: string; recorded_at: string }
export interface DbResult {
  id: string; round_id: string; player_id: string; predicted_tricks: number; actual_tricks: number;
  points_earned: number; score_before: number; score_after: number;
}
export interface DbPrediction { id: string; round_id: string; player_id: string; predicted_tricks: number }
export interface DbSubmission { round_id: string; player_id: string; submitted_at: string }
export interface DbAck { round_id: string; player_id: string }
export interface DbRound {
  id: string; game_id: string; round_number: number; cards_per_player: number; dealer_player_id: string;
  first_bidder_player_id: string; status: 'predicting' | 'revealed' | 'playing' | 'completed';
  recording_mode: 'live' | 'quick'; started_at: string; completed_at: string | null;
  prediction_submissions: DbSubmission[]; predictions: DbPrediction[]; tricks: DbTrick[];
  round_results: DbResult[]; round_acks: DbAck[];
}
export interface DbGame {
  id: string; group_id: string; name: string | null; code: string;
  status: 'lobby' | 'in_progress' | 'finished' | 'abandoned' | 'cancelled'; mode: 'multi' | 'single_device';
  /** 1 = legacy rules, 2 = penalty scoring + direct elimination. Absent on databases without migration 0004 (= 1). */
  rules_version?: 1 | 2;
  /** migration 0005: hidden from the lists (never deleted). */
  archived_at?: string | null;
  target_score: number; required_winners: number; dealer_rotation: 'clockwise' | 'manual';
  scoring_config: ScoringConfig; sequence_config: RoundSequenceConfig; host_user_id: string;
  first_dealer_player_id: string | null; created_at: string; started_at: string | null; finished_at: string | null;
  game_players: DbGamePlayer[]; rounds: DbRound[];
}
export interface DbAudit {
  id: string; game_id: string | null; round_id: string | null; action_type: string;
  previous_value: unknown; new_value: unknown; reason: string | null; created_at: string;
}
