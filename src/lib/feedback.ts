/** Optional sound + haptic cues. Off-switchable, never required for play, silent when the device cannot do it. */
export type Cue = 'tap' | 'confirm' | 'reveal' | 'eliminated' | 'victory';
export interface FeedbackPrefs { sound: boolean; volume: number; haptics: boolean; motion: boolean }

const KEY = 'rc.feedback';
export const DEFAULT_PREFS: FeedbackPrefs = { sound: true, volume: 0.5, haptics: true, motion: true };

/** Tolerates missing, corrupt or out-of-range stored values. */
export function parsePrefs(raw: string | null): FeedbackPrefs {
  try {
    const j = JSON.parse(raw ?? '{}') as Partial<FeedbackPrefs>;
    const volume = typeof j.volume === 'number' && Number.isFinite(j.volume) ? Math.min(1, Math.max(0, j.volume)) : DEFAULT_PREFS.volume;
    return {
      sound: typeof j.sound === 'boolean' ? j.sound : DEFAULT_PREFS.sound, volume,
      haptics: typeof j.haptics === 'boolean' ? j.haptics : DEFAULT_PREFS.haptics,
      motion: typeof j.motion === 'boolean' ? j.motion : DEFAULT_PREFS.motion,
    };
  } catch { return { ...DEFAULT_PREFS }; }
}

export const loadPrefs = () => parsePrefs(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
export function savePrefs(p: FeedbackPrefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
  applyMotion(p);
}
/** "No non-essential animation" — also forced by the OS reduced-motion setting (see index.css). */
export function applyMotion(p: FeedbackPrefs) { document.documentElement.dataset.motion = p.motion ? 'on' : 'off'; }

/** Tone sequence [Hz, ms] and vibration pattern per cue. Short and unobtrusive. */
export const CUES: Record<Cue, { tones: [number, number][]; vibrate: number[] }> = {
  tap: { tones: [[520, 25]], vibrate: [8] },
  confirm: { tones: [[660, 50], [880, 70]], vibrate: [15] },
  reveal: { tones: [[440, 60], [554, 60], [659, 90]], vibrate: [10, 30, 10] },
  eliminated: { tones: [[330, 120], [220, 200]], vibrate: [40, 40, 40] },
  victory: { tones: [[523, 90], [659, 90], [784, 90], [1047, 200]], vibrate: [20, 40, 20, 40, 60] },
};

let ctx: AudioContext | null = null;
export function cue(name: Cue, prefs: FeedbackPrefs = loadPrefs()) {
  const spec = CUES[name];
  if (prefs.haptics && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(spec.vibrate);
  if (!prefs.sound || prefs.volume <= 0 || typeof AudioContext === 'undefined') return;
  try {
    ctx ??= new AudioContext();
    let t = ctx.currentTime;
    for (const [hz, ms] of spec.tones) {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = hz; o.type = 'sine';
      g.gain.setValueAtTime(0.15 * prefs.volume, t); g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + ms / 1000);
      t += ms / 1000;
    }
  } catch { /* audio unavailable: silently ignore */ }
}
