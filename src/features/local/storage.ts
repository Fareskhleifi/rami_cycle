import { z } from 'zod';
import { DEFAULT_SEQUENCE, UNCONFIGURED_SCORING, type RoundSequenceConfig, type ScoringConfig } from '@/features/game';
import { LOCAL_VERSION, type LocalGame } from './engine';

/**
 * Local (pass-and-play) persistence. Everything lives in this browser only, under VERSIONED keys,
 * completely separate from the online app. Nothing here talks to the network.
 *  - current   : the unfinished game (resumed after a refresh)
 *  - history   : finished local games (never mixed with online history)
 *  - quarantine: the last unreadable/outdated payload, kept for inspection instead of being silently destroyed
 *  - defaults  : last scoring/target/sequence used, to pre-fill the next local game
 */
export const KEYS = {
  current: `rc.local.v${LOCAL_VERSION}.current`,
  history: `rc.local.v${LOCAL_VERSION}.history`,
  quarantine: `rc.local.v${LOCAL_VERSION}.quarantine`,
  defaults: `rc.local.v${LOCAL_VERSION}.defaults`,
} as const;
export const HISTORY_LIMIT = 50;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const scoringSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('unconfigured') }),
  z.object({ mode: z.literal('formula'), confirmed: z.boolean(), exactPoints: z.number(), wrongPoints: z.number(), penaltyPerTrick: z.number() }),
  z.object({ mode: z.literal('matrix'), confirmed: z.boolean(), matrix: z.record(z.string(), z.record(z.string(), z.number())) }),
]);
const sequenceSchema = z.object({
  minCards: z.number().int(), maxCards: z.number().int(),
  initialDirection: z.enum(['desc', 'asc']), mode: z.literal('pingpong'),
});
const roundSchema = z.object({
  number: z.number().int().min(1),
  cards: z.number().int().min(1).max(13),
  dealerId: z.string(),
  status: z.enum(['predicting', 'revealed', 'playing', 'completed']),
  recording: z.enum(['live', 'quick']),
  predictions: z.record(z.string(), z.number().int().min(0)),
  tricks: z.array(z.string()),
  actuals: z.record(z.string(), z.number().int().min(0)).optional(),
});
const gameSchema = z.object({
  version: z.literal(LOCAL_VERSION),
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  status: z.enum(['in_progress', 'finished']),
  players: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })).min(3).max(6),
  settings: z.object({
    targetScore: z.number().int().min(1), requiredWinners: z.number().int().min(1),
    sequence: sequenceSchema, scoring: scoringSchema, firstDealerId: z.string(),
  }),
  rounds: z.array(roundSchema).min(1),
});

/** Structural parse + cross-field consistency, so a hand-edited or half-written payload can never reach the UI. */
export function parseLocalGame(raw: unknown): LocalGame | null {
  const p = gameSchema.safeParse(raw);
  if (!p.success) return null;
  const g = p.data as LocalGame;
  const ids = g.players.map((x) => x.id);
  if (new Set(ids).size !== ids.length || !ids.includes(g.settings.firstDealerId)) return null;
  if (g.settings.requiredWinners > ids.length) return null;
  for (const [i, r] of g.rounds.entries()) {
    if (r.number !== i + 1 || !ids.includes(r.dealerId)) return null;
    if (Object.keys(r.predictions).some((k) => !ids.includes(k)) || Object.values(r.predictions).some((v) => v > r.cards)) return null;
    if (r.tricks.some((t) => !ids.includes(t)) || r.tricks.length > r.cards) return null;
    const last = i === g.rounds.length - 1;
    if (r.status === 'completed') {
      if (!r.actuals || ids.some((id) => r.predictions[id] === undefined || r.actuals![id] === undefined)) return null;
      if (Object.values(r.actuals).reduce((a, b) => a + b, 0) !== r.cards) return null;
    } else if (!last) return null; // only the last round may be unfinished
  }
  const last = g.rounds[g.rounds.length - 1];
  if ((g.status === 'finished') !== (last.status === 'completed')) return null;
  return g;
}

export type LoadProblem = 'none' | 'corrupt' | 'outdated';

function quarantine(s: StorageLike, key: string, raw: string, why: LoadProblem) {
  try {
    s.setItem(KEYS.quarantine, JSON.stringify({ at: new Date().toISOString(), key, why, raw }));
  } catch { /* storage full or blocked: nothing more we can do */ }
}

function readJson(s: StorageLike, key: string): { raw: string | null; value?: unknown; syntaxError?: boolean } {
  let raw: string | null = null;
  try { raw = s.getItem(key); } catch { return { raw: null }; }
  if (raw === null) return { raw: null };
  try { return { raw, value: JSON.parse(raw) }; } catch { return { raw, syntaxError: true }; }
}

const versionOf = (v: unknown): unknown => (v && typeof v === 'object' ? (v as { version?: unknown }).version : undefined);

/** Never throws. A bad/outdated payload is moved to quarantine and the app simply starts clean. */
export function loadCurrent(s: StorageLike): { game: LocalGame | null; problem: LoadProblem } {
  const { raw, value, syntaxError } = readJson(s, KEYS.current);
  if (raw === null) return { game: null, problem: 'none' };
  const game = syntaxError ? null : parseLocalGame(value);
  if (game) return { game, problem: 'none' };
  const problem: LoadProblem = !syntaxError && typeof versionOf(value) === 'number' && versionOf(value) !== LOCAL_VERSION ? 'outdated' : 'corrupt';
  quarantine(s, KEYS.current, raw, problem);
  try { s.removeItem(KEYS.current); } catch { /* ignore */ }
  return { game: null, problem };
}

export function saveCurrent(s: StorageLike, g: LocalGame): boolean {
  try { s.setItem(KEYS.current, JSON.stringify(g)); return true; } catch { return false; }
}
export function clearCurrent(s: StorageLike): void {
  try { s.removeItem(KEYS.current); } catch { /* ignore */ }
}

export function loadHistory(s: StorageLike): LocalGame[] {
  const { raw, value, syntaxError } = readJson(s, KEYS.history);
  if (raw === null) return [];
  if (syntaxError || !Array.isArray(value)) { quarantine(s, KEYS.history, raw, 'corrupt'); return []; }
  const games = value.map(parseLocalGame);
  if (games.some((g) => g === null)) quarantine(s, KEYS.history, raw, 'corrupt'); // keep what is readable
  return games.filter((g): g is LocalGame => g !== null && g.status === 'finished');
}

/** Moves a finished game from "current" to the local history (history is written first, so a crash never loses it). */
export function archiveFinished(s: StorageLike, g: LocalGame): boolean {
  if (g.status !== 'finished') return false;
  const next = [g, ...loadHistory(s).filter((x) => x.id !== g.id)].slice(0, HISTORY_LIMIT);
  try { s.setItem(KEYS.history, JSON.stringify(next)); } catch { return false; }
  clearCurrent(s);
  return true;
}

// ───────────── convenience: last used settings ─────────────

export interface LocalDefaults { targetScore: number; requiredWinners: number; sequence: RoundSequenceConfig; scoring: ScoringConfig }
const defaultsSchema = z.object({
  targetScore: z.number().int().min(1), requiredWinners: z.number().int().min(1), sequence: sequenceSchema, scoring: scoringSchema,
});
export const FALLBACK_DEFAULTS: LocalDefaults = { targetScore: 10, requiredWinners: 2, sequence: DEFAULT_SEQUENCE, scoring: UNCONFIGURED_SCORING };

export function loadDefaults(s: StorageLike): LocalDefaults {
  const { value } = readJson(s, KEYS.defaults);
  const p = defaultsSchema.safeParse(value);
  return p.success ? (p.data as LocalDefaults) : FALLBACK_DEFAULTS;
}
export function saveDefaults(s: StorageLike, d: LocalDefaults): void {
  try { s.setItem(KEYS.defaults, JSON.stringify(d)); } catch { /* ignore */ }
}

/** The browser's localStorage, or an in-memory stand-in when it is unavailable (private mode, blocked). */
export function browserStorage(): StorageLike {
  try {
    const t = '__rc_probe__';
    window.localStorage.setItem(t, '1');
    window.localStorage.removeItem(t);
    return window.localStorage;
  } catch {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  }
}
