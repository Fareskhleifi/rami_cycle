import { LogOut } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import type { DbGamePlayer } from '@/types/db';
import { isEliminated, isWithdrawn } from '@/services/adapters';
import { Badge } from '@/components/ui/kit';

/** "A quitté" (grey, with an icon) is never shown as "Éliminé" (red): the text and the icon carry the difference, not only the colour. */
export function PlayerStatusBadge({ player }: { player: DbGamePlayer }) {
  const { t } = useI18n();
  if (isWithdrawn(player)) return <span data-status="withdrawn"><Badge><LogOut className="me-1 inline size-3" aria-hidden />{t('game.withdrawn')}</Badge></span>;
  if (isEliminated(player)) return <span data-status="eliminated"><Badge tone="bad">{t('game.eliminatedIn', { n: player.eliminated_round ?? 0 })}</Badge></span>;
  return null;
}
