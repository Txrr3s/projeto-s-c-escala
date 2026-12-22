/* =========================================================
 * financas.js — aba Finanças (fechamento semanal, pagamentos, gráfico)
 * ========================================================= */

let graficoChart = null; // instância Chart.js atual
let linhasFechamento = []; // linhas da semana exibida (para o botão Pagar)

async function carregarFinancas() {
  try {
    await refreshProfissionais();
    await renderizarFinancas();
  } catch (e) {
    toast('Erro ao carregar finanças: ' + e.message, 'erro');
  }
}

async function renderizarFinancas() {
  const monday = App.semanaAtual;
  const iso = fmtDateISO(monday);
  document.getElementById('fin-semana-label').textContent = `(${semanaLabel(monday)})`;
  document.getElementById('fin-titulo-semana').textContent = `(${semanaLabel(monday)})`;

  // Dados da semana: financeiro (turnos pagos/total) + escala (split T1/T2)
  let fin, escala;
  try {
    [fin, escala] = await Promise.all([
      api(`/api/financeiro?semana=${iso}`),
      api(`/api/escala?semana=${iso}`),
    ]);
  } catch (e) {
    toast('Erro ao carregar dados da semana: ' + e.message, 'erro');
    return;
  }

  // Conta turnos T1/T2 por profissional a partir da escala
  const t1map = {}, t2map = {};
  for (const dia of escala.dias) {
    if (dia.prof_t1) t1map[dia.prof_t1] = (t1map[dia.prof_t1] || 0) + 1;
    if (dia.prof_t2) t2map[dia.prof_t2] = (t2map[dia.prof_t2] || 0) + 1;
  }

  // Monta linhas do fechamento
  const linhas = fin.profissionais.map(p => {
    const qtdT1 = t1map[p.id] || 0;
    const qtdT2 = t2map[p.id] || 0;
    const total = qtdT1 + qtdT2;
    const deve = qtdT1 * (p.salario_t1 || 0) + qtdT2 * (p.salario_t2 || 0);
    const pago = Number(p.pago || 0);
    return { ...p, qtdT1, qtdT2, total, deve, pago };
  });

  renderizarKpis(linhas);
  renderizarFechamento(linhas);
  await renderizarGrafico();
  await renderizarHistoricoPagamentos();
}

// ---------- KPIs ----------
// Anima o valor de um KPI de 0 até o alvo (micro-interação ao montar a aba)
function animarKpi(el, alvo, formatar) {
  if (!el) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = formatar(alvo);
    return;
  }
  const dur = 550;
  const inicio = performance.now();
  function passo(agora) {
    const t = Math.min(1, (agora - inicio) / dur);
    const eased = 1 - Math.pow(1 - t, 3); // ease-out cúbico
    el.textContent = formatar(alvo * eased);
    if (t < 1) requestAnimationFrame(passo);
  }
  requestAnimationFrame(passo);
}

function renderizarKpis(linhas) {
  const totalTurnos = linhas.reduce((s, l) => s + l.total, 0);
  const totalDevido = linhas.reduce((s, l) => s + l.deve, 0);
  const totalPago = linhas.reduce((s, l) => s + l.pago, 0);
  const emAberto = Math.max(0, totalDevido - totalPago);

  const box = document.getElementById('fin-kpis');
  box.innerHTML = `
    <div class="kpi azul">
      <div class="kpi-label">Turnos na semana</div>
      <div class="kpi-value">${totalTurnos}</div>
    </div>
    <div class="kpi roxo">
      <div class="kpi-label">Valor devido</div>
      <div class="kpi-value">${fmtMoeda(totalDevido)}</div>
    </div>
    <div class="kpi verde">
      <div class="kpi-label">Pago</div>
      <div class="kpi-value">${fmtMoeda(totalPago)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Em aberto</div>
      <div class="kpi-value" style="color: ${emAberto > 0 ? 'var(--red)' : 'var(--green)'};">${fmtMoeda(emAberto)}</div>
    </div>`;

  const vals = box.querySelectorAll('.kpi-value');
  animarKpi(vals[0], totalTurnos, v => String(Math.round(v)));
  animarKpi(vals[1], totalDevido, v => fmtMoeda(v));
  animarKpi(vals[2], totalPago, v => fmtMoeda(v));
  animarKpi(vals[3], emAberto, v => fmtMoeda(v));
}

// ---------- Tabela de fechamento ----------
function renderizarFechamento(linhas) {
  linhasFechamento = linhas;
  const tbody = document.getElementById('fin-tbody');
  if (!linhas.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">Nenhum profissional cadastrado.</td></tr>`;
    return;
  }

  tbody.innerHTML = linhas.map(l => {
    const faltam = Math.max(0, l.deve - l.pago);
    let status;
    if (l.deve === 0) status = '<span class="muted">— sem turnos</span>';
    else if (faltam <= 0) status = '<span class="badge badge-pago">Pago</span>';
    else if (l.pago > 0) status = '<span class="badge badge-pendente">Parcial</span>';
    else status = '<span class="badge badge-pendente">Pendente</span>';

    const btnPagar = l.deve > 0 && faltam > 0
      ? `<button class="btn btn-sm btn-primary" data-acao="pagar" data-id="${l.id}"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-coins"></use></svg> Pagar</button>`
      : '';

    return `
      <tr data-id="${l.id}">
        <td>${escapeHtml(l.nome)}</td>
        <td>${l.qtdT1}</td>
        <td>${l.qtdT2}</td>
        <td><strong>${l.total}</strong></td>
        <td>${fmtMoeda(l.deve)}</td>
        <td>${status}</td>
        <td style="text-align:right; white-space:nowrap;">${btnPagar}</td>
      </tr>`;
  }).join('');
}

// Registrar pagamento (delegação na tabela de fechamento)
document.getElementById('fin-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-acao="pagar"]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const l = linhasFechamento.find(x => x.id === id);
  const p = profById(id);
  if (!p) return;

  const faltam = l ? Math.max(0, l.deve - l.pago) : 0;
  const entrada = await UI.pedirValor(
    'Registrar pagamento',
    `Profissional: <strong>${escapeHtml(p.nome)}</strong> · Semana: ${fmtDateISO(App.semanaAtual)} · Devido: <strong>${fmtMoeda(faltam)}</strong>`,
    faltam ? faltam.toFixed(2) : ''
  );
  if (entrada === null) return; // cancelou
  const valor = Number(String(entrada).replace(',', '.'));
  if (!valor || valor <= 0) { toast('Valor inválido.', 'erro'); return; }

  try {
    await api('/api/pagamentos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profissional_id: id, semana_ref: fmtDateISO(App.semanaAtual), valor }),
    });
    toast(`Pagamento de ${fmtMoeda(valor)} registrado.`, 'ok');
    await renderizarFinancas();
  } catch (err) {
    toast('Erro ao registrar pagamento: ' + err.message, 'erro');
  }
});

// ---------- Histórico de pagamentos ----------
async function renderizarHistoricoPagamentos() {
  const tbody = document.getElementById('pag-tbody');
  try {
    const rows = await api('/api/pagamentos');
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-state">Nenhum pagamento registrado.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map(g => `
      <tr>
        <td>${fmtBR(g.pago_em)}</td>
        <td>${escapeHtml(g.nome)}</td>
        <td>${fmtBR(g.semana_ref)}</td>
        <td>${fmtMoeda(g.valor)}</td>
        <td style="text-align:right;">
          <button class="btn btn-sm btn-perigo" data-acao="estornar" data-id="${g.id}" title="Estornar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-arrow-u-up-left"></use></svg></button>
        </td>
      </tr>`).join('');
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="5" class="erro-texto">Erro: ${escapeHtml(e.message)}</td></tr>`;
  }
}

// Estornar pagamento (delegação no histórico)
document.getElementById('pag-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-acao="estornar"]');
  if (!btn) return;
  const okEstorno = await UI.confirmar('Estornar pagamento', 'Deseja estornar este pagamento? O valor volta para <strong>em aberto</strong> da semana.', { confirmarTexto: 'Estornar', perigo: true });
  if (!okEstorno) return;
  try {
    await api(`/api/pagamentos/${btn.dataset.id}`, { method: 'DELETE' });
    toast('Pagamento estornado.', 'ok');
    await renderizarFinancas();
  } catch (err) {
    toast('Erro ao estornar: ' + err.message, 'erro');
  }
});

// ---------- Navegação de semanas ----------
document.getElementById('fin-anterior').addEventListener('click', () => {
  App.semanaAtual = addDays(App.semanaAtual, -7);
  renderizarFinancas();
});
document.getElementById('fin-proxima').addEventListener('click', () => {
  App.semanaAtual = addDays(App.semanaAtual, 7);
  renderizarFinancas();
});
document.getElementById('fin-atual').addEventListener('click', () => {
  App.semanaAtual = mondayOf(new Date());
  renderizarFinancas();
});

// ---------- Gráfico ----------
document.getElementById('grafico-tipo').addEventListener('change', renderizarGrafico);
document.getElementById('grafico-metrica').addEventListener('change', renderizarGrafico);

async function renderizarGrafico() {
  const tipo = document.getElementById('grafico-tipo').value;
  const metrica = document.getElementById('grafico-metrica').value;
  try {
    const dados = await api(`/api/grafico?tipo=${tipo}&metrica=${metrica}&semana=${fmtDateISO(App.semanaAtual)}`);
    desenharGrafico(dados);
  } catch (e) {
    toast('Erro ao montar gráfico: ' + e.message, 'erro');
  }
}

function desenharGrafico(dados) {
  const canvas = document.getElementById('grafico-canvas');
  if (graficoChart) { graficoChart.destroy(); graficoChart = null; }

  // Cores de texto/grades acompanham o tema atual (claro/escuro)
  const cssVars = getComputedStyle(document.documentElement);
  const corTexto = (cssVars.getPropertyValue('--text-soft') || '#6b7280').trim();
  const corGrade = (cssVars.getPropertyValue('--border') || '#e4e6eb').trim();
  const corFonte = getComputedStyle(document.body).fontFamily;
  // Paleta de charts do preset (chart-1..5), como na biblioteca
  const corChart1 = (cssVars.getPropertyValue('--chart-1') || '#0cac78').trim();
  const corChart2 = (cssVars.getPropertyValue('--chart-2') || '#059669').trim();
  const corPopover = (cssVars.getPropertyValue('--popover') || '#ffffff').trim();
  const corPopoverTexto = (cssVars.getPropertyValue('--popover-foreground') || '#1e1e1e').trim();

  const metricaValor = document.getElementById('grafico-metrica').value === 'valor';
  graficoChart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: dados.labels,
      datasets: [{
        label: metricaValor ? 'Valor devido (R$)' : 'Nº de turnos',
        data: dados.valores,
        backgroundColor: corChart1,
        hoverBackgroundColor: corChart2,
        borderWidth: 0,
        borderRadius: 4,
        maxBarThickness: 48,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: corPopover,
          titleColor: corPopoverTexto,
          bodyColor: corPopoverTexto,
          borderColor: corGrade,
          borderWidth: 1,
          cornerRadius: 8,
          padding: 10,
          displayColors: false,
          callbacks: {
            label: (ctx) => metricaValor
              ? fmtMoeda(ctx.parsed.y)
              : `${ctx.parsed.y} turno(s)`,
          },
        },
      },
      scales: {
        x: {
          ticks: { color: corTexto, font: { family: corFonte } },
          grid: { display: false },
        },
        y: {
          beginAtZero: true,
          ticks: {
            color: corTexto,
            font: { family: corFonte },
            callback: (v) => metricaValor ? fmtMoeda(v) : v,
          },
          grid: { color: corGrade },
        },
      },
    },
  });
}