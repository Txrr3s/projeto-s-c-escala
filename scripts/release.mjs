/**
 * Monta o pacote de release (zip portátil) e, com --publicar, sobe a tag
 * e o Release no GitHub.
 *
 * Uso:
 *   node scripts/release.mjs patch            -> bumpa patch, builda, gera dist/escala-vX.Y.Z.zip
 *   node scripts/release.mjs 1.2.0            -> versão explícita
 *   node scripts/release.mjs --dry-run        -> usa a versão atual, sem tocar nos package.json
 *   node scripts/release.mjs minor --publicar -> também commita, tagueia, push e cria o Release (gh)
 *
 * Opções: --sem-build, --sem-node-portatil (não embute o runtime\node.exe),
 *         --repo=owner/repo (senão vem do remoto origin ou SC_GITHUB_REPO).
 *
 * O zip NÃO leva dados locais: sem dados.db, sem uploads/, sem .env.
 * Leva: código, public/ buildado, node_modules de produção, runtime/node.exe
 * (opcional), iniciar.bat e os atalhos de configuração.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ehWin = process.platform === 'win32';
const NPM = ehWin ? 'npm.cmd' : 'npm';
const args = process.argv.slice(2);
const tem = (f) => args.includes(f);
const optRepo = (args.find((a) => a.startsWith('--repo=')) || '').split('=')[1] || process.env.SC_GITHUB_REPO;
const alvo = args.find((a) => !a.startsWith('--')) || 'patch';

function rod(cmd, cmdArgs, opts = {}) {
  console.log(`> ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', shell: opts.shell || false, cwd: opts.cwd || RAIZ });
  if (r.status !== 0) throw new Error(`Comando falhou (${r.status}): ${cmd} ${cmdArgs.join(' ')}`);
  return r;
}
function saida(cmd, cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { cwd: RAIZ, encoding: 'utf8' });
  return r.status === 0 ? String(r.stdout || '').trim() : '';
}
function lerJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function escreverJson(p, obj) { fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n'); }

function bumpVersao(atual, tipo) {
  if (/^\d+\.\d+\.\d+$/.test(tipo)) return tipo;
  const [a, b, c] = String(atual).split('.').map(Number);
  if (tipo === 'major') return `${a + 1}.0.0`;
  if (tipo === 'minor') return `${a}.${b + 1}.0`;
  return `${a}.${b}.${c + 1}`; // patch (padrão)
}

function repoDoGit() {
  const url = saida('git', ['remote', 'get-url', 'origin']);
  const m = url.match(/github\.com[/:]([^/]+)\/([^/.]+)/i);
  return m ? `${m[1]}/${m[2]}` : null;
}

const pkgPath = path.join(RAIZ, 'package.json');
const frontPkgPath = path.join(RAIZ, 'frontend', 'package.json');
const pkg = lerJson(pkgPath);
const dryRun = tem('--dry-run');
const versao = dryRun ? pkg.version : bumpVersao(pkg.version, alvo);
if (!dryRun) {
  pkg.version = versao;
  escreverJson(pkgPath, pkg);
  const front = lerJson(frontPkgPath);
  front.version = versao;
  escreverJson(frontPkgPath, front);
  console.log(`Versão -> ${versao} (package.json da raiz e do frontend)`);
}

if (!tem('--sem-build')) {
  rod(NPM, ['run', 'build'], { cwd: path.join(RAIZ, 'frontend'), shell: ehWin });
}

const repo = optRepo || repoDoGit();
const staging = path.join(RAIZ, '.release', 'staging');
fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });

for (const item of ['server.js', 'db.js', 'versao.js', 'atualiza.js', 'package.json', 'package-lock.json',
  'iniciar.bat', 'Colocar no inicio automatico.bat', '.env.example', 'public', 'scripts']) {
  const origem = path.join(RAIZ, item);
  if (!fs.existsSync(origem)) throw new Error(`Arquivo necessário ausente: ${item}`);
  fs.cpSync(origem, path.join(staging, item), { recursive: true });
}
escreverJson(path.join(staging, 'atualizacao.json'), { repo, version: versao, gerado_em: new Date().toISOString() });
fs.writeFileSync(path.join(staging, 'COMO-INSTALAR.txt'), [
  'PROJETO S.C — ESCALA',
  `Versão ${versao}`,
  '',
  '1) Extraia o zip numa pasta deste PC (ex.: C:\\Projetos\\escala).',
  '2) Dê duplo clique em "iniciar.bat" — o servidor sobe e o site abre no navegador.',
  '   (precisa ter o Node.js instalado uma vez: winget install OpenJS.NodeJS.LTS',
  '    — a menos que a pasta runtime\\node.exe venha no pacote; nesse caso, nem isso.)',
  '3) Opcional: rode "Colocar no inicio automatico.bat" para o app abrir sozinho',
  '   a cada login, com atalho na Área de Trabalho.',
  '',
  'Os dados deste PC (dados.db, uploads/) ficam nesta pasta e NUNCA são',
  'sobrescritos pelas atualizações automáticas.',
  '',
].join('\r\n'), 'utf8');

// Dependências de produção dentro do próprio staging.
// IMPORTANTE: instalar com cwd=staging (npm ci a partir do lockfile copiado) e
// NUNCA com `--prefix` a partir da raiz: essa combinação faz o npm criar um
// junction auto-referente (projeto-s-c-escala -> raiz) dentro do node_modules
// do staging, e o tar segue o link em loop infinito (zip de dezenas de GB).
rod(NPM, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: staging, shell: ehWin });

// Guarda: nenhum junction/symlink pode existir no node_modules do staging
// (loop de link = zip gigante). Cobre também o caso de o npm criar link raiz.
const links = [];
(function varrerLinks(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isSymbolicLink()) links.push(path.join(d, e.name));
    else if (e.isDirectory()) varrerLinks(path.join(d, e.name));
  }
})(path.join(staging, 'node_modules'));
if (links.length) throw new Error(`Junctions/symlinks no node_modules do staging (loop de link!): ${links.join(', ')}`);

// Node portátil (node.exe oficial da mesma versão em uso) — dispensa instalar Node no PC.
if (!tem('--sem-node-portatil') && ehWin) {
  const cacheDir = path.join(RAIZ, '.release', 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const nodeExe = path.join(cacheDir, `node-${process.version.slice(1)}-win-x64.exe`);
  if (!fs.existsSync(nodeExe)) {
    const url = `https://nodejs.org/dist/${process.version}/win-x64/node.exe`;
    console.log(`Baixando o Node portátil de ${url} ...`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download do node.exe falhou (HTTP ${res.status}) — use --sem-node-portatil para pular.`);
    fs.writeFileSync(nodeExe, Buffer.from(await res.arrayBuffer()));
  }
  fs.mkdirSync(path.join(staging, 'runtime'), { recursive: true });
  fs.copyFileSync(nodeExe, path.join(staging, 'runtime', 'node.exe'));
}

const distDir = path.join(RAIZ, 'dist');
fs.mkdirSync(distDir, { recursive: true });
const zipPath = path.join(distDir, `escala-v${versao}.zip`);
fs.rmSync(zipPath, { force: true });
rod('tar', ['-a', '-cf', zipPath, '-C', staging, '.']);
const tamZip = fs.statSync(zipPath).size;
if (tamZip > 400 * 1024 * 1024) {
  fs.rmSync(zipPath, { force: true });
  throw new Error(`zip com ${(tamZip / 1048576).toFixed(0)} MB — tamanho suspeito (loop de link?). Abortado, zip removido.`);
}
const sha = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
const mb = (tamZip / 1048576).toFixed(1);
console.log(`\nPacote pronto: ${zipPath} (${mb} MB)`);
console.log(`sha256: ${sha}`);
console.log(`Repositório de atualização: ${repo || '(não configurado — defina --repo=owner/repo ou SC_GITHUB_REPO)'}`);

if (tem('--publicar')) {
  if (dryRun) throw new Error('--publicar não combina com --dry-run.');
  if (!repo) throw new Error('Sem repositório (owner/repo) para publicar.');
  if (!saida('gh', ['--version'])) {
    throw new Error('O GitHub CLI (gh) não foi encontrado. Instale com: winget install GitHub.cli && gh auth login');
  }
  const tag = `v${versao}`;
  rod('git', ['add', '-A']);
  const commit = spawnSync('git', ['commit', '-m', `Release ${tag}`], { cwd: RAIZ, encoding: 'utf8' });
  if (commit.status !== 0 && !/nothing to commit|nada (para|a) commit(ar|ar)/i.test(`${commit.stdout}${commit.stderr}`)) {
    throw new Error(`git commit falhou: ${String(commit.stderr || commit.stdout).trim()}`);
  }
  rod('git', ['tag', '-f', tag]);
  rod('git', ['push', 'origin', 'HEAD', '--tags']);
  rod('gh', ['release', 'create', tag, zipPath, '--repo', repo, '--title', `Projeto S.C ${tag}`, '--generate-notes']);
  console.log(`Release ${tag} publicado em https://github.com/${repo}/releases/tag/${tag}`);
} else {
  console.log('\nPara publicar: crie o repositório público, conecte o remoto e rode de novo com --publicar');
  console.log('(ou suba o zip manualmente na aba Releases do GitHub).');
}
