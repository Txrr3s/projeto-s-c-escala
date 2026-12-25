import React from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { clsx } from 'clsx';
import { useStore, confirmar } from '../store';
import { api, apiDelete, apiPost, apiPut, baixarExportacao, fmtBR, fmtDateISO, fmtMoeda, hojeIso, mesKey, mesLabel } from '../lib/util';
import { Badge, Button, Card, Field, Icon, Kpi, SectionTitle, Seletor, inputClass, formatoMoeda } from '../components/ui';

const catVazio = { nome: '', cor: '#6366f1' };

export function Despesas() {
  const tick = useStore((s) => s.tick);
  const [mes, setMes] = React.useState(() => mesKey(new Date()));
  const [categorias, setCategorias] = React.useState([]);
  const [lancamentos, setLancamentos] = React.useState([]);
  const [resumo, setResumo] = React.useState(null);
  const [filtroCat, setFiltroCat] = React.useState('');
  const [expFormato, setExpFormato] = React.useState('pdf');

  const [catForm, setCatForm] = React.useState(catVazio);
  const [catEditandoId, setCatEditandoId] = React.useState(null);

  const dataPadrao = () => (mes === mesKey(new Date()) ? hojeIso() : `${mes}-01`);
  const [lancForm, setLancForm] = React.useState(null);

  React.useEffect(() => {
    setLancForm({ data: dataPadrao(), categoria_id: '', valor: '', descricao: '', fixo: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes]);

  const carregar = React.useCallback(async () => {
    try {
      const [cats, lancs, res] = await Promise.all([
        api('/api/despesas/categorias'),
        api(`/api/despesas?mes=${mes}`),
        api(`/api/despesas/resumo?mes=${mes}`),
      ]);
      setCategorias(cats);
      setLancamentos(lancs);
      setResumo(res);
      if (filtroCat && !cats.some((c) => String(c.id) === filtroCat)) setFiltroCat('');
    } catch (err) {
      toast.error('Erro ao carregar despesas: ' + err.message);
    }
  }, [mes, filtroCat]);

  React.useEffect(() => { carregar(); }, [carregar, tick]);

  function mudarMes(delta) {
    const [ano, m] = mes.split('-').map(Number);
    setMes(mesKey(new Date(ano, m - 1 + delta, 1)));
  }

  const [anoMes, numMes] = mes.split('-').map(Number);
  const rotuloMes = mesLabel(new Date(anoMes, numMes - 1, 1));
  const diffAnos = (anoMes - new Date().getFullYear()) * 12 + (numMes - 1 - new Date().getMonth());

  async function salvarCategoria(e) {
    e.preventDefault();
    const corpo = { nome: catForm.nome.trim(), cor: catForm.cor };
    if (!corpo.nome) return toast.error('Informe o nome da categoria.');
    try {
      if (catEditandoId) {
        await apiPut(`/api/despesas/categorias/${catEditandoId}`, corpo);
        toast.success('Categoria atualizada!');
      } else {
        await apiPost('/api/despesas/categorias', corpo);
        toast.success('Categoria adicionada!');
      }
      setCatForm(catVazio);
      setCatEditandoId(null);
      carregar();
    } catch (err) {
      toast.error('Erro ao salvar categoria: ' + err.message);
    }
  }

  async function excluirCategoria(cat) {
    const avisos = cat.lancamentos > 0 ? <> junto com <strong>{cat.lancamentos} lançamento(s)</strong> dela</> : null;
    const ok = await confirmar(
      'Excluir categoria',
      <>Deseja excluir a categoria <strong>{cat.nome}</strong>?{avisos}.</>,
      { textoConfirmar: 'Excluir', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/despesas/categorias/${cat.id}`);
      toast.success('Categoria excluída.');
      setCatForm(catVazio);
      setCatEditandoId(null);
      carregar();
    } catch (err) {
      toast.error('Erro ao excluir categoria: ' + err.message);
    }
  }

  async function salvarLancamento(e) {
    e.preventDefault();
    const v = Number(lancForm.valor);
    if (!Number.isFinite(v) || v < 0) return toast.error('Informe um valor válido (número maior ou igual a zero).');
    if (!lancForm.data) return toast.error('Informe a data do gasto.');
    if (!lancForm.categoria_id) return toast.error('Cadastre uma categoria primeiro.');
    const corpo = {
      valor: lancForm.valor,
      data: lancForm.data,
      categoria_id: lancForm.categoria_id,
      descricao: lancForm.descricao.trim(),
      fixo: lancForm.fixo,
    };
    try {
      if (lancForm.id) {
        await apiPut(`/api/despesas/${lancForm.id}`, corpo);
        toast.success('Lançamento atualizado!');
      } else {
        await apiPost('/api/despesas', corpo);
      }
      setLancForm({ data: dataPadrao(), categoria_id: '', valor: '', descricao: '', fixo: false });
      carregar();
    } catch (err) {
      toast.error('Erro ao salvar lançamento: ' + err.message);
    }
  }

  async function excluirLancamento(l) {
    const ok = await confirmar(
      'Excluir lançamento',
      <>Deseja excluir <strong>{fmtMoeda(l.valor)}</strong> de {fmtBR(l.data)} ({l.categoria_nome})?</>,
      { textoConfirmar: 'Excluir', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/despesas/${l.id}`);
      toast.success('Lançamento excluído.');
      carregar();
    } catch (err) {
      toast.error('Erro ao excluir: ' + err.message);
    }
  }

  async function exportarMes() {
    try {
      await baixarExportacao(`/api/exportar/despesas?formato=${expFormato}&mes=${mes}`, `despesas-${mes}.${expFormato}`);
      toast.success('Exportação gerada!');
    } catch (err) {
      toast.error('Erro ao exportar: ' + err.message);
    }
  }

  const listaFiltrada = filtroCat
    ? lancamentos.filter((l) => String(l.categoria_id) === filtroCat)
    : lancamentos;

  let kpiDiff = '—';
  let corDiff;
  if (resumo) {
    const diff = resumo.total - resumo.total_anterior;
    const pct = resumo.total_anterior > 0 ? (diff / resumo.total_anterior) * 100 : null;
    corDiff = diff > 0 ? 'var(--destructive)' : diff < 0 ? 'var(--chart-2)' : undefined;
    kpiDiff = diff === 0
      ? '—'
      : `${diff > 0 ? '+' : ''}${fmtMoeda(diff)}${pct !== null ? ` (${pct.toFixed(1).replace('.', ',')}%)` : ''}`;
  }

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <SectionTitle className="mb-0.5">Despesas</SectionTitle>
          <p className="text-sm text-muted-foreground">Categorias, lançamentos e comparativo com o mês anterior.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => mudarMes(-1)}><Icon nome="caret-left" /> Mês</Button>
          <Button variant="primary" onClick={() => setMes(mesKey(new Date()))}>Mês atual</Button>
          <Button onClick={() => mudarMes(1)}>Mês <Icon nome="caret-right" /></Button>
          <span className="text-sm font-medium capitalize">{rotuloMes}</span>
          {diffAnos === 0 ? <Badge variant="green">mês atual</Badge> : diffAnos > 0 ? <Badge variant="blue">{diffAnos} {diffAnos === 1 ? 'mês à frente' : 'meses à frente'}</Badge> : <Badge variant="amber">{-diffAnos} {-diffAnos === 1 ? 'mês atrás' : 'meses atrás'}</Badge>}
        </div>
      </div>

      {resumo ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi rotulo="Total do mês" valor={resumo.total} formato={formatoMoeda} icone="coins" />
          <Kpi rotulo="Vs. mês anterior" valor={kpiDiff} cor={corDiff} icone="arrows-clockwise" />
          <Kpi rotulo="Gastos fixos" valor={resumo.fixo_total} formato={formatoMoeda} icone="lock" />
          <Kpi rotulo="Gastos variáveis" valor={resumo.variavel_total} formato={formatoMoeda} icone="chart-bar" />
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="mb-3 font-semibold">{catEditandoId ? 'Editar categoria' : 'Nova categoria'}</h3>
          <form onSubmit={salvarCategoria} className="flex flex-wrap items-end gap-3">
            <Field label="Nome" className="min-w-44 grow">
              <input required maxLength={120} placeholder="ex.: Moradia" className={inputClass} value={catForm.nome} onChange={(e) => setCatForm((f) => ({ ...f, nome: e.target.value }))} />
            </Field>
            <Field label="Cor" title="Cor usada na categoria">
              <input type="color" className="h-9.5 w-16 cursor-pointer rounded-lg border border-input bg-background px-1 py-1" value={catForm.cor} onChange={(e) => setCatForm((f) => ({ ...f, cor: e.target.value }))} />
            </Field>
            <Button type="submit" variant="primary">Salvar</Button>
            {catEditandoId ? (
              <Button onClick={() => { setCatForm(catVazio); setCatEditandoId(null); }}>Cancelar</Button>
            ) : null}
          </form>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {categorias.length === 0 ? (
              <span className="text-sm text-muted-foreground">Nenhuma categoria ainda — crie a primeira no formulário acima.</span>
            ) : categorias.map((c) => (
              <span key={c.id} className="inline-flex items-center gap-1.5">
                <Badge title={`${c.lancamentos} lançamento(s)`} className="py-1">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.cor }} />
                  <strong>{c.nome}</strong>
                  <span className="font-normal opacity-70">({c.lancamentos})</span>
                </Badge>
                <Button size="sm" className="h-7 w-7 px-0" title="Editar categoria" onClick={() => { setCatEditandoId(c.id); setCatForm({ nome: c.nome, cor: c.cor }); }}><Icon nome="pencil" /></Button>
                <Button size="sm" variant="dangerOutline" className="h-7 w-7 px-0" title="Excluir categoria" onClick={() => excluirCategoria(c)}><Icon nome="trash" /></Button>
              </span>
            ))}
          </div>
        </Card>

        <Card>
          <h3 className="mb-3 font-semibold">Resumo por categoria <span className="font-medium text-muted-foreground">({rotuloMes})</span></h3>
          {resumo && resumo.categorias.some((c) => c.qtd > 0) ? (
            <div className="flex flex-col gap-2.5">
              {resumo.categorias.filter((c) => c.qtd > 0).map((c) => (
                <div key={c.id} className="grid grid-cols-[84px_1fr_auto] items-center gap-2 text-sm sm:grid-cols-[110px_1fr_auto]">
                  <span className="flex items-center gap-1.5 truncate" title={c.nome}>
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.cor }} />
                    <span className="truncate">{c.nome}</span>
                  </span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <motion.span
                      className="block h-full rounded-full"
                      style={{ background: c.cor }}
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.max(c.pct, 1.5)}%` }}
                      transition={{ duration: 0.5, ease: 'easeOut' }}
                    />
                  </span>
                  <span className="whitespace-nowrap tabular-nums">
                    <strong>{fmtMoeda(c.total)}</strong>{' '}
                    <span className="text-muted-foreground">({c.pct.toFixed(1).replace('.', ',')}% · {c.qtd})</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum lançamento neste mês.</p>
          )}
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 className="font-semibold">{lancForm?.id ? 'Editar lançamento' : 'Lançamentos'}</h3>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Categoria (filtro)">
              <Seletor
                value={filtroCat}
                onChange={setFiltroCat}
                options={[{ value: '', label: 'Todas as categorias' }, ...categorias.map((c) => ({ value: String(c.id), label: c.nome }))]}
                className="w-48"
              />
            </Field>
            <Field label="Formato">
              <Seletor
                value={expFormato}
                onChange={setExpFormato}
                options={[{ value: 'pdf', label: 'PDF' }, { value: 'txt', label: 'TXT' }]}
              />
            </Field>
            <Button onClick={exportarMes} title="Exporta os lançamentos do mês exibido"><Icon nome="download-simple" /> Exportar mês</Button>
          </div>
        </div>

        {lancForm ? (
          <form onSubmit={salvarLancamento} className="mt-4 flex flex-wrap items-end gap-3">
            <Field label="Data">
              <input type="date" required className={inputClass} value={lancForm.data} onChange={(e) => setLancForm((f) => ({ ...f, data: e.target.value }))} />
            </Field>
            <Field label="Categoria">
              <Seletor
                value={lancForm.categoria_id}
                onChange={(v) => setLancForm((f) => ({ ...f, categoria_id: v }))}
                options={categorias.length ? categorias.map((c) => ({ value: String(c.id), label: c.nome })) : [{ value: '', label: '(cadastre uma categoria acima)' }]}
                disabled={!categorias.length}
                className="w-48"
              />
            </Field>
            <Field label="Valor (R$)">
              <input type="number" min="0" step="0.01" required placeholder="0,00" className={inputClass} value={lancForm.valor} onChange={(e) => setLancForm((f) => ({ ...f, valor: e.target.value }))} />
            </Field>
            <Field label="Descrição" className="min-w-44 grow">
              <input maxLength={200} placeholder="ex.: aluguel" className={inputClass} value={lancForm.descricao} onChange={(e) => setLancForm((f) => ({ ...f, descricao: e.target.value }))} />
            </Field>
            <label className="flex h-9.5 cursor-pointer items-center gap-2 text-sm" title="Gasto fixo (aluguel, internet, etc.)">
              <input type="checkbox" checked={lancForm.fixo} onChange={(e) => setLancForm((f) => ({ ...f, fixo: e.target.checked }))} />
              Gasto fixo
            </label>
            <Button type="submit" variant="primary" disabled={!categorias.length}>Salvar</Button>
            {lancForm.id ? (
              <Button onClick={() => setLancForm({ data: dataPadrao(), categoria_id: '', valor: '', descricao: '', fixo: false })}>Cancelar</Button>
            ) : null}
          </form>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-2 py-2 font-semibold">Data</th>
                <th className="px-2 py-2 font-semibold">Categoria</th>
                <th className="px-2 py-2 font-semibold">Descrição</th>
                <th className="px-2 py-2 font-semibold">Tipo</th>
                <th className="px-2 py-2 text-right font-semibold">Valor</th>
                <th className="px-2 py-2 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {listaFiltrada.length === 0 ? (
                <tr><td colSpan={6} className="px-2 py-6 text-center text-muted-foreground">Nenhum lançamento neste mês.</td></tr>
              ) : listaFiltrada.map((l) => (
                <tr key={l.id} className="border-b border-border/60">
                  <td className={clsx('px-2 py-1.5 tabular-nums')}>{fmtBR(l.data)}</td>
                  <td className="px-2 py-1.5">
                    <Badge style={{ background: `${l.categoria_cor}22`, color: l.categoria_cor, borderColor: `${l.categoria_cor}55` }}>
                      <span className="h-2 w-2 rounded-full" style={{ background: l.categoria_cor }} />
                      {l.categoria_nome}
                    </Badge>
                  </td>
                  <td className="px-2 py-1.5">{l.descricao || <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-2 py-1.5">{l.fixo ? <Badge>fixo</Badge> : <span className="text-muted-foreground">variável</span>}</td>
                  <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{fmtMoeda(l.valor)}</td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                    <Button size="sm" className="mr-1" title="Editar" onClick={() => setLancForm({ id: l.id, data: l.data, categoria_id: String(l.categoria_id), valor: l.valor, descricao: l.descricao || '', fixo: Boolean(l.fixo) })}><Icon nome="pencil" /></Button>
                    <Button size="sm" variant="dangerOutline" title="Excluir" onClick={() => excluirLancamento(l)}><Icon nome="trash" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">
          A tabela mostra os lançamentos do mês selecionado no topo. Excluir uma categoria remove todos os lançamentos dela.
        </p>
      </Card>
    </motion.div>
  );
}

export { fmtDateISO };
