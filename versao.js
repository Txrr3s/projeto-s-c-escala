/**
 * Versão do app + configuração do repositório de atualizações.
 * A versão vem do package.json (fonte única — o scripts/release.mjs a mantém).
 * O repositório (dono/repo no GitHub) vem de SC_GITHUB_REPO ou de
 * atualizacao.json (gerado pelo release e embutido no zip distribuído).
 */
const fs = require('fs');
const path = require('path');

function lerVersao() {
  try {
    return require('./package.json').version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function lerRepo() {
  if (process.env.SC_GITHUB_REPO) return String(process.env.SC_GITHUB_REPO).trim();
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'atualizacao.json'), 'utf8'));
    if (cfg && cfg.repo) return String(cfg.repo).trim();
  } catch { /* arquivo ausente/ilegível: sem repo, sem auto-update */ }
  return null;
}

/** Compara duas versões semver simples ("1.2.3" x "v1.10.0"): >0 se a>b, <0 se a<b, 0 se iguais. */
function compararVersoes(a, b) {
  const partes = (v) => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map((n) => Number(n) || 0);
  const pa = partes(a);
  const pb = partes(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

const VERSAO = lerVersao();
const REPO = lerRepo();
const AUTO_UPDATE = process.env.SC_AUTO_UPDATE !== '0' && !!REPO;

module.exports = { VERSAO, REPO, AUTO_UPDATE, compararVersoes };
