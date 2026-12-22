/* =========================================================
 * exportacao.js — aba Exportação (relatórios TXT/PDF)
 * ========================================================= */

function prepararExportacao() {
  // Pré-preenche com o mês atual apenas se os campos estiverem vazios,
  // para não sobrescrever uma escolha do usuário ao trocar de aba.
  const de = document.getElementById('exp-de');
  const ate = document.getElementById('exp-ate');
  if (!de.value) de.value = fmtDateISO(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  if (!ate.value) ate.value = fmtDateISO(new Date());
}

function setPeriodoExportacao(de, ate) {
  document.getElementById('exp-de').value = de || '';
  document.getElementById('exp-ate').value = ate || '';
}

// Atalhos de período
document.querySelectorAll('[data-exp-periodo]').forEach(btn => {
  btn.addEventListener('click', () => {
    const agora = new Date();
    const hoje = fmtDateISO(agora);
    const ano = agora.getFullYear();
    const mes = agora.getMonth();
    const seg = mondayOf(agora);

    switch (btn.dataset.expPeriodo) {
      case 'semana-atual':
        setPeriodoExportacao(fmtDateISO(seg), fmtDateISO(addDays(seg, 6)));
        break;
      case 'mes-atual':
        setPeriodoExportacao(fmtDateISO(new Date(ano, mes, 1)), hoje);
        break;
      case 'ano-atual':
        setPeriodoExportacao(`${ano}-01-01`, hoje);
        break;
      case 'tudo':
        setPeriodoExportacao('', '');
        break;
    }
    toast(`Período definido: ${btn.textContent.trim()}`, 'ok');
  });
});

// Exportar (baixa o relatório via GET /api/exportar)
document.getElementById('btn-exportar').addEventListener('click', async () => {
  const btn = document.getElementById('btn-exportar');
  const de = document.getElementById('exp-de').value;
  const ate = document.getElementById('exp-ate').value;
  const formato = document.getElementById('exp-formato').value;

  if (!de && !ate) {
    const okTudo = await UI.confirmar('Exportar tudo', 'Nenhum período informado — exportar <strong>TUDO</strong>?', { confirmarTexto: 'Exportar tudo' });
    if (!okTudo) return;
  }

  const params = new URLSearchParams();
  if (de) params.set('de', de);
  if (ate) params.set('ate', ate);
  params.set('formato', formato);

  btn.disabled = true;
  btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-hourglass"></use></svg> Gerando...';
  try {
    const res = await fetch(`/api/exportar?${params.toString()}`);
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j.erro) msg = j.erro; } catch { /* sem JSON */ }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const nome = formato === 'pdf' ? 'relatorio-sc.pdf' : 'relatorio-sc.txt';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Relatório gerado!', 'ok');
  } catch (e) {
    toast('Erro ao exportar: ' + e.message, 'erro');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-download-simple"></use></svg> Exportar';
  }
});

// ---------- Exportar ESCALA (pop-up: escolher mês ou semana) ----------
let periodosEscala = { meses: [], semanas: [] };

const MESES_FULL = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function rotuloMes(yyyymm) {
  const [ano, mes] = yyyymm.split('-').map(Number);
  return `${MESES_FULL[mes - 1]}/${ano}`;
}

function rotuloSemana(segIso) {
  const dom = fmtDateISO(addDays(new Date(segIso + 'T12:00:00'), 6));
  return `${fmtBR(segIso)} a ${fmtBR(dom)}`;
}

function preencherSelectPeriodoEscala() {
  const tipo = document.getElementById('exp-escala-tipo').value;
  const sel = document.getElementById('exp-escala-periodo');
  const aviso = document.getElementById('exp-escala-aviso');
  const lista = tipo === 'mes' ? periodosEscala.meses : periodosEscala.semanas;

  sel.innerHTML = lista.length
    ? lista.map(v => `<option value="${v}">${tipo === 'mes' ? rotuloMes(v) : rotuloSemana(v)}</option>`).join('')
    : '<option value="">(nenhum período disponível)</option>';

  // Pré-seleciona o período que está sendo exibido na aba Escala
  const atual = tipo === 'mes'
    ? `${App.mesAtual.getFullYear()}-${pad2(App.mesAtual.getMonth() + 1)}`
    : fmtDateISO(App.semanaAtual);
  if (lista.includes(atual)) sel.value = atual;

  aviso.textContent = lista.length ? '' : 'Ainda não há dados de escala para exportar.';
  document.getElementById('modal-exportar-escala-ok').disabled = !lista.length;
}

async function abrirModalExportarEscala() {
  try {
    periodosEscala = await api('/api/escala/periodos');
  } catch (e) {
    toast('Erro ao listar períodos: ' + e.message, 'erro');
    return;
  }
  // Começa com o mesmo tipo de visão da aba Escala (mensal/semanal)
  document.getElementById('exp-escala-tipo').value = App.vistaEscala === 'semana' ? 'semana' : 'mes';
  preencherSelectPeriodoEscala();
  document.getElementById('modal-exportar-escala').hidden = false;
}

function fecharModalExportarEscala() {
  document.getElementById('modal-exportar-escala').hidden = true;
}

async function exportarEscalaSelecionada() {
  const tipo = document.getElementById('exp-escala-tipo').value;
  const periodo = document.getElementById('exp-escala-periodo').value;
  const formato = document.getElementById('exp-escala-formato').value;
  if (!periodo) { toast('Selecione um período.', 'erro'); return; }

  // PNG (imagem para WhatsApp) é gerado no navegador, via canvas
  if (formato === 'png') {
    const btn = document.getElementById('modal-exportar-escala-ok');
    btn.disabled = true;
    btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-hourglass"></use></svg> Gerando...';
    try {
      const dias = await obterDiasEscala(tipo, periodo);
      const blob = await gerarPngEscala(tipo, periodo, dias);
      baixarBlob(blob, tipo === 'mes' ? `escala-${periodo}.png` : `escala-semana-${periodo}.png`);
      toast('Imagem gerada! É só mandar no grupo.', 'ok');
      fecharModalExportarEscala();
    } catch (e) {
      toast('Erro ao gerar imagem: ' + e.message, 'erro');
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-download-simple"></use></svg> Exportar';
    }
    return;
  }

  let de, ate;
  if (tipo === 'mes') {
    const [ano, mes] = periodo.split('-').map(Number);
    de = `${periodo}-01`;
    ate = fmtDateISO(new Date(ano, mes, 0)); // último dia do mês
  } else {
    de = periodo; // segunda-feira da semana
    ate = fmtDateISO(addDays(new Date(periodo + 'T12:00:00'), 6));
  }

  const btn = document.getElementById('modal-exportar-escala-ok');
  btn.disabled = true;
  btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-hourglass"></use></svg> Gerando...';
  try {
    const res = await fetch(`/api/exportar/escala?de=${de}&ate=${ate}&formato=${formato}`);
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j.erro) msg = j.erro; } catch { /* sem JSON */ }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = tipo === 'mes' ? `escala-${periodo}.${formato}` : `escala-semana-${periodo}.${formato}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Escala exportada!', 'ok');
    fecharModalExportarEscala();
  } catch (e) {
    toast('Erro ao exportar: ' + e.message, 'erro');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-download-simple"></use></svg> Exportar';
  }
}

document.getElementById('btn-exportar-escala').addEventListener('click', abrirModalExportarEscala);
document.getElementById('exp-escala-tipo').addEventListener('change', preencherSelectPeriodoEscala);
document.getElementById('modal-exportar-escala-fechar').addEventListener('click', fecharModalExportarEscala);
document.getElementById('modal-exportar-escala-cancelar').addEventListener('click', fecharModalExportarEscala);
document.getElementById('modal-exportar-escala-ok').addEventListener('click', exportarEscalaSelecionada);
document.getElementById('modal-exportar-escala').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) fecharModalExportarEscala();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('modal-exportar-escala').hidden) fecharModalExportarEscala();
});

// =========================================================
// Exportar escala como IMAGEM (PNG) — desenhada via canvas
// =========================================================

function baixarBlob(blob, nomeArquivo) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function obterDiasEscala(tipo, periodo) {
  if (tipo === 'mes') {
    const r = await api(`/api/escala/mes/${periodo}`);
    return r.dias;
  }
  const r = await api(`/api/escala?semana=${periodo}`);
  return r.dias;
}

function rrect(ctx, x, y, w, h, r) {
  const [tl, tr, br, bl] = Array.isArray(r) ? r : [r, r, r, r];
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

function textoTruncado(ctx, texto, maxWidth) {
  if (ctx.measureText(texto).width <= maxWidth) return texto;
  let t = texto;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

function gerarPngEscala(tipo, periodo, dias) {
  return new Promise((resolve, reject) => {
    try {
      const FONT = "'Segoe UI', Arial, sans-serif";
      const W = 1080;
      const PAD = 36;
      const ROW_H = 62;
      const HEAD_H = 148;
      const THEAD_H = 54;
      const FOOT_H = 64;

      // Totais por profissional
      const totais = new Map();
      for (const e of dias) {
        for (const [campo, chave] of [['nome_t1', 't1'], ['nome_t2', 't2']]) {
          if (!e[campo]) continue;
          const t = totais.get(e[campo]) || { t1: 0, t2: 0 };
          t[chave]++;
          totais.set(e[campo], t);
        }
      }
      const nomesTot = [...totais.keys()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      const TOTALS_H = nomesTot.length ? 84 + nomesTot.length * 46 : 0;

      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = PAD * 2 + HEAD_H + THEAD_H + Math.max(dias.length, 1) * ROW_H + TOTALS_H + FOOT_H;
      const ctx = canvas.getContext('2d');
      ctx.textBaseline = 'middle';
      // Cores do design system (shadcn preset b2qLPNmGg) — acompanham o tema atual
      const cssVars = getComputedStyle(document.documentElement);
      const cv = (n, fb) => (cssVars.getPropertyValue(n) || fb).trim();
      const C = {
        bg: cv('--bg', '#f5f6f8'), surface: cv('--surface', '#ffffff'),
        primary: cv('--primary', '#7b61ff'), primaryDark: cv('--primary-dark', '#5e44d6'),
        text: cv('--text', '#1e1e1e'), textSoft: cv('--text-soft', '#6b7280'),
        border: cv('--border', '#e4e6eb'), blue: cv('--blue', '#3b82f6'), blueSoft: cv('--blue-soft', '#eaf2fe'),
        purple: cv('--purple', '#8b5cf6'), purpleSoft: cv('--purple-soft', '#f1ecfe'),
        hoje: cv('--hoje', '#ffae00'), amberSoft: cv('--amber-soft', '#fdf3e0'), graySoft: cv('--gray-soft', '#e8e9ee'),
      };

      // Fundo geral
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Cartão branco
      const cx = PAD, cy = PAD, cw = W - PAD * 2, ch = canvas.height - PAD * 2;
      ctx.fillStyle = C.surface;
      rrect(ctx, cx, cy, cw, ch, 18);
      ctx.fill();

      // Cabeçalho com gradiente (cantos superiores arredondados)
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
      ctx.fillText('ESCALA DE PROFISSIONAIS', cx + 116, cy + 60);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = `500 25px ${FONT}`;
      const subtitulo = tipo === 'mes' ? rotuloMesDe(periodo) : rotuloSemana(periodo);
      ctx.fillText(subtitulo, cx + 116, cy + 106);

      // Colunas
      const xData = cx + 28, xDia = cx + 210, xT1 = cx + 480, xT2 = cx + 770;
      const yThead = cy + HEAD_H + THEAD_H / 2;
      ctx.font = `700 20px ${FONT}`;
      ctx.fillStyle = C.textSoft;
      ctx.fillText('DATA', xData, yThead);
      ctx.fillText('DIA', xDia, yThead);
      ctx.fillStyle = C.blue;
      ctx.fillText('T1 · 7H–19H', xT1, yThead);
      ctx.fillStyle = C.purple;
      ctx.fillText('T2 · 19H–7H', xT2, yThead);

      const hojeIso = fmtDateISO(new Date());
      dias.forEach((e, i) => {
        const y0 = cy + HEAD_H + THEAD_H + i * ROW_H;
        const d = new Date(e.data + 'T12:00:00');
        const dow = d.getDay();
        const fimDeSemana = dow === 0 || dow === 6;

        // Fundo da linha: hoje em laranja; dias já passados em âmbar claro; fim de semana em cinza claro
        if (e.data === hojeIso) {
          ctx.fillStyle = C.hoje;
          ctx.fillRect(cx + 20, y0, cw - 40, ROW_H);
        } else if (e.data < hojeIso) {
          ctx.fillStyle = C.amberSoft;
          ctx.fillRect(cx + 20, y0, cw - 40, ROW_H);
        } else if (fimDeSemana) {
          ctx.fillStyle = C.graySoft;
          ctx.fillRect(cx + 20, y0, cw - 40, ROW_H);
        }
        // Separador
        ctx.fillStyle = C.border;
        ctx.fillRect(cx + 28, y0 + ROW_H - 1, cw - 56, 1);

        const yMid = y0 + ROW_H / 2;
        ctx.font = `600 26px ${FONT}`;
        ctx.fillStyle = C.text;
        ctx.fillText(e.data.slice(8) + '/' + e.data.slice(5, 7), xData, yMid);

        ctx.fillStyle = fimDeSemana ? C.textSoft : C.text;
        ctx.font = `${fimDeSemana ? '600' : '500'} 26px ${FONT}`;
        const nomeDia = DIAS_SEMANA[dow];
        ctx.fillText(nomeDia.charAt(0).toUpperCase() + nomeDia.slice(1), xDia, yMid);

        desenharCelula(ctx, e.nome_t1, xT1, yMid, C.blueSoft, C.blue, FONT, 280);
        desenharCelula(ctx, e.nome_t2, xT2, yMid, C.purpleSoft, C.purple, FONT, 280);
      });

      // Totais por profissional
      if (nomesTot.length) {
        let y = cy + HEAD_H + THEAD_H + dias.length * ROW_H + 42;
        ctx.font = `700 20px ${FONT}`;
        ctx.fillStyle = C.textSoft;
        ctx.fillText('TOTAIS POR PROFISSIONAL', cx + 28, y);
        y += 40;
        for (const nome of nomesTot) {
          const t = totais.get(nome);
          ctx.font = `700 25px ${FONT}`;
        ctx.fillStyle = C.text;
          const nomeTrunc = textoTruncado(ctx, nome, 500);
          ctx.fillText(nomeTrunc, cx + 28, y);
          const larguraNome = ctx.measureText(nomeTrunc).width;
          ctx.font = `500 25px ${FONT}`;
        ctx.fillStyle = C.textSoft;
          ctx.fillText(`T1: ${t.t1}  ·  T2: ${t.t2}  ·  Total: ${t.t1 + t.t2}`, cx + 40 + larguraNome, y);
          y += 46;
        }
      }

      // Rodapé
      const temPassados = dias.some((e) => e.data < hojeIso);
      ctx.font = `500 20px ${FONT}`;
      ctx.fillStyle = C.textSoft;
      ctx.textAlign = 'center';
      ctx.fillText(`Gerado em ${new Date().toLocaleString('pt-BR')}  •  Projeto S.C${temPassados ? '  •  Fundo âmbar = dias já passados' : ''}`, cx + cw / 2, canvas.height - PAD / 2 - 10);

      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Não foi possível gerar o PNG.'));
      }, 'image/png');
    } catch (e) {
      reject(e);
    }
  });
}

function desenharCelula(ctx, nome, x, yMid, fundo, corTexto, FONT, larguraMax) {
  if (!nome) {
    ctx.font = `500 26px ${FONT}`;
    ctx.fillStyle = (getComputedStyle(document.documentElement).getPropertyValue('--text-soft') || '#9ca3af').trim();
    ctx.textAlign = 'left';
    ctx.fillText('—', x, yMid);
    return;
  }
  ctx.font = `600 24px ${FONT}`;
  const texto = textoTruncado(ctx, nome, larguraMax - 28);
  const largura = ctx.measureText(texto).width + 28;
  ctx.fillStyle = fundo;
  rrect(ctx, x - 2, yMid - 21, largura, 42, 10);
  ctx.fill();
  ctx.fillStyle = corTexto;
  ctx.textAlign = 'left';
  ctx.fillText(texto, x + 12, yMid + 1);
}

function rotuloMesDe(yyyymm) {
  const [ano, mes] = yyyymm.split('-').map(Number);
  return `${MESES_FULL[mes - 1]} de ${ano}`;
}