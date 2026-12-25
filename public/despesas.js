/* =========================================================
 * despesas.js — aba Despesas: categorias personalizadas,
 * lançamentos de gastos e resumo mensal (KPIs, comparação
 * com o mês anterior e barras por categoria).
 *
 * Categorias são criadas pelo usuário (ex.: Moradia,
 * Alimentação, Transporte). Cada lançamento aponta para uma
 * categoria; excluir categoria remove os lançamentos dela
 * (o servidor faz o cascade — aqui só avisamos quantos saem).
 * ========================================================= */

// ---------- Estado (recarregado por carregarDespesas) ----------
let despCategorias = [];            // [{ id, nome, cor, lancamentos }]
let despLancamentos = [];          // lançamentos do mês exibido
let despResumo = null;             // { mes, total, total_anterior, fixo_total, variavel_total, categorias }
let despMesKey = mesKey(new Date()); // 'YYYY-MM' exibido
let despFiltroCat = null;          // filtro de categoria da tabela (null = todas)

async function carregarDespesas() {
  try {
    const [cats, lancs, resumo] = await Promise.all([
      api('/api/despesas/categorias'),
      api(`/api/despesas?mes=${despMesKey}`),
      api(`/api/despesas/resumo?mes=${despMesKey}`),
    ]);
    despCategorias = cats;
    despLancamentos = lancs;
    despResumo = resumo;
    // Se o filtro selecionado foi excluído (por este ou outro computador), volta para "todas"
    if (despFiltroCat !== null && !despCategorias.some(c => c.id === despFiltroCat)) despFiltroCat = null;
    renderizarDespCabecalho();
    renderizarDespKpis();
    renderizarDespCategorias();
    renderizarDespResumo();
    preencherSelectsDesp();
    renderizarDespTabela();
  } catch (e) {
    toast('Erro ao carregar despesas: ' + e.message, 'erro');
  }
}

// ---------- Navegação de meses ----------
function mudarMesDesp(delta) {
  const [ano, m] = despMesKey.split('-').map(Number);
  despMesKey = mesKey(new Date(ano, m - 1 + delta, 1));
  carregarDespesas();
}

document.getElementById('desp-anterior').addEventListener('click', () => mudarMesDesp(-1));
document.getElementById('desp-proxima').addEventListener('click', () => mudarMesDesp(1));
document.getElementById('desp-atual').addEventListener('click', () => {
  despMesKey = mesKey(new Date());
  carregarDespesas();
});

function renderizarDespCabecalho() {
  const [ano, m] = despMesKey.split('-').map(Number);
  const rotulo = mesLabel(new Date(ano, m - 1, 1));
  const diff = diffMeses(new Date(ano, m - 1, 1));
  document.getElementById('desp-mes-label').innerHTML = `${rotulo} ${badgeIndicador(diff, 'mês', 'meses')}`;
  document.getElementById('desp-resumo-mes').textContent = `(${rotulo})`;
}

// ---------- KPIs ----------
function renderizarDespKpis() {
  const r = despResumo;
  const diff = r.total - r.total_anterior;
  const pct = r.total_anterior > 0 ? (diff / r.total_anterior) * 100 : null;
  const corDiff = diff > 0 ? 'var(--red)' : diff < 0 ? 'var(--green)' : 'var(--text-soft)';
  const txtDiff = diff === 0
    ? '—'
    : `${diff > 0 ? '+' : ''}${fmtMoeda(diff)}${pct !== null ? ` (${pct.toFixed(1).replace('.', ',')}%)` : ''}`;

  const box = document.getElementById('desp-kpis');
  box.innerHTML = `
    <div class="kpi azul">
      <div class="kpi-label">Total do mês</div>
      <div class="kpi-value">${fmtMoeda(r.total)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Vs. mês anterior</div>
      <div class="kpi-value" style="color: ${corDiff};">${txtDiff}</div>
    </div>
    <div class="kpi roxo">
      <div class="kpi-label">Gastos fixos</div>
      <div class="kpi-value">${fmtMoeda(r.fixo_total)}</div>
    </div>
    <div class="kpi verde">
      <div class="kpi-label">Gastos variáveis</div>
      <div class="kpi-value">${fmtMoeda(r.variavel_total)}</div>
    </div>`;

  const vals = box.querySelectorAll('.kpi-value');
  animarKpi(vals[0], r.total, v => fmtMoeda(v));
  animarKpi(vals[2], r.fixo_total, v => fmtMoeda(v));
  animarKpi(vals[3], r.variavel_total, v => fmtMoeda(v));
}

// ---------- Categorias (chips + formulário) ----------
function renderizarDespCategorias() {
  const box = document.getElementById('desp-cats-chips');
  if (!despCategorias.length) {
    box.innerHTML = '<span class="muted">Nenhuma categoria ainda — crie a primeira no formulário acima.</span>';
    return;
  }
  box.innerHTML = despCategorias.map(c => `
    <span class="badge desp-chip" title="${c.lancamentos} lançamento(s)"><span class="desp-dot" style="background:${c.cor};"></span><strong>${escapeHtml(c.nome)}</strong> <span class="muted">(${c.lancamentos})</span></span>
    <button class="btn btn-sm" data-acao="desp-cat-editar" data-id="${c.id}" title="Editar categoria"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-pencil"></use></svg></button>
    <button class="btn btn-sm btn-perigo" data-acao="desp-cat-excluir" data-id="${c.id}" title="Excluir categoria"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-trash"></use></svg></button>`).join(' ');
}

// Editar / excluir categoria (delegação nos chips)
document.getElementById('desp-cats-chips').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-acao]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const c = despCategorias.find(x => x.id === id);
  if (!c) return;

  if (btn.dataset.acao === 'desp-cat-editar') {
    document.getElementById('desp-cat-id').value = c.id;
    document.getElementById('desp-cat-nome').value = c.nome;
    document.getElementById('desp-cat-cor').value = c.cor;
    document.getElementById('desp-cat-form-titulo').textContent = `Editando: ${c.nome}`;
    document.getElementById('btn-cancelar-edicao-desp-cat').style.display = '';
    document.getElementById('desp-cat-nome').focus();
    return;
  }

  if (btn.dataset.acao === 'desp-cat-excluir') {
    const avisos = c.lancamentos > 0 ? ` junto com <strong>${c.lancamentos} lançamento(s)</strong> dela.` : '';
    const ok = await UI.confirmar('Excluir categoria', `Deseja excluir a categoria <strong>${escapeHtml(c.nome)}</strong>?${avisos}`, { confirmarTexto: 'Excluir', perigo: true });
    if (!ok) return;
    try {
      await api(`/api/despesas/categorias/${id}`, { method: 'DELETE' });
      toast('Categoria excluída.', 'ok');
      limparFormDespCategoria();
      await carregarDespesas();
    } catch (err) {
      toast('Erro ao excluir categoria: ' + err.message, 'erro');
    }
  }
});

// Salvar categoria (novo ou edição) — mesmo padrão do formulário de remédios
document.getElementById('form-desp-categoria').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('desp-cat-id').value;
  const corpo = {
    nome: document.getElementById('desp-cat-nome').value.trim(),
    cor: document.getElementById('desp-cat-cor').value,
  };
  if (!corpo.nome) { toast('Informe o nome da categoria.', 'erro'); return; }
  try {
    if (id) {
      await api(`/api/despesas/categorias/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      toast('Categoria atualizada!', 'ok');
    } else {
      await api('/api/despesas/categorias', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      toast('Categoria adicionada!', 'ok');
    }
    limparFormDespCategoria();
    await carregarDespesas();
  } catch (err) {
    toast('Erro ao salvar categoria: ' + err.message, 'erro');
  }
});

document.getElementById('btn-cancelar-edicao-desp-cat').addEventListener('click', limparFormDespCategoria);

function limparFormDespCategoria() {
  document.getElementById('form-desp-categoria').reset();
  document.getElementById('desp-cat-id').value = '';
  document.getElementById('desp-cat-form-titulo').textContent = 'Nova categoria';
  document.getElementById('btn-cancelar-edicao-desp-cat').style.display = 'none';
}

// ---------- Resumo por categoria (barras) ----------
function renderizarDespResumo() {
  const box = document.getElementById('desp-resumo');
  const cats = despResumo.categorias.filter(c => c.qtd > 0);
  if (!cats.length) {
    box.innerHTML = '<p class="muted">Nenhum lançamento neste mês.</p>';
    return;
  }
  box.innerHTML = cats.map(c => `
    <div class="desp-resumo-item">
      <span class="desp-resumo-nome" title="${escapeHtml(c.nome)}"><span class="desp-dot" style="background:${c.cor};"></span>${escapeHtml(c.nome)}</span>
      <span class="desp-resumo-track"><span class="desp-resumo-fill" style="width:${Math.max(c.pct, 1.5)}%; background:${c.cor};"></span></span>
      <span class="desp-resumo-vals"><strong>${fmtMoeda(c.total)}</strong> <span class="muted">(${c.pct.toFixed(1).replace('.', ',')}% · ${c.qtd})</span></span>
    </div>`).join('');
}

// ---------- Lançamentos ----------
function preencherSelectsDesp() {
  const filtro = document.getElementById('desp-filtro-cat');
  filtro.innerHTML = '<option value="">Todas as categorias</option>' +
    despCategorias.map(c => `<option value="${c.id}">${escapeHtml(c.nome)}</option>`).join('');
  filtro.value = despFiltroCat !== null ? String(despFiltroCat) : '';

  const sel = document.getElementById('desp-lanc-cat');
  sel.innerHTML = despCategorias.length
    ? despCategorias.map(c => `<option value="${c.id}">${escapeHtml(c.nome)}</option>`).join('')
    : '<option value="">(cadastre uma categoria acima)</option>';
  document.getElementById('btn-salvar-desp-lanc').disabled = !despCategorias.length;
}

document.getElementById('desp-filtro-cat').addEventListener('change', (e) => {
  despFiltroCat = e.target.value ? Number(e.target.value) : null;
  renderizarDespTabela();
});

function renderizarDespTabela() {
  const tbody = document.getElementById('desp-tbody');
  const lista = despFiltroCat === null ? despLancamentos : despLancamentos.filter(l => l.categoria_id === despFiltroCat);
  if (!lista.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhum lançamento neste mês.</td></tr>';
    return;
  }
  tbody.innerHTML = lista.map(l => `
    <tr>
      <td>${fmtBR(l.data)}</td>
      <td><span class="badge" style="background:${l.categoria_cor}22; color:${l.categoria_cor};"><span class="desp-dot" style="background:${l.categoria_cor};"></span>${escapeHtml(l.categoria_nome)}</span></td>
      <td>${l.descricao ? escapeHtml(l.descricao) : '<span class="muted">—</span>'}</td>
      <td>${l.fixo ? '<span class="badge desp-chip">fixo</span>' : '<span class="muted">variável</span>'}</td>
      <td style="text-align:right;"><strong>${fmtMoeda(l.valor)}</strong></td>
      <td style="text-align:right; white-space:nowrap;">
        <button class="btn btn-sm" data-acao="desp-lanc-editar" data-id="${l.id}" title="Editar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-pencil"></use></svg></button>
        <button class="btn btn-sm btn-perigo" data-acao="desp-lanc-excluir" data-id="${l.id}" title="Excluir"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-trash"></use></svg></button>
      </td>
    </tr>`).join('');
}

// Editar / excluir lançamento (delegação na tabela)
document.getElementById('desp-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-acao]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const l = despLancamentos.find(x => x.id === id);
  if (!l) return;

  if (btn.dataset.acao === 'desp-lanc-editar') {
    document.getElementById('desp-lanc-id').value = l.id;
    document.getElementById('desp-lanc-data').value = l.data;
    document.getElementById('desp-lanc-cat').value = String(l.categoria_id);
    document.getElementById('desp-lanc-valor').value = l.valor;
    document.getElementById('desp-lanc-desc').value = l.descricao || '';
    document.getElementById('desp-lanc-fixo').checked = Boolean(l.fixo);
    document.getElementById('desp-lanc-form-titulo').textContent = 'Editando lançamento';
    document.getElementById('btn-cancelar-edicao-desp-lanc').style.display = '';
    document.getElementById('desp-lanc-valor').focus();
    return;
  }

  if (btn.dataset.acao === 'desp-lanc-excluir') {
    const ok = await UI.confirmar('Excluir lançamento', `Deseja excluir <strong>${fmtMoeda(l.valor)}</strong> de ${fmtBR(l.data)} (${escapeHtml(l.categoria_nome)})?`, { confirmarTexto: 'Excluir', perigo: true });
    if (!ok) return;
    try {
      await api(`/api/despesas/${id}`, { method: 'DELETE' });
      toast('Lançamento excluído.', 'ok');
      await carregarDespesas();
    } catch (err) {
      toast('Erro ao excluir: ' + err.message, 'erro');
    }
  }
});

// Salvar lançamento (novo ou edição)
document.getElementById('form-desp-lanc').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('desp-lanc-id').value;
  const corpo = {
    valor: document.getElementById('desp-lanc-valor').value,
    data: document.getElementById('desp-lanc-data').value,
    categoria_id: document.getElementById('desp-lanc-cat').value,
    descricao: document.getElementById('desp-lanc-desc').value.trim(),
    fixo: document.getElementById('desp-lanc-fixo').checked,
  };
  const v = Number(corpo.valor);
  if (!Number.isFinite(v) || v < 0) { toast('Informe um valor válido (número maior ou igual a zero).', 'erro'); return; }
  if (!corpo.data) { toast('Informe a data do gasto.', 'erro'); return; }
  if (!corpo.categoria_id) { toast('Cadastre uma categoria primeiro.', 'erro'); return; }
  try {
    if (id) {
      await api(`/api/despesas/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      toast('Lançamento atualizado!', 'ok');
    } else {
      await api('/api/despesas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      toast('Lançamento adicionado!', 'ok');
    }
    limparFormDespLanc();
    await carregarDespesas();
  } catch (err) {
    toast('Erro ao salvar lançamento: ' + err.message, 'erro');
  }
});

document.getElementById('btn-cancelar-edicao-desp-lanc').addEventListener('click', limparFormDespLanc);

// Data padrão do formulário: hoje (mês atual) ou dia 1º do mês exibido
function dataPadraoDesp() {
  return despMesKey === mesKey(new Date()) ? hojeIso() : `${despMesKey}-01`;
}

function limparFormDespLanc() {
  document.getElementById('form-desp-lanc').reset();
  document.getElementById('desp-lanc-id').value = '';
  document.getElementById('desp-lanc-data').value = dataPadraoDesp();
  document.getElementById('desp-lanc-form-titulo').textContent = 'Novo lançamento';
  document.getElementById('btn-cancelar-edicao-desp-lanc').style.display = 'none';
}

// ---------- Exportação (TXT / PDF, gerada no servidor) ----------
document.getElementById('btn-exportar-despesas').addEventListener('click', async () => {
  const formato = document.getElementById('desp-exp-formato').value;
  try {
    const res = await fetch(`/api/exportar/despesas?formato=${formato}&mes=${despMesKey}`);
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { msg = (await res.json()).erro || msg; } catch { /* sem corpo JSON */ }
      throw new Error(msg);
    }
    baixarBlob(await res.blob(), `despesas-${despMesKey}.${formato}`);
    toast('Exportação gerada!', 'ok');
  } catch (err) {
    toast('Erro ao exportar: ' + err.message, 'erro');
  }
});

// Data inicial do formulário de lançamento
document.getElementById('desp-lanc-data').value = dataPadraoDesp();