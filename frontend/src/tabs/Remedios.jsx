import React from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { clsx } from 'clsx';
import { useStore, confirmar, pedirValor } from '../store';
import { api, apiDelete, apiPost, apiPut, baixarExportacao, baixarPngTabela } from '../lib/util';
import { Badge, Button, Card, Field, Icon, Janela, PageHeader, Seletor, inputClass } from '../components/ui';

const formVazio = { nome: '', dose: '', obs: '' };

/** A tela/exportação não mostram o dia: o mesmo horário em vários dias conta uma vez só. */
function semDuplicarDias(lista) {
  const vistos = new Map();
  for (const i of lista) {
    const chave = `${i.rotina_id}|${i.hora}|${i.remedio_id}`;
    if (!vistos.has(chave)) vistos.set(chave, i);
  }
  return [...vistos.values()];
}

export function Remedios() {
  const tick = useStore((s) => s.tick);
  const [catalogo, setCatalogo] = React.useState([]);
  const [rotinas, setRotinas] = React.useState([]);
  const [itens, setItens] = React.useState([]);
  const [busca, setBusca] = React.useState('');
  const [form, setForm] = React.useState(formVazio);
  const [editandoId, setEditandoId] = React.useState(null);
  const [rotinaSelId, setRotinaSelId] = React.useState(() => {
    const salvo = Number(localStorage.getItem('sc-rotina-remedio'));
    return Number.isFinite(salvo) && salvo > 0 ? salvo : null;
  });
  const [itemForm, setItemForm] = React.useState({ hora: '', remedio_id: '' });
  const [modalExportar, setModalExportar] = React.useState(false);

  const carregar = React.useCallback(async () => {
    try {
      const [cat, rot] = await Promise.all([api('/api/remedios'), api('/api/remedios/rotinas')]);
      setCatalogo(cat);
      setRotinas(rot.rotinas);
      setItens(rot.itens);
      setRotinaSelId((atual) => {
        if (atual && rot.rotinas.some((r) => r.id === atual)) return atual;
        const primeira = rot.rotinas[0]?.id ?? null;
        if (primeira) localStorage.setItem('sc-rotina-remedio', String(primeira));
        return primeira;
      });
    } catch (err) {
      toast.error('Erro ao carregar remédios: ' + err.message);
    }
  }, []);

  React.useEffect(() => { carregar(); }, [carregar, tick]);

  React.useEffect(() => {
    if (rotinaSelId) localStorage.setItem('sc-rotina-remedio', String(rotinaSelId));
  }, [rotinaSelId]);

  const itensDaRotina = React.useMemo(
    () => semDuplicarDias(itens.filter((i) => i.rotina_id === rotinaSelId))
      .sort((a, b) => a.hora.localeCompare(b.hora) || a.remedio_nome.localeCompare(b.remedio_nome, 'pt-BR')),
    [itens, rotinaSelId],
  );

  // Linhas da tabela: uma por horário, com os remédios daquele horário em chips.
  const horariosDaRotina = React.useMemo(() => {
    const mapa = new Map();
    for (const i of itensDaRotina) {
      if (!mapa.has(i.hora)) mapa.set(i.hora, []);
      mapa.get(i.hora).push(i);
    }
    return [...mapa.entries()];
  }, [itensDaRotina]);

  async function salvarRemedio(e) {
    e.preventDefault();
    const corpo = { nome: form.nome.trim(), dose: form.dose.trim(), obs: form.obs.trim() };
    if (!corpo.nome) return toast.error('Informe o nome do remédio.');
    try {
      if (editandoId) {
        await apiPut(`/api/remedios/${editandoId}`, corpo);
        toast.success('Remédio atualizado!');
      } else {
        await apiPost('/api/remedios', corpo);
        toast.success('Remédio adicionado!');
      }
      setForm(formVazio);
      setEditandoId(null);
      carregar();
    } catch (err) {
      toast.error('Erro ao salvar: ' + err.message);
    }
  }

  async function excluirRemedio(r) {
    const ok = await confirmar(
      'Excluir remédio',
      <>Deseja excluir <strong>{r.nome}</strong>? Ele sai também das rotinas ({r.usos} uso(s)).</>,
      { textoConfirmar: 'Excluir', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/remedios/${r.id}`);
      toast.success('Remédio excluído.');
      carregar();
    } catch (err) {
      toast.error('Erro ao excluir: ' + err.message);
    }
  }

  async function novaRotina() {
    const nome = await pedirValor('Nova rotina', 'Nome da rotina (ex.: Dias úteis, Fim de semana):');
    if (!nome || !String(nome).trim()) return;
    try {
      const r = await apiPost('/api/remedios/rotinas', { nome: String(nome).trim() });
      toast.success('Rotina criada!');
      await carregar();
      if (r.id) setRotinaSelId(r.id);
    } catch (err) {
      toast.error('Erro ao criar rotina: ' + err.message);
    }
  }

  async function renomearRotina() {
    const atual = rotinas.find((r) => r.id === rotinaSelId);
    if (!atual) return;
    const nome = await pedirValor('Renomear rotina', 'Novo nome:', atual.nome);
    if (!nome || !String(nome).trim()) return;
    try {
      await apiPut(`/api/remedios/rotinas/${atual.id}`, { nome: String(nome).trim() });
      toast.success('Rotina renomeada.');
      carregar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function excluirRotina() {
    const atual = rotinas.find((r) => r.id === rotinaSelId);
    if (!atual) return;
    const ok = await confirmar(
      'Excluir rotina',
      <>Deseja excluir a rotina <strong>{atual.nome}</strong> e todos os seus horários?</>,
      { textoConfirmar: 'Excluir', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/remedios/rotinas/${atual.id}`);
      toast.success('Rotina excluída.');
      setRotinaSelId(null);
      carregar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function adicionarItem(e) {
    e.preventDefault();
    if (!rotinaSelId) return toast.error('Selecione (ou crie) uma rotina primeiro.');
    if (!itemForm.hora) return toast.error('Informe a hora (HH:MM).');
    if (!itemForm.remedio_id) return toast.error('Escolha um remédio.');
    try {
      // Sem dia na tela: o horário vale para todos os dias (o dia não é exibido).
      const corpo = { hora: itemForm.hora, remedio_id: Number(itemForm.remedio_id), todos_dias: true };
      const r = await apiPost(`/api/remedios/rotinas/${rotinaSelId}/itens`, corpo);
      toast.success(r.adicionados ? 'Horário adicionado!' : 'Esse horário já estava na rotina.');
      carregar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function removerItem(item) {
    try {
      // A tela não mostra o dia: remover apaga o horário em todos os dias de uma vez.
      const iguais = itens.filter((i) => i.rotina_id === item.rotina_id && i.hora === item.hora && i.remedio_id === item.remedio_id);
      for (const i of iguais) await apiDelete(`/api/remedios/itens/${i.id}`);
      toast.success('Horário removido.');
      carregar();
    } catch (err) {
      toast.error('Erro ao remover: ' + err.message);
    }
  }

  const visiveis = catalogo.filter((r) => r.nome.toLowerCase().includes(busca.toLowerCase()));

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex flex-col gap-4">
      <PageHeader titulo="Remédios" subtitulo="Catálogo de remédios e horários organizados por rotina." />

      <Card>
        <h3 className="mb-3 font-semibold">{editandoId ? 'Editar remédio' : 'Adicionar remédio'}</h3>
        <form onSubmit={salvarRemedio} className="flex flex-wrap items-end gap-3">
          <Field label="Nome" className="min-w-52 grow-[2]">
            <input required maxLength={120} placeholder="Nome do remédio" className={inputClass} value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} />
          </Field>
          <Field label="Dose">
            <input maxLength={80} placeholder="ex.: 1 comprimido" className={inputClass} value={form.dose} onChange={(e) => setForm((f) => ({ ...f, dose: e.target.value }))} />
          </Field>
          <Field label="Observações" className="min-w-44 grow-[2]">
            <input maxLength={200} placeholder="ex.: tomar com água" className={inputClass} value={form.obs} onChange={(e) => setForm((f) => ({ ...f, obs: e.target.value }))} />
          </Field>
          <Button type="submit" variant="primary">Salvar</Button>
          {editandoId ? (
            <Button onClick={() => { setForm(formVazio); setEditandoId(null); }}>Cancelar</Button>
          ) : null}
        </form>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">Remédios cadastrados</h3>
          <input type="search" placeholder="Buscar..." className={clsx(inputClass, 'w-44')} value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-2 py-2 font-semibold">Nome</th>
                <th className="px-2 py-2 font-semibold">Dose</th>
                <th className="px-2 py-2 font-semibold">Observações</th>
                <th className="px-2 py-2 font-semibold">Usos nas rotinas</th>
                <th className="px-2 py-2 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.length === 0 ? (
                <tr><td colSpan={5} className="px-2 py-6 text-center text-muted-foreground">Nenhum remédio encontrado.</td></tr>
              ) : visiveis.map((r) => (
                <tr key={r.id} className="border-b border-border/60">
                  <td className="px-2 py-1.5 font-medium">{r.nome}</td>
                  <td className="px-2 py-1.5">{r.dose || <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-2 py-1.5">{r.obs || <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-2 py-1.5">{r.usos}</td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                    <Button size="sm" className="mr-1" title="Editar" onClick={() => { setEditandoId(r.id); setForm({ nome: r.nome, dose: r.dose || '', obs: r.obs || '' }); }}><Icon nome="pencil" /></Button>
                    <Button size="sm" variant="dangerOutline" title="Excluir" onClick={() => excluirRemedio(r)}><Icon nome="trash" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 className="font-semibold">Rotinas de horários</h3>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Rotina">
              <Seletor
                value={rotinaSelId ? String(rotinaSelId) : ''}
                onChange={(v) => setRotinaSelId(v ? Number(v) : null)}
                options={rotinas.map((r) => ({ value: String(r.id), label: r.nome }))}
                placeholder="(nenhuma rotina)"
                className="w-52"
              />
            </Field>
            <Button onClick={novaRotina}><Icon nome="plus-circle" /> Nova rotina</Button>
            <Button onClick={renomearRotina} disabled={!rotinaSelId}><Icon nome="pencil" /> Renomear</Button>
            <Button variant="dangerOutline" onClick={excluirRotina} disabled={!rotinaSelId}><Icon nome="trash" /> Excluir</Button>
            <Button variant="primary" onClick={() => setModalExportar(true)}><Icon nome="download-simple" /> Exportar</Button>
          </div>
        </div>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Cada rotina é independente — crie quantas quiser. Vários remédios podem compartilhar o mesmo horário.
        </p>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="w-24 px-2 py-2 font-semibold">Hora</th>
                <th className="px-2 py-2 font-semibold">Remédios</th>
              </tr>
            </thead>
            <tbody>
              {!horariosDaRotina.length ? (
                <tr>
                  <td colSpan={2} className="px-2 py-6 text-center text-muted-foreground">
                    Nenhum horário nesta rotina — adicione um no formulário abaixo.
                  </td>
                </tr>
              ) : horariosDaRotina.map(([hora, doHorario]) => (
                <tr key={hora} className="border-b border-border/60">
                  <td className="px-2 py-1.5 font-medium tabular-nums">{hora}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap gap-1.5">
                      {doHorario.map((i) => (
                        <Badge key={i.id} variant="purple" className="gap-1.5 py-1 pr-1 pl-2.5 text-[13px]">
                          {i.remedio_nome}
                          {i.remedio_dose ? <span className="opacity-70">({i.remedio_dose})</span> : null}
                          <button
                            type="button"
                            className="ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-destructive/20"
                            title="Remover horário"
                            onClick={() => removerItem(i)}
                          ><Icon nome="x" /></button>
                        </Badge>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={adicionarItem} className="mt-4 flex flex-wrap items-end gap-3">
          <Field label="Hora">
            <input type="time" step="60" className={inputClass} value={itemForm.hora} onChange={(e) => setItemForm((f) => ({ ...f, hora: e.target.value }))} />
          </Field>
          <Field label="Remédio">
            <Seletor
              value={itemForm.remedio_id}
              onChange={(v) => setItemForm((f) => ({ ...f, remedio_id: v }))}
              options={catalogo.map((r) => ({ value: String(r.id), label: r.dose ? `${r.nome} — ${r.dose}` : r.nome }))}
              placeholder="(cadastre um remédio acima)"
              className="w-56"
            />
          </Field>
          <Button type="submit" variant="primary"><Icon nome="plus-circle" /> Adicionar horário</Button>
        </form>
      </Card>

      <ExportarRemediosModal open={modalExportar} onOpenChange={setModalExportar} rotinas={rotinas} itens={itens} rotinaSelId={rotinaSelId} />
    </motion.div>
  );
}

function ExportarRemediosModal({ open, onOpenChange, rotinas, itens, rotinaSelId }) {
  const [rotinaId, setRotinaId] = React.useState('');
  const [formato, setFormato] = React.useState('txt');
  const [ocupado, setOcupado] = React.useState(false);

  React.useEffect(() => {
    if (open) setRotinaId(rotinaSelId ? String(rotinaSelId) : '');
  }, [open, rotinaSelId]);

  async function exportar() {
    setOcupado(true);
    try {
      if (formato === 'png') {
        const nomeRotina = rotinas.find((r) => String(r.id) === rotinaId)?.nome || 'Todas as rotinas';
        const daRotina = rotinaId ? itens.filter((i) => String(i.rotina_id) === rotinaId) : itens;
        const linhas = semDuplicarDias(daRotina)
          .sort((a, b) => a.hora.localeCompare(b.hora) || a.remedio_nome.localeCompare(b.remedio_nome, 'pt-BR'))
          .map((i) => [i.hora, i.remedio_nome, i.remedio_dose || '—']);
        await baixarPngTabela({
          titulo: 'Remédios',
          subtitulo: `Rotina: ${nomeRotina}`,
          cabecalho: ['Hora', 'Remédio', 'Dose'],
          linhas,
          nomeArquivo: 'remedios.png',
        });
      } else {
        const q = rotinaId ? `&rotina_id=${rotinaId}` : '';
        await baixarExportacao(`/api/exportar/remedios?formato=${formato}${q}`, `remedios.${formato}`);
      }
      toast.success('Exportação gerada!');
      onOpenChange(false);
    } catch (err) {
      toast.error('Erro ao exportar: ' + err.message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Janela
      open={open}
      onOpenChange={onOpenChange}
      titulo={<><Icon nome="download-simple" /> Exportar remédios</>}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="primary" disabled={ocupado} onClick={exportar}><Icon nome="download-simple" /> Exportar</Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">Escolha a rotina (ou todas) e o formato do relatório.</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Rotina">
          <Seletor
            value={rotinaId}
            onChange={setRotinaId}
            options={[{ value: '', label: 'Todas as rotinas' }, ...rotinas.map((r) => ({ value: String(r.id), label: r.nome }))]}
            className="w-56"
          />
        </Field>
        <Field label="Formato">
          <Seletor
            value={formato}
            onChange={setFormato}
            options={[{ value: 'txt', label: 'TXT' }, { value: 'pdf', label: 'PDF' }, { value: 'png', label: 'Imagem (WhatsApp)' }]}
          />
        </Field>
      </div>
    </Janela>
  );
}
