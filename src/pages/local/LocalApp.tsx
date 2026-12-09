import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { History, Play, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { Badge, Button, Card, Confirm, Empty } from '@/components/ui/kit';
import { currentRound, type LocalGame } from '@/features/local/engine';
import { loadHistory } from '@/features/local/storage';
import { localStorageHandle, useLocalGame } from './useLocalGame';
import { DarkCard, LocalHeader } from './parts';
import LocalNew from './LocalNew';
import LocalPlay from './LocalPlay';
import { LocalHistoryDetail, LocalHistoryList } from './LocalHistory';
import { fmtDate } from '@/lib/utils';
import { FeedbackSettings } from '@/components/ui/FeedbackSettings';
import { LocalHelp } from '@/pages/Help';

/**
 * Pass-and-play mode: everything under /local runs on this device only. It deliberately does NOT use the online
 * providers (no Supabase client, no anonymous sign-in, no Realtime), so it also works offline and without .env.
 */
export default function LocalApp() {
  return (
    <div className="mx-auto min-h-dvh max-w-xl">
      <Routes>
        <Route path="/local" element={<LocalHome />} />
        <Route path="/local/new" element={<LocalNew />} />
        <Route path="/local/game" element={<LocalPlay />} />
        <Route path="/local/help" element={<LocalHelp />} />
        <Route path="/local/history" element={<LocalHistoryList />} />
        <Route path="/local/history/:id" element={<LocalHistoryDetail />} />
        <Route path="*" element={<Navigate to="/local" replace />} />
      </Routes>
    </div>
  );
}

function LocalHome() {
  const { t } = useI18n();
  const { game, problem, discard } = useLocalGame();
  const [confirm, setConfirm] = useState(false);
  const history = loadHistory(localStorageHandle);
  return (
    <>
      <LocalHeader title={t('local.title')} back="/" />
      <div className="space-y-4 px-4 py-4">
        <Card className="flex gap-3 border-emerald-900/30 bg-emerald-950/5 text-sm">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-900" />
          <p>{t('local.intro')}</p>
        </Card>

        {problem !== 'none' && (
          <Card className="border-bad/40 text-sm text-bad">{t(problem === 'outdated' ? 'local.problem.outdated' : 'local.problem.corrupt')}</Card>
        )}

        {game ? <ResumeCard game={game} onDiscard={() => setConfirm(true)} /> : (
          <Link to="/local/new"><Button block size="lg"><Plus className="size-5" />{t('local.new')}</Button></Link>
        )}

        <Link to="/local/help" className="mt-3 block"><Button block variant="outline">{t('help.title')}</Button></Link>

        <FeedbackSettings />

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">{t('local.history')}</h2>
            {history.length > 0 && <Link to="/local/history" className="text-sm font-semibold text-emerald-900">{t('local.seeAll')}</Link>}
          </div>
          {history.length === 0 ? <Card><Empty title={t('local.history.empty')} /></Card> : history.slice(0, 3).map((g) => (
            <Link key={g.id} to={`/local/history/${g.id}`}>
              <Card className="mb-2 flex items-center gap-3 p-3">
                <History className="size-5 text-gold" />
                <div className="flex-1"><p className="font-semibold">{g.name || t('game.untitled')}</p><p className="text-xs text-mute">{fmtDate(g.finishedAt)}</p></div>
              </Card>
            </Link>
          ))}
        </section>
      </div>
      <Confirm open={confirm} danger title={t('local.discard')} body={t('local.discard.body')} confirmLabel={t('local.discard')} cancelLabel={t('common.cancel')}
        onConfirm={discard} onClose={() => setConfirm(false)} />
    </>
  );
}

function ResumeCard({ game, onDiscard }: { game: LocalGame; onDiscard: () => void }) {
  const { t } = useI18n();
  const r = currentRound(game);
  return (
    <DarkCard className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-gold">{t('local.inProgress')}</p>
      <p className="text-xl font-bold">{game.name || t('game.untitled')}</p>
      <div className="flex flex-wrap gap-2">
        <Badge tone="gold">{t('round.title', { n: r.number })}</Badge>
        <Badge>{game.players.map((p) => p.name).join(' · ')}</Badge>
      </div>
      <Link to="/local/game"><Button variant="gold" block size="lg"><Play className="size-5" />{t('local.resume')}</Button></Link>
      <Button variant="ghost" block className="text-white" onClick={onDiscard}><Trash2 className="size-4" />{t('local.discard')}</Button>
    </DarkCard>
  );
}
