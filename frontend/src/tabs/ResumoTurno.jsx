import React from 'react';
import { toast } from 'sonner';
import { clsx } from 'clsx';
import { useStore, confirmar } from '../store';
import {
  addDays, api, apiDelete, apiPost, apiPut, DIAS_SEMANA, fmtBR, hojeIso, parseISO,
} from '../lib/util';
import { Badge, Button, Card, Field, Icon, Janela, PageHeader, Seletor, inputClass } from '../components/ui';

const MAX_ARQUIVO_MB = 200;

function fmtTamanho(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function dataPorExtenso(iso) {
  const d = parseISO(iso);
  const diaSemana = DIAS_SEMANA[d.getDay()];
  return `${diaSemana[0].toUpperCase()}${diaSemana.slice(1)}, ${fmtBR(iso)}`;
}

// Miniatura de arquivo ainda não enviado (revoga a URL temporária ao sair da tela).
function MiniaturaNova({ arquivo }) {
  const url = React.useMemo(() => URL.createObjectURL(arquivo), [arquivo]);
  React.useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return arquivo.type.startsWith('video')
    ? <video src={url} className="aspect-square w-full object-cover" muted playsInline preload="metadata" />
    : <img src={url} alt={arquivo.name} className="aspect-square w-full object-cover" />;
}

// Envia multipart (foto/vídeo) reaproveitando o tratamento de 401 da sessão.
async function enviarMultipart(url, formData) {
  const res = await fetch(url, { method: 'POST', credentials: 'same-origin', body: formData });
  const dados = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error('Não autenticado.');
  if (!res.ok) throw new Error(dados.erro || `HTTP ${res.status}`);
  return dados;
}

export function ResumoTurno() {
  const usuario = useStore((s) => s.usuario);
  const tick = useStore((s) => s.tick);
  const profissionais = useStore((s) => s.profissionais);
  const refreshProfissionais = useStore((s) => s.refreshProfissionais);
  const bumpTick = useStore((s) => s.bumpTick);
  const ehAdmin = usuario?.papel === 'admin';

  const [profId, setProfId] = React.useState(() => usuario?.profissional_id || null);
  const [turnos, setTurnos] = React.useState([]);
  const [turnoSel, setTurnoSel] = React.useState(null); // { data, turno }
  const [resumoAtual, setResumoAtual] = React.useState(null);
  const [historico, setHistorico] = React.useState([]);
  const [titulo, setTitulo] = React.useState('');
  const [texto, setTexto] = React.useState('');
  const [arquivos, setArquivos] = React.useState([]); // File[] novos, ainda não enviados
  const [salvando, setSalvando] = React.useState(false);
  const [obsTexto, setObsTexto] = React.useState(''); // observação interna do admin (só admin vê)
  const [obsSalvando, setObsSalvando] = React.useState(false);
  const [carregando, setCarregando] = React.useState(true);
  const [anexoAberto, setAnexoAberto] = React.useState(null);
  const inputArquivoRef = React.useRef(null);

  React.useEffect(() => { refreshProfissionais(); }, [refreshProfissionais]);

  // Admin sem vínculo escolhe de quem é o turno; profissional vinculada é sempre ela.
  React.useEffect(() => {
    if (!ehAdmin) setProfId(usuario?.profissional_id || null);
    else if (!profId && profissionais.length) {
      const primeiroAtivo = profissionais.find((p) => p.ativo) || profissionais[0];
      if (primeiroAtivo) setProfId(primeiroAtivo.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ehAdmin, usuario?.profissional_id, profissionais]);

  const chaveTurno = (t) => `${t.data}|${t.turno}`;
  const turnoSelRef = React.useRef(null);
  React.useEffect(() => { turnoSelRef.current = turnoSel; }, [turnoSel]);

  const carregar = React.useCallback(async (manterSel = true) => {
    if (!profId) { setCarregando(false); return; }
    setCarregando(true);
    try {
      const [meus, lista] = await Promise.all([
        api(`/api/resumos/meus-turnos?prof_id=${profId}`),
        api(`/api/resumos?prof_id=${profId}`),
      ]);
      setTurnos(meus.turnos || []);
      setHistorico(lista || []);
      const selAtual = turnoSelRef.current;
      const aindaExiste = selAtual && (
        (meus.turnos || []).some((t) => t.data === selAtual.data && t.turno === selAtual.turno)
        || lista.some((r) => r.data === selAtual.data && r.turno === selAtual.turno)
      );
      let escolhido = aindaExiste ? selAtual : null;
      if (!escolhido) {
        // Padrão: o turno que está acontecendo agora; senão o de hoje; senão o mais recente já encerrado.
        // (A lista só traz turnos já começados — futuros nem aparecem.)
        const hoje = meus.hoje || hojeIso();
        escolhido = (meus.turnos || []).find((t) => t.ehAtual)
          || (meus.turnos || []).find((t) => t.ehHoje)
          || (meus.turnos || []).find((t) => t.data <= hoje)
          || null;
        if (escolhido) escolhido = { data: escolhido.data, turno: escolhido.turno };
      }
      setTurnoSel(escolhido);
    } catch (err) {
      toast.error('Erro ao carregar: ' + err.message);
    } finally {
      setCarregando(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profId]);

  React.useEffect(() => { carregar(false); }, [carregar, tick]);

  // Ao trocar de turno (ou de profissional), preenche título/texto com o resumo salvo.
  // Recargas ao vivo (SSE) NÃO podem sobrescrever o que está sendo digitado:
  // se o formulário está "sujo" e o resumo exibido é o mesmo, só atualiza os metadados/anexos.
  const sujoRef = React.useRef(false);
  const resumoCarregadoIdRef = React.useRef(null);
  React.useEffect(() => {
    const r = turnoSel
      ? historico.find((x) => x.data === turnoSel.data && x.turno === turnoSel.turno)
      : null;
    setResumoAtual(r || null);
    const mesmoResumo = (r?.id || null) === resumoCarregadoIdRef.current;
    if (!(sujoRef.current && mesmoResumo)) {
      setTitulo(r?.titulo || '');
      setTexto(r?.texto || '');
      setArquivos([]);
      sujoRef.current = false;
      if (inputArquivoRef.current) inputArquivoRef.current.value = '';
    }
    resumoCarregadoIdRef.current = r?.id || null;
  }, [turnoSel, historico]);

  // Admin abriu o turno → resumo vira lido (baixa o indicativo na aba/listas).
  // Uma vez por versão do resumo: se a profissional editar de novo, volta a não lido e marca outra vez.
  const marcadosRef = React.useRef(new Map()); // resumoId -> atualizado_em já marcado
  React.useEffect(() => {
    if (!ehAdmin || !resumoAtual || !resumoAtual.nao_lido) return;
    if (marcadosRef.current.get(resumoAtual.id) === resumoAtual.atualizado_em) return;
    marcadosRef.current.set(resumoAtual.id, resumoAtual.atualizado_em);
    apiPost(`/api/resumos/${resumoAtual.id}/marcar-lido`, {})
      .then(() => bumpTick())
      .catch(() => { /* mantém o indicativo; tenta de novo ao reabrir */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ehAdmin, resumoAtual]);

  const turnoInfo = turnoSel
    ? turnos.find((t) => t.data === turnoSel.data && t.turno === turnoSel.turno)
    : null;
  const nomeProf = profissionais.find((p) => p.id === Number(profId))?.nome || usuario?.profissional_nome || '';

  // Observação do admin: carrega a do turno selecionado ao trocar de turno/profissional.
  React.useEffect(() => {
    setObsTexto(turnoInfo?.obs_admin || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnoSel, profId]);

  async function salvarObsAdmin(e) {
    e.preventDefault();
    if (!turnoSel || !profId) return;
    setObsSalvando(true);
    try {
      await apiPut('/api/resumos/observacoes', {
        prof_id: Number(profId), data: turnoSel.data, turno: turnoSel.turno, texto: obsTexto,
      });
      toast.success(obsTexto.trim() ? 'Observação do admin salva.' : 'Observação do admin removida.');
      bumpTick();
    } catch (err) {
      toast.error('Erro ao salvar a observação: ' + err.message);
    } finally {
      setObsSalvando(false);
    }
  }

  function escolherArquivos(lista) {
    const novos = [...lista];
    const invalidos = novos.filter((f) => !/^(image|video)\//.test(f.type) && !/\.(jpe?g|png|webp|gif|mp4|webm|mov|3gp)$/i.test(f.name));
    if (invalidos.length) {
      toast.error('Só são aceitos arquivos de imagem ou vídeo.');
      return;
    }
    const grandes = novos.filter((f) => f.size > MAX_ARQUIVO_MB * 1024 * 1024);
    if (grandes.length) {
      toast.error(`"${grandes[0].name}" passa do limite de ${MAX_ARQUIVO_MB} MB.`);
      return;
    }
    sujoRef.current = true;
    setArquivos((prev) => [...prev, ...novos].slice(0, 10));
  }

  async function salvar(e) {
    e.preventDefault();
    if (!turnoSel) return toast.error('Escolha um turno seu primeiro.');
    if (!titulo.trim() && !texto.trim() && !arquivos.length && !resumoAtual) {
      return toast.error('Escreva o resumo ou anexe uma foto/vídeo.');
    }
    setSalvando(true);
    try {
      if (resumoAtual) {
        await apiPut(`/api/resumos/${resumoAtual.id}`, { titulo: titulo.trim(), texto: texto.trim() });
        if (arquivos.length) {
          const fd = new FormData();
          arquivos.forEach((f) => fd.append('anexos', f));
          await enviarMultipart(`/api/resumos/${resumoAtual.id}/anexos`, fd);
        }
        toast.success('Resumo do turno atualizado!');
      } else {
        const fd = new FormData();
        fd.append('data', turnoSel.data);
        fd.append('turno', String(turnoSel.turno));
        fd.append('prof_id', String(profId));
        fd.append('titulo', titulo.trim());
        fd.append('texto', texto.trim());
        arquivos.forEach((f) => fd.append('anexos', f));
        await enviarMultipart('/api/resumos', fd);
        toast.success('Resumo do turno salvo!');
      }
      setArquivos([]);
      sujoRef.current = false; // salvou: a próxima recarga já pode ressincronizar os campos
      bumpTick();
      await carregar(true);
    } catch (err) {
      toast.error('Erro ao salvar: ' + err.message);
    } finally {
      setSalvando(false);
    }
  }

  async function excluirResumo() {
    if (!resumoAtual) return;
    const ok = await confirmar(
      'Excluir resumo do turno',
      <>Excluir o resumo de <strong>{fmtBR(resumoAtual.data)} (T{resumoAtual.turno})</strong>, incluindo os {resumoAtual.anexos?.length || 0} anexo(s) (fotos/vídeos)?</>,
      { textoConfirmar: 'Excluir', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/resumos/${resumoAtual.id}`);
      toast.success('Resumo excluído.');
      bumpTick();
      await carregar(true);
    } catch (err) {
      toast.error('Erro ao excluir: ' + err.message);
    }
  }

  async function excluirAnexo(anexo) {
    const ok = await confirmar(
      'Excluir anexo',
      <>Excluir o arquivo <strong>{anexo.nome_original}</strong> deste resumo?</>,
      { textoConfirmar: 'Excluir', perigo: true },
    );
    if (!ok) return;
    try {
      await apiDelete(`/api/resumos/anexos/${anexo.id}`);
      toast.success('Anexo excluído.');
      bumpTick();
      await carregar(true);
    } catch (err) {
      toast.error('Erro ao excluir: ' + err.message);
    }
  }

  if (!ehAdmin && !usuario?.profissional_id) {
    return (
      <div>
        <PageHeader titulo="Resumo do turno" subtitulo="Relate como foi o seu turno e anexe fotos/vídeos." />
        <Card className="flex items-start gap-2 border-amber-500/40 bg-amber-500/10 text-sm">
          <Icon nome="warning" className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            Sua conta ainda não está vinculada ao seu cadastro de profissional, por isso você não tem turnos
            para resumir. Peça ao administrador para vinculá-la em <strong>Painel Admin → Contas de acesso → Profissional vinculado</strong>.
          </span>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        titulo="Resumo do turno"
        subtitulo="Escolha o seu turno, conte como foi e anexe fotos/vídeos do plantão."
      />

      {ehAdmin ? (
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="Profissional">
            <Seletor
              value={profId ? String(profId) : ''}
              onChange={(v) => { setProfId(v ? Number(v) : null); setTurnoSel(null); }}
              options={profissionais.filter((p) => p.ativo).map((p) => ({ value: String(p.id), label: p.nome }))}
              placeholder="Escolha o profissional…"
            />
          </Field>
          {usuario?.profissional_id ? (
            <span className="pb-2 text-sm text-muted-foreground">
              (você também pode resumir os seus próprios turnos escolhendo seu nome acima)
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        {/* Coluna dos turnos da pessoa */}
        <Card className="h-fit">
          <h3 className="mb-1 font-semibold">
            Turnos de {nomeProf ? nomeProf.split(' ')[0] : 'você'}
          </h3>
          <p className="mb-3 text-[13px] text-muted-foreground">
            T1 = 7h–19h · T2 = 19h–7h. Só aparecem turnos que já aconteceram ou estão acontecendo — toque num deles para escrever o resumo.
          </p>
          {carregando && !turnos.length ? (
            <p className="text-sm text-muted-foreground">Carregando turnos…</p>
          ) : !turnos.length ? (
            <p className="text-sm text-muted-foreground">
              Nenhum turno seu já acontecido nos últimos 6 meses. Quando um plantão começar, ele aparece aqui.
            </p>
          ) : (
            <div className="flex max-h-[520px] flex-col gap-1.5 overflow-y-auto pr-1">
              {turnos.map((t) => {
                const sel = turnoSel && t.data === turnoSel.data && t.turno === turnoSel.turno;
                const d = parseISO(t.data);
                return (
                  <button
                    key={chaveTurno(t)}
                    type="button"
                    onClick={() => setTurnoSel({ data: t.data, turno: t.turno })}
                    className={clsx(
                      'flex min-h-11 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                      sel
                        ? 'border-primary bg-primary/10 font-semibold text-foreground'
                        : 'border-border bg-background hover:bg-accent',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">
                        {DIAS_SEMANA[d.getDay()].slice(0, 3)}. {fmtBR(t.data)} · <strong>T{t.turno}</strong> ({t.horario})
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {t.ehAtual ? <Badge variant="green">acontecendo agora</Badge> : t.ehHoje ? <Badge variant="green">hoje</Badge> : null}
                      {ehAdmin && t.nao_lido ? <Badge variant="red" title="Resumo ainda não lido pelo admin">não lido</Badge> : null}
                      {t.resumo_id ? (
                        <Badge variant="blue" title={t.resumo_titulo || 'Resumo salvo'}><Icon nome="check" /> resumo</Badge>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Formulário do resumo do turno escolhido */}
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            {turnoSel ? (
              <>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{dataPorExtenso(turnoSel.data)}</h3>
                  <Badge variant={turnoSel.turno === 1 ? 'blue' : 'purple'}>
                    {turnoSel.turno === 1 ? 'Turno 1 · 7h–19h' : 'Turno 2 · 19h–7h'}
                  </Badge>
                  {turnoInfo?.ehAtual ? <Badge variant="green">acontecendo agora</Badge> : turnoInfo?.ehHoje ? <Badge variant="green">hoje</Badge> : null}
                  {resumoAtual
                    ? <Badge variant="default">última edição em {new Date(resumoAtual.atualizado_em).toLocaleString('pt-BR')}</Badge>
                    : <Badge variant="amber">ainda sem resumo</Badge>}
                  {ehAdmin && resumoAtual?.nao_lido ? <Badge variant="red">não lido</Badge> : null}
                  {ehAdmin && resumoAtual && !resumoAtual.nao_lido && resumoAtual.lido_por
                    ? <Badge variant="green" title={resumoAtual.lido_em ? `Lido em ${new Date(resumoAtual.lido_em).toLocaleString('pt-BR')}` : undefined}>lido por {resumoAtual.lido_por}</Badge>
                    : null}
                </div>

                {ehAdmin ? (
                  <p className="mb-3 flex items-center gap-1.5 text-[13px] text-muted-foreground">
                    <Icon nome="lock" /> Somente leitura: só a própria profissional pode escrever, anexar fotos/vídeos ou excluir o resumo dela.
                  </p>
                ) : null}

                <form onSubmit={salvar} className="flex flex-col gap-3">
                  {ehAdmin ? (
                    <>
                      {resumoAtual?.titulo ? (
                        <div>
                          <span className="mb-1 block text-[13px] font-medium text-muted-foreground">Título</span>
                          <p className="font-medium">{resumoAtual.titulo}</p>
                        </div>
                      ) : null}
                      <div>
                        <span className="mb-1 block text-[13px] font-medium text-muted-foreground">Como foi o turno?</span>
                        {resumoAtual?.texto ? (
                          <div className="rounded-lg bg-muted/60 px-3 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">{resumoAtual.texto}</div>
                        ) : (
                          <p className="text-sm text-muted-foreground">A profissional ainda não escreveu o resumo deste turno.</p>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <Field label="Título (opcional)" className="sm:w-full">
                        <input
                          className={inputClass}
                          value={titulo}
                          onChange={(e) => { sujoRef.current = true; setTitulo(e.target.value); }}
                          placeholder="Ex.: Plantão tranquilo, visita da família…"
                          maxLength={200}
                        />
                      </Field>
                      <Field label="Como foi o turno?" className="sm:w-full">
                        <textarea
                          className="min-h-36 w-full resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-base shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60 sm:text-sm"
                          value={texto}
                          onChange={(e) => { sujoRef.current = true; setTexto(e.target.value); }}
                          placeholder="Conte o que aconteceu no plantão: atendimentos, ocorrências, pendências para o próximo turno…"
                          maxLength={20000}
                        />
                      </Field>
                    </>
                  )}

                  <div>
                    <span className="mb-1 block text-[13px] font-medium text-muted-foreground">
                      Fotos e vídeos do turno
                    </span>
                    <input
                      ref={inputArquivoRef}
                      type="file"
                      accept="image/*,video/*"
                      multiple
                      className="hidden"
                      onChange={(e) => { escolherArquivos(e.target.files || []); e.target.value = ''; }}
                    />
                    {!ehAdmin ? (
                      <>
                        <Button type="button" className="h-12 w-full sm:w-auto" onClick={() => inputArquivoRef.current?.click()}>
                          <Icon nome="image" /> Adicionar fotos/vídeos
                        </Button>
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          Até 10 arquivos por envio, {MAX_ARQUIVO_MB} MB cada. Ao salvar, eles ficam anexados a este resumo.
                        </p>
                      </>
                    ) : null}

                    {arquivos.length ? (
                      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {arquivos.map((f, i) => (
                          <div key={`${f.name}-${i}`} className="relative overflow-hidden rounded-lg border border-border bg-muted">
                            <MiniaturaNova arquivo={f} />
                            <button
                              type="button"
                              aria-label={`Remover ${f.name}`}
                              title="Remover da lista (antes de salvar)"
                              onClick={() => { sujoRef.current = true; setArquivos((prev) => prev.filter((_, j) => j !== i)); }}
                              className="absolute top-1 right-1 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-destructive"
                            >
                              <Icon nome="x" />
                            </button>
                            <span className="block truncate px-2 py-1 text-[11px] text-muted-foreground" title={f.name}>
                              {f.name} · {fmtTamanho(f.size)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {resumoAtual?.anexos?.length ? (
                      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {resumoAtual.anexos.map((a) => (
                          <div key={a.id} className="overflow-hidden rounded-lg border border-border bg-muted">
                            <button
                              type="button"
                              onClick={() => setAnexoAberto(a)}
                              className="relative block w-full cursor-pointer"
                              title={`Abrir ${a.nome_original}`}
                            >
                              {a.tipo === 'video' ? (
                                <>
                                  <video src={a.url} className="aspect-square w-full object-cover" muted playsInline preload="metadata" />
                                  <span className="absolute inset-0 inline-flex items-center justify-center bg-black/25 text-white">
                                    <Icon nome="image" className="text-2xl" />
                                  </span>
                                </>
                              ) : (
                                <img src={a.url} alt={a.nome_original} className="aspect-square w-full object-cover" loading="lazy" />
                              )}
                            </button>
                            <div className="flex items-center justify-between gap-1 px-2 py-1">
                              <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={a.nome_original}>
                                {a.tipo === 'video' ? 'Vídeo' : 'Foto'} · {fmtTamanho(a.tamanho)}
                              </span>
                              {!ehAdmin ? (
                                <button
                                  type="button"
                                  aria-label={`Excluir ${a.nome_original}`}
                                  title="Excluir anexo"
                                  onClick={() => excluirAnexo(a)}
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                >
                                  <Icon nome="trash" />
                                </button>
                              ) : null}
                            </div>
                            <span className="block truncate px-2 pb-1 text-[11px] text-muted-foreground" title={a.nome_original}>{a.nome_original}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {!ehAdmin ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button type="submit" variant="primary" size="lg" disabled={salvando} className="max-sm:w-full">
                        <Icon nome="check" /> {salvando ? 'Salvando…' : resumoAtual ? 'Salvar alterações' : 'Salvar resumo do turno'}
                      </Button>
                      {resumoAtual ? (
                        <Button type="button" variant="dangerOutline" onClick={excluirResumo} disabled={salvando}>
                          <Icon nome="trash" /> Excluir resumo
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </form>

                {ehAdmin ? (
                  <div className="mt-5 border-t border-border pt-4">
                    <h4 className="flex flex-wrap items-center gap-2 font-semibold">
                      <Icon nome="lock" /> Observações do admin
                      <Badge variant="default">só administradores veem</Badge>
                    </h4>
                    <p className="mt-1 mb-3 text-[13px] text-muted-foreground">
                      Anotação interna sobre este turno (ex.: conferência, pendência com a profissional). A profissional não vê isto.
                    </p>
                    <form onSubmit={salvarObsAdmin} className="flex flex-col gap-2">
                      <textarea
                        className="min-h-24 w-full resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-base shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60 sm:text-sm"
                        value={obsTexto}
                        onChange={(e) => setObsTexto(e.target.value)}
                        placeholder="Escreva uma observação interna sobre este turno…"
                        maxLength={5000}
                        aria-label="Observação interna do admin"
                      />
                      <div className="flex flex-wrap items-center gap-3">
                        <Button type="submit" variant="primary" disabled={obsSalvando}>
                          <Icon nome="check" /> {obsSalvando ? 'Salvando…' : 'Salvar observação'}
                        </Button>
                        {turnoInfo?.obs_admin_por ? (
                          <span className="text-xs text-muted-foreground">
                            Última edição por {turnoInfo.obs_admin_por}
                            {turnoInfo.obs_admin_em ? ` em ${new Date(turnoInfo.obs_admin_em).toLocaleString('pt-BR')}` : ''}
                          </span>
                        ) : null}
                      </div>
                    </form>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                {carregando ? 'Carregando seus turnos…' : 'Nenhum turno seu para resumir ainda. Os plantões aparecem aqui assim que começam.'}
              </p>
            )}
          </Card>

          {/* Histórico de resumos da pessoa */}
          <Card>
            <h3 className="mb-3 font-semibold">Resumos já feitos{ehAdmin && nomeProf ? ` de ${nomeProf}` : ''}</h3>
            {!historico.length ? (
              <p className="text-sm text-muted-foreground">Nenhum resumo ainda. O primeiro que você salvar aparece aqui.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {historico.map((r) => {
                  const sel = turnoSel && r.data === turnoSel.data && r.turno === turnoSel.turno;
                  const quando = new Date(r.atualizado_em).toLocaleDateString('pt-BR');
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setTurnoSel({ data: r.data, turno: r.turno })}
                      className={clsx(
                        'flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                        sel ? 'border-primary bg-primary/10' : 'border-border bg-background hover:bg-accent',
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {fmtBR(r.data)} · T{r.turno} — {r.titulo || 'Resumo do turno'}
                        </span>
                        {r.texto ? <span className="block truncate text-[13px] text-muted-foreground">{r.texto}</span> : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {ehAdmin && r.nao_lido ? <Badge variant="red">não lido</Badge> : null}
                        {(r.anexos?.length || 0) > 0 ? (
                          <Badge variant="default"><Icon nome="image" /> {r.anexos.length}</Badge>
                        ) : null}
                        <span className="text-xs whitespace-nowrap text-muted-foreground">{quando}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Visualizador do anexo (foto/vídeo em tamanho maior) */}
      <Janela
        open={!!anexoAberto}
        onOpenChange={(v) => { if (!v) setAnexoAberto(null); }}
        titulo={anexoAberto?.nome_original || 'Anexo'}
        descricao={anexoAberto ? `${anexoAberto.tipo === 'video' ? 'Vídeo' : 'Foto'} · ${fmtTamanho(anexoAberto.tamanho)}` : undefined}
        largura="max-w-3xl"
      >
        {anexoAberto ? (
          anexoAberto.tipo === 'video' ? (
            <video src={anexoAberto.url} controls playsInline className="max-h-[70vh] w-full rounded-lg bg-black" />
          ) : (
            <img src={anexoAberto.url} alt={anexoAberto.nome_original} className="max-h-[70vh] w-full rounded-lg object-contain" />
          )
        ) : null}
      </Janela>
    </div>
  );
}
