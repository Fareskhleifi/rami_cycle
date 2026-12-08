import type { Id, ScoredRound } from './types';

export interface GameEndConfig {
  targetScore: number;
  requiredWinners: number;
}

export interface GameEndState {
  finished: boolean;
  /** Winners: players at or above the target when the game ends (empty while it is running), in arrival order. */
  qualifiers: Id[];
  /** First round in which each player ever reached the target (informational, may include players who later dropped). */
  reachedInRound: Record<Id, number>;
  ranking: { playerId: Id; score: number; rank: number }[];
}

/**
 * The game ends at the end of the first round after which `requiredWinners` players are at or above
 * `targetScore`. Winners are exactly the players at or above the target at that moment — a player who
 * touched the target earlier but fell back below it does not win. Winners are ranked by the order in which
 * they (last) arrived at the target, then by score and seat; a completed round is never discarded.
 */
export function evaluateGameEnd(scored: ScoredRound[], seatOrder: Id[], cfg: GameEndConfig): GameEndState {
  const reachedInRound: Record<Id, number> = {};
  const final: Record<Id, number> = Object.fromEntries(seatOrder.map((p) => [p, 0]));
  const reachScore: Record<Id, number> = {};
  let finished = false;

  for (const r of scored) {
    if (finished) {
      for (const x of r.results) final[x.playerId] = x.scoreAfter;
      continue;
    }
    for (const x of r.results) {
      final[x.playerId] = x.scoreAfter;
      if (x.scoreAfter >= cfg.targetScore && reachedInRound[x.playerId] === undefined) {
        reachedInRound[x.playerId] = r.roundNumber;
        reachScore[x.playerId] = x.scoreAfter;
      }
    }
    if (seatOrder.filter((p) => final[p] >= cfg.targetScore).length >= cfg.requiredWinners) finished = true;
  }

  const seat = (p: Id) => seatOrder.indexOf(p);
  const qualifiers = finished
    ? seatOrder
        .filter((p) => final[p] >= cfg.targetScore)
        .sort((a, b) => reachedInRound[a] - reachedInRound[b] || reachScore[b] - reachScore[a] || final[b] - final[a] || seat(a) - seat(b))
    : [];
  const rest = seatOrder
    .filter((p) => !qualifiers.includes(p))
    .sort((a, b) => final[b] - final[a] || seat(a) - seat(b));
  const ranking = [...qualifiers, ...rest].map((playerId, i) => ({ playerId, score: final[playerId], rank: i + 1 }));
  return { finished, qualifiers, reachedInRound, ranking };
}
