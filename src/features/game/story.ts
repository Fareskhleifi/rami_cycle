import type { Id, ScoredRound } from './types';
import { evaluateElimination, type EliminationConfig } from './gameEnd';

/**
 * Match Story: highlights computed ONLY from recorded, scored rounds. A highlight that cannot be proven from the
 * data is simply not produced (no invented events). Pure and deterministic.
 */
export type Highlight =
  | { kind: 'winner'; playerIds: Id[] }
  | { kind: 'noWinner' }
  | { kind: 'accuracy'; playerIds: Id[]; exact: number; rounds: number }
  | { kind: 'firstElimination'; playerId: Id; round: number }
  | { kind: 'closest'; gap: number; playerIds: [Id, Id] }
  | { kind: 'oneCard'; playerIds: Id[]; count: number }
  | { kind: 'streak'; playerIds: Id[]; length: number }
  | { kind: 'decisive'; round: number };

const maxBy = (ids: Id[], f: (id: Id) => number): { best: number; ids: Id[] } => {
  const best = Math.max(...ids.map(f));
  return { best, ids: ids.filter((i) => f(i) === best) };
};

/**
 * `recorded` = what the server recorded for the end of the game, when scores alone cannot tell it (online games where
 * players LEFT: a withdrawal ends the game without any score reaching the target). `left` players are never reported as
 * "eliminated" by the story. Without it, everything is derived from the scores.
 */
export interface RecordedOutcome { finished: boolean; winners: Id[]; endedInRound: number | null; left: Id[] }

export function buildStory(scored: ScoredRound[], seatOrder: Id[], cfg: EliminationConfig, recorded?: RecordedOutcome): Highlight[] {
  const rounds = [...scored].sort((a, b) => a.roundNumber - b.roundNumber);
  if (rounds.length === 0) return [];
  const state = evaluateElimination(rounds, seatOrder, cfg);
  const out: Highlight[] = [];

  const finished = recorded ? recorded.finished : state.finished;
  const winners = recorded ? recorded.winners : state.winners;
  const endedIn = recorded ? recorded.endedInRound : state.endedInRound;
  if (finished) out.push(winners.length ? { kind: 'winner', playerIds: winners } : { kind: 'noWinner' });
  if (endedIn !== null) out.push({ kind: 'decisive', round: endedIn });

  const played: Record<Id, number> = {}; const exact: Record<Id, number> = {}; const oneCardWins: Record<Id, number> = {};
  const run: Record<Id, number> = {}; const bestRun: Record<Id, number> = {};
  for (const r of rounds) for (const x of r.results) {
    played[x.playerId] = (played[x.playerId] ?? 0) + 1;
    const ok = x.predicted === x.actual;
    exact[x.playerId] = (exact[x.playerId] ?? 0) + (ok ? 1 : 0);
    if (r.cardsPerPlayer === 1 && x.points === -1) oneCardWins[x.playerId] = (oneCardWins[x.playerId] ?? 0) + 1;
    run[x.playerId] = ok ? (run[x.playerId] ?? 0) + 1 : 0;
    bestRun[x.playerId] = Math.max(bestRun[x.playerId] ?? 0, run[x.playerId]);
  }
  const ids = seatOrder.filter((p) => played[p]);

  // best exact-prediction rate (cross-multiplied to avoid float ties), only if at least one exact prediction
  if (ids.length) {
    const rate = (p: Id) => exact[p] / played[p];
    const { best, ids: top } = maxBy(ids, rate);
    if (best > 0) out.push({ kind: 'accuracy', playerIds: top, exact: exact[top[0]], rounds: played[top[0]] });
  }
  const left = new Set(recorded?.left ?? []);
  const eliminated = Object.entries(state.eliminatedInRound).filter(([p]) => !left.has(p)).sort((a, b) => a[1] - b[1]);
  if (eliminated.length) { const first = eliminated[0][1]; const p = seatOrder.find((i) => !left.has(i) && state.eliminatedInRound[i] === first)!; out.push({ kind: 'firstElimination', playerId: p, round: first }); }

  if (!recorded && state.finished && state.ranking.length >= 2) {
    const [a, b] = state.ranking;
    if (a.status === 'winner' && b.status === 'winner') out.push({ kind: 'closest', gap: Math.abs(b.score - a.score), playerIds: [a.playerId, b.playerId] });
  }
  const ocIds = Object.keys(oneCardWins);
  if (ocIds.length) { const { best, ids: top } = maxBy(ocIds, (p) => oneCardWins[p]); out.push({ kind: 'oneCard', playerIds: top, count: best }); }
  if (ids.length) { const { best, ids: top } = maxBy(ids, (p) => bestRun[p] ?? 0); if (best >= 2) out.push({ kind: 'streak', playerIds: top, length: best }); }
  return out;
}
