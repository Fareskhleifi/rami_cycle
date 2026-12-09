import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, ArchiveRestore, LogOut, Pencil, UserMinus } from 'lucide-react';
import { useAction, useApp } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { api } from '@/services/api';
import type { DbGame, DbPlayer } from '@/types/db';
import { Button, Card, Confirm, Field, Input, Sheet } from '@/components/ui/kit';

/** Quit the game: lobby = removed, in progress (rules v2) = withdrawal. The host cannot leave (host transfer is an open decision). */
export function LeaveButton({ game }: { game: DbGame }) {
  const { t } = useI18n();
  const { me, isHost, online } = useApp();
  const { run, busy } = useAction();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const mine = game.game_players.find((p) => p.player_id === me?.player.id);
  if (isHost || !mine || mine.withdrawn || (mine.eliminated_round ?? null) !== null) return null;
  const live = game.status === 'in_progress';
  return (
    <>
      <Button block variant="ghost" disabled={!online || busy} onClick={() => setOpen(true)}><LogOut className="size-4" />{t('leave.button')}</Button>
      <Confirm open={open} danger title={t('leave.button')} body={t(live ? 'leave.body.live' : 'leave.body.lobby')} confirmLabel={t('leave.confirm')} cancelLabel={t('common.cancel')}
        onConfirm={async () => { const r = await run(() => api.leaveGame(game.id)); setOpen(false); if (r !== undefined) nav('/'); }} onClose={() => setOpen(false)} />
    </>
  );
}

/** Archive = hide from the lists. Never a delete. Host only, closed games only. */
export function ArchiveButton({ game }: { game: DbGame }) {
  const { t } = useI18n();
  const { isHost, online } = useApp();
  const { run, busy } = useAction();
  if (!isHost) return null;
  const archived = !!game.archived_at;
  return (
    <Button block variant="outline" loading={busy} disabled={!online}
      onClick={() => run(() => (archived ? api.unarchiveGame(game.id) : api.archiveGame(game.id)), t(archived ? 'archive.restored' : 'archive.done'))}>
      {archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}{t(archived ? 'archive.restore' : 'archive.button')}
    </Button>
  );
}

/** Lobby only (D12): name, target and number of winners. Everything is frozen once the game starts (the server enforces it). */
export function LobbyEditor({ game }: { game: DbGame }) {
  const { t } = useI18n();
  const { online } = useApp();
  const { run, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(game.name ?? '');
  const [target, setTarget] = useState(String(game.target_score));
  const [required, setRequired] = useState(String(game.required_winners));
  if (!open) return <Button block variant="outline" onClick={() => setOpen(true)}><Pencil className="size-4" />{t('lobby.edit')}</Button>;
  const ok = Number(target) >= 1 && Number(required) >= 1;
  return (
    <Card className="space-y-3">
      <Field label={t('newgame.name')}><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('settings.target')}><Input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label={t('settings.required')}><Input inputMode="numeric" value={required} onChange={(e) => setRequired(e.target.value.replace(/\D/g, ''))} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
        <Button loading={busy} disabled={!ok || !online}
          onClick={async () => { const r = await run(() => api.updateGameSettings(game.id, { name, target: Number(target), required: Number(required), sequence: game.sequence_config, mode: game.mode }), t('lobby.edit.saved')); if (r !== undefined) setOpen(false); }}>
          {t('common.save')}
        </Button>
      </div>
    </Card>
  );
}

/** Host removes a seat from the lobby (never their own). */
export function RemoveSeatButton({ game, player }: { game: DbGame; player: DbPlayer }) {
  const { t } = useI18n();
  const { me, online } = useApp();
  const { run, busy } = useAction();
  if (player.id === me?.player.id) return null;
  return (
    <button type="button" aria-label={t('lobby.remove', { name: player.display_name })} disabled={!online || busy}
      className="grid size-9 place-items-center rounded-lg text-mute hover:text-bad" onClick={() => run(() => api.lobbyRemovePlayer(game.id, player.id))}>
      <UserMinus className="size-4" />
    </button>
  );
}

/** Host stops a game in progress (D10): status becomes "abandoned", rounds already played are kept, an optional reason is audited. */
export function AbandonButton({ game }: { game: DbGame }) {
  const { t } = useI18n();
  const { isHost, online } = useApp();
  const { run, busy } = useAction();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!isHost) return null;
  return (
    <>
      <Button block variant="ghost" disabled={!online || busy} onClick={() => setOpen(true)}>{t('game.abandon')}</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('game.abandon')}>
        <p className="mb-3 text-sm text-mute">{t('game.abandon.body')}</p>
        <Field label={t('abandon.reason')}><Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Button variant="outline" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} onClick={async () => { const r = await run(() => api.abandonGame(game.id, reason.trim() || undefined)); setOpen(false); if (r !== undefined) nav('/'); }}>{t('game.abandon')}</Button>
        </div>
      </Sheet>
    </>
  );
}
