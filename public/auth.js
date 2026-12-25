/* =========================================================
 * auth.js — contas de usuário, gate de login e
 * sincronização ao vivo entre computadores (SSE).
 * Carregado antes do app.js; expõe window.Auth.
 * ========================================================= */

window.Auth = (() => {
  let usuario = null;          // { id, nome, email }
  let papel = 'admin';        // papel da conta logada: admin (tudo) | profissional (só a aba Escala)
  let es = null;               // EventSource (canal ao vivo)
  let falhasSSE = 0;
  let timerRecarga = null;

  const $ = (id) => document.getElementById(id);

  // ---------- Gate de login ----------

  function mostrarLogin(erro) {
    const overlay = $('login-overlay');
    overlay.hidden = false;
    $('form-login').hidden = false;
    $('form-pedido').hidden = true;
    $('login-troca-modo').textContent = 'Não tem conta? Pedir acesso';
    if (erro) {
      $('login-erro').textContent = erro;
      $('login-erro').hidden = false;
    }
    setTimeout(() => $('login-email').focus(), 50);
  }

  function esconderLogin() {
    $('login-overlay').hidden = true;
    $('login-erro').hidden = true;
  }

  /** Chamado no boot do app.js: true se há sessão válida. */
  async function aoArrancar() {
    try {
      const res = await fetch('/api/auth/eu');
      if (res.status === 401) { mostrarLogin(); return false; }
      entrarNaApp(await res.json());
      return true;
    } catch {
      mostrarLogin('Servidor indisponível. Tente novamente.');
      return false;
    }
  }

  /** Sessão inválida/expirada durante o uso (ex.: servidor reiniciou). */
  function sessaoExpirou() {
    if (!usuario) return;
    usuario = null;
    encerrarSSE();
    document.querySelectorAll('.modal-overlay').forEach(m => { m.hidden = true; });
    fecharCelulaPop?.(true);
    mostrarLogin('Sua sessão não é mais válida (o servidor reiniciou?). Entre novamente.');
  }

  function entrarNaApp(eu) {
    usuario = { id: eu.id, nome: eu.nome, email: eu.email };
    papel = eu.papel || 'admin';
    window.App.usuario = usuario;
    esconderLogin();
    const btn = $('btn-conta');
    btn.hidden = false;
    $('conta-label').textContent = eu.nome;
    btn.title = `Conectado como ${eu.nome} (${eu.email}) — abrir painel da conta`;
    aplicarRestriccoesUI();
    conectarSSE();
    if (typeof window.carregarDadosDoApp === 'function') window.carregarDadosDoApp();
    listarPedidos().catch(() => {}); // badge de pedidos pendentes já na topbar
    if (eu.primeiraAcesso) $('modal-boas-vindas').hidden = false;
  }

  // ---------- Papéis: profissional só enxerga a aba Escala ----------

  function ehAdmin() { return papel === 'admin'; }

  /** Esconde/mostra a interface conforme o papel da conta logada. */
  function aplicarRestriccoesUI() {
    const admin = ehAdmin();
    document.querySelectorAll('.tab-btn').forEach((b) => { b.hidden = !admin && b.dataset.tab !== 'escala'; });
    if (!admin) {
      // Garante que a aba visível/ativa seja sempre a Escala
      const btnEscala = document.querySelector('.tab-btn[data-tab="escala"]');
      if (btnEscala && !btnEscala.classList.contains('active')) btnEscala.click();
    }
    const btnImportar = $('btn-importar');
    if (btnImportar) btnImportar.hidden = !admin;
    const btnExportar = $('btn-exportar-escala');
    if (btnExportar) btnExportar.hidden = !admin;
  }

  /** O admin pode ter mudado o papel desta conta (evento SSE 'contas'): sincroniza. */
  async function sincronizarPapel() {
    try {
      const eu = await api('/api/auth/eu');
      const novo = eu.papel || 'admin';
      if (novo === papel) return;
      papel = novo;
      aplicarRestriccoesUI();
      toast(novo === 'admin' ? 'Seu acesso agora é de administrador.' : 'Seu acesso foi restrito à aba Escala.', 'ok');
    } catch { /* sessão pode ter expirado — o SSE cuida do resto */ }
  }

  // ---------- Formulário de login ----------

  $('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-login-entrar');
    btn.disabled = true;
    $('login-erro').hidden = true;
    try {
      const eu = await api('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: $('login-email').value.trim(), senha: $('login-senha').value }),
      });
      $('login-senha').value = '';
      entrarNaApp(eu);
      toast(`Bem-vindo(a), ${eu.nome}!`);
    } catch (err) {
      $('login-erro').textContent = err.message;
      $('login-erro').hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  $('login-troca-modo').addEventListener('click', () => {
    const emPedido = $('form-pedido').hidden === false;
    $('form-pedido').hidden = emPedido;
    $('form-login').hidden = !emPedido;
    $('login-troca-modo').textContent = emPedido ? 'Não tem conta? Pedir acesso' : 'Já tem conta? Entrar';
    $('pedido-erro').hidden = true;
  });

  $('form-pedido').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('pedido-erro').hidden = true;
    try {
      await api('/api/auth/pedido', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome: $('pedido-nome').value.trim(), email: $('pedido-email').value.trim(), senha: $('pedido-senha').value }),
      });
      $('form-pedido').hidden = true;
      $('form-login').hidden = false;
      $('login-troca-modo').textContent = 'Não tem conta? Pedir acesso';
      toast('Pedido enviado! Aguarde a aprovação de um usuário já cadastrado.');
    } catch (err) {
      $('pedido-erro').textContent = err.message;
      $('pedido-erro').hidden = false;
    }
  });

  // ---------- Painel da conta ----------

  $('btn-conta').addEventListener('click', abrirPainelConta);
  $('modal-conta-fechar').addEventListener('click', () => { $('modal-conta').hidden = true; });
  $('modal-conta').addEventListener('click', (e) => { if (e.target === e.currentTarget) $('modal-conta').hidden = true; });

  async function abrirPainelConta() {
    if (!usuario) return;
    $('conta-nome').textContent = usuario.nome;
    $('conta-email').textContent = usuario.email;
    $('senha-atual').value = '';
    $('senha-nova').value = '';
    $('senha-nova2').value = '';
    $('modal-conta').hidden = false;
    await listarPedidos();
  }

  let qtdPedidosAcesso = 0;

  /** Badge da topbar = pedidos de acesso + pedidos de folga pendentes (importador). */
  function atualizarBadgeConta() {
    const badge = $('conta-badge');
    const total = qtdPedidosAcesso + (window.Importar ? window.Importar.qtdFolgaPendente() : 0);
    badge.hidden = total === 0;
    badge.textContent = total;
  }

  async function listarPedidos() {
    if (!ehAdmin()) {
      // Pedidos de acesso são geridos só por admin — nem listar tenta
      qtdPedidosAcesso = 0;
      atualizarBadgeConta();
      const wrap = $('conta-pedidos-wrap');
      if (wrap) wrap.hidden = true;
      return;
    }
    try {
      const pedidos = await api('/api/auth/pedidos');
      const wrap = $('conta-pedidos-wrap');
      qtdPedidosAcesso = pedidos.length;
      atualizarBadgeConta();
      if (!pedidos.length) {
        wrap.hidden = true;
        return;
      }
      wrap.hidden = false;
      $('conta-pedidos').innerHTML = pedidos.map(p => `
        <div class="pedido-linha" data-pedido-id="${p.id}">
          <div><strong>${escapeHtml(p.nome)}</strong> <span class="muted">(${escapeHtml(p.email)})</span></div>
          <div class="form-row">
            <button class="btn btn-sm" data-acao="aprovar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-check-circle"></use></svg> Aprovar</button>
            <button class="btn btn-sm btn-perigo" data-acao="rejeitar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-x"></use></svg> Recusar</button>
          </div>
        </div>`).join('');
    } catch (e) {
      toast('Erro ao listar pedidos: ' + e.message, 'erro');
    }
  }

  $('conta-pedidos').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-acao]');
    if (!btn) return;
    const linha = btn.closest('[data-pedido-id]');
    const id = linha.dataset.pedidoId;
    const acao = btn.dataset.acao === 'aprovar' ? 'aprovar' : 'rejeitar';
    btn.disabled = true;
    try {
      await api(`/api/auth/pedidos/${id}/${acao}`, { method: 'POST' });
      toast(acao === 'aprovar' ? 'Conta aprovada! A pessoa já pode entrar.' : 'Pedido recusado.');
      await listarPedidos();
    } catch (err) {
      toast('Erro: ' + err.message, 'erro');
      btn.disabled = false;
    }
  });

  $('form-senha').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nova = $('senha-nova').value;
    if (nova !== $('senha-nova2').value) return toast('A confirmação não confere com a nova senha.', 'erro');
    try {
      await api('/api/auth/senha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ atual: $('senha-atual').value, nova }),
      });
      toast('Senha alterada com sucesso!');
      $('form-senha').reset();
    } catch (err) {
      toast(err.message, 'erro');
    }
  });

  $('btn-sair').addEventListener('click', async () => {
    try { await api('/api/auth/sair', { method: 'POST' }); } catch { /* já saiu */ }
    location.reload();
  });

  // ---------- Boas-vindas (contas novas) ----------

  $('btn-boas-vindas-ok').addEventListener('click', () => { $('modal-boas-vindas').hidden = true; });
  $('modal-boas-vindas').addEventListener('click', (e) => { if (e.target === e.currentTarget) $('modal-boas-vindas').hidden = true; });

  // ---------- Sincronização ao vivo (SSE) ----------

  const ROTULOS_RECURSO = {
    escala: 'a escala',
    profissionais: 'o cadastro',
    folgas: 'as folgas',
    solicitacoes: 'os pedidos de folga do grupo',
    pagamentos: 'os pagamentos',
    contas: 'as contas',
    remedios: 'os remédios',
    despesas: 'as despesas',
    sistema: 'os dados',
  };

  function conectarSSE() {
    encerrarSSE();
    es = new EventSource('/api/events');
    es.addEventListener('conectado', () => { falhasSSE = 0; });
    es.addEventListener('dados', (ev) => {
      falhasSSE = 0;
      let d = {};
      try { d = JSON.parse(ev.data); } catch { /* ignora payload inválido */ }
      atualizacaoRemota(d);
    });
    es.onerror = () => {
      // O EventSource tenta reconectar sozinho; se o servidor caiu ou a
      // sessão morreu (401), depois de várias falhas volta ao login.
      if (++falhasSSE >= 3) {
        encerrarSSE();
        if (usuario) sessaoExpirou();
      }
    };
  }

  function encerrarSSE() {
    if (es) { es.close(); es = null; }
  }

  function atualizacaoRemota(d) {
    if (d.recurso === 'contas') { listarPedidos().catch(() => {}); sincronizarPapel(); } // badge na topbar + papel em tempo real
    if (d.recurso === 'solicitacoes') {
      window.Importar.atualizarFila(); // fila de folgas + badge (painel conta)
      window.Importar.carregarDisponiveis(); // bolinhas ● da escala
    }
    if (d.autor && d.autor !== (usuario ? usuario.nome : '')) {
      const rotulo = ROTULOS_RECURSO[d.recurso] || d.recurso;
      toast(`${d.autor} alterou ${rotulo}`);
    }
    // Agrupa rajadas de eventos (ex.: copiar semana = várias escritas)
    clearTimeout(timerRecarga);
    timerRecarga = setTimeout(recarregarAbaAtiva, 350);
  }

  function recarregarAbaAtiva() {
    const painel = document.querySelector('.tab-panel.active');
    if (!painel || !usuario) return;
    refreshProfissionais().catch(() => {});
    switch (painel.id) {
      case 'panel-escala': carregarEscala(); atualizarAvisoPendencias(); break;
      case 'panel-cadastro': carregarCadastro(); break;
      case 'panel-remedios': carregarRemedios(); break;
      case 'panel-financas': carregarFinancas(); atualizarAvisoPendencias(); break;
      case 'panel-despesas': carregarDespesas(); break;
      case 'panel-exportacao': prepararExportacao(); break;
    }
  }

  return { aoArrancar, sessaoExpirou, atualizarBadgeConta, ehAdmin, usuario: () => usuario };
})();