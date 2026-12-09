import { useState } from 'react';
import { Pencil, Plus, RefreshCw } from 'lucide-react';
import { useAction, useApp, useMembers, usePlayers } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { api } from '@/services/api';
import { Avatar, Badge, Button, Card, Field, Input, Sheet, Skeleton } from '@/components/ui/kit';
import { PageHeader, ConnectionBadge } from '@/components/layout/AppShell';
import { QueryErrorState } from '@/components/layout/QueryState';
import { InviteBlock } from '@/pages/Onboarding';
import type { DbPlayer } from '@/types/db';
import { cn } from '@/lib/utils';

export const AVATARS = ['♠️', '♥️', '♦️', '♣️', '🦊', '🐻', '🦁', '🐼', '🐯', '🦉', '🐙', '🦄', '🐲', '🌵', '🍀', '⭐'];

export default function Group() {
  const { t } = useI18n();
  const { me, isHost, online } = useApp();
  const players = usePlayers(me?.group.id);
  const members = useMembers(me?.group.id);
  const { run, busy } = useAction();
  const [editing, setEditing] = useState<DbPlayer | 'new' | null>(null);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState(AVATARS[0]);
  const [invite, setInvite] = useState<string | null>(null);
  if (!me) return null;

  const open = (p: DbPlayer | 'new') => {
    setEditing(p);
    setName(p === 'new' ? '' : p.display_name);
    setAvatar(p === 'new' ? AVATARS[0] : p.avatar);
  };
  const save = async () => {
    const ok = await run(() => (editing === 'new' ? api.addPlayer(me.group.id, name, avatar) : api.updatePlayer((editing as DbPlayer).id, { display_name: name.trim(), avatar })));
    if (ok) setEditing(null);
  };
  const nameTaken = players.data?.some((p) => p.display_name.trim().toLowerCase() === name.trim().toLowerCase() && (editing === 'new' || p.id !== (editing as DbPlayer)?.id));

  return (
    <>
      <PageHeader title={t('nav.group')} right={<ConnectionBadge />} />
      <div className="space-y-4 px-4 py-4">
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">{t('home.players')}</h2>
            {isHost && <Button size="sm" variant="outline" disabled={!online} onClick={() => open('new')}><Plus className="size-4" />{t('group.addPlayer')}</Button>}
          </div>
          {players.isError && !players.data ? <QueryErrorState error={players.error} onRetry={() => players.refetch()} /> : players.isLoading ? <Skeleton className="h-40" /> : players.data?.map((p) => {
            const member = members.data?.find((m) => m.player_id === p.id);
            const canEdit = isHost || p.id === me.player.id;
            return (
              <Card key={p.id} className="flex items-center gap-3 p-3">
                <Avatar name={p.display_name} avatar={p.avatar} />
                <div className="flex-1"><p className="font-semibold">{p.display_name}</p></div>
                {member?.role === 'host' && <Badge tone="gold">{t('role.host')}</Badge>}
                {!member && <Badge>{t('group.noDevice')}</Badge>}
                {canEdit && <button aria-label={t('common.edit')} className="grid size-11 place-items-center" onClick={() => open(p)}><Pencil className="size-4" /></button>}
              </Card>
            );
          })}
        </section>

        {isHost && (
          <Card className="space-y-3 text-center">
            <h2 className="font-bold">{t('group.invite')}</h2>
            <p className="text-sm text-mute">{t('group.invite.hint')}</p>
            {invite ? <InviteBlock code={invite} /> : (
              <Button block variant="outline" loading={busy} disabled={!online} onClick={async () => { const c = await run(() => api.regenerateInvite(me.group.id)); if (c) setInvite(c); }}>
                <RefreshCw className="size-4" />{t('group.generate')}
              </Button>
            )}
          </Card>
        )}
      </div>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? t('group.addPlayer') : t('common.edit')}>
        <div className="space-y-4">
          <Field label={t('onb.yourName')} error={nameTaken ? t('err.name_taken') : undefined}>
            <Input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div>
            <p className="mb-2 text-sm font-medium">{t('group.avatar')}</p>
            <div className="grid grid-cols-8 gap-1.5">
              {AVATARS.map((a) => (
                <button key={a} aria-label={a} onClick={() => setAvatar(a)} className={cn('grid min-h-11 place-items-center rounded-xl border text-xl', avatar === a ? 'border-emerald-950 bg-emerald-950/10' : 'border-line')}>{a}</button>
              ))}
            </div>
          </div>
          <Button block size="lg" loading={busy} disabled={!name.trim() || !!nameTaken || !online} onClick={save}>{t('common.save')}</Button>
        </div>
      </Sheet>
    </>
  );
}
