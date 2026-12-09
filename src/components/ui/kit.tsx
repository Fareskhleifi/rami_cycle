import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

const button = cva(
  'inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        primary: 'bg-emerald-950 text-white shadow-soft hover:bg-emerald-900',
        gold: 'bg-gold text-emerald-950 shadow-soft',
        outline: 'border border-line bg-[var(--color-surface)] text-ink',
        ghost: 'text-ink hover:bg-black/5',
        danger: 'bg-bad text-white',
      },
      size: { md: '', lg: 'min-h-14 text-base', sm: 'min-h-11 px-3 text-sm' },
      block: { true: 'w-full', false: '' },
    },
    defaultVariants: { variant: 'primary', size: 'md', block: false },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  loading?: boolean;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, block, loading, children, disabled, ...p }, ref) => (
    <button ref={ref} className={cn(button({ variant, size, block }), className)} disabled={disabled || loading} {...p}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  ),
);

export const Card = ({ className, children, ...p }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('surface rounded-card border border-line p-4 shadow-soft', className)} {...p}>
    {children}
  </div>
);

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input
    ref={ref}
    className={cn(
      'surface min-h-11 w-full rounded-xl border border-line px-3 text-base text-ink outline-none placeholder:text-mute focus:border-emerald-900 focus:ring-2 focus:ring-emerald-900/20',
      className,
    )}
    {...p}
  />
));

export const Field = ({ label, error, children, hint }: { label: string; error?: string; hint?: string; children: ReactNode }) => (
  <label className="block space-y-1.5">
    <span className="text-sm font-medium">{label}</span>
    {children}
    {hint && !error && <span className="block text-xs text-mute">{hint}</span>}
    {error && <span className="block text-xs text-bad">{error}</span>}
  </label>
);

export const Badge = ({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'bad' | 'gold'; children: ReactNode }) => (
  <span
    className={cn(
      'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
      tone === 'neutral' && 'bg-black/5 text-mute',
      tone === 'ok' && 'bg-ok/15 text-ok',
      tone === 'bad' && 'bg-bad/15 text-bad',
      tone === 'gold' && 'bg-gold/30 text-[var(--color-badge-gold-ink)]',
    )}
  >
    {children}
  </span>
);

export const Skeleton = ({ className }: { className?: string }) => <div className={cn('skeleton rounded-xl', className)} />;

export const Avatar = ({ name, avatar, size = 40 }: { name: string; avatar?: string | null; size?: number }) => {
  const emoji = avatar && [...avatar].length <= 2 && !/^[a-z]+$/i.test(avatar) ? avatar : null;
  return (
    <span
      style={{ width: size, height: size, fontSize: size * 0.45 }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-emerald-950 font-semibold text-gold"
    >
      {emoji ?? name.slice(0, 1).toUpperCase()}
    </span>
  );
};

export const Empty = ({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 py-10 text-center">
    <p className="font-semibold">{title}</p>
    {hint && <p className="max-w-xs text-sm text-mute">{hint}</p>}
    {action}
  </div>
);

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose} role="dialog" aria-modal>
      <div className="surface pb-safe max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-3xl p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button aria-label="close" onClick={onClose} className="grid size-11 place-items-center rounded-full">
            <X className="size-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Confirm({
  open, title, body, confirmLabel, cancelLabel, onConfirm, onClose, danger,
}: {
  open: boolean; title: string; body?: string; confirmLabel: string; cancelLabel: string;
  onConfirm: () => void; onClose: () => void; danger?: boolean;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {body && <p className="mb-4 text-sm text-mute">{body}</p>}
      <div className="grid grid-cols-2 gap-3">
        <Button variant="outline" onClick={onClose}>{cancelLabel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</Button>
      </div>
    </Sheet>
  );
}
