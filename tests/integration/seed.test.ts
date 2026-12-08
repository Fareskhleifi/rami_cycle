import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

it('demo seed loads cleanly and its scores are self-consistent', async () => {
  const db = new PGlite();
  await db.exec(`create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create role anon; create role authenticated;`);
  const dir = join(__dirname, '../../supabase');
  for (const f of [...readdirSync(join(dir, 'migrations')).sort().map((x) => 'migrations/' + x), 'seed.sql'])
    await db.exec(readFileSync(join(dir, f), 'utf8'));
  const r = await db.query<{ ok: boolean }>(`
    select bool_and(gp.final_score = (select sum(rr.points_earned) from round_results rr join rounds r on r.id = rr.round_id
      where r.game_id = gp.game_id and rr.player_id = gp.player_id)) as ok from game_players gp`);
  expect(r.rows[0].ok).toBe(true);
});
