import { useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { cue, loadPrefs, savePrefs, type FeedbackPrefs } from '@/lib/feedback';
import { Card } from '@/components/ui/kit';

const hasHaptics = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

export function FeedbackSettings() {
  const { t } = useI18n();
  const [p, setP] = useState<FeedbackPrefs>(loadPrefs);
  const set = (patch: Partial<FeedbackPrefs>) => { const n = { ...p, ...patch }; setP(n); savePrefs(n); return n; };
  const row = 'flex min-h-11 items-center justify-between gap-3 text-sm';
  return (
    <Card className="space-y-2">
      <h2 className="font-bold">{t('feedback.title')}</h2>
      <label className={row}>{t('feedback.sound')}<input type="checkbox" className="size-5 accent-emerald-900" checked={p.sound} onChange={(e) => { const n = set({ sound: e.target.checked }); if (e.target.checked) cue('confirm', n); }} /></label>
      <label className={row}>{t('feedback.volume')}
        <input type="range" min={0} max={1} step={0.1} value={p.volume} disabled={!p.sound} aria-label={t('feedback.volume')}
          onChange={(e) => set({ volume: Number(e.target.value) })} onPointerUp={() => cue('tap', loadPrefs())} />
      </label>
      <label className={row}>{t('feedback.haptics')}{!hasHaptics && <span className="text-xs text-mute">{t('feedback.unsupported')}</span>}
        <input type="checkbox" className="size-5 accent-emerald-900" disabled={!hasHaptics} checked={p.haptics && hasHaptics} onChange={(e) => set({ haptics: e.target.checked })} /></label>
      <label className={row}>{t('feedback.motion')}<input type="checkbox" className="size-5 accent-emerald-900" checked={p.motion} onChange={(e) => set({ motion: e.target.checked })} /></label>
      <p className="text-xs text-mute">{t('feedback.hint')}</p>
    </Card>
  );
}
