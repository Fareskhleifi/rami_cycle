import { describe, expect, it } from 'vitest';
import { forbiddenValue, penaltyDelta, validatePrediction } from '@/features/game';
import { isOneCard, outcomeText, predictionText } from '@/components/game/PredictionChoice';

const t = (k: string) => ({ 'pred.win': 'Je gagne', 'pred.lose': 'Je perds', 'round.won': 'Gagne', 'round.lost': 'Perd' } as Record<string, string>)[k] ?? k;
const T = t as never;

describe('one-card round — wording', () => {
  it('uses Je gagne / Je perds only when exactly one card is dealt', () => {
    expect(isOneCard(1)).toBe(true);
    expect(isOneCard(2)).toBe(false);
    expect(predictionText(1, 1, T)).toBe('Je gagne');
    expect(predictionText(1, 0, T)).toBe('Je perds');
    expect(outcomeText(1, 1, T)).toBe('Gagne');
    expect(outcomeText(1, 0, T)).toBe('Perd');
    expect(predictionText(4, 3, T)).toBe('3');
    expect(outcomeText(4, 2, T)).toBe('2');
  });
});

describe('one-card round — the four outcomes (win = 1, lose = 0)', () => {
  const cases: [string, number, number, number][] = [
    ['Je gagne / gagne', 1, 1, -1],
    ['Je perds / perd', 0, 0, 0],
    ['Je gagne / perd', 1, 0, 1],
    ['Je perds / gagne', 0, 1, 1],
  ];
  it.each(cases)('%s → %i', (_n, predicted, actual, delta) => {
    expect(penaltyDelta(1, predicted, actual)).toBe(delta);
  });
});

describe('one-card round — last announcer rule (sum of "Je gagne" must not equal the one card)', () => {
  const order = ['A', 'B', 'C', 'D'];
  const ctx = (submitted: Record<string, number>) => ({ cardsPerPlayer: 1, order, submitted });

  it('nobody said "Je gagne" → the last announcer must say "Je perds"', () => {
    const c = ctx({ A: 0, B: 0, C: 0 });
    expect(forbiddenValue(c, 'D')).toBe(1); // "Je gagne" is forbidden
    expect(validatePrediction(c, 'D', 1)).toEqual({ ok: false, error: 'sum_equals_cards' });
    expect(validatePrediction(c, 'D', 0)).toEqual({ ok: true });
  });
  it('exactly one said "Je gagne" → the last announcer must say "Je gagne"', () => {
    const c = ctx({ A: 1, B: 0, C: 0 });
    expect(forbiddenValue(c, 'D')).toBe(0); // "Je perds" is forbidden
    expect(validatePrediction(c, 'D', 0)).toEqual({ ok: false, error: 'sum_equals_cards' });
    expect(validatePrediction(c, 'D', 1)).toEqual({ ok: true });
  });
  it('two or more said "Je gagne" → the last announcer chooses freely', () => {
    for (const wins of [{ A: 1, B: 1, C: 0 }, { A: 1, B: 1, C: 1 }]) {
      expect(forbiddenValue(ctx(wins), 'D')).toBeNull();
      expect(validatePrediction(ctx(wins), 'D', 0)).toEqual({ ok: true });
      expect(validatePrediction(ctx(wins), 'D', 1)).toEqual({ ok: true });
    }
  });
});
