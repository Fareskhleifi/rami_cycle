import { useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { isScoringReady, matrixKey, missingMatrixCells, type ScoringConfig } from '@/features/game';
import { useI18n } from '@/lib/i18n';
import { Badge, Field, Input } from '@/components/ui/kit';
import { cn } from '@/lib/utils';

type Formula = Extract<ScoringConfig, { mode: 'formula' }>;
type Matrix = Extract<ScoringConfig, { mode: 'matrix' }>;

const num = (s: string) => (s.trim() === '' || !/^-?\d+$/.test(s.trim()) ? NaN : parseInt(s, 10));
const show = (n: number | undefined) => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '');

/** No default formula is ever assumed: the host must fill in and confirm the rules. */
export function ScoringEditor({
  value, onChange, minCards, maxCards, disabled,
}: { value: ScoringConfig; onChange: (v: ScoringConfig) => void; minCards: number; maxCards: number; disabled?: boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState(minCards);
  const ready = isScoringReady(value, minCards, maxCards);

  const setMode = (mode: ScoringConfig['mode']) => {
    if (mode === 'unconfigured') return onChange({ mode });
    if (mode === 'formula')
      return onChange({ mode, confirmed: false, exactPoints: NaN, wrongPoints: NaN, penaltyPerTrick: NaN });
    onChange({ mode, confirmed: false, matrix: {} });
  };
  const edit = <T extends Formula | Matrix>(patch: Partial<T>) => onChange({ ...(value as T), ...patch, confirmed: false } as ScoringConfig);

  const modes: { id: ScoringConfig['mode']; label: string }[] = [
    { id: 'unconfigured', label: t('scoring.mode.none') },
    { id: 'formula', label: t('scoring.mode.formula') },
    { id: 'matrix', label: t('scoring.mode.matrix') },
  ];

  return (
    <div className="space-y-4">
      <div role="radiogroup" className="grid grid-cols-3 gap-2">
        {modes.map((m) => (
          <button
            key={m.id}
            role="radio"
            aria-checked={value.mode === m.id}
            disabled={disabled}
            onClick={() => setMode(m.id)}
            className={cn('min-h-11 rounded-xl border px-2 text-sm font-semibold', value.mode === m.id ? 'border-emerald-950 bg-emerald-950 text-white' : 'border-line surface')}
          >
            {m.label}
          </button>
        ))}
      </div>

      {value.mode === 'unconfigured' && (
        <div className="flex gap-2 rounded-xl bg-gold/25 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p>{t('scoring.unconfigured')}</p>
        </div>
      )}

      {value.mode === 'formula' && (
        <div className="grid grid-cols-1 gap-3">
          <Field label={t('scoring.exact')}>
            <Input inputMode="numeric" disabled={disabled} value={show(value.exactPoints)} onChange={(e) => edit<Formula>({ exactPoints: num(e.target.value) })} />
          </Field>
          <Field label={t('scoring.wrong')}>
            <Input inputMode="numeric" disabled={disabled} value={show(value.wrongPoints)} onChange={(e) => edit<Formula>({ wrongPoints: num(e.target.value) })} />
          </Field>
          <Field label={t('scoring.penalty')} hint={t('scoring.penalty.hint')}>
            <Input inputMode="numeric" disabled={disabled} value={show(value.penaltyPerTrick)} onChange={(e) => edit<Formula>({ penaltyPerTrick: num(e.target.value) })} />
          </Field>
        </div>
      )}

      {value.mode === 'matrix' && (
        <div className="space-y-3">
          <div className="flex gap-2 overflow-x-auto">
            {Array.from({ length: maxCards - minCards + 1 }, (_, i) => minCards + i).map((c) => (
              <button key={c} onClick={() => setTab(c)} className={cn('min-h-11 min-w-11 rounded-xl border px-3 text-sm font-semibold', tab === c ? 'border-emerald-950 bg-emerald-950 text-white' : 'border-line surface')}>
                {c} {t('scoring.cards')}
              </button>
            ))}
          </div>
          <p className="text-xs text-mute">{t('scoring.matrix.hint')}</p>
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-1 text-center text-sm">
              <thead>
                <tr>
                  <th className="text-xs text-mute">{t('scoring.pred')} ↓ / {t('scoring.actual')} →</th>
                  {Array.from({ length: tab + 1 }, (_, a) => <th key={a}>{a}</th>)}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: tab + 1 }, (_, p) => (
                  <tr key={p}>
                    <th>{p}</th>
                    {Array.from({ length: tab + 1 }, (_, a) => (
                      <td key={a}>
                        <input
                          aria-label={`${tab} ${p}:${a}`}
                          inputMode="numeric"
                          disabled={disabled}
                          className="surface min-h-11 w-full min-w-11 rounded-lg border border-line text-center"
                          value={show(value.matrix[String(tab)]?.[matrixKey(p, a)])}
                          onChange={(e) => {
                            const n = num(e.target.value);
                            const m = { ...value.matrix, [String(tab)]: { ...(value.matrix[String(tab)] ?? {}) } };
                            if (Number.isFinite(n)) m[String(tab)][matrixKey(p, a)] = n;
                            else delete m[String(tab)][matrixKey(p, a)];
                            edit<Matrix>({ matrix: m });
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Badge tone={missingMatrixCells(value.matrix, minCards, maxCards).length ? 'bad' : 'ok'}>
            {t('scoring.matrix.missing', { n: missingMatrixCells(value.matrix, minCards, maxCards).length })}
          </Badge>
        </div>
      )}

      {value.mode !== 'unconfigured' && (
        <label className={cn('flex min-h-11 items-start gap-3 rounded-xl border p-3 text-sm', ready ? 'border-ok bg-ok/10' : 'border-line')}>
          <input
            type="checkbox"
            className="mt-0.5 size-5"
            disabled={disabled || (!value.confirmed && !isScoringReady({ ...value, confirmed: true } as ScoringConfig, minCards, maxCards))}
            checked={value.confirmed}
            onChange={(e) => onChange({ ...value, confirmed: e.target.checked } as ScoringConfig)}
          />
          <span>
            <span className="flex items-center gap-1 font-semibold">{ready && <CheckCircle2 className="size-4 text-ok" />}{t('scoring.confirm')}</span>
            <span className="text-mute">{t('scoring.confirm.hint')}</span>
          </span>
        </label>
      )}
    </div>
  );
}

export function ScoringSummary({ cfg }: { cfg: ScoringConfig }) {
  const { t } = useI18n();
  if (cfg.mode === 'unconfigured') return <Badge tone="bad">{t('scoring.unconfigured.short')}</Badge>;
  if (cfg.mode === 'formula')
    return <span className="text-sm">{t('scoring.summary.formula', { a: cfg.exactPoints, b: cfg.wrongPoints, c: cfg.penaltyPerTrick })}</span>;
  return <span className="text-sm">{t('scoring.mode.matrix')}</span>;
}
