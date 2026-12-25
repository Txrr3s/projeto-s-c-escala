// Helpers compartilhados: datas locais, moeda, cliente da API e download de arquivos.
// Portados do frontend vanilla (app.js/ui.js), adaptados ao React.

export const pad2 = (n) => String(n).padStart(2, '0');

export function fmtDateISO(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseISO(iso) {
  return new Date(String(iso) + 'T12:00:00');
}

export function mondayOf(d) {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7));
  return new Date(r.getFullYear(), r.getMonth(), r.getDate());
}

export function addDays(d, n) {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  r.setDate(r.getDate() + n);
  return r;
}

export function fmtBR(iso) {
  if (!iso) return '—';
  const [a, m, dd] = String(iso).split('-');
  return `${dd}/${m}/${a}`;
}

export const hojeIso = () => fmtDateISO(new Date());

export const DIAS_SEMANA = [
  'domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado',
];

export const MESES_NOMES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

export function mesLabel(d) {
  return `${MESES_NOMES[d.getMonth()]} de ${d.getFullYear()}`;
}

export const mesKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;

export function semanaLabel(mondayDate) {
  const dom = addDays(mondayDate, 6);
  const mesmoMes = mondayDate.getMonth() === dom.getMonth();
  const ini = mesmoMes
    ? `${pad2(mondayDate.getDate())} a ${pad2(dom.getDate())} de ${MESES_NOMES[dom.getMonth()]}`
    : `${pad2(mondayDate.getDate())}/${pad2(mondayDate.getMonth() + 1)} a ${pad2(dom.getDate())}/${pad2(dom.getMonth() + 1)}`;
  return `${ini} de ${dom.getFullYear()}`;
}

export function semanaCurta(mondayDate) {
  const dom = addDays(mondayDate, 6);
  return `${pad2(mondayDate.getDate())}/${pad2(mondayDate.getMonth() + 1)} – ${pad2(dom.getDate())}/${pad2(dom.getMonth() + 1)}`;
}

export function diffSemanas(monday) {
  const atual = mondayOf(new Date());
  return Math.round((monday.getTime() - atual.getTime()) / (7 * 24 * 3600 * 1000));
}

export function diffMeses(d) {
  const hoje = new Date();
  return (d.getFullYear() - hoje.getFullYear()) * 12 + (d.getMonth() - hoje.getMonth());
}

export function fmtMoeda(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// ---------------- Cliente da API ----------------
// 401 em qualquer chamada (exceto o boot do /eu) = sessão expirada → callback registrado no App.

let aoExpirarSessao = null;
export function registrarExpiracaoSessao(fn) {
  aoExpirarSessao = fn;
}

export async function api(url, opts = {}) {
  const res = await fetch(url, { credentials: 'same-origin', ...opts });
  if (res.status === 401) {
    aoExpirarSessao?.();
    throw new Error('Não autenticado.');
  }
  const tipo = res.headers.get('content-type') || '';
  const dados = tipo.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) throw new Error((dados && dados.erro) || `HTTP ${res.status}`);
  return dados;
}

export const apiPost = (url, corpo) =>
  api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo ?? {}) });
export const apiPut = (url, corpo) =>
  api(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo ?? {}) });
export const apiDelete = (url) => api(url, { method: 'DELETE' });

// Baixa um endpoint de exportação (TXT/PDF do servidor) como arquivo.
export async function baixarExportacao(url, nomeArquivo) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (res.status === 401) {
    aoExpirarSessao?.();
    throw new Error('Não autenticado.');
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { msg = (await res.json()).erro || msg; } catch { /* corpo sem JSON */ }
    throw new Error(msg);
  }
  baixarBlob(await res.blob(), nomeArquivo);
}

export function baixarBlob(blob, nome) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Gera imagem PNG (canvas 1080px, cabeçalho em gradiente) — mesmo espírito do exportador vanilla.
export function baixarPngTabela({ titulo, subtitulo, cabecalho, linhas, nomeArquivo }) {
  const LARGURA = 1080;
  const margem = 48;
  const altCabecalho = 150;
  const altLinha = 52;
  const altura = altCabecalho + 64 + cabecalho.length * 0 + altLinha * linhas.length + 90;
  const canvas = document.createElement('canvas');
  canvas.width = LARGURA;
  canvas.height = Math.min(altura, 8000);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const grad = ctx.createLinearGradient(0, 0, LARGURA, altCabecalho);
  grad.addColorStop(0, '#7c3aed');
  grad.addColorStop(1, '#2563eb');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, LARGURA, altCabecalho);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 44px Inter, sans-serif';
  ctx.fillText(truncar(ctx, titulo, LARGURA - margem * 2), margem, 68);
  ctx.font = '24px Inter, sans-serif';
  ctx.fillText(truncar(ctx, subtitulo, LARGURA - margem * 2), margem, 112);

  const colunas = cabecalho.length;
  const larguraCol = (LARGURA - margem * 2) / colunas;
  let y = altCabecalho + 40;
  ctx.font = 'bold 22px Inter, sans-serif';
  ctx.fillStyle = '#374151';
  cabecalho.forEach((c, i) => ctx.fillText(truncar(ctx, c, larguraCol - 16), margem + i * larguraCol, y));
  y += 14;
  ctx.strokeStyle = '#d1d5db';
  ctx.beginPath(); ctx.moveTo(margem, y); ctx.lineTo(LARGURA - margem, y); ctx.stroke();
  y += 38;
  ctx.font = '24px Inter, sans-serif';
  linhas.forEach((linha, idx) => {
    if (y > canvas.height - 60) return;
    if (idx % 2 === 0) {
      ctx.fillStyle = '#f9fafb';
      ctx.fillRect(margem - 8, y - 32, LARGURA - margem * 2 + 16, altLinha);
    }
    ctx.fillStyle = '#111827';
    linha.forEach((cel, i) => ctx.fillText(truncar(ctx, String(cel ?? '—'), larguraCol - 16), margem + i * larguraCol, y));
    y += altLinha;
  });
  ctx.fillStyle = '#6b7280';
  ctx.font = '20px Inter, sans-serif';
  ctx.fillText(`Gerado em ${new Date().toLocaleString('pt-BR')} · Projeto S.C`, margem, canvas.height - 32);

  return new Promise((resolve) => canvas.toBlob((b) => { baixarBlob(b, nomeArquivo); resolve(); }, 'image/png'));
}

function truncar(ctx, texto, maxLargura) {
  const t = String(texto ?? '');
  if (ctx.measureText(t).width <= maxLargura) return t;
  let cortado = t;
  while (cortado.length > 1 && ctx.measureText(cortado + '…').width > maxLargura) cortado = cortado.slice(0, -1);
  return cortado + '…';
}

// Regra de elegibilidade do balanceamento (a mesma do app.js vanilla).
export function escolherCandidato(ativos, { turno, outroTurnoOcupado, ontemT2, temFolga, totalMes, iso }) {
  return ativos
    .filter((p) => {
      if (temFolga(p.id, iso)) return false;
      if (outroTurnoOcupado === p.id) return false;
      if (turno === 1 && ontemT2 === p.id) return false;
      return true;
    })
    .sort((a, b) => totalMes(a.id) - totalMes(b.id) || a.nome.localeCompare(b.nome, 'pt-BR'))[0] || null;
}
