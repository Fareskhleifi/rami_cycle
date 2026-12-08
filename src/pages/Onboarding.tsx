import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { Copy, KeyRound, PlusCircle, UserPlus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/services/api';
import { useAction, useApp } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { Avatar, Button, Card, Field, Input } from '@/components/ui/kit';
import { Toasts } from '@/components/layout/AppShell';
import { cn } from '@/lib/utils';

type Tab = 'create' | 'join' | 'restore';

export default function Onboarding() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get('code') ? 'join' : 'create');
  const tabs: { id: Tab; icon: typeof PlusCircle; label: string }[] = [
    { id: 'create', icon: PlusCircle, label: t('onb.create') },
    { id: 'join', icon: UserPlus, label: t('onb.join') },
    { id: 'restore', icon: KeyRound, label: t('onb.restore') },
  ];
  return (
    <div className="mx-auto min-h-dvh max-w-xl px-5 pb-10 pt-safe">
      <Toasts />
      <div className="py-10 text-center">
        <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-emerald-950 font-serif text-3xl font-bold text-gold">R</div>
        <h1 className="text-3xl font-bold">Rami Circle</h1>
        <p className="mt-1 text-mute">{t('app.tagline')}</p>
      </div>
      <div role="tablist" className="mb-4 grid grid-cols-3 gap-2">
        {tabs.map(({ id, icon: Icon, label }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={cn('flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border text-xs font-semibold', tab === id ? 'border-emerald-950 bg-emerald-950 text-white' : 'border-line surface')}>
            <Icon className="size-5" />{label}
          </button>
        ))}
      </div>
      <a href="/local" className="mb-4 block rounded-xl border border-line bg-[var(--color-surface)] p-3 text-center text-sm font-semibold text-emerald-900">{t('local.enter')}</a>
      {tab === 'create' ? <CreateGroup /> : <JoinGroup key={tab} restore={tab === 'restore'} initialCode={params.get('code') ?? ''} />}
    </div>
  );
}

const createSchema = z.object({ group: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(30) });

function CreateGroup() {
  const { t } = useI18n();
  const { run, busy } = useAction();
  const qc = useQueryClient();
  const [invite, setInvite] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(createSchema) });

  if (invite)
    return (
      <Card className="space-y-4 text-center">
        <h2 className="text-lg font-bold">{t('onb.created')}</h2>
        <p className="text-sm text-mute">{t('onb.created.hint')}</p>
        <InviteBlock code={invite} />
        <Button block size="lg" onClick={() => qc.invalidateQueries({ queryKey: ['me'] })}>{t('common.continue')}</Button>
      </Card>
    );
  return (
    <form className="space-y-4" onSubmit={handleSubmit(async (v) => {
      const r = await run(() => api.createGroup(v.group, v.name));
      if (r) setInvite(r.invite_code);
    })}>
      <Field label={t('onb.groupName')} error={errors.group && t('err.name_required')}><Input {...register('group')} placeholder="Les Amis" /></Field>
      <Field label={t('onb.yourName')} error={errors.name && t('err.name_required')}><Input {...register('name')} autoComplete="nickname" /></Field>
      <Button block size="lg" loading={busy} type="submit">{t('onb.create')}</Button>
    </form>
  );
}

export function InviteBlock({ code }: { code: string }) {
  const { t } = useI18n();
  const { toast } = useApp();
  const link = `${location.origin}/join?code=${code}`;
  return (
    <div className="space-y-3">
      <div className="mx-auto w-fit rounded-xl bg-white p-3"><QRCodeSVG value={link} size={150} /></div>
      <p className="font-mono text-3xl font-bold tracking-[0.25em]">{code}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(code); toast(t('common.copied')); }}><Copy className="size-4" />{t('group.copyCode')}</Button>
        <Button variant="outline" size="sm" onClick={async () => {
          if (navigator.share) await navigator.share({ title: 'Rami Circle', url: link }).catch(() => undefined);
          else { await navigator.clipboard.writeText(link); toast(t('common.copied')); }
        }}>{t('group.shareLink')}</Button>
      </div>
    </div>
  );
}

const codeSchema = z.object({ code: z.string().trim().min(4) });

function JoinGroup({ restore, initialCode }: { restore: boolean; initialCode: string }) {
  const { t } = useI18n();
  const { run, busy } = useAction();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof api.previewGroup>> | null>(null);
  const [newName, setNewName] = useState('');
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: initialCode } });

  const join = async (playerId: string | null) => {
    const r = await run(() => api.joinGroup(code, playerId, playerId ? null : newName));
    if (r) { await qc.invalidateQueries({ queryKey: ['me'] }); nav('/'); }
  };

  if (!preview)
    return (
      <form className="space-y-4" onSubmit={handleSubmit(async (v) => {
        const p = await run(() => api.previewGroup(v.code));
        if (p) { setCode(v.code); setPreview(p); }
      })}>
        <p className="text-sm text-mute">{restore ? t('onb.restore.hint') : t('onb.join.hint')}</p>
        <Field label={t('onb.code')} error={errors.code && t('err.invalid_code')}>
          <Input {...register('code')} className="text-center font-mono text-xl uppercase tracking-widest" autoCapitalize="characters" autoComplete="off" />
        </Field>
        <Button block size="lg" loading={busy} type="submit">{t('common.continue')}</Button>
      </form>
    );

  const list = restore ? preview.players : preview.players.filter((p) => !p.claimed);
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold">{preview.group_name}</h2>
      <p className="text-sm text-mute">{restore ? t('onb.restore.pick') : t('onb.join.pick')}</p>
      <div className="space-y-2">
        {list.map((p) => (
          <button key={p.id} disabled={busy} onClick={() => join(p.id)} className="surface flex min-h-14 w-full items-center gap-3 rounded-xl border border-line px-3 text-start">
            <Avatar name={p.display_name} avatar={p.avatar} />
            <span className="flex-1 font-semibold">{p.display_name}</span>
            <span className="text-xs text-mute">{t('onb.thisIsMe')}</span>
          </button>
        ))}
      </div>
      {!restore && (
        <Card className="space-y-3">
          <Field label={t('onb.newPlayer')}><Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={30} /></Field>
          <Button block loading={busy} disabled={!newName.trim()} onClick={() => join(null)}>{t('onb.join')}</Button>
        </Card>
      )}
    </div>
  );
}
