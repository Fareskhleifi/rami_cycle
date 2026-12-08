import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { Button, Card, Field, Input } from '@/components/ui/kit';
import { ScoringEditor, ScoringSummary } from '@/components/game/ScoringEditor';
import { MAX_PLAYERS, MIN_PLAYERS, isScoringReady, sequencePreview, type RoundSequenceConfig, type ScoringConfig } from '@/features/game';
import { LocalGameError, createLocalGame, type LocalErrorCode } from '@/features/local/engine';
import { FALLBACK_DEFAULTS, loadCurrent, loadDefaults, saveDefaults } from '@/features/local/storage';
import { LocalHeader, errText } from './parts';
import { localStorageHandle, newId, nowIso, useLocalGame } from './useLocalGame';
import { cn } from '@/lib/utils';

/** Setup: same constraints as the online "new game" (3–6 players, confirmed scoring) but nothing leaves the device. */
export default function LocalNew() {
  const { t } = useI18n();
  const nav = useNavigate();
  const { start } = useLocalGame();
  const defaults = useMemo(() => loadDefaults(localStorageHandle), []);
  const hasCurrent = useMemo(() => loadCurrent(localStorageHandle).game !== null, []);

  const [name, setName] = useState('');
  const [players, setPlayers] = useState<string[]>(['', '', '']);
  const [dealer, setDealer] = useState(0);
  const [target, setTarget] = useState(defaults.targetScore);
  const [required, setRequired] = useState(defaults.requiredWinners);
  const [seq, setSeq] = useState<RoundSequenceConfig>(defaults.sequence ?? FALLBACK_DEFAULTS.sequence);
  const [scoring, setScoring] = useState<ScoringConfig>(defaults.scoring);
  const [error, setError] = useState<LocalErrorCode | null>(null);

  const num = (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(parseInt(e.target.value || '0', 10) || 0);
  const setName_ = (i: number, v: string) => setPlayers((p) => p.map((x, k) => (k === i ? v : x)));
  const move = (i: number, d: number) => setPlayers((p) => { const q = [...p]; [q[i], q[i + d]] = [q[i + d], q[i]]; return q; });
  const remove = (i: number) => { setPlayers((p) => p.filter((_, k) => k !== i)); setDealer((d) => (d === i ? 0 : d > i ? d - 1 : d)); };
  const preview = (() => { try { return sequencePreview(10, seq).join(' → '); } catch { return '—'; } })();
  const filled = players.map((p) => p.trim()).filter(Boolean);
  const ready = isScoringReady(scoring, seq.minCards, seq.maxCards);

  const submit = () => {
    try {
      const names = players.map((p) => p.trim());
      const dealerName = names[dealer];
      const kept = names.filter(Boolean);
      const g = createLocalGame(
        { name, playerNames: kept, targetScore: target, requiredWinners: required, sequence: seq, scoring, firstDealerIndex: Math.max(0, kept.indexOf(dealerName)) },
        newId(), nowIso(),
      );
      saveDefaults(localStorageHandle, { targetScore: target, requiredWinners: required, sequence: seq, scoring });
      start(g);
      nav('/local/game', { replace: true });
    } catch (e) {
      if (e instanceof LocalGameError) setError(e.code);
      else throw e;
    }
  };

  if (hasCurrent)
    return (
      <>
        <LocalHeader title={t('local.new')} back="/local" />
        <Card className="m-4 space-y-3 text-center">
          <p className="text-sm">{t('local.alreadyRunning')}</p>
          <Link to="/local"><Button block>{t('local.resume')}</Button></Link>
        </Card>
      </>
    );

  return (
    <>
      <LocalHeader title={t('local.new')} back="/local" />
      <div className="space-y-5 px-4 py-4 pb-32">
        <Field label={t('newgame.name')}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></Field>

        <section className="space-y-2">
          <h2 className="font-bold">{t('newgame.players', { min: MIN_PLAYERS, max: MAX_PLAYERS })}</h2>
          <p className="text-xs text-mute">{t('local.players.hint')}</p>
          <Card className="divide-y divide-line p-0">
            {players.map((p, i) => (
              <div key={i} className="flex items-center gap-1 p-2">
                <span className="w-6 text-center text-sm text-mute">{i + 1}</span>
                <Input aria-label={t('local.playerN', { n: i + 1 })} placeholder={t('local.playerN', { n: i + 1 })} value={p} maxLength={30} onChange={(e) => setName_(i, e.target.value)} />
                <button type="button" aria-label="dealer" onClick={() => setDealer(i)} className={cn('min-h-11 rounded-lg border px-2 text-xs font-semibold', dealer === i ? 'border-gold bg-gold/30' : 'border-line')}>{t('newgame.dealer')}</button>
                <button type="button" aria-label="up" disabled={i === 0} onClick={() => move(i, -1)} className="grid size-11 place-items-center disabled:opacity-30"><ArrowUp className="size-4" /></button>
                <button type="button" aria-label="down" disabled={i === players.length - 1} onClick={() => move(i, 1)} className="grid size-11 place-items-center disabled:opacity-30"><ArrowDown className="size-4" /></button>
                <button type="button" aria-label="remove" disabled={players.length <= MIN_PLAYERS} onClick={() => remove(i)} className="grid size-11 place-items-center disabled:opacity-30"><X className="size-4" /></button>
              </div>
            ))}
          </Card>
          <Button type="button" variant="outline" size="sm" disabled={players.length >= MAX_PLAYERS} onClick={() => setPlayers((p) => [...p, ''])}><Plus className="size-4" />{t('group.addPlayer')}</Button>
        </section>

        <section className="grid grid-cols-2 gap-3">
          <Field label={t('settings.target')}><Input inputMode="numeric" value={target} onChange={num(setTarget)} /></Field>
          <Field label={t('settings.required')}><Input inputMode="numeric" value={required} onChange={num(setRequired)} /></Field>
          <Field label={t('settings.minCards')}><Input inputMode="numeric" value={seq.minCards} onChange={num((n) => setSeq({ ...seq, minCards: n }))} /></Field>
          <Field label={t('settings.maxCards')}><Input inputMode="numeric" value={seq.maxCards} onChange={num((n) => setSeq({ ...seq, maxCards: n }))} /></Field>
          <p className="col-span-2 text-xs text-mute">{t('settings.sequence.preview')}: {preview} …</p>
        </section>

        <section className="space-y-2">
          <h2 className="font-bold">{t('settings.scoring')}</h2>
          <ScoringEditor value={scoring} onChange={setScoring} minCards={seq.minCards} maxCards={Math.min(seq.maxCards, 13)} />
        </section>

        <Card className="space-y-1 text-sm">
          <h2 className="font-bold">{t('newgame.summary')}</h2>
          <p>{t('local.summary', { n: filled.length, target, required })}</p>
          <p>{t('newgame.dealer')}: {players[dealer]?.trim() || '—'}</p>
          <p><ScoringSummary cfg={scoring} /></p>
          {!ready && <p className="text-bad">{t('newgame.scoringNeeded')}</p>}
          <p className="text-xs text-mute">{t('local.noServer')}</p>
        </Card>
        {error && <p role="alert" className="text-sm text-bad">{errText(t, error)}</p>}
      </div>

      <div className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-[var(--color-ivory)] p-3">
        <div className="mx-auto max-w-xl"><Button block size="lg" onClick={submit}>{t('local.start')}</Button></div>
      </div>
    </>
  );
}
