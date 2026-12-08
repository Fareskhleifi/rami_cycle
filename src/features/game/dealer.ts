import type { Id, Seat } from './types';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 6;

export function validatePlayerCount(n: number): 'ok' | 'too_few' | 'too_many' {
  return n < MIN_PLAYERS ? 'too_few' : n > MAX_PLAYERS ? 'too_many' : 'ok';
}

export function seatOrder(seats: Seat[]): Id[] {
  return [...seats].sort((a, b) => a.seatOrder - b.seatOrder).map((s) => s.playerId);
}

/** Clockwise = increasing seat order, wrapping around. */
export function nextDealer(seats: Seat[], currentDealer: Id): Id {
  const order = seatOrder(seats);
  const i = order.indexOf(currentDealer);
  if (i < 0) throw new Error('Dealer is not seated');
  return order[(i + 1) % order.length];
}

/**
 * Next dealer after `current`, clockwise, skipping eliminated players. `current` may itself be eliminated
 * (it still has a seat). Returns null when nobody else is active.
 */
export function nextActiveDealer(seats: Seat[], current: Id, activeIds: Id[]): Id | null {
  const order = seatOrder(seats);
  const i = order.indexOf(current);
  if (i < 0) throw new Error('Dealer is not seated');
  for (let step = 1; step <= order.length; step++) {
    const candidate = order[(i + step) % order.length];
    if (activeIds.includes(candidate)) return candidate;
  }
  return null;
}

/** The dealer opens the prediction announcements, then clockwise: dealer is first. */
export function predictionOrder(seats: Seat[], dealer: Id): Id[] {
  const order = seatOrder(seats);
  const i = order.indexOf(dealer);
  if (i < 0) throw new Error('Dealer is not seated');
  return [...order.slice(i), ...order.slice(0, i)];
}
