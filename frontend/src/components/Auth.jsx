import React from 'react';
import { toast } from 'sonner';
import { useStore } from '../store';
import { apiPost, fmtBR } from '../lib/util';
import { Button, Janela, Field, Icon, inputClass } from './ui';

// Tela cheia de login (gate). Avisa via erroLogin quando a sessão expira no meio do uso.
export function LoginOverlay() {
  const usuario = useStore((s) => s.usuario);
  const erroLogin = useStore((s) => s.erroLogin);
  const setUsuario = useStore((s) => s.setUsuario);
  const [modoPedido, setModoPedido] = React.useState(false);
  const [erro, setErro] = React.useState('');
  const [ocupado, setOcupado] = React.useState(false);
  const [form, setForm] = React.useState({ nome: '', email: '', senha: '' });

  React.useEffect(() => {
    if (erroLogin) setErro(erroLogin);
  }, [erroLogin]);

  if (usuario) return null;

  const mudar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }));

  async function entrar(e) {
    e.preventDefault();
    setOcupado(true);
    setErro('');
    try {
      const eu = await apiPost('/api/auth/login', { email: form.email.trim(), senha: form.senha });
      setForm((f) => ({ ...f, senha: '' }));
      setUsuario(eu, { boasVindas: !!eu.primeiraAcesso });
      toast.success(`Bem-vindo(a), ${eu.nome}!`);
    } catch (err) {
      setErro(err.message);
    } finally {
      setOcupado(false);
    }
  }

  async function pedirAcesso(e) {
    e.preventDefault();
    setOcupado(true);
    setErro('');
    try {
      await apiPost('/api/auth/pedido', { nome: form.nome.trim(), email: form.email.trim(), senha: form.senha });
      setModoPedido(false);
      setForm((f) => ({ ...f, senha: '' }));
      toast.success('Pedido enviado! Aguarde a aprovação de um usuário já cadastrado.');
    } catch (err) {
      setErro(err.message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center overflow-y-auto bg-background p-4"
      style={{
        backgroundImage:
          'radial-gradient(60% 50% at 15% 0%, color-mix(in oklab, var(--primary) 16%, transparent) 0%, transparent 70%), radial-gradient(55% 45% at 90% 100%, color-mix(in oklab, var(--chart-2) 14%, transparent) 0%, transparent 70%)',
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-xl font-bold text-primary-foreground shadow-sm">S</div>
          <div>
            <strong className="block leading-tight">Projeto S.C</strong>
            <span className="text-xs text-muted-foreground">Agenda de profissionais · turnos 12h</span>
          </div>
        </div>

        {!modoPedido ? (
          <form onSubmit={entrar} className="flex flex-col gap-3">
            <h3 className="font-semibold">Entrar</h3>
            <Field label="E-mail">
              <input autoFocus required type="email" autoComplete="username" placeholder="seu@email" className={inputClass} value={form.email} onChange={mudar('email')} />
            </Field>
            <Field label="Senha">
              <input required type="password" autoComplete="current-password" placeholder="••••••" className={inputClass} value={form.senha} onChange={mudar('senha')} />
            </Field>
            {erro ? <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p> : null}
            <Button type="submit" variant="primary" className="w-full" disabled={ocupado}>
              {ocupado ? 'Entrando…' : 'Entrar'}
            </Button>
          </form>
        ) : (
          <form onSubmit={pedirAcesso} className="flex flex-col gap-3">
            <h3 className="font-semibold">Pedir acesso</h3>
            <p className="text-sm text-muted-foreground">
              Novas contas precisam ser aprovadas por alguém já cadastrado. Seu pedido chega para quem estiver logado.
            </p>
            <Field label="Nome">
              <input required maxLength={120} placeholder="Seu nome" className={inputClass} value={form.nome} onChange={mudar('nome')} />
            </Field>
            <Field label="E-mail">
              <input required type="email" placeholder="seu@email" className={inputClass} value={form.email} onChange={mudar('email')} />
            </Field>
            <Field label="Senha">
              <input required type="password" minLength={4} placeholder="mínimo 4 caracteres" className={inputClass} value={form.senha} onChange={mudar('senha')} />
            </Field>
            {erro ? <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p> : null}
            <Button type="submit" variant="primary" className="w-full" disabled={ocupado}>
              Enviar pedido de acesso
            </Button>
          </form>
        )}

        <p className="mt-4 text-center text-sm">
          <button
            type="button"
            className="font-medium text-primary hover:underline"
            onClick={() => { setModoPedido((m) => !m); setErro(''); }}
          >
            {modoPedido ? 'Já tem conta? Entrar' : 'Não tem conta? Pedir acesso'}
          </button>
        </p>
      </div>
    </div>
  );
}

// Modal "Minha conta": troca de senha e sair. (Pedidos de acesso e folgas do grupo foram para o Painel Admin.)
export function ContaModal({ open, onOpenChange }) {
  const usuario = useStore((s) => s.usuario);
  const ehAdmin = usuario?.papel === 'admin';
  const setTab = useStore((s) => s.setTab);
  const setBadgePendentes = useStore((s) => s.setBadgePendentes);
  const [pendencias, setPendencias] = React.useState(0);
  const [senhaForm, setSenhaForm] = React.useState({ atual: '', nova: '', nova2: '' });

  const carregar = React.useCallback(async () => {
    if (!ehAdmin) return;
    try {
      const [peds, sols] = await Promise.all([
        fetch('/api/auth/pedidos', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])),
        fetch('/api/solicitacoes?status=pendente', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])),
      ]);
      setPendencias(peds.length + sols.length);
      setBadgePendentes(peds.length + sols.length);
    } catch { /* painel abre mesmo assim */ }
  }, [ehAdmin, setBadgePendentes]);

  React.useEffect(() => {
    if (open) carregar();
  }, [open, carregar]);


  async function trocarSenha(e) {
    e.preventDefault();
    if (senhaForm.nova !== senhaForm.nova2) return toast.error('A confirmação não confere com a nova senha.');
    try {
      await apiPost('/api/auth/senha', { atual: senhaForm.atual, nova: senhaForm.nova });
      toast.success('Senha alterada com sucesso!');
      setSenhaForm({ atual: '', nova: '', nova2: '' });
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function sair() {
    try { await apiPost('/api/auth/sair', {}); } catch { /* já saiu */ }
    location.reload();
  }

  return (
    <Janela
      open={open}
      onOpenChange={onOpenChange}
      titulo={<><Icon nome="user" /> Minha conta</>}
      largura="max-w-xl"
      footer={
        <Button variant="danger" onClick={sair}>
          <Icon nome="sign-out" /> Sair da conta
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">
        Conectado como <strong className="text-foreground">{usuario?.nome}</strong> ({usuario?.email})
      </p>
      {usuario?.profissional_nome ? (
        <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
          <Icon nome="identification-card" /> Profissional vinculado: <strong className="text-foreground">{usuario.profissional_nome}</strong>
        </p>
      ) : null}



      {ehAdmin ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2.5">
          <span className="text-sm">
            {pendencias > 0
              ? <>Há <strong>{pendencias} {pendencias === 1 ? 'pendência' : 'pendências'}</strong> aguardando no Painel Admin (pedidos de acesso e folgas do grupo).</>
              : <>Pedidos de acesso e folgas do grupo ficam no <strong>Painel Admin</strong>.</>}
          </span>
          <Button size="sm" onClick={() => { setTab('admin'); onOpenChange(false); }}><Icon nome="lock" /> Abrir Painel Admin</Button>
        </div>
      ) : null}

      <h4 className="mt-6 mb-2 text-sm font-semibold">Alterar senha</h4>
      <form onSubmit={trocarSenha} className="flex flex-wrap items-end gap-3">
        <Field label="Senha atual">
          <input required type="password" autoComplete="current-password" className={inputClass} value={senhaForm.atual} onChange={(e) => setSenhaForm((f) => ({ ...f, atual: e.target.value }))} />
        </Field>
        <Field label="Nova senha">
          <input required minLength={4} type="password" autoComplete="new-password" className={inputClass} value={senhaForm.nova} onChange={(e) => setSenhaForm((f) => ({ ...f, nova: e.target.value }))} />
        </Field>
        <Field label="Confirmar nova">
          <input required minLength={4} type="password" autoComplete="new-password" className={inputClass} value={senhaForm.nova2} onChange={(e) => setSenhaForm((f) => ({ ...f, nova2: e.target.value }))} />
        </Field>
        <Button type="submit" variant="primary">Alterar senha</Button>
      </form>
    </Janela>
  );
}

// Modal de boas-vindas (primeiro acesso de contas novas).
export function BoasVindasModal() {
  const mostrar = useStore((s) => s.mostrarBoasVindas);
  const setMostrar = useStore((s) => s.setMostrarBoasVindas);
  const itens = [
    ['calendar', 'Escala', 'clique numa célula para escalar o profissional do turno (T1 7h–19h, T2 19h–7h). Salvamento automático; dias passados ficam bloqueados.'],
    ['identification-card', 'Cadastro', 'profissionais, salários e chave PIX. O botão de folgas marca dias de indisponibilidade (a opção sai das células do dia).'],
    ['pill', 'Remédios', 'catálogo de remédios e rotinas de horários (grade semanal por rotina; exportação TXT/PDF/imagem).'],
    ['coins', 'Finanças', 'fechamento semanal: turnos × salário do turno, pagamentos e pendências.'],
    ['chart-bar', 'Despesas', 'gastos do dia a dia: categorias personalizadas, lançamentos e resumo mensal com comparação ao mês anterior.'],
    ['download-simple', 'Exportação', 'relatórios em TXT, PDF ou imagem para WhatsApp.'],
    ['arrows-clockwise', 'Ao vivo', 'tudo que alguém altera aparece na hora nos outros computadores conectados.'],
  ];
  return (
    <Janela
      open={mostrar}
      onOpenChange={(v) => setMostrar(v)}
      titulo={<><Icon nome="hand-waving" /> Primeira vez aqui!</>}
      largura="max-w-xl"
      footer={<Button variant="primary" onClick={() => setMostrar(false)}>Começar</Button>}
    >
      <p className="mb-3 text-sm">Que bom ter você no time. Um resumo rápido de como o app funciona:</p>
      <ul className="flex flex-col gap-2 text-sm leading-relaxed">
        {itens.map(([icone, titulo, texto]) => (
          <li key={titulo}>
            <Icon nome={icone} /> <strong>{titulo}</strong> — {texto}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted-foreground">
        Dica: troque sua senha no painel <Icon nome="user" /> Minha conta (canto superior direito).
      </p>
    </Janela>
  );
}
