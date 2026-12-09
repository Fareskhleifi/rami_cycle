import { describe, expect, it } from 'vitest';
import { availablePredictions, forbiddenValue, penaltyDelta, validatePrediction } from '@/features/game';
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

describe('one-card round — the last announcer is FREE (rule applies only from 2 cards up)', () => {
  const order = ['A', 'B', 'C', 'D'];
  const ctx = (cards: number, submitted: Record<string, number>) => ({ cardsPerPlayer: cards, order, submitted });

  it('one card: nothing is forbidden, whatever the others said — both answers are accepted', () => {
    for (const others of [{ A: 0, B: 0, C: 0 }, { A: 1, B: 0, C: 0 }, { A: 1, B: 1, C: 0 }, { A: 1, B: 1, C: 1 }]) {
      expect(forbiddenValue(ctx(1, others), 'D')).toBeNull();
      expect(validatePrediction(ctx(1, others), 'D', 0)).toEqual({ ok: true });
      expect(validatePrediction(ctx(1, others), 'D', 1)).toEqual({ ok: true });
      expect(availablePredictions(ctx(1, others), 'D').every((p) => p.allowed)).toBe(true);
    }
  });

  it('rounds of 2, 3, 4 and 5 cards: the last announcer still cannot make the total equal the number of cards', () => {
    for (const cards of [2, 3, 4, 5]) {
      const others = { A: 1, B: 0, C: cards - 1 }; // sum = cards → forbidden for D is 0
      expect(forbiddenValue(ctx(cards, others), 'D')).toBe(0);
      expect(validatePrediction(ctx(cards, others), 'D', 0)).toEqual({ ok: false, error: 'sum_equals_cards' });
      expect(validatePrediction(ctx(cards, others), 'D', 1)).toEqual({ ok: true });
    }
  });
});
