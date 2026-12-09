import { Link } from 'react-router-dom';
import { AlertTriangle, SearchX } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { Button, Card } from '@/components/ui/kit';

/** A query for one row that matched nothing (deleted, wrong id, or hidden by RLS) — not a connectivity problem. */
export const isNotFoundError = (e: unknown): boolean => {
  const m = e instanceof Error ? e.message : String(e ?? '');
  return /no\) rows|PGRST116|not.?found/i.test(m);
};

/**
 * Shown when a page's data could not be loaded (and there is no cached copy to keep showing).
 * Replaces the endless loading skeleton: tells the player what happened and offers a way out.
 */
export function QueryErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const missing = isNotFoundError(error);
  const Icon = missing ? SearchX : AlertTriangle;
  return (
    <Card role="alert" className="m-4 space-y-3 py-8 text-center">
      <Icon className="mx-auto size-9 text-mute" />
      <p className="text-lg font-bold">{t(missing ? 'state.notFound.title' : 'state.error.title')}</p>
      <p className="text-sm text-mute">{t(missing ? 'state.notFound.body' : 'state.error.body')}</p>
      <div className="flex flex-col gap-2">
        {!missing && onRetry && <Button block onClick={onRetry}>{t('state.retry')}</Button>}
        <Link to="/"><Button block variant="outline">{t('state.back')}</Button></Link>
      </div>
    </Card>
  );
}
