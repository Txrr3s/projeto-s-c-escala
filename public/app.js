/* =========================================================
 * app.js — núcleo do SPA: navegação, helpers, aba Escala
 * ========================================================= */

// ---------- Estado global compartilhado (janela de scripts) ----------
window.App = {
  profissionais: [],          // lista em cache (recarregada por refreshProfissionais)
  semanaAtual: mondayOf(new Date()), // segunda-feira da semana exibida (Date)
  mesAtual: new Date(new Date().getFullYear(), new Date().getMonth(), 1), // 1º dia do mês exibido
  vistaEscala: 'mes',        // visão principal da aba Escala: 'mes' | 'semana'
  disponiveisPorData: new Map(), // YYYY-MM-DD -> [nomes] — disponibilidade informada no grupo (importar.js); só dica visual
  toastTimer: null,
};

function pad2(n) { return String(n).padStart(2, '0'); }

function fmtDateISO(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function mondayOf(d) {
  const dt = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = dt.getDay(); // 0=domingo
  const diff = dow === 0 ? -6 : 1 - dow; // volta para segunda
  dt.setDate(dt.getDate() + diff);
  return dt;
}

function addDays(d, n) {
  const dt = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  dt.setDate(dt.getDate() + n);
  return dt;
}

function fmtBR(iso) {
  // iso: YYYY-MM-DD -> DD/MM/YYYY
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

// Dica visual: quem informou disponibilidade para o dia no grupo (importador).
// Não bloqueia nada — é só referência para quem monta a escala (App.disponiveisPorData).
function hintDisponibilidade(iso) {
  const nomes = App.disponiveisPorData.get(iso);
  if (!nomes || !nomes.length) return '';
  return ` <span class="disp-hint" title="Disponibilidade informada no grupo: ${escapeHtml(nomes.join(', '))}">●</span>`;
}

const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

// ---------- Toast ----------
function toast(msg, tipo) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'show' + (tipo ? ' ' + tipo : '');
  clearTimeout(App.toastTimer);
  App.toastTimer = setTimeout(() => { el.className = ''; }, 3200);
}

// ---------- Helpers de fetch ----------
async function api(url, opts) {
  const res = await fetch(url, opts);
  let body = null;
  try { body = await res.json(); } catch { /* sem corpo */ }
  if (!res.ok) {
    if (res.status === 401 && window.Auth) window.Auth.sessaoExpirou();
    throw new Error((body && body.erro) || `HTTP ${res.status}`);
  }
  return body;
}

// ---------- Recarregar profissionais (usado por todas as abas) ----------
async function refreshProfissionais() {
  App.profissionais = await api('/api/profissionais');
  return App.profissionais;
}

function profById(id) {
  return App.profissionais.find(p => p.id === Number(id)) || null;
}

// ---------- Navegação de abas ----------
document.getElementById('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab-btn');
  if (!btn) return;
  const nome = btn.dataset.tab;

  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `panel-${nome}`));

  // hooks de carregamento por aba
  if (nome === 'escala') { carregarEscala(); atualizarAvisoPendencias(); }
  if (nome === 'cadastro') carregarCadastro();
  if (nome === 'remedios') carregarRemedios();
  if (nome === 'financas') { carregarFinancas(); atualizarAvisoPendencias(); }
  if (nome === 'despesas') carregarDespesas();
  if (nome === 'exportacao') prepararExportacao();
});

// =========================================================
// ABA ESCALA
// =========================================================

function semanaLabel(mondayDate) {
  const sunday = addDays(mondayDate, 6);
  return `${fmtBR(fmtDateISO(mondayDate))} a ${fmtBR(fmtDateISO(sunday))}`;
}

// Intervalo compacto para a coluna SEMANA: "30/11 → 06/12" (com ano quando cruza)
function semanaCurta(mondayDate) {
  const sunday = addDays(mondayDate, 6);
  const mi = fmtDateISO(mondayDate), si = fmtDateISO(sunday);
  const md = `${mi.slice(8)}/${mi.slice(5, 7)}`;
  const sd = `${si.slice(8)}/${si.slice(5, 7)}`;
  return mi.slice(0, 4) === si.slice(0, 4) ? `${md} → ${sd}` : `${md}/${mi.slice(2, 4)} → ${sd}/${si.slice(2, 4)}`;
}

function mesLabel(d) {
  const s = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function mesKey(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

// Quantas semanas separa a semana exibida da semana atual (0 = atual, + = à frente, - = atrás)
function diffSemanas(monday) {
  const atual = mondayOf(new Date());
  return Math.round((monday - atual) / (7 * 24 * 60 * 60 * 1000));
}

// Quantos meses separam o mês exibido do mês atual (0 = atual, + = à frente, - = atrás)
function diffMeses(d) {
  const hoje = new Date();
  return (d.getFullYear() - hoje.getFullYear()) * 12 + (d.getMonth() - hoje.getMonth());
}

function badgeIndicador(diff, singular, plural) {
  if (diff === 0) return `<span class="badge badge-periodo atual">${singular} atual</span>`;
  if (diff > 0) return `<span class="badge badge-periodo futuro">${diff} ${plural} à frente</span>`;
  const n = -diff;
  return `<span class="badge badge-periodo passado">${n} ${plural} atrás</span>`;
}

// Dias que já passaram ficam somente leitura (requisito), DIA A DIA:
// no mês/semana atual, os dias anteriores a hoje não são editáveis; hoje em diante, sim.
function hojeIso() { return fmtDateISO(new Date()); }
function isoPassado(iso) { return iso < hojeIso(); } // em YYYY-MM-DD a comparação lexicográfica é cronológica

// Estado do período exibido: 'aberto' (nenhum dia passou), 'parcial' (alguns) ou 'encerrado' (todos)
function estadoPeriodoEscala() {
  const hoje = hojeIso();
  let total = 0, passados = 0;
  if (App.vistaEscala === 'mes') {
    const ano = App.mesAtual.getFullYear();
    const mes = App.mesAtual.getMonth();
    const qtd = new Date(ano, mes + 1, 0).getDate();
    for (let i = 0; i < qtd; i++) { total++; if (fmtDateISO(new Date(ano, mes, 1 + i)) < hoje) passados++; }
  } else {
    for (let i = 0; i < 7; i++) { total++; if (fmtDateISO(addDays(App.semanaAtual, i)) < hoje) passados++; }
  }
  if (passados === 0) return 'aberto';
  if (passados === total) return 'encerrado';
  return 'parcial';
}

async function carregarEscala() {
  try {
    await refreshProfissionais();
    await renderizarEscala();
  } catch (e) {
    toast('Erro ao carregar escala: ' + e.message, 'erro');
  }
}

function opcoesProfissionais(selecionado, iso) {
  const opts = App.profissionais.map(p => {
    const folga = Boolean(iso && App.folgasPorProf.get(p.id)?.has(iso));
    return `<option value="${p.id}" ${p.id === Number(selecionado) ? 'selected' : ''}${folga ? ' disabled' : ''}>${escapeHtml(p.nome)}${folga ? ' (folga)' : ''}</option>`;
  }).join('');
  return `<option value="">— vazio —</option>${opts}`;
}

// Folgas / indisponibilidade: profId → Set(dates YYYY-MM-DD)
async function carregarFolgas() {
  const folgas = await api('/api/folgas');
  const map = new Map();
  for (const f of folgas) {
    if (!map.has(f.prof_id)) map.set(f.prof_id, new Set());
    map.get(f.prof_id).add(f.data);
  }
  App.folgasPorProf = map;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function theadColunas(cols) {
  const turno1 = '<span class="badge badge-turno1">Turno 1</span> 7h–19h';
  const turno2 = '<span class="badge badge-turno2">Turno 2</span> 19h–7h';
  return `<tr>${cols.map(c => `<th${c.alinh === 'right' ? ' style="text-align:right;"' : ''}>${c.txt}</th>`).join('')}</tr>`;
}

function theadSemanal() {
  return theadColunas([
    { txt: 'Dia' },
    { txt: 'Data' },
    { txt: turno1Header() },
    { txt: turno2Header() },
  ]);
}

function theadMensal() {
  return theadColunas([
    { txt: 'Semana' },
    { txt: 'Dia' },
    { txt: 'Data' },
    { txt: turno1Header() },
    { txt: turno2Header() },
  ]);
}

function turno1Header() { return '<span class="badge badge-turno1">Turno 1</span> 7h–19h'; }
function turno2Header() { return '<span class="badge badge-turno2">Turno 2</span> 19h–7h'; }

async function renderizarEscala() {
  fecharCelulaPop();
  atualizarControlesEscala();
  if (App.vistaEscala === 'mes') await renderizarEscalaMensal();
  else await renderizarEscalaSemanal();
}

// Atualiza rótulo, indicador de posição (atual/à frente/atrás) e visibilidade dos controles
function atualizarControlesEscala() {
  const ehMes = App.vistaEscala === 'mes';
  document.getElementById('btn-vista-mes').classList.toggle('active', ehMes);
  document.getElementById('btn-vista-semana').classList.toggle('active', !ehMes);
  document.getElementById('btn-copiar-semana').style.display = ehMes ? 'none' : '';
  document.getElementById('btn-balancear').style.display = diffSemanas(App.semanaAtual) < 0 ? 'none' : '';

  let label, indicador;
  if (ehMes) {
    label = mesLabel(App.mesAtual);
    indicador = badgeIndicador(diffMeses(App.mesAtual), 'mês', 'meses');
  } else {
    label = semanaLabel(App.semanaAtual);
    indicador = badgeIndicador(diffSemanas(App.semanaAtual), 'semana', 'semanas');
  }
  document.getElementById('escala-periodo-label').textContent = `(${label})`;
  document.getElementById('escala-indicador').innerHTML = indicador;

  const nota = document.getElementById('escala-nota');
  if (nota) {
    const estado = estadoPeriodoEscala();
    nota.innerHTML = estado === 'aberto'
      ? 'Selecione o profissional em cada célula para agendar; deixe vazio para remover. Salvamento automático.'
      : estado === 'parcial'
        ? '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-lock"></use></svg> Dias que já passaram ficam somente leitura; da hoje em diante é editável.'
        : '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-lock"></use></svg> Período encerrado — somente leitura. Semanas/meses que já passaram não podem mais ser editados.';
  }
}

function celulaEscala(iso, bloqueado) {
  const title = bloqueado ? ' title="Dia que já passou — somente leitura"' : '';
  // Chip customizado (botão + popup bonito); o <select> nativo fica oculto como fonte de verdade
  const btn = bloqueado ? 'disabled' : '';
  return `
        <td data-dia="${iso}" data-turno="1"${title}>
          <button type="button" class="cel-btn vazio" ${btn}>— vazio —</button>
          <select class="celula-escala" data-acao="escala" ${btn}>
            ${opcoesProfissionais(null, iso)}
          </select>
        </td>
        <td data-dia="${iso}" data-turno="2"${title}>
          <button type="button" class="cel-btn vazio" ${btn}>— vazio —</button>
          <select class="celula-escala" data-acao="escala" ${btn}>
            ${opcoesProfissionais(null, iso)}
          </select>
        </td>`;
}

// Visão semanal: 7 dias da semana navegada (também usada para visualizar períodos passados)
async function renderizarEscalaSemanal() {
  document.getElementById('escala-thead').innerHTML = theadSemanal();
  const tbody = document.getElementById('escala-tbody');
  const monday = App.semanaAtual;
  const hoje = hojeIso();

  let rows = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    const iso = fmtDateISO(d);
    const dow = d.getDay();
    const fds = dow === 0 || dow === 6;
    rows += `
      <tr class="${iso === hoje ? 'row-hoje' : ''}">
        <td class="${fds ? 'fim-de-semana' : ''}">${DIAS_SEMANA[dow]}</td>
        <td class="${fds ? 'fim-de-semana' : ''}">${fmtBR(iso)}${hintDisponibilidade(iso)}</td>
        ${celulaEscala(iso, iso < hoje)}
      </tr>`;
  }
  tbody.innerHTML = rows;
  await preencherEscala(`/api/escala?semana=${fmtDateISO(monday)}`);
}

// Visão mensal (principal): todos os dias do mês, agrupados em semanas (segunda a domingo)
async function renderizarEscalaMensal() {
  document.getElementById('escala-thead').innerHTML = theadMensal();
  const tbody = document.getElementById('escala-tbody');
  const ano = App.mesAtual.getFullYear();
  const mes = App.mesAtual.getMonth();
  const qtdDias = new Date(ano, mes + 1, 0).getDate();
  const hoje = hojeIso();

  // Agrupa os dias do mês pela segunda-feira da semana a que pertencem
  const grupos = new Map(); // mondayIso -> [Date, ...]
  for (let i = 0; i < qtdDias; i++) {
    const d = new Date(ano, mes, 1 + i);
    const key = fmtDateISO(mondayOf(d));
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(d);
  }

  let rows = '';
  for (const [mondayKey, dias] of grupos) {
    dias.forEach((d, idx) => {
      const iso = fmtDateISO(d);
      const dow = d.getDay();
      const fds = dow === 0 || dow === 6;
      const monday = new Date(mondayKey + 'T12:00:00');
      const encerrada = dias.every(d => fmtDateISO(d) < hoje);
      const atual = diffSemanas(monday) === 0;
      const celulaSemana = idx === 0
        ? `<td class="celula-semana${atual ? ' sem-atual' : ''}${encerrada ? ' sem-encerrada' : ''}" rowspan="${dias.length}">
            <div class="sem-card">
              <span class="sem-range">${semanaCurta(monday)}</span>
              ${atual ? '<span class="sem-chip chip-atual">atual</span>' : ''}
              ${encerrada ? '<span class="sem-chip chip-encerrada"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-lock"></use></svg> encerrada</span>' : ''}
            </div>
          </td>`
        : '';
      rows += `
      <tr class="${iso === hoje ? 'row-hoje' : ''}">
        ${celulaSemana}
        <td class="${fds ? 'fim-de-semana' : ''}">${DIAS_SEMANA[dow]}</td>
        <td class="${fds ? 'fim-de-semana' : ''}">${fmtBR(iso)}${hintDisponibilidade(iso)}</td>
        ${celulaEscala(iso, iso < hoje)}
      </tr>`;
    });
  }
  tbody.innerHTML = rows;
  await preencherEscala(`/api/escala/mes/${mesKey(App.mesAtual)}`);
}

// Preenche os <select> da tabela com os agendamentos retornados pela API
async function preencherEscala(url) {
  try {
    const dados = await api(url);
    for (const linha of dados.dias) {
      setCelula(linha.data, 1, linha.prof_t1);
      setCelula(linha.data, 2, linha.prof_t2);
    }
  } catch (e) {
    toast('Erro ao carregar a escala: ' + e.message, 'erro');
  }
}

function setCelula(dataIso, turno, profId) {
  const td = document.querySelector(`td[data-dia="${dataIso}"][data-turno="${turno}"]`);
  if (!td) return;
  // Cores por estado: amarelo = sem ninguém escalado, azul = T1, roxo = T2
  td.classList.remove('cel-vazia', 'cel-t1', 'cel-t2');
  td.classList.add(profId ? (turno === 1 ? 'cel-t1' : 'cel-t2') : 'cel-vazia');
  const sel = td.querySelector('select');
  if (sel) {
    sel.value = profId ? String(profId) : '';
    sel.classList.toggle('vazio', !profId);
  }
  const btn = td.querySelector('.cel-btn');
  if (btn) {
    const p = profId ? profById(profId) : null;
    btn.textContent = p ? p.nome : '— vazio —';
    btn.classList.toggle('vazio', !p);
  }
}

// ===== Dropdown customizado das células da escala (substitui o popup nativo do SO) =====
let celPop = null; // { sel, btn, el }

function fecharCelulaPop(retornarFoco) {
  if (!celPop) return;
  const { el, btn } = celPop;
  celPop = null;
  el.remove();
  if (retornarFoco) btn.focus();
}

function abrirCelulaPop(btn) {
  fecharCelulaPop();
  if (window.UI) window.UI.fecharSelectPop(); // nunca dois popups ao mesmo tempo
  const td = btn.closest('td');
  const sel = td.querySelector('select.celula-escala');
  if (!sel || sel.disabled) return;

  const iso = td.dataset.dia;
  const turno = td.dataset.turno;
  const dow = new Date(iso + 'T12:00:00').getDay();

  const el = document.createElement('div');
  el.className = 'cel-pop';
  el.setAttribute('role', 'listbox');
  el.innerHTML = `
    <div class="cel-pop-head">${DIAS_SEMANA[dow]} · ${fmtBR(iso)} — <span class="badge badge-turno${turno}">Turno ${turno}</span></div>
    ${[...sel.options].map(o => {
      const atual = o.value === sel.value;
      return `<button type="button" role="option" aria-selected="${atual}" class="cel-pop-item${atual ? ' sel' : ''}" data-valor="${o.value}" ${o.disabled ? 'disabled' : ''}>${o.disabled ? '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-prohibit"></use></svg> ' : atual ? '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-check"></use></svg> ' : ''}${escapeHtml(o.textContent)}</button>`;
    }).join('')}
  `;
  document.body.appendChild(el);
  celPop = { sel, btn, el };
  posicionarCelulaPop();

  // Foca o item atual (ou o primeiro habilitado) para navegação por teclado.
  // preventScroll: sem isso, o foco rola a página e o handler de scroll reposicionaria/fecharia na hora
  const primeiro = el.querySelector('.cel-pop-item.sel:not(:disabled)') || el.querySelector('.cel-pop-item:not(:disabled)');
  if (primeiro) primeiro.focus({ preventScroll: true });
}

// Posiciona o popup junto ao botão: abaixo dele; sem espaço, vira para cima; clamp horizontal.
// Chamado também em scroll/resize, então o popup acompanha o botão em vez de fechar.
function posicionarCelulaPop() {
  if (!celPop) return;
  const GAP = 6, M = 8;
  const r = celPop.btn.getBoundingClientRect();
  const el = celPop.el;
  el.style.width = Math.max(r.width, 240) + 'px';
  const popH = el.offsetHeight, popW = el.offsetWidth;
  let y = r.bottom + GAP;
  if (y + popH > window.innerHeight - M) y = Math.max(M, r.top - popH - GAP);
  el.style.left = Math.min(Math.max(M, r.left), window.innerWidth - popW - M) + 'px';
  el.style.top = y + 'px';
}

// Clipe da célula alterna o popup; clicar no mesmo clipe fecha
document.getElementById('escala-tbody').addEventListener('click', (e) => {
  const btn = e.target.closest('.cel-btn');
  if (!btn || btn.disabled) return;
  if (celPop && celPop.btn === btn) { fecharCelulaPop(); return; }
  abrirCelulaPop(btn);
});

// Fora do popup, scroll da página, resize ou Escape fecham/reposicionam (scroll interno do popup não)
document.addEventListener('click', (e) => {
  if (!celPop) return;
  if (celPop.el.contains(e.target) || e.target.closest('.cel-btn')) return;
  fecharCelulaPop();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharCelulaPop(true); });
window.addEventListener('scroll', (e) => {
  if (celPop && celPop.el.contains(e.target)) return;
  posicionarCelulaPop();
}, true);
window.addEventListener('resize', posicionarCelulaPop);

// Setas navegam os itens do popup
document.addEventListener('keydown', (e) => {
  if (!celPop || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
  e.preventDefault();
  const itens = [...celPop.el.querySelectorAll('.cel-pop-item:not(:disabled)')];
  const i = itens.indexOf(document.activeElement);
  const prox = e.key === 'ArrowDown' ? Math.min(itens.length - 1, i + 1) : Math.max(0, i - 1);
  if (itens[prox]) itens[prox].focus();
});

// Escolher item: escreve no select oculto e dispara change (lógica de salvamento existente)
document.addEventListener('click', (e) => {
  const item = e.target.closest('.cel-pop-item');
  if (!item || item.disabled || !celPop) return;
  const { sel } = celPop;
  fecharCelulaPop();
  sel.value = item.dataset.valor;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
});

// Troca no select -> salva imediatamente
document.getElementById('escala-tbody').addEventListener('change', async (e) => {
  const sel = e.target;
  if (!sel.classList.contains('celula-escala') || sel.disabled) return;
  const td = sel.closest('td');
  const data = td.dataset.dia;
  const turno = Number(td.dataset.turno);

  // POST /api/escala aceita um campo por vez: ausente mantém o valor atual, null limpa a célula.
  try {
    await api('/api/escala', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, prof_t1: turno === 1 ? (sel.value || null) : undefined, prof_t2: turno === 2 ? (sel.value || null) : undefined }),
    });
    toast(`Salvo: ${fmtBR(data)} turno ${turno}`, 'ok');
    setCelula(data, turno, sel.value || null); // atualiza a cor da célula na hora
  } catch (err) {
    toast('Erro ao salvar: ' + err.message, 'erro');
    renderizarEscala(); // reverte visual
  }
});

// Navegação de período (semana ou mês, conforme a visão ativa)
function moverPeriodo(dir) {
  if (App.vistaEscala === 'mes') {
    App.mesAtual = new Date(App.mesAtual.getFullYear(), App.mesAtual.getMonth() + dir, 1);
  } else {
    App.semanaAtual = addDays(App.semanaAtual, 7 * dir);
  }
  renderizarEscala();
}

document.getElementById('btn-periodo-anterior').addEventListener('click', () => moverPeriodo(-1));
document.getElementById('btn-periodo-proximo').addEventListener('click', () => moverPeriodo(1));
document.getElementById('btn-periodo-atual').addEventListener('click', () => {
  if (App.vistaEscala === 'mes') {
    const hoje = new Date();
    App.mesAtual = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  } else {
    App.semanaAtual = mondayOf(new Date());
  }
  renderizarEscala();
});

// Alternância entre as visões mensal (principal) e semanal
document.querySelectorAll('.vista-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (App.vistaEscala === btn.dataset.vista) return;
    App.vistaEscala = btn.dataset.vista;
    renderizarEscala();
  });
});

// Copiar semana anterior
document.getElementById('btn-copiar-semana').addEventListener('click', async () => {
  try {
    const destino = fmtDateISO(App.semanaAtual);
    const origem = fmtDateISO(addDays(App.semanaAtual, -7));
    const r = await api('/api/escala/copiar-semana', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origem, destino }),
    });
    toast(r.mensagem || 'Semana copiada!', 'ok');
    renderizarEscala();
  } catch (e) {
    toast('Erro ao copiar: ' + e.message, 'erro');
  }
});

// =========================================================
// Preenchimento automático da semana (equilíbrio de turnos)
// =========================================================
document.getElementById('btn-balancear').addEventListener('click', balancearSemana);

// Regra de elegibilidade compartilhada (balanceamento e ajuste automático de folga):
// ativo, sem folga no dia, não ocupa o outro turno do dia, e (para T1) não fez T2 no dia anterior.
// Critério: quem tem menos turnos no mês; desempate alfabético. Retorna o melhor candidato ou null.
function escolherCandidato(ativos, { iso, turno, outroTurnoOcupado, ontemT2, temFolga, totalMes }) {
  return ativos
    .filter(p => {
      if (temFolga(p.id, iso)) return false;
      if (outroTurnoOcupado === p.id) return false; // ninguém faz T1+T2 no mesmo dia
      if (turno === 1 && ontemT2 === p.id) return false; // descanso: T2 termina 7h, T1 começa 7h
      return true;
    })
    .sort((a, b) => totalMes(a.id) - totalMes(b.id) || a.nome.localeCompare(b.nome, 'pt-BR'))[0] || null;
}

// Ajuste automático: se a folga recém-cadaída cair num dia em que o profissional JÁ está escalado,
// tira ele daquele turno e preenche a vaga com outro profissional elegível (mesmas regras do balanceamento).
// Retorna uma lista de textos descrevendo o que foi ajustado, ou null se não houve conflito.
async function ajustarFolgaConflitante(profId, iso) {
  const dia = await api(`/api/escala/dia/${iso}`);
  const conflitaT1 = dia.prof_t1 === profId;
  const conflitaT2 = dia.prof_t2 === profId;
  if (!conflitaT1 && !conflitaT2) return null; // profissional não estava escalado nesse dia

  // Contagem de turnos no mês (métrica de equilíbrio), já descontando o dia da folga
  const d = new Date(iso + 'T12:00:00');
  const mesChave = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  const mesDados = await api(`/api/escala/mes/${mesChave}`);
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

  // Quem fez T2 no dia anterior (regra de descanso ao preencher T1)
  const diaAnterior = await api(`/api/escala/dia/${fmtDateISO(addDays(d, -1))}`);
  const ontemT2 = diaAnterior.prof_t2 || null;

  const ativos = App.profissionais.filter(p => p.ativo);
  const temFolga = (pid, iso2) => Boolean(App.folgasPorProf.get(pid)?.has(iso2));
  const totalMes = (pid) => { const cc = contagem.get(pid); return cc ? cc.t1 + cc.t2 : 0; };
  const ocupacao = { t1: conflitaT1 ? null : (dia.prof_t1 || null), t2: conflitaT2 ? null : (dia.prof_t2 || null) };

  const ajustes = [];
  for (const [conflita, turno] of [[conflitaT1, 1], [conflitaT2, 2]]) {
    if (!conflita) continue;
    const outroTurno = turno === 1 ? 't2' : 't1';
    const reposicao = escolherCandidato(ativos, {
      iso, turno,
      outroTurnoOcupado: ocupacao[outroTurno],
      ontemT2: turno === 1 ? ontemT2 : null,
      temFolga, totalMes,
    });
    if (reposicao) {
      await api('/api/escala', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: iso, [turno === 1 ? 'prof_t1' : 'prof_t2']: reposicao.id }),
      });
      ocupacao[turno === 1 ? 't1' : 't2'] = reposicao.id;
      contar(reposicao.id, turno);
      ajustes.push(`T${turno}: ${reposicao.nome}`);
    } else {
      ajustes.push(`T${turno}: sem candidato elegível`);
    }
  }
  return ajustes;
}

async function balancearSemana() {
  if (diffSemanas(App.semanaAtual) < 0) {
    toast('Período encerrado: a escala de semanas passadas não pode mais ser editada.', 'erro');
    return;
  }
  try {
    const monday = App.semanaAtual;
    const mesChave = `${monday.getFullYear()}-${pad2(monday.getMonth() + 1)}`;
    const [mesDados, semDados, anterior] = await Promise.all([
      api(`/api/escala/mes/${mesChave}`),
      api(`/api/escala?semana=${fmtDateISO(monday)}`),
      api(`/api/escala/dia/${fmtDateISO(addDays(monday, -1))}`),
    ]);

    // Contagem de turnos no mês (métrica de equilíbrio) + quem fez T2 em cada dia (regra de descanso)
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

    const ativos = App.profissionais.filter(p => p.ativo);
    if (!ativos.length) { toast('Cadastre profissionais antes de balancear.', 'erro'); return; }
    const temFolga = (pid, iso) => Boolean(App.folgasPorProf.get(pid)?.has(iso));
    const totalMes = (pid) => { const c = contagem.get(pid); return c ? c.t1 + c.t2 : 0; };

    let diasAlterados = 0;
    let semCandidato = 0;
    const resumo = new Map(); // nome -> turnos preenchidos nesta semana
    const hoje = hojeIso();
    for (let i = 0; i < 7; i++) {
      const iso = fmtDateISO(addDays(monday, i));
      if (iso < hoje) continue; // dia que já passou: somente leitura, não preenche
      const atual = semDados.dias.find(d => d.data === iso) || { prof_t1: null, prof_t2: null };
      const dia = { t1: atual.prof_t1 || null, t2: atual.prof_t2 || null };
      const ontemT2 = t2PorDia.get(fmtDateISO(addDays(monday, i - 1))) || null;
      const body = { data: iso };
      for (const turno of [1, 2]) {
        const chave = turno === 1 ? 't1' : 't2';
        if (dia[chave]) continue; // respeita o que já está escalado
        const outroTurno = turno === 1 ? 't2' : 't1';
        const escolha = escolherCandidato(ativos, {
          iso,
          turno,
          outroTurnoOcupado: dia[outroTurno] || null,
          ontemT2,
          temFolga,
          totalMes,
        });
        if (!escolha) { semCandidato++; continue; }
        dia[chave] = escolha.id;
        body[turno === 1 ? 'prof_t1' : 'prof_t2'] = escolha.id;
        contar(escolha.id, turno);
        resumo.set(escolha.nome, (resumo.get(escolha.nome) || 0) + 1);
      }
      if (Object.keys(body).length === 1) continue; // nada a preencher neste dia
      await api('/api/escala', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      diasAlterados++;
    }

    if (!diasAlterados) {
      toast('Nada a preencher: todas as células desta semana já têm profissional.', 'ok');
    } else {
      const partes = [...resumo.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR')).map(([nome, n]) => `${nome} ${n}`);
      toast(`Semana balanceada (${diasAlterados} dia(s)): ${partes.join(' · ')}${semCandidato ? ` — ${semCandidato} célula(s) sem candidato (folga/conflito)` : ''}`, 'ok');
    }
    await carregarEscala();
  } catch (e) {
    toast('Erro ao balancear: ' + e.message, 'erro');
  }
}

// Consultar um dia específico
document.getElementById('btn-consultar-dia').addEventListener('click', async () => {
  const data = document.getElementById('consultar-data').value;
  const box = document.getElementById('resultado-consulta');
  if (!data) { toast('Escolha uma data', 'erro'); return; }
  try {
    const r = await api(`/api/escala/dia/${data}`);
    box.innerHTML = `
      <div class="consulta-resultado">
        <p><strong>${fmtBR(data)}</strong> (${DIAS_SEMANA[new Date(data + 'T12:00:00').getDay()]})</p>
        <p>Turno 1 (7h–19h): <span class="badge badge-turno1">${r.prof_t1 ? escapeHtml(r.nome_t1) : '—'}</span></p>
        <p>Turno 2 (19h–7h): <span class="badge badge-turno2">${r.prof_t2 ? escapeHtml(r.nome_t2) : '—'}</span></p>
      </div>`;
  } catch (e) {
    box.innerHTML = `<p class="erro-texto">Erro: ${escapeHtml(e.message)}</p>`;
  }
});

// =========================================================
// AVISO GLOBAL: semanas encerradas com pagamento pendente
// =========================================================

async function atualizarAvisoPendencias() {
  if (window.Auth && window.Auth.ehAdmin && !window.Auth.ehAdmin()) return; // pendências financeiras são do admin
  let dados;
  try {
    dados = await api('/api/pendencias');
  } catch {
    return; // servidor fora do ar etc. — não bloqueia o resto
  }
  const html = dados.pendencias.length ? avisoPendenciasHtml(dados.pendencias) : '';
  for (const id of ['pendencias-escala', 'pendencias-financas']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  }
}

function avisoPendenciasHtml(pendencias) {
  const total = pendencias.reduce((s, p) => s + p.faltam, 0);
  const linhas = pendencias.map(p => `
    <tr>
      <td>${escapeHtml(p.nome)}${p.ativo ? '' : ' <span class="badge badge-pendente">inativo</span>'}</td>
      <td>${fmtBR(p.semana_ref)} a ${fmtBR(fmtDateISO(addDays(new Date(p.semana_ref + 'T12:00:00'), 6)))}</td>
      <td>${p.qtd_t1}</td>
      <td>${p.qtd_t2}</td>
      <td>${fmtMoeda(p.deve)}</td>
      <td>${fmtMoeda(p.pago)}</td>
      <td><strong style="color: var(--red);">${fmtMoeda(p.faltam)}</strong></td>
      <td style="text-align:right; white-space:nowrap;">
        <button class="btn btn-sm btn-primary" data-acao="quitar" data-pid="${p.profissional_id}" data-semana="${p.semana_ref}" data-faltam="${p.faltam}"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-coins"></use></svg> Quitar</button>
      </td>
    </tr>`).join('');

  return `
    <div class="aviso-pendencia">
      <div class="aviso-titulo"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-warning"></use></svg> PAGAMENTO PENDENTE — ${pendencias.length} semana(s) encerrada(s) sem pagamento total (${fmtMoeda(total)} em aberto)</div>
      <div class="aviso-corpo">
        <div class="table-wrap">
          <table class="data">
            <thead>
              <tr>
                <th>Profissional</th><th>Semana</th><th>Turnos T1</th><th>Turnos T2</th>
                <th>Devido</th><th>Pago</th><th>Falta</th><th style="text-align:right;">Ação</th>
              </tr>
            </thead>
            <tbody>${linhas}</tbody>
          </table>
        </div>
        <p class="muted mt-12">Semanas que já passaram não são mais editáveis na escala; os pagamentos continuam podendo ser registrados/estornados normalmente.</p>
      </div>
    </div>`;
}

// Delegação dos botões "Quitar" (o aviso é renderizado em dois containers)
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-acao="quitar"]');
  if (!btn) return;
  const id = Number(btn.dataset.pid);
  const semana = btn.dataset.semana;
  const faltam = Number(btn.dataset.faltam);
  const p = profById(id);
  const entrada = await UI.pedirValor(
    'Registrar pagamento',
    `Profissional: <strong>${escapeHtml(p ? p.nome : '#' + id)}</strong> · Semana: ${fmtBR(semana)} · Em aberto: <strong>${fmtMoeda(faltam)}</strong>`,
    faltam ? faltam.toFixed(2) : ''
  );
  if (entrada === null) return;
  const valor = Number(String(entrada).replace(',', '.'));
  if (!valor || valor <= 0) { toast('Valor inválido.', 'erro'); return; }
  try {
    await api('/api/pagamentos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profissional_id: id, semana_ref: semana, valor }),
    });
    toast(`Pagamento de ${fmtMoeda(valor)} registrado.`, 'ok');
    await atualizarAvisoPendencias();
    if (typeof renderizarFinancas === 'function') await renderizarFinancas();
  } catch (err) {
    toast('Erro ao registrar pagamento: ' + err.message, 'erro');
  }
});

// =========================================================
// MODAIS (detalhes de profissionais / limpar banco de dados)
// =========================================================

function abrirModalDetalhes(titulo, htmlConteudo) {
  document.getElementById('modal-detalhes-titulo').textContent = titulo;
  document.getElementById('modal-detalhes-corpo').innerHTML = htmlConteudo;
  document.getElementById('modal-detalhes').hidden = false;
}

function fecharModalDetalhes() {
  document.getElementById('modal-detalhes').hidden = true;
}

// ---------- Limpar banco de dados (confirmação com desbloqueio após 3s) ----------
let limparContador = null;

function abrirModalLimpar() {
  const modal = document.getElementById('modal-limpar');
  const btn = document.getElementById('modal-limpar-confirmar');
  const texto = document.getElementById('modal-limpar-texto');
  modal.hidden = false;
  btn.disabled = true;
  let restante = 3;
  texto.textContent = `Aguarde ${restante}s…`;
  clearInterval(limparContador);
  limparContador = setInterval(() => {
    restante--;
    if (restante <= 0) {
      clearInterval(limparContador);
      limparContador = null;
      btn.disabled = false;
      texto.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-trash"></use></svg> Apagar tudo';
    } else {
      texto.textContent = `Aguarde ${restante}s…`;
    }
  }, 1000);
}

function fecharModalLimpar() {
  clearInterval(limparContador);
  limparContador = null;
  document.getElementById('modal-limpar').hidden = true;
}

async function confirmarLimparBanco() {
  try {
    await api('/api/admin/limpar', { method: 'POST' });
    fecharModalLimpar();
    toast('Banco de dados limpo.', 'ok');
    // Recarrega tudo do zero
    App.profissionais = [];
    await carregarEscala();
    await carregarCadastro();
    await renderizarFinancas();
    await atualizarAvisoPendencias();
  } catch (e) {
    toast('Erro ao limpar banco: ' + e.message, 'erro');
  }
}

document.getElementById('btn-limpar-banco').addEventListener('click', abrirModalLimpar);
document.getElementById('modal-limpar-fechar').addEventListener('click', fecharModalLimpar);
document.getElementById('modal-limpar-cancelar').addEventListener('click', fecharModalLimpar);
document.getElementById('modal-limpar-confirmar').addEventListener('click', confirmarLimparBanco);
document.getElementById('modal-detalhes-fechar').addEventListener('click', fecharModalDetalhes);

// Clicar fora do modal (no overlay) fecha
for (const id of ['modal-detalhes', 'modal-limpar']) {
  document.getElementById(id).addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      if (id === 'modal-limpar') fecharModalLimpar(); else fecharModalDetalhes();
    }
  });
}

// Esc fecha o modal de detalhes
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') fecharModalDetalhes();
});

// ---------- Data do dia na topbar ----------
function configurarDataTopbar() {
  const el = document.getElementById('topbar-data');
  const s = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  el.textContent = s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- Tema claro/escuro ----------
function temaAtual() {
  return document.documentElement.getAttribute('data-theme') === 'escuro' ? 'escuro' : 'claro';
}

function aplicarTema(tema, animar) {
  const html = document.documentElement;
  if (tema === 'escuro') html.setAttribute('data-theme', 'escuro');
  else html.removeAttribute('data-theme');
  try { localStorage.setItem('sc-tema', tema); } catch (e) { /* storage indisponível */ }

  const btn = document.getElementById('btn-tema');
  if (btn) {
    btn.innerHTML = tema === 'escuro' ? '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-sun"></use></svg>' : '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-moon"></use></svg>';
    btn.title = tema === 'escuro' ? 'Usar tema claro (branco)' : 'Usar tema escuro';
    if (animar) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
  }

  // O gráfico usa as cores do tema: redesenha se a aba Finanças estiver visível
  if (typeof renderizarGrafico === 'function' && document.getElementById('panel-financas').classList.contains('active')) {
    renderizarGrafico();
  }
}

document.getElementById('btn-tema').addEventListener('click', () => {
  aplicarTema(temaAtual() === 'escuro' ? 'claro' : 'escuro', true);
});

// ---------- Bootstrap ----------
/** Carrega os dados do app — chamado pelo auth.js após login bem-sucedido. */
async function carregarDadosDoApp() {
  try { await carregarFolgas(); } catch (e) { toast('Erro ao carregar folgas: ' + e.message, 'erro'); }
  try { await window.Importar.carregarDisponiveis(); } catch { /* não bloqueia */ }
  carregarEscala();
  atualizarAvisoPendencias();
  window.Importar.atualizarFila(); // badge + fila de pedidos de folga na conta
}

document.addEventListener('DOMContentLoaded', async () => {
  configurarDataTopbar();
  aplicarTema(temaAtual(), false); // sincroniza o botão com o tema salvo (o <head> já aplicou a atributo)
  // Pré-preenche campos de data da exportação (mês atual)
  prepararExportacao();
  // Gate de login: sem sessão válida, o Auth mantém a tela de login visível
  await Auth.aoArrancar();
});