import { useCallback, useState } from 'react';
import {
  LocalGameError, type LocalErrorCode, type LocalGame,
} from '@/features/local/engine';
import { archiveFinished, browserStorage, clearCurrent, loadCurrent, saveCurrent, type LoadProblem } from '@/features/local/storage';

/** One storage handle for the whole local mode (this device only, versioned keys — see features/local/storage). */
export const localStorageHandle = browserStorage();
export const nowIso = () => new Date().toISOString();
export const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);

/**
 * React binding for the pass-and-play game. The current game is loaded from the device on mount (so a refresh
 * resumes it), and every successful action is saved immediately. A finished game is moved to the local history.
 */
export function useLocalGame() {
  const [loaded] = useState(() => loadCurrent(localStorageHandle));
  const [game, setGame] = useState<LocalGame | null>(loaded.game);
  const [problem] = useState<LoadProblem>(loaded.problem);
  const [error, setError] = useState<LocalErrorCode | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const commit = useCallback((next: LocalGame) => {
    setGame(next);
    const ok = next.status === 'finished' ? archiveFinished(localStorageHandle, next) : saveCurrent(localStorageHandle, next);
    setSaveFailed(!ok);
  }, []);

  /** Applies one engine command and returns whether it succeeded. Rule violations become an inline error code; anything else is a real bug and is re-thrown. */
  const apply = useCallback((fn: (g: LocalGame) => LocalGame): boolean => {
    if (!game) return false;
    try {
      const next = fn(game);
      setError(null);
      commit(next);
      return true;
    } catch (e) {
      if (e instanceof LocalGameError) { setError(e.code); return false; }
      throw e;
    }
  }, [game, commit]);

  const start = useCallback((g: LocalGame) => { setError(null); commit(g); }, [commit]);
  const discard = useCallback(() => { clearCurrent(localStorageHandle); setGame(null); setError(null); }, []);

  return { game, problem, error, saveFailed, apply, start, discard, clearError: () => setError(null) };
}
