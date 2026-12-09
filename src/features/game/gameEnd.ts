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

// ───────────────────────── rules v2: direct elimination ─────────────────────────

export interface EliminationConfig {
  /** A player whose cumulative penalty score is >= this after a completed round is eliminated, permanently. */
  targetScore: number;
  /** The game ends when this many players (or fewer) are still active. */
  requiredWinners: number;
}

export type PlayerStatus = 'winner' | 'active' | 'eliminated';

export interface EliminationState {
  finished: boolean;
  endedInRound: number | null;
  eliminatedInRound: Record<Id, number>;
  /** Players not eliminated. Once the game is finished these are the winners (possibly fewer than required, or none). */
  survivors: Id[];
  winners: Id[];
  ranking: { playerId: Id; score: number; rank: number; status: PlayerStatus; eliminatedInRound?: number }[];
}

/**
 * Direct elimination (rules v2). Pure and reproducible from the scored rounds, exactly like the database does it:
 *  - eliminations are evaluated only after a round is fully completed (all its scores known);
 *  - several players may cross the threshold in the same round: they are all eliminated together;
 *  - an eliminated player never comes back (a later −1 cannot reinstate them) and plays no further round;
 *  - the game ends after the first round that leaves `requiredWinners` or fewer active players; the survivors win
 *    (if simultaneous eliminations leave fewer than required — or nobody — only the survivors win);
 *  - ranking: winners by ascending score, then the eliminated, the later eliminated first, then ascending score;
 *    equal keys share the same rank (no arbitrary tiebreak).
 * Lower scores are better. `scored` only needs the participants of each round.
 */
export function evaluateElimination(scored: ScoredRound[], seatOrder: Id[], cfg: EliminationConfig): EliminationState {
  const final: Record<Id, number> = Object.fromEntries(seatOrder.map((p) => [p, 0]));
  const eliminatedInRound: Record<Id, number> = {};
  let finished = false;
  let endedInRound: number | null = null;

  for (const r of [...scored].sort((a, b) => a.roundNumber - b.roundNumber)) {
    for (const x of r.results) final[x.playerId] = x.scoreAfter;
    if (finished) continue;
    for (const x of r.results)
      if (eliminatedInRound[x.playerId] === undefined && x.scoreAfter >= cfg.targetScore) eliminatedInRound[x.playerId] = r.roundNumber;
    if (seatOrder.filter((p) => eliminatedInRound[p] === undefined).length <= cfg.requiredWinners) {
      finished = true;
      endedInRound = r.roundNumber;
    }
  }

  const seat = (p: Id) => seatOrder.indexOf(p);
  const survivors = seatOrder.filter((p) => eliminatedInRound[p] === undefined);
  const out = seatOrder.filter((p) => eliminatedInRound[p] !== undefined);
  survivors.sort((a, b) => final[a] - final[b] || seat(a) - seat(b));
  out.sort((a, b) => eliminatedInRound[b] - eliminatedInRound[a] || final[a] - final[b] || seat(a) - seat(b));

  const rows: EliminationState['ranking'] = [];
  const keyOf = (p: Id) => (eliminatedInRound[p] === undefined ? `s:${final[p]}` : `e:${eliminatedInRound[p]}:${final[p]}`);
  [...survivors, ...out].forEach((playerId, i, all) => {
    const status: PlayerStatus = eliminatedInRound[playerId] !== undefined ? 'eliminated' : finished ? 'winner' : 'active';
    const rank = i > 0 && keyOf(all[i - 1]) === keyOf(playerId) ? rows[i - 1].rank : i + 1;
    rows.push({ playerId, score: final[playerId], rank, status, ...(status === 'eliminated' ? { eliminatedInRound: eliminatedInRound[playerId] } : {}) });
  });

  return { finished, endedInRound, eliminatedInRound, survivors, winners: finished ? survivors : [], ranking: rows };
}
