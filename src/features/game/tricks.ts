import type { Id } from './types';

export function tallyTricks(winners: Id[], players: Id[]): Record<Id, number> {
  const t: Record<Id, number> = Object.fromEntries(players.map((p) => [p, 0]));
  for (const w of winners) {
    if (!(w in t)) throw new Error('Unknown trick winner');
    t[w]++;
  }
  return t;
}

export function canRecordTrick(recorded: number, cardsPerPlayer: number): boolean {
  return recorded < cardsPerPlayer;
}

export function validateActuals(
  actuals: Record<Id, number>,
  cardsPerPlayer: number,
): 'ok' | 'invalid_value' | 'sum_mismatch' {
  const v = Object.values(actuals);
  if (v.some((x) => !Number.isInteger(x) || x < 0 || x > cardsPerPlayer)) return 'invalid_value';
  return v.reduce((a, b) => a + b, 0) === cardsPerPlayer ? 'ok' : 'sum_mismatch';
}
