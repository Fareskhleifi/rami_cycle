import type { Id, RoundInput, ScoredRound, ScoringConfig } from './types';

export class ScoringNotConfiguredError extends Error {
  constructor() {
    super('Scoring rules are not configured');
  }
}

export const matrixKey = (predicted: number, actual: number) => `${predicted}:${actual}`;

/** Cells (cards/predicted:actual) the matrix does not define for the given card range. */
export function missingMatrixCells(
  matrix: Record<string, Record<string, number>>,
  minCards: number,
  maxCards: number,
): string[] {
  const missing: string[] = [];
  for (let c = minCards; c <= maxCards; c++)
    for (let p = 0; p <= c; p++)
      for (let a = 0; a <= c; a++)
        if (typeof matrix[String(c)]?.[matrixKey(p, a)] !== 'number') missing.push(`${c}/${p}:${a}`);
  return missing;
}

/**
 * Rules v2 — fixed penalty scoring (lower is better; negative scores are valid, never clamped).
 *  - normal round: |predicted − actual|
 *  - exactly one card: predicting a win (1) AND actually winning the trick (actual = 1) gives −1
 * "Actually winning" is the actual trick count from the trick log / result entry, i.e. the engine's own result.
 */
export function penaltyDelta(cards: number, predicted: number, actual: number): number {
  if (cards === 1 && predicted === 1 && actual === 1) return -1;
  return Math.abs(predicted - actual);
}

/** A real scored game requires a complete configuration the host explicitly confirmed (legacy rules v1 only). */
export function isScoringReady(cfg: ScoringConfig, minCards = 1, maxCards = 5): boolean {
  if (cfg.mode === 'penalty') return true;
  if (cfg.mode === 'unconfigured' || !cfg.confirmed) return false;
  if (cfg.mode === 'matrix') return missingMatrixCells(cfg.matrix, minCards, maxCards).length === 0;
  return [cfg.exactPoints, cfg.wrongPoints, cfg.penaltyPerTrick].every(Number.isFinite);
}

export function pointsFor(cfg: ScoringConfig, cards: number, predicted: number, actual: number): number {
  if (cfg.mode === 'penalty') return penaltyDelta(cards, predicted, actual);
  if (cfg.mode === 'unconfigured') throw new ScoringNotConfiguredError();
  if (cfg.mode === 'formula') {
    if (predicted === actual) return cfg.exactPoints;
    return cfg.wrongPoints - cfg.penaltyPerTrick * Math.abs(predicted - actual);
  }
  const v = cfg.matrix[String(cards)]?.[matrixKey(predicted, actual)];
  if (typeof v !== 'number')
    throw new Error(`Scoring matrix has no entry for ${cards} cards, predicted ${predicted}, actual ${actual}`);
  return v;
}

/** Pure and reproducible: scores every round, in order, from the recorded results only. */
export function scoreGame(
  rounds: RoundInput[],
  playerIds: Id[],
  cfg: ScoringConfig,
  startingScores: Record<Id, number> = {},
): ScoredRound[] {
  const running: Record<Id, number> = Object.fromEntries(playerIds.map((p) => [p, startingScores[p] ?? 0]));
  return [...rounds]
    .sort((a, b) => a.roundNumber - b.roundNumber)
    .map((r) => ({
      roundId: r.roundId,
      roundNumber: r.roundNumber,
      cardsPerPlayer: r.cardsPerPlayer,
      results: r.results.map((x) => {
        const points = pointsFor(cfg, r.cardsPerPlayer, x.predicted, x.actual);
        const scoreBefore = running[x.playerId] ?? 0;
        running[x.playerId] = scoreBefore + points;
        return { ...x, points, scoreBefore, scoreAfter: running[x.playerId] };
      }),
    }));
}

export function currentScores(scored: ScoredRound[], playerIds: Id[]): Record<Id, number> {
  const s: Record<Id, number> = Object.fromEntries(playerIds.map((p) => [p, 0]));
  for (const r of scored) for (const x of r.results) s[x.playerId] = x.scoreAfter;
  return s;
}

/**
 * Correction: replace one round's actual tricks and rebuild every score after it.
 * The caller persists the new values and an audit entry holding the previous ones.
 */
export function applyCorrection(
  rounds: RoundInput[],
  playerIds: Id[],
  cfg: ScoringConfig,
  roundId: Id,
  newActuals: Record<Id, number>,
): ScoredRound[] {
  const target = rounds.find((r) => r.roundId === roundId);
  if (!target) throw new Error('Unknown round');
  const total = Object.values(newActuals).reduce((a, b) => a + b, 0);
  if (total !== target.cardsPerPlayer) throw new Error('Corrected tricks must sum to the number of cards');
  const patched = rounds.map((r) =>
    r.roundId !== roundId
      ? r
      : { ...r, results: r.results.map((x) => ({ ...x, actual: newActuals[x.playerId] ?? x.actual })) },
  );
  return scoreGame(patched, playerIds, cfg);
}
