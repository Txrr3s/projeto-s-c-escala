import React from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { useStore, confirmar } from '../store';
import {
  addDays, api, apiDelete, apiPost, baixarExportacao, baixarPngTabela, escolherCandidato, fmtBR, fmtDateISO,
  hojeIso, mesKey, mesLabel, mondayOf, pad2, parseISO, registrarExpiracaoSessao, semanaCurta, semanaLabel,
  diffMeses, diffSemanas, DIAS_SEMANA,
} from '../lib/util';
import { Badge, Button, Card, Field, Icon, Janela, Seletor, inputClass } from '../components/ui';
import { clsx } from 'clsx';

const codigoClasses = {
  vazio: 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-dashed',
  t1: 'bg-brand-blue-soft text-brand-blue border-brand-blue/30',
  t2: 'bg-brand-purple-soft text-brand-purple border-brand-purple/30',
};

function SeletorTurno({ dia, turno, profissionais, folgadas, bloqueada, onChange, usuario, ehAdmin }) {
  const valor = turno === 1 ? dia.prof_t1 : dia.prof_t2;
  const estado = !valor ? 'vazio' : turno === 1 ? 't1' : 't2';
  const nomeDe = (id) => profissionais.find((p) => p.id === id)?.nome || 'outro profissional';

  // Profissional: sem lista — botão Entrar (turno livre) / Sair (ela está no turno)
  // e, logo abaixo, um botão "Não posso" para marcar folga nesse dia (vira "Desmarcar folga").
  const [ocupadoFolga, setOcupadoFolga] = React.useState(false);
  if (!ehAdmin) {
    const meuId = usuario?.profissional_id || null;
    const souEu = !!meuId && valor === meuId;
    const minhaFolga = !!meuId && Boolean(folgadas[meuId]?.has(dia.data));
    const baseBtn = 'flex h-11 w-full items-center justify-center rounded-lg border px-2 text-sm font-medium transition-colors sm:h-9 disabled:cursor-not-allowed disabled:opacity-50';
    const btnFolga = 'flex h-8 w-full items-center justify-center rounded-lg px-2 text-xs font-medium text-muted-foreground underline-offset-2 transition-colors hover:bg-accent hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-50';

    async function marcarFolga() {
      const escalada = dia.prof_t1 === meuId || dia.prof_t2 === meuId;
      if (escalada) {
        const ok = await confirmar(
          'Não posso neste dia',
          <>Você está escalada em <strong>{fmtBR(dia.data)}</strong>. Ao marcar folga, você sai do turno desse dia (o administrador pode escalar outra pessoa no lugar).</>,
          { textoConfirmar: 'Marcar folga', perigo: true },
        );
        if (!ok) return;
      }
      setOcupadoFolga(true);
      try {
        const r = await apiPost('/api/folgas/minhas', { data: dia.data });
        toast.success(r.removeuDaEscala ? 'Folga marcada — você saiu do turno do dia.' : 'Folga marcada neste dia.');
        useStore.getState().bumpTick();
      } catch (err) {
        toast.error(err.message);
      } finally {
        setOcupadoFolga(false);
      }
    }

    async function desmarcarFolga() {
      setOcupadoFolga(true);
      try {
        const lista = await api(`/api/folgas?prof_id=${meuId}`);
        const f = lista.find((x) => x.data === dia.data);
        if (f) await apiDelete(`/api/folgas/minhas/${f.id}`);
        toast.success(`Folga de ${fmtBR(dia.data)} desmarcada.`);
        useStore.getState().bumpTick();
      } catch (err) {
        toast.error(err.message);
      } finally {
        setOcupadoFolga(false);
      }
    }

    let principal;
    if (valor && !souEu) {
      principal = (
        <div
          className="flex h-11 w-full items-center justify-center truncate rounded-lg border border-border bg-muted px-2 text-sm font-medium text-muted-foreground sm:h-9"
          title={`Ocupado por ${nomeDe(valor)}`}
        >
          {nomeDe(valor)}
        </div>
      );
    } else if (!meuId) {
      principal = (
        <div className="flex h-11 w-full items-center justify-center rounded-lg border border-dashed border-border bg-muted/50 px-2 text-sm text-muted-foreground sm:h-9">
          — vazio —
        </div>
      );
    } else if (souEu) {
      principal = (
        <button
          type="button"
          disabled={bloqueada}
          onClick={() => onChange(dia.data, turno, null)}
          title="Sair deste turno"
          className={clsx(baseBtn, 'cursor-pointer border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive/10')}
        >
          Sair
        </button>
      );
    } else {
      principal = (
        <button
          type="button"
          disabled={bloqueada || minhaFolga}
          onClick={() => onChange(dia.data, turno, meuId)}
          title={minhaFolga ? 'Você marcou folga neste dia' : 'Entrar neste turno'}
          className={clsx(baseBtn, minhaFolga ? 'border-destructive/50 bg-destructive/10 font-semibold text-destructive' : 'cursor-pointer hover:opacity-80', !minhaFolga && codigoClasses[estado])}
        >
          {minhaFolga ? (<><Icon nome="prohibit" /> Folga</>) : 'Entrar'}
        </button>
      );
    }

    return (
      <div className="flex flex-col gap-1">
        {principal}
        {meuId && !bloqueada ? (
          minhaFolga ? (
            <button type="button" disabled={ocupadoFolga} onClick={desmarcarFolga} title="Desmarcar sua folga neste dia" className={btnFolga}>
              Desmarcar folga
            </button>
          ) : (
            <button type="button" disabled={ocupadoFolga} onClick={marcarFolga} title="Marcar que você não pode neste dia (folga)" className={btnFolga}>
              Não posso
            </button>
          )
        ) : null}
      </div>
    );
  }

  const opcoes = [
    { value: '', label: '— vazio —' },
    ...profissionais
      .filter((p) => p.ativo)
      .map((p) => {
        const folga = Boolean(folgadas[p.id]?.has(dia.data));
        return { value: String(p.id), label: folga ? `${p.nome} (folga)` : p.nome, disabled: folga };
      }),
  ];
  return (
    <Seletor
      value={valor ? String(valor) : ''}
      placeholder="— vazio —"
      options={opcoes}
      disabled={bloqueada}
      onChange={(v) => onChange(dia.data, turno, v ? Number(v) : null)}
      triggerClassName={clsx('h-11 w-full font-medium sm:h-9', codigoClasses[estado])}
    />
  );
}

// Selos de folga do dia: quem está indisponível aparece de primeira (sem abrir dropdown).
// A própria folga (conta profissional) ganha destaque vermelho "Sua folga".
function SelosFolga({ dia, profissionais, folgadas, usuario }) {
  const lista = profissionais.filter((p) => p.ativo && folgadas[p.id]?.has(dia.data));
  if (!lista.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {lista.map((p) => {
        const ehMinha = usuario?.profissional_id === p.id;
        return (
          <Badge
            key={p.id}
            variant={ehMinha ? 'red' : 'amber'}
            title={`${p.nome} está de folga/indisponível em ${fmtBR(dia.data)}`}
          >
            <Icon nome="prohibit" /> {ehMinha ? 'Sua folga' : `${p.nome.split(' ')[0]}: folga`}
          </Badge>
        );
      })}
    </span>
  );
}

function CelulaEscala({ dia, turno, profissionais, folgadas, bloqueada, onChange, usuario, ehAdmin }) {
  return (
    <td className="min-w-44 p-1.5" title={bloqueada ? 'Dia que já passou — somente leitura' : undefined}>
      <SeletorTurno dia={dia} turno={turno} profissionais={profissionais} folgadas={folgadas} bloqueada={bloqueada} onChange={onChange} usuario={usuario} ehAdmin={ehAdmin} />
    </td>
  );
}

function IndicadorPeriodo({ diff, singular, plural }) {
  if (diff === 0) return <Badge variant="green">{singular} atual</Badge>;
  if (diff > 0) return <Badge variant="blue">{diff} {plural} à frente</Badge>;
  return <Badge variant="amber">{-diff} {plural} atrás</Badge>;
}

export function Escala() {
  const usuario = useStore((s) => s.usuario);
  const ehAdmin = usuario?.papel === 'admin';
  const profissionais = useStore((s) => s.profissionais);
  const folgasPorProf = useStore((s) => s.folgasPorProf);
  const disponiveisPorData = useStore((s) => s.disponiveisPorData);
  const vista = useStore((s) => s.vistaEscala);
  const mesAtualISO = useStore((s) => s.mesAtualISO);
  const semanaAtualISO = useStore((s) => s.semanaAtualISO);
  const tick = useStore((s) => s.tick);
  const refreshTudo = useStore((s) => s.refreshTudo);
  const setVista = useStore((s) => s.setVistaEscala);
  const setMes = useStore((s) => s.setMesAtualISO);
  const setSemana = useStore((s) => s.setSemanaAtualISO);
  const setTab = useStore((s) => s.setTab);

  const [dias, setDias] = React.useState([]);
  const [pendencias, setPendencias] = React.useState([]);
  const [consultarData, setConsultarData] = React.useState(hojeIso());
  const [resultadoConsulta, setResultadoConsulta] = React.useState(null);
  const [modalImportar, setModalImportar] = React.useState(false);
  const [modalExportar, setModalExportar] = React.useState(false);
  const [balanceando, setBalanceando] = React.useState(false);

  const mesAtual = parseISO(mesAtualISO);
  const semanaAtual = parseISO(semanaAtualISO);
  const hoje = hojeIso();
  const disponiveis = React.useMemo(() => new Set(disponiveisPorData), [disponiveisPorData]);

  const carregar = React.useCallback(async () => {
    await refreshTudo();
    try {
      const url = vista === 'mes'
        ? `/api/escala/mes/${mesKey(mesAtual)}`
        : `/api/escala?semana=${fmtDateISO(semanaAtual)}`;
      const dados = await api(url);
      setDias(dados.dias);
    } catch (err) {
      toast.error('Erro ao carregar a escala: ' + err.message);
    }
    if (ehAdmin) {
      try {
        const p = await api('/api/pendencias');
        setPendencias(p.pendencias || []);
      } catch { setPendencias([]); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vista, mesAtualISO, semanaAtualISO, ehAdmin]);

  React.useEffect(() => { carregar(); }, [carregar, tick]);

  // Ações vindas da paleta de comandos (Ctrl+K).
  React.useEffect(() => {
    const b = () => balancear();
    const c = () => copiarSemana();
    window.addEventListener('sc:balancear', b);
    window.addEventListener('sc:copiar-semana', c);
    return () => { window.removeEventListener('sc:balancear', b); window.removeEventListener('sc:copiar-semana', c); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dias, profissionais, semanaAtualISO]);

  async function mudarCelula(data, turno, profId) {
    setDias((ds) => ds.map((d) => (d.data === data ? { ...d, [turno === 1 ? 'prof_t1' : 'prof_t2']: profId } : d)));
    try {
      await apiPost('/api/escala', { data, [turno === 1 ? 'prof_t1' : 'prof_t2']: profId });
    } catch (err) {
      toast.error(err.message);
      carregar();
    }
  }

  function moverPeriodo(dir) {
    // Com a restrição ligada, profissionais não voltam antes do período atual.
    if (dir < 0 && restrito) {
      const noLimite = vista === 'mes'
        ? mesAtualISO <= `${hoje.slice(0, 7)}-01`
        : semanaAtualISO <= fmtDateISO(mondayOf(parseISO(hoje)));
      if (noLimite) return;
    }
    if (vista === 'mes') {
      setMes(fmtDateISO(new Date(mesAtual.getFullYear(), mesAtual.getMonth() + dir, 1)));
    } else {
      setSemana(fmtDateISO(addDays(semanaAtual, 7 * dir)));
    }
  }

  function periodoAtual() {
    if (vista === 'mes') {
      const h = new Date();
      setMes(fmtDateISO(new Date(h.getFullYear(), h.getMonth(), 1)));
    } else {
      setSemana(fmtDateISO(mondayOf(new Date())));
    }
  }

  async function copiarSemana() {
    try {
      await apiPost('/api/escala/copiar-semana', {
        origem: fmtDateISO(addDays(semanaAtual, -7)),
        destino: fmtDateISO(semanaAtual),
      });
      toast.success('Semana copiada!');
      carregar();
    } catch (err) {
      toast.error('Erro ao copiar: ' + err.message);
    }
  }

  async function balancear() {
    if (diffSemanas(semanaAtual) < 0) {
      toast.error('Período encerrado: a escala de semanas passadas não pode mais ser editada.');
      return;
    }
    setBalanceando(true);
    try {
      const monday = semanaAtual;
      const chaveMes = mesKey(monday);
      const [mesDados, semDados, anterior] = await Promise.all([
        api(`/api/escala/mes/${chaveMes}`),
        api(`/api/escala?semana=${fmtDateISO(monday)}`),
        api(`/api/escala/dia/${fmtDateISO(addDays(monday, -1))}`),
      ]);
      const contagem = new Map();
      const t2PorDia = new Map();
      const contar = (pid, turno) => {
        const c = contagem.get(pid) || { t1: 0, t2: 0 };
        if (turno === 1) c.t1++; else c.t2++;
        contagem.set(pid, c);
      };
      for (const d of mesDados.dias) {
        if (d.prof_t1) contar(d.prof_t1, 1);
        if (d.prof_t2) { contar(d.prof_t2, 2); t2PorDia.set(d.data, d.prof_t2); }
      }
      if (anterior.prof_t2) t2PorDia.set(anterior.data, anterior.prof_t2);

      const ativos = profissionais.filter((p) => p.ativo);
      if (!ativos.length) { toast.error('Cadastre profissionais antes de balancear.'); return; }
      const temFolga = (pid, iso) => Boolean(folgasPorProf[pid]?.has(iso));
      const totalMes = (pid) => { const c = contagem.get(pid); return c ? c.t1 + c.t2 : 0; };

      let diasAlterados = 0;
      let semCandidato = 0;
      const resumo = new Map();
      for (let i = 0; i < 7; i++) {
        const iso = fmtDateISO(addDays(monday, i));
        if (iso < hoje) continue; // dia que já passou: somente leitura
        const atual = semDados.dias.find((d) => d.data === iso) || { prof_t1: null, prof_t2: null };
        const dia = { t1: atual.prof_t1 || null, t2: atual.prof_t2 || null };
        const ontemT2 = t2PorDia.get(fmtDateISO(addDays(monday, i - 1))) || null;
        const corpo = { data: iso };
        for (const turno of [1, 2]) {
          const chave = turno === 1 ? 't1' : 't2';
          if (dia[chave]) continue;
          const outro = turno === 1 ? 't2' : 't1';
          const escolha = escolherCandidato(ativos, { iso, turno, outroTurnoOcupado: dia[outro] || null, ontemT2, temFolga, totalMes });
          if (!escolha) { semCandidato++; continue; }
          dia[chave] = escolha.id;
          corpo[turno === 1 ? 'prof_t1' : 'prof_t2'] = escolha.id;
          contar(escolha.id, turno);
          resumo.set(escolha.nome, (resumo.get(escolha.nome) || 0) + 1);
        }
        if (Object.keys(corpo).length === 1) continue;
        await apiPost('/api/escala', corpo);
        diasAlterados++;
      }
      if (!diasAlterados) {
        toast.success('Nada a preencher: todas as células desta semana já têm profissional.');
      } else {
        const partes = [...resumo.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR')).map(([nome, n]) => `${nome} ${n}`);
        toast.success(`Semana balanceada (${diasAlterados} dia(s)): ${partes.join(' · ')}${semCandidato ? ` — ${semCandidato} célula(s) sem candidato (folga/conflito)` : ''}`);
      }
      carregar();
    } catch (err) {
      toast.error('Erro ao balancear: ' + err.message);
    } finally {
      setBalanceando(false);
    }
  }

  async function consultarDia() {
    if (!consultarData) return toast.error('Escolha uma data');
    try {
      const dia = await api(`/api/escala/dia/${consultarData}`);
      setResultadoConsulta(dia);
    } catch (err) {
      toast.error(err.message);
    }
  }

  // Restrição do admin (só para profissionais): dias passados somem da tela — o
  // servidor já filtra, e aqui filtramos de novo por segurança.
  const apenasFuturo = useStore((s) => s.escalaApenasAtualEmDiante);
  const restrito = !ehAdmin && apenasFuturo;
  const diasVisiveis = React.useMemo(
    () => (restrito ? dias.filter((d) => d.data >= hoje) : dias),
    [dias, restrito, hoje],
  );

  // Se a restrição ligar com a navegação no passado, volta para o período atual.
  React.useEffect(() => {
    if (!restrito) return;
    const agora = new Date();
    const inicioMes = fmtDateISO(new Date(agora.getFullYear(), agora.getMonth(), 1));
    if (mesAtualISO < inicioMes) setMes(inicioMes);
    const segundaAtual = fmtDateISO(mondayOf(agora));
    if (semanaAtualISO < segundaAtual) setSemana(segundaAtual);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restrito]);

  // Agrupa os dias do mês pelas segundas-feiras (para o rowspan da coluna SEMANA).
  const grupos = React.useMemo(() => {
    const mapa = new Map();
    for (const dia of diasVisiveis) {
      const chave = fmtDateISO(mondayOf(parseISO(dia.data)));
      if (!mapa.has(chave)) mapa.set(chave, []);
      mapa.get(chave).push(dia);
    }
    return [...mapa.entries()];
  }, [diasVisiveis]);

  const estadoNota = React.useMemo(() => {
    if (!diasVisiveis.length) return 'aberto';
    const passados = diasVisiveis.filter((d) => d.data < hoje).length;
    if (passados === 0) return 'aberto';
    if (passados === diasVisiveis.length) return 'encerrado';
    return 'parcial';
  }, [diasVisiveis, hoje]);

  const noPeriodoAtual = vista === 'mes'
    ? mesAtualISO <= `${hoje.slice(0, 7)}-01`
    : semanaAtualISO <= fmtDateISO(mondayOf(parseISO(hoje)));

  const rotuloPeriodo = vista === 'mes' ? mesLabel(mesAtual) : semanaLabel(semanaAtual);
  const indicador = vista === 'mes'
    ? <IndicadorPeriodo diff={diffMeses(mesAtual)} singular="mês" plural="meses" />
    : <IndicadorPeriodo diff={diffSemanas(semanaAtual)} singular="semana" plural="semanas" />;

  const nomeDe = (id) => profissionais.find((p) => p.id === id)?.nome || '—';

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
      {ehAdmin && pendencias.length > 0 ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <Icon nome="warning" className="text-amber-600 dark:text-amber-400" />
          <span>
            <strong>{pendencias.length} pagamento(s) pendente(s)</strong> em semanas já encerradas.
          </span>
          <Button size="sm" onClick={() => setTab('financas')}>Ver em Finanças</Button>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-xl font-bold">
          Escala <span className="font-medium text-muted-foreground">({rotuloPeriodo})</span> {indicador}
        </h2>
      </div>

      {!ehAdmin && usuario?.profissional_nome ? (
        <p className="-mt-2 mb-3 flex items-center gap-1.5 text-sm text-muted-foreground">
          <Icon nome="identification-card" /> Você está escalando como <strong className="text-foreground">{usuario.profissional_nome}</strong>
        </p>
      ) : null}

      {!ehAdmin && !usuario?.profissional_id ? (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
            <Icon nome="warning" className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Sua conta ainda não está vinculada ao seu cadastro de profissional, por isso você só pode consultar a escala.
              Peça ao administrador para vincular sua conta em <strong>Painel Admin → Contas de acesso → Profissional vinculado</strong> —
              aí você poderá se escalar nos dias que escolher e marcar suas próprias folgas.
            </span>
          </div>
      ) : null}

      <div className="mb-4 flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <div className="inline-flex rounded-lg border border-border bg-card p-0.5 max-sm:flex-1" role="group" aria-label="Visualização da escala">
            <button
              type="button" onClick={() => setVista('mes')}
              className={clsx('inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium sm:flex-none', vista === 'mes' ? 'bg-primary text-primary-foreground' : 'hover:bg-accent')}
              title="Montar a escala do mês inteiro"
            ><Icon nome="calendar" /> Mensal</button>
            <button
              type="button" onClick={() => setVista('semana')}
              className={clsx('inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium sm:flex-none', vista === 'semana' ? 'bg-primary text-primary-foreground' : 'hover:bg-accent')}
              title="Visualizar semana a semana"
            ><Icon nome="calendar-check" /> Semanal</button>
          </div>
          <div className="flex flex-1 gap-2 sm:flex-none">
            <Button className="flex-1 sm:flex-none" onClick={() => moverPeriodo(-1)} disabled={restrito && noPeriodoAtual} title={restrito && noPeriodoAtual ? 'Você só vê a escala de hoje em diante' : 'Período anterior'}><Icon nome="caret-left" /> Anterior</Button>
            <Button className="flex-1 sm:flex-none" variant="primary" onClick={periodoAtual} title="Voltar ao período atual">Período atual</Button>
            <Button className="flex-1 sm:flex-none" onClick={() => moverPeriodo(1)} title="Próximo período">Próximo <Icon nome="caret-right" /></Button>
          </div>
        </div>
        {ehAdmin ? (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button className="w-full sm:w-auto" onClick={() => setModalImportar(true)} title="Importa a disponibilidade/folga que as profissionais mandaram no grupo (modelo padrão)">
              <Icon nome="tray-arrow-down" /> Importar do grupo
            </Button>
            <Button className="w-full sm:w-auto" variant="primary" onClick={() => setModalExportar(true)} title="Exporta a escala de um mês ou semana específica">
              <Icon nome="download-simple" /> Exportar escala
            </Button>
          </div>
        ) : null}
      </div>

      {/* Celular: um card por dia (T1/T2 grandes, sem rolagem lateral) */}
      <div className="flex flex-col gap-3 sm:hidden">
        <p className="text-sm text-muted-foreground">Turno 1: 7h–19h · Turno 2: 19h–7h</p>
        {grupos.map(([chaveSegunda, diasGrupo]) => {
          const encerrada = diasGrupo.every((x) => x.data < hoje);
          const atual = diffSemanas(parseISO(chaveSegunda)) === 0;
          return (
            <div key={chaveSegunda} className="flex flex-col gap-2">
              <div className="flex items-center gap-2 pt-1 text-sm font-semibold">
                Semana {semanaCurta(parseISO(chaveSegunda))}
                {atual ? <Badge variant="green">atual</Badge> : null}
                {encerrada ? <Badge variant="amber"><Icon nome="lock" /> encerrada</Badge> : null}
              </div>
              {diasGrupo.map((dia) => {
                const d = parseISO(dia.data);
                const dow = d.getDay();
                const fds = dow === 0 || dow === 6;
                const ehHoje = dia.data === hoje;
                const bloqueada = dia.data < hoje;
                const minhaFolgaDia = !!usuario?.profissional_id && Boolean(folgasPorProf[usuario.profissional_id]?.has(dia.data));
                return (
                  <div key={dia.data} className={clsx('rounded-xl border border-border bg-card p-3 shadow-sm', ehHoje && 'border-hoje bg-hoje/15', minhaFolgaDia && 'border-destructive/50 bg-destructive/5')}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="font-semibold">{DIAS_SEMANA[dow]}</span>
                      <span className="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
                        {fds ? <Badge>fim de semana</Badge> : null}
                        {ehHoje ? <Badge variant="amber">hoje</Badge> : null}
                        {bloqueada ? <Icon nome="lock" className="text-muted-foreground" /> : null}
                        {fmtBR(dia.data)}
                        {disponiveis.has(dia.data) ? <span className="text-emerald-500" title="Disponibilidade declarada no grupo">●</span> : null}
                      </span>
                    </div>
                    <SelosFolga dia={dia} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} />
                    <label className="mb-2 block">
                      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted-foreground uppercase"><Badge variant="blue">Turno 1</Badge> 7h–19h</span>
                      <SeletorTurno dia={dia} turno={1} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} ehAdmin={ehAdmin} bloqueada={bloqueada} onChange={mudarCelula} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted-foreground uppercase"><Badge variant="purple">Turno 2</Badge> 19h–7h</span>
                      <SeletorTurno dia={dia} turno={2} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} ehAdmin={ehAdmin} bloqueada={bloqueada} onChange={mudarCelula} />
                    </label>
                  </div>
                );
              })}
            </div>
          );
        })}
        {diasVisiveis.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Carregando escala…</p> : null}
        <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          {estadoNota === 'encerrado' ? (
            <><Icon nome="lock" /> Período encerrado — somente leitura.</>
          ) : estadoNota === 'parcial' ? (
            <><Icon nome="lock" /> Dias que já passaram ficam somente leitura; de hoje em diante é editável.</>
          ) : (
            'Toque num turno para escalar; deixe vazio para remover. Salvamento automático.'
          )}
          <span className="inline-flex items-center gap-1.5"><Badge variant="amber"><Icon nome="prohibit" /> Nome: folga</Badge> = profissional indisponível no dia.</span>
        </p>
      </div>

      <Card className="max-sm:hidden">
        <h3 className="mb-3 font-semibold">Turno 1: 7h–19h · Turno 2: 19h–7h</h3>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                {vista === 'mes' ? <th className="px-2 py-2 font-semibold">Semana</th> : null}
                <th className="px-2 py-2 font-semibold">Dia</th>
                <th className="px-2 py-2 font-semibold">Data</th>
                <th className="px-2 py-2 font-semibold"><Badge variant="blue">Turno 1</Badge> 7h–19h</th>
                <th className="px-2 py-2 font-semibold"><Badge variant="purple">Turno 2</Badge> 19h–7h</th>
              </tr>
            </thead>
            <tbody>
              {vista === 'mes'
                ? grupos.map(([chaveSegunda, diasGrupo]) =>
                    diasGrupo.map((dia, idx) => {
                      const d = parseISO(dia.data);
                      const dow = d.getDay();
                      const fds = dow === 0 || dow === 6;
                      const ehHoje = dia.data === hoje;
                      const minhaFolgaDia = !!usuario?.profissional_id && Boolean(folgasPorProf[usuario.profissional_id]?.has(dia.data));
                      const encerrada = diasGrupo.every((x) => x.data < hoje);
                      const atual = diffSemanas(parseISO(chaveSegunda)) === 0;
                      return (
                        <tr key={dia.data} className={clsx('border-b border-border/60', ehHoje && 'bg-hoje/20', minhaFolgaDia && 'bg-destructive/5')}>
                          {idx === 0 ? (
                            <td rowSpan={diasGrupo.length} className={clsx('w-36 align-top p-1.5', encerrada && 'bg-gray-soft/60')}>
                              <div className="flex flex-col gap-1 rounded-lg border border-border bg-muted/50 px-2.5 py-2">
                                <span className="text-sm font-semibold">{semanaCurta(parseISO(chaveSegunda))}</span>
                                {atual ? <Badge variant="green">atual</Badge> : null}
                                {encerrada ? <Badge variant="amber"><Icon nome="lock" /> encerrada</Badge> : null}
                              </div>
                            </td>
                          ) : null}
                          <td className={clsx('px-2 py-1.5', fds && 'bg-gray-soft/70 font-medium', ehHoje && 'bg-hoje font-semibold text-black')}>{DIAS_SEMANA[dow]}</td>
                          <td className={clsx('px-2 py-1.5 tabular-nums', fds && 'bg-gray-soft/70 font-medium', ehHoje && 'bg-hoje font-semibold text-black')}>
                            {fmtBR(dia.data)}
                            {disponiveis.has(dia.data) ? <span className="ml-1.5 text-emerald-500" title="Disponibilidade declarada no grupo">●</span> : null}
                            <SelosFolga dia={dia} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} />
                          </td>
                          <CelulaEscala dia={dia} turno={1} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} ehAdmin={ehAdmin} bloqueada={dia.data < hoje} onChange={mudarCelula} />
                          <CelulaEscala dia={dia} turno={2} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} ehAdmin={ehAdmin} bloqueada={dia.data < hoje} onChange={mudarCelula} />
                        </tr>
                      );
                    }),
                  )
                : diasVisiveis.map((dia) => {
                    const d = parseISO(dia.data);
                    const dow = d.getDay();
                    const fds = dow === 0 || dow === 6;
                    const ehHoje = dia.data === hoje;
                    const minhaFolgaDia = !!usuario?.profissional_id && Boolean(folgasPorProf[usuario.profissional_id]?.has(dia.data));
                    return (
                      <tr key={dia.data} className={clsx('border-b border-border/60', ehHoje && 'bg-hoje/20', minhaFolgaDia && 'bg-destructive/5')}>
                        <td className={clsx('px-2 py-1.5', fds && 'bg-gray-soft/70 font-medium', ehHoje && 'bg-hoje font-semibold text-black')}>{DIAS_SEMANA[dow]}</td>
                        <td className={clsx('px-2 py-1.5 tabular-nums', fds && 'bg-gray-soft/70 font-medium', ehHoje && 'bg-hoje font-semibold text-black')}>
                          {fmtBR(dia.data)}
                          {disponiveis.has(dia.data) ? <span className="ml-1.5 text-emerald-500" title="Disponibilidade declarada no grupo">●</span> : null}
                            <SelosFolga dia={dia} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} />
                        </td>
                        <CelulaEscala dia={dia} turno={1} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} ehAdmin={ehAdmin} bloqueada={dia.data < hoje} onChange={mudarCelula} />
                        <CelulaEscala dia={dia} turno={2} profissionais={profissionais} folgadas={folgasPorProf} usuario={usuario} ehAdmin={ehAdmin} bloqueada={dia.data < hoje} onChange={mudarCelula} />
                      </tr>
                    );
                  })}
              {diasVisiveis.length === 0 ? (
                <tr><td colSpan={5} className="px-2 py-8 text-center text-muted-foreground">Carregando escala…</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-[13px] text-muted-foreground">
          {estadoNota === 'encerrado' ? (
            <><Icon nome="lock" /> Período encerrado — somente leitura. Semanas/meses que já passaram não podem mais ser editados.</>
          ) : estadoNota === 'parcial' ? (
            <><Icon nome="lock" /> Dias que já passaram ficam somente leitura; de hoje em diante é editável.</>
          ) : (
            'Selecione o profissional em cada célula para agendar; deixe vazio para remover. Salvamento automático.'
          )}
          <span className="inline-flex items-center gap-1.5"><Badge variant="amber"><Icon nome="prohibit" /> Nome: folga</Badge> = profissional indisponível no dia (a própria folga aparece em vermelho).</span>
        </p>
      </Card>

      {ehAdmin ? (
        <Card className="mt-4">
          <h3 className="mb-3 font-semibold">Consultar um dia específico</h3>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Data">
              <input type="date" className={inputClass} value={consultarData} onChange={(e) => setConsultarData(e.target.value)} />
            </Field>
            <Button variant="primary" onClick={consultarDia}><Icon nome="magnifying-glass" /> Consultar</Button>
          </div>
          {resultadoConsulta ? (
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <Badge variant="blue">Turno 1 (7h–19h): {nomeDe(resultadoConsulta.prof_t1)}</Badge>
              <Badge variant="purple">Turno 2 (19h–7h): {nomeDe(resultadoConsulta.prof_t2)}</Badge>
              <span className="text-muted-foreground">{fmtBR(resultadoConsulta.data)} · {DIAS_SEMANA[parseISO(resultadoConsulta.data).getDay()]}</span>
            </div>
          ) : null}
        </Card>
      ) : null}

      <ImportarModal open={modalImportar} onOpenChange={setModalImportar} semanaAtualISO={semanaAtualISO} mesAtualISO={mesAtualISO} aoAplicar={carregar} />
      <ExportarEscalaModal open={modalExportar} onOpenChange={setModalExportar} profissionais={profissionais} />
    </motion.div>
  );
}

// ---------------- Modal: importar do grupo ----------------
function ImportarModal({ open, onOpenChange, semanaAtualISO, mesAtualISO, aoAplicar }) {
  const [texto, setTexto] = React.useState('');
  const [preview, setPreview] = React.useState(null);
  const [aplicando, setAplicando] = React.useState(false);

  async function gerarModelo(escopo) {
    try {
      const ref = escopo === 'mes' ? mesAtualISO : semanaAtualISO;
      const dados = await api(`/api/importar/modelo?escopo=${escopo}&ref=${ref}`);
      setTexto(dados.texto);
      setPreview(null);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function copiarTexto() {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Texto copiado!');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = texto;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast.success('Texto copiado!');
    }
  }

  async function interpretar() {
    try {
      const dados = await apiPost('/api/importar', { texto });
      setPreview(dados.linhas);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function aplicar() {
    setAplicando(true);
    try {
      const r = await apiPost('/api/importar/aplicar', { texto });
      toast.success(
        `Importado: ${r.pedidos} pedido(s) de folga, ${r.disponiveis} disponibilidade(s), ${r.canceladas} cancelamento(s), ${r.ignoradas} ignorado(s).`,
      );
      setPreview(null);
      aoAplicar?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAplicando(false);
    }
  }

  const versaoEfeito = (e) => ({
    'novo-pedido': ['novo pedido de folga', 'blue'],
    'já-pendente': ['folga já pendente', 'amber'],
    'já-cadastrada': ['folga já cadastrada', 'default'],
    'nova-disponibilidade': ['nova disponibilidade', 'green'],
    'cancela-pendente': ['cancela folga pendente', 'amber'],
    'cancela-folga-ativa': ['cancela folga ativa', 'amber'],
  }[e] || [e, 'default']);

  return (
    <Janela
      open={open}
      onOpenChange={onOpenChange}
      titulo={<><Icon nome="tray-arrow-down" /> Importar do grupo</>}
      largura="max-w-3xl"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Fechar</Button>
          <Button variant="primary" disabled={!preview || aplicando} onClick={aplicar}>
            <Icon nome="check-circle" /> {aplicando ? 'Aplicando…' : 'Aplicar'}
          </Button>
        </>
      }
    >
      <details className="mb-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm leading-relaxed">
        <summary className="cursor-pointer font-medium">Como o sistema lê o texto</summary>
        <ul className="mt-2 list-disc pl-5 text-muted-foreground">
          <li>Uma linha por profissional — o nome antes dos campos é comparado com o cadastro (nome completo, primeiro nome ou começo; acento e maiúscula não importam).</li>
          <li>Campos aceitos: <code>folgo:</code>, <code>folga:</code>, <code>pego:</code>, <code>não posso:</code>, <code>disponho:</code>, <code>posso:</code>, <code>trabalho:</code> — os dois-pontos são opcionais.</li>
          <li>Datas: <code>24</code>, <code>24/12</code>, <code>24/12/2026</code> ou <code>dia 24</code>.</li>
          <li><strong>“folgo/vou pegar”</strong> → pedido de folga na fila de aprovação (painel Minha conta). <strong>“disponho”</strong> → disponibilidade registrada (bolinha ● na tabela).</li>
          <li>Nome desconhecido ou data inválida viram erro apontado com o número da linha — nada é aplicado sem você confirmar no preview.</li>
        </ul>
      </details>

      <div className="mb-3 flex flex-wrap gap-2">
        <Button onClick={() => gerarModelo('semana')}><Icon nome="calendar-check" /> Modelo da semana</Button>
        <Button onClick={() => gerarModelo('mes')}><Icon nome="calendar" /> Modelo do mês</Button>
        <Button onClick={copiarTexto} disabled={!texto}><Icon nome="copy" /> Copiar</Button>
        <Button variant="primary" onClick={interpretar} disabled={!texto.trim()}><Icon nome="magnifying-glass" /> Interpretar</Button>
      </div>

      <Field label="Texto colado do grupo" className="w-full">
        <textarea
          rows={8}
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          placeholder="Cole aqui o texto do grupo — ou gere um modelo acima, mande no grupo e cole a resposta quando voltar"
          value={texto}
          onChange={(e) => { setTexto(e.target.value); setPreview(null); }}
        />
      </Field>

      {preview ? (
        <div className="mt-4 flex flex-col gap-2">
          {preview.map((linha, i) => (
            <div key={i} className="rounded-xl border border-border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">linha {linha.linha}</span>
                <strong>{linha.nome || '(sem nome)'}</strong>
                {linha.folgo.map((d) => <Badge key={`f${d}`} variant="blue">folgo {fmtBR(d)}</Badge>)}
                {linha.disponho.map((d) => <Badge key={`d${d}`} variant="green">disponho {fmtBR(d)}</Badge>)}
              </div>
              {Object.entries(linha.efeitos || {}).map(([chave, efeito]) => {
                const [rotulo, variante] = versaoEfeito(efeito);
                return <div key={chave} className="mt-1"><Badge variant={variante}>{chave.split(':')[1]}: {rotulo}</Badge></div>;
              })}
              {linha.erros?.map((erro, j) => (
                <p key={j} className="mt-1 text-destructive">⚠ {erro}</p>
              ))}
            </div>
          ))}
          {preview.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma linha reconhecida.</p> : null}
        </div>
      ) : null}
    </Janela>
  );
}

// ---------------- Modal: exportar escala ----------------
function ExportarEscalaModal({ open, onOpenChange, profissionais }) {
  const [periodos, setPeriodos] = React.useState({ meses: [], semanas: [] });
  const [tipo, setTipo] = React.useState('mes');
  const [periodo, setPeriodo] = React.useState('');
  const [formato, setFormato] = React.useState('txt');
  const [ocupado, setOcupado] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    api('/api/escala/periodos').then((p) => {
      setPeriodos(p);
      setPeriodo(p.meses[0] || '');
    }).catch(() => {});
  }, [open]);

  React.useEffect(() => {
    setPeriodo((tipo === 'mes' ? periodos.meses : periodos.semanas)[0] || '');
  }, [tipo, periodos]);

  const opcoesPeriodo = (tipo === 'mes' ? periodos.meses : periodos.semanas).map((chave) => ({
    value: chave,
    label: tipo === 'mes' ? mesLabel(parseISO(chave + '-01')) : semanaLabel(parseISO(chave)),
  }));

  function intervalo() {
    if (tipo === 'mes') {
      const [ano, mes] = periodo.split('-').map(Number);
      const ultimo = new Date(ano, mes, 0);
      return { de: `${periodo}-01`, ate: fmtDateISO(ultimo) };
    }
    return { de: periodo, ate: fmtDateISO(addDays(parseISO(periodo), 6)) };
  }

  async function exportar() {
    if (!periodo) return toast.error('Escolha um período.');
    const { de, ate } = intervalo();
    setOcupado(true);
    try {
      if (formato === 'png') {
        const dados = tipo === 'mes' ? await api(`/api/escala/mes/${periodo}`) : await api(`/api/escala?semana=${de}`);
        const nomeDe = (id) => profissionais.find((p) => p.id === id)?.nome || '—';
        await baixarPngTabela({
          titulo: 'Escala de Profissionais',
          subtitulo: `${fmtBR(de)} a ${fmtBR(ate)}`,
          cabecalho: ['Data', 'Dia', 'Turno 1 (7h–19h)', 'Turno 2 (19h–7h)'],
          linhas: dados.dias.map((d) => [fmtBR(d.data), DIAS_SEMANA[parseISO(d.data).getDay()], nomeDe(d.prof_t1), nomeDe(d.prof_t2)]),
          nomeArquivo: tipo === 'mes' ? `escala-${periodo}.png` : `escala-semana-${de}.png`,
        });
      } else {
        const nomeArq = tipo === 'mes' ? `escala-${periodo}.${formato}` : `escala-semana-${de}.${formato}`;
        await baixarExportacao(`/api/exportar/escala?de=${de}&ate=${ate}&formato=${formato}`, nomeArq);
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
      titulo={<><Icon nome="download-simple" /> Exportar escala</>}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="primary" disabled={ocupado || !periodo} onClick={exportar}>
            <Icon nome="download-simple" /> {ocupado ? 'Exportando…' : 'Exportar'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">Escolha o período da escala que deseja exportar.</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Tipo de período">
          <Seletor
            value={tipo}
            onChange={setTipo}
            options={[{ value: 'mes', label: 'Mês' }, { value: 'semana', label: 'Semana' }]}
          />
        </Field>
        <Field label="Qual período">
          <Seletor value={periodo} onChange={setPeriodo} options={opcoesPeriodo} placeholder="Selecione…" />
        </Field>
        <Field label="Formato">
          <Seletor
            value={formato}
            onChange={setFormato}
            options={[
              { value: 'txt', label: 'TXT' },
              { value: 'pdf', label: 'PDF' },
              { value: 'png', label: 'Imagem (WhatsApp)' },
            ]}
          />
        </Field>
      </div>
    </Janela>
  );
}

// Utilizado pelo Cadastro (ajuste automático ao cadastrar folga) — reexportado aqui
// para manter a regra junto da escala.
export async function ajustarFolgaConflitante(profId, iso, { profissionais, folgasPorProf }) {
  const dia = await api(`/api/escala/dia/${iso}`);
  const conflitaT1 = dia.prof_t1 === profId;
  const conflitaT2 = dia.prof_t2 === profId;
  if (!conflitaT1 && !conflitaT2) return null;

  const d = parseISO(iso);
  const mesDados = await api(`/api/escala/mes/${mesKey(d)}`);
  const contagem = new Map();
  const contar = (pid, turno) => {
    const c = contagem.get(pid) || { t1: 0, t2: 0 };
    if (turno === 1) c.t1++; else c.t2++;
    contagem.set(pid, c);
  };
  for (const md of mesDados.dias) {
    if (md.prof_t1) contar(md.prof_t1, 1);
    if (md.prof_t2) contar(md.prof_t2, 2);
  }
  const c = contagem.get(profId);
  if (c) { if (conflitaT1) c.t1--; if (conflitaT2) c.t2--; }

  const diaAnterior = await api(`/api/escala/dia/${fmtDateISO(addDays(d, -1))}`);
  const ontemT2 = diaAnterior.prof_t2 || null;
  const ativos = profissionais.filter((p) => p.ativo);
  const temFolga = (pid, iso2) => Boolean(folgasPorProf[pid]?.has(iso2));
  const totalMes = (pid) => { const cc = contagem.get(pid); return cc ? cc.t1 + cc.t2 : 0; };
  const ocupacao = { t1: conflitaT1 ? null : (dia.prof_t1 || null), t2: conflitaT2 ? null : (dia.prof_t2 || null) };

  const ajustes = [];
  for (const [conflita, turno] of [[conflitaT1, 1], [conflitaT2, 2]]) {
    if (!conflita) continue;
    const outro = turno === 1 ? 't2' : 't1';
    const reposicao = escolherCandidato(ativos, {
      iso, turno, outroTurnoOcupado: ocupacao[outro], ontemT2: turno === 1 ? ontemT2 : null, temFolga, totalMes,
    });
    if (reposicao) {
      await apiPost('/api/escala', { data: iso, [turno === 1 ? 'prof_t1' : 'prof_t2']: reposicao.id });
      ocupacao[turno === 1 ? 't1' : 't2'] = reposicao.id;
      contar(reposicao.id, turno);
      ajustes.push(`T${turno}: ${reposicao.nome}`);
    } else {
      ajustes.push(`T${turno}: sem candidato elegível`);
    }
  }
  return ajustes;
}

export { registrarExpiracaoSessao, pad2 };
