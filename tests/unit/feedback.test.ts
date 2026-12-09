import { describe, expect, it } from 'vitest';
import { CUES, DEFAULT_PREFS, parsePrefs } from '@/lib/feedback';

describe('feedback prefs', () => {
  it('defaults on missing / corrupt storage', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{nope')).toEqual(DEFAULT_PREFS);
  });
  it('keeps valid values and clamps / rejects bad ones', () => {
    expect(parsePrefs('{"sound":false,"volume":3,"haptics":false,"motion":false}')).toEqual({ sound: false, volume: 1, haptics: false, motion: false });
    expect(parsePrefs('{"sound":"yes","volume":"loud"}')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"volume":-2}').volume).toBe(0);
  });
  it('every cue has a short tone and vibration pattern', () => {
    for (const c of Object.values(CUES)) {
      expect(c.tones.length).toBeGreaterThan(0);
      expect(c.tones.reduce((s, [, ms]) => s + ms, 0)).toBeLessThan(600);
      expect(c.vibrate.length).toBeGreaterThan(0);
    }
  });
});
