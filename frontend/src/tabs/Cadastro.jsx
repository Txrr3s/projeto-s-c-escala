import React from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { clsx } from 'clsx';
import { useStore, confirmar } from '../store';
import { api, apiDelete, apiPost, apiPut, fmtBR, fmtMoeda } from '../lib/util';
import { Badge, Button, Card, Field, Icon, Janela, PageHeader, Seletor, inputClass } from '../components/ui';
import { ajustarFolgaConflitante } from './Escala';

const formVazio = { nome: '', salario_t1: '', salario_t2: '', chave_pix: '' };

export function Cadastro() {
  const profissionais = useStore((s) => s.profissionais);
  const folgasPorProf = useStore((s) => s.folgasPorProf);
  const refreshTudo = useStore((s) => s.refreshTudo);
  const tick = useStore((s) => s.tick);

  const [form, setForm] = React.useState(formVazio);
  const [editandoId, setEditandoId] = React.useState(null);
  const [busca, setBusca] = React.useState('');
  const [selecionados, setSelecionados] = React.useState(new Set());
  const [detalhe, setDetalhe] = React.useState(null); // { titulo, conteudo: 'individual'|'comparacao'|'folgas', dados }
  const [folgaProfId, setFolgaProfId] = React.useState(null);
  const [folgasProf, setFolgasProf] = React.useState([]);
  const [novaFolgaData, setNovaFolgaData] = React.useState('');

  const carregar = React.useCallback(async () => {
    await refreshTudo();
  }, [refreshTudo]);

  React.useEffect(() => { carregar(); }, [carregar, tick]);

  const visiveis = profissionais.filter((p) => p.nome.toLowerCase().includes(busca.toLowerCase()));

  async function salvar(e) {
    e.preventDefault();
    const corpo = {
      nome: form.nome.trim(),
      salario_t1: Number(form.salario_t1) || 0,
      salario_t2: Number(form.salario_t2) || 0,
      chave_pix: form.chave_pix.trim(),
    };
    if (!corpo.nome) return toast.error('Informe o nome');
    if (String(form.salario_t1).trim() === '') return toast.error('Informe o salário T1 (use 0 se não houver).');
    if (String(form.salario_t2).trim() === '') return toast.error('Informe o salário T2 (use 0 se não houver).');
    if (!corpo.chave_pix) return toast.error('Informe a chave PIX.');
    try {
      if (editandoId) {
        await apiPut(`/api/profissionais/${editandoId}`, corpo);
        toast.success('Profissional atualizado!');
      } else {
        await apiPost('/api/profissionais', corpo);
        toast.success('Profissional adicionado!');
      }
      cancelarEdicao();
      carregar();
    } catch (err) {
      toast.error('Erro ao salvar: ' + err.message);
    }
  }

  function cancelarEdicao() {
    setForm(formVazio);
    setEditandoId(null);
  }

  function editar(p) {
    setEditandoId(p.id);
    setForm({ nome: p.nome, salario_t1: p.salario_t1 ?? '', salario_t2: p.salario_t2 ?? '', chave_pix: p.chave_pix ?? '' });
    document.getElementById('prof-nome')?.focus();
  }

  async function excluir(p) {
    const ok = await confirmar(
      'Desativar profissional',
      <>Deseja desativar <strong>{p.nome}</strong>? O histórico de escala e pagamentos é preservado.</>,
      { textoConfirmar: 'Desativar', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/profissionais/${p.id}`);
      toast.success('Profissional desativado.');
      carregar();
    } catch (err) {
      toast.error('Erro ao desativar: ' + err.message);
    }
  }

  async function abrirDetalhes(id) {
    try {
      const dados = await api('/api/profissionais/detalhes');
      const d = dados.profissionais.find((x) => x.id === Number(id));
      if (!d) return toast.error('Profissional não encontrado.');
      setDetalhe({ titulo: `Detalhes — ${d.nome}`, tipo: 'individual', dados: d });
    } catch (err) {
      toast.error('Erro ao carregar detalhes: ' + err.message);
    }
  }

  async function abrirComparacao() {
    try {
      const dados = await api('/api/profissionais/detalhes');
      const sel = dados.profissionais.filter((d) => selecionados.has(d.id));
      setDetalhe({ titulo: `Comparação — ${sel.length} profissional(is)`, tipo: 'comparacao', dados: sel });
    } catch (err) {
      toast.error('Erro ao montar comparação: ' + err.message);
    }
  }

  async function abrirFolgas(id) {
    setFolgaProfId(id);
    try {
      setFolgasProf(await api(`/api/folgas?prof_id=${id}`));
    } catch { setFolgasProf([]); }
    const p = profissionais.find((x) => x.id === id);
    setDetalhe({ titulo: `Folgas — ${p?.nome || ''}`, tipo: 'folgas', dados: p });
  }

  async function adicionarFolga() {
    if (!novaFolgaData) return toast.error('Escolha uma data.');
    try {
      await apiPost('/api/folgas', { prof_id: folgaProfId, data: novaFolgaData });
      await refreshTudo();
      let ajuste = null;
      try {
        ajuste = await ajustarFolgaConflitante(folgaProfId, novaFolgaData, {
          profissionais: useStore.getState().profissionais,
          folgasPorProf: useStore.getState().folgasPorProf,
        });
      } catch { /* a folga foi gravada; o ajuste é best-effort */ }
      toast.success(ajuste?.length ? `Folga cadastrada. Ajuste automático: ${ajuste.join(' · ')}` : 'Folga cadastrada.');
      setNovaFolgaData('');
      setFolgasProf(await api(`/api/folgas?prof_id=${folgaProfId}`));
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function removerFolga(folgaId) {
    try {
      await apiDelete(`/api/folgas/${folgaId}`);
      toast.success('Folga removida.');
      await refreshTudo();
      setFolgasProf(await api(`/api/folgas?prof_id=${folgaProfId}`));
    } catch (err) {
      toast.error('Erro ao remover folga: ' + err.message);
    }
  }

  async function quitar(pid, semanaRef, faltam) {
    try {
      await apiPost('/api/pagamentos', { profissional_id: pid, semana_ref: semanaRef, valor: faltam });
      toast.success('Pagamento registrado!');
      await abrirDetalhes(pid);
    } catch (err) {
      toast.error(err.message);
    }
  }

  function alternarSelecao(id, marcar) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (marcar) next.add(id); else next.delete(id);
      return next;
    });
  }

  function alternarTodos(marcar) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      for (const p of visiveis) {
        if (marcar) next.add(p.id); else next.delete(p.id);
      }
      return next;
    });
  }


  const todosMarcados = visiveis.length > 0 && visiveis.every((p) => selecionados.has(p.id));

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex flex-col gap-4">
      <PageHeader titulo="Cadastro de profissionais" subtitulo="Profissionais, salários, chave PIX e folgas. Contas de acesso ficam no Painel Admin." />

      <Card>
        <h3 className="mb-3 font-semibold">{editandoId ? 'Editar profissional' : 'Adicionar profissional'}</h3>
        <form onSubmit={salvar} className="flex flex-wrap items-end gap-3">
          <Field label="Nome *" className="min-w-52 grow-[2]">
            <input id="prof-nome" required maxLength={120} placeholder="Nome do profissional" className={inputClass} value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} />
          </Field>
          <Field label="Salário T1 (R$) *">
            <input required type="number" min="0" step="0.01" placeholder="0,00" className={inputClass} value={form.salario_t1} onChange={(e) => setForm((f) => ({ ...f, salario_t1: e.target.value }))} />
          </Field>
          <Field label="Salário T2 (R$) *">
            <input required type="number" min="0" step="0.01" placeholder="0,00" className={inputClass} value={form.salario_t2} onChange={(e) => setForm((f) => ({ ...f, salario_t2: e.target.value }))} />
          </Field>
          <Field label="Chave PIX *" className="min-w-44 grow-[2]">
            <input required maxLength={200} placeholder="CPF, e-mail, telefone..." className={inputClass} value={form.chave_pix} onChange={(e) => setForm((f) => ({ ...f, chave_pix: e.target.value }))} />
          </Field>
          <Button type="submit" variant="primary">Salvar</Button>
          {editandoId ? <Button onClick={cancelarEdicao}>Cancelar</Button> : null}
        </form>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">Profissionais cadastrados</h3>
          <div className="flex items-center gap-2">
            {selecionados.size >= 1 ? (
              <Button onClick={abrirComparacao}><Icon nome="chart-bar" /> Comparar selecionados ({selecionados.size})</Button>
            ) : null}
            <input type="search" placeholder="Buscar..." className={clsx(inputClass, 'w-44')} value={busca} onChange={(e) => setBusca(e.target.value)} />
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="w-9 px-2 py-2"><input type="checkbox" checked={todosMarcados} onChange={(e) => alternarTodos(e.target.checked)} title="Selecionar todos" /></th>
                <th className="px-2 py-2 font-semibold">Nome</th>
                <th className="px-2 py-2 font-semibold">Salário T1</th>
                <th className="px-2 py-2 font-semibold">Salário T2</th>
                <th className="px-2 py-2 font-semibold">Chave PIX</th>
                <th className="px-2 py-2 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.length === 0 ? (
                <tr><td colSpan={6} className="px-2 py-6 text-center text-muted-foreground">Nenhum profissional encontrado.</td></tr>
              ) : visiveis.map((p) => (
                <tr key={p.id} className="border-b border-border/60">
                  <td className="px-2 py-1.5"><input type="checkbox" checked={selecionados.has(p.id)} onChange={(e) => alternarSelecao(p.id, e.target.checked)} title="Selecionar para comparar" /></td>
                  <td className="px-2 py-1.5">
                    <button type="button" className="font-medium text-primary hover:underline" onClick={() => abrirDetalhes(p.id)} title="Ver detalhes completos">{p.nome}</button>
                    {!p.ativo ? <Badge variant="red" className="ml-2">inativo</Badge> : null}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(p.salario_t1)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(p.salario_t2)}</td>
                  <td className="px-2 py-1.5">{p.chave_pix ? <code className="font-mono text-[13px]">{p.chave_pix}</code> : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                    <Button size="sm" className="mr-1" onClick={() => abrirFolgas(p.id)} title={`Folgas / indisponibilidade (${folgasPorProf[p.id]?.size || 0})`}><Icon nome="prohibit" /></Button>
                    <Button size="sm" className="mr-1" onClick={() => abrirDetalhes(p.id)} title="Detalhes completos"><Icon nome="chart-bar" /></Button>
                    <Button size="sm" className="mr-1" onClick={() => editar(p)} title="Editar"><Icon nome="pencil" /></Button>
                    <Button size="sm" variant="dangerOutline" onClick={() => excluir(p)} title="Desativar"><Icon nome="trash" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>


      <Janela open={!!detalhe} onOpenChange={(v) => { if (!v) setDetalhe(null); }} titulo={detalhe?.titulo || ''} largura={detalhe?.tipo === 'comparacao' ? 'max-w-4xl' : 'max-w-2xl'}>
        {detalhe?.tipo === 'individual' ? (
          <DetalhesProfissional d={detalhe.dados} aoQuitar={quitar} />
        ) : detalhe?.tipo === 'comparacao' ? (
          <ComparacaoProfissionais sel={detalhe.dados} />
        ) : detalhe?.tipo === 'folgas' ? (
          <div className="text-sm">
            <p className="text-muted-foreground">
              Dias em que <strong className="text-foreground">{detalhe.dados?.nome}</strong> não pode trabalhar. Esses dias ficam bloqueados na tabela de escala e o preenchimento automático os respeita.
            </p>
            <div className="my-3 flex flex-wrap items-center gap-2">
              <input type="date" className={clsx(inputClass, 'w-44')} value={novaFolgaData} onChange={(e) => setNovaFolgaData(e.target.value)} />
              <Button onClick={adicionarFolga}>Adicionar</Button>
              {folgasProf.length ? <span className="text-muted-foreground">ou remova individualmente:</span> : null}
            </div>
            {folgasProf.length ? (
              <ul className="flex flex-wrap gap-2">
                {folgasProf.map((f) => (
                  <li key={f.id} className="inline-flex items-center gap-1">
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium">{fmtBR(f.data)}</span>
                    <Button size="sm" variant="dangerOutline" onClick={() => removerFolga(f.id)} title="Remover"><Icon nome="x" /></Button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">Nenhuma folga cadastrada.</p>}
          </div>
        ) : null}
      </Janela>
    </motion.div>
  );
}

function ItemDetalhe({ rotulo, children, cor }) {
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
      <div className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{rotulo}</div>
      <div className="mt-0.5 font-semibold tabular-nums" style={cor ? { color: cor } : undefined}>{children}</div>
    </div>
  );
}

function DetalhesProfissional({ d, aoQuitar }) {
  const pendentes = (d.semanas_divida || []).filter((s) => s.faltam > 0);
  const comTurnos = (d.por_mes || []).filter((m) => m.t1 + m.t2 > 0);
  return (
    <div className="text-sm">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <ItemDetalhe rotulo="Status">{d.ativo ? <Badge variant="green">Ativo</Badge> : <Badge variant="red">Inativo</Badge>}</ItemDetalhe>
        <ItemDetalhe rotulo="Turnos T1 (total)">{d.turnos_t1_total}</ItemDetalhe>
        <ItemDetalhe rotulo="Turnos T2 (total)">{d.turnos_t2_total}</ItemDetalhe>
        <ItemDetalhe rotulo="Turnos (total)"><span className="text-emerald-600 dark:text-emerald-400">{d.turnos_total}</span></ItemDetalhe>
        <ItemDetalhe rotulo="Valor de todos os turnos">{fmtMoeda(d.valor_total)}</ItemDetalhe>
        <ItemDetalhe rotulo="Já pago"><span className="text-emerald-600 dark:text-emerald-400">{fmtMoeda(d.total_pago)}</span></ItemDetalhe>
        <ItemDetalhe rotulo="Saldo (a receber)" cor={d.saldo > 0 ? 'var(--destructive)' : undefined}>{fmtMoeda(d.saldo)}</ItemDetalhe>
        <ItemDetalhe rotulo="Turnos na semana atual">{d.turnos_t1_semana_atual} T1 · {d.turnos_t2_semana_atual} T2</ItemDetalhe>
        <ItemDetalhe rotulo="Turnos nos últimos 30 dias">{d.turnos_30d}</ItemDetalhe>
        <ItemDetalhe rotulo="Primeira escala">{d.primeira_escala ? fmtBR(d.primeira_escala) : '—'}</ItemDetalhe>
        <ItemDetalhe rotulo="Última escala">{d.ultima_escala ? fmtBR(d.ultima_escala) : '—'}</ItemDetalhe>
      </div>

      {comTurnos.length ? (
        <div className="mt-4">
          <h4 className="mb-2 font-semibold">Turnos por mês (últimos 12)</h4>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-sm">
              <thead><tr className="border-b border-border text-left text-muted-foreground"><th className="px-2 py-1.5 font-semibold">Mês</th><th className="px-2 py-1.5 font-semibold">T1</th><th className="px-2 py-1.5 font-semibold">T2</th><th className="px-2 py-1.5 font-semibold">Total</th></tr></thead>
              <tbody>
                {comTurnos.map((m) => {
                  const [ano, mes] = m.mes.split('-').map(Number);
                  const rotulo = new Date(ano, mes - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
                  return (
                    <tr key={m.mes} className="border-b border-border/60">
                      <td className="px-2 py-1.5 capitalize">{rotulo}</td><td className="px-2 py-1.5">{m.t1}</td><td className="px-2 py-1.5">{m.t2}</td><td className="px-2 py-1.5"><strong>{m.t1 + m.t2}</strong></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="mt-4">
        <h4 className="mb-2 font-semibold">Semanas encerradas com pagamento pendente</h4>
        {pendentes.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-sm">
              <thead><tr className="border-b border-border text-left text-muted-foreground"><th className="px-2 py-1.5 font-semibold">Semana</th><th className="px-2 py-1.5 font-semibold">T1</th><th className="px-2 py-1.5 font-semibold">T2</th><th className="px-2 py-1.5 font-semibold">Devido</th><th className="px-2 py-1.5 font-semibold">Pago</th><th className="px-2 py-1.5 font-semibold">Falta</th><th /></tr></thead>
              <tbody>
                {pendentes.map((s) => (
                  <tr key={s.semana_ref} className="border-b border-border/60">
                    <td className="px-2 py-1.5">{fmtBR(s.semana_ref)}</td>
                    <td className="px-2 py-1.5">{s.t1}</td>
                    <td className="px-2 py-1.5">{s.t2}</td>
                    <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(s.deve)}</td>
                    <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(s.pago)}</td>
                    <td className="px-2 py-1.5 font-semibold text-destructive tabular-nums">{fmtMoeda(s.faltam)}</td>
                    <td className="px-2 py-1.5 text-right">
                      <Button size="sm" onClick={() => aoQuitar(d.id, s.semana_ref, s.faltam)} title="Registrar pagamento desta semana"><Icon nome="coins" /> Quitar</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted-foreground">Nenhuma pendência. Tudo pago. <Icon nome="confetti" /></p>
        )}
      </div>
    </div>
  );
}

function ComparacaoProfissionais({ sel }) {
  if (!sel.length) return <p className="text-sm text-muted-foreground">Nenhum profissional selecionado.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[600px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th className="px-2 py-1.5 font-semibold">Profissional</th><th className="px-2 py-1.5 font-semibold">Status</th><th className="px-2 py-1.5 font-semibold">Salário T1</th><th className="px-2 py-1.5 font-semibold">Salário T2</th><th className="px-2 py-1.5 font-semibold">T1 (total)</th><th className="px-2 py-1.5 font-semibold">T2 (total)</th><th className="px-2 py-1.5 font-semibold">Últimos 30 dias</th><th className="px-2 py-1.5 font-semibold">Devido</th><th className="px-2 py-1.5 font-semibold">Pago</th><th className="px-2 py-1.5 font-semibold">Saldo</th>
          </tr>
        </thead>
        <tbody>
          {sel.map((d) => (
            <tr key={d.id} className="border-b border-border/60">
              <td className="px-2 py-1.5"><strong>{d.nome}</strong></td>
              <td className="px-2 py-1.5">{d.ativo ? <Badge variant="green">Ativo</Badge> : <Badge variant="red">Inativo</Badge>}</td>
              <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(d.salario_t1)}</td>
              <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(d.salario_t2)}</td>
              <td className="px-2 py-1.5"><Badge variant="blue">{d.turnos_t1_total}</Badge></td>
              <td className="px-2 py-1.5"><Badge variant="purple">{d.turnos_t2_total}</Badge></td>
              <td className="px-2 py-1.5">{d.turnos_30d}</td>
              <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(d.valor_total)}</td>
              <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(d.total_pago)}</td>
              <td className={clsx('px-2 py-1.5 font-semibold tabular-nums', d.saldo > 0 ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-400')}>{fmtMoeda(d.saldo)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
