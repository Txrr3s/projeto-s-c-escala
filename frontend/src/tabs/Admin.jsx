import React from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { clsx } from 'clsx';
import { Switch } from '@base-ui/react';
import { useStore, confirmar } from '../store';
import { api, apiDelete, apiPost, apiPut, baixarExportacao, fmtBR } from '../lib/util';
import { Badge, Button, Card, Field, Icon, Janela, Kpi, PageHeader, Seletor, inputClass } from '../components/ui';

function fmtTamanho(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function senhaAleatoria() {
  const alfabeto = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => alfabeto[b % alfabeto.length]).join('');
}

const formContaVazio = { nome: '', email: '', senha: '', papel: 'profissional', profissional_id: '' };

const ROTULO_ENTIDADE_AUD = {
  conta: 'contas', escala: 'escala', profissional: 'profissionais', pagamento: 'pagamentos',
  remedio: 'remédios', rotina: 'rotinas', despesa: 'despesas', resumo: 'resumos do turno', sistema: 'sistema',
};
const ROTULO_ACAO_AUD = {
  criar: 'criar', editar: 'editar', excluir: 'excluir', aprovar: 'aprovar', rejeitar: 'rejeitar',
  exportar: 'exportar', importar: 'importar', pagar: 'pagar', estornar: 'estornar', limpar: 'limpar', solicitacao: 'solicitação', 'obs-admin': 'observação do admin',
};

export function Admin() {
  const profissionais = useStore((s) => s.profissionais);
  const tick = useStore((s) => s.tick);
  const bumpTick = useStore((s) => s.bumpTick);
  const usuario = useStore((s) => s.usuario);

  const [resumo, setResumo] = React.useState(null);
  const [contas, setContas] = React.useState([]);
  const [pedidos, setPedidos] = React.useState([]);
  const [solicitacoes, setSolicitacoes] = React.useState([]);
  const [sessoes, setSessoes] = React.useState([]);
  const [auditoria, setAuditoria] = React.useState([]);
  const [buscaAuditoria, setBuscaAuditoria] = React.useState('');
  const [filtroEntidadeAud, setFiltroEntidadeAud] = React.useState('');
  const [filtroAcaoAud, setFiltroAcaoAud] = React.useState('');
  const [filtroPeriodoAud, setFiltroPeriodoAud] = React.useState('tudo'); // tudo | hoje | 7d | 30d
  const [apenasAtualEmDiante, setApenasAtualEmDiante] = React.useState(false);
  const [formConta, setFormConta] = React.useState(formContaVazio);
  const [resetConta, setResetConta] = React.useState(null); // conta alvo do reset de senha
  const [novaSenhaReset, setNovaSenhaReset] = React.useState('');
  const [modalLimpar, setModalLimpar] = React.useState(false);
  const [segundos, setSegundos] = React.useState(3);
  const [versaoInfo, setVersaoInfo] = React.useState(null);
  const [statusUpdate, setStatusUpdate] = React.useState(null);
  const [verificandoUpdate, setVerificandoUpdate] = React.useState(false);

  const carregar = React.useCallback(async () => {
    const [r, c, p, s, ss, a, cfg, ver, upd] = await Promise.allSettled([
      api('/api/admin/resumo'),
      api('/api/auth/contas'),
      api('/api/auth/pedidos'),
      api('/api/solicitacoes?status=pendente'),
      api('/api/admin/sessoes'),
      api('/api/auditoria'),
      api('/api/configuracoes/escala'),
      api('/api/version'),
      api('/api/admin/atualizacoes/status'),
    ]);
    if (r.status === 'fulfilled') setResumo(r.value);
    if (c.status === 'fulfilled') setContas(c.value);
    if (p.status === 'fulfilled') setPedidos(p.value);
    if (s.status === 'fulfilled') setSolicitacoes(s.value);
    if (ss.status === 'fulfilled') setSessoes(ss.value);
    if (a.status === 'fulfilled') setAuditoria([...a.value].reverse());
    if (cfg.status === 'fulfilled') setApenasAtualEmDiante(!!cfg.value.mostrarApenasAtualEmDiante);
    if (ver.status === 'fulfilled') setVersaoInfo(ver.value);
    if (upd.status === 'fulfilled') setStatusUpdate(upd.value);
  }, []);

  React.useEffect(() => { carregar(); }, [carregar, tick]);

  React.useEffect(() => {
    if (!modalLimpar) return;
    setSegundos(3);
    const timer = setInterval(() => {
      setSegundos((s) => {
        if (s <= 1) { clearInterval(timer); return 0; }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [modalLimpar]);

  async function resolverPedido(id, acao) {
    try {
      await apiPost(`/api/auth/pedidos/${id}/${acao}`, {});
      toast.success(acao === 'aprovar' ? 'Conta aprovada! A pessoa já pode entrar.' : 'Pedido recusado.');
      carregar();
    } catch (err) { toast.error('Erro: ' + err.message); }
  }

  async function resolverSolicitacao(id, acao) {
    try {
      await apiPost(`/api/solicitacoes/${id}/${acao}`, {});
      toast.success(acao === 'aprovar' ? 'Folga aprovada.' : 'Pedido de folga recusado.');
      await carregar();
      bumpTick();
    } catch (err) { toast.error('Erro: ' + err.message); }
  }

  async function vincularProfissional(contaId, valor) {
    try {
      await apiPut(`/api/auth/contas/${contaId}/profissional`, { profissional_id: valor ? Number(valor) : null });
      toast.success(valor ? 'Profissional vinculado à conta!' : 'Vínculo removido.');
    } catch (err) {
      toast.error('Erro ao vincular: ' + err.message);
    } finally { carregar(); }
  }

  async function mudarPapel(contaId, papel) {
    try {
      await apiPut(`/api/auth/contas/${contaId}/papel`, { papel });
      toast.success('Papel atualizado.');
    } catch (err) { toast.error('Erro ao alterar papel: ' + err.message); }
    finally { carregar(); }
  }

  async function alternarBloqueio(conta) {
    const bloquear = conta.status !== 'bloqueada';
    const ok = await confirmar(
      bloquear ? 'Bloquear conta' : 'Reativar conta',
      bloquear
        ? <>Bloquear <strong>{conta.nome}</strong> ({conta.email})? A pessoa é desconectada na hora e não consegue mais entrar até você reativar.</>
        : <>Reativar a conta de <strong>{conta.nome}</strong>? Ela volta a poder entrar com a senha atual.</>,
      { textoConfirmar: bloquear ? 'Bloquear' : 'Reativar', perigo: bloquear },
    );
    if (!ok) return;
    try {
      await apiPost(`/api/auth/contas/${conta.id}/status`, { status: bloquear ? 'bloqueada' : 'ativa' });
      toast.success(bloquear ? 'Conta bloqueada.' : 'Conta reativada.');
      carregar();
    } catch (err) { toast.error('Erro: ' + err.message); }
  }

  async function resetarSenha(e) {
    e.preventDefault();
    if (!novaSenhaReset || novaSenhaReset.length < 4) return toast.error('A nova senha deve ter ao menos 4 caracteres.');
    try {
      const r = await apiPost(`/api/auth/contas/${resetConta.id}/resetar-senha`, { novaSenha: novaSenhaReset });
      await r;
      toast.success(`Senha de ${resetConta.nome} resetada. ${resetConta.id === usuario.id ? 'Suas outras sessões foram derrubadas.' : 'As sessões dela foram derrubadas.'}`);
      setResetConta(null);
      setNovaSenhaReset('');
      carregar();
    } catch (err) { toast.error('Erro ao resetar senha: ' + err.message); }
  }

  async function criarConta(e) {
    e.preventDefault();
    try {
      await apiPost('/api/auth/contas', {
        nome: formConta.nome.trim(),
        email: formConta.email.trim(),
        senha: formConta.senha,
        papel: formConta.papel,
        profissional_id: formConta.profissional_id ? Number(formConta.profissional_id) : null,
      });
      toast.success('Conta criada e já ativa — a pessoa já pode entrar.');
      setFormConta(formContaVazio);
      carregar();
    } catch (err) { toast.error('Erro ao criar conta: ' + err.message); }
  }

  async function derrubarSessao(sessao) {
    const ok = await confirmar(
      'Derrubar sessão',
      <>Desconectar <strong>{sessao.nome}</strong> ({sessao.email}) agora? A tela dela volta para a tela de login.</>,
      { textoConfirmar: 'Derrubar sessão', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/admin/sessoes/${sessao.sessaoId}`);
      toast.success('Sessão derrubada.');
      carregar();
    } catch (err) { toast.error('Erro: ' + err.message); }
  }

  async function alternarApenasAtualEmDiante(ativo) {
    try {
      const r = await apiPut('/api/configuracoes/escala', { mostrarApenasAtualEmDiante: ativo });
      setApenasAtualEmDiante(!!r.mostrarApenasAtualEmDiante);
      toast.success(ativo
        ? 'Profissionais agora só veem a escala de hoje em diante.'
        : 'Profissionais voltam a ver a escala completa.');
      bumpTick();
    } catch (err) { toast.error('Erro ao salvar configuração: ' + err.message); }
  }

  async function verificarAtualizacoes() {
    setVerificandoUpdate(true);
    try {
      const r = await apiPost('/api/admin/atualizacoes/verificar', {});
      setStatusUpdate(r);
      if (r.reiniciando) {
        toast.success('Atualização baixada e conferida — o servidor vai reiniciar sozinho. Aguarde alguns segundos e recarregue a página.');
      } else if (r.versaoDisponivel) {
        toast.success(`Nova versão disponível: v${r.versaoDisponivel}.`);
      } else {
        toast.success(`Você já está na versão mais recente (v${versaoInfo?.version || statusUpdate?.versaoAtual || ''}).`);
      }
    } catch (err) {
      toast.error('Não foi possível verificar agora: ' + err.message);
      carregar();
    } finally {
      setVerificandoUpdate(false);
    }
  }

  async function baixarBackup() {
    try {
      await baixarExportacao('/api/admin/backup', 'backup-escala.db');
      toast.success('Backup baixado. Guarde o arquivo em um lugar seguro.');
    } catch (err) { toast.error('Erro ao baixar backup: ' + err.message); }
  }

  async function limparBanco() {
    try {
      await apiPost('/api/admin/limpar', {});
      toast.success('Banco de dados limpo.');
      setModalLimpar(false);
      bumpTick();
      carregar();
    } catch (err) { toast.error('Erro ao limpar: ' + err.message); }
  }

  const opcoesEntidadeAud = React.useMemo(() => [...new Set(auditoria.map((a) => a.entidade))].filter(Boolean).sort((x, y) => x.localeCompare(y, 'pt-BR')), [auditoria]);
  const opcoesAcaoAud = React.useMemo(() => [...new Set(auditoria.map((a) => a.acao))].filter(Boolean).sort((x, y) => x.localeCompare(y, 'pt-BR')), [auditoria]);

  const limitePeriodoAud = React.useMemo(() => {
    const agora = new Date();
    if (filtroPeriodoAud === 'hoje') return new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
    if (filtroPeriodoAud === '7d') return new Date(agora.getTime() - 7 * 24 * 3600 * 1000);
    if (filtroPeriodoAud === '30d') return new Date(agora.getTime() - 30 * 24 * 3600 * 1000);
    return null;
  }, [filtroPeriodoAud]);

  const filtrosAudAtivos = Boolean(buscaAuditoria || filtroEntidadeAud || filtroAcaoAud || filtroPeriodoAud !== 'tudo');
  function limparFiltrosAud() {
    setBuscaAuditoria('');
    setFiltroEntidadeAud('');
    setFiltroAcaoAud('');
    setFiltroPeriodoAud('tudo');
  }

  const auditoriaFiltrada = auditoria
    .filter((a) => !limitePeriodoAud || new Date(a.ts) >= limitePeriodoAud)
    .filter((a) => !filtroEntidadeAud || a.entidade === filtroEntidadeAud)
    .filter((a) => !filtroAcaoAud || a.acao === filtroAcaoAud)
    .filter((a) => !buscaAuditoria || `${a.entidade} ${a.acao} ${a.detalhe}`.toLowerCase().includes(buscaAuditoria.toLowerCase()))
    .slice(0, 80);

  const c = resumo?.contas || {};

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex flex-col gap-4">
      <PageHeader titulo="Painel Admin" subtitulo="Contas de acesso, sessões, configurações da escala, auditoria e manutenção. Só administradores veem esta aba." />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi rotulo="Contas ativas" valor={c.ativas ?? 0} icone="user" />
        <Kpi rotulo="Pedidos pendentes" valor={pedidos.length} icone="check-circle" cor={pedidos.length ? 'var(--destructive)' : undefined} />
        <Kpi rotulo="Sessões agora" valor={sessoes.length} icone="sign-out" />
        <Kpi rotulo="Profissionais ativos" valor={resumo?.profissionaisAtivos ?? 0} icone="identification-card" />
        <Kpi rotulo="Administradores" valor={c.admins ?? 0} icone="lock" />
        <Kpi rotulo="Bloqueadas" valor={c.bloqueadas ?? 0} icone="prohibit" cor={c.bloqueadas ? 'var(--destructive)' : undefined} />
        <Kpi rotulo="Ações hoje (auditoria)" valor={resumo?.auditoriasHoje ?? 0} icone="clipboard" />
        <Kpi rotulo="Tamanho do banco" valor={fmtTamanho(resumo?.tamanhoDb || 0)} icone="tray-arrow-down" />
      </div>

      {(pedidos.length > 0 || solicitacoes.length > 0) ? (
        <Card>
          <h3 className="font-semibold"><Icon nome="check-circle" /> Aguardando sua decisão</h3>
          {pedidos.length ? (
            <div className="mt-3">
              <h4 className="mb-2 text-sm font-semibold">Pedidos de acesso</h4>
              <div className="flex flex-col gap-2">
                {pedidos.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
                    <div className="text-sm">
                      <strong>{p.nome}</strong> <span className="text-muted-foreground">({p.email})</span>
                    </div>
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => resolverPedido(p.id, 'aprovar')}><Icon nome="check-circle" /> Aprovar</Button>
                      <Button size="sm" variant="dangerOutline" onClick={() => resolverPedido(p.id, 'rejeitar')}><Icon nome="x-circle" /> Recusar</Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {solicitacoes.length ? (
            <div className="mt-4">
              <h4 className="mb-2 text-sm font-semibold">Folgas do grupo (WhatsApp) — aguardando aprovação</h4>
              <div className="flex flex-col gap-2">
                {solicitacoes.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
                    <div className="text-sm">
                      <strong>{s.nome}</strong> <span className="text-muted-foreground">· folga em {fmtBR(s.data)}</span>
                    </div>
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => resolverSolicitacao(s.id, 'aprovar')}><Icon nome="check-circle" /> Aprovar</Button>
                      <Button size="sm" variant="dangerOutline" onClick={() => resolverSolicitacao(s.id, 'rejeitar')}><Icon nome="x-circle" /> Recusar</Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <h3 className="font-semibold">Contas de acesso</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Papel <strong>admin</strong> acessa tudo; <strong>profissional</strong> só a aba Escala. Em <strong>Profissional vinculado</strong>,
          assimile a conta ao cadastro da profissional correspondente.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-2 py-2 font-semibold">Nome</th>
                <th className="px-2 py-2 font-semibold">E-mail</th>
                <th className="px-2 py-2 font-semibold">Status</th>
                <th className="px-2 py-2 font-semibold">Profissional vinculado</th>
                <th className="px-2 py-2 font-semibold">Papel</th>
                <th className="px-2 py-2 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {contas.length === 0 ? (
                <tr><td colSpan={6} className="px-2 py-6 text-center text-muted-foreground">Nenhuma conta.</td></tr>
              ) : contas.map((conta) => (
                <tr key={conta.id} className="border-b border-border/60">
                  <td className="px-2 py-1.5">{conta.nome}{conta.id === usuario?.id ? <Badge variant="blue" className="ml-2">você</Badge> : null}</td>
                  <td className="px-2 py-1.5"><code className="font-mono text-[13px]">{conta.email}</code></td>
                  <td className="px-2 py-1.5">
                    {conta.status === 'ativa' ? <Badge variant="green">Ativa</Badge>
                      : conta.status === 'pendente' ? <Badge variant="amber">Pendente</Badge>
                      : conta.status === 'bloqueada' ? <Badge variant="red">Bloqueada</Badge>
                      : <Badge variant="red">Rejeitada</Badge>}
                  </td>
                  <td className="px-2 py-1.5">
                    <Seletor
                      value={conta.profissional_id ? String(conta.profissional_id) : ''}
                      onChange={(valor) => vincularProfissional(conta.id, valor)}
                      options={[
                        { value: '', label: '— nenhum —' },
                        ...profissionais
                          .filter((p) => p.ativo)
                          .map((p) => ({
                            value: String(p.id),
                            label: p.nome,
                            disabled: contas.some((outra) => outra.id !== conta.id && outra.profissional_id === p.id),
                          })),
                      ]}
                      placeholder="— nenhum —"
                      className="h-8 w-44 text-[13px]"
                      triggerClassName="h-8"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Seletor
                      value={conta.papel === 'admin' ? 'admin' : 'profissional'}
                      onChange={(papel) => mudarPapel(conta.id, papel)}
                      options={[{ value: 'admin', label: 'Admin' }, { value: 'profissional', label: 'Profissional' }]}
                      className="h-8 w-40 text-[13px]"
                      triggerClassName="h-8"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                    <Button size="sm" className="mr-1" onClick={() => { setResetConta(conta); setNovaSenhaReset(''); }} title="Resetar a senha desta conta">
                      <Icon nome="lock" /> Resetar senha
                    </Button>
                    {conta.status === 'bloqueada' ? (
                      <Button size="sm" onClick={() => alternarBloqueio(conta)} title="Reativar esta conta"><Icon nome="check-circle" /> Ativar</Button>
                    ) : (
                      <Button size="sm" variant="dangerOutline" onClick={() => alternarBloqueio(conta)} title="Bloquear esta conta" disabled={conta.id === usuario?.id}><Icon nome="prohibit" /> Bloquear</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <h3 className="mb-3 font-semibold">Criar conta (já ativa, sem pedido)</h3>
        <form onSubmit={criarConta} className="flex flex-wrap items-end gap-3">
          <Field label="Nome *">
            <input required maxLength={120} placeholder="Nome da pessoa" className={inputClass} value={formConta.nome} onChange={(e) => setFormConta((f) => ({ ...f, nome: e.target.value }))} />
          </Field>
          <Field label="E-mail *">
            <input required type="email" maxLength={200} placeholder="email@exemplo.com" className={inputClass} value={formConta.email} onChange={(e) => setFormConta((f) => ({ ...f, email: e.target.value }))} />
          </Field>
          <Field label="Senha *">
            <input required minLength={4} type="password" className={inputClass} value={formConta.senha} onChange={(e) => setFormConta((f) => ({ ...f, senha: e.target.value }))} />
          </Field>
          <Field label="Papel">
            <Seletor
              value={formConta.papel}
              onChange={(papel) => setFormConta((f) => ({ ...f, papel }))}
              options={[{ value: 'profissional', label: 'Profissional' }, { value: 'admin', label: 'Admin' }]}
            />
          </Field>
          <Field label="Profissional vinculado">
            <Seletor
              value={formConta.profissional_id}
              onChange={(v) => setFormConta((f) => ({ ...f, profissional_id: v }))}
              options={[
                { value: '', label: '— nenhum —' },
                ...profissionais.filter((p) => p.ativo).map((p) => ({
                  value: String(p.id), label: p.nome,
                  disabled: contas.some((cc) => cc.profissional_id === p.id),
                })),
              ]}
              placeholder="— nenhum —"
            />
          </Field>
          <Button type="submit" variant="primary"><Icon nome="plus-circle" /> Criar conta</Button>
        </form>
      </Card>

      <Card>
        <h3 className="flex items-center gap-2 font-semibold"><Icon nome="sign-out" /> Sessões ativas (quem está conectado agora)</h3>
        <div className="mt-3 flex flex-col gap-2">
          {sessoes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma sessão ativa.</p>
          ) : sessoes.map((s) => (
            <div key={s.sessaoId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
              <div className="text-sm">
                <strong>{s.nome}</strong> <span className="text-muted-foreground">({s.email})</span>
                <Badge variant={s.papel === 'admin' ? 'blue' : 'default'} className="ml-2">{s.papel === 'admin' ? 'Admin' : 'Profissional'}</Badge>
                {s.ehAtual ? <Badge variant="green" className="ml-1.5">esta sessão</Badge> : null}
                {s.profissional_nome ? <span className="ml-1.5 text-muted-foreground">· como {s.profissional_nome}</span> : null}
                {s.desde ? <span className="ml-1.5 text-muted-foreground">· desde {new Date(s.desde).toLocaleString('pt-BR')}</span> : null}
              </div>
              <Button size="sm" variant="dangerOutline" disabled={s.ehAtual} onClick={() => derrubarSessao(s)} title={s.ehAtual ? 'Sua própria sessão não pode ser derrubada por aqui' : 'Desconectar esta sessão agora'}>
                <Icon nome="sign-out" /> Derrubar
              </Button>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[13px] text-muted-foreground">Reiniciar o servidor derruba todas as sessões (todo mundo precisa entrar de novo).</p>
      </Card>

      <Card>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Icon nome="scales" /> Configurações da escala</h3>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-medium">Mostrar apenas o dia atual em diante</p>
            <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
              Quando ativado, as contas do tipo <strong>profissional</strong> enxergam a escala somente de hoje em diante:
              os dias que já passaram somem e o botão “Anterior” (semana/mês) para no período atual.
              Contas administradoras continuam vendo a escala completa.
            </p>
            <p className="mt-2 text-sm">
              Estado atual:{' '}
              <Badge variant={apenasAtualEmDiante ? 'green' : 'default'}>
                {apenasAtualEmDiante ? 'Ativado' : 'Desativado'}
              </Badge>
            </p>
          </div>
          <Switch.Root
            checked={apenasAtualEmDiante}
            onCheckedChange={alternarApenasAtualEmDiante}
            aria-label="Mostrar apenas o dia atual em diante para profissionais"
            className="relative mt-0.5 h-7 w-12 shrink-0 cursor-pointer rounded-full bg-muted shadow-inner transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-checked:bg-primary data-disabled:opacity-50"
          >
            <Switch.Thumb className="block h-6 w-6 translate-x-0.5 rounded-full bg-white shadow transition-transform data-checked:translate-x-[22px]" />
          </Switch.Root>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 font-semibold"><Icon nome="clipboard" /> Auditoria recente</h3>
          <input type="search" placeholder="Buscar na auditoria…" className={clsx(inputClass, 'w-full sm:w-56')} value={buscaAuditoria} onChange={(e) => setBuscaAuditoria(e.target.value)} />
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Tipo de registro">
            <Seletor
              value={filtroEntidadeAud}
              onChange={setFiltroEntidadeAud}
              options={[{ value: '', label: 'Todos' }, ...opcoesEntidadeAud.map((e) => ({ value: e, label: ROTULO_ENTIDADE_AUD[e] || e }))]}
              className="w-44"
            />
          </Field>
          <Field label="Ação">
            <Seletor
              value={filtroAcaoAud}
              onChange={setFiltroAcaoAud}
              options={[{ value: '', label: 'Todas' }, ...opcoesAcaoAud.map((a) => ({ value: a, label: ROTULO_ACAO_AUD[a] || a }))]}
              className="w-36"
            />
          </Field>
          <Field label="Período">
            <Seletor
              value={filtroPeriodoAud}
              onChange={setFiltroPeriodoAud}
              options={[
                { value: 'tudo', label: 'Tudo' },
                { value: 'hoje', label: 'Hoje' },
                { value: '7d', label: 'Últimos 7 dias' },
                { value: '30d', label: 'Últimos 30 dias' },
              ]}
              className="w-40"
            />
          </Field>
          {filtrosAudAtivos ? (
            <Button size="sm" variant="ghost" onClick={limparFiltrosAud}><Icon nome="x" /> Limpar filtros</Button>
          ) : null}
        </div>
        <div className="mt-3 flex max-h-96 flex-col gap-1.5 overflow-y-auto pr-1">
          {auditoriaFiltrada.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum registro encontrado{filtrosAudAtivos ? ' com esses filtros' : ''}.</p>
          ) : auditoriaFiltrada.map((a) => (
            <div key={a.id} className="flex flex-wrap items-baseline gap-x-2 rounded-lg border border-border/60 px-3 py-1.5 text-sm">
              <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{new Date(a.ts).toLocaleString('pt-BR')}</span>
              <Badge variant={a.entidade === 'resumo' ? 'purple' : 'default'}>
                {ROTULO_ENTIDADE_AUD[a.entidade] || a.entidade}/{ROTULO_ACAO_AUD[a.acao] || a.acao}
              </Badge>
              <span className="min-w-0">{a.detalhe}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[13px] text-muted-foreground">
          {auditoriaFiltrada.length} de {auditoria.length} registro(s){filtrosAudAtivos ? ' com os filtros aplicados' : ''} · mostrando até 80. O relatório completo sai em Exportação.
        </p>
      </Card>

      <Card>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Icon nome="tray-arrow-down" /> Backup dos dados</h3>
        <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
          Baixa uma cópia completa do banco de dados (<strong className="text-foreground">dados.db</strong>, {fmtTamanho(resumo?.tamanhoDb || 0)}).
          Guarde em um pendrive ou nuvem — se o arquivo principal for perdido, basta colocá-lo de volta na pasta do projeto com o servidor parado.
        </p>
        <Button onClick={baixarBackup}><Icon nome="tray-arrow-down" /> Baixar backup agora</Button>
      </Card>

      <Card>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Icon nome="arrows-clockwise" /> Versão e atualizações</h3>
        <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
          Versão instalada: <strong className="text-foreground">v{versaoInfo?.version || statusUpdate?.versaoAtual || '—'}</strong>
          {versaoInfo?.repo || statusUpdate?.repo
            ? <> · atualizações vêm de <code className="font-mono text-[13px]">github.com/{versaoInfo?.repo || statusUpdate?.repo}</code></>
            : <> · nenhum repositório de atualizações configurado (defina <code className="font-mono text-[13px]">SC_GITHUB_REPO</code> no <code className="font-mono text-[13px]">.env</code>)</>}
          {statusUpdate?.versaoDisponivel ? <> · nova versão disponível: <strong className="text-foreground">v{statusUpdate.versaoDisponivel}</strong></> : null}
          {statusUpdate?.ultimaVerificacao ? <> · última verificação: {new Date(statusUpdate.ultimaVerificacao).toLocaleString('pt-BR')}</> : null}
        </p>
        {statusUpdate?.erro ? <p className="mb-3 text-sm text-destructive">{statusUpdate.erro}</p> : null}
        <Button onClick={verificarAtualizacoes} disabled={verificandoUpdate || !statusUpdate?.repo}>
          <Icon nome="arrows-clockwise" /> {verificandoUpdate ? 'Verificando…' : 'Verificar atualizações agora'}
        </Button>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Ao abrir, o app verifica sozinho se há versão nova no GitHub e atualiza sem tocar nos dados deste PC (dados.db e anexos ficam como estão).
        </p>
      </Card>

      <Card className="border-destructive/40">
        <h3 className="mb-2 font-semibold text-destructive"><Icon nome="warning" /> Zona de perigo — manutenção do banco de dados</h3>
        <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
          Apaga <strong className="text-foreground">todos os dados</strong> do aplicativo: profissionais, escala, pagamentos, remédios, despesas e histórico de auditoria.
          As <strong className="text-foreground">contas de acesso não são apagadas</strong>. A ação não pode ser desfeita — baixe um backup antes, se tiver dúvida.
        </p>
        <Button variant="danger" onClick={() => setModalLimpar(true)}><Icon nome="trash" /> Limpar banco de dados</Button>
      </Card>

      <Janela
        open={!!resetConta}
        onOpenChange={(v) => { if (!v) { setResetConta(null); setNovaSenhaReset(''); } }}
        titulo={<><Icon nome="lock" /> Resetar senha — {resetConta?.nome || ''}</>}
        footer={null}
      >
        <form onSubmit={resetarSenha} className="flex flex-col gap-3">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Defina uma nova senha para <strong className="text-foreground">{resetConta?.nome}</strong> ({resetConta?.email}).
            As sessões dela serão derrubadas na hora e ela precisará entrar com a nova senha.
          </p>
          <Field label="Nova senha">
            <input required minLength={4} type="text" placeholder="Digite a nova senha" className={inputClass} value={novaSenhaReset} onChange={(e) => setNovaSenhaReset(e.target.value)} autoComplete="off" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => setNovaSenhaReset(senhaAleatoria())}><Icon nome="arrows-clockwise" /> Gerar senha aleatória</Button>
            <Button type="submit" variant="primary"><Icon nome="lock" /> Resetar senha</Button>
            <Button type="button" onClick={() => { setResetConta(null); setNovaSenhaReset(''); }}>Cancelar</Button>
          </div>
          {novaSenhaReset ? (
            <p className="text-[13px] text-muted-foreground">Anote ou copie a senha antes de confirmar — ela não será mostrada de novo. Entregue à pessoa por um canal seguro.</p>
          ) : null}
        </form>
      </Janela>

      <Janela
        open={modalLimpar}
        onOpenChange={setModalLimpar}
        titulo={<><Icon nome="trash" /> Limpar banco de dados</>}
        perigo
        footer={
          <>
            <Button onClick={() => setModalLimpar(false)}>Cancelar</Button>
            <Button variant="danger" disabled={segundos > 0} onClick={limparBanco}>
              {segundos > 0 ? `Aguarde ${segundos}s…` : 'Limpar tudo'}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed">
          <strong>Tem certeza absoluta?</strong> Isso apaga <strong>tudo</strong>: profissionais, escala, pagamentos, remédios e auditoria.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">Esta ação é irreversível. O botão de confirmação será liberado após 3 segundos. As contas de acesso são mantidas.</p>
      </Janela>
    </motion.div>
  );
}
