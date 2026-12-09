import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check } from 'lucide-react';
import { useAction, useApp, usePlayers } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { api } from '@/services/api';
import { Avatar, Button, Card, Field, Input } from '@/components/ui/kit';
import { PageHeader } from '@/components/layout/AppShell';
import {
  DEFAULT_SEQUENCE, MAX_PLAYERS, MIN_PLAYERS, PENALTY_SCORING, sequencePreview, validatePlayerCount,
  type RoundSequenceConfig,
} from '@/features/game';
import { cn } from '@/lib/utils';

export default function NewGame() {
  const { t } = useI18n();
  const { me, isHost, online } = useApp();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const players = usePlayers(me?.group.id);
  const s = me?.group.settings ?? {};

  const [name, setName] = useState('');
  const [seats, setSeats] = useState<string[]>([]); // ordered = seating order
  const [dealer, setDealer] = useState<string | null>(null);
  const [target, setTarget] = useState(s.targetScore ?? 10);
  const [required, setRequired] = useState(s.requiredWinners ?? 2);
  const [seq, setSeq] = useState<RoundSequenceConfig>(s.sequence ?? DEFAULT_SEQUENCE);
  const [mode, setMode] = useState<'multi' | 'single_device'>(s.gameMode ?? 'multi');

  const toggle = (id: string) => setSeats((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const move = (i: number, d: number) => setSeats((x) => { const y = [...x]; [y[i], y[i + d]] = [y[i + d], y[i]]; return y; });
  const count = validatePlayerCount(seats.length);
  const effDealer = dealer && seats.includes(dealer) ? dealer : seats[0];
  const nameOf = (id: string) => players.data?.find((p) => p.id === id);
  const preview = useMemo(() => { try { return sequencePreview(10, seq).join(' → '); } catch { return '—'; } }, [seq]);
  const seqOk = seq.minCards >= 1 && seq.maxCards >= seq.minCards && seq.maxCards <= 13;
  const valid = count === 'ok' && seqOk && target > 0 && required >= 1 && required < seats.length; // required_winners = survivors: at least one player must be eliminated
  const num = (setter: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => setter(parseInt(e.target.value || '0', 10) || 0);

  if (!me) return null;
  if (!isHost) return (<><PageHeader title={t('home.newGame')} back="/" /><p className="p-6 text-center text-mute">{t('err.not_host')}</p></>);

  return (
    <>
      <PageHeader title={t('home.newGame')} back="/" />
      <div className="space-y-5 px-4 py-4 pb-40">
        <Field label={t('newgame.name')}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></Field>

        <section className="space-y-2">
          <h2 className="font-bold">{t('newgame.players', { min: MIN_PLAYERS, max: MAX_PLAYERS })}</h2>
          <p className="text-xs text-mute">{t('newgame.players.hint')}</p>
          <div className="grid grid-cols-2 gap-2">
            {players.data?.map((p) => (
              <button key={p.id} aria-pressed={seats.includes(p.id)} onClick={() => toggle(p.id)}
                className={cn('flex min-h-14 items-center gap-2 rounded-xl border p-2 text-start', seats.includes(p.id) ? 'border-emerald-950 bg-emerald-950/10' : 'border-line surface')}>
                <Avatar name={p.display_name} avatar={p.avatar} size={34} />
                <span className="flex-1 truncate text-sm font-semibold">{p.display_name}</span>
                {seats.includes(p.id) && <Check className="size-4 text-ok" />}
              </button>
            ))}
          </div>
          {count !== 'ok' && seats.length > 0 && <p className="text-sm text-bad">{count === 'too_few' ? t('err.player_count_invalid') : t('err.player_count_invalid')}</p>}
        </section>

        {seats.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-bold">{t('newgame.seating')}</h2>
            <Card className="divide-y divide-line p-0">
              {seats.map((id, i) => (
                <div key={id} className="flex items-center gap-2 p-2">
                  <span className="w-6 text-center text-sm text-mute">{i + 1}</span>
                  <span className="flex-1 font-medium">{nameOf(id)?.display_name}</span>
                  <button aria-label="dealer" onClick={() => setDealer(id)} className={cn('min-h-11 rounded-lg border px-3 text-xs font-semibold', effDealer === id ? 'border-gold bg-gold/30' : 'border-line')}>{t('newgame.dealer')}</button>
                  <button aria-label="up" disabled={i === 0} onClick={() => move(i, -1)} className="grid size-11 place-items-center disabled:opacity-30"><ArrowUp className="size-4" /></button>
                  <button aria-label="down" disabled={i === seats.length - 1} onClick={() => move(i, 1)} className="grid size-11 place-items-center disabled:opacity-30"><ArrowDown className="size-4" /></button>
                </div>
              ))}
            </Card>
          </section>
        )}

        <section className="grid grid-cols-2 gap-3">
          <Field label={t('settings.target')}><Input inputMode="numeric" value={target} onChange={num(setTarget)} /></Field>
          <Field label={t('settings.required')}><Input inputMode="numeric" value={required} onChange={num(setRequired)} /></Field>
          <Field label={t('settings.minCards')}><Input inputMode="numeric" value={seq.minCards} onChange={num((n) => setSeq({ ...seq, minCards: n }))} /></Field>
          <Field label={t('settings.maxCards')}><Input inputMode="numeric" value={seq.maxCards} onChange={num((n) => setSeq({ ...seq, maxCards: n }))} /></Field>
          <p className="col-span-2 text-xs text-mute">{t('settings.sequence.preview')}: {preview} …</p>
        </section>

        <section className="space-y-2">
          <h2 className="font-bold">{t('newgame.mode')}</h2>
          <div className="grid gap-2">
            {(['multi', 'single_device'] as const).map((m) => (
              <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)} className={cn('min-h-14 rounded-xl border p-3 text-start', mode === m ? 'border-emerald-950 bg-emerald-950 text-white' : 'border-line surface')}>
                <span className="block text-sm font-semibold">{t(m === 'multi' ? 'newgame.mode.multi' : 'newgame.mode.single')}</span>
                <span className="block text-xs opacity-80">{t(m === 'multi' ? 'newgame.mode.multi.desc' : 'newgame.mode.single.desc')}</span>
              </button>
            ))}
            <div aria-disabled className="rounded-xl border border-dashed border-line p-3 opacity-60">
              <span className="block text-sm font-semibold">{t('newgame.mode.virtual')}</span>
              <span className="block text-xs">{t('newgame.mode.virtual.desc')}</span>
            </div>
          </div>
        </section>

        <Card className="space-y-1 text-sm">
          <h2 className="font-bold">{t('rules.title')}</h2>
          <p className="text-mute">{t('rules.summary', { target, winners: required })}</p>
        </Card>

        <Card className="space-y-1 text-sm">
          <h2 className="font-bold">{t('newgame.summary')}</h2>
          <p>{seats.length} {t('home.players').toLowerCase()} · {t('settings.target')}: {target} × {required}</p>
          <p>{t('newgame.dealer')}: {effDealer ? nameOf(effDealer)?.display_name : '—'}</p>
          {required >= seats.length && seats.length > 0 && <p className="text-bad">{t('err.required_winners_invalid')}</p>}
        </Card>
      </div>

      <div className="pb-safe fixed inset-x-0 bottom-14 z-30 border-t border-line bg-[var(--color-ivory)] p-3">
        <div className="mx-auto max-w-xl">
          <Button block size="lg" loading={busy} disabled={!valid || !effDealer || !online} onClick={async () => {
            const r = await run(() => api.createGame({
              groupId: me.group.id, name, playerIds: seats, dealer: effDealer!, target, required, scoring: PENALTY_SCORING, sequence: seq, mode,
              dealerRotation: me.group.settings.dealerRotation ?? 'clockwise',
            }));
            if (r) nav(`/game/${r.game_id}`, { replace: true });
          }}>{t('newgame.create')}</Button>
        </div>
      </div>
    </>
  );
}
