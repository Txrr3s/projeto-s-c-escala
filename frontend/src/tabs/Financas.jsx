import React from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore, confirmar, pedirValor } from '../store';
import { addDays, api, apiDelete, apiPost, fmtBR, fmtDateISO, fmtMoeda, mondayOf, parseISO, semanaLabel } from '../lib/util';
import { Badge, Button, Card, Field, Icon, Kpi, SectionTitle, Seletor, formatoMoeda } from '../components/ui';

export function Financas() {
  const semanaAtualISO = useStore((s) => s.semanaAtualISO);
  const setSemana = useStore((s) => s.setSemanaAtualISO);
  const refreshProfissionais = useStore((s) => s.refreshProfissionais);
  const tick = useStore((s) => s.tick);

  const [linhas, setLinhas] = React.useState([]);
  const [pendencias, setPendencias] = React.useState([]);
  const [historico, setHistorico] = React.useState([]);
  const [grafTipo, setGrafTipo] = React.useState('semana');
  const [grafMetrica, setGrafMetrica] = React.useState('turnos');
  const [grafDados, setGrafDados] = React.useState(null);

  const semanaAtual = parseISO(semanaAtualISO);

  const carregar = React.useCallback(async () => {
    await refreshProfissionais();
    const iso = semanaAtualISO;
    try {
      const [fin, escala] = await Promise.all([
        api(`/api/financeiro?semana=${iso}`),
        api(`/api/escala?semana=${iso}`),
      ]);
      const t1map = {};
      const t2map = {};
      for (const dia of escala.dias) {
        if (dia.prof_t1) t1map[dia.prof_t1] = (t1map[dia.prof_t1] || 0) + 1;
        if (dia.prof_t2) t2map[dia.prof_t2] = (t2map[dia.prof_t2] || 0) + 1;
      }
      setLinhas(fin.profissionais.map((p) => {
        const qtdT1 = t1map[p.id] || 0;
        const qtdT2 = t2map[p.id] || 0;
        return {
          ...p, qtdT1, qtdT2,
          total: qtdT1 + qtdT2,
          deve: qtdT1 * (p.salario_t1 || 0) + qtdT2 * (p.salario_t2 || 0),
          pago: Number(p.pago || 0),
        };
      }));
    } catch (err) {
      toast.error('Erro ao carregar dados da semana: ' + err.message);
    }
    try { setPendencias((await api('/api/pendencias')).pendencias || []); } catch { setPendencias([]); }
    try { setHistorico(await api('/api/pagamentos')); } catch { setHistorico([]); }
    try {
      setGrafDados(await api(`/api/grafico?tipo=${grafTipo}&metrica=${grafMetrica}&semana=${iso}`));
    } catch { setGrafDados(null); }
  }, [semanaAtualISO, grafTipo, grafMetrica, refreshProfissionais]);

  React.useEffect(() => { carregar(); }, [carregar, tick]);

  async function pagar(linha) {
    const faltam = Math.max(0, linha.deve - linha.pago);
    const entrada = await pedirValor(
      'Registrar pagamento',
      <>Profissional: <strong>{linha.nome}</strong> · Semana: {semanaAtualISO} · Devido: <strong>{fmtMoeda(faltam)}</strong></>,
      faltam ? faltam.toFixed(2) : '',
    );
    if (entrada === null) return;
    const valor = Number(String(entrada).replace(',', '.'));
    if (!valor || valor <= 0) return toast.error('Valor inválido.');
    try {
      await apiPost('/api/pagamentos', { profissional_id: linha.id, semana_ref: semanaAtualISO, valor });
      toast.success(`Pagamento de ${fmtMoeda(valor)} registrado.`);
      carregar();
    } catch (err) {
      toast.error('Erro ao registrar pagamento: ' + err.message);
    }
  }

  async function estornar(id) {
    const ok = await confirmar(
      'Estornar pagamento',
      'Deseja estornar este pagamento? O valor volta para em aberto da semana.',
      { textoConfirmar: 'Estornar', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/pagamentos/${id}`);
      toast.success('Pagamento estornado.');
      carregar();
    } catch (err) {
      toast.error('Erro ao estornar: ' + err.message);
    }
  }

  const totalTurnos = linhas.reduce((s, l) => s + l.total, 0);
  const totalDevido = linhas.reduce((s, l) => s + l.deve, 0);
  const totalPago = linhas.reduce((s, l) => s + l.pago, 0);
  const emAberto = Math.max(0, totalDevido - totalPago);
  const rotuloSemana = semanaLabel(semanaAtual);
  const ehValor = grafMetrica === 'valor';
  const estreito = typeof window !== 'undefined' && window.innerWidth < 640;

  const dadosGrafico = grafDados ? grafDados.labels.map((label, i) => ({
    label, T1: grafDados.t1?.[i] ?? 0, T2: grafDados.t2?.[i] ?? 0,
  })) : [];

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <SectionTitle className="mb-0.5">Finanças</SectionTitle>
          <p className="text-sm text-muted-foreground">Fechamento semanal, pagamentos pendentes e histórico.</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Button className="flex-1 sm:flex-none" onClick={() => setSemana(fmtDateISO(addDays(semanaAtual, -7)))}><Icon nome="caret-left" /> Semana</Button>
          <Button className="flex-1 sm:flex-none" variant="primary" onClick={() => setSemana(fmtDateISO(mondayOf(new Date())))}>Semana atual</Button>
          <Button className="flex-1 sm:flex-none" onClick={() => setSemana(fmtDateISO(addDays(semanaAtual, 7)))}>Semana <Icon nome="caret-right" /></Button>
          <span className="w-full text-center text-sm text-muted-foreground sm:w-auto sm:text-left">({rotuloSemana})</span>
        </div>
      </div>

      {pendencias.length > 0 ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <strong><Icon nome="warning" className="text-amber-600 dark:text-amber-400" /> {pendencias.length} pagamento(s) pendente(s)</strong> em semanas encerradas:
          <ul className="mt-1 list-disc pl-5">
            {pendencias.slice(0, 6).map((p, i) => (
              <li key={i}>{p.nome} — semana {fmtBR(p.semana_ref)}: faltam <strong>{fmtMoeda(p.faltam)}</strong></li>
            ))}
          </ul>
          {pendencias.length > 6 ? <p className="mt-1 text-muted-foreground">…e mais {pendencias.length - 6}. Veja os detalhes na aba Cadastro.</p> : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi rotulo="Turnos na semana" valor={totalTurnos} formato={{ maximumFractionDigits: 0 }} icone="calendar-check" />
        <Kpi rotulo="Valor devido" valor={totalDevido} formato={formatoMoeda} icone="coins" />
        <Kpi rotulo="Pago" valor={totalPago} formato={formatoMoeda} icone="check-circle" />
        <Kpi rotulo="Em aberto" valor={emAberto} formato={formatoMoeda} icone="hourglass" cor={emAberto > 0 ? 'var(--destructive)' : 'var(--chart-2)'} />
      </div>

      <Card>
        <h3 className="mb-3 font-semibold">Fechamento da semana <span className="font-medium text-muted-foreground">({rotuloSemana})</span></h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left whitespace-nowrap text-muted-foreground">
                <th className="px-2 py-2 font-semibold">Profissional</th>
                <th className="px-2 py-2 font-semibold">Turnos T1</th>
                <th className="px-2 py-2 font-semibold">Turnos T2</th>
                <th className="px-2 py-2 font-semibold">Total turnos</th>
                <th className="px-2 py-2 font-semibold">Valor devido</th>
                <th className="px-2 py-2 font-semibold">Status</th>
                <th className="px-2 py-2 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {linhas.length === 0 ? (
                <tr><td colSpan={7} className="px-2 py-6 text-center text-muted-foreground">Nenhum profissional cadastrado.</td></tr>
              ) : linhas.map((l) => {
                const faltam = Math.max(0, l.deve - l.pago);
                const status = l.deve === 0
                  ? <span className="text-muted-foreground">— sem turnos</span>
                  : faltam <= 0 ? <Badge variant="green">Pago</Badge>
                  : l.pago > 0 ? <Badge variant="amber">Parcial</Badge>
                  : <Badge variant="red">Pendente</Badge>;
                return (
                  <tr key={l.id} className="border-b border-border/60">
                    <td className="px-2 py-1.5">{l.nome}</td>
                    <td className="px-2 py-1.5">{l.qtdT1}</td>
                    <td className="px-2 py-1.5">{l.qtdT2}</td>
                    <td className="px-2 py-1.5"><strong>{l.total}</strong></td>
                    <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(l.deve)}</td>
                    <td className="px-2 py-1.5">{status}</td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap">
                      {l.deve > 0 && faltam > 0 ? (
                        <Button size="sm" variant="primary" className="min-h-9" onClick={() => pagar(l)}><Icon nome="coins" /> Pagar</Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">
          Fechamento aos domingos: total de turnos da semana × salário do turno. “Devido” considera os turnos agendados de segunda a domingo da semana exibida.
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="mb-3 font-semibold">Gráfico</h3>
          <div className="mb-3 flex flex-wrap gap-3">
            <Field label="Tipo">
              <Seletor
                value={grafTipo}
                onChange={setGrafTipo}
                options={[
                  { value: 'dia', label: 'Por dia (semana atual)' },
                  { value: 'semana', label: 'Por semana (últimas 8)' },
                  { value: 'mes', label: 'Por mês (últimos 12)' },
                  { value: 'ano', label: 'Por ano' },
                ]}
                className="w-52"
              />
            </Field>
            <Field label="Métrica">
              <Seletor
                value={grafMetrica}
                onChange={setGrafMetrica}
                options={[
                  { value: 'turnos', label: 'Nº de turnos' },
                  { value: 'valor', label: 'Valor devido (R$)' },
                ]}
                className="w-44"
              />
            </Field>
          </div>
          <div className="h-70 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dadosGrafico} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: estreito ? 10 : 12, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} interval="preserveStartEnd" tickMargin={4} />
                <YAxis
                  tick={{ fontSize: estreito ? 10 : 12, fill: 'var(--muted-foreground)' }}
                  axisLine={false} tickLine={false}
                  tickFormatter={(v) => (ehValor ? fmtMoeda(v) : v)}
                  width={ehValor ? (estreito ? 62 : 84) : (estreito ? 28 : 36)}
                />
                <Tooltip
                  cursor={{ fill: 'var(--accent)' }}
                  contentStyle={{
                    backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)',
                    border: '1px solid var(--border)', borderRadius: 10, fontSize: 13,
                  }}
                  formatter={(valor, nome) => [ehValor ? fmtMoeda(valor) : `${valor} turno(s)`, nome]}
                />
                <Legend wrapperStyle={{ fontSize: 13 }} />
                <Bar dataKey="T1" stackId="t" name={ehValor ? 'T1 (R$)' : 'Turno 1'} fill="var(--chart-1)" radius={[0, 0, 0, 0]} maxBarSize={48} />
                <Bar dataKey="T2" stackId="t" name={ehValor ? 'T2 (R$)' : 'Turno 2'} fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <h3 className="mb-3 font-semibold">Histórico de pagamentos</h3>
          <div className="tbl-sticky max-h-95 overflow-auto">
            <table className="w-full min-w-[520px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left whitespace-nowrap text-muted-foreground">
                  <th className="px-2 py-2 font-semibold">Data</th>
                  <th className="px-2 py-2 font-semibold">Profissional</th>
                  <th className="px-2 py-2 font-semibold">Semana ref.</th>
                  <th className="px-2 py-2 font-semibold">Valor</th>
                  <th className="px-2 py-2 text-right font-semibold">Ações</th>
                </tr>
              </thead>
              <tbody>
                {historico.length === 0 ? (
                  <tr><td colSpan={5} className="px-2 py-6 text-center text-muted-foreground">Nenhum pagamento registrado.</td></tr>
                ) : historico.map((g) => (
                  <tr key={g.id} className="border-b border-border/60">
                    <td className="px-2 py-1.5">{fmtBR(g.pago_em)}</td>
                    <td className="px-2 py-1.5">{g.nome}</td>
                    <td className="px-2 py-1.5">{fmtBR(g.semana_ref)}</td>
                    <td className="px-2 py-1.5 tabular-nums">{fmtMoeda(g.valor)}</td>
                    <td className="px-2 py-1.5 text-right">
                      <Button size="sm" variant="dangerOutline" title="Estornar" onClick={() => estornar(g.id)}><Icon nome="arrow-u-up-left" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </motion.div>
  );
}
