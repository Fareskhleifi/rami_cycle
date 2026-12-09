import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { penaltyDelta } from '@/features/game';
import { searchHelp } from '@/features/help/content';
import { Card, Empty, Input } from '@/components/ui/kit';
import { PredictionChoice, outcomeText, predictionText } from '@/components/game/PredictionChoice';
import { signed } from '@/lib/utils';
import { LocalHeader } from '@/pages/local/parts';

/** Practice: the real scoring function applied to what you enter. */
function Practice() {
  const { t } = useI18n();
  const [cards, setCards] = useState(5);
  const [pred, setPred] = useState<number | null>(2);
  const [actual, setActual] = useState(3);
  const p = Math.min(pred ?? 0, cards); const a = Math.min(actual, cards);
  return (
    <Card className="space-y-3" data-testid="practice">
      <h2 className="font-bold">{t('help.practice')}</h2>
      <label className="flex items-center justify-between gap-3 text-sm">{t('help.practice.cards')}
        <select className="surface min-h-11 rounded-xl border border-line px-2" value={cards} onChange={(e) => { const n = Number(e.target.value); setCards(n); setPred((v) => Math.min(v ?? 0, n)); setActual((v) => Math.min(v, n)); }}>
          {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <p className="text-sm font-semibold">{t('help.practice.pred')}</p>
      <PredictionChoice cards={cards} forbidden={null} value={pred} onChange={setPred} />
      <p className="text-sm font-semibold">{t('help.practice.actual')}</p>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: cards + 1 }, (_, i) => (
          <button key={i} type="button" aria-pressed={actual === i} onClick={() => setActual(i)}
            className={`min-h-11 min-w-11 rounded-xl border px-3 font-bold ${actual === i ? 'border-emerald-950 bg-emerald-950 text-white' : 'border-line surface'}`}>{outcomeText(cards, i, t)}</button>
        ))}
      </div>
      <p className="rounded-xl bg-gold/25 p-3 text-center text-lg font-bold" aria-live="polite" data-testid="practice-result">
        {predictionText(cards, p, t)} → {outcomeText(cards, a, t)} : {signed(penaltyDelta(cards, p, a))}
      </p>
    </Card>
  );
}

/** Searchable rules + practice. Shared by the online app and the offline local app (no network, no Supabase). */
export function HelpBody() {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const list = useMemo(() => searchHelp(q), [q]);
  return (
    <div className="space-y-4 px-4 py-4">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-3.5 size-4 text-mute" />
        <Input type="search" aria-label={t('help.search')} placeholder={t('help.search')} value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
      </div>
      {list.length === 0 && <Empty title={t('help.empty')} />}
      {list.map((a) => (
        <Card key={a.id} className="space-y-2" id={a.id}>
          <h2 className="font-bold">{a.title}</h2>
          {a.body.map((p, i) => <p key={i} className="text-sm text-mute">{p}</p>)}
          {a.examples && (
            <table className="w-full text-sm">
              <thead><tr className="text-start text-xs text-mute"><th className="text-start font-medium">{t('round.prediction')}</th><th className="text-start font-medium">{t('help.actual')}</th><th className="text-end font-medium">{t('help.points')}</th></tr></thead>
              <tbody>{a.examples.map((e, i) => (
                <tr key={i} className="border-t border-line"><td className="py-1">{predictionText(e.cards, e.predicted, t)}</td><td>{outcomeText(e.cards, e.actual, t)}</td><td className="text-end font-semibold tabular-nums">{signed(e.points)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      ))}
      <Practice />
    </div>
  );
}

export const LocalHelp = () => { const { t } = useI18n(); return <><LocalHeader title={t('help.title')} back="/local" /><HelpBody /></>; };
