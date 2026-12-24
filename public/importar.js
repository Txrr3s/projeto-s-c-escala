/* =========================================================
 * importar.js — importador do grupo de WhatsApp:
 *  - gera o modelo padrão (semana/mês, com nomes preenchidos)
 *  - interpreta o texto colado (preview linha a linha, erros apontados)
 *  - aplica: "folgo/vou pegar" vira pedido de folga (fila no painel <svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-user"></use></svg>)
 *    e "disponho" registra disponibilidade (bolinha ● na escala)
 * Exposto como window.Importar (auth.js usa para o badge da conta).
 * ========================================================= */

window.Importar = (() => {
  let qtdFolgaPendente = 0; // fila de pedidos de folga (painel conta)

  const $ = (id) => document.getElementById(id);

  // Rótulos do efeito de cada data no preview (chave = valor vindo do servidor)
  const ROT_EFEITO = {
    'novo-pedido': '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-plus-circle"></use></svg> pedido de folga (vai para a fila de aprovação)',
    'já-pendente': '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-skip-forward"></use></svg> já há pedido pendente — pulado',
    'já-cadastrada': '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-skip-forward"></use></svg> folga já cadastrada — pulado',
    'nova-disponibilidade': '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-circle"></use></svg> disponibilidade registrada',
    'cancela-pendente': '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-arrow-u-up-left"></use></svg> cancela o pedido de folga pendente',
    'cancela-folga-ativa': '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-arrow-u-up-left"></use></svg> cancela a folga ativa',
  };

  // ---------- Gerar modelo (semana/mês, com nomes do cadastro) ----------

  async function gerarModelo(escopo) {
    try {
      // Usa o período em exibição na aba Escala: o modelo nasce do que o operador está vendo
      const ref = escopo === 'semana'
        ? fmtDateISO(App.semanaAtual)
        : fmtDateISO(App.mesAtual);
      const r = await api(`/api/importar/modelo?escopo=${escopo}&ref=${ref}`);
      $('importar-texto').value = r.texto;
      toast('Modelo gerado — copie e mande no grupo.', 'ok');
    } catch (e) {
      toast('Erro ao gerar modelo: ' + e.message, 'erro');
    }
  }

  async function copiarTexto() {
    const ta = $('importar-texto');
    if (!ta.value.trim()) return toast('Não há texto para copiar.', 'erro');
    try {
      await navigator.clipboard.writeText(ta.value);
      toast('Copiado para a área de transferência.', 'ok');
    } catch {
      ta.select(); // fallback para contextos não seguros (http na LAN)
      document.execCommand('copy');
      toast('Copiado (seleção de texto).', 'ok');
    }
  }

  // ---------- Interpretar (preview linha a linha) ----------

  async function interpretar() {
    const texto = $('importar-texto').value;
    if (!texto.trim()) {
      $('importar-preview').innerHTML = '';
      $('importar-aplicar').disabled = true;
      return;
    }
    try {
      const pv = await api('/api/importar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto }),
      });
      renderPreview(pv);
    } catch (e) {
      toast('Erro ao interpretar: ' + e.message, 'erro');
    }
  }

  // Agrupa as datas de uma linha pelo efeito (roteiro idêntico para datas com o mesmo efeito)
  function resumoLinha(l) {
    const grupos = new Map(); // rótulo -> [dd/mm]
    for (const [chave, efeito] of Object.entries(l.efeitos)) {
      const iso = chave.slice(chave.indexOf(':') + 1);
      const rot = ROT_EFEITO[efeito] || efeito;
      if (!grupos.has(rot)) grupos.set(rot, []);
      grupos.get(rot).push(fmtBR(iso));
    }
    return [...grupos.entries()]
      .map(([rot, datas]) => `<div>${rot}: <strong>${datas.join(', ')}</strong></div>`)
      .join('');
  }

  function linhaHtml(l) {
    const cab = `<div class="imp-linha-cab"><strong>${escapeHtml(l.nome || '(sem nome)')}</strong> <span class="muted">(linha ${l.linha})</span></div>`;
    if (l.erros.length && !l.prof_id) {
      return `<div class="imp-linha imp-erro">${cab}${l.erros.map(e => `<div class="imp-erro-msg"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-x-circle"></use></svg> ${escapeHtml(e)}</div>`).join('')}</div>`;
    }
    // Nome conhecido: mostra os efeitos + quaisquer erros pontuais (data inválida, contradição…)
    const cls = l.erros.length ? 'imp-atencao' : 'imp-ok';
    const corpo = Object.keys(l.efeitos).length ? resumoLinha(l) : '<div class="muted">nenhuma data nos campos</div>';
    const errs = l.erros.length ? l.erros.map(e => `<div class="imp-erro-msg"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-x-circle"></use></svg> ${escapeHtml(e)}</div>`).join('') : '';
    return `<div class="imp-linha ${cls}">${cab}${corpo}${errs}</div>`;
  }

  function renderPreview(pv) {
    const linhas = (pv && pv.linhas) || [];
    const box = $('importar-preview');
    if (!linhas.length) {
      box.innerHTML = '';
      $('importar-aplicar').disabled = true;
      return;
    }
    let validas = 0, pedidos = 0, disponiveis = 0, comErro = 0;
    for (const l of linhas) {
      if (l.prof_id) validas++;
      if (l.erros.length) comErro++;
      for (const efeito of Object.values(l.efeitos)) {
        if (efeito === 'novo-pedido') pedidos++;
        if (efeito === 'nova-disponibilidade' || efeito === 'cancela-pendente' || efeito === 'cancela-folga-ativa') disponiveis++;
      }
    }
    box.innerHTML = `
      <div class="imp-resumo">
        <strong>${validas}</strong> linha(s) válida(s) · <strong>${pedidos}</strong> pedido(s) de folga ·
        <strong>${disponiveis}</strong> disponibilidade(s) · <strong>${comErro}</strong> com erro
      </div>
      ${linhas.map(linhaHtml).join('')}`;
    $('importar-aplicar').disabled = validas === 0;
  }

  // ---------- Aplicar ----------

  async function aplicar() {
    const texto = $('importar-texto').value;
    if (!texto.trim()) return;
    try {
      const r = await api('/api/importar/aplicar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto }),
      });
      toast(`Aplicado: ${r.pedidos} pedido(s) de folga, ${r.disponiveis} disponibilidade(s), ${r.canceladas} cancelamento(s)${r.ignoradas ? `, ${r.ignoradas} ignorado(s)` : ''}.`, 'ok');
      fecharModalImportar();
      await Promise.all([atualizarFila(), carregarDisponiveis()]);
      if (typeof renderizarEscala === 'function') await renderizarEscala();
    } catch (e) {
      toast('Erro ao aplicar: ' + e.message, 'erro');
    }
  }

  // ---------- Fila de pedidos de folga (painel <svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-user"></use></svg> Minha conta) ----------

  async function atualizarFila() {
    // A fila de aprovação de folgas é exclusivo do admin (o servidor devolve
    // 403 para profissional) — nem tenta buscar.
    if (window.Auth && window.Auth.ehAdmin && !window.Auth.ehAdmin()) {
      qtdFolgaPendente = 0;
      const wrap = $('conta-solicitacoes-wrap');
      if (wrap) wrap.hidden = true;
      const box = $('conta-solicitacoes');
      if (box) box.innerHTML = '';
      if (window.Auth && window.Auth.atualizarBadgeConta) window.Auth.atualizarBadgeConta();
      return;
    }
    try {
      const sols = await api('/api/solicitacoes?status=pendente');
      qtdFolgaPendente = sols.length;
      const wrap = $('conta-solicitacoes-wrap');
      wrap.hidden = !sols.length;
      $('conta-solicitacoes').innerHTML = sols.map(s => `
        <div class="pedido-linha" data-solic-id="${s.id}">
          <div><strong>${escapeHtml(s.nome)}</strong> — folga em <strong>${fmtBR(s.data)}</strong></div>
          <div class="form-row">
            <button class="btn btn-sm" data-acao="aprovar" title="Aprovar: o dia sai da escala e vira folga"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-check-circle"></use></svg> Aprovar</button>
            <button class="btn btn-sm btn-perigo" data-acao="rejeitar" title="Recusar o pedido"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-x"></use></svg> Recusar</button>
          </div>
        </div>`).join('');
      if (window.Auth && window.Auth.atualizarBadgeConta) window.Auth.atualizarBadgeConta();
    } catch { /* servidor fora do ar etc. — não bloqueia o resto */ }
  }

  // Delegação: aprovar/recusar pedido de folga importado
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('#conta-solicitacoes [data-acao]');
    if (!btn || btn.disabled) return;
    const linha = btn.closest('[data-solic-id]');
    const acao = btn.dataset.acao;
    btn.disabled = true;
    try {
      await api(`/api/solicitacoes/${linha.dataset.solicId}/${acao}`, { method: 'POST' });
      toast(acao === 'aprovar' ? 'Folga aprovada — o dia já está bloqueado na escala.' : 'Pedido recusado.', 'ok');
      await atualizarFila();
      if (typeof carregarFolgas === 'function') await carregarFolgas();
      if (typeof renderizarEscala === 'function') await renderizarEscala();
    } catch (err) {
      toast('Erro: ' + err.message, 'erro');
      btn.disabled = false;
    }
  });

  // ---------- Disponibilidades (bolinha ● nas células da escala) ----------

  // Fonte: solicitações tipo "disponivel" (registradas pelo importador).
  // Apenas alimenta App.disponiveisPorData; quem desenha a tabela é o app.js.
  async function carregarDisponiveis() {
    try {
      const sols = await api('/api/solicitacoes');
      const map = new Map(); // iso -> [nomes]
      for (const s of sols) {
        if (s.tipo !== 'disponivel' || s.status !== 'registrada') continue;
        if (!map.has(s.data)) map.set(s.data, []);
        map.get(s.data).push(s.nome);
      }
      App.disponiveisPorData = map;
    } catch { /* não bloqueia */ }
  }

  // ---------- Abrir/fechar modal ----------

  function abrirModalImportar() {
    $('modal-importar').hidden = false;
    $('importar-texto').focus();
  }

  function fecharModalImportar() {
    const modal = $('modal-importar');
    if (modal.hidden) return; // Esc apertado com o modal fechado: não limpa nada
    modal.hidden = true;
    $('importar-texto').value = '';
    $('importar-preview').innerHTML = '';
    $('importar-aplicar').disabled = true;
  }

  $('btn-importar').addEventListener('click', abrirModalImportar);
  $('modal-importar-fechar').addEventListener('click', fecharModalImportar);
  $('modal-importar').addEventListener('click', (e) => { if (e.target === e.currentTarget) fecharModalImportar(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharModalImportar(); });
  $('importar-modelo-semana').addEventListener('click', () => gerarModelo('semana'));
  $('importar-modelo-mes').addEventListener('click', () => gerarModelo('mes'));
  $('importar-copiar').addEventListener('click', copiarTexto);
  $('importar-interpretar').addEventListener('click', interpretar);
  $('importar-aplicar').addEventListener('click', aplicar);

  return {
    atualizarFila,
    carregarDisponiveis,
    qtdFolgaPendente: () => qtdFolgaPendente,
  };
})();