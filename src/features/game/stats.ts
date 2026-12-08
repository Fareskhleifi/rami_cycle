import type { Id } from './types';

export interface HistoryResult {
  playerId: Id;
  predicted: number;
  actual: number;
  points: number;
}
export interface HistoryRound {
  roundNumber: number;
  results: HistoryResult[];
}
export interface HistoryGame {
  id: Id;
  finishedAt: string | null;
  completed: boolean;
  playerIds: Id[];
  /** players who reached the target */
  winners: Id[];
  finalScores: Record<Id, number>;
  rounds: HistoryRound[];
}

export interface PlayerStats {
  playerId: Id;
  gamesPlayed: number;
  gamesWon: number;
  rounds: number;
  totalTricks: number;
  avgTricksPerRound: number;
  exactPredictions: number;
  predictionAccuracy: number; // 0..1
  avgPredictionError: number;
  totalPoints: number;
  avgScorePerGame: number;
  bestGameScore: number | null;
  bestRoundPoints: number | null;
}

const div = (a: number, b: number) => (b === 0 ? 0 : a / b);

/** Only completed games count; everything is derived from stored round results. */
export function computePlayerStats(playerId: Id, games: HistoryGame[]): PlayerStats {
  const mine = games.filter((g) => g.completed && g.playerIds.includes(playerId));
  let rounds = 0, tricks = 0, exact = 0, err = 0, points = 0;
  let bestRound: number | null = null;
  for (const g of mine)
    for (const r of g.rounds)
      for (const x of r.results)
        if (x.playerId === playerId) {
          rounds++;
          tricks += x.actual;
          err += Math.abs(x.predicted - x.actual);
          if (x.predicted === x.actual) exact++;
          points += x.points;
          bestRound = bestRound === null ? x.points : Math.max(bestRound, x.points);
        }
  const scores = mine.map((g) => g.finalScores[playerId] ?? 0);
  return {
    playerId,
    gamesPlayed: mine.length,
    gamesWon: mine.filter((g) => g.winners.includes(playerId)).length,
    rounds,
    totalTricks: tricks,
    avgTricksPerRound: div(tricks, rounds),
    exactPredictions: exact,
    predictionAccuracy: div(exact, rounds),
    avgPredictionError: div(err, rounds),
    totalPoints: points,
    avgScorePerGame: div(scores.reduce((a, b) => a + b, 0), scores.length),
    bestGameScore: scores.length ? Math.max(...scores) : null,
    bestRoundPoints: bestRound,
  };
}

export function leaderboard(playerIds: Id[], games: HistoryGame[]): PlayerStats[] {
  return playerIds.map((p) => computePlayerStats(p, games));
}

export interface HeadToHead {
  sharedGames: number;
  winsA: number;
  winsB: number;
  avgScoreA: number;
  avgScoreB: number;
}

/** Shared completed games; the higher final score wins the duel. */
export function headToHead(a: Id, b: Id, games: HistoryGame[]): HeadToHead {
  const shared = games.filter((g) => g.completed && g.playerIds.includes(a) && g.playerIds.includes(b));
  let winsA = 0, winsB = 0, sa = 0, sb = 0;
  for (const g of shared) {
    const x = g.finalScores[a] ?? 0, y = g.finalScores[b] ?? 0;
    sa += x; sb += y;
    if (x > y) winsA++; else if (y > x) winsB++;
  }
  return { sharedGames: shared.length, winsA, winsB, avgScoreA: div(sa, shared.length), avgScoreB: div(sb, shared.length) };
}

/** Final score per completed game, oldest first. */
export function performanceTrend(playerId: Id, games: HistoryGame[]) {
  return games
    .filter((g) => g.completed && g.playerIds.includes(playerId))
    .sort((x, y) => (x.finishedAt ?? '').localeCompare(y.finishedAt ?? ''))
    .map((g) => ({ gameId: g.id, at: g.finishedAt, score: g.finalScores[playerId] ?? 0 }));
}
