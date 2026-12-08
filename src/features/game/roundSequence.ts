import { DEFAULT_SEQUENCE, type RoundSequenceConfig } from './types';

export function validateSequence(c: RoundSequenceConfig): string | null {
  if (!Number.isInteger(c.minCards) || !Number.isInteger(c.maxCards)) return 'integer';
  if (c.minCards < 1) return 'min_too_low';
  if (c.maxCards < c.minCards) return 'max_below_min';
  if (c.maxCards > 13) return 'max_too_high';
  return null;
}

/** Cards dealt to each player in round `roundNumber` (1-based). Ping-pongs between max and min. */
export function cardsForRound(roundNumber: number, c: RoundSequenceConfig = DEFAULT_SEQUENCE): number {
  const err = validateSequence(c);
  if (err) throw new Error(`Invalid round sequence: ${err}`);
  if (!Number.isInteger(roundNumber) || roundNumber < 1) throw new Error('roundNumber must be >= 1');
  const span = c.maxCards - c.minCards;
  if (span === 0) return c.minCards;
  const i = (roundNumber - 1) % (2 * span);
  const offset = i <= span ? i : 2 * span - i; // distance from the starting end, bouncing back
  return c.initialDirection === 'desc' ? c.maxCards - offset : c.minCards + offset;
}

export function sequencePreview(count: number, c: RoundSequenceConfig = DEFAULT_SEQUENCE): number[] {
  return Array.from({ length: count }, (_, k) => cardsForRound(k + 1, c));
}
