import type { Id } from './types';

export type PredictionError =
  | 'out_of_range'
  | 'already_submitted'
  | 'not_your_turn'
  | 'sum_equals_cards'
  | 'unknown_player';

export interface PredictionContext {
  cardsPerPlayer: number;
  /** prediction order, dealer first */
  order: Id[];
  /** player -> value already submitted. The database always has the full picture; clients only know their own. */
  submitted: Record<Id, number>;
}

export function nextBidder(order: Id[], submittedIds: Id[]): Id | null {
  return order.find((p) => !submittedIds.includes(p)) ?? null;
}

/** The value the last bidder may NOT announce (sum of all = cards), or null when it does not apply (always null in a one-card round). */
export function forbiddenValue(ctx: PredictionContext, playerId: Id): number | null {
  if (ctx.cardsPerPlayer <= 1) return null; // one-card round (Je gagne / Je perds): the last announcer is FREE, the rule applies from 2 cards up
  const others = ctx.order.filter((p) => p !== playerId);
  if (others.some((p) => ctx.submitted[p] === undefined)) return null;
  const sum = others.reduce((s, p) => s + ctx.submitted[p], 0);
  const forbidden = ctx.cardsPerPlayer - sum;
  return forbidden >= 0 && forbidden <= ctx.cardsPerPlayer ? forbidden : null;
}

export function validatePrediction(
  ctx: PredictionContext,
  playerId: Id,
  value: number,
): { ok: true } | { ok: false; error: PredictionError } {
  if (!ctx.order.includes(playerId)) return { ok: false, error: 'unknown_player' };
  if (ctx.submitted[playerId] !== undefined) return { ok: false, error: 'already_submitted' };
  if (!Number.isInteger(value) || value < 0 || value > ctx.cardsPerPlayer)
    return { ok: false, error: 'out_of_range' };
  if (nextBidder(ctx.order, Object.keys(ctx.submitted)) !== playerId)
    return { ok: false, error: 'not_your_turn' };
  if (forbiddenValue(ctx, playerId) === value) return { ok: false, error: 'sum_equals_cards' };
  return { ok: true };
}

export function availablePredictions(ctx: PredictionContext, playerId: Id) {
  const forbidden = forbiddenValue(ctx, playerId);
  return Array.from({ length: ctx.cardsPerPlayer + 1 }, (_, value) => ({
    value,
    allowed: value !== forbidden,
    reason: value === forbidden ? ('sum_equals_cards' as const) : null,
  }));
}

export function allSubmitted(order: Id[], submittedIds: Id[]): boolean {
  return order.every((p) => submittedIds.includes(p));
}
