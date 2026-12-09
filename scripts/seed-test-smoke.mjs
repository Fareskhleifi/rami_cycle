// Creates the "TEST smoke" group and its four labelled test players in a STAGING Supabase project,
// using only the public publishable key and the app's own RPCs (create_group / join_group).
//
//   $env:SEED_URL="https://<staging-ref>.supabase.co"; $env:SEED_KEY="<staging publishable key>"
//   $env:PROTECTED_REF="<production-ref>"          # the script refuses to run against this project
//   node scripts/seed-test-smoke.mjs --yes-this-is-staging
//
// It prints the group invite code (use it as E2E_GROUP_CODE). Run it ONCE per staging project:
// a second run would fail on the duplicate group-member names.
import { createClient } from '@supabase/supabase-js';

const url = process.env.SEED_URL ?? '';
const key = process.env.SEED_KEY ?? '';
const protectedRef = process.env.PROTECTED_REF ?? '';
const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(url)?.[1];

const stop = (msg) => { console.error(`Refusing to run: ${msg}`); process.exit(1); };
if (!ref || !key) stop('set SEED_URL (https://<ref>.supabase.co) and SEED_KEY (publishable key).');
if (!protectedRef) stop('set PROTECTED_REF to the production project ref so it can never be targeted.');
if (ref === protectedRef) stop('target is the protected (production) project.');
if (!process.argv.includes('--yes-this-is-staging')) stop('pass --yes-this-is-staging to confirm.');
if (key.startsWith('sb_secret_') || key.split('.').length === 3) stop('use the publishable key, never a secret/service-role key.');

const session = async () => {
  const c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInAnonymously();
  if (error) throw new Error(`anonymous sign-in failed (is it enabled in this project?): ${error.message}`);
  return c;
};
const call = async (c, fn, args) => {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
};

console.log(`Seeding TEST smoke in staging project ${ref} ...`);
const host = await session();
const g = await call(host, 'create_group', { p_name: 'TEST smoke', p_host_name: 'Tester' });
for (const name of ['TEST Bob (e2e)', 'TEST Carl (e2e)', 'TEST Dana (e2e)']) {
  await call(await session(), 'join_group', { p_code: g.invite_code, p_player_id: null, p_new_name: name });
}
console.log('Done: group "TEST smoke" with Tester (host), TEST Bob (e2e), TEST Carl (e2e), TEST Dana (e2e).');
console.log(`E2E_GROUP_CODE=${g.invite_code}`);
process.exit(0);
