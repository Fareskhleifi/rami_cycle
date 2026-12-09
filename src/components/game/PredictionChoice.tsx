import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { cue } from '@/lib/feedback';

type T = ReturnType<typeof useI18n>['t'];

/** Exactly one card per player: the announcement is "I win" (1) or "I lose" (0) the single trick. */
export const isOneCard = (cards: number) => cards === 1;

/** What a prediction is called on screen: a number, or "Je gagne / Je perds" in a one-card round. */
export const predictionText = (cards: number, value: number, t: T) =>
  isOneCard(cards) ? t(value === 1 ? 'pred.win' : 'pred.lose') : String(value);

/** What the REAL result is called on screen (recorded by the host from the real cards, never from the announcement). */
export const outcomeText = (cards: number, value: number, t: T) =>
  isOneCard(cards) ? t(value === 1 ? 'round.won' : 'round.lost') : String(value);

/**
 * The prediction picker shared by Online and Local. Normal rounds: 0..cards. One-card round: two big
 * "Je perds" / "Je gagne" buttons. The forbidden value (last announcer rule) is disabled and explained.
 */
export function PredictionChoice({
  cards, forbidden, value, onChange,
}: { cards: number; forbidden: number | null; value: number | null; onChange: (v: number) => void }) {
  const { t } = useI18n();
  const options = isOneCard(cards) ? [0, 1] : Array.from({ length: cards + 1 }, (_, i) => i);
  return (
    <>
      {isOneCard(cards) && <p className="text-sm text-mute">{t('pred.oneCard')}</p>}
      <div className={cn('grid gap-2', isOneCard(cards) ? 'grid-cols-2' : 'grid-cols-3')} role="group" aria-label={t('pred.title')}>
        {options.map((i) => {
          const bad = i === forbidden;
          const selected = value === i;
          return (
            <button
              key={i} type="button" disabled={bad} aria-pressed={selected} onClick={() => { cue('tap'); onChange(i); }}
              className={cn(
                'min-h-14 rounded-xl border font-bold transition active:scale-[0.97] disabled:opacity-30',
                isOneCard(cards) ? 'text-lg' : 'text-2xl',
                selected ? 'border-emerald-950 bg-emerald-950 text-white' : 'border-line surface',
                bad && 'line-through',
              )}
            >
              {predictionText(cards, i, t)}
            </button>
          );
        })}
      </div>
      {forbidden !== null && (
        <p className="rounded-xl bg-gold/25 p-3 text-sm">
          {isOneCard(cards) ? t('pred.forbidden.one', { label: predictionText(cards, forbidden, t) }) : t('pred.forbidden', { n: forbidden })}
        </p>
      )}
    </>
  );
}
