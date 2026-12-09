/**
 * The three ways to play. The rules and scoring are SHARED (src/features/game); only input/output differs.
 *  - physical_table      real cards, every player secretly announces on their OWN phone (DB games.mode = 'multi')
 *  - local_pass_and_play real cards, ONE shared phone, works offline (browser-only engine, src/features/local)
 *  - online_virtual      digital cards dealt and played in the app — NOT built: its card rules are an open product decision
 * DB games.mode 'single_device' is a physical game kept on a shared phone but synchronised online (a variant of the table).
 */
export const GAME_MODES = ['physical_table', 'local_pass_and_play', 'online_virtual'] as const;
export type GameMode = (typeof GAME_MODES)[number];
export type DbGameMode = 'multi' | 'single_device';

export const MODE_AVAILABLE: Record<GameMode, boolean> = { physical_table: true, local_pass_and_play: true, online_virtual: false };
/** Real cards stay outside the app: the server never needs, stores or assumes any virtual card data. */
export const USES_PHYSICAL_CARDS = (m: GameMode) => m !== 'online_virtual';

export const modeOfDb = (m: DbGameMode): GameMode => (m === 'multi' ? 'physical_table' : 'local_pass_and_play');
