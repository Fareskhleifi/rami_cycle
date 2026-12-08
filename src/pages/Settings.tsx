import { useState } from 'react';
import { Download } from 'lucide-react';
import { useAction, useApp, useGames, usePlayers } from '@/hooks/useApp';
import { useI18n, type Locale } from '@/lib/i18n';
import { api } from '@/services/api';
import { Button, Card, Field, Input } from '@/components/ui/kit';
import { PageHeader } from '@/components/layout/AppShell';
import { ScoringEditor } from '@/components/game/ScoringEditor';
import { DEFAULT_SEQUENCE, UNCONFIGURED_SCORING, sequencePreview } from '@/features/game';
import type { DbGroupSettings } from '@/types/db';
import { cn } from '@/lib/utils';

export function applyTheme(theme: string) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('rc.theme', theme);
}

const Seg = <T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) => (
  <div role="radiogroup" className="grid auto-cols-fr grid-flow-col gap-2">
    {options.map(([v, l]) => (
      <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}
        className={cn('min-h-11 rounded-xl border px-2 text-sm font-semibold', value === v ? 'border-emerald-950 bg-emerald-950 text-white' : 'border-line surface')}>{l}</button>
    ))}
  </div>
);

export default function Settings() {
  const { t, locale, setLocale } = useI18n();
  const { me, isHost, online } = useApp();
  const { run, busy } = useAction();
  const games = useGames(me?.group.id);
  const players = usePlayers(me?.group.id);
  const s: DbGroupSettings = me?.group.settings ?? {};
  const [target, setTarget] = useState(s.targetScore ?? 10);
  const [required, setRequired] = useState(s.requiredWinners ?? 2);
  const [seq, setSeq] = useState(s.sequence ?? DEFAULT_SEQUENCE);
  const [scoring, setScoring] = useState(s.scoring ?? UNCONFIGURED_SCORING);
  const [rotation, setRotation] = useState(s.dealerRotation ?? 'clockwise');
  const [mode, setMode] = useState(s.gameMode ?? 'multi');
  const [theme, setTheme] = useState(localStorage.getItem('rc.theme') ?? 'light');
  if (!me) return null;
  const num = (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(parseInt(e.target.value || '0', 10) || 0);
  const preview = (() => { try { return sequencePreview(10, seq).join(' → '); } catch { return '—'; } })();
  const seqOk = seq.minCards >= 1 && seq.maxCards >= seq.minCards && seq.maxCards <= 13;

  const exportData = () => {
    const blob = new Blob([JSON.stringify({ group: me.group, players: players.data, games: games.data }, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'rami-circle-export.json' });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <PageHeader title={t('nav.settings')} />
      <div className="space-y-4 px-4 py-4">
        <Card className="space-y-3">
          <h2 className="font-bold">{t('settings.appearance')}</h2>
          <Seg value={locale} onChange={(l: Locale) => setLocale(l)} options={[['fr', 'Français'], ['ar', 'العربية']]} />
          <Seg value={theme} onChange={(v) => { setTheme(v); applyTheme(v); }} options={[['light', t('settings.theme.light')], ['dark', t('settings.theme.dark')]]} />
        </Card>

        {isHost ? (
          <Card className="space-y-4">
            <h2 className="font-bold">{t('settings.defaults')}</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('settings.target')}><Input inputMode="numeric" value={target} onChange={num(setTarget)} /></Field>
              <Field label={t('settings.required')}><Input inputMode="numeric" value={required} onChange={num(setRequired)} /></Field>
              <Field label={t('settings.minCards')}><Input inputMode="numeric" value={seq.minCards} onChange={num((n) => setSeq({ ...seq, minCards: n }))} /></Field>
              <Field label={t('settings.maxCards')}><Input inputMode="numeric" value={seq.maxCards} onChange={num((n) => setSeq({ ...seq, maxCards: n }))} /></Field>
            </div>
            <Seg value={seq.initialDirection} onChange={(v) => setSeq({ ...seq, initialDirection: v })} options={[['desc', t('settings.dir.desc')], ['asc', t('settings.dir.asc')]]} />
            <p className="text-xs text-mute">{t('settings.sequence.preview')}: {preview} …</p>
            <div><p className="mb-2 text-sm font-medium">{t('settings.rotation')}</p>
              <Seg value={rotation} onChange={setRotation} options={[['clockwise', t('settings.rotation.auto')], ['manual', t('settings.rotation.manual')]]} /></div>
            <div><p className="mb-2 text-sm font-medium">{t('newgame.mode')}</p>
              <Seg value={mode} onChange={setMode} options={[['multi', t('newgame.mode.multi')], ['single_device', t('newgame.mode.single')]]} /></div>
            <h2 className="font-bold">{t('settings.scoring')}</h2>
            <ScoringEditor value={scoring} onChange={setScoring} minCards={seq.minCards} maxCards={Math.min(13, seq.maxCards)} />
            <Button block size="lg" loading={busy} disabled={!online || !seqOk || target < 1 || required < 1} onClick={() =>
              run(() => api.updateGroup(me.group.id, { settings: { targetScore: target, requiredWinners: required, sequence: seq, scoring, dealerRotation: rotation, gameMode: mode } }), t('common.saved'))}>
              {t('common.save')}
            </Button>
          </Card>
        ) : <Card><p className="text-sm text-mute">{t('settings.hostOnly')}</p></Card>}

        <Card className="space-y-2">
          <h2 className="font-bold">{t('settings.export')}</h2>
          <Button block variant="outline" disabled={!games.data} onClick={exportData}><Download className="size-4" />{t('settings.export.btn')}</Button>
        </Card>
      </div>
    </>
  );
}
