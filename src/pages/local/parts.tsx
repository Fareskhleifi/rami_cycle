import { Link } from 'react-router-dom';
import { ArrowLeft, EyeOff } from 'lucide-react';
import { useI18n, type TKey } from '@/lib/i18n';
import { Avatar, Button, Card } from '@/components/ui/kit';
import { nameOf, type LocalErrorCode, type LocalGame } from '@/features/local/engine';

/** Small building blocks shared by the local pages (no Supabase, no online providers). */
export function LocalHeader({ title, back, right }: { title: string; back?: string; right?: React.ReactNode }) {
  return (
    <header className="pt-safe sticky top-0 z-30 border-b border-line bg-[var(--color-ivory)]/95 backdrop-blur">
      <div className="flex min-h-14 items-center gap-2 px-4">
        {back && (back === '/' ? (
          <a href="/" aria-label="back" className="-ms-2 grid size-11 place-items-center rounded-full"><ArrowLeft className="size-5 rtl:rotate-180" /></a>
        ) : (
          <Link to={back} aria-label="back" className="-ms-2 grid size-11 place-items-center rounded-full"><ArrowLeft className="size-5 rtl:rotate-180" /></Link>
        ))}
        <h1 className="flex-1 truncate text-lg font-bold">{title}</h1>
        {right}
      </div>
    </header>
  );
}

/** Dark emphasis card. (The shared Card always paints a white .surface background, which hides white text.) */
export const DarkCard = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={`rounded-card border border-emerald-950 bg-emerald-950 p-4 text-white shadow-soft ${className ?? ''}`}>{children}</div>
);

/** Shown before the device changes hands. Names the next player and NOTHING else (no value, no selection). */
export function Handoff({ name, onContinue }: { name: string; onContinue: () => void }) {
  const { t } = useI18n();
  return (
    <Card className="space-y-4 py-8 text-center" data-testid="handoff">
      <EyeOff className="mx-auto size-9 text-mute" />
      <p className="text-xl font-bold">{t('local.handoff.pass', { name })}</p>
      <p className="text-sm text-mute">{t('local.handoff.hint')}</p>
      <Button block size="lg" onClick={onContinue}>{t('local.handoff.iam', { name })}</Button>
    </Card>
  );
}

export const errText = (t: ReturnType<typeof useI18n>['t'], code: LocalErrorCode) => t(`local.err.${code}` as TKey);

export const PlayerChip = ({ game, id }: { game: LocalGame; id: string }) => (
  <span className="flex items-center gap-2"><Avatar name={nameOf(game, id)} size={28} />{nameOf(game, id)}</span>
);
