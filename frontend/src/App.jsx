import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Command } from 'cmdk';
import { Toaster, toast } from 'sonner';
import { useTheme } from 'next-themes';
import { clsx } from 'clsx';
import { useStore } from './store';
import { apiPost, fmtDateISO, registrarExpiracaoSessao } from './lib/util';
import { Button, DialogosHost, Icon, Janela } from './components/ui';
import { BoasVindasModal, ContaModal, LoginOverlay } from './components/Auth';
import { Escala } from './tabs/Escala';
import { ResumoTurno } from './tabs/ResumoTurno';
import { Cadastro } from './tabs/Cadastro';
import { Remedios } from './tabs/Remedios';
import { Financas } from './tabs/Financas';
import { Despesas } from './tabs/Despesas';
import { Exportacao } from './tabs/Exportacao';
import { Admin } from './tabs/Admin';

const ABAS = [
  { id: 'escala', rotulo: 'Escala' },
  { id: 'resumo', rotulo: 'Resumo do turno', curto: 'Resumo' },
  { id: 'cadastro', rotulo: 'Cadastro' },
  { id: 'remedios', rotulo: 'Remédios' },
  { id: 'financas', rotulo: 'Finanças' },
  { id: 'despesas', rotulo: 'Despesas' },
  { id: 'exportacao', rotulo: 'Exportação' },
  { id: 'admin', rotulo: 'Painel Admin' },
];

const iconeAba = (id) => (id === 'escala' ? 'calendar' : id === 'resumo' ? 'clipboard' : id === 'cadastro' ? 'identification-card' : id === 'remedios' ? 'pill' : id === 'financas' ? 'coins' : id === 'despesas' ? 'chart-bar' : id === 'admin' ? 'lock' : 'download-simple');

const ROTULOS_RECURSO = {
  escala: 'a escala',
  profissionais: 'o cadastro',
  folgas: 'as folgas',
  solicitacoes: 'os pedidos de folga do grupo',
  pagamentos: 'os pagamentos',
  contas: 'as contas',
  remedios: 'os remédios',
  despesas: 'as despesas',
  configuracoes: 'as configurações da escala',
  resumos: 'os resumos de turno',
  sistema: 'os dados',
};

export default function App() {
  const usuario = useStore((s) => s.usuario);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const badgePendentes = useStore((s) => s.badgePendentes);
  const setBadgePendentes = useStore((s) => s.setBadgePendentes);
  const setUsuario = useStore((s) => s.setUsuario);
  const limparSessao = useStore((s) => s.limparSessao);
  const bumpTick = useStore((s) => s.bumpTick);
  const tick = useStore((s) => s.tick);

  const [contaAberta, setContaAberta] = React.useState(false);
  const [paletaAberta, setPaletaAberta] = React.useState(false);
  const [naoLidosResumos, setNaoLidosResumos] = React.useState(0); // resumos de turno ainda não lidos (admin)
  const { theme, setTheme } = useTheme();

  // No celular, as notificações (toasts) vão para a parte de baixo, acima da barra de abas.
  const [ehCelular, setEhCelular] = React.useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches,
  );
  React.useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const aoMudar = (ev) => setEhCelular(ev.matches);
    mq.addEventListener?.('change', aoMudar);
    return () => mq.removeEventListener?.('change', aoMudar);
  }, []);
  const posicaoToast = ehCelular ? 'bottom-center' : 'top-center';
  const offsetToast = ehCelular ? 76 : undefined;

  const ehAdmin = usuario?.papel === 'admin';
  // Profissional enxerga Escala + Resumo do turno (o resto segue só admin).
  const abasVisiveis = ehAdmin ? ABAS : ABAS.filter((a) => a.id === 'escala' || a.id === 'resumo');

  // Boot: verifica a sessão existente.
  React.useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/eu', { credentials: 'same-origin' });
        if (res.status === 401) {
          if (!cancelado) useStore.setState({ carregandoSessao: false });
          return;
        }
        if (!res.ok) throw new Error('indisponível');
        const eu = await res.json();
        if (!cancelado) setUsuario(eu);
      } catch {
        if (!cancelado) limparSessao('Servidor indisponível. Tente novamente.');
      }
    })();
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sessão expirada no meio do uso (ex.: servidor reiniciou) → volta ao login.
  React.useEffect(() => {
    registrarExpiracaoSessao(() => {
      if (useStore.getState().usuario) {
        limparSessao('Sua sessão não é mais válida (o servidor reiniciou?). Entre novamente.');
      }
    });
  }, [limparSessao]);

  // Profissional só enxerga Escala e Resumo do turno.
  React.useEffect(() => {
    if (usuario && !ehAdmin && tab !== 'escala' && tab !== 'resumo') setTab('escala');
  }, [usuario, ehAdmin, tab, setTab]);

  // Indicativo de resumos de turno não lidos (admin): contador na aba Resumo do turno.
  React.useEffect(() => {
    if (!usuario || usuario.papel !== 'admin') { setNaoLidosResumos(0); return; }
    let cancelado = false;
    (async () => {
      try {
        const r = await fetch('/api/resumos/contagem-nao-lidos', { credentials: 'same-origin' });
        if (!r.ok) return;
        const dados = await r.json();
        if (!cancelado) setNaoLidosResumos(Number(dados.naoLidos) || 0);
      } catch { /* atualiza no próximo tick */ }
    })();
    return () => { cancelado = true; };
  }, [usuario, tick, tab]);

  // Badge da topbar: pedidos de acesso + folgas pendentes do grupo (admin).
  React.useEffect(() => {
    if (!usuario) return;
    if (!ehAdmin) { setBadgePendentes(0); return; }
    let cancelado = false;
    (async () => {
      try {
        const [peds, sols] = await Promise.all([
          fetch('/api/auth/pedidos', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])),
          fetch('/api/solicitacoes?status=pendente', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])),
        ]);
        if (!cancelado) setBadgePendentes((peds?.length || 0) + (sols?.length || 0));
      } catch { /* o badge se atualiza no próximo tick */ }
    })();
    return () => { cancelado = true; };
  }, [usuario, ehAdmin, tick, setBadgePendentes]);

  // Sincronização ao vivo (SSE): outro computador alterou algo → toast + recarga da aba.
  React.useEffect(() => {
    if (!usuario) return;
    const es = new EventSource('/api/events');
    let falhas = 0;
    let timer = null;
    es.addEventListener('conectado', () => { falhas = 0; });
    es.addEventListener('dados', (ev) => {
      falhas = 0;
      let d = {};
      try { d = JSON.parse(ev.data); } catch { return; }
      if (d.recurso === 'contas') {
        // O papel desta conta pode ter mudado: reconfere o /eu.
        fetch('/api/auth/eu', { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((eu) => {
            if (!eu) return;
            const atual = useStore.getState().usuario;
            const mudouPapel = eu.papel !== atual?.papel;
            const mudouVinculo = (eu.profissional_id || null) !== (atual?.profissional_id || null);
            if (mudouPapel || mudouVinculo) {
              setUsuario(eu);
              if (mudouPapel) {
                toast.success(eu.papel === 'admin' ? 'Seu acesso agora é de administrador.' : 'Seu acesso foi restrito à aba Escala.');
              } else if (mudouVinculo) {
                toast.success(eu.profissional_id
                  ? `Sua conta foi vinculada à profissional ${eu.profissional_nome}.`
                  : 'O vínculo da sua conta com um profissional foi removido.');
              }
            }
          })
          .catch(() => {});
      }
      // 'resumo-lido' é só leitura pelo admin: atualiza os indicadores sem toast.
      if (d.autor && d.autor !== usuario.nome && d.recurso !== 'resumo-lido') {
        toast.info(`${d.autor} alterou ${ROTULOS_RECURSO[d.recurso] || d.recurso}`);
      }
      clearTimeout(timer);
      timer = setTimeout(() => bumpTick(), 350);
    });
    es.onerror = () => {
      if (++falhas >= 3) {
        es.close();
        if (useStore.getState().usuario) {
          limparSessao('Sua sessão não é mais válida (o servidor reiniciou?). Entre novamente.');
        }
      }
    };
    return () => { clearTimeout(timer); es.close(); };
  }, [usuario, bumpTick, setUsuario, limparSessao]);

  // Ctrl+K abre a paleta de comandos.
  React.useEffect(() => {
    function aoTeclar(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletaAberta((v) => !v);
      }
    }
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, []);

  if (!usuario) {
    return (
      <>
        <LoginOverlay />
        <Toaster richColors position={posicaoToast} offset={offsetToast} />
      </>
    );
  }

  const hojeTexto = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });

  function irPara(id) {
    setTab(id);
    setPaletaAberta(false);
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-card/95 px-4 py-3 shadow-[0_1px_12px_rgba(0,0,0,0.04)] backdrop-blur sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-base font-bold text-primary-foreground">S</div>
          <span className="font-bold">Projeto S.C</span>
        </div>
        <div className="hidden min-w-0 flex-1 truncate text-center text-sm font-medium text-muted-foreground xl:block" title="Data de hoje">
          <span className="capitalize">{hojeTexto}</span>
        </div>
        <nav className="hidden flex-wrap gap-1 sm:flex" aria-label="Abas principais">
          {abasVisiveis.map((aba) => (
            <button
              key={aba.id}
              type="button"
              onClick={() => setTab(aba.id)}
              className={clsx(
                'relative rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                tab === aba.id ? 'text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              )}
            >
              {aba.rotulo}
              {aba.id === 'resumo' && naoLidosResumos > 0 ? (
                <span
                  className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold text-white align-middle"
                  title={`${naoLidosResumos} resumo(s) de turno ainda não lido(s)`}
                >
                  {naoLidosResumos}
                </span>
              ) : null}
              {tab === aba.id ? (
                <motion.span
                  layoutId="aba-ativa"
                  className="absolute right-2 -bottom-0.5 left-2 h-0.5 rounded-full bg-primary"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                />
              ) : null}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setPaletaAberta(true)} title="Busca rápida (Ctrl+K)" className="text-muted-foreground">
            <Icon nome="magnifying-glass" /> <span className="max-sm:hidden">Buscar</span>
            <kbd className="rounded border border-border bg-muted px-1 text-[10px] max-sm:hidden">Ctrl+K</kbd>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setContaAberta(true)}
            title={`Conectado como ${usuario.nome} (${usuario.email}) — abrir painel da conta`}
          >
            <Icon nome="user" /> <span className="max-w-36 truncate">{usuario.nome}</span>
            {badgePendentes > 0 ? (
              <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold text-white">
                {badgePendentes}
              </span>
            ) : null}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            title="Alternar entre tema claro e escuro"
            aria-label="Alternar entre tema claro e escuro"
          >
            <Icon nome={theme === 'dark' ? 'sun' : 'moon'} />
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 py-6 pb-24 sm:px-6 sm:pb-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
          >
            {tab === 'escala' ? <Escala /> : null}
            {tab === 'resumo' ? <ResumoTurno /> : null}
            {tab === 'cadastro' && ehAdmin ? <Cadastro /> : null}
            {tab === 'remedios' && ehAdmin ? <Remedios /> : null}
            {tab === 'financas' && ehAdmin ? <Financas /> : null}
            {tab === 'despesas' && ehAdmin ? <Despesas /> : null}
            {tab === 'exportacao' && ehAdmin ? <Exportacao /> : null}
            {tab === 'admin' && ehAdmin ? <Admin /> : null}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Barra de abas inferior (só celular): alvos grandes, sempre ao alcance do polegar */}
      {abasVisiveis.length ? (
        <nav
          aria-label="Abas principais"
          className="fixed inset-x-0 bottom-0 z-40 grid border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
          style={{ gridTemplateColumns: `repeat(${abasVisiveis.length}, 1fr)` }}
        >
          {abasVisiveis.map((aba) => (
            <button
              key={aba.id}
              type="button"
              onClick={() => setTab(aba.id)}
              className={clsx(
                'relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium transition-colors',
                tab === aba.id ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              {tab === aba.id ? (
                <motion.span
                  layoutId="aba-inferior-ativa"
                  className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-primary"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                />
              ) : null}
              <Icon
                nome={iconeAba(aba.id)}
                className="text-xl"
              />
              {aba.curto || aba.rotulo}
              {aba.id === 'resumo' && naoLidosResumos > 0 ? (
                <span
                  className="absolute top-1 right-[max(8px,calc(50%-26px))] inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold text-white"
                  title={`${naoLidosResumos} resumo(s) de turno ainda não lido(s)`}
                >
                  {naoLidosResumos}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
      ) : null}

      <ContaModal open={contaAberta} onOpenChange={setContaAberta} />
      <BoasVindasModal />
      <DialogosHost />

      <Janela open={paletaAberta} onOpenChange={setPaletaAberta} titulo="Ir para…" largura="max-w-xl">
        <Command label="Paleta de comandos" loop>
          <Command.Input placeholder="Buscar aba ou ação…" />
          <Command.List>
            <Command.Empty>Nada encontrado.</Command.Empty>
            <Command.Group heading="Abas">
              {abasVisiveis.map((aba) => (
                <Command.Item key={aba.id} value={`ir ${aba.rotulo} ${aba.id}`} onSelect={() => irPara(aba.id)}>
                  <Icon nome={iconeAba(aba.id)} />
                  {aba.rotulo}
                </Command.Item>
              ))}
            </Command.Group>
            <Command.Group heading="Conta">
              <Command.Item value="minha conta senha sair" onSelect={() => { setPaletaAberta(false); setContaAberta(true); }}>
                <Icon nome="user" /> Minha conta
              </Command.Item>
              <Command.Item value="tema escuro claro" onSelect={() => { setTheme(theme === 'dark' ? 'light' : 'dark'); setPaletaAberta(false); }}>
                <Icon nome="moon" /> Alternar tema claro/escuro
              </Command.Item>
              <Command.Item
                value="sair encerrar sessao"
                onSelect={async () => {
                  setPaletaAberta(false);
                  try { await apiPost('/api/auth/sair', {}); } catch { /* já saiu */ }
                  location.reload();
                }}
              >
                <Icon nome="sign-out" /> Sair da conta
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </Janela>

      <Toaster richColors position={posicaoToast} offset={offsetToast} />
    </div>
  );
}
