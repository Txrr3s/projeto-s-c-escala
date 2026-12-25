import React from 'react';
import { Dialog, Select } from '@base-ui/react';
import { clsx } from 'clsx';
import { cva } from 'class-variance-authority';
import NumberFlow from '@number-flow/react';
import { useDialogoStore } from '../store';

// Ícone do sprite Phosphor existente (/icons.svg#ph-nome).
export function Icon({ nome, className }) {
  return (
    <svg className={clsx('ic', className)} aria-hidden="true">
      <use href={`/icons.svg${nome.startsWith('#') ? nome : `#ph-${nome}`}`} />
    </svg>
  );
}

// ---------------- Button (cva) ----------------
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
  {
    variants: {
      variant: {
        default: 'border-border bg-card text-foreground shadow-sm hover:bg-accent hover:text-accent-foreground',
        primary: 'bg-primary text-primary-foreground shadow-sm hover:opacity-90',
        danger: 'bg-destructive text-white shadow-sm hover:opacity-90',
        dangerOutline: 'border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
      },
      size: {
        default: 'h-11 px-3.5 sm:h-9.5',
        sm: 'h-8 px-2.5 text-[13px]',
        lg: 'h-11 px-5 text-[15px]',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export function Button({ className, variant, size, ...props }) {
  return <button type="button" className={clsx(buttonVariants({ variant, size }), className)} {...props} />;
}

// ---------------- Badge (cva) ----------------
const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-border bg-muted text-muted-foreground',
        blue: 'border-brand-blue/30 bg-brand-blue-soft text-brand-blue',
        purple: 'border-brand-purple/30 bg-brand-purple-soft text-brand-purple',
        green: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
        amber: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
        red: 'border-destructive/30 bg-destructive/10 text-destructive',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export function Badge({ className, variant, ...props }) {
  return <span className={clsx(badgeVariants({ variant }), className)} {...props} />;
}

// ---------------- Cartões / campos ----------------
export function Card({ className, children }) {
  return (
    <section className={clsx('rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5', className)}>
      {children}
    </section>
  );
}

export function SectionTitle({ children, className }) {
  return <h2 className={clsx('mb-4 text-xl font-bold tracking-tight', className)}>{children}</h2>;
}

// Título de página com subtítulo explicativo (padrão visual das abas)
export function PageHeader({ titulo, subtitulo }) {
  return (
    <div>
      <SectionTitle className="mb-0.5">{titulo}</SectionTitle>
      {subtitulo ? <p className="mb-4 text-sm text-muted-foreground">{subtitulo}</p> : null}
    </div>
  );
}

export const inputClass =
  'h-11 w-full rounded-lg border border-input bg-background px-3 text-base shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 sm:h-9.5 sm:text-sm';

export function Field({ label, children, className, title }) {
  return (
    <label className={clsx('flex w-full min-w-0 flex-col gap-1 text-[13px] font-medium text-muted-foreground sm:w-auto sm:min-w-36', className)} title={title}>
      {label}
      {children}
    </label>
  );
}

// ---------------- Select do Base UI ----------------
// options: [{ value, label, disabled }] — value '' é o "vazio" (usa sentinela porque
// o Base UI não aceita item com value vazio de forma confiável).
const VAZIO = '__vazio__';

export function Seletor({ value, onChange, options, placeholder = 'Selecione…', disabled, className, triggerClassName, id }) {
  const valor = value === '' || value === null || value === undefined ? VAZIO : String(value);
  const normalizar = (v) => (v === '' || v === null || v === undefined ? VAZIO : String(v));
  // Sem opção "vazia" na lista, valor vazio = nenhuma seleção → o placeholder aparece.
  const semSelecao = valor === VAZIO && !options.some((op) => op.value === '' || op.value === null || op.value === undefined);
  return (
    <Select.Root
      value={semSelecao ? null : valor}
      onValueChange={(v) => onChange?.(v === VAZIO ? '' : v)}
      disabled={disabled}
      items={options.map((op) => ({ value: normalizar(op.value), label: op.label }))}
    >
      <Select.Trigger
        id={id}
        className={clsx(
          'flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-base shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50 data-popup-open:ring-2 data-popup-open:ring-ring/60 sm:h-9.5 sm:text-sm',
          className,
          triggerClassName,
        )}
      >
        <Select.Value placeholder={placeholder} className="truncate data-placeholder:text-muted-foreground" />
        <Select.Icon className="shrink-0 text-muted-foreground">
          <Icon nome="caret-down" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <Select.Popup className="max-h-72 min-w-(--anchor-width) overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg outline-none">
            <Select.List>
              {options.map((op) => (
                <Select.Item
                  key={`${op.value || VAZIO}-${op.label}`}
                  value={normalizar(op.value)}
                  disabled={op.disabled}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:cursor-not-allowed data-disabled:opacity-45"
                >
                  <Select.ItemText className="truncate">{op.label}</Select.ItemText>
                  <Select.ItemIndicator className="text-primary">
                    <Icon nome="check" />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

// ---------------- Dialog do Base UI ----------------
export function Janela({ open, onOpenChange, titulo, descricao, children, footer, largura = 'max-w-lg', perigo = false }) {
  return (
    <Dialog.Root open={open} onOpenChange={(v) => onOpenChange?.(v)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 pt-[6vh] max-sm:p-0">
          <Dialog.Popup
            className={clsx(
              'w-full rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl outline-none transition-all duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 max-sm:min-h-full max-sm:rounded-none max-sm:border-0',
              largura,
              perigo && 'border-destructive/40',
            )}
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <Dialog.Title className={clsx('text-base font-semibold', perigo && 'text-destructive')}>{titulo}</Dialog.Title>
              <Dialog.Close
                aria-label="Fechar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <Icon nome="x" />
              </Dialog.Close>
            </div>
            {descricao ? <Dialog.Description className="px-5 pt-3 text-sm text-muted-foreground">{descricao}</Dialog.Description> : null}
            <div className="max-h-[70vh] overflow-y-auto px-5 py-4 max-sm:max-h-none max-sm:overflow-visible">{children}</div>
            {footer ? <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-4">{footer}</div> : null}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ---------------- Host dos diálogos imperativos (confirmar/pedirValor) ----------------
export function DialogosHost() {
  const confirmacao = useDialogoStore((s) => s.confirmacao);
  const prompt = useDialogoStore((s) => s.prompt);
  const fecharConfirmacao = useDialogoStore((s) => s.fecharConfirmacao);
  const fecharPrompt = useDialogoStore((s) => s.fecharPrompt);
  const [textoPrompt, setTextoPrompt] = React.useState('');

  React.useEffect(() => {
    if (prompt) setTextoPrompt(prompt.valorInicial ?? '');
  }, [prompt]);

  return (
    <>
      <Janela
        open={!!confirmacao}
        onOpenChange={(v) => { if (!v) fecharConfirmacao(false); }}
        titulo={confirmacao?.titulo || ''}
        perigo={confirmacao?.perigo}
        footer={
          <>
            <Button onClick={() => fecharConfirmacao(false)}>Cancelar</Button>
            <Button variant={confirmacao?.perigo ? 'danger' : 'primary'} onClick={() => fecharConfirmacao(true)}>
              {confirmacao?.textoConfirmar || 'Confirmar'}
            </Button>
          </>
        }
      >
        <div className="text-sm leading-relaxed">{confirmacao?.mensagem}</div>
      </Janela>

      <Janela
        open={!!prompt}
        onOpenChange={(v) => { if (!v) fecharPrompt(null); }}
        titulo={prompt?.titulo || ''}
        footer={
          <>
            <Button onClick={() => fecharPrompt(null)}>Cancelar</Button>
            <Button variant="primary" onClick={() => fecharPrompt(textoPrompt)}>OK</Button>
          </>
        }
      >
        {prompt?.mensagem ? <div className="mb-3 text-sm leading-relaxed">{prompt.mensagem}</div> : null}
        <input
          autoFocus
          className={inputClass}
          value={textoPrompt}
          onChange={(e) => setTextoPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') fecharPrompt(textoPrompt); }}
        />
      </Janela>
    </>
  );
}

// ---------------- KPI com NumberFlow ----------------
export function Kpi({ rotulo, valor, formato, cor, sufixo, icone }) {
  const ehNumero = typeof valor === 'number';
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{rotulo}</div>
        {icone ? (
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Icon nome={icone} />
          </span>
        ) : null}
      </div>
      <div className="mt-1 text-xl font-bold tracking-tight tabular-nums sm:text-2xl" style={cor ? { color: cor } : undefined}>
        {ehNumero ? (
          <NumberFlow value={valor} locales="pt-BR" format={formato} />
        ) : (
          valor
        )}
        {sufixo || null}
      </div>
    </div>
  );
}

export const formatoMoeda = { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 };
