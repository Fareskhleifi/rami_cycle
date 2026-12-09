import { describe, expect, it } from 'vitest';
import { HELP, ONE_CARD_EXAMPLES, searchHelp } from '@/features/help/content';
import { penaltyDelta } from '@/features/game';

describe('help center', () => {
  it('covers the ten required topics', () => {
    expect(HELP.map((a) => a.id)).toEqual(['setup', 'join', 'predictions', 'last', 'normal', 'onecard', 'score', 'elimination', 'dealer', 'results']);
  });
  it('worked examples equal the game rules (they come from the real scoring function)', () => {
    expect(ONE_CARD_EXAMPLES.map((e) => e.points)).toEqual([-1, 0, 1, 1]);
    for (const a of HELP) for (const e of a.examples ?? []) expect(e.points).toBe(penaltyDelta(e.cards, e.predicted, e.actual));
  });
  it('search ignores accents and case, and combines words', () => {
    expect(searchHelp('ELIMINE').map((a) => a.id)).toContain('elimination');
    expect(searchHelp('je gagne').map((a) => a.id)).toContain('onecard');
    expect(searchHelp('zzzzzz')).toEqual([]);
    expect(searchHelp('')).toHaveLength(HELP.length);
  });
  it('states that the last announcer is free in a one-card round', () => {
    const last = HELP.find((a) => a.id === 'last')!.body.join(' ');
    expect(last).toMatch(/2 cartes ou plus/);
    expect(last).toMatch(/manche à une carte, le dernier annonceur est libre/);
  });
  it('states the official thresholds', () => {
    const all = HELP.flatMap((a) => a.body).join(' ');
    expect(all).toMatch(/10 par défaut/);
    expect(all).toMatch(/−1/);
  });
});
