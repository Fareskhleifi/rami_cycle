export type Id = string;

export interface RoundSequenceConfig {
  minCards: number;
  maxCards: number;
  initialDirection: 'desc' | 'asc';
  mode: 'pingpong';
}

export const DEFAULT_SEQUENCE: RoundSequenceConfig = {
  minCards: 1,
  maxCards: 5,
  initialDirection: 'desc',
  mode: 'pingpong',
};

/** matrix[cards][`${predicted}:${actual}`] = points */
export type ScoringMatrix = Record<string, Record<string, number>>;

export type ScoringConfig =
  | { mode: 'unconfigured' }
  | {
      mode: 'formula';
      confirmed: boolean;
      exactPoints: number;
      wrongPoints: number;
      penaltyPerTrick: number;
    }
  | { mode: 'matrix'; confirmed: boolean; matrix: ScoringMatrix };

export const UNCONFIGURED_SCORING: ScoringConfig = { mode: 'unconfigured' };

export interface RoundResultInput {
  playerId: Id;
  predicted: number;
  actual: number;
}

export interface RoundInput {
  roundId: Id;
  roundNumber: number;
  cardsPerPlayer: number;
  results: RoundResultInput[];
}

export interface ScoredResult extends RoundResultInput {
  points: number;
  scoreBefore: number;
  scoreAfter: number;
}

export interface ScoredRound {
  roundId: Id;
  roundNumber: number;
  cardsPerPlayer: number;
  results: ScoredResult[];
}

export interface Seat {
  playerId: Id;
  seatOrder: number;
}
