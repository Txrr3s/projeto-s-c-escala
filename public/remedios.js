/* =========================================================
 * remedios.js — aba Remédios: catálogo de remédios + rotinas
 * de horários.
 *
 * Rotinas são modulares: cada uma é uma grade semanal
 * independente (ex.: "Dias úteis" e "Fim de semana"). Vários
 * remédios podem compartilhar o mesmo horário (vários itens
 * com a mesma hora na mesma rotina).
 * ========================================================= */

// ---------- Estado em cache (recarregado por carregarRemedios) ----------
let remediosCache = [];   // catálogo: [{ id, nome, dose, obs, usos }]
let rotinasCache = [];    // [{ id, nome }]
let itensRemCache = [];   // [{ id, rotina_id, dia_semana, hora, remedio_id, remedio_nome, remedio_dose }]
let rotinaSelId = null;   // id da rotina exibida na grade (null = nenhuma)

// Ordem da semana na grade: segunda → domingo (mesma convenção do app)
const ORDEM_DIAS_REM = [1, 2, 3, 4, 5, 6, 0];

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Carregamento ----------
async function carregarRemedios() {
  try {
    const [catalogo, rotinas] = await Promise.all([
      api('/api/remedios'),
      api('/api/remedios/rotinas'),
    ]);
    remediosCache = catalogo;
    rotinasCache = rotinas.rotinas;
    itensRemCache = rotinas.itens;
    renderizarListaRemedios();
    preencherSelectRotinas();
    preencherSelectRemediosAdicao();
    preencherSelectDiasAdicao();
    renderizarGradeRemedios();
  } catch (e) {
    toast('Erro ao carregar remédios: ' + e.message, 'erro');
  }
}

// ---------- Catálogo de remédios ----------
function renderizarListaRemedios() {
  const tbody = document.getElementById('remedio-tbody');
  const filtro = (document.getElementById('busca-remedio').value || '').toLowerCase();
  const lista = remediosCache.filter(r => r.nome.toLowerCase().includes(filtro));

  if (lista.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="muted" style="text-align:center;">Nenhum remédio encontrado.</td></tr>`;
    return;
  }

  tbody.innerHTML = lista.map(r => `
    <tr data-id="${r.id}">
      <td><strong>${escapeHtml(r.nome)}</strong></td>
      <td>${r.dose ? escapeHtml(r.dose) : '<span class="muted">—</span>'}</td>
      <td>${r.obs ? escapeHtml(r.obs) : '<span class="muted">—</span>'}</td>
      <td>${r.usos} horário(s)</td>
      <td style="text-align:right; white-space:nowrap;">
        <button class="btn btn-sm" data-acao="editar" data-id="${r.id}" title="Editar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-pencil"></use></svg></button>
        <button class="btn btn-sm btn-perigo" data-acao="excluir" data-id="${r.id}" title="Excluir"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-trash"></use></svg></button>
      </td>
    </tr>`).join('');
}

document.getElementById('busca-remedio').addEventListener('input', renderizarListaRemedios);

// Salvar (novo ou edição) — mesmo padrão do formulário de profissionais
document.getElementById('form-remedio').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('remedio-id').value;
  const corpo = {
    nome: document.getElementById('remedio-nome').value.trim(),
    dose: document.getElementById('remedio-dose').value.trim(),
    obs: document.getElementById('remedio-obs').value.trim(),
  };
  if (!corpo.nome) { toast('Informe o nome do remédio.', 'erro'); return; }
  try {
    if (id) {
      await api(`/api/remedios/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      toast('Remédio atualizado!', 'ok');
    } else {
      await api('/api/remedios', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      toast('Remédio adicionado!', 'ok');
    }
    limparFormRemedio();
    await carregarRemedios();
  } catch (err) {
    toast('Erro ao salvar: ' + err.message, 'erro');
  }
});

document.getElementById('btn-cancelar-edicao-remedio').addEventListener('click', limparFormRemedio);

function limparFormRemedio() {
  document.getElementById('form-remedio').reset();
  document.getElementById('remedio-id').value = '';
  document.getElementById('form-remedio-titulo').textContent = 'Adicionar remédio';
  document.getElementById('btn-cancelar-edicao-remedio').style.display = 'none';
}

// Editar / excluir (delegação na tabela do catálogo)
document.getElementById('remedio-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-acao]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const acao = btn.dataset.acao;
  const r = remediosCache.find(x => x.id === id);
  if (!r) return;

  if (acao === 'editar') {
    document.getElementById('remedio-id').value = r.id;
    document.getElementById('remedio-nome').value = r.nome;
    document.getElementById('remedio-dose').value = r.dose || '';
    document.getElementById('remedio-obs').value = r.obs || '';
    document.getElementById('form-remedio-titulo').textContent = `Editando: ${r.nome}`;
    document.getElementById('btn-cancelar-edicao-remedio').style.display = '';
    document.getElementById('remedio-nome').focus();
    return;
  }

  if (acao === 'excluir') {
    const avisos = r.usos > 0 ? ` Esse remédio sai de <strong>${r.usos} horário(s)</strong> das rotinas.` : '';
    const ok = await UI.confirmar('Excluir remédio', `Deseja excluir <strong>${escapeHtml(r.nome)}</strong>?${avisos}`, { confirmarTexto: 'Excluir', perigo: true });
    if (!ok) return;
    try {
      await api(`/api/remedios/${id}`, { method: 'DELETE' });
      toast('Remédio excluído.', 'ok');
      await carregarRemedios();
    } catch (err) {
      toast('Erro ao excluir: ' + err.message, 'erro');
    }
  }
});

// ---------- Rotinas ----------
function preencherSelectRotinas() {
  const sel = document.getElementById('remedio-rotina-select');
  // Se a rotina selecionada foi excluída (por este ou outro computador), cai na primeira
  if (rotinaSelId !== null && !rotinasCache.some(r => r.id === rotinaSelId)) {
    rotinaSelId = rotinasCache.length ? rotinasCache[0].id : null;
  }
  if (rotinaSelId === null && rotinasCache.length) rotinaSelId = rotinasCache[0].id;

  sel.innerHTML = rotinasCache.length
    ? rotinasCache.map(r => `<option value="${r.id}">${escapeHtml(r.nome)}</option>`).join('')
    : '<option value="">(nenhuma rotina)</option>';
  if (rotinaSelId !== null) sel.value = String(rotinaSelId);
}

document.getElementById('remedio-rotina-select').addEventListener('change', (e) => {
  rotinaSelId = e.target.value ? Number(e.target.value) : null;
  renderizarGradeRemedios();
});

document.getElementById('btn-nova-rotina').addEventListener('click', async () => {
  const nome = await UI.pedirValor('Nova rotina', 'Nome da rotina (ex.: <strong>Dias úteis</strong>, <strong>Fim de semana</strong>):');
  if (nome === null) return;
  if (!nome.trim()) { toast('Informe um nome para a rotina.', 'erro'); return; }
  try {
    const r = await api('/api/remedios/rotinas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: nome.trim() }) });
    rotinaSelId = r.id; // já seleciona a nova rotina para o usuário começar
    toast('Rotina criada!', 'ok');
    await carregarRemedios();
  } catch (err) {
    toast('Erro ao criar rotina: ' + err.message, 'erro');
  }
});

document.getElementById('btn-renomear-rotina').addEventListener('click', async () => {
  const rot = rotinasCache.find(r => r.id === rotinaSelId);
  if (!rot) { toast('Crie ou selecione uma rotina primeiro.', 'erro'); return; }
  const nome = await UI.pedirValor('Renomear rotina', `Novo nome para a rotina <strong>${escapeHtml(rot.nome)}</strong>:`, rot.nome);
  if (nome === null) return;
  if (!nome.trim()) { toast('Informe um nome para a rotina.', 'erro'); return; }
  try {
    await api(`/api/remedios/rotinas/${rot.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: nome.trim() }) });
    toast('Rotina renomeada!', 'ok');
    await carregarRemedios();
  } catch (err) {
    toast('Erro ao renomear: ' + err.message, 'erro');
  }
});

document.getElementById('btn-excluir-rotina').addEventListener('click', async () => {
  const rot = rotinasCache.find(r => r.id === rotinaSelId);
  if (!rot) { toast('Crie ou selecione uma rotina primeiro.', 'erro'); return; }
  const n = itensRemCache.filter(i => i.rotina_id === rot.id).length;
  const ok = await UI.confirmar('Excluir rotina', `Deseja excluir a rotina <strong>${escapeHtml(rot.nome)}</strong> e seus <strong>${n} horário(s)</strong>?`, { confirmarTexto: 'Excluir', perigo: true });
  if (!ok) return;
  try {
    await api(`/api/remedios/rotinas/${rot.id}`, { method: 'DELETE' });
    rotinaSelId = null;
    toast('Rotina excluída.', 'ok');
    await carregarRemedios();
  } catch (err) {
    toast('Erro ao excluir rotina: ' + err.message, 'erro');
  }
});

// ---------- Grade semanal da rotina selecionada ----------
function renderizarGradeRemedios() {
  const tbody = document.getElementById('remedio-grade-tbody');
  const hojeDow = new Date().getDay();

  if (rotinaSelId === null) {
    tbody.innerHTML = `<tr><td colspan="2" class="muted" style="text-align:center;">Nenhuma rotina ainda — crie uma com o botão <strong>Nova rotina</strong>.</td></tr>`;
    return;
  }

  tbody.innerHTML = ORDEM_DIAS_REM.map(dow => {
    const itens = itensRemCache.filter(i => i.rotina_id === rotinaSelId && i.dia_semana === dow);
    const fds = dow === 0 || dow === 6;
    const ehHoje = dow === hojeDow;
    const chips = itens.map(i => `
      <span class="badge badge-remedio" title="${escapeHtml(i.remedio_dose || '')}"><strong>${i.hora}</strong>&nbsp;${escapeHtml(i.remedio_nome)}</span>
      <button class="btn btn-sm btn-perigo" data-acao="rem-item-del" data-id="${i.id}" title="Remover este horário"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-x"></use></svg></button>`).join(' ');
    return `<tr${ehHoje ? ' class="row-hoje"' : ''}>
      <td class="${fds ? 'fim-de-semana' : ''}"><strong>${cap(DIAS_SEMANA[dow])}</strong></td>
      <td class="cel-rem">${itens.length ? `<div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">${chips}</div>` : '<span class="muted">—</span>'}</td>
    </tr>`;
  }).join('');
}

// Remoção de um horário (delegação na grade)
document.getElementById('remedio-grade-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-acao="rem-item-del"]');
  if (!btn) return;
  try {
    await api(`/api/remedios/itens/${btn.dataset.id}`, { method: 'DELETE' });
    toast('Horário removido.', 'ok');
    await carregarRemedios();
  } catch (err) {
    toast('Erro ao remover: ' + err.message, 'erro');
  }
});

// ---------- Formulário "adicionar horário" ----------
function preencherSelectRemediosAdicao() {
  const sel = document.getElementById('rem-item-remedio');
  sel.innerHTML = remediosCache.length
    ? remediosCache.map(r => `<option value="${r.id}">${escapeHtml(r.nome)}${r.dose ? ` — ${escapeHtml(r.dose)}` : ''}</option>`).join('')
    : '<option value="">(cadastre um remédio acima)</option>';
  document.getElementById('btn-add-item').disabled = !remediosCache.length;
}

function preencherSelectDiasAdicao() {
  const sel = document.getElementById('rem-item-dia');
  sel.innerHTML = ORDEM_DIAS_REM.map(d => `<option value="${d}">${cap(DIAS_SEMANA[d])}</option>`).join('');
}

// "Todos os dias" esconde o seletor de dia (o servidor ignora o dia nesse caso)
document.getElementById('rem-item-todos').addEventListener('change', (e) => {
  document.getElementById('campo-rem-item-dia').style.display = e.target.checked ? 'none' : '';
});

document.getElementById('btn-add-item').addEventListener('click', async () => {
  const hora = document.getElementById('rem-item-hora').value;
  const remedioId = document.getElementById('rem-item-remedio').value;
  const dia = document.getElementById('rem-item-dia').value;
  const todos = document.getElementById('rem-item-todos').checked;
  if (!hora) { toast('Informe a hora (HH:MM).', 'erro'); return; }
  if (!remedioId) { toast('Cadastre um remédio primeiro.', 'erro'); return; }
  if (rotinaSelId === null) { toast('Crie uma rotina primeiro.', 'erro'); return; }
  try {
    const r = await api(`/api/remedios/rotinas/${rotinaSelId}/itens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hora, remedio_id: Number(remedioId), dia_semana: todos ? undefined : Number(dia), todos_dias: todos || undefined }),
    });
    if (r.adicionados === 0) toast('Esse remédio já está nesse horário.', 'erro');
    else if (r.ignorados > 0) toast(`Adicionado a ${r.adicionados} dia(s); ${r.ignorados} já existiam.`, 'ok');
    else toast('Horário adicionado!', 'ok');
    document.getElementById('rem-item-hora').value = '';
    await carregarRemedios();
  } catch (err) {
    toast('Erro ao adicionar: ' + err.message, 'erro');
  }
});

// ---------- Exportação (modal: rotina + formato TXT/PDF/PNG) ----------
function abrirModalExportarRemedios() {
  const sel = document.getElementById('exp-remedios-rotina');
  sel.innerHTML = rotinasCache.length
    ? '<option value="">Todas as rotinas</option>' + rotinasCache.map(r => `<option value="${r.id}">${escapeHtml(r.nome)}</option>`).join('')
    : '<option value="">(nenhuma rotina)</option>';
  if (rotinaSelId !== null) sel.value = String(rotinaSelId); // começa com a rotina em exibição

  const vazio = !rotinasCache.length && !remediosCache.length;
  document.getElementById('exp-remedios-aviso').textContent = rotinasCache.length
    ? ''
    : (remediosCache.length ? 'Nenhuma rotina cadastrada — o relatório sairá só com o catálogo de remédios.' : 'Ainda não há remédios nem rotinas para exportar.');
  document.getElementById('modal-exportar-remedios-ok').disabled = vazio;
  document.getElementById('modal-exportar-remedios').hidden = false;
}

function fecharModalExportarRemedios() {
  document.getElementById('modal-exportar-remedios').hidden = true;
}

async function exportarRemediosSelecionado() {
  const rotinaId = document.getElementById('exp-remedios-rotina').value;
  const formato = document.getElementById('exp-remedios-formato').value;
  const btn = document.getElementById('modal-exportar-remedios-ok');

  btn.disabled = true;
  btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-hourglass"></use></svg> Gerando...';
  try {
    if (formato === 'png') {
      // PNG (imagem para WhatsApp) é gerado no navegador, via canvas — igual à escala
      if (!rotinasCache.length) throw new Error('Cadastre uma rotina para gerar a imagem.');
      const blob = await gerarPngRemedios(rotinaId ? Number(rotinaId) : null);
      baixarBlob(blob, rotinaId ? `remedios-rotina${rotinaId}.png` : 'remedios-todas.png');
      toast('Imagem gerada! É só mandar no grupo.', 'ok');
    } else {
      const params = new URLSearchParams({ formato });
      if (rotinaId) params.set('rotina_id', rotinaId);
      const res = await fetch(`/api/exportar/remedios?${params.toString()}`);
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const j = await res.json(); if (j.erro) msg = j.erro; } catch { /* sem JSON */ }
        throw new Error(msg);
      }
      const blob = await res.blob();
      baixarBlob(blob, rotinaId ? `remedios-rotina${rotinaId}.${formato}` : `remedios-todas.${formato}`);
      toast('Relatório gerado!', 'ok');
    }
    fecharModalExportarRemedios();
  } catch (e) {
    toast('Erro ao exportar: ' + e.message, 'erro');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-download-simple"></use></svg> Exportar';
  }
}

document.getElementById('btn-exportar-remedios').addEventListener('click', abrirModalExportarRemedios);
document.getElementById('modal-exportar-remedios-fechar').addEventListener('click', fecharModalExportarRemedios);
document.getElementById('modal-exportar-remedios-cancelar').addEventListener('click', fecharModalExportarRemedios);
document.getElementById('modal-exportar-remedios-ok').addEventListener('click', exportarRemediosSelecionado);
document.getElementById('modal-exportar-remedios').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) fecharModalExportarRemedios();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('modal-exportar-remedios').hidden) fecharModalExportarRemedios();
});

// ---------- PNG da rotina (canvas 1080, mesmo estilo da escala) ----------
function gerarPngRemedios(rotinaId) {
  return new Promise((resolve, reject) => {
    try {
      const FONT = "'Segoe UI', Arial, sans-serif";
      const W = 1080;
      const PAD = 36;
      const ROW_H = 56;
      const HEAD_H = 148;
      const ROT_H = 52;   // linha de título da rotina (só com múltiplas rotinas)
      const GAP_ROT = 28; // espaço entre blocos de rotina

      const rotinas = rotinaId ? rotinasCache.filter(r => r.id === rotinaId) : rotinasCache;
      const multiplas = rotinas.length > 1;
      const itensDe = (rid) => itensRemCache.filter(i => i.rotina_id === rid);
      const hojeDow = new Date().getDay();

      const altConteudo = rotinas.length
        ? rotinas.length * (ROT_H + 7 * ROW_H) + (multiplas ? (rotinas.length - 1) * GAP_ROT : 0)
        : ROW_H;

      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = PAD * 2 + HEAD_H + altConteudo + 64;
      const ctx = canvas.getContext('2d');
      ctx.textBaseline = 'middle';

      // Cores do design system (shadcn preset b2qLPNmGg) — acompanham o tema atual
      const cssVars = getComputedStyle(document.documentElement);
      const cv = (n, fb) => (cssVars.getPropertyValue(n) || fb).trim();
      const C = {
        bg: cv('--bg', '#f5f6f8'), surface: cv('--surface', '#ffffff'),
        primary: cv('--primary', '#7b61ff'), primaryDark: cv('--primary-dark', '#5e44d6'),
        text: cv('--text', '#1e1e1e'), textSoft: cv('--text-soft', '#6b7280'),
        border: cv('--border', '#e4e6eb'), graySoft: cv('--gray-soft', '#e8e9ee'),
        hoje: cv('--hoje', '#ffae00'),
      };

      // Fundo geral + cartão branco
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const cx = PAD, cy = PAD, cw = W - PAD * 2, ch = canvas.height - PAD * 2;
      ctx.fillStyle = C.surface;
      rrect(ctx, cx, cy, cw, ch, 18);
      ctx.fill();

      // Cabeçalho com gradiente
      const grad = ctx.createLinearGradient(cx, cy, cx + cw, cy + HEAD_H);
      grad.addColorStop(0, C.primary);
      grad.addColorStop(1, C.primaryDark);
      ctx.save();
      rrect(ctx, cx, cy, cw, HEAD_H, [18, 18, 0, 0]);
      ctx.clip();
      ctx.fillStyle = grad;
      ctx.fillRect(cx, cy, cw, HEAD_H);
      ctx.restore();

      // Logo "S"
      ctx.fillStyle = '#ffffff';
      rrect(ctx, cx + 28, cy + 42, 64, 64, 14);
      ctx.fill();
      ctx.fillStyle = C.primary;
      ctx.font = `800 34px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('S', cx + 60, cy + 76);

      // Título e subtítulo
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 36px ${FONT}`;
      ctx.fillText('REMÉDIOS', cx + 116, cy + 60);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = `500 25px ${FONT}`;
      const rotSel = rotinaId ? rotinasCache.find(r => r.id === rotinaId) : null;
      ctx.fillText(rotSel ? rotSel.nome : 'Todas as rotinas', cx + 116, cy + 106);

      // Conteúdo: por rotina, 7 linhas de dia
      const xDia = cx + 28, xHora = cx + 260;
      let y = cy + HEAD_H;
      rotinas.forEach((rot, ri) => {
        if (multiplas) {
          ctx.font = `700 24px ${FONT}`;
          ctx.fillStyle = C.primary;
          ctx.textAlign = 'left';
          ctx.fillText(textoTruncado(ctx, rot.nome.toUpperCase(), cw - 56), cx + 28, y + ROT_H / 2);
          ctx.fillStyle = C.border;
          ctx.fillRect(cx + 28, y + ROT_H - 1, cw - 56, 1);
          y += ROT_H;
        }
        ORDEM_DIAS_REM.forEach((dow) => {
          const itens = itensDe(rot.id).filter(i => i.dia_semana === dow);
          const fds = dow === 0 || dow === 6;
          const ehHoje = dow === hojeDow;

          if (ehHoje) {
            ctx.fillStyle = C.hoje;
            ctx.fillRect(cx + 20, y, cw - 40, ROW_H);
          } else if (fds) {
            ctx.fillStyle = C.graySoft;
            ctx.fillRect(cx + 20, y, cw - 40, ROW_H);
          }
          ctx.fillStyle = C.border;
          ctx.fillRect(cx + 28, y + ROW_H - 1, cw - 56, 1);

          const yMid = y + ROW_H / 2;
          ctx.font = `600 25px ${FONT}`;
          ctx.fillStyle = fds ? C.textSoft : C.text;
          ctx.textAlign = 'left';
          ctx.fillText(cap(DIAS_SEMANA[dow]), xDia, yMid);

          if (itens.length) {
            const texto = itens.map(i => `${i.hora} ${i.remedio_nome}${i.remedio_dose ? ` (${i.remedio_dose})` : ''}`).join('  ·  ');
            ctx.font = `500 23px ${FONT}`;
            ctx.fillStyle = C.text;
            ctx.fillText(textoTruncado(ctx, texto, cx + cw - 28 - xHora), xHora, yMid);
          } else {
            ctx.font = `500 23px ${FONT}`;
            ctx.fillStyle = C.textSoft;
            ctx.fillText('—', xHora, yMid);
          }
          y += ROW_H;
        });
        y += (multiplas && ri < rotinas.length - 1) ? GAP_ROT : 0;
      });

      // Rodapé
      ctx.font = `500 20px ${FONT}`;
      ctx.fillStyle = C.textSoft;
      ctx.textAlign = 'center';
      ctx.fillText(`Gerado em ${new Date().toLocaleString('pt-BR')}  •  Projeto S.C  •  Linha laranja = hoje`, cx + cw / 2, canvas.height - PAD / 2 - 10);

      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Não foi possível gerar o PNG.'));
      }, 'image/png');
    } catch (e) {
      reject(e);
    }
  });
}