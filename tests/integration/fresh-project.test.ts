import { beforeAll, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Staging readiness: the committed migrations alone must initialise a COMPLETELY EMPTY Supabase-like database
 * (local PGlite, no network). The stub mimics what a new Supabase project already contains: the auth schema,
 * the anon/authenticated roles, an empty `supabase_realtime` publication and Supabase's default grants.
 */
const db = new PGlite();
const dir = join(__dirname, '../../supabase/migrations');
const TABLES = ['audit_logs', 'game_players', 'games', 'group_members', 'groups', 'players', 'prediction_submissions',
  'predictions', 'round_acks', 'round_results', 'rounds', 'tricks'];

beforeAll(async () => {
  await db.exec(`
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create role anon; create role authenticated; create role service_role;
    create publication supabase_realtime;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated;
  `);
  for (const f of readdirSync(dir).sort()) await db.exec(readFileSync(join(dir, f), 'utf8'));
});

const q = async <T = Record<string, unknown>>(sql: string) => (await db.query<T>(sql)).rows;

it('has the expected migration files, in order, with no extensions or destructive statements', () => {
  expect(readdirSync(dir).sort()).toEqual(['0001_schema_rls.sql', '0002_functions.sql', '0003_winners_at_end.sql', '0004_penalty_elimination_rules.sql', '0005_lifecycle.sql', '0006_one_card_last_announcer_free.sql']);
  for (const f of readdirSync(dir)) {
    const sql = readFileSync(join(dir, f), 'utf8');
    expect(sql).not.toMatch(/create extension|drop (table|schema)|truncate|alter (database|system)/i);
  }
});

it('creates all 12 tables with RLS enabled and 15 policies; no extra extension is needed', async () => {
  const t = await q<{ relname: string; relrowsecurity: boolean }>(
    `select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r' order by 1`);
  expect(t.map((x) => x.relname)).toEqual(TABLES);
  expect(t.every((x) => x.relrowsecurity)).toBe(true);
  expect((await q(`select 1 from pg_policies where schemaname = 'public'`)).length).toBe(15);
  expect((await q<{ extname: string }>('select extname from pg_extension')).map((x) => x.extname)).toEqual(['plpgsql']);
});

it('adds every game table to the supabase_realtime publication', async () => {
  const p = (await q<{ tablename: string }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' order by 1`)).map((x) => x.tablename);
  expect(p).toEqual(TABLES.filter((t) => t !== 'groups'));
});

it('anon has no table or function access; authenticated can only read tables and call the 26 RPCs', async () => {
  const anon = await q<{ n: number }>(`select count(*)::int n from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'`);
  expect(anon[0].n).toBe(0);
  const anonFn = await q<{ n: number }>(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`);
  expect(anonFn[0].n).toBe(0);
  const authFn = await q<{ n: number }>(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')`);
  expect(authFn[0].n).toBe(26);
  // writes from the client are only possible through RPC, except the explicitly granted columns
  for (const t of TABLES.filter((x) => !['players', 'groups'].includes(x)))
    for (const priv of ['insert', 'update', 'delete'])
      expect((await q<{ ok: boolean }>(`select has_table_privilege('authenticated', 'public.${t}', '${priv}') as ok`))[0].ok).toBe(false);
  expect((await q<{ ok: boolean }>(`select has_table_privilege('authenticated', 'public.players', 'delete') as ok`))[0].ok).toBe(false);
});

it('every public RPC is SECURITY DEFINER with a pinned search_path', async () => {
  const bad = await q<{ proname: string }>(`select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and not (p.prosecdef and coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=%')`);
  expect(bad).toEqual([]);
});

it('installs the audit append-only and player touch triggers', async () => {
  const t = (await q<{ tgname: string }>(`select tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not tgisinternal and n.nspname = 'public' order by 1`)).map((x) => x.tgname);
  expect(t).toEqual(['audit_no_update', 'players_touch']);
});
