/**
 * Servidor local — Express + sql.js.
 * App de gestão de escala de turnos 12h.
 * Múltiplas contas na rede local: login obrigatório, novas contas precisam
 * de aprovação de uma conta existente, alterações sincronizam ao vivo (SSE).
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const multer = require('multer');

// .env simples (sem dependências): carrega ANTES do db.js, que lê SC_DB_PATH.
try {
  for (const linha of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch { /* sem .env: usa os padrões */ }

const db = require('./db');
const { VERSAO, REPO } = require('./versao');
const atualiza = require('./atualiza');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/chart.js', express.static(path.join(__dirname, 'node_modules/chart.js/dist')));
app.use('/vendor/sql.js', express.static(path.join(__dirname, 'node_modules/sql.js/dist')));
app.use('/vendor/jspdf', express.static(path.join(__dirname, 'node_modules/jspdf/dist')));
app.use('/vendor/jspdf-autotable', express.static(path.join(__dirname, 'node_modules/jspdf-autotable/dist')));

// =========================================================
// AUTENTICAÇÃO / CONTAS
// =========================================================

// ---------- Senhas (scrypt do crypto nativo; sem dependências externas) ----------

function gerarSalt() {
  return crypto.randomBytes(16).toString('hex');
}

function hashSenha(senha, salt) {
  return crypto.scryptSync(String(senha), salt, 64).toString('hex');
}

function senhaConfere(conta, senha) {
  try {
    const novo = Buffer.from(hashSenha(senha, conta.salt), 'hex');
    const salvo = Buffer.from(conta.senha_hash, 'hex');
    return novo.length === salvo.length && crypto.timingSafeEqual(novo, salvo);
  } catch {
    return false;
  }
}

const emailValido = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim());

// ---------- Sessões (em memória; reiniciar o servidor exige login de novo) ----------

const sessoes = new Map(); // token -> { id, nome, email, papel, profissional_id, desde }

function parseCookies(req) {
  const saida = {};
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) saida[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return saida;
}

function abrirSessao(res, conta) {
  const token = crypto.randomBytes(24).toString('hex');
  sessoes.set(token, {
    id: conta.id,
    nome: conta.nome,
    email: conta.email,
    papel: conta.papel || 'admin',
    profissional_id: conta.profissional_id || null,
    desde: Date.now(),
  });
  res.setHeader('Set-Cookie', `sc_sess=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
}

function fecharSessao(req, res) {
  const token = parseCookies(req).sc_sess;
  if (token) sessoes.delete(token);
  res.setHeader('Set-Cookie', 'sc_sess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

function usuarioDaReq(req) {
  const token = parseCookies(req).sc_sess;
  return (token && sessoes.get(token)) || null;
}

const nomeAutor = (req) => (usuarioDaReq(req) || {}).nome || 'sistema';

/** Atualiza os campos da sessão de uma conta (ex.: papel/vínculo mudaram no meio do uso). */
function atualizarSessoesConta(contaId, campos) {
  for (const s of sessoes.values()) if (s.id === contaId) Object.assign(s, campos);
}

/** Derruba na hora todas as sessões de uma conta (bloqueio/reset de senha). */
function derrubarSessoesConta(contaId) {
  for (const [token, s] of [...sessoes.entries()]) if (s.id === contaId) sessoes.delete(token);
}

// ---------- Sincronização ao vivo (Server-Sent Events) ----------

const clientesSSE = new Set();

/** Avisa todas as conexões ativas de uma alteração. Chamado após cada escrita. */
function emitirDados(recurso, autor) {
  const msg = `event: dados\ndata: ${JSON.stringify({ recurso, autor: autor || 'sistema', ts: Date.now() })}\n\n`;
  for (const res of clientesSSE) {
    try { res.write(msg); } catch { clientesSSE.delete(res); }
  }
}

app.get('/api/events', (req, res) => {
  const usuario = usuarioDaReq(req);
  if (!usuario) return res.status(401).json({ erro: 'Não autenticado.' });
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: conectado\ndata: ${JSON.stringify({ usuario: usuario.nome })}\n\n`);
  clientesSSE.add(res);
  req.on('close', () => clientesSSE.delete(res));
});

// ---------- Rotas públicas de autenticação (não exigem login) ----------

app.post('/api/auth/login', (req, res) => {
  const { email, senha } = req.body || {};
  if (!email || senha === undefined) return res.status(400).json({ erro: 'Informe e-mail e senha.' });
  const contas = db.all('SELECT * FROM contas WHERE email = ?', [String(email).trim()]);
  if (!contas.length || !senhaConfere(contas[0], senha)) {
    return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
  }
  const conta = contas[0];
  if (conta.status === 'pendente') {
    return res.status(403).json({ erro: 'Sua conta aguarda aprovação de um usuário já cadastrado.' });
  }
  if (conta.status === 'rejeitada') {
    return res.status(403).json({ erro: 'Seu pedido de acesso foi recusado. Fale com o responsável pelo app.' });
  }
  if (conta.status === 'bloqueada') {
    return res.status(403).json({ erro: 'Esta conta foi bloqueada. Fale com o responsável pelo app para reativá-la.' });
  }
  let primeiraAcesso = false;
  if (conta.primeiro_acesso) {
    db.run('UPDATE contas SET primeiro_acesso = 0 WHERE id = ?', [conta.id]);
    primeiraAcesso = true;
  }
  abrirSessao(res, conta);
  res.json({
    id: conta.id,
    nome: conta.nome,
    email: conta.email,
    papel: conta.papel || 'admin',
    profissional_id: conta.profissional_id || null,
    profissional_nome: nomeProfissional(conta.profissional_id),
    primeiraAcesso,
  });
});

app.post('/api/auth/pedido', (req, res) => {
  const { nome, email, senha } = req.body || {};
  if (!nome || !String(nome).trim()) return res.status(400).json({ erro: 'Informe seu nome.' });
  if (!emailValido(email)) return res.status(400).json({ erro: 'E-mail inválido.' });
  if (!senha || String(senha).length < 4) return res.status(400).json({ erro: 'A senha deve ter ao menos 4 caracteres.' });
  const existentes = db.all('SELECT id, status FROM contas WHERE email = ?', [String(email).trim()]);
  if (existentes.length) {
    if (existentes[0].status === 'ativa') return res.status(409).json({ erro: 'Já existe uma conta ativa com esse e-mail.' });
    if (existentes[0].status === 'pendente') return res.status(409).json({ erro: 'Já existe um pedido pendente com esse e-mail.' });
    // rejeitada antes → permite pedir de novo (reativa o registro)
    const salt = gerarSalt();
    db.run(
      'UPDATE contas SET nome = ?, senha_hash = ?, salt = ?, status = \'pendente\', criado_em = ?, aprovado_por = \'\', aprovado_em = NULL WHERE id = ?',
      [String(nome).trim(), hashSenha(senha, salt), salt, db.nowIso(), existentes[0].id]
    );
    db.logAuditoria('conta', 'criar', `Pedido de acesso reenviado: ${nome} (${String(email).trim()})`);
    emitirDados('contas', String(nome).trim());
    return res.json({ ok: true });
  }
  const salt = gerarSalt();
  db.run(
    'INSERT INTO contas (nome, email, senha_hash, salt, status, papel, primeiro_acesso, criado_em) VALUES (?, ?, ?, ?, \'pendente\', \'profissional\', 1, ?)',
    [String(nome).trim(), String(email).trim(), hashSenha(senha, salt), salt, db.nowIso()]
  );
  db.logAuditoria('conta', 'criar', `Novo pedido de acesso: ${nome} (${String(email).trim()})`);
  emitirDados('contas', String(nome).trim());
  res.json({ ok: true });
});

/** GET /api/version (público) → versão instalada + repo de atualizações configurado. */
app.get('/api/version', (req, res) => {
  res.json({ version: VERSAO, repo: REPO });
});

// ---------- A partir daqui, toda rota /api exige sessão válida ----------

app.use('/api', (req, res, next) => {
  if (usuarioDaReq(req)) return next();
  res.status(401).json({ erro: 'Não autenticado.' });
});

// ---------- Papéis de conta ----------
// admin = acesso total; profissional = só a aba Escala (ela mesmo registra os
// dias que pode). O papel viaja na sessão; se o admin mudar o papel de alguém,
// as sessões ativas dessa conta são atualizadas na hora (rota de papel abaixo).

const PAPEIS = ['admin', 'profissional'];

function soAdmin(req, res, next) {
  const usuario = usuarioDaReq(req);
  if (usuario && usuario.papel === 'admin') return next();
  res.status(403).json({ erro: 'Acesso restrito ao administrador.' });
}

/** Quantas contas ativas têm papel admin (guarda do último administrador). */
function qtdAdminsAtivos() {
  return db.all("SELECT COUNT(*) AS n FROM contas WHERE status = 'ativa' AND papel = 'admin'")[0].n;
}

/** Nome do profissional vinculado a uma conta (null se não houver vínculo). */
function nomeProfissional(id) {
  if (!id) return null;
  const r = db.all('SELECT nome FROM profissionais WHERE id = ?', [Number(id)]);
  return r.length ? r[0].nome : null;
}

// Prefixos inteiros que só o admin acessa (qualquer método).
app.use(['/api/remedios', '/api/importar', '/api/pagamentos', '/api/financeiro', '/api/pendencias', '/api/grafico', '/api/auditoria', '/api/admin', '/api/exportar', '/api/despesas'], soAdmin);

app.get('/api/auth/eu', (req, res) => {
  const usuario = usuarioDaReq(req);
  const pendentes = db.all('SELECT COUNT(*) AS n FROM contas WHERE status = \'pendente\'')[0].n;
  res.json({
    ...usuario,
    profissional_id: usuario.profissional_id || null,
    profissional_nome: nomeProfissional(usuario.profissional_id),
    pedidosPendentes: pendentes,
  });
});

app.post('/api/auth/sair', (req, res) => {
  fecharSessao(req, res);
  res.json({ ok: true });
});

app.post('/api/auth/senha', (req, res) => {
  const usuario = usuarioDaReq(req);
  const { atual, nova } = req.body || {};
  if (!nova || String(nova).length < 4) return res.status(400).json({ erro: 'A nova senha deve ter ao menos 4 caracteres.' });
  const contas = db.all('SELECT * FROM contas WHERE id = ?', [usuario.id]);
  if (!contas.length || !senhaConfere(contas[0], atual || '')) {
    return res.status(401).json({ erro: 'Senha atual incorreta.' });
  }
  const salt = gerarSalt();
  db.run('UPDATE contas SET senha_hash = ?, salt = ? WHERE id = ?', [hashSenha(nova, salt), salt, usuario.id]);
  db.logAuditoria('conta', 'editar', `Senha alterada por ${usuario.nome}`);
  emitirDados('contas', usuario.nome);
  res.json({ ok: true });
});

app.get('/api/auth/pedidos', soAdmin, (req, res) => {
  const rows = db.all(
    'SELECT id, nome, email, criado_em FROM contas WHERE status = \'pendente\' ORDER BY criado_em ASC'
  );
  res.json(rows);
});

app.post('/api/auth/pedidos/:id/aprovar', soAdmin, (req, res) => {
  const usuario = usuarioDaReq(req);
  const id = Number(req.params.id);
  const contas = db.all('SELECT id, nome, email, status FROM contas WHERE id = ?', [id]);
  if (!contas.length) return res.status(404).json({ erro: 'Pedido não encontrado.' });
  if (contas[0].status !== 'pendente') return res.status(409).json({ erro: 'Este pedido não está mais pendente.' });
  db.run(
    'UPDATE contas SET status = \'ativa\', aprovado_por = ?, aprovado_em = ? WHERE id = ?',
    [usuario.nome, db.nowIso(), id]
  );
  db.logAuditoria('conta', 'aprovar', `Conta aprovada: ${contas[0].nome} (${contas[0].email}) por ${usuario.nome}`);
  emitirDados('contas', usuario.nome);
  res.json({ ok: true });
});

app.post('/api/auth/pedidos/:id/rejeitar', soAdmin, (req, res) => {
  const usuario = usuarioDaReq(req);
  const id = Number(req.params.id);
  const contas = db.all('SELECT id, nome, email, status FROM contas WHERE id = ?', [id]);
  if (!contas.length) return res.status(404).json({ erro: 'Pedido não encontrado.' });
  if (contas[0].status !== 'pendente') return res.status(409).json({ erro: 'Este pedido não está mais pendente.' });
  db.run('UPDATE contas SET status = \'rejeitada\' WHERE id = ?', [id]);
  db.logAuditoria('conta', 'rejeitar', `Pedido recusado: ${contas[0].nome} (${contas[0].email}) por ${usuario.nome}`);
  emitirDados('contas', usuario.nome);
  res.json({ ok: true });
});

/** GET /api/auth/contas → todas as contas (só admin). Usada pela aba Cadastro. */
app.get('/api/auth/contas', soAdmin, (req, res) => {
  const rows = db.all(
    'SELECT id, nome, email, status, papel, profissional_id, primeiro_acesso, criado_em, aprovado_por, aprovado_em FROM contas ORDER BY status ASC, nome COLLATE NOCASE'
  );
  res.json(rows);
});

/** PUT /api/auth/contas/:id/papel { papel } → troca o papel de uma conta (só admin). */
app.put('/api/auth/contas/:id/papel', soAdmin, (req, res) => {
  const usuario = usuarioDaReq(req);
  const id = Number(req.params.id);
  const { papel } = req.body || {};
  if (!PAPEIS.includes(papel)) return res.status(400).json({ erro: 'Papel inválido (use "admin" ou "profissional").' });
  const contas = db.all('SELECT id, nome, email, status, papel FROM contas WHERE id = ?', [id]);
  if (!contas.length) return res.status(404).json({ erro: 'Conta não encontrada.' });
  const antes = contas[0].papel || 'admin';
  if (antes === papel) return res.json({ ok: true });
  // Guarda: o banco nunca fica sem administrador ativo
  if (papel !== 'admin' && contas[0].status === 'ativa' && antes === 'admin' && qtdAdminsAtivos() <= 1) {
    return res.status(400).json({ erro: 'Esta é a única conta admin ativa — não dá para rebaixá-la.' });
  }
  db.run('UPDATE contas SET papel = ? WHERE id = ?', [papel, id]);
  // Sessões ativas da conta passam a valer o novo papel na hora
  for (const s of sessoes.values()) if (s.id === id) s.papel = papel;
  db.logAuditoria('conta', 'editar', `Papel de ${contas[0].nome} (${contas[0].email}): ${antes} → ${papel}, por ${usuario.nome}`);
  emitirDados('contas', usuario.nome);
  res.json({ ok: true });
});

/** POST /api/auth/contas → admin cria uma conta JÁ ATIVA (sem pedido), com papel e vínculo opcionais. */
app.post('/api/auth/contas', soAdmin, (req, res) => {
  const { nome, email, senha, papel, profissional_id } = req.body || {};
  if (!nome || !String(nome).trim()) return res.status(400).json({ erro: 'Informe o nome.' });
  if (!emailValido(email)) return res.status(400).json({ erro: 'E-mail inválido.' });
  if (!senha || String(senha).length < 4) return res.status(400).json({ erro: 'A senha deve ter ao menos 4 caracteres.' });
  if (!PAPEIS.includes(papel)) return res.status(400).json({ erro: 'Papel inválido (use "admin" ou "profissional").' });
  const emailNorm = String(email).trim();
  if (db.all('SELECT id FROM contas WHERE email = ?', [emailNorm]).length) {
    return res.status(409).json({ erro: 'Já existe uma conta com esse e-mail.' });
  }
  let pid = null;
  if (profissional_id !== null && profissional_id !== undefined && profissional_id !== '') {
    pid = Number(profissional_id);
    if (!db.all('SELECT id FROM profissionais WHERE id = ?', [pid]).length) {
      return res.status(404).json({ erro: 'Profissional não encontrado.' });
    }
  }
  const salt = gerarSalt();
  db.run(
    'INSERT INTO contas (nome, email, senha_hash, salt, status, papel, profissional_id, primeiro_acesso, criado_em) VALUES (?, ?, ?, ?, \'ativa\', ?, ?, 1, ?)',
    [String(nome).trim(), emailNorm, hashSenha(senha, salt), salt, papel, pid, db.nowIso()]
  );
  db.logAuditoria('conta', 'criar', `Conta criada pelo admin: ${nome} (${emailNorm})${pid ? ` — vinculada ao profissional #${pid}` : ''}`);
  emitirDados('contas', nomeAutor(req));
  res.json({ ok: true });
});

/** PUT /api/auth/contas/:id/profissional → vincula (ou desvincula) a conta a um cadastro de profissional. */
app.put('/api/auth/contas/:id/profissional', soAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { profissional_id } = req.body || {};
  const contas = db.all('SELECT id, nome, email FROM contas WHERE id = ?', [id]);
  if (!contas.length) return res.status(404).json({ erro: 'Conta não encontrada.' });
  let pid = null;
  if (profissional_id !== null && profissional_id !== undefined && profissional_id !== '') {
    pid = Number(profissional_id);
    if (!db.all('SELECT id FROM profissionais WHERE id = ?', [pid]).length) {
      return res.status(404).json({ erro: 'Profissional não encontrado.' });
    }
  }
  db.run('UPDATE contas SET profissional_id = ? WHERE id = ?', [pid, id]);
  atualizarSessoesConta(id, { profissional_id: pid });
  db.logAuditoria('conta', 'editar', pid
    ? `Conta ${contas[0].nome} (${contas[0].email}) vinculada ao profissional #${pid}, por ${nomeAutor(req)}`
    : `Vínculo profissional removido da conta ${contas[0].nome} (${contas[0].email}), por ${nomeAutor(req)}`);
  emitirDados('contas', nomeAutor(req));
  res.json({ ok: true });
});

/** POST /api/auth/contas/:id/status → bloquear/reativar conta (bloqueada cai na hora). */
app.post('/api/auth/contas/:id/status', soAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body || {};
  if (!['ativa', 'bloqueada'].includes(status)) return res.status(400).json({ erro: 'Status inválido (use "ativa" ou "bloqueada").' });
  const contas = db.all('SELECT id, nome, email, status FROM contas WHERE id = ?', [id]);
  if (!contas.length) return res.status(404).json({ erro: 'Conta não encontrada.' });
  if (contas[0].status === status) return res.json({ ok: true });
  db.run('UPDATE contas SET status = ? WHERE id = ?', [status, id]);
  if (status === 'bloqueada') derrubarSessoesConta(id);
  db.logAuditoria('conta', 'editar', `Conta ${status === 'bloqueada' ? 'bloqueada' : 'reativada'}: ${contas[0].nome} (${contas[0].email}), por ${nomeAutor(req)}`);
  emitirDados('contas', nomeAutor(req));
  res.json({ ok: true });
});

/** POST /api/auth/contas/:id/resetar-senha → admin define nova senha e derruba as sessões da conta. */
app.post('/api/auth/contas/:id/resetar-senha', soAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { novaSenha } = req.body || {};
  if (!novaSenha || String(novaSenha).length < 4) return res.status(400).json({ erro: 'A nova senha deve ter ao menos 4 caracteres.' });
  const contas = db.all('SELECT id, nome, email FROM contas WHERE id = ?', [id]);
  if (!contas.length) return res.status(404).json({ erro: 'Conta não encontrada.' });
  const salt = gerarSalt();
  db.run('UPDATE contas SET senha_hash = ?, salt = ? WHERE id = ?', [hashSenha(novaSenha, salt), salt, id]);
  derrubarSessoesConta(id);
  db.logAuditoria('conta', 'editar', `Senha de ${contas[0].nome} (${contas[0].email}) resetada por ${nomeAutor(req)}`);
  emitirDados('contas', nomeAutor(req));
  res.json({ ok: true });
});

/** Conta admin padrão: criada no primeiro boot (ou via SC_ADMIN_EMAIL/SC_ADMIN_SENHA). */
function semearAdminPadrao() {
  const ativas = db.all('SELECT COUNT(*) AS n FROM contas WHERE status = \'ativa\'')[0].n;
  if (ativas > 0) return;
  const email = process.env.SC_ADMIN_EMAIL || 'admin@escala.local';
  const senha = process.env.SC_ADMIN_SENHA || 'admin123';
  const nome = process.env.SC_ADMIN_NOME || 'Administrador';
  const salt = gerarSalt();
  db.run(
    'INSERT INTO contas (nome, email, senha_hash, salt, status, papel, primeiro_acesso, criado_em) VALUES (?, ?, ?, ?, \'ativa\', \'admin\', 1, ?)',
    [nome, email, hashSenha(senha, salt), salt, db.nowIso()]
  );
  console.log(`Conta admin padrão criada → e-mail: ${email} | senha: ${senha} (troque a senha no painel de conta)`);
}

function fmtData(d) {
  // Data local (YYYY-MM-DD). toISOString() usaria UTC e à noite no Brasil
  // (=UTC-3) avançaria a data para o dia seguinte.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Segunda-feira da semana atual (datas antes dela são "semana passada" → somente leitura).
function mondayIso() {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return fmtData(d);
}

// ---------- Cadastro de profissionais ----------

app.get('/api/profissionais', (req, res) => {
  const rows = db.all('SELECT * FROM profissionais ORDER BY nome COLLATE NOCASE');
  res.json(rows);
});

app.post('/api/profissionais', soAdmin, (req, res) => {
  const { nome, salario_t1, salario_t2, chave_pix } = req.body || {};
  if (!nome || !String(nome).trim()) return res.status(400).json({ erro: 'Nome é obrigatório.' });
  try {
    db.run(
      'INSERT INTO profissionais (nome, salario_t1, salario_t2, chave_pix, ativo, criado_em) VALUES (?, ?, ?, ?, 1, ?)',
      [String(nome).trim(), Number(salario_t1) || 0, Number(salario_t2) || 0, String(chave_pix || ''), db.nowIso()]
    );
    const id = db.lastId();
    db.logAuditoria('profissional', 'criar', `Profissional "${nome}" cadastrado (T1: R$${salario_t1 || 0}, T2: R$${salario_t2 || 0})`);
    emitirDados('profissionais', nomeAutor(req));
    res.json({ id });
  } catch (e) {
    if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ erro: 'Já existe um profissional com esse nome.' });
    res.status(500).json({ erro: String(e.message || e) });
  }
});

app.put('/api/profissionais/:id', soAdmin, (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM profissionais WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Profissional não encontrado.' });
  const antes = atual[0];
  const { nome, salario_t1, salario_t2, chave_pix, ativo } = req.body || {};
  db.run(
    'UPDATE profissionais SET nome = ?, salario_t1 = ?, salario_t2 = ?, chave_pix = ?, ativo = ? WHERE id = ?',
    [
      nome !== undefined ? String(nome).trim() : antes.nome,
      salario_t1 !== undefined ? Number(salario_t1) : antes.salario_t1,
      salario_t2 !== undefined ? Number(salario_t2) : antes.salario_t2,
      chave_pix !== undefined ? String(chave_pix) : antes.chave_pix,
      ativo !== undefined ? (ativo ? 1 : 0) : antes.ativo,
      id,
    ]
  );
  const partes = [];
  if (nome !== undefined && nome !== antes.nome) partes.push(`nome: "${antes.nome}" → "${nome}"`);
  if (salario_t1 !== undefined && Number(salario_t1) !== antes.salario_t1) partes.push(`salário T1: R$${antes.salario_t1} → R$${salario_t1}`);
  if (salario_t2 !== undefined && Number(salario_t2) !== antes.salario_t2) partes.push(`salário T2: R$${antes.salario_t2} → R$${salario_t2}`);
  if (chave_pix !== undefined && chave_pix !== antes.chave_pix) partes.push('chave PIX alterada');
  if (ativo !== undefined && Number(ativo) !== antes.ativo) partes.push(ativo ? 'reativado' : 'desativado');
  db.logAuditoria('profissional', 'editar', `${antes.nome}: ${partes.join('; ') || 'sem mudanças visíveis'}`);
  emitirDados('profissionais', nomeAutor(req));
  res.json({ ok: true });
});

app.delete('/api/profissionais/:id', soAdmin, (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM profissionais WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Profissional não encontrado.' });
  // Desativa em vez de excluir para preservar histórico de escala/pagamentos.
  db.run('UPDATE profissionais SET ativo = 0 WHERE id = ?', [id]);
  db.run('UPDATE escala SET prof_t1 = NULL WHERE prof_t1 = ?', [id]);
  db.run('UPDATE escala SET prof_t2 = NULL WHERE prof_t2 = ?', [id]);
  db.logAuditoria('profissional', 'excluir', `Profissional "${atual[0].nome}" desativado (id ${id})`);
  emitirDados('profissionais', nomeAutor(req));
  res.json({ ok: true });
});

// ---------- Estatísticas completas por profissional (visão detalhada do cadastro) ----------

/**
 * GET /api/profissionais/detalhes → estatísticas agregadas de cada profissional:
 * turnos totais T1/T2, valores, pagamentos, saldo, turnos por mês (12),
 * turnos na semana atual/últimos 30 dias e semanas encerradas com pagamento pendente.
 */
app.get('/api/profissionais/detalhes', soAdmin, (req, res) => {
  const profs = db.all('SELECT * FROM profissionais ORDER BY nome COLLATE NOCASE');
  const escala = db.all('SELECT data, prof_t1, prof_t2 FROM escala ORDER BY data ASC');
  const pags = db.all('SELECT profissional_id, semana_ref, SUM(valor) AS total FROM pagamentos GROUP BY profissional_id, semana_ref');

  const hoje = new Date();
  const hojeIso = fmtData(hoje);
  const segAtualIso = mondayIso();
  const iso30 = fmtData(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 29));

  // Chaves dos últimos 12 meses (inclui o atual)
  const meses = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    meses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  const porId = Object.fromEntries(profs.map(p => [p.id, p]));

  // Acumuladores por profissional
  const acc = {};
  for (const p of profs) {
    acc[p.id] = {
      t1_total: 0, t2_total: 0, valor_total: 0,
      t1_semana_atual: 0, t2_semana_atual: 0,
      t1_30d: 0, t2_30d: 0,
      primeira_escala: null, ultima_escala: null,
      por_mes: Object.fromEntries(meses.map(m => [m, { t1: 0, t2: 0 }])),
    };
  }

  // Semana encerrada (semana_ref < segunda atual) -> dívida por profissional
  const dividas = {}; // profissional_id -> Map(semana_ref -> {t1,t2,deve,pago})
  for (const e of escala) {
    const semana = fmtData(mondayOfLocal(e.data));
    const mes = e.data.slice(0, 7);

    for (const campo of ['prof_t1', 'prof_t2']) {
      const pid = e[campo];
      if (!pid || !acc[pid]) continue;
      const p = porId[pid];
      const salario = campo === 'prof_t1' ? (p.salario_t1 || 0) : (p.salario_t2 || 0);
      const a = acc[pid];

      if (campo === 'prof_t1') a.t1_total++; else a.t2_total++;
      a.valor_total += salario;
      if (!a.primeira_escala) a.primeira_escala = e.data;
      a.ultima_escala = e.data;

      if (e.data >= segAtualIso && e.data <= fmtData(addDaysLocal(segAtualIso, 6))) {
        if (campo === 'prof_t1') a.t1_semana_atual++; else a.t2_semana_atual++;
      }
      if (e.data >= iso30) {
        if (campo === 'prof_t1') a.t1_30d++; else a.t2_30d++;
      }
      if (a.por_mes[mes]) {
        if (campo === 'prof_t1') a.por_mes[mes].t1++; else a.por_mes[mes].t2++;
      }

      // Semanas já encerradas (sem referida à segunda-feira desta semana ou anterior... na verdade: semana passada ou antes)
      if (semana < segAtualIso) {
        if (!dividas[pid]) dividas[pid] = new Map();
        const d = dividas[pid].get(semana) || { t1: 0, t2: 0, deve: 0, pago: 0 };
        if (campo === 'prof_t1') { d.t1++; d.deve += p.salario_t1 || 0; } else { d.t2++; d.deve += p.salario_t2 || 0; }
        dividas[pid].set(semana, d);
      }
    }
  }

  // Cruza com pagamentos já registrados
  const pagMap = Object.fromEntries(pags.map(g => [`${g.profissional_id}|${g.semana_ref}`, g.total]));
  for (const pid of Object.keys(dividas)) {
    for (const [semana, d] of dividas[pid]) {
      d.pago = pagMap[`${pid}|${semana}`] || 0;
      d.faltam = Math.max(0, d.deve - d.pago);
    }
  }

  const resultado = profs.map(p => {
    const a = acc[p.id];
    const totalPago = pags.filter(g => g.profissional_id === p.id).reduce((s, g) => s + g.total, 0);
    const div = dividas[p.id] ? [...dividas[p.id].entries()]
      .map(([semana_ref, d]) => ({ semana_ref, ...d }))
      .sort((x, y) => x.semana_ref.localeCompare(y.semana_ref)) : [];
    return {
      id: p.id,
      nome: p.nome,
      ativo: p.ativo,
      criado_em: p.criado_em,
      salario_t1: p.salario_t1,
      salario_t2: p.salario_t2,
      chave_pix: p.chave_pix,
      turnos_t1_total: a.t1_total,
      turnos_t2_total: a.t2_total,
      turnos_total: a.t1_total + a.t2_total,
      valor_total: a.valor_total,
      total_pago: totalPago,
      saldo: a.valor_total - totalPago,
      turnos_semana_atual: a.t1_semana_atual + a.t2_semana_atual,
      turnos_t1_semana_atual: a.t1_semana_atual,
      turnos_t2_semana_atual: a.t2_semana_atual,
      turnos_30d: a.t1_30d + a.t2_30d,
      primeira_escala: a.primeira_escala,
      ultima_escala: a.ultima_escala,
      por_mes: meses.map(m => ({ mes: m, t1: a.por_mes[m].t1, t2: a.por_mes[m].t2 })),
      semanas_divida: div,
    };
  });

  res.json({ hoje: hojeIso, profissionais: resultado });
});

function mondayOfLocal(iso) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

function addDaysLocal(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d;
}

// ---------- Folgas / indisponibilidade ----------

/** GET /api/folgas[?prof_id=] → folgas cadastradas (id, prof_id, nome, data). */
app.get('/api/folgas', (req, res) => {
  const sql = 'SELECT f.id, f.prof_id, p.nome, f.data FROM folgas f JOIN profissionais p ON p.id = f.prof_id';
  const rows = req.query.prof_id
    ? db.all(`${sql} WHERE f.prof_id = ? ORDER BY f.data`, [Number(req.query.prof_id)])
    : db.all(`${sql} ORDER BY f.data`);
  res.json(rows);
});

/** POST /api/folgas { prof_id, data } → cadastra um dia de folga. */
app.post('/api/folgas', soAdmin, (req, res) => {
  const { prof_id, data } = req.body || {};
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ erro: 'Data inválida (use YYYY-MM-DD).' });
  const p = db.all('SELECT id, nome, ativo FROM profissionais WHERE id = ?', [Number(prof_id)]);
  if (!p.length) return res.status(404).json({ erro: 'Profissional não encontrado.' });
  if (!p[0].ativo) return res.status(400).json({ erro: 'Profissional inativo.' });
  const dup = db.all('SELECT id FROM folgas WHERE prof_id = ? AND data = ?', [p[0].id, data]);
  if (dup.length) return res.status(409).json({ erro: 'Já existe folga cadastrada para essa data.' });
  db.run('INSERT INTO folgas (prof_id, data, criado_em) VALUES (?, ?, ?)', [p[0].id, data, db.nowIso()]);
  db.logAuditoria('profissional', 'editar', `Folga de ${p[0].nome}: ${data}`);
  emitirDados('folgas', nomeAutor(req));
  res.json({ ok: true });
});

/** DELETE /api/folgas/:id → remove uma folga. */
app.delete('/api/folgas/:id', soAdmin, (req, res) => {
  const row = db.all(
    'SELECT f.prof_id, p.nome, f.data FROM folgas f JOIN profissionais p ON p.id = f.prof_id WHERE f.id = ?',
    [Number(req.params.id)]
  );
  if (!row.length) return res.status(404).json({ erro: 'Folga não encontrada.' });
  db.run('DELETE FROM folgas WHERE id = ?', [Number(req.params.id)]);
  db.logAuditoria('profissional', 'editar', `Folga removida de ${row[0].nome}: ${row[0].data}`);
  emitirDados('folgas', nomeAutor(req));
  res.json({ ok: true });
});

/** POST /api/folgas/minhas { data } → a profissional marca o próprio dia de folga ("Não posso"). */
app.post('/api/folgas/minhas', (req, res) => {
  const usuario = usuarioDaReq(req);
  if (!usuario || !usuario.profissional_id) {
    return res.status(400).json({ erro: 'Sua conta não está vinculada a um cadastro de profissional, então não há folga a marcar.' });
  }
  const { data } = req.body || {};
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ erro: 'Data inválida (use YYYY-MM-DD).' });
  const dup = db.all('SELECT id FROM folgas WHERE prof_id = ? AND data = ?', [usuario.profissional_id, data]);
  if (dup.length) return res.status(409).json({ erro: 'Você já marcou folga nesse dia.' });
  // Se estava escalada nesse dia, sai do turno (o admin pode escalar outra pessoa no lugar).
  const escalada = db.all('SELECT id, prof_t1, prof_t2 FROM escala WHERE data = ?', [data]);
  let removeuDaEscala = false;
  if (escalada.length && (escalada[0].prof_t1 === usuario.profissional_id || escalada[0].prof_t2 === usuario.profissional_id)) {
    db.run('UPDATE escala SET prof_t1 = NULL, prof_t2 = NULL WHERE id = ?', [escalada[0].id]);
    removeuDaEscala = true;
  }
  db.run('INSERT INTO folgas (prof_id, data, criado_em) VALUES (?, ?, ?)', [usuario.profissional_id, data, db.nowIso()]);
  db.logAuditoria('profissional', 'editar', `${usuario.nome} marcou a própria folga: ${data}${removeuDaEscala ? ' (saiu do turno do dia)' : ''}`);
  emitirDados('folgas', usuario.nome);
  if (removeuDaEscala) emitirDados('escala', usuario.nome);
  res.json({ ok: true, removeuDaEscala });
});

/** DELETE /api/folgas/minhas/:id → a profissional desmarca o próprio dia de folga. */
app.delete('/api/folgas/minhas/:id', (req, res) => {
  const usuario = usuarioDaReq(req);
  if (!usuario || !usuario.profissional_id) {
    return res.status(400).json({ erro: 'Sua conta não está vinculada a um cadastro de profissional.' });
  }
  const row = db.all(
    'SELECT f.prof_id, f.data FROM folgas f WHERE f.id = ?',
    [Number(req.params.id)]
  );
  if (!row.length) return res.status(404).json({ erro: 'Folga não encontrada.' });
  if (row[0].prof_id !== usuario.profissional_id) {
    return res.status(403).json({ erro: 'Você só pode desmarcar as próprias folgas.' });
  }
  db.run('DELETE FROM folgas WHERE id = ?', [Number(req.params.id)]);
  db.logAuditoria('profissional', 'editar', `${usuario.nome} desmarcou a própria folga: ${row[0].data}`);
  emitirDados('folgas', usuario.nome);
  res.json({ ok: true });
});

// ---------- Módulo Remédios: catálogo + rotinas de horários ----------
// Rotinas são modulares: o usuário cria quantas quiser (ex.: "Dias úteis" e
// "Fim de semana"); cada rotina tem itens {dia_semana, hora, remedio_id}.
// Vários remédios podem compartilhar o mesmo horário (vários itens com a mesma
// hora) — a unicidade é (rotina, dia, hora, remédio), então duplicata é bloqueada.

function horaValida(h) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(h || '')); }
function diaSemanaValido(d) { return Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 6; }

/** GET /api/remedios → catálogo de remédios (com nº de usos nas rotinas). */
app.get('/api/remedios', (req, res) => {
  const rows = db.all(`
    SELECT r.*, (SELECT COUNT(*) FROM remedio_itens i WHERE i.remedio_id = r.id) AS usos
    FROM remedios r ORDER BY r.nome COLLATE NOCASE`);
  res.json(rows);
});

app.post('/api/remedios', (req, res) => {
  const { nome, dose, obs } = req.body || {};
  if (!nome || !String(nome).trim()) return res.status(400).json({ erro: 'Nome é obrigatório.' });
  try {
    db.run('INSERT INTO remedios (nome, dose, obs, criado_em) VALUES (?, ?, ?, ?)',
      [String(nome).trim(), String(dose || ''), String(obs || ''), db.nowIso()]);
    const id = db.lastId();
    db.logAuditoria('remedio', 'criar', `Remédio "${String(nome).trim()}" cadastrado${dose ? ` (dose: ${dose})` : ''}`);
    emitirDados('remedios', nomeAutor(req));
    res.json({ id });
  } catch (e) {
    if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ erro: 'Já existe um remédio com esse nome.' });
    res.status(500).json({ erro: String(e.message || e) });
  }
});

app.put('/api/remedios/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM remedios WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Remédio não encontrado.' });
  const antes = atual[0];
  const { nome, dose, obs } = req.body || {};
  try {
    db.run('UPDATE remedios SET nome = ?, dose = ?, obs = ? WHERE id = ?', [
      nome !== undefined ? String(nome).trim() : antes.nome,
      dose !== undefined ? String(dose) : antes.dose,
      obs !== undefined ? String(obs) : antes.obs,
      id,
    ]);
  } catch (e) {
    if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ erro: 'Já existe um remédio com esse nome.' });
    return res.status(500).json({ erro: String(e.message || e) });
  }
  const partes = [];
  if (nome !== undefined && String(nome).trim() !== antes.nome) partes.push(`nome: "${antes.nome}" → "${String(nome).trim()}"`);
  if (dose !== undefined && String(dose) !== antes.dose) partes.push(`dose: "${antes.dose}" → "${dose}"`);
  if (obs !== undefined && String(obs) !== antes.obs) partes.push('observações alteradas');
  db.logAuditoria('remedio', 'editar', `Remédio #${id}: ${partes.join('; ') || 'sem mudanças visíveis'}`);
  emitirDados('remedios', nomeAutor(req));
  res.json({ ok: true });
});

app.delete('/api/remedios/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM remedios WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Remédio não encontrado.' });
  db.run('DELETE FROM remedio_itens WHERE remedio_id = ?', [id]); // FK até aqui, mas explícito não custa
  db.run('DELETE FROM remedios WHERE id = ?', [id]);
  db.logAuditoria('remedio', 'excluir', `Remédio "${atual[0].nome}" excluído (id ${id}) e removido das rotinas`);
  emitirDados('remedios', nomeAutor(req));
  res.json({ ok: true });
});

/** GET /api/remedios/rotinas → { rotinas: [...], itens: [...] } (itens já com nome/dose do remédio). */
app.get('/api/remedios/rotinas', (req, res) => {
  const rotinas = db.all('SELECT * FROM rotinas_remedio ORDER BY nome COLLATE NOCASE');
  const itens = db.all(`
    SELECT i.id, i.rotina_id, i.dia_semana, i.hora, i.remedio_id,
           r.nome AS remedio_nome, r.dose AS remedio_dose
    FROM remedio_itens i JOIN remedios r ON r.id = i.remedio_id
    ORDER BY i.dia_semana, i.hora, r.nome COLLATE NOCASE`);
  res.json({ rotinas, itens });
});

app.post('/api/remedios/rotinas', (req, res) => {
  const { nome } = req.body || {};
  if (!nome || !String(nome).trim()) return res.status(400).json({ erro: 'Nome da rotina é obrigatório.' });
  try {
    db.run('INSERT INTO rotinas_remedio (nome, criado_em) VALUES (?, ?)', [String(nome).trim(), db.nowIso()]);
    const id = db.lastId();
    db.logAuditoria('rotina', 'criar', `Rotina de remédios "${String(nome).trim()}" criada`);
    emitirDados('remedios', nomeAutor(req));
    res.json({ id });
  } catch (e) {
    if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ erro: 'Já existe uma rotina com esse nome.' });
    res.status(500).json({ erro: String(e.message || e) });
  }
});

app.put('/api/remedios/rotinas/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM rotinas_remedio WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Rotina não encontrada.' });
  const { nome } = req.body || {};
  if (!nome || !String(nome).trim()) return res.status(400).json({ erro: 'Nome da rotina é obrigatório.' });
  try {
    db.run('UPDATE rotinas_remedio SET nome = ? WHERE id = ?', [String(nome).trim(), id]);
  } catch (e) {
    if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ erro: 'Já existe uma rotina com esse nome.' });
    return res.status(500).json({ erro: String(e.message || e) });
  }
  db.logAuditoria('rotina', 'editar', `Rotina "${atual[0].nome}" renomeada para "${String(nome).trim()}"`);
  emitirDados('remedios', nomeAutor(req));
  res.json({ ok: true });
});

app.delete('/api/remedios/rotinas/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM rotinas_remedio WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Rotina não encontrada.' });
  db.run('DELETE FROM remedio_itens WHERE rotina_id = ?', [id]);
  db.run('DELETE FROM rotinas_remedio WHERE id = ?', [id]);
  db.logAuditoria('rotina', 'excluir', `Rotina de remédios "${atual[0].nome}" excluída (id ${id})`);
  emitirDados('remedios', nomeAutor(req));
  res.json({ ok: true });
});

/** POST /api/remedios/rotinas/:id/itens → { hora, remedio_id, dia_semana | todos_dias }. */
app.post('/api/remedios/rotinas/:id/itens', (req, res) => {
  const rotinaId = Number(req.params.id);
  const { hora, remedio_id, dia_semana, todos_dias } = req.body || {};
  if (!horaValida(hora)) return res.status(400).json({ erro: 'Hora inválida — use o formato HH:MM.' });
  if (!diaSemanaValido(dia_semana) && !todos_dias) return res.status(400).json({ erro: 'Dia da semana inválido (0=domingo … 6=sábado).' });
  const rotina = db.all('SELECT * FROM rotinas_remedio WHERE id = ?', [rotinaId]);
  if (!rotina.length) return res.status(404).json({ erro: 'Rotina não encontrada.' });
  const remedio = db.all('SELECT * FROM remedios WHERE id = ?', [Number(remedio_id)]);
  if (!remedio.length) return res.status(404).json({ erro: 'Remédio não encontrado.' });

  const dias = todos_dias ? [0, 1, 2, 3, 4, 5, 6] : [Number(dia_semana)];
  const existentes = new Set(db.all(
    'SELECT dia_semana FROM remedio_itens WHERE rotina_id = ? AND hora = ? AND remedio_id = ?',
    [rotinaId, hora, Number(remedio_id)]
  ).map(r => r.dia_semana));

  let adicionados = 0;
  for (const d of dias) {
    if (existentes.has(d)) continue;
    db.run('INSERT INTO remedio_itens (rotina_id, dia_semana, hora, remedio_id, criado_em) VALUES (?, ?, ?, ?, ?)',
      [rotinaId, d, hora, Number(remedio_id), db.nowIso()]);
    adicionados++;
  }
  db.logAuditoria('remedio', 'criar', `Horário ${hora} adicionado à rotina "${rotina[0].nome}": ${remedio[0].nome}${todos_dias ? ' (todos os dias)' : ` (dia ${dia_semana})`}`);
  if (adicionados) emitirDados('remedios', nomeAutor(req));
  res.json({ ok: true, adicionados, ignorados: dias.length - adicionados });
});

app.delete('/api/remedios/itens/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all(`
    SELECT i.*, r.nome AS rotina_nome, m.nome AS remedio_nome, i.hora
    FROM remedio_itens i
    JOIN rotinas_remedio r ON r.id = i.rotina_id
    JOIN remedios m ON m.id = i.remedio_id
    WHERE i.id = ?`, [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Horário não encontrado.' });
  db.run('DELETE FROM remedio_itens WHERE id = ?', [id]);
  db.logAuditoria('remedio', 'excluir', `Horário ${atual[0].hora} (${atual[0].remedio_nome}) removido da rotina "${atual[0].rotina_nome}"`);
  emitirDados('remedios', nomeAutor(req));
  res.json({ ok: true });
});

// ---------- Módulo Despesas: categorias personalizadas + lançamentos ----------
// O usuário cria as categorias de gasto que quiser (ex.: Moradia, Alimentação,
// Transporte); cada lançamento { valor, data, categoria_id, descricao, fixo }
// aponta para uma categoria. Excluir categoria remove os lançamentos dela
// (mesmo padrão dos remédios: FK CASCADE + DELETE explícito nas rotas).

function mesValido(m) {
  const s = String(m || '');
  if (!/^\d{4}-\d{2}$/.test(s)) return false;
  const mes = Number(s.slice(5, 7)); // mês precisa estar entre 01 e 12 (2026-13 não é mês)
  return mes >= 1 && mes <= 12;
}
function dataLancValida(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')); }
function corValida(c) { return /^#[0-9a-fA-F]{6}$/.test(String(c || '')); }

/** 'YYYY-MM' → 'YYYY-MM' do mês anterior. */
function mesAnteriorKey(mes) {
  const [ano, m] = String(mes).split('-').map(Number);
  const d = new Date(ano, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 'YYYY-MM' → 'DEZEMBRO DE 2026' (para títulos de exportação). */
function rotuloMesExport(mes) {
  const [ano, m] = String(mes).split('-').map(Number);
  const nomes = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  return `${String(nomes[m - 1]).toUpperCase()} DE ${ano}`;
}

/** GET /api/despesas/categorias → categorias (com nº de lançamentos). */
app.get('/api/despesas/categorias', (req, res) => {
  const rows = db.all(`
    SELECT c.*, (SELECT COUNT(*) FROM despesas_lancamentos l WHERE l.categoria_id = c.id) AS lancamentos
    FROM despesas_categorias c ORDER BY c.nome COLLATE NOCASE`);
  res.json(rows);
});

/** POST /api/despesas/categorias { nome, cor } → cria categoria. */
app.post('/api/despesas/categorias', (req, res) => {
  const { nome, cor } = req.body || {};
  if (!nome || !String(nome).trim()) return res.status(400).json({ erro: 'Nome da categoria é obrigatório.' });
  try {
    db.run('INSERT INTO despesas_categorias (nome, cor, criado_em) VALUES (?, ?, ?)',
      [String(nome).trim(), corValida(cor) ? cor : '#6366f1', db.nowIso()]);
    const id = db.lastId();
    db.logAuditoria('despesa', 'criar', `Categoria de despesa "${String(nome).trim()}" criada`);
    emitirDados('despesas', nomeAutor(req));
    res.json({ id });
  } catch (e) {
    if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ erro: 'Já existe uma categoria com esse nome.' });
    res.status(500).json({ erro: String(e.message || e) });
  }
});

/** PUT /api/despesas/categorias/:id { nome?, cor? } → renomeia/recolori. */
app.put('/api/despesas/categorias/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM despesas_categorias WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Categoria não encontrada.' });
  const antes = atual[0];
  const { nome, cor } = req.body || {};
  const novoNome = nome !== undefined ? String(nome).trim() : antes.nome;
  if (!novoNome) return res.status(400).json({ erro: 'Nome da categoria é obrigatório.' });
  const novaCor = cor !== undefined ? (corValida(cor) ? cor : antes.cor) : antes.cor;
  try {
    db.run('UPDATE despesas_categorias SET nome = ?, cor = ? WHERE id = ?', [novoNome, novaCor, id]);
    const partes = [];
    if (novoNome !== antes.nome) partes.push(`nome: "${antes.nome}" → "${novoNome}"`);
    if (novaCor !== antes.cor) partes.push(`cor: ${antes.cor} → ${novaCor}`);
    db.logAuditoria('despesa', 'editar', `Categoria ${partes.join('; ') || 'sem mudanças visíveis'}`);
    emitirDados('despesas', nomeAutor(req));
    res.json({ ok: true });
  } catch (e) {
    if (String(e.message || e).includes('UNIQUE')) return res.status(409).json({ erro: 'Já existe uma categoria com esse nome.' });
    res.status(500).json({ erro: String(e.message || e) });
  }
});

/** DELETE /api/despesas/categorias/:id → exclui categoria e seus lançamentos. */
app.delete('/api/despesas/categorias/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM despesas_categorias WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Categoria não encontrada.' });
  const nLanc = db.all('SELECT COUNT(*) AS n FROM despesas_lancamentos WHERE categoria_id = ?', [id])[0].n;
  db.run('DELETE FROM despesas_lancamentos WHERE categoria_id = ?', [id]);
  db.run('DELETE FROM despesas_categorias WHERE id = ?', [id]);
  db.logAuditoria('despesa', 'excluir', `Categoria "${atual[0].nome}" excluída (${nLanc} lançamento(s) removido(s))`);
  emitirDados('despesas', nomeAutor(req));
  res.json({ ok: true, lancamentos_removidos: nLanc });
});

/** GET /api/despesas?mes=YYYY-MM&categoria_id= → lançamentos (mais recentes primeiro). */
app.get('/api/despesas', (req, res) => {
  const { mes, categoria_id } = req.query;
  if (mes !== undefined && mes !== '' && !mesValido(mes)) return res.status(400).json({ erro: 'Mês inválido (use YYYY-MM).' });
  const cond = [];
  const params = [];
  if (mes) { cond.push('substr(l.data, 1, 7) = ?'); params.push(mes); }
  if (categoria_id) { cond.push('l.categoria_id = ?'); params.push(Number(categoria_id)); }
  const where = cond.length ? ` WHERE ${cond.join(' AND ')}` : '';
  const rows = db.all(`
    SELECT l.*, c.nome AS categoria_nome, c.cor AS categoria_cor
    FROM despesas_lancamentos l
    JOIN despesas_categorias c ON c.id = l.categoria_id${where}
    ORDER BY l.data DESC, l.id DESC`, params);
  res.json(rows);
});

/** GET /api/despesas/resumo?mes=YYYY-MM → totais do mês + comparação + por categoria. */
app.get('/api/despesas/resumo', (req, res) => {
  const { mes } = req.query;
  if (!mesValido(mes)) return res.status(400).json({ erro: 'Mês inválido (use YYYY-MM).' });
  const mesAnt = mesAnteriorKey(mes);
  const somaMes = (m) => db.all('SELECT COALESCE(SUM(valor), 0) AS s FROM despesas_lancamentos WHERE substr(data, 1, 7) = ?', [m])[0].s;
  const total = somaMes(mes);
  const totalAnterior = somaMes(mesAnt);
  const fixoTotal = db.all('SELECT COALESCE(SUM(valor), 0) AS s FROM despesas_lancamentos WHERE substr(data, 1, 7) = ? AND fixo = 1', [mes])[0].s;
  const porCategoria = db.all(`
    SELECT c.id, c.nome, c.cor, COUNT(l.id) AS qtd, COALESCE(SUM(l.valor), 0) AS total
    FROM despesas_categorias c
    LEFT JOIN despesas_lancamentos l ON l.categoria_id = c.id AND substr(l.data, 1, 7) = ?
    GROUP BY c.id, c.nome, c.cor
    ORDER BY total DESC, c.nome COLLATE NOCASE`, [mes]);
  res.json({
    mes,
    mes_anterior: mesAnt,
    total,
    total_anterior: totalAnterior,
    fixo_total: fixoTotal,
    variavel_total: total - fixoTotal,
    categorias: porCategoria.map(c => ({ ...c, pct: total > 0 ? (c.total / total) * 100 : 0 })),
  });
});

/** POST /api/despesas { valor, data, categoria_id, descricao, fixo } → novo lançamento. */
app.post('/api/despesas', (req, res) => {
  const { valor, data, categoria_id, descricao, fixo } = req.body || {};
  const v = Number(valor);
  if (!Number.isFinite(v) || v < 0) return res.status(400).json({ erro: 'Valor deve ser um número positivo.' });
  if (!dataLancValida(data)) return res.status(400).json({ erro: 'Data inválida (use YYYY-MM-DD).' });
  const cat = db.all('SELECT id, nome FROM despesas_categorias WHERE id = ?', [Number(categoria_id)]);
  if (!cat.length) return res.status(404).json({ erro: 'Categoria não encontrada.' });
  db.run('INSERT INTO despesas_lancamentos (valor, data, categoria_id, descricao, fixo, criado_em) VALUES (?, ?, ?, ?, ?, ?)',
    [v, data, cat[0].id, String(descricao || '').trim(), fixo ? 1 : 0, db.nowIso()]);
  const id = db.lastId();
  db.logAuditoria('despesa', 'criar', `Lançamento R$ ${v} em ${data} — categoria "${cat[0].nome}"${fixo ? ' (fixo)' : ''}${descricao ? ` — ${String(descricao).trim()}` : ''}`);
  emitirDados('despesas', nomeAutor(req));
  res.json({ id });
});

/** PUT /api/despesas/:id → atualiza um lançamento (parcial). */
app.put('/api/despesas/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM despesas_lancamentos WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
  const antes = atual[0];
  const { valor, data, categoria_id, descricao, fixo } = req.body || {};
  let novoValor = antes.valor, novaData = antes.data, novaCat = antes.categoria_id, novaDesc = antes.descricao, novoFixo = antes.fixo;
  if (valor !== undefined) {
    const v = Number(valor);
    if (!Number.isFinite(v) || v < 0) return res.status(400).json({ erro: 'Valor deve ser um número positivo.' });
    novoValor = v;
  }
  if (data !== undefined) {
    if (!dataLancValida(data)) return res.status(400).json({ erro: 'Data inválida (use YYYY-MM-DD).' });
    novaData = data;
  }
  if (categoria_id !== undefined) {
    const cat = db.all('SELECT id, nome FROM despesas_categorias WHERE id = ?', [Number(categoria_id)]);
    if (!cat.length) return res.status(404).json({ erro: 'Categoria não encontrada.' });
    novaCat = cat[0].id;
  }
  if (descricao !== undefined) novaDesc = String(descricao).trim();
  if (fixo !== undefined) novoFixo = fixo ? 1 : 0;
  db.run('UPDATE despesas_lancamentos SET valor = ?, data = ?, categoria_id = ?, descricao = ?, fixo = ? WHERE id = ?',
    [novoValor, novaData, novaCat, novaDesc, novoFixo, id]);
  const partes = [];
  if (novoValor !== antes.valor) partes.push(`valor: R$ ${antes.valor} → R$ ${novoValor}`);
  if (novaData !== antes.data) partes.push(`data: ${antes.data} → ${novaData}`);
  if (novaCat !== antes.categoria_id) partes.push('categoria alterada');
  if (novaDesc !== antes.descricao) partes.push(`descrição: "${antes.descricao}" → "${novaDesc}"`);
  if (novoFixo !== antes.fixo) partes.push(novoFixo ? 'marado como fixo' : 'marado como variável');
  db.logAuditoria('despesa', 'editar', `Lançamento de ${antes.data}: ${partes.join('; ') || 'sem mudanças visíveis'}`);
  emitirDados('despesas', nomeAutor(req));
  res.json({ ok: true });
});

/** DELETE /api/despesas/:id → remove um lançamento. */
app.delete('/api/despesas/:id', (req, res) => {
  const id = Number(req.params.id);
  const atual = db.all('SELECT * FROM despesas_lancamentos WHERE id = ?', [id]);
  if (!atual.length) return res.status(404).json({ erro: 'Lançamento não encontrado.' });
  db.run('DELETE FROM despesas_lancamentos WHERE id = ?', [id]);
  db.logAuditoria('despesa', 'excluir', `Lançamento R$ ${atual[0].valor} de ${atual[0].data} removido`);
  emitirDados('despesas', nomeAutor(req));
  res.json({ ok: true });
});

// ---------- Importador do grupo: modelo padrão + interpretação das respostas ----------
// As profissionais respondem no grupo seguindo o modelo; o texto é colado no site,
// interpretado aqui e aplicado: "vou pegar" vira pedido de folga (fila de aprovação),
// "disponho" fica registrado como disponibilidade (informativo, guia a escala).

const MESES_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const RE_CAMPO = /\b(folgo|folga|pego|pegar|tirar|n(?:a|ã)o[\s-]?posso|disponho|dispon[ií]vel|dispon[ií]veis|posso|trabalho)\b\s*:?\s*/gi;
const RE_DATA = /(?:dia\s*)?(\d{1,2})(?:\s*[/\-.]\s*(\d{1,2}))?(?:\s*[/\-.]\s*(\d{4}))?/g;

function normalizaNome(s) {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}

function diasDoMes(ano, mes1) { return new Date(ano, mes1, 0).getDate(); }

/** Casa o texto digitado com um profissional ativo (exato → primeiro nome → começa com → contém). */
function casaNomeProfissional(texto) {
  const n = normalizaNome(String(texto).replace(/[*_~`]/g, ''));
  if (!n) return null;
  const ativos = db.all('SELECT id, nome FROM profissionais WHERE ativo = 1 ORDER BY nome');
  for (const p of ativos) if (normalizaNome(p.nome) === n) return p;
  let m = ativos.find(p => normalizaNome(p.nome).split(' ')[0] === n);
  if (!m) m = ativos.find(p => normalizaNome(p.nome).startsWith(n));
  if (!m && n.length >= 3) m = ativos.find(p => normalizaNome(p.nome).includes(n));
  return m || null;
}

/** Sugere um nome parecido para a mensagem de erro. */
function sugestaoNome(texto) {
  const n = normalizaNome(texto);
  if (!n) return null;
  const ativos = db.all('SELECT nome FROM profissionais WHERE ativo = 1 ORDER BY nome');
  return ativos.map(p => p.nome).find(nom => {
    const nn = normalizaNome(nom);
    return nn.startsWith(n.slice(0, 3)) || nn.includes(n);
  }) || null;
}

/** Contexto de mês/ano para datas soltas (DD): cabeçalho do modelo, senão mês atual. */
function contextoMesHeader(linha) {
  const agora = new Date();
  let ano = agora.getFullYear();
  let mes = agora.getMonth() + 1;
  const mNome = MESES_PT.findIndex((m, i) => linha.toLowerCase().includes(m));
  if (mNome >= 0) mes = mNome + 1;
  const mAno = /(\d{4})/.exec(linha);
  if (mAno) ano = Number(mAno[1]);
  const mNum = /(?:^|[^\d])(\d{1,2})\/(\d{4})(?:[^\d]|$)/.exec(linha);
  if (mNum) { mes = Number(mNum[1]); ano = Number(mNum[2]); }
  return { ano, mes };
}

function linhaEHeader(texto) {
  const linhas = String(texto || '').split(/\r?\n/);
  let contexto = null;
  const out = [];
  for (let i = 0; i < linhas.length; i++) {
    const bruta = linhas[i].trim();
    if (!bruta) continue;
    // Cabeçalho do modelo (— Disponível: dezembro/2026 — ou semana 30/11 → 06/12 —).
    // Aceita com ou sem os travessões, desde que a linha comece com "Disponível".
    if (/^[—–\-]*\s*dispon[ií]vel/i.test(bruta)) { contexto = contextoMesHeader(bruta); continue; }
    out.push({ n: i + 1, texto: bruta, contexto });
  }
  return out;
}

/** Interpreta uma linha do grupo: nome + campos folgo/disponho + erros apontados. */
function interpretaLinha(linha) {
  const resultado = { linha: linha.n, nome: '', prof_id: null, folgo: [], disponho: [], efeitos: {}, erros: [] };
  const campos = [];
  let m;
  RE_CAMPO.lastIndex = 0;
  while ((m = RE_CAMPO.exec(linha.texto))) {
    campos.push({ chave: m[1].toLowerCase(), inicio: m.index, fim: RE_CAMPO.lastIndex });
  }
  if (!campos.length) {
    resultado.nome = linha.texto.trim().replace(/[:—–\-_*~`]+$/, '').trim();
    resultado.erros.push('nenhum campo reconhecido (use "folgo:" e/ou "disponho:")');
    return resultado;
  }
  // Nome: texto antes do primeiro campo, sem separadores/-espaços pendurados
  const nomeTexto = linha.texto.slice(0, campos[0].inicio).trim().replace(/[:—–\-_*~`]+$/, '').trim();
  const prof = casaNomeProfissional(nomeTexto);
  if (!prof) {
    const sug = sugestaoNome(nomeTexto);
    resultado.nome = nomeTexto || '(sem nome)';
    resultado.erros.push(sug ? `nome "${nomeTexto}" não encontrada — será que é ${sug}?` : `nome "${nomeTexto}" não encontrada no cadastro`);
    return resultado;
  }
  resultado.nome = prof.nome;
  resultado.prof_id = prof.id;

  const contexto = linha.contexto || contextoMesHeader('');
  for (let c = 0; c < campos.length; c++) {
    const fim = c + 1 < campos.length ? campos[c + 1].inicio : linha.texto.length;
    const trecho = linha.texto.slice(campos[c].fim, fim);
    const ehFolga = /^(folgo|folga|pego|pegar|tirar|n(?:a|ã)o[\s-]?posso)$/.test(campos[c].chave);
    const alvo = ehFolga ? resultado.folgo : resultado.disponho;
    let dm;
    RE_DATA.lastIndex = 0;
    while ((dm = RE_DATA.exec(trecho))) {
      const dd = Number(dm[1]);
      let mes = dm[2] ? Number(dm[2]) : contexto.mes;
      const ano = dm[3] ? Number(dm[3]) : contexto.ano;
      if (mes < 1 || mes > 12 || dd < 1 || dd > diasDoMes(ano, mes)) {
        resultado.erros.push(`data inválida: "${dm[0].trim()}" (linha ${linha.n})`);
        continue;
      }
      const iso = `${ano}-${String(mes).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      if (!alvo.includes(iso)) alvo.push(iso);
    }
  }
  // Contradição na mesma linha: mesmo dia como folga e disponível
  for (const d of resultado.folgo) {
    if (resultado.disponho.includes(d)) {
      resultado.erros.push(`o dia ${d} aparece como folga E disponível na mesma linha — decida um`);
    }
  }
  resultado.folgo.sort();
  resultado.disponho.sort();
  return resultado;
}

function hojeIsoServer() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Efeito de cada intenção contra o estado atual do banco (para o preview). */
function efeitosDaLinha(linha) {
  const efeitos = {};
  for (const iso of linha.folgo) {
    const pend = db.all("SELECT id FROM solicitacoes WHERE prof_id = ? AND data = ? AND tipo = 'folga' AND status = 'pendente'", [linha.prof_id, iso]);
    const ativa = db.all('SELECT id FROM folgas WHERE prof_id = ? AND data = ?', [linha.prof_id, iso]);
    efeitos['folga:' + iso] = ativa.length ? 'já-cadastrada' : pend.length ? 'já-pendente' : 'novo-pedido';
  }
  for (const iso of linha.disponho) {
    const pend = db.all("SELECT id FROM solicitacoes WHERE prof_id = ? AND data = ? AND tipo = 'folga' AND status = 'pendente'", [linha.prof_id, iso]);
    const ativa = db.all('SELECT id FROM folgas WHERE prof_id = ? AND data = ?', [linha.prof_id, iso]);
    efeitos['disp:' + iso] = pend.length ? 'cancela-pendente' : ativa.length ? 'cancela-folga-ativa' : 'nova-disponibilidade';
  }
  linha.efeitos = efeitos;
  return linha;
}

function interpretaTexto(texto) {
  const linhas = linhaEHeader(texto).map(l => efeitosDaLinha(interpretaLinha(l)));
  return linhas;
}

/** GET /api/importar/modelo?escopo=semana|mes&ref=YYYY-MM-DD → texto do modelo pro grupo. */
app.get('/api/importar/modelo', (req, res) => {
  const escopo = req.query.escopo === 'mes' ? 'mes' : 'semana';
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(req.query.ref || '') ? req.query.ref : hojeIsoServer();
  const ativos = db.all('SELECT nome FROM profissionais WHERE ativo = 1 ORDER BY nome');
  let cab;
  if (escopo === 'semana') {
    const seg = mondayOfLocal(ref);
    const dom = addDaysLocal(fmtData(seg), 6);
    cab = `— Disponível: semana ${fmtData(seg).slice(8, 10)}/${fmtData(seg).slice(5, 7)} → ${fmtData(dom).slice(8, 10)}/${fmtData(dom).slice(5, 7)} —`;
  } else {
    const d = new Date(ref + 'T12:00:00');
    cab = `— Disponível: ${MESES_PT[d.getMonth()]}/${d.getFullYear()} —`;
  }
  const corpo = ativos.map(p => `${p.nome} — folgo: __ · disponho: __`).join('\n');
  res.json({ texto: `${cab}\n${corpo}` });
});

/** POST /api/importar { texto } → preview interpretado (sem aplicar). */
app.post('/api/importar', (req, res) => {
  const { texto } = req.body || {};
  if (!texto || !String(texto).trim()) return res.status(400).json({ erro: 'Cole o texto do grupo primeiro.' });
  res.json({ linhas: interpretaTexto(texto) });
});

/** POST /api/importar/aplicar { texto } → aplica o que é válido. */
app.post('/api/importar/aplicar', (req, res) => {
  const { texto } = req.body || {};
  if (!texto || !String(texto).trim()) return res.status(400).json({ erro: 'Cole o texto do grupo primeiro.' });
  const linhas = interpretaTexto(texto);
  const resumo = { pedidos: 0, disponiveis: 0, canceladas: 0, ignoradas: 0 };
  for (const linha of linhas) {
    if (!linha.prof_id) { resumo.ignoradas++; continue; }
    for (const iso of linha.folgo) {
      const e = linha.efeitos['folga:' + iso];
      if (e === 'novo-pedido') {
        db.run("INSERT INTO solicitacoes (prof_id, data, tipo, status, criado_em) VALUES (?, ?, 'folga', 'pendente', ?)", [linha.prof_id, iso, db.nowIso()]);
        resumo.pedidos++;
      } else resumo.ignoradas++;
    }
    for (const iso of linha.disponho) {
      const e = linha.efeitos['disp:' + iso];
      if (e === 'cancela-pendente') {
        db.run("UPDATE solicitacoes SET status = 'recusada', resolvida_em = ?, resolvida_por = ? WHERE prof_id = ? AND data = ? AND tipo = 'folga' AND status = 'pendente'", [db.nowIso(), 'importador: disponibilidade declarada', linha.prof_id, iso]);
        resumo.canceladas++;
      } else if (e === 'cancela-folga-ativa') {
        db.run('DELETE FROM folgas WHERE prof_id = ? AND data = ?', [linha.prof_id, iso]);
        resumo.canceladas++;
      }
      // "disponho" é sempre registrado como disponibilidade (com dedupe), mesmo ao cancelar folga
      const ja = db.all("SELECT id FROM solicitacoes WHERE prof_id = ? AND data = ? AND tipo = 'disponivel' AND status = 'registrada'", [linha.prof_id, iso]);
      if (!ja.length) {
        db.run("INSERT INTO solicitacoes (prof_id, data, tipo, status, criado_em) VALUES (?, ?, 'disponivel', 'registrada', ?)", [linha.prof_id, iso, db.nowIso()]);
        resumo.disponiveis++;
      }
    }
  }
  db.logAuditoria('sistema', 'importar', `Importador do grupo aplicado por ${nomeAutor(req)}: ${resumo.pedidos} pedido(s) de folga, ${resumo.disponiveis} disponibilidade(s), ${resumo.canceladas} cancelamento(s)`);
  emitirDados('solicitacoes', nomeAutor(req));
  resumo.canceladas > 0 && emitirDados('folgas', nomeAutor(req));
  res.json(resumo);
});

/** GET /api/solicitacoes[?status=pendente] → fila de pedidos de folga (com nome). */
app.get('/api/solicitacoes', (req, res) => {
  const sql = `SELECT s.id, s.prof_id, p.nome, s.data, s.tipo, s.status, s.criado_em, s.resolvida_por
               FROM solicitacoes s JOIN profissionais p ON p.id = s.prof_id`;
  const rows = req.query.status
    ? db.all(`${sql} WHERE s.status = ? ORDER BY s.data`, [String(req.query.status)])
    : db.all(`${sql} ORDER BY s.status = 'pendente' DESC, s.data`);
  res.json(rows);
});

/** POST /api/solicitacoes/:id/aprovar → vira folga de verdade (e limpa célula escalada). */
app.post('/api/solicitacoes/:id/aprovar', soAdmin, (req, res) => {
  const row = db.all('SELECT id, prof_id, data, status FROM solicitacoes WHERE id = ?', [Number(req.params.id)]);
  if (!row.length) return res.status(404).json({ erro: 'Solicitação não encontrada.' });
  if (row[0].status !== 'pendente') return res.status(409).json({ erro: 'Esta solicitação não está mais pendente.' });
  db.run("UPDATE solicitacoes SET status = 'aprovada', resolvida_em = ?, resolvida_por = ? WHERE id = ?", [db.nowIso(), nomeAutor(req), row[0].id]);
  db.run('INSERT OR IGNORE INTO folgas (prof_id, data, criado_em) VALUES (?, ?, ?)', [row[0].prof_id, row[0].data, db.nowIso()]);
  // Se a profissional estava escalada nesse dia, tira a célula (preenche o espaço via Balancear)
  db.run('UPDATE escala SET prof_t1 = NULL WHERE data = ? AND prof_t1 = ?', [row[0].data, row[0].prof_id]);
  db.run('UPDATE escala SET prof_t2 = NULL WHERE data = ? AND prof_t2 = ?', [row[0].data, row[0].prof_id]);
  const p = db.all('SELECT nome FROM profissionais WHERE id = ?', [row[0].prof_id]);
  db.logAuditoria('profissional', 'editar', `Folga aprovada via importador: ${p[0] ? p[0].nome : row[0].prof_id}, ${row[0].data} (por ${nomeAutor(req)})`);
  emitirDados('folgas', nomeAutor(req));
  emitirDados('solicitacoes', nomeAutor(req));
  emitirDados('escala', nomeAutor(req)); // a célula escalada (se houvesse) foi limpa
  res.json({ ok: true });
});

/** POST /api/solicitacoes/:id/rejeitar → recusa o pedido. */
app.post('/api/solicitacoes/:id/rejeitar', soAdmin, (req, res) => {
  const row = db.all('SELECT id, status FROM solicitacoes WHERE id = ?', [Number(req.params.id)]);
  if (!row.length) return res.status(404).json({ erro: 'Solicitação não encontrada.' });
  if (row[0].status !== 'pendente') return res.status(409).json({ erro: 'Esta solicitação não está mais pendente.' });
  db.run("UPDATE solicitacoes SET status = 'recusada', resolvida_em = ?, resolvida_por = ? WHERE id = ?", [db.nowIso(), nomeAutor(req), row[0].id]);
  db.logAuditoria('sistema', 'solicitacao', `Pedido de folga recusado por ${nomeAutor(req)} (id ${row[0].id})`);
  emitirDados('solicitacoes', nomeAutor(req));
  res.json({ ok: true });
});

// ---------- Escala ----------

/**
 * GET /api/escala?semana=YYYY-MM-DD  → escala da semana inteira (segunda a domingo).
 * GET /api/escala/dia/:data          → quem trabalha em um dia específico.
 * POST /api/escala                   → { data, prof_t1, prof_t2 }  (null limpa o turno)
 */
app.get('/api/escala', (req, res) => {
  const ref = req.query.semana;
  if (!ref || !/^\d{4}-\d{2}-\d{2}$/.test(ref)) return res.status(400).json({ erro: 'Parâmetro semana=YYYY-MM-DD obrigatório.' });
  const base = new Date(ref + 'T00:00:00');
  const dow = base.getDay(); // 0=dom
  const seg = new Date(base);
  seg.setDate(base.getDate() - ((dow + 6) % 7)); // volta para a segunda
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(seg);
    d.setDate(seg.getDate() + i);
    const ds = fmtData(d);
    const row = db.all(
      `SELECT e.*, p1.nome AS nome_t1, p2.nome AS nome_t2
       FROM escala e
       LEFT JOIN profissionais p1 ON p1.id = e.prof_t1
       LEFT JOIN profissionais p2 ON p2.id = e.prof_t2
       WHERE e.data = ?`,
      [ds]
    );
    dias.push({ data: ds, prof_t1: row[0] ? row[0].prof_t1 : null, nome_t1: row[0] ? row[0].nome_t1 : null, prof_t2: row[0] ? row[0].prof_t2 : null, nome_t2: row[0] ? row[0].nome_t2 : null });
  }
  res.json({ segunda: fmtData(seg), dias });
});

/**
 * GET /api/escala/mes/YYYY-MM → escala de todos os dias do mês (visão mensal da aba Escala).
 */
app.get('/api/escala/mes/:chave', (req, res) => {
  const m = /^(\d{4})-(\d{2})$/.exec(req.params.chave || '');
  if (!m) return res.status(400).json({ erro: 'Parâmetro deve ser YYYY-MM.' });
  const ano = Number(m[1]);
  const mes = Number(m[2]) - 1;
  if (mes < 0 || mes > 11) return res.status(400).json({ erro: 'Mês inválido.' });
  const qtdDias = new Date(ano, mes + 1, 0).getDate();
  const dias = [];
  for (let i = 0; i < qtdDias; i++) {
    const ds = fmtData(new Date(ano, mes, 1 + i));
    const row = db.all(
      `SELECT e.prof_t1, p1.nome AS nome_t1, e.prof_t2, p2.nome AS nome_t2
       FROM escala e
       LEFT JOIN profissionais p1 ON p1.id = e.prof_t1
       LEFT JOIN profissionais p2 ON p2.id = e.prof_t2
       WHERE e.data = ?`,
      [ds]
    );
    dias.push({
      data: ds,
      prof_t1: row[0] ? row[0].prof_t1 : null,
      nome_t1: row[0] ? row[0].nome_t1 : null,
      prof_t2: row[0] ? row[0].prof_t2 : null,
      nome_t2: row[0] ? row[0].nome_t2 : null,
    });
  }
  res.json({ mes: m[0], dias });
});

app.get('/api/escala/dia/:data', (req, res) => {
  const data = req.params.data;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ erro: 'Data inválida.' });
  const row = db.all(
    `SELECT e.*, p1.nome AS nome_t1, p2.nome AS nome_t2
     FROM escala e
     LEFT JOIN profissionais p1 ON p1.id = e.prof_t1
     LEFT JOIN profissionais p2 ON p2.id = e.prof_t2
     WHERE e.data = ?`,
    [data]
  );
  res.json(row[0] || { data, prof_t1: null, prof_t2: null });
});

/**
 * GET /api/escala/periodos → meses (YYYY-MM) e semanas (segunda-feira ISO)
 * que têm dados de escala, para alimentar o pop-up de exportação.
 * Inclui sempre o mês e a semana atuais, mesmo sem dados.
 */
app.get('/api/escala/periodos', (req, res) => {
  const rows = db.all('SELECT DISTINCT data FROM escala');
  const meses = new Set();
  const semanas = new Set();
  for (const r of rows) {
    meses.add(String(r.data).slice(0, 7));
    semanas.add(fmtData(mondayOfLocal(String(r.data))));
  }
  const agora = new Date();
  meses.add(`${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`);
  semanas.add(mondayIso());
  res.json({
    meses: [...meses].sort().reverse(),      // mais recente primeiro
    semanas: [...semanas].sort().reverse(), // mais recente primeiro
  });
});

app.post('/api/escala', (req, res) => {
  const { data, prof_t1, prof_t2 } = req.body || {};
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ erro: 'Data inválida.' });
  // Semanas que já passaram ficam somente leitura (preserva o histórico).
  if (data < mondayIso()) return res.status(403).json({ erro: 'Período encerrado: a escala de semanas passadas não pode mais ser editada.' });
  const existente = db.all('SELECT * FROM escala WHERE data = ?', [data]);
  // Distingue campo ausente (manter valor atual) de null explícito (limpar célula).
  const manter = (novo, atual) => (novo === undefined ? atual : (novo === null ? null : Number(novo)));
  if (existente.length) {
    const antes = existente[0];
    const p1 = manter(prof_t1, antes.prof_t1);
    const p2 = manter(prof_t2, antes.prof_t2);
    db.run('UPDATE escala SET prof_t1 = ?, prof_t2 = ?, atualizado_em = ? WHERE data = ?', [p1, p2, db.nowIso(), data]);
    db.logAuditoria('escala', 'editar', `Escala ${data}: T1 ${antes.prof_t1 || 'vazio'} → ${p1 || 'vazio'}, T2 ${antes.prof_t2 || 'vazio'} → ${p2 || 'vazio'}`);
  } else {
    const p1 = prof_t1 === undefined ? null : (prof_t1 === null ? null : Number(prof_t1));
    const p2 = prof_t2 === undefined ? null : (prof_t2 === null ? null : Number(prof_t2));
    db.run('INSERT INTO escala (data, prof_t1, prof_t2, atualizado_em) VALUES (?, ?, ?, ?)', [data, p1, p2, db.nowIso()]);
    db.logAuditoria('escala', 'criar', `Escala ${data} definida: T1=${p1 || 'vazio'}, T2=${p2 || 'vazio'}`);
  }
  emitirDados('escala', nomeAutor(req));
  res.json({ ok: true });
});

/** Copia a escala de uma semana para a seguinte (7 POSTs em transação lógica). */
app.post('/api/escala/copiar-semana', (req, res) => {
  const { origem, destino } = req.body || {};
  if (!origem || !destino) return res.status(400).json({ erro: 'Informe origem e destino (YYYY-MM-DD de uma segunda-feira de cada semana).' });
  const baseO = new Date(origem + 'T00:00:00');
  const dow = baseO.getDay();
  const segO = new Date(baseO);
  segO.setDate(baseO.getDate() - ((dow + 6) % 7));
  const baseD = new Date(destino + 'T00:00:00');
  const segD = new Date(baseD);
  segD.setDate(baseD.getDate() - ((baseD.getDay() + 6) % 7));
  // Semanas que já passaram ficam somente leitura (preserva o histórico).
  if (fmtData(segD) < mondayIso()) return res.status(403).json({ erro: 'Período encerrado: não é possível editar a escala de semanas passadas.' });
  let copiado = 0;
  for (let i = 0; i < 7; i++) {
    const dO = new Date(segO); dO.setDate(segO.getDate() + i);
    const dD = new Date(segD); dD.setDate(segD.getDate() + i);
    const row = db.all('SELECT prof_t1, prof_t2 FROM escala WHERE data = ?', [fmtData(dO)]);
    const p1 = row[0] ? row[0].prof_t1 : null;
    const p2 = row[0] ? row[0].prof_t2 : null;
    const existe = db.all('SELECT id FROM escala WHERE data = ?', [fmtData(dD)]);
    if (existe.length) {
      db.run('UPDATE escala SET prof_t1 = ?, prof_t2 = ?, atualizado_em = ? WHERE data = ?', [p1, p2, db.nowIso(), fmtData(dD)]);
    } else {
      db.run('INSERT INTO escala (data, prof_t1, prof_t2, atualizado_em) VALUES (?, ?, ?, ?)', [fmtData(dD), p1, p2, db.nowIso()]);
    }
    copiado++;
  }
  db.save();
  db.logAuditoria('escala', 'editar', `Semana copiada: ${fmtData(segO)} → ${fmtData(segD)} (${copiado} dias)`);
  emitirDados('escala', nomeAutor(req));
  res.json({ ok: true, copiado });
});

// ---------- Pagamentos / Finanças ----------

/** GET /api/pagamentos?semana=YYYY-MM-DD → pagamentos de uma semana. */
app.get('/api/pagamentos', (req, res) => {
  const semana = req.query.semana;
  if (semana && !/^\d{4}-\d{2}-\d{2}$/.test(semana)) return res.status(400).json({ erro: 'semana inválida.' });
  const rows = semana
    ? db.all(
        `SELECT g.*, p.nome FROM pagamentos g JOIN profissionais p ON p.id = g.profissional_id
         WHERE g.semana_ref = ? ORDER BY p.nome COLLATE NOCASE`,
        [semana]
      )
    : db.all(
        `SELECT g.*, p.nome FROM pagamentos g JOIN profissionais p ON p.id = g.profissional_id
         ORDER BY g.pago_em DESC, p.nome COLLATE NOCASE`
      );
  res.json(rows);
});

/** POST /api/pagamentos → registra pagamento de um profissional numa semana. */
app.post('/api/pagamentos', (req, res) => {
  const { profissional_id, semana_ref, valor, pago_em, obs } = req.body || {};
  if (!profissional_id || !semana_ref) return res.status(400).json({ erro: 'profissional_id e semana_ref são obrigatórios.' });
  db.run(
    'INSERT INTO pagamentos (profissional_id, valor, pago_em, semana_ref, obs, registrado_em) VALUES (?, ?, ?, ?, ?, ?)',
    [Number(profissional_id), Number(valor) || 0, pago_em || fmtData(new Date()), semana_ref, String(obs || ''), db.nowIso()]
  );
  const p = db.all('SELECT nome FROM profissionais WHERE id = ?', [Number(profissional_id)])[0];
  db.logAuditoria('pagamento', 'pagar', `${p ? p.nome : 'id ' + profissional_id}: R$${Number(valor) || 0} (semana ${semana_ref}${obs ? ', obs: ' + obs : ''})`);
  emitirDados('pagamentos', nomeAutor(req));
  res.json({ ok: true });
});

/** DELETE /api/pagamentos/:id → estorna pagamento. */
app.delete('/api/pagamentos/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = db.all(
    `SELECT g.*, p.nome FROM pagamentos g JOIN profissionais p ON p.id = g.profissional_id WHERE g.id = ?`,
    [id]
  );
  if (!row.length) return res.status(404).json({ erro: 'Pagamento não encontrado.' });
  db.run('DELETE FROM pagamentos WHERE id = ?', [id]);
  db.logAuditoria('pagamento', 'estornar', `Estornado pagamento #${id}: ${row[0].nome}, R$${row[0].valor}, semana ${row[0].semana_ref}`);
  emitirDados('pagamentos', nomeAutor(req));
  res.json({ ok: true });
});

/** GET /api/financeiro?semana=YYYY-MM-DD → quanto deve para cada profissional naquela semana. */
app.get('/api/financeiro', (req, res) => {
  const semana = req.query.semana;
  if (!semana || !/^\d{4}-\d{2}-\d{2}$/.test(semana)) return res.status(400).json({ erro: 'semana=YYYY-MM-DD obrigatório.' });
  const base = new Date(semana + 'T00:00:00');
  const seg = new Date(base);
  seg.setDate(base.getDate() - ((base.getDay() + 6) % 7));
  const dom = new Date(seg);
  dom.setDate(seg.getDate() + 6);
  const segStr = fmtData(seg);
  const domStr = fmtData(dom);

  // Turnos por profissional na semana.
  const turnos = db.all(
    `SELECT prof_id, COUNT(*) AS qtd FROM (
       SELECT prof_t1 AS prof_id FROM escala WHERE data BETWEEN ? AND ? AND prof_t1 IS NOT NULL
       UNION ALL
       SELECT prof_t2 AS prof_id FROM escala WHERE data BETWEEN ? AND ? AND prof_t2 IS NOT NULL
     ) GROUP BY prof_id`,
    [segStr, domStr, segStr, domStr]
  );
  const profs = db.all('SELECT * FROM profissionais WHERE ativo = 1 ORDER BY nome COLLATE NOCASE');
  const pag = db.all('SELECT profissional_id, COALESCE(SUM(valor),0) AS total FROM pagamentos WHERE semana_ref = ? GROUP BY profissional_id', [segStr]);
  const pagMap = Object.fromEntries(pag.map((p) => [p.profissional_id, p.total]));
  const turnoMap = Object.fromEntries(turnos.map((t) => [t.prof_id, t.qtd]));

  const resultado = profs.map((p) => {
    const qtd = turnoMap[p.id] || 0;
    const deve = 0; // cálculo no frontend: qtd × salário conforme turno
    const pago = pagMap[p.id] || 0;
    return { ...p, turnos: qtd, pago };
  });
  db.save();
  res.json({ semana_ref: segStr, domingo: domStr, profissionais: resultado });
});

/**
 * GET /api/pendencias → profissionais com pagamento em aberto de semanas JÁ ENCERRADAS.
 * Semana encerrada = segunda-feira da semana < segunda-feira da semana atual.
 */
app.get('/api/pendencias', (req, res) => {
  const segAtualIso = mondayIso();
  const profs = db.all('SELECT id, nome, salario_t1, salario_t2, ativo FROM profissionais');
  const porId = Object.fromEntries(profs.map(p => [p.id, p]));
  const pagas = db.all('SELECT profissional_id, semana_ref, SUM(valor) AS total FROM pagamentos GROUP BY profissional_id, semana_ref');
  const pagoMap = Object.fromEntries(pagas.map(g => [`${g.profissional_id}|${g.semana_ref}`, g.total]));
  const escala = db.all('SELECT data, prof_t1, prof_t2 FROM escala');

  // Acumula turnos T1/T2 por profissional em cada semana encerrada
  const acc = new Map(); // pid -> Map(semana_ref -> {t1, t2, deve})
  for (const e of escala) {
    const semana = fmtData(mondayOfLocal(e.data));
    if (semana >= segAtualIso) continue; // semana atual ainda não encerrou
    for (const campo of ['prof_t1', 'prof_t2']) {
      const pid = e[campo];
      if (!pid) continue;
      const p = porId[pid];
      if (!p) continue;
      if (!acc.has(pid)) acc.set(pid, new Map());
      const d = acc.get(pid).get(semana) || { t1: 0, t2: 0, deve: 0 };
      if (campo === 'prof_t1') { d.t1++; d.deve += p.salario_t1 || 0; } else { d.t2++; d.deve += p.salario_t2 || 0; }
      acc.get(pid).set(semana, d);
    }
  }

  const pendencias = [];
  for (const [pid, semanas] of acc) {
    const p = porId[pid];
    for (const [semana_ref, d] of semanas) {
      const pago = pagoMap[`${pid}|${semana_ref}`] || 0;
      const faltam = Math.max(0, d.deve - pago);
      if (faltam > 0) {
        pendencias.push({
          profissional_id: pid,
          nome: p ? p.nome : `#${pid}`,
          ativo: p ? p.ativo : 0,
          semana_ref,
          qtd_t1: d.t1,
          qtd_t2: d.t2,
          deve: d.deve,
          pago,
          faltam,
        });
      }
    }
  }
  pendencias.sort((a, b) => a.semana_ref.localeCompare(b.semana_ref) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  res.json({ semana_atual: segAtualIso, pendencias });
});

/** POST /api/admin/limpar → apaga TODOS os dados (profissionais, escala, pagamentos, resumos, auditoria). */
app.post('/api/admin/limpar', (req, res) => {
  db.run('DELETE FROM pagamentos');
  db.run('DELETE FROM escala');
  db.run('DELETE FROM folgas');
  // Resumos/anexos/obs caem em cascata ao apagar os profissionais (FK ON DELETE CASCADE),
  // mas apagamos primeiro para também remover os arquivos de disco.
  const anexos = db.all('SELECT caminho FROM resumos_anexos');
  db.run('DELETE FROM resumos_anexos');
  db.run('DELETE FROM resumos');
  db.run('DELETE FROM turno_obs_admin');
  db.run('DELETE FROM profissionais');
  db.run('UPDATE contas SET profissional_id = NULL'); // vínculos órfãos são desfeitos
  db.run('DELETE FROM remedio_itens');
  db.run('DELETE FROM rotinas_remedio');
  db.run('DELETE FROM remedios');
  db.run('DELETE FROM despesas_lancamentos');
  db.run('DELETE FROM despesas_categorias');
  db.run('DELETE FROM auditoria');
  db.run(`DELETE FROM sqlite_sequence WHERE name IN ('profissionais', 'escala', 'pagamentos', 'auditoria', 'folgas', 'remedios', 'rotinas_remedio', 'remedio_itens', 'despesas_categorias', 'despesas_lancamentos', 'resumos', 'resumos_anexos')`);
  for (const a of anexos) removerArquivo(a.caminho);
  db.save();
  db.logAuditoria('sistema', 'limpar', 'Banco de dados limpo a pedido do usuário (todas as tabelas zeradas)');
  emitirDados('sistema', nomeAutor(req));
  res.json({ ok: true });
});

// ---------- Resumo do turno (escrita só pela profissional; admin é somente leitura) ----------
// A conta de acesso vinculada a um cadastro de profissional (contas.profissional_id)
// escreve o resumo dos próprios turnos. O admin só lê, marca como lido e deixa
// observações internas (turno_obs_admin), invisíveis para a profissional.

const UPLOADS_DIR = process.env.SC_UPLOADS_PATH || path.join(__dirname, 'uploads');
const RESUMOS_DIR = path.join(UPLOADS_DIR, 'resumos');
fs.mkdirSync(RESUMOS_DIR, { recursive: true });

const uploadAnexos = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, RESUMOS_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 200 * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => {
    const ehMidia = /^(image|video)\//.test(file.mimetype || '') ||
      /\.(jpe?g|png|webp|gif|mp4|webm|mov|3gp)$/i.test(file.originalname || '');
    if (ehMidia) cb(null, true);
    else cb(new Error('Só são aceitos arquivos de imagem ou vídeo.'));
  },
}).array('anexos', 10);

function anexosErro(err, res) {
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ erro: 'Arquivo passa do limite de 200 MB.' });
  if (err && err.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ erro: 'Máximo de 10 arquivos por envio.' });
  return res.status(400).json({ erro: (err && err.message) || 'Erro ao enviar os anexos.' });
}

function tipoDoAnexo(file) {
  if (/^video\//.test(file.mimetype || '')) return 'video';
  return /\.(mp4|webm|mov|3gp)$/i.test(file.originalname || '') ? 'video' : 'imagem';
}

function salvarArquivosAnexo(files, resumoId) {
  for (const f of files || []) {
    db.run(
      'INSERT INTO resumos_anexos (resumo_id, nome_original, tipo, caminho, mime, tamanho, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [resumoId, f.originalname, tipoDoAnexo(f), f.path, f.mimetype || '', f.size || 0, db.nowIso()]
    );
  }
}

function removerArquivo(caminho) {
  try { fs.unlinkSync(caminho); } catch { /* arquivo pode já ter sumido */ }
}

function anexosDoResumo(resumoId) {
  return db.all('SELECT id, nome_original, tipo, mime, tamanho FROM resumos_anexos WHERE resumo_id = ? ORDER BY id', [resumoId])
    .map((a) => ({ ...a, url: `/api/resumos/anexos/${a.id}/arquivo` }));
}

function resumoCompletos(rows) {
  return rows.map((r) => ({ ...r, anexos: anexosDoResumo(r.id) }));
}

/** Conta profissional? Só ela escreve resumos — e sempre dos próprios turnos. */
function donoDoResumo(req, res) {
  const usuario = usuarioDaReq(req);
  if (usuario.papel === 'admin') {
    res.status(403).json({ erro: 'Somente leitura: o admin não escreve resumos de turno.' });
    return null;
  }
  if (!usuario.profissional_id) {
    res.status(400).json({ erro: 'Sua conta não está vinculada a um cadastro de profissional.' });
    return null;
  }
  return usuario;
}

/** GET /api/resumos/meus-turnos?prof_id= → turnos já começados da pessoa (últimos 6 meses). */
app.get('/api/resumos/meus-turnos', (req, res) => {
  const usuario = usuarioDaReq(req);
  const ehAdmin = usuario.papel === 'admin';
  let profId = Number(req.query.prof_id);
  if (!ehAdmin) profId = usuario.profissional_id; // profissional só enxerga os próprios turnos
  if (!profId || !db.all('SELECT id FROM profissionais WHERE id = ?', [profId]).length) {
    return res.status(400).json({ erro: 'Profissional inválido.' });
  }
  const hoje = fmtData(new Date());
  const agora = Date.now();
  const seisMesesAtras = fmtData(new Date(agora - 183 * 24 * 3600 * 1000));
  const linhas = db.all('SELECT data, prof_t1, prof_t2 FROM escala WHERE data >= ? ORDER BY data DESC', [seisMesesAtras]);
  const resumosPorChave = new Map(
    db.all('SELECT id, data, turno, titulo, atualizado_em, lido_em FROM resumos WHERE prof_id = ?', [profId])
      .map((r) => [`${r.data}|${r.turno}`, r])
  );
  const obsPorChave = new Map();
  if (ehAdmin) {
    for (const o of db.all('SELECT data, turno, texto, por, em FROM turno_obs_admin WHERE prof_id = ?', [profId])) {
      obsPorChave.set(`${o.data}|${o.turno}`, o);
    }
  }
  const turnos = [];
  for (const linha of linhas) {
    for (const turno of [1, 2]) {
      const profDoTurno = turno === 1 ? linha.prof_t1 : linha.prof_t2;
      if (profDoTurno !== profId) continue;
      // O turno "já aconteceu/está acontecendo" a partir do início: T1 às 7h, T2 às 19h.
      const inicio = new Date(`${linha.data}T${turno === 1 ? '07:00:00' : '19:00:00'}`).getTime();
      if (inicio > agora) continue;
      const r = resumosPorChave.get(`${linha.data}|${turno}`);
      const o = obsPorChave.get(`${linha.data}|${turno}`);
      const t = {
        data: linha.data,
        turno,
        horario: turno === 1 ? '7h–19h' : '19h–7h',
        ehHoje: linha.data === hoje,
        ehAtual: agora < inicio + 12 * 3600 * 1000,
        nao_lido: !!(r && (!r.lido_em || r.atualizado_em > r.lido_em)),
        resumo_id: r ? r.id : null,
        resumo_titulo: r ? (r.titulo || '') : null,
      };
      if (ehAdmin && o) {
        t.obs_admin = o.texto;
        t.obs_admin_por = o.por;
        t.obs_admin_em = o.em;
      }
      turnos.push(t);
    }
  }
  res.json({ hoje, turnos });
});

/** GET /api/resumos?prof_id= → histórico de resumos da pessoa (mais recentes primeiro). */
app.get('/api/resumos', (req, res) => {
  const usuario = usuarioDaReq(req);
  let profId = Number(req.query.prof_id);
  if (usuario.papel !== 'admin') profId = usuario.profissional_id;
  if (!profId || !db.all('SELECT id FROM profissionais WHERE id = ?', [profId]).length) {
    return res.status(400).json({ erro: 'Profissional inválido.' });
  }
  const rows = db.all(
    'SELECT id, prof_id, data, turno, titulo, texto, criado_em, atualizado_em, lido_em, lido_por FROM resumos WHERE prof_id = ? ORDER BY data DESC, turno DESC',
    [profId]
  );
  res.json(rows.map((r) => ({ ...r, nao_lido: !r.lido_em || r.atualizado_em > r.lido_em, anexos: anexosDoResumo(r.id) })));
});

/** POST /api/resumos (multipart: data, turno, prof_id, titulo, texto, anexos[]) → cria o resumo do turno. */
app.post('/api/resumos', (req, res) => {
  const usuario = donoDoResumo(req, res);
  if (!usuario) return;
  uploadAnexos(req, res, (err) => {
    if (err) {
      for (const f of req.files || []) removerArquivo(f.path);
      return anexosErro(err, res);
    }
    try {
      const body = req.body || {};
      const data = String(body.data || '');
      const turno = Number(body.turno);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ erro: 'Data inválida (use YYYY-MM-DD).' });
      if (![1, 2].includes(turno)) return res.status(400).json({ erro: 'Turno inválido (1 ou 2).' });
      const profId = usuario.profissional_id; // sempre o próprio — o prof_id do corpo não vale
      if (db.all('SELECT id FROM resumos WHERE prof_id = ? AND data = ? AND turno = ?', [profId, data, turno]).length) {
        return res.status(409).json({ erro: 'Já existe resumo para esse turno — edite o existente.' });
      }
      const agora = db.nowIso();
      db.run(
        'INSERT INTO resumos (prof_id, data, turno, titulo, texto, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [profId, data, turno, String(body.titulo || '').slice(0, 200), String(body.texto || '').slice(0, 20000), agora, agora]
      );
      const id = db.lastId();
      salvarArquivosAnexo(req.files || [], id);
      db.logAuditoria('resumo', 'criar', `${usuario.nome} escreveu o resumo de ${data} (T${turno})`);
      emitirDados('resumos', usuario.nome);
      res.json({ id });
    } catch (e) {
      for (const f of req.files || []) removerArquivo(f.path);
      res.status(500).json({ erro: String(e.message || e) });
    }
  });
});

/** PUT /api/resumos/observacoes → observação interna do admin sobre um turno (só admin).
 *  Registrada ANTES de /api/resumos/:id para o Express não tomar "observacoes" por id. */
app.put('/api/resumos/observacoes', soAdmin, (req, res) => {
  const usuario = usuarioDaReq(req);
  const { prof_id, data, turno } = req.body || {};
  const texto = String((req.body && req.body.texto) || '').slice(0, 5000);
  const pid = Number(prof_id);
  const t = Number(turno);
  if (!pid || !/^\d{4}-\d{2}-\d{2}$/.test(String(data || '')) || ![1, 2].includes(t)) {
    return res.status(400).json({ erro: 'Informe o profissional, a data (YYYY-MM-DD) e o turno (1 ou 2).' });
  }
  if (texto.trim()) {
    db.run(
      `INSERT INTO turno_obs_admin (prof_id, data, turno, texto, por, em) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(prof_id, data, turno) DO UPDATE SET texto = excluded.texto, por = excluded.por, em = excluded.em`,
      [pid, data, t, texto, usuario.nome, db.nowIso()]
    );
  } else {
    db.run('DELETE FROM turno_obs_admin WHERE prof_id = ? AND data = ? AND turno = ?', [pid, data, t]);
  }
  db.logAuditoria('resumo', 'obs-admin', `Observação do admin sobre o turno de ${nomeProfissional(pid) || 'profissional #' + pid} em ${data} (T${t}), por ${usuario.nome}`);
  emitirDados('resumos', usuario.nome);
  res.json({ ok: true });
});

/** PUT /api/resumos/:id → a profissional edita título/texto (volta a ficar "não lido"). */
app.put('/api/resumos/:id', (req, res) => {
  const usuario = donoDoResumo(req, res);
  if (!usuario) return;
  const id = Number(req.params.id);
  const rows = db.all('SELECT id, prof_id, data, turno FROM resumos WHERE id = ?', [id]);
  if (!rows.length) return res.status(404).json({ erro: 'Resumo não encontrado.' });
  if (rows[0].prof_id !== usuario.profissional_id) return res.status(403).json({ erro: 'Você só edita os próprios resumos.' });
  const { titulo, texto } = req.body || {};
  db.run('UPDATE resumos SET titulo = ?, texto = ?, atualizado_em = ? WHERE id = ?',
    [String(titulo || '').slice(0, 200), String(texto || '').slice(0, 20000), db.nowIso(), id]);
  db.logAuditoria('resumo', 'editar', `${usuario.nome} atualizou o resumo de ${rows[0].data} (T${rows[0].turno})`);
  emitirDados('resumos', usuario.nome);
  res.json({ ok: true });
});

/** DELETE /api/resumos/:id → a profissional exclui o resumo (e os arquivos de disco). */
app.delete('/api/resumos/:id', (req, res) => {
  const usuario = donoDoResumo(req, res);
  if (!usuario) return;
  const id = Number(req.params.id);
  const rows = db.all('SELECT id, prof_id, data, turno FROM resumos WHERE id = ?', [id]);
  if (!rows.length) return res.status(404).json({ erro: 'Resumo não encontrado.' });
  if (rows[0].prof_id !== usuario.profissional_id) return res.status(403).json({ erro: 'Você só exclui os próprios resumos.' });
  const anexos = db.all('SELECT caminho FROM resumos_anexos WHERE resumo_id = ?', [id]);
  db.run('DELETE FROM resumos_anexos WHERE resumo_id = ?', [id]);
  db.run('DELETE FROM resumos WHERE id = ?', [id]);
  for (const a of anexos) removerArquivo(a.caminho);
  db.logAuditoria('resumo', 'excluir', `${usuario.nome} excluiu o resumo de ${rows[0].data} (T${rows[0].turno})`);
  emitirDados('resumos', usuario.nome);
  res.json({ ok: true });
});

/** POST /api/resumos/:id/anexos (multipart) → a profissional anexa fotos/vídeos a mais. */
app.post('/api/resumos/:id/anexos', (req, res) => {
  const usuario = donoDoResumo(req, res);
  if (!usuario) return;
  const id = Number(req.params.id);
  const rows = db.all('SELECT id, prof_id FROM resumos WHERE id = ?', [id]);
  if (!rows.length) return res.status(404).json({ erro: 'Resumo não encontrado.' });
  if (rows[0].prof_id !== usuario.profissional_id) return res.status(403).json({ erro: 'Você só anexa nos próprios resumos.' });
  uploadAnexos(req, res, (err) => {
    if (err) {
      for (const f of req.files || []) removerArquivo(f.path);
      return anexosErro(err, res);
    }
    salvarArquivosAnexo(req.files || [], id);
    const n = (req.files || []).length;
    if (n) db.logAuditoria('resumo', 'editar', `${usuario.nome} anexou ${n} arquivo(s) ao resumo #${id}`);
    emitirDados('resumos', usuario.nome);
    res.json({ ok: true, anexados: n });
  });
});

/** DELETE /api/resumos/anexos/:id → a profissional remove um anexo ( arquivo + registro ). */
app.delete('/api/resumos/anexos/:id', (req, res) => {
  const usuario = donoDoResumo(req, res);
  if (!usuario) return;
  const id = Number(req.params.id);
  const rows = db.all(
    'SELECT a.id, a.caminho, a.nome_original, r.prof_id FROM resumos_anexos a JOIN resumos r ON r.id = a.resumo_id WHERE a.id = ?',
    [id]
  );
  if (!rows.length) return res.status(404).json({ erro: 'Anexo não encontrado.' });
  if (rows[0].prof_id !== usuario.profissional_id) return res.status(403).json({ erro: 'Você só remove anexos dos próprios resumos.' });
  db.run('DELETE FROM resumos_anexos WHERE id = ?', [id]);
  removerArquivo(rows[0].caminho);
  db.logAuditoria('resumo', 'excluir', `${usuario.nome} removeu o anexo "${rows[0].nome_original}" (resumo #${id})`);
  emitirDados('resumos', usuario.nome);
  res.json({ ok: true });
});

/** GET /api/resumos/anexos/:id/arquivo → serve a foto/vídeo anexado (cookie da sessão vale). */
app.get('/api/resumos/anexos/:id/arquivo', (req, res) => {
  const rows = db.all('SELECT caminho FROM resumos_anexos WHERE id = ?', [Number(req.params.id)]);
  if (!rows.length) return res.status(404).json({ erro: 'Anexo não encontrado.' });
  if (!fs.existsSync(rows[0].caminho)) return res.status(404).json({ erro: 'O arquivo não existe mais em disco.' });
  res.sendFile(rows[0].caminho);
});

/** POST /api/resumos/:id/marcar-lido → admin abriu o resumo (baixa o indicativo). */
app.post('/api/resumos/:id/marcar-lido', soAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!db.all('SELECT id FROM resumos WHERE id = ?', [id]).length) return res.status(404).json({ erro: 'Resumo não encontrado.' });
  db.run('UPDATE resumos SET lido_em = ?, lido_por = ? WHERE id = ?', [db.nowIso(), usuarioDaReq(req).nome, id]);
  emitirDados('resumo-lido', usuarioDaReq(req).nome);
  res.json({ ok: true });
});

/** GET /api/resumos/contagem-nao-lidos → quantos resumos aguardam leitura do admin. */
app.get('/api/resumos/contagem-nao-lidos', soAdmin, (req, res) => {
  const n = db.all("SELECT COUNT(*) AS n FROM resumos WHERE lido_em IS NULL OR atualizado_em > lido_em")[0].n;
  res.json({ naoLidos: n });
});

// ---------- Configurações da escala ----------

/** GET /api/configuracoes/escala → { mostrarApenasAtualEmDiante } (qualquer logado lê). */
app.get('/api/configuracoes/escala', (req, res) => {
  const r = db.all("SELECT valor FROM configuracoes WHERE chave = 'mostrarApenasAtualEmDiante'");
  res.json({ mostrarApenasAtualEmDiante: r.length ? r[0].valor === '1' : false });
});

/** PUT /api/configuracoes/escala → admin liga/desliga "apenas hoje em diante" para profissionais. */
app.put('/api/configuracoes/escala', soAdmin, (req, res) => {
  const ativo = !!(req.body && req.body.mostrarApenasAtualEmDiante);
  db.run(
    `INSERT INTO configuracoes (chave, valor) VALUES ('mostrarApenasAtualEmDiante', ?)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`,
    [ativo ? '1' : '0']
  );
  db.logAuditoria('sistema', 'editar', `Configuração "mostrar apenas o dia atual em diante" da escala: ${ativo ? 'ativada' : 'desativada'} (por ${nomeAutor(req)})`);
  emitirDados('configuracoes', nomeAutor(req));
  res.json({ mostrarApenasAtualEmDiante: ativo });
});

// ---------- Painel Admin (KPIs, sessões, backup) ----------

/** GET /api/admin/resumo → KPIs do painel (contas, profissionais, auditoria de hoje, tamanho do banco). */
app.get('/api/admin/resumo', (req, res) => {
  const c = { ativas: 0, admins: 0, bloqueadas: 0 };
  for (const k of db.all('SELECT status, papel FROM contas')) {
    if (k.status === 'ativa') {
      c.ativas++;
      if ((k.papel || 'admin') === 'admin') c.admins++;
    }
    if (k.status === 'bloqueada') c.bloqueadas++;
  }
  const profissionaisAtivos = db.all('SELECT COUNT(*) AS n FROM profissionais WHERE ativo = 1')[0].n;
  const inicioHoje = new Date();
  inicioHoje.setHours(0, 0, 0, 0);
  const auditoriasHoje = db.all('SELECT COUNT(*) AS n FROM auditoria WHERE ts >= ?', [inicioHoje.toISOString()])[0].n;
  let tamanhoDb = 0;
  try { tamanhoDb = fs.statSync(db.DB_PATH).size; } catch { /* banco ainda não gravado em disco */ }
  res.json({ contas: c, profissionaisAtivos, auditoriasHoje, tamanhoDb });
});

/** GET /api/admin/sessoes → quem está conectado agora. */
app.get('/api/admin/sessoes', (req, res) => {
  const tokenAtual = parseCookies(req).sc_sess;
  const lista = [...sessoes.entries()].map(([token, s]) => ({
    sessaoId: token,
    nome: s.nome,
    email: s.email,
    papel: s.papel,
    profissional_id: s.profissional_id || null,
    profissional_nome: nomeProfissional(s.profissional_id),
    desde: s.desde || null,
    ehAtual: token === tokenAtual,
  }));
  lista.sort((a, b) => (b.desde || 0) - (a.desde || 0));
  res.json(lista);
});

/** DELETE /api/admin/sessoes/:sessaoId → derruba a sessão de outra pessoa. */
app.delete('/api/admin/sessoes/:sessaoId', (req, res) => {
  const token = String(req.params.sessaoId);
  if (token === parseCookies(req).sc_sess) {
    return res.status(400).json({ erro: 'Sua própria sessão não pode ser derrubada por aqui.' });
  }
  const s = sessoes.get(token);
  if (!s) return res.status(404).json({ erro: 'Sessão não encontrada (talvez já tenha encerrado).' });
  sessoes.delete(token);
  db.logAuditoria('conta', 'editar', `Sessão de ${s.nome} (${s.email}) derrubada por ${nomeAutor(req)}`);
  res.json({ ok: true });
});

/** GET /api/admin/backup → baixa o dados.db completo. */
app.get('/api/admin/backup', (req, res) => {
  db.save(); // garante que o disco reflita a memória
  res.setHeader('Content-Disposition', `attachment; filename="backup-escala-${fmtData(new Date())}.db"`);
  res.type('application/octet-stream');
  res.sendFile(db.DB_PATH);
});

// ---------- Gráfico (agregações por período) ----------

/**
 * GET /api/grafico?tipo=dia|semana|mes|ano&metrica=turnos|valor&semana=YYYY-MM-DD
 * → { tipo, metrica, labels: [...], valores: [...] }
 * Agregado no servidor para o frontend não precisar buscar dezenas de semanas.
 */
app.get('/api/grafico', (req, res) => {
  const tipo = ['dia', 'semana', 'mes', 'ano'].includes(req.query.tipo) ? req.query.tipo : 'semana';
  const metrica = req.query.metrica === 'valor' ? 'valor' : 'turnos';
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(req.query.semana || '') ? req.query.semana : fmtData(new Date());

  const rows = db.all(
    `SELECT e.data, e.prof_t1, e.prof_t2,
            COALESCE(p1.salario_t1, 0) AS s1, COALESCE(p2.salario_t2, 0) AS s2
     FROM escala e
     LEFT JOIN profissionais p1 ON p1.id = e.prof_t1
     LEFT JOIN profissionais p2 ON p2.id = e.prof_t2`
  );

  const pad = (n) => String(n).padStart(2, '0');
  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

  function mondayOfLocal(iso) {
    const d = new Date(iso + 'T12:00:00'); // meio-dia evita virada de fuso
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  // Agrega por período: chave -> { turnos, valor, t1, t2, v1, v2 }
  const agg = new Map();
  for (const r of rows) {
    const d = new Date(r.data + 'T12:00:00');
    let key;
    if (tipo === 'dia') key = r.data;
    else if (tipo === 'semana') key = fmtData(mondayOfLocal(r.data));
    else if (tipo === 'mes') key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    else key = String(d.getFullYear());

    const a = agg.get(key) || { turnos: 0, valor: 0, t1: 0, t2: 0, v1: 0, v2: 0 };
    a.turnos += (r.prof_t1 ? 1 : 0) + (r.prof_t2 ? 1 : 0);
    a.valor += (r.prof_t1 ? r.s1 : 0) + (r.prof_t2 ? r.s2 : 0);
    if (r.prof_t1) { a.t1++; a.v1 += r.s1; }
    if (r.prof_t2) { a.t2++; a.v2 += r.s2; }
    agg.set(key, a);
  }

  const labels = [];
  const valores = [];
  const serieT1 = [];
  const serieT2 = [];
  const pegar = (key) => {
    const a = agg.get(key);
    return a ? (metrica === 'valor' ? a.valor : a.turnos) : 0;
  };
  const pegarT1 = (key) => {
    const a = agg.get(key);
    return a ? (metrica === 'valor' ? a.v1 : a.t1) : 0;
  };
  const pegarT2 = (key) => {
    const a = agg.get(key);
    return a ? (metrica === 'valor' ? a.v2 : a.t2) : 0;
  };

  if (tipo === 'dia') {
    // 7 dias da semana que contém a data de referência
    const seg = mondayOfLocal(ref);
    for (let i = 0; i < 7; i++) {
      const d = new Date(seg);
      d.setDate(seg.getDate() + i);
      const ds = fmtData(d);
      labels.push(`${DIAS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`);
      valores.push(pegar(ds)); serieT1.push(pegarT1(ds)); serieT2.push(pegarT2(ds));
    }
  } else if (tipo === 'semana') {
    // últimas 8 semanas (inclui a da referência)
    const segRef = mondayOfLocal(ref);
    for (let i = 7; i >= 0; i--) {
      const d = new Date(segRef);
      d.setDate(segRef.getDate() - 7 * i);
      const dom = new Date(d);
      dom.setDate(d.getDate() + 6);
      const segStr = fmtData(d);
      labels.push(`${pad(d.getDate())}/${pad(d.getMonth() + 1)}–${pad(dom.getDate())}/${pad(dom.getMonth() + 1)}`);
      valores.push(pegar(segStr)); serieT1.push(pegarT1(segStr)); serieT2.push(pegarT2(segStr));
    }
  } else if (tipo === 'mes') {
    // últimos 12 meses
    const hoje = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
      const chave = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      labels.push(`${MESES[d.getMonth()]}/${d.getFullYear()}`);
      valores.push(pegar(chave)); serieT1.push(pegarT1(chave)); serieT2.push(pegarT2(chave));
    }
  } else {
    // um ponto por ano presente nos dados (garante ao menos o ano atual)
    const anoAtual = new Date().getFullYear();
    const anos = [...agg.keys()].map(Number).filter(Number.isFinite);
    const min = anos.length ? Math.min(...anos) : anoAtual;
    const max = Math.max(min, anoAtual);
    for (let y = min; y <= max; y++) {
      labels.push(String(y));
      valores.push(pegar(String(y))); serieT1.push(pegarT1(String(y))); serieT2.push(pegarT2(String(y)));
    }
  }

  res.json({ tipo, metrica, labels, valores, t1: serieT1, t2: serieT2 });
});

// ---------- Auditoria / Exportação ----------

/** GET /api/auditoria?de=YYYY-MM-DD&ate=YYYY-MM-DD */
app.get('/api/auditoria', (req, res) => {
  const { de, ate } = req.query;
  let sql = 'SELECT * FROM auditoria';
  const params = [];
  const where = [];
  if (de) { where.push('ts >= ?'); params.push(de + 'T00:00:00'); }
  if (ate) { where.push('ts <= ?'); params.push(ate + 'T23:59:59.999'); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY ts ASC';
  res.json(db.all(sql, params));
});

/** GET /api/exportar?de=&ate=&formato=txt|pdf → relatório consolidado. */
app.get('/api/exportar', async (req, res) => {
  const { de, ate, formato } = req.query;
  const deTs = de ? de + 'T00:00:00' : null;
  const ateTs = ate ? ate + 'T23:59:59.999' : null;

  const aud = db.all(
    de || ate
      ? `SELECT * FROM auditoria WHERE ${deTs ? 'ts >= ?' : '1=1'} ${ateTs ? 'AND ts <= ?' : ''} ORDER BY ts ASC`
        .replace(/\s+/g, ' ')
      : 'SELECT * FROM auditoria ORDER BY ts ASC',
    [deTs, ateTs].filter(Boolean)
  );

  const profs = db.all('SELECT * FROM profissionais ORDER BY nome COLLATE NOCASE');
  const pag = db.all('SELECT * FROM pagamentos ORDER BY semana_ref DESC, profissional_id');
  const escala = db.all('SELECT * FROM escala ORDER BY data ASC');

  const titulo = `Relatório S.C — ${de || 'início'} a ${ate || 'hoje'}`;
  const geradoEm = new Date().toLocaleString('pt-BR');

  if (formato === 'pdf') {
    const { jsPDF } = require('jspdf');
    const autoTable = require('jspdf-autotable').default;
    const doc = new jsPDF();
    let y = 14;
    doc.setFontSize(16);
    doc.text('Relatório de Gestão de Escala', 14, y);
    y += 8;
    doc.setFontSize(10);
    doc.text(`Período: ${de || 'início'} a ${ate || 'hoje'}   |   Gerado em: ${geradoEm}`, 14, y);
    y += 10;

    autoTable(doc, {
      startY: y,
      head: [['Profissional', 'Salário T1', 'Salário T2', 'Chave PIX', 'Ativo']],
      body: profs.map((p) => [p.nome, 'R$ ' + p.salario_t1.toFixed(2), 'R$ ' + p.salario_t2.toFixed(2), p.chave_pix || '—', p.ativo ? 'Sim' : 'Não']),
      styles: { fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 8;

    autoTable(doc, {
      startY: y,
      head: [['Data', 'Turno 1 (7h-19h)', 'Turno 2 (19h-7h)']],
      body: escala.map((e) => {
        const p1 = profs.find((p) => p.id === e.prof_t1);
        const p2 = profs.find((p) => p.id === e.prof_t2);
        return [e.data, p1 ? p1.nome : '—', p2 ? p2.nome : '—'];
      }),
      styles: { fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 8;

    autoTable(doc, {
      startY: y,
      head: [['Pagamento', 'Profissional', 'Valor', 'Semana ref.', 'Pago em', 'Obs']],
      body: pag.map((g) => {
        const p = profs.find((x) => x.id === g.profissional_id);
        return [g.id, p ? p.nome : '?', 'R$ ' + g.valor.toFixed(2), g.semana_ref, g.pago_em, g.obs || ''];
      }),
      styles: { fontSize: 8 },
    });
    y = doc.lastAutoTable.finalY + 8;

    autoTable(doc, {
      startY: y,
      head: [['Data/Hora', 'Entidade', 'Ação', 'Detalhe']],
      body: aud.map((a) => [a.ts.replace('T', ' ').slice(0, 19), a.entidade, a.acao, a.detalhe]),
      styles: { fontSize: 7 },
    });

    const buf = doc.output('arraybuffer');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="relatorio.pdf"');
    res.send(Buffer.from(buf));
  } else {
    // TXT
    const linhas = [];
    linhas.push('='.repeat(70));
    linhas.push(titulo);
    linhas.push(`Gerado em: ${geradoEm}`);
    linhas.push('='.repeat(70));
    linhas.push('');
    linhas.push('CADASTRO DE PROFISSIONAIS');
    linhas.push('-'.repeat(70));
    for (const p of profs) {
      linhas.push(`${p.nome.padEnd(30)} T1: R$ ${p.salario_t1.toFixed(2).padStart(10)}  T2: R$ ${p.salario_t2.toFixed(2).padStart(10)}  PIX: ${p.chave_pix || '—'}  ${p.ativo ? '[ativo]' : '[inativo]'}`);
    }
    linhas.push('');
    linhas.push('ESCALA');
    linhas.push('-'.repeat(70));
    for (const e of escala) {
      const p1 = profs.find((p) => p.id === e.prof_t1);
      const p2 = profs.find((p) => p.id === e.prof_t2);
      linhas.push(`${e.data}   T1: ${(p1 ? p1.nome : '—').padEnd(30)}  T2: ${p2 ? p2.nome : '—'}`);
    }
    linhas.push('');
    linhas.push('PAGAMENTOS');
    linhas.push('-'.repeat(70));
    for (const g of pag) {
      const p = profs.find((x) => x.id === g.profissional_id);
      linhas.push(`Semana ${g.semana_ref}   ${p ? p.nome : '?'}`.padEnd(50) + ` R$ ${g.valor.toFixed(2).padStart(10)}  pago em ${g.pago_em}${g.obs ? '  obs: ' + g.obs : ''}`);
    }
    linhas.push('');
    linhas.push('HISTÓRICO DE ALTERAÇÕES (AUDITORIA)');
    linhas.push('-'.repeat(70));
    for (const a of aud) {
      linhas.push(`${a.ts.replace('T', ' ').slice(0, 19)}  [${a.entidade}] ${a.acao}: ${a.detalhe}`);
    }
    const txt = linhas.join('\r\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="relatorio.txt"');
    res.send(txt);
  }
});

/**
 * GET /api/exportar/escala?de=&ate=&formato=txt|pdf
 * Exporta APENAS a escala do período informado (tabela de dias + totais).
 */
app.get('/api/exportar/escala', (req, res) => {
  const { de, ate, formato } = req.query;
  const okData = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  if (!okData(de) || !okData(ate)) return res.status(400).json({ erro: 'Informe os parâmetros de e ate no formato AAAA-MM-DD.' });
  if (de > ate) return res.status(400).json({ erro: 'A data "de" não pode ser maior que "ate".' });

  const profs = db.all('SELECT id, nome FROM profissionais');
  const nomeDo = (id) => { const p = profs.find((x) => x.id === id); return p ? p.nome : '—'; };
  const rows = db.all('SELECT * FROM escala WHERE data >= ? AND data <= ? ORDER BY data', [de, ate]);

  const DIAS_FULL = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const br = (iso) => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; };

  // Totais de turnos por profissional (rodapé do relatório)
  const totais = new Map(); // nome -> { t1, t2 }
  for (const e of rows) {
    for (const [campo, chave] of [['prof_t1', 't1'], ['prof_t2', 't2']]) {
      if (!e[campo]) continue;
      const nome = nomeDo(e[campo]);
      if (nome === '—') continue;
      const t = totais.get(nome) || { t1: 0, t2: 0 };
      t[chave]++;
      totais.set(nome, t);
    }
  }

  const agora = new Date();
  const hojeIso = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;
  const geradoEm = agora.toLocaleString('pt-BR');
  const titulo = `ESCALA — ${br(de)} a ${br(ate)}`;
  const nomesTot = [...totais.keys()].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR'));

  if (formato === 'pdf') {
    const { jsPDF } = require('jspdf');
    const autoTable = require('jspdf-autotable').default;
    const doc = new jsPDF();
    let y = 14;
    doc.setFontSize(16);
    doc.text('Escala de Profissionais', 14, y);
    y += 8;
    doc.setFontSize(10);
    doc.text(`Período: ${br(de)} a ${br(ate)}   |   Gerado em: ${geradoEm}`, 14, y);
    y += 5;
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text('Dias já passados: fundo âmbar claro', 14, y);
    doc.setTextColor(0);
    y += 7;

    autoTable(doc, {
      startY: y,
      head: [['Data', 'Dia', 'Turno 1 (7h-19h)', 'Turno 2 (19h-7h)']],
      body: rows.map((e) => {
        const d = new Date(e.data + 'T12:00:00');
        return [br(e.data), DIAS_FULL[d.getDay()], e.prof_t1 ? nomeDo(e.prof_t1) : '—', e.prof_t2 ? nomeDo(e.prof_t2) : '—'];
      }),
      styles: { fontSize: 9 },
      didParseCell: (hook) => {
        if (hook.section === 'body' && rows[hook.row.index] && rows[hook.row.index].data < hojeIso) {
          hook.cell.styles.fillColor = [253, 243, 224];
        }
      },
    });

    if (nomesTot.length) {
      y = doc.lastAutoTable.finalY + 8;
      autoTable(doc, {
        startY: y,
        head: [['Profissional', 'Turnos T1', 'Turnos T2', 'Total']],
        body: nomesTot.map((n) => { const t = totais.get(n); return [n, t.t1, t.t2, t.t1 + t.t2]; }),
        styles: { fontSize: 9 },
      });
    }

    const buf = doc.output('arraybuffer');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="escala.pdf"');
    res.send(Buffer.from(buf));
  } else {
    const linhas = [];
    linhas.push('='.repeat(70));
    linhas.push(titulo);
    linhas.push(`Gerado em: ${geradoEm}`);
    linhas.push('='.repeat(70));
    linhas.push('');
    linhas.push('Data          Dia             Turno 1 (7h-19h)          Turno 2 (19h-7h)');
    linhas.push('-'.repeat(70));
    if (!rows.length) linhas.push('(sem escala neste período)');
    for (const e of rows) {
      const d = new Date(e.data + 'T12:00:00');
      linhas.push(`${br(e.data)}   ${DIAS_FULL[d.getDay()].padEnd(14)}${(e.prof_t1 ? nomeDo(e.prof_t1) : '—').padEnd(28)}${e.prof_t2 ? nomeDo(e.prof_t2) : '—'}${e.data < hojeIso ? '  [passado]' : ''}`);
    }
    linhas.push('');
    linhas.push('TOTAIS POR PROFISSIONAL');
    linhas.push('-'.repeat(70));
    if (!nomesTot.length) linhas.push('(sem escala neste período)');
    for (const n of nomesTot) {
      const t = totais.get(n);
      linhas.push(`${n.padEnd(30)} T1: ${String(t.t1).padStart(3)}   T2: ${String(t.t2).padStart(3)}   Total: ${t.t1 + t.t2}`);
    }
    const txt = linhas.join('\r\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="escala.txt"');
    res.send(txt);
  }
});

/**
 * GET /api/exportar/remedios?formato=txt|pdf&rotina_id= (opcional)
 * Relatório dos horários de remédios. PNG é gerado no navegador (canvas),
 * igual à exportação da escala.
 */
app.get('/api/exportar/remedios', (req, res) => {
  const { formato, rotina_id } = req.query;
  if (!['txt', 'pdf'].includes(formato)) return res.status(400).json({ erro: 'Formato deve ser txt ou pdf.' });

  const rotinas = rotina_id
    ? db.all('SELECT * FROM rotinas_remedio WHERE id = ?', [Number(rotina_id)])
    : db.all('SELECT * FROM rotinas_remedio ORDER BY nome COLLATE NOCASE');
  if (rotina_id && !rotinas.length) return res.status(404).json({ erro: 'Rotina não encontrada.' });

  const ids = rotinas.map(r => r.id);
  const itens = ids.length
    ? db.all(`
        SELECT i.rotina_id, i.dia_semana, i.hora, i.remedio_id, r.nome AS rotina_nome, m.nome AS remedio_nome, m.dose
        FROM remedio_itens i
        JOIN rotinas_remedio r ON r.id = i.rotina_id
        JOIN remedios m ON m.id = i.remedio_id
        WHERE i.rotina_id IN (${ids.map(() => '?').join(',')})
        ORDER BY r.nome COLLATE NOCASE, ((i.dia_semana + 1) % 7), i.hora, m.nome COLLATE NOCASE`, ids)
    : [];
  const catalogo = db.all('SELECT * FROM remedios ORDER BY nome COLLATE NOCASE');

  const DIAS_ORDEM = [1, 2, 3, 4, 5, 6, 0]; // segunda primeiro, domingo por último
  const DIA_NOME = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const geradoEm = new Date().toLocaleString('pt-BR');
  const tituloRotina = rotina_id ? (rotinas[0] ? rotinas[0].nome : '') : 'TODAS AS ROTINAS';

  if (formato === 'pdf') {
    const { jsPDF } = require('jspdf');
    const autoTable = require('jspdf-autotable').default;
    const doc = new jsPDF();
    let y = 14;
    doc.setFontSize(16);
    doc.text('Remédios', 14, y);
    y += 8;
    doc.setFontSize(10);
    doc.text(`Rotina: ${tituloRotina}   |   Gerado em: ${geradoEm}`, 14, y);
    y += 7;

    autoTable(doc, {
      startY: y,
      head: [['Dia', 'Hora', 'Remédio', 'Dose', 'Rotina']],
      body: itens.map(i => [DIA_NOME[i.dia_semana], i.hora, i.remedio_nome, i.dose || '—', i.rotina_nome]),
      styles: { fontSize: 9 },
      didParseCell: (hook) => {
        if (hook.section === 'body' && itens[hook.row.index] && (itens[hook.row.index].dia_semana === 0 || itens[hook.row.index].dia_semana === 6)) {
          hook.cell.styles.fillColor = [232, 233, 238]; // fim de semana em cinza claro
        }
      },
    });

    if (catalogo.length) {
      y = doc.lastAutoTable.finalY + 8;
      autoTable(doc, {
        startY: y,
        head: [['Remédio', 'Dose', 'Observações']],
        body: catalogo.map(m => [m.nome, m.dose || '—', m.obs || '—']),
        styles: { fontSize: 9 },
      });
    }

    const buf = doc.output('arraybuffer');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="remedios.pdf"');
    res.send(Buffer.from(buf));
  } else {
    const linhas = [];
    linhas.push('='.repeat(70));
    linhas.push(`REMÉDIOS — ${tituloRotina}`);
    linhas.push(`Gerado em: ${geradoEm}`);
    linhas.push('='.repeat(70));
    linhas.push('');
    linhas.push('HORÁRIOS');
    linhas.push('-'.repeat(70));
    if (!itens.length) linhas.push('(nenhum horário cadastrado)');
    let rotinaAtual = null;
    for (const i of itens) {
      if (!rotina_id && i.rotina_nome !== rotinaAtual) {
        rotinaAtual = i.rotina_nome;
        linhas.push('');
        linhas.push(`ROTINA: ${rotinaAtual.toUpperCase()}`);
      }
      linhas.push(`${DIA_NOME[i.dia_semana].padEnd(14)} ${i.hora} — ${i.remedio_nome}${i.dose ? ` (${i.dose})` : ''}`);
    }
    linhas.push('');
    linhas.push('REMÉDIOS CADASTRADOS');
    linhas.push('-'.repeat(70));
    if (!catalogo.length) linhas.push('(nenhum remédio cadastrado)');
    for (const m of catalogo) {
      linhas.push(`${m.nome}${m.dose ? ` — dose: ${m.dose}` : ''}${m.obs ? ` — ${m.obs}` : ''}`);
    }
    const txt = linhas.join('\r\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="remedios.txt"');
    res.send(txt);
  }
});

/**
 * GET /api/exportar/despesas?formato=txt|pdf&mes=YYYY-MM (opcional)
 * Relatório de despesas: resumo por categoria + lançamentos do período.
 * Sem `mes`, exporta todos os lançamentos.
 */
app.get('/api/exportar/despesas', (req, res) => {
  const { formato, mes } = req.query;
  if (!['txt', 'pdf'].includes(formato)) return res.status(400).json({ erro: 'Formato deve ser txt ou pdf.' });
  if (mes !== undefined && mes !== '' && !mesValido(mes)) return res.status(400).json({ erro: 'Mês inválido (use YYYY-MM).' });

  const cond = [];
  const params = [];
  if (mes) { cond.push('substr(l.data, 1, 7) = ?'); params.push(mes); }
  const where = cond.length ? ` WHERE ${cond.join(' AND ')}` : '';
  const lancs = db.all(`
    SELECT l.valor, l.data, l.descricao, l.fixo, c.nome AS categoria_nome
    FROM despesas_lancamentos l
    JOIN despesas_categorias c ON c.id = l.categoria_id${where}
    ORDER BY l.data, c.nome COLLATE NOCASE`, params);

  // Agregação por categoria (o dataset é pequeno; somar em JS é mais simples que mais um GROUP BY)
  const porCat = new Map();
  for (const l of lancs) {
    const c = porCat.get(l.categoria_nome) || { qtd: 0, total: 0 };
    c.qtd++; c.total += l.valor;
    porCat.set(l.categoria_nome, c);
  }
  const cats = [...porCat.entries()].map(([nome, v]) => ({ nome, ...v })).sort((a, b) => b.total - a.total);
  const totalGeral = lancs.reduce((s, l) => s + l.valor, 0);
  const fmtBRL = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtPct = (p) => `${p.toFixed(1).replace('.', ',')}%`;
  const fmtDataBR = (iso) => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}`;
  const geradoEm = new Date().toLocaleString('pt-BR');
  const tituloPeriodo = mes ? rotuloMesExport(mes) : 'TODOS OS MESES';

  if (formato === 'pdf') {
    const { jsPDF } = require('jspdf');
    const autoTable = require('jspdf-autotable').default;
    const doc = new jsPDF();
    let y = 14;
    doc.setFontSize(16);
    doc.text('Despesas', 14, y);
    y += 8;
    doc.setFontSize(10);
    doc.text(`Período: ${tituloPeriodo}   |   Gerado em: ${geradoEm}`, 14, y);
    y += 7;

    autoTable(doc, {
      startY: y,
      head: [['Categoria', 'Lançamentos', 'Total', '% do total']],
      body: cats.map(c => [c.nome, c.qtd, fmtBRL(c.total), fmtPct(totalGeral > 0 ? (c.total / totalGeral) * 100 : 0)]),
      foot: cats.length ? [['TOTAL', lancs.length, fmtBRL(totalGeral), '100,0%']] : undefined,
      styles: { fontSize: 9 },
    });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY + 8,
      head: [['Data', 'Categoria', 'Descrição', 'Tipo', 'Valor']],
      body: lancs.map(l => [fmtDataBR(l.data), l.categoria_nome, l.descricao || '—', l.fixo ? 'Fixo' : 'Variável', fmtBRL(l.valor)]),
      styles: { fontSize: 9 },
    });

    const buf = doc.output('arraybuffer');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="despesas${mes ? '-' + mes : ''}.pdf"`);
    res.send(Buffer.from(buf));
  } else {
    const linhas = [];
    linhas.push('='.repeat(70));
    linhas.push(`DESPESAS — ${tituloPeriodo}`);
    linhas.push(`Gerado em: ${geradoEm}`);
    linhas.push('='.repeat(70));
    linhas.push('');
    linhas.push('RESUMO POR CATEGORIA');
    linhas.push('-'.repeat(70));
    if (!cats.length) linhas.push('(nenhum lançamento no período)');
    for (const c of cats) {
      const pct = totalGeral > 0 ? (c.total / totalGeral) * 100 : 0;
      linhas.push(`${c.nome} — ${fmtBRL(c.total)} (${c.qtd} lançamento(s), ${fmtPct(pct)})`);
    }
    if (cats.length) linhas.push(`${'TOTAL'.padEnd(20)} — ${fmtBRL(totalGeral)}`);
    linhas.push('');
    linhas.push('LANÇAMENTOS');
    linhas.push('-'.repeat(70));
    if (!lancs.length) linhas.push('(nenhum lançamento no período)');
    for (const l of lancs) {
      linhas.push(`${fmtDataBR(l.data)} — ${l.categoria_nome} — ${fmtBRL(l.valor)}${l.fixo ? ' [fixo]' : ''}${l.descricao ? ` — ${l.descricao}` : ''}`);
    }
    const txt = linhas.join('\r\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="despesas${mes ? '-' + mes : ''}.txt"`);
    res.send(txt);
  }
});

/** IPs da rede local, para orientar outros computadores. */
function ipsRedeLocal() {
  const ips = [];
  const ifs = os.networkInterfaces();
  for (const nome of Object.keys(ifs)) {
    for (const info of ifs[nome] || []) {
      if (info.family === 'IPv4' && !info.internal) ips.push(info.address);
    }
  }
  return ips;
}

/** GET /api/admin/atualizacoes/status (só admin) → estado da última checagem de versão. */
app.get('/api/admin/atualizacoes/status', (req, res) => {
  res.json(atualiza.status());
});

/** POST /api/admin/atualizacoes/verificar (só admin) → procura e APLICA a versão nova, se houver. */
app.post('/api/admin/atualizacoes/verificar', async (req, res) => {
  const st = await atualiza.verificar({ aplicar: true });
  if (st.reiniciando) return res.json({ ...st, mensagem: 'Atualização aplicada; o servidor vai reiniciar.' });
  if (st.erro) return res.status(502).json({ erro: st.erro, ...st });
  db.logAuditoria('sistema', 'editar', `Verificação de atualizações: versão atual v${VERSAO}`);
  emitirDados('sistema', nomeAutor(req));
  return res.json(st);
});

db.init().then(() => {
  semearAdminPadrao();
  app.listen(PORT, () => {
    console.log(`Projeto S.C v${VERSAO}`);
    atualiza.agendarVerificacao();
    console.log(`Escala SC rodando em http://localhost:${PORT}`);
    for (const ip of ipsRedeLocal()) {
      console.log(`  → outros computadores da rede: http://${ip}:${PORT}`);
    }
    console.log(`Banco de dados: ${db.DB_PATH}`);
  });
}).catch((e) => {
  console.error('Falha ao iniciar o banco:', e);
  process.exit(1);
});