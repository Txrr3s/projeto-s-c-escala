/**
 * Camada de dados — sql.js (SQLite compilado para WebAssembly, puro JS).
 * Os dados ficam salvos em arquivo .db no disco; cada escrita é persistida
 * imediatamente (adequado para um app local de usuário único).
 */
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

// O caminho pode ser sobrescrito por SC_DB_PATH (usado pela suíte de testes
// para rodar contra um banco temporário, sem tocar no dados.db real).
const DB_PATH = process.env.SC_DB_PATH || path.join(__dirname, 'dados.db');
let db = null;

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS profissionais (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  nome         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  salario_t1   REAL NOT NULL DEFAULT 0,
  salario_t2   REAL NOT NULL DEFAULT 0,
  chave_pix    TEXT NOT NULL DEFAULT '',
  ativo        INTEGER NOT NULL DEFAULT 1,
  criado_em    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS escala (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  data         TEXT NOT NULL UNIQUE,          -- YYYY-MM-DD
  prof_t1      INTEGER REFERENCES profissionais(id) ON DELETE SET NULL,
  prof_t2      INTEGER REFERENCES profissionais(id) ON DELETE SET NULL,
  atualizado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pagamentos (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  profissional_id INTEGER NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
  valor           REAL NOT NULL,
  pago_em         TEXT NOT NULL,              -- data do pagamento (YYYY-MM-DD)
  semana_ref      TEXT NOT NULL,              -- segunda-feira da semana de referência
  obs             TEXT NOT NULL DEFAULT '',
  registrado_em   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auditoria (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       TEXT NOT NULL,                     -- timestamp ISO completo
  entidade TEXT NOT NULL,                      -- profissional | escala | pagamento
  acao     TEXT NOT NULL,                      -- criar | editar | excluir | pagar | estornar
  detalhe  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS folgas (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  prof_id   INTEGER NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
  data      TEXT NOT NULL,             -- YYYY-MM-DD (dia em que o profissional não pode trabalhar)
  criado_em TEXT NOT NULL,
  UNIQUE(prof_id, data)
);

CREATE TABLE IF NOT EXISTS contas (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  nome            TEXT NOT NULL,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash      TEXT NOT NULL,
  salt            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pendente', -- pendente | ativa | rejeitada
  papel           TEXT NOT NULL DEFAULT 'admin',    -- admin (acesso total) | profissional (só a aba Escala)
  primeiro_acesso INTEGER NOT NULL DEFAULT 1,        -- 1 até o primeiro login (mensagem de boas-vindas)
  criado_em       TEXT NOT NULL,
  aprovado_por    TEXT NOT NULL DEFAULT '',
  aprovado_em     TEXT
);

-- Solicitações importadas do grupo (modelo padrão): "vou pegar" vira pedido
-- de folga (pendente → aprovada/recusada); "disponho" fica registrada (informativo).
CREATE TABLE IF NOT EXISTS solicitacoes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  prof_id     INTEGER NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
  data        TEXT NOT NULL,             -- YYYY-MM-DD
  tipo        TEXT NOT NULL,             -- folga | disponivel
  status      TEXT NOT NULL,             -- pendente | aprovada | recusada | registrada
  criado_em   TEXT NOT NULL,
  resolvida_em TEXT,
  resolvida_por TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_contas_status ON contas(status);
CREATE INDEX IF NOT EXISTS idx_solic_prof ON solicitacoes(prof_id);
CREATE INDEX IF NOT EXISTS idx_solic_status ON solicitacoes(status);

CREATE INDEX IF NOT EXISTS idx_escala_data ON escala(data);
CREATE INDEX IF NOT EXISTS idx_pag_semana ON pagamentos(semana_ref);
CREATE INDEX IF NOT EXISTS idx_aud_ts ON auditoria(ts);
CREATE INDEX IF NOT EXISTS idx_folgas_prof ON folgas(prof_id);

-- Módulo Remédios: catálogo de remédios + rotinas de horários (modular:
-- o usuário cria quantas rotinas quiser, ex.: "Dias úteis" e "Fim de semana").
CREATE TABLE IF NOT EXISTS remedios (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  nome      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  dose      TEXT NOT NULL DEFAULT '',
  obs       TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rotinas_remedio (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  nome      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  criado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS remedio_itens (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  rotina_id  INTEGER NOT NULL REFERENCES rotinas_remedio(id) ON DELETE CASCADE,
  dia_semana INTEGER NOT NULL,             -- 0=domingo ... 6=sábado
  hora       TEXT NOT NULL,                 -- HH:MM
  remedio_id INTEGER NOT NULL REFERENCES remedios(id) ON DELETE CASCADE,
  criado_em  TEXT NOT NULL,
  UNIQUE(rotina_id, dia_semana, hora, remedio_id)
);

CREATE INDEX IF NOT EXISTS idx_remedio_itens_rotina ON remedio_itens(rotina_id);

-- Módulo Despesas: categorias personalizadas + lançamentos de gastos.
-- O usuário cria as categorias (ex.: Moradia, Alimentação, Transporte);
-- cada lançamento aponta para uma categoria. Excluir categoria remove os
-- lançamentos dela (FK CASCADE + DELETE explícito nas rotas, igual remédios).
CREATE TABLE IF NOT EXISTS despesas_categorias (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  nome      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  cor       TEXT NOT NULL DEFAULT '#6366f1',
  criado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS despesas_lancamentos (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  valor        REAL NOT NULL DEFAULT 0,
  data         TEXT NOT NULL,               -- YYYY-MM-DD
  categoria_id INTEGER NOT NULL REFERENCES despesas_categorias(id) ON DELETE CASCADE,
  descricao    TEXT NOT NULL DEFAULT '',
  fixo         INTEGER NOT NULL DEFAULT 0,  -- 1 = gasto fixo (aluguel, internet…)
  criado_em    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_desp_lanc_data ON despesas_lancamentos(data);
CREATE INDEX IF NOT EXISTS idx_desp_lanc_cat ON despesas_lancamentos(categoria_id);

-- Resumo do turno: a profissional escreve como foi o plantão (1 por turno).
-- O admin é somente leitura; a observação interna do admin fica em
-- turno_obs_admin (invisível para a profissional).
CREATE TABLE IF NOT EXISTS resumos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  prof_id       INTEGER NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
  data          TEXT NOT NULL,             -- YYYY-MM-DD
  turno         INTEGER NOT NULL,           -- 1 (7h–19h) | 2 (19h–7h)
  titulo        TEXT NOT NULL DEFAULT '',
  texto         TEXT NOT NULL DEFAULT '',
  criado_em     TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  lido_em       TEXT,                       -- quando o admin leu pela última vez
  lido_por      TEXT NOT NULL DEFAULT '',
  UNIQUE(prof_id, data, turno)
);

-- Anexos (fotos/vídeos) dos resumos: o arquivo fica em disco (uploads/),
-- a linha guarda nome original, caminho e tamanho.
CREATE TABLE IF NOT EXISTS resumos_anexos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  resumo_id     INTEGER NOT NULL REFERENCES resumos(id) ON DELETE CASCADE,
  nome_original TEXT NOT NULL,
  tipo          TEXT NOT NULL,               -- imagem | video
  caminho       TEXT NOT NULL,               -- caminho absoluto no disco
  mime          TEXT NOT NULL DEFAULT '',
  tamanho       INTEGER NOT NULL DEFAULT 0,
  criado_em     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resumos_prof ON resumos(prof_id);
CREATE INDEX IF NOT EXISTS idx_resumos_anexos ON resumos_anexos(resumo_id);

-- Observações internas por turno, só administradores veem (anotação de
-- conferência/pendência sobre o turno de cada profissional).
CREATE TABLE IF NOT EXISTS turno_obs_admin (
  prof_id INTEGER NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
  data    TEXT NOT NULL,
  turno   INTEGER NOT NULL,
  texto   TEXT NOT NULL DEFAULT '',
  por     TEXT NOT NULL DEFAULT '',
  em      TEXT,
  PRIMARY KEY (prof_id, data, turno)
);

-- Configurações do app (chave → valor em texto), ex.: mostrarApenasAtualEmDiante.
CREATE TABLE IF NOT EXISTS configuracoes (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
`;

async function init() {
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(__dirname, 'node_modules', 'sql.js', 'dist', file),
  });
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }
  limparTabelasAntigas();
  db.run(SCHEMA);
  migrarContasPapel();
  migrarContasProfissional();
  save(); // persiste o schema novo/migrado mesmo sem escrita posterior
}

/**
 * Limpeza de bancos de rascunhos antigos: iterações anteriores criaram
 * `resumos_turno`/`resumo_anexos` (nomes que o código atual não usa mais)
 * e um `turno_obs_admin` com colunas diferentes (atualizado_por/atualizado_em).
 * Como CREATE TABLE IF NOT EXISTS NÃO substitui tabela existente, o turno_obs_admin
 * velho quebraria as consultas novas. Aqui elas são removidas (só quando vazias);
 * o SCHEMA abaixo recria as tabelas com o formato atual.
 */
function limparTabelasAntigas() {
  const cols = all('PRAGMA table_info(turno_obs_admin)');
  if (cols.length > 0 && cols.some((c) => c.name === 'atualizado_por')) {
    const n = all('SELECT COUNT(*) AS n FROM turno_obs_admin')[0].n;
    if (n === 0) run('DROP TABLE turno_obs_admin');
    else console.warn(`[db] turno_obs_admin antigo tem ${n} linhas; preservada (confira o schema).`);
  }
  for (const t of ['resumos_turno', 'resumo_anexos']) {
    const existe = all("SELECT name FROM sqlite_master WHERE type='table' AND name = ?", [t]);
    if (existe.length === 0) continue;
    const n = all(`SELECT COUNT(*) AS n FROM ${t}`)[0].n;
    if (n === 0) run(`DROP TABLE ${t}`);
    else console.warn(`[db] tabela antiga ${t} tem ${n} linhas; preservada (não é usada pelo código atual).`);
  }
}

/**
 * Migração de bancos antigos: a coluna `profissional_id` em contas não existia
 * antes. É o vínculo entre a conta de acesso e o cadastro de profissional —
 * conta vinculada enxerga a escala/resumos como se fosse aquela profissional.
 * Sem cláusula REFERENCES no ALTER: o SQLite não aceita adicionar coluna com
 * FK com foreign_keys ativado; a integridade do vínculo é verificada nas rotas.
 */
function migrarContasProfissional() {
  const cols = all('PRAGMA table_info(contas)');
  if (cols.some((c) => c.name === 'profissional_id')) return;
  run('ALTER TABLE contas ADD COLUMN profissional_id INTEGER');
}

/**
 * Migração de bancos antigos: a coluna `papel` em contas não existia antes.
 * Contas existentes viram 'admin' (DEFAULT) — quem administra rebaixa/
 * promove pelo seletor de papel na aba Cadastro.
 */
function migrarContasPapel() {
  const cols = all('PRAGMA table_info(contas)');
  if (cols.some((c) => c.name === 'papel')) return;
  run("ALTER TABLE contas ADD COLUMN papel TEXT NOT NULL DEFAULT 'admin'");
  // Pedidos ainda não aprovados são contas novas: nascem profissional
  // (o admin promove pelo seletor na aba Cadastro depois de aprovar).
  run("UPDATE contas SET papel = 'profissional' WHERE status = 'pendente'");
}

/** Persiste o banco inteiro em disco (chamado após cada escrita). */
function save() {
  fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
}

/** Consulta que retorna linhas como objetos. */
function all(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

/** Executa escrita e persiste. */
function run(sql, params = []) {
  db.run(sql, params);
  save();
}

/** Retorna o id gerado pela última escrita com AUTOINCREMENT. */
function lastId() {
  const r = all('SELECT last_insert_rowid() AS id');
  return r.length ? r[0].id : null;
}

function nowIso() {
  return new Date().toISOString();
}

/** Registra uma entrada de auditoria (todas as alterações ficam com data/hora). */
function logAuditoria(entidade, acao, detalhe) {
  run(
    'INSERT INTO auditoria (ts, entidade, acao, detalhe) VALUES (?, ?, ?, ?)',
    [nowIso(), entidade, acao, detalhe]
  );
}

module.exports = { init, all, run, lastId, nowIso, logAuditoria, save, DB_PATH };