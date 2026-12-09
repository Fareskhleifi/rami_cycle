import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fr } from '@/locales/fr';
import { ar } from '@/locales/ar';

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.tsx') ? [join(d, f)] : []));

describe('i18n', () => {
  it('every literal t("key") used in the UI exists in French', () => {
    const used = new Set<string>();
    for (const f of walk('src')) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
      for (const m of src.matchAll(/'((?:newgame|nav)\.[a-zA-Z.]+)'/g)) used.add(m[1]);
    }
    expect([...used].filter((k) => !(k in fr))).toEqual([]);
  });
  it('dynamic status keys and database error codes are translated', () => {
    for (const s of ['lobby', 'in_progress', 'finished', 'abandoned']) expect(fr).toHaveProperty(`game.status.${s}`);
    const sql = readdirSync('supabase/migrations').map((f) => readFileSync(join('supabase/migrations', f), 'utf8')).join('\n');
    const codes = new Set([...sql.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]));
    expect([...codes].filter((c) => !(`err.${c}` in fr))).toEqual([]);
  });
  it('every local (pass-and-play) error code has a French message', () => {
    const src = readFileSync('src/features/local/engine.ts', 'utf8');
    const union = src.slice(src.indexOf('export type LocalErrorCode'), src.indexOf('export class LocalGameError'));
    const codes = [...union.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(20);
    expect(codes.filter((c) => !(`local.err.${c}` in fr))).toEqual([]);
  });
  it('arabic keys all exist in French', () => {
    expect(Object.keys(ar).filter((k) => !(k in fr))).toEqual([]);
  });
});
