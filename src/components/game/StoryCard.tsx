import { Share2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import type { Highlight } from '@/features/game';
import { Button, Card } from '@/components/ui/kit';

type T = ReturnType<typeof useI18n>['t'];

export function storyLine(h: Highlight, name: (id: string) => string, t: T): string {
  const names = (ids: string[]) => ids.map(name).join(' · ');
  switch (h.kind) {
    case 'winner': return t('story.winner', { names: names(h.playerIds) });
    case 'noWinner': return t('story.noWinner');
    case 'decisive': return t('story.decisive', { n: h.round });
    case 'accuracy': return t('story.accuracy', { names: names(h.playerIds), exact: h.exact, rounds: h.rounds });
    case 'firstElimination': return t('story.firstElim', { name: name(h.playerId), n: h.round });
    case 'closest': return t('story.closest', { a: name(h.playerIds[0]), b: name(h.playerIds[1]), gap: h.gap });
    case 'oneCard': return t('story.oneCard', { names: names(h.playerIds), count: h.count });
    case 'streak': return t('story.streak', { names: names(h.playerIds), n: h.length });
  }
}

/** Visual recap built from recorded data only. Sharing is text-only and user-triggered: no hidden data, no ids. */
export function StoryCard({ highlights, name, title }: { highlights: Highlight[]; name: (id: string) => string; title: string }) {
  const { t } = useI18n();
  if (highlights.length === 0) return null;
  const lines = highlights.map((h) => storyLine(h, name, t));
  const text = `${title}\n${lines.map((l) => `• ${l}`).join('\n')}`;
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title, text });
      else await navigator.clipboard.writeText(text);
    } catch { /* cancelled by the user */ }
  };
  return (
    <Card className="space-y-2" data-testid="story">
      <h2 className="font-bold">{t('story.title')}</h2>
      <ul className="space-y-1 text-sm">{lines.map((l, i) => <li key={i}>• {l}</li>)}</ul>
      <Button variant="outline" block onClick={share}><Share2 className="size-4" />{t('story.share')}</Button>
    </Card>
  );
}
