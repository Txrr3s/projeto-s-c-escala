/**
 * Auto-atualização via GitHub Releases (repositório público, sem token).
 *
 * Ao abrir o app (agendarVerificacao), o servidor consulta o release mais
 * recente; havendo versão nova, baixa o zip, confere o sha256, extrai num
 * staging e dispara scripts/aplica-update.ps1 (processo solto) para trocar
 * os arquivos DEPOIS que este processo morrer — e reiniciar o servidor.
 * Os dados locais (dados.db, uploads/, .env) nunca são tocados.
 * Qualquer falha é só registrada: o app segue na versão atual.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { Readable } = require('stream');
const { VERSAO, REPO, AUTO_UPDATE, compararVersoes } = require('./versao');

const RAIZ = __dirname;
const DIR_UPDATE = path.join(RAIZ, '.update');

const estado = {
  versaoAtual: VERSAO,
  repo: REPO,
  autoUpdate: AUTO_UPDATE,
  ultimaVerificacao: null,
  versaoDisponivel: null,
  erro: null,
  atualizando: false,
  reiniciando: false,
};

function status() {
  return { ...estado };
}

async function fetchComTimeout(url, opts = {}, ms = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function baixarArquivo(url, destino) {
  const res = await fetchComTimeout(url, { headers: { 'User-Agent': 'projeto-escala-s-c' } }, 180000);
  if (!res.ok) throw new Error(`Falha ao baixar o zip (HTTP ${res.status}).`);
  const total = Number(res.headers.get('content-length') || 0);
  const hash = crypto.createHash('sha256');
  const ws = fs.createWriteStream(destino);
  let recebidos = 0;
  // O fetch do Node 20 entrega res.body como ReadableStream (WHATWG), não como
  // stream do Node — converte com Readable.fromWeb antes de usar .on/.pipe.
  const body = Readable.fromWeb(res.body);
  await new Promise((resolve, reject) => {
    body.on('data', (chunk) => {
      recebidos += chunk.length;
      hash.update(chunk);
      if (total && recebidos > total + 1024 * 1024) reject(new Error('Download maior que o esperado — abortado.'));
    });
    body.pipe(ws);
    ws.on('finish', resolve);
    ws.on('error', reject);
    body.on('error', reject);
  });
  return { sha256: hash.digest('hex'), bytes: recebidos };
}

/**
 * Verifica se há versão nova. Com aplicar=true e havendo novidade, baixa o
 * zip, extrai e agenda a troca (o processo atual encerra em seguida).
 * Nunca lança: devolve o estado, com `erro` preenchido se algo falhar.
 */
async function verificar({ aplicar = false } = {}) {
  if (estado.atualizando) return status();
  estado.atualizando = true;
  estado.erro = null;
  estado.ultimaVerificacao = new Date().toISOString();
  try {
    if (!REPO) throw new Error('Repositório de atualizações não configurado (defina SC_GITHUB_REPO ou rode um release).');
    const res = await fetchComTimeout(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { 'User-Agent': 'projeto-escala-s-c', Accept: 'application/vnd.github+json' },
    });
    if (res.status === 404) throw new Error('Nenhum release publicado ainda nesse repositório.');
    if (!res.ok) throw new Error(`GitHub respondeu HTTP ${res.status} ao consultar releases.`);
    const release = await res.json();
    const versaoNova = String(release.tag_name || '').replace(/^v/i, '');
    if (!versaoNova || compararVersoes(versaoNova, VERSAO) <= 0) {
      estado.versaoDisponivel = null;
      return status();
    }
    estado.versaoDisponivel = versaoNova;
    if (!aplicar) return status();

    const asset = (release.assets || []).find((a) => /\.zip$/i.test(a.name || ''));
    if (!asset) throw new Error(`O release ${versaoNova} não tem nenhum .zip anexado.`);

    fs.mkdirSync(DIR_UPDATE, { recursive: true });
    const zipPath = path.join(DIR_UPDATE, `escala-v${versaoNova}.zip`);
    const { sha256 } = await baixarArquivo(asset.browser_download_url, zipPath);
    const digest = String(asset.digest || '');
    if (digest.startsWith('sha256:') && digest.slice(7).toLowerCase() !== sha256) {
      throw new Error('O sha256 do zip baixado não confere com o do GitHub — atualização abortada.');
    }

    const staging = path.join(DIR_UPDATE, 'staging');
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });
    const extracao = spawnSync('tar', ['-xf', zipPath, '-C', staging], { windowsHide: true, encoding: 'utf8' });
    if (extracao.status !== 0) {
      throw new Error(`Não consegui extrair o zip (${String(extracao.stderr || extracao.error || '').trim().slice(0, 200)}).`);
    }
    // Validação mínima do pacote antes de qualquer troca.
    const pkgNovo = JSON.parse(fs.readFileSync(path.join(staging, 'package.json'), 'utf8'));
    if (!fs.existsSync(path.join(staging, 'server.js')) || compararVersoes(pkgNovo.version, versaoNova) !== 0) {
      throw new Error('O pacote baixado está incompleto (sem server.js ou versão divergente) — atualização abortada.');
    }

    const script = path.join(RAIZ, 'scripts', 'aplica-update.ps1');
    const ps = spawn('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-AppDir', RAIZ, '-Staging', staging, '-PidToWait', String(process.pid),
      '-NodeExe', process.execPath, '-Port', String(process.env.PORT || 3000),
    ], { detached: true, stdio: 'ignore', windowsHide: true });
    ps.unref();
    estado.reiniciando = true;
    console.log(`Atualização para v${versaoNova} baixada e conferida — o aplicador vai trocar os arquivos e reiniciar o servidor.`);
    // Dá tempo de a resposta HTTP sair antes de este processo morrer.
    setTimeout(() => process.exit(0), 800).unref?.();
    return status();
  } catch (e) {
    estado.erro = String((e && e.message) || e);
    console.error('Auto-atualização: verificação falhou (seguindo na versão atual):', estado.erro);
    return status();
  } finally {
    estado.atualizando = false;
  }
}

/** Agenda a checagem de abertura (alguns segundos após subir, sem travar a inicialização). */
function agendarVerificacao() {
  if (!AUTO_UPDATE) return;
  const timer = setTimeout(() => { verificar({ aplicar: true }).catch(() => {}); }, 4000);
  timer.unref?.();
}

module.exports = { verificar, agendarVerificacao, status };
