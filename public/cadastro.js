/* =========================================================
 * cadastro.js — aba Cadastro (CRUD de profissionais)
 * ========================================================= */

async function carregarCadastro() {
  try {
    await refreshProfissionais();
    renderizarListaProfissionais();
  } catch (e) {
    toast('Erro ao carregar profissionais: ' + e.message, 'erro');
  }
  await carregarContas();
}

function renderizarListaProfissionais() {
  const tbody = document.getElementById('prof-tbody');
  const filtro = (document.getElementById('busca-prof').value || '').toLowerCase();
  const lista = App.profissionais.filter(p => p.nome.toLowerCase().includes(filtro));

  atualizarBotaoComparar();

  if (lista.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;">Nenhum profissional encontrado.</td></tr>`;
    return;
  }

  tbody.innerHTML = lista.map(p => `
    <tr data-id="${p.id}">
      <td><input type="checkbox" class="sel-prof" data-id="${p.id}" ${App.selProfissionais.has(p.id) ? 'checked' : ''} title="Selecionar para comparar" /></td>
      <td><a href="#" class="link-nome" data-acao="detalhes" data-id="${p.id}" title="Ver detalhes completos">${escapeHtml(p.nome)}</a></td>
      <td>${fmtMoeda(p.salario_t1)}</td>
      <td>${fmtMoeda(p.salario_t2)}</td>
      <td>${p.chave_pix ? `<code>${escapeHtml(p.chave_pix)}</code>` : '<span class="muted">—</span>'}</td>
      <td style="text-align:right; white-space:nowrap;">
        <button class="btn btn-sm" data-acao="folgas" data-id="${p.id}" title="Folgas / indisponibilidade (${App.folgasPorProf?.get(p.id)?.size || 0})"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-prohibit"></use></svg></button>
        <button class="btn btn-sm" data-acao="detalhes" data-id="${p.id}" title="Detalhes completos"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-chart-bar"></use></svg></button>
        <button class="btn btn-sm" data-acao="editar" data-id="${p.id}" title="Editar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-pencil"></use></svg></button>
        <button class="btn btn-sm btn-perigo" data-acao="excluir" data-id="${p.id}" title="Desativar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-trash"></use></svg></button>
      </td>
    </tr>`).join('');
}

// ---------- Seleção para comparação em grupo ----------
if (!App.selProfissionais) App.selProfissionais = new Set();

function atualizarBotaoComparar() {
  const btn = document.getElementById('btn-comparar-prof');
  const n = App.selProfissionais.size;
  btn.style.display = n >= 1 ? '' : 'none';
  btn.innerHTML = n >= 1 ? `<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-chart-bar"></use></svg> Comparar selecionados (${n})` : '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-chart-bar"></use></svg> Comparar selecionados';
  const todos = document.getElementById('sel-todos-prof');
  const visiveis = App.profissionais.filter(p => p.nome.toLowerCase().includes((document.getElementById('busca-prof').value || '').toLowerCase()));
  todos.checked = visiveis.length > 0 && visiveis.every(p => App.selProfissionais.has(p.id));
}

document.getElementById('sel-todos-prof').addEventListener('change', (e) => {
  const filtro = (document.getElementById('busca-prof').value || '').toLowerCase();
  const visiveis = App.profissionais.filter(p => p.nome.toLowerCase().includes(filtro));
  for (const p of visiveis) {
    if (e.target.checked) App.selProfissionais.add(p.id); else App.selProfissionais.delete(p.id);
  }
  renderizarListaProfissionais();
});

// Checkboxes individuais da lista
document.getElementById('prof-tbody').addEventListener('change', (e) => {
  const cb = e.target.closest('.sel-prof');
  if (!cb) return;
  const id = Number(cb.dataset.id);
  if (cb.checked) App.selProfissionais.add(id); else App.selProfissionais.delete(id);
  atualizarBotaoComparar();
});

document.getElementById('btn-comparar-prof').addEventListener('click', async () => {
  if (App.selProfissionais.size === 0) return;
  try {
    const dados = await api('/api/profissionais/detalhes');
    const sel = dados.profissionais.filter(d => App.selProfissionais.has(d.id));
    abrirModalDetalhes(`Comparação — ${sel.length} profissional(is)`, htmlComparacao(sel));
  } catch (e) {
    toast('Erro ao montar comparação: ' + e.message, 'erro');
  }
});

// ---------- Detalhes de um profissional ----------
async function abrirDetalhes(id) {
  try {
    const dados = await api('/api/profissionais/detalhes');
    const d = dados.profissionais.find(x => x.id === Number(id));
    if (!d) { toast('Profissional não encontrado.', 'erro'); return; }
    abrirModalDetalhes(`Detalhes — ${d.nome}`, htmlDetalhesIndivual(d));
  } catch (e) {
    toast('Erro ao carregar detalhes: ' + e.message, 'erro');
  }
}

function itemDetalhe(rotulo, valorHtml, valorClasse) {
  return `<div class="detalhe-item"><div class="rotulo">${rotulo}</div><div class="valor ${valorClasse || ''}">${valorHtml}</div></div>`;
}

function htmlDetalhesIndivual(d) {
  const pendentes = (d.semanas_divida || []).filter(s => s.faltam > 0);
  const html = [];

  html.push(`<div class="detalhe-grid">
    ${itemDetalhe('Status', d.ativo ? '<span class="badge badge-pago">Ativo</span>' : '<span class="badge badge-pendente">Inativo</span>')}
    ${itemDetalhe('Turnos T1 (total)', d.turnos_t1_total, 'azul')}
    ${itemDetalhe('Turnos T2 (total)', d.turnos_t2_total, 'roxo')}
    ${itemDetalhe('Turnos (total)', `<span class="text-verde">${d.turnos_total}</span>`)}
    ${itemDetalhe('Valor de todos os turnos', fmtMoeda(d.valor_total))}
    ${itemDetalhe('Já pago', fmtMoeda(d.total_pago), 'verde')}
    ${itemDetalhe('Saldo (a receber)', fmtMoeda(d.saldo), d.saldo > 0 ? 'vermelho' : 'verde')}
    ${itemDetalhe('Turnos na semana atual', `${d.turnos_t1_semana_atual} T1 · ${d.turnos_t2_semana_atual} T2`)}
    ${itemDetalhe('Turnos nos últimos 30 dias', d.turnos_30d)}
    ${itemDetalhe('Primeira escala', d.primeira_escala ? fmtBR(d.primeira_escala) : '—')}
    ${itemDetalhe('Última escala', d.ultima_escala ? fmtBR(d.ultima_escala) : '—')}
  </div>`);

  // Turnos por mês (últimos 12)
  const comTurnos = (d.por_mes || []).filter(m => m.t1 + m.t2 > 0);
  if (comTurnos.length) {
    html.push(`<div class="detalhe-secao"><h4>Turnos por mês (últimos 12)</h4>
      <table class="data"><thead><tr><th>Mês</th><th>T1</th><th>T2</th><th>Total</th></tr></thead><tbody>
      ${comTurnos.map(m => {
        const [ano, mes] = m.mes.split('-').map(Number);
        const rotuloMes = new Date(ano, mes - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
        return `<tr><td>${rotuloMes}</td><td>${m.t1}</td><td>${m.t2}</td><td><strong>${m.t1 + m.t2}</strong></td></tr>`;
      }).join('')}
      </tbody></table></div>`);
  }

  // Semanas encerradas com pagamento pendente
  html.push(`<div class="detalhe-secao"><h4>Semanas encerradas com pagamento pendente</h4>`);
  if (pendentes.length) {
    html.push(`<table class="data"><thead><tr><th>Semana</th><th>T1</th><th>T2</th><th>Devido</th><th>Pago</th><th>Falta</th><th></th></tr></thead><tbody>
      ${pendentes.map(s => `<tr>
        <td>${fmtBR(s.semana_ref)}</td>
        <td>${s.t1}</td><td>${s.t2}</td>
        <td>${fmtMoeda(s.deve)}</td>
        <td>${fmtMoeda(s.pago)}</td>
        <td><strong class="text-vermelho">${fmtMoeda(s.faltam)}</strong></td>
        <td style="text-align:right;"><button class="btn btn-sm" data-acao="quitar" data-pid="${d.id}" data-semana="${s.semana_ref}" data-faltam="${s.faltam}" title="Registrar pagamento desta semana"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-coins"></use></svg> Quitar</button></td>
      </tr>`).join('')}
      </tbody></table>`);
  } else {
    html.push('<p class="muted">Nenhuma pendência. Tudo pago. <svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-confetti"></use></svg></p>');
  }
  html.push('</div>');

  return html.join('');
}

function htmlComparacao(sel) {
  if (!sel.length) return '<p class="muted">Nenhum profissional selecionado.</p>';
  return `<table class="data"><thead><tr>
      <th>Profissional</th><th>Status</th><th>Salário T1</th><th>Salário T2</th>
      <th>T1 (total)</th><th>T2 (total)</th><th>Últimos 30 dias</th>
      <th>Devido</th><th>Pago</th><th>Saldo</th>
    </tr></thead><tbody>
    ${sel.map(d => `<tr>
      <td><strong>${escapeHtml(d.nome)}</strong></td>
      <td>${d.ativo ? '<span class="badge badge-pago">Ativo</span>' : '<span class="badge badge-pendente">Inativo</span>'}</td>
      <td>${fmtMoeda(d.salario_t1)}</td>
      <td>${fmtMoeda(d.salario_t2)}</td>
      <td><span class="badge badge-turno1">${d.turnos_t1_total}</span></td>
      <td><span class="badge badge-turno2">${d.turnos_t2_total}</span></td>
      <td>${d.turnos_30d}</td>
      <td>${fmtMoeda(d.valor_total)}</td>
      <td>${fmtMoeda(d.total_pago)}</td>
      <td><strong class="${d.saldo > 0 ? 'text-vermelho' : 'text-verde'}">${fmtMoeda(d.saldo)}</strong></td>
    </tr>`).join('')}
    </tbody></table>`;
}

function fmtMoeda(v) {
  const n = Number(v || 0);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Busca na lista
document.getElementById('busca-prof').addEventListener('input', renderizarListaProfissionais);

// Salvar (novo ou edição)
document.getElementById('form-profissional').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('prof-id').value;
  const corpo = {
    nome: document.getElementById('prof-nome').value.trim(),
    salario_t1: Number(document.getElementById('prof-salario-t1').value) || 0,
    salario_t2: Number(document.getElementById('prof-salario-t2').value) || 0,
    chave_pix: document.getElementById('prof-pix').value.trim(),
  };
  if (!corpo.nome) { toast('Informe o nome', 'erro'); return; }

  try {
    if (id) {
      await api(`/api/profissionais/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      });
      toast('Profissional atualizado!', 'ok');
    } else {
      await api('/api/profissionais', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      });
      toast('Profissional adicionado!', 'ok');
    }
    limparFormulario();
    await carregarCadastro();
  } catch (err) {
    toast('Erro ao salvar: ' + err.message, 'erro');
  }
});

// Cancelar edição
document.getElementById('btn-cancelar-edicao').addEventListener('click', limparFormulario);

function limparFormulario() {
  document.getElementById('form-profissional').reset();
  document.getElementById('prof-id').value = '';
  document.getElementById('form-prof-titulo').textContent = 'Adicionar profissional';
  document.getElementById('btn-cancelar-edicao').style.display = 'none';
}

// Editar / excluir / detalhes (delegação; inclui o link com o nome da linha)
document.getElementById('prof-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-acao]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const acao = btn.dataset.acao;
  const p = profById(id);

  if (acao === 'detalhes') {
    e.preventDefault();
    await abrirDetalhes(id);
    return;
  }

  if (acao === 'folgas') {
    e.preventDefault();
    await abrirModalFolgas(id);
    return;
  }

  if (acao === 'editar') {
    document.getElementById('prof-id').value = p.id;
    document.getElementById('prof-nome').value = p.nome;
    document.getElementById('prof-salario-t1').value = p.salario_t1 ?? '';
    document.getElementById('prof-salario-t2').value = p.salario_t2 ?? '';
    document.getElementById('prof-pix').value = p.chave_pix ?? '';
    document.getElementById('form-prof-titulo').textContent = `Editando: ${p.nome}`;
    document.getElementById('btn-cancelar-edicao').style.display = '';
    document.getElementById('prof-nome').focus();
    return;
  }

  if (acao === 'excluir') {
    const ok = await UI.confirmar('Desativar profissional', `Deseja desativar <strong>${escapeHtml(p.nome)}</strong>? O histórico de escala e pagamentos é preservado.`, { confirmarTexto: 'Desativar', perigo: true });
    if (!ok) return;
    try {
      await api(`/api/profissionais/${id}`, { method: 'DELETE' });
      toast('Profissional desativado.', 'ok');
      await carregarCadastro();
    } catch (err) {
      toast('Erro ao desativar: ' + err.message, 'erro');
    }
  }
});

// ---------- Folgas / indisponibilidade ----------

// Remoção de folga (delegação dentro do modal genérico de detalhes)
document.getElementById('modal-detalhes-corpo').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-acao="folga-del"]');
  if (!btn) return;
  try {
    await api(`/api/folgas/${btn.dataset.id}`, { method: 'DELETE' });
    toast('Folga removida.', 'ok');
    await depoisMudarFolga(Number(btn.dataset.prof));
  } catch (err) {
    toast('Erro ao remover folga: ' + err.message, 'erro');
  }
});

async function depoisMudarFolga(profId) {
  await carregarFolgas();
  renderizarListaProfissionais();
  renderizarEscala(); // atualiza opções desabilitadas na tabela de escala
  if (!document.getElementById('modal-detalhes').hidden && document.getElementById('folga-nova-data')) {
    await abrirModalFolgas(profId); // reabre o conteúdo com a lista atualizada
  }
}

async function abrirModalFolgas(profId) {
  const p = profById(profId);
  if (!p) return;
  await carregarFolgas();
  const folgas = await api(`/api/folgas?prof_id=${profId}`);
  abrirModalDetalhes(`<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-prohibit"></use></svg> Folgas — ${escapeHtml(p.nome)}`, `
    <p class="muted">Dias em que <strong>${escapeHtml(p.nome)}</strong> não pode trabalhar. Esses dias ficam bloqueados na tabela de escala e o preenchimento automático os respeita.</p>
    <div style="display:flex; gap:8px; align-items:center; margin:12px 0; flex-wrap:wrap;">
      <input type="date" id="folga-nova-data" />
      <button class="btn" id="folga-add">Adicionar</button>
      ${folgas.length ? '<span class="muted">ou remova individualmente:</span>' : ''}
    </div>
    ${folgas.length
      ? `<ul style="list-style:none; display:flex; flex-wrap:wrap; gap:8px;">${folgas.map(f => `
          <li><span class="badge">${fmtBR(f.data)}</span>
          <button class="btn btn-sm btn-perigo" data-acao="folga-del" data-id="${f.id}" data-prof="${profId}" title="Remover"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-x"></use></svg></button></li>`).join('')}</ul>`
      : '<p class="muted">Nenhuma folga cadastrada.</p>'}
  `);
  document.getElementById('folga-add').onclick = async () => {
    const inp = document.getElementById('folga-nova-data');
    if (!inp.value) { toast('Escolha uma data.', 'erro'); return; }
    try {
      await api('/api/folgas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prof_id: profId, data: inp.value }),
      });
      await carregarFolgas(); // atualiza o cache p/ a nova folga valer na elegibilidade
      let ajuste = null;
      try {
        ajuste = await ajustarFolgaConflitante(profId, inp.value);
      } catch (e) { /* ajuste automático falhou (ex.: semana travada); a folga em si já foi gravada */ }
      if (ajuste && ajuste.length) {
        toast(`Folga cadastrada. Ajuste automático: ${ajuste.join(' · ')}`, 'ok');
      } else {
        toast('Folga cadastrada.', 'ok');
      }
      await depoisMudarFolga(profId);
    } catch (err) {
      toast(err.message, 'erro');
    }
  };
}

// ---------- Contas de acesso (papel: admin x profissional) ----------
// A aba Cadastro só aparece para admin, mas a carga é defendida também aqui.

async function carregarContas() {
  if (!window.Auth || !window.Auth.ehAdmin || !window.Auth.ehAdmin()) return;
  try {
    renderizarContas(await api('/api/auth/contas'));
  } catch { /* sem permissão ou servidor fora — não bloqueia o resto */ }
}

function badgeStatusConta(status) {
  if (status === 'ativa') return '<span class="badge badge-pago">Ativa</span>';
  if (status === 'pendente') return '<span class="badge badge-pendente">Pendente</span>';
  return '<span class="badge badge-pendente">Rejeitada</span>';
}

function renderizarContas(contas) {
  const tbody = document.getElementById('contas-tbody');
  if (!tbody) return;
  if (!contas.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center;">Nenhuma conta.</td></tr>';
    return;
  }
  tbody.innerHTML = contas.map((c) => `
    <tr data-id="${c.id}">
      <td>${escapeHtml(c.nome)}</td>
      <td><code>${escapeHtml(c.email)}</code></td>
      <td>${badgeStatusConta(c.status)}</td>
      <td>
        <select class="sel-papel" data-id="${c.id}" aria-label="Papel de ${escapeHtml(c.nome)}">
          <option value="admin" ${c.papel === 'admin' ? 'selected' : ''}>Admin</option>
          <option value="profissional" ${c.papel !== 'admin' ? 'selected' : ''}>Profissional</option>
        </select>
      </td>
    </tr>`).join('');
  tbody.querySelectorAll('select').forEach((sel) => UI.enhance(sel));
}

// Troca de papel (delegação; o select customizado dispara change nativo)
document.getElementById('contas-tbody').addEventListener('change', async (e) => {
  const sel = e.target.closest('select.sel-papel');
  if (!sel) return;
  const id = sel.dataset.id;
  const papel = sel.value;
  sel.disabled = true;
  try {
    await api(`/api/auth/contas/${id}/papel`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ papel }),
    });
    toast('Papel atualizado.', 'ok');
  } catch (err) {
    toast('Erro ao alterar papel: ' + err.message, 'erro');
  } finally {
    sel.disabled = false;
    await carregarContas(); // sempre reconferir o que está no banco
  }
});