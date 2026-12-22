/* =========================================================
 * ui.js — primitivos no visual shadcn/ui, usados em todo o site:
 *  • UI.enhanceSelect(): select nativo vira trigger + popover com o MESMO
 *    visual do popup das células (.cel-pop). O <select> nativo continua no
 *    DOM como fonte única da verdade (value + evento change), então toda a
 *    lógica existente segue funcionando sem alteração.
 *  • UI.confirmar() / UI.pedirValor(): diálogos de confirmação/valor no
 *    visual dos modais do site (substituem confirm()/prompt() nativos).
 * ========================================================= */
window.UI = (function () {
  'use strict';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Ícone da opção (data-icon no <option>), como os botões do site
  function icOption(o) {
    const n = o && o.getAttribute('data-icon');
    return n ? `<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-${n}"></use></svg> ` : '';
  }

  // ---------- Selects customizados ----------
  let selPop = null; // { sel, trigger, el }
  const protoValor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');

  function enhance(sel) {
    if (sel.dataset.scEnhanced) return;
    sel.dataset.scEnhanced = '1';
    sel.classList.add('sc-select-nativo');
    sel.tabIndex = -1; // fora da ordem de tabulação: o trigger <button> é que recebe foco

    // Mudanças programáticas de value (ex.: exportacao.js) também sincronizam o trigger
    Object.defineProperty(sel, 'value', {
      configurable: true,
      get() { return protoValor.get.call(this); },
      set(v) { protoValor.set.call(this, v); syncTrigger(sel); }
    });

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'select-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.title = 'Selecionar';
    trigger.innerHTML = '<span class="select-trigger-label"></span><svg class="ic select-caret" aria-hidden="true"><use href="/icons.svg#ph-caret-down"></use></svg>';
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (selPop && selPop.trigger === trigger) { fecharSelectPop(true); return; }
      abrirSelectPop(sel);
    });
    sel.insertAdjacentElement('afterend', trigger);
    sel._scTrigger = trigger;

    // Options dinâmicas (ex.: #exp-escala-periodo) re-sincronizam trigger e popup aberto
    new MutationObserver(() => {
      syncTrigger(sel);
      if (selPop && selPop.sel === sel) renderPopItems(sel);
    }).observe(sel, { childList: true });

    syncTrigger(sel);
  }

  function syncTrigger(sel) {
    const trig = sel._scTrigger;
    if (!trig) return;
    const o = sel.options[sel.selectedIndex];
    trig.querySelector('.select-trigger-label').innerHTML = icOption(o) + esc(o ? o.textContent : '');
  }

  function fecharSelectPop(retornarFoco) {
    if (!selPop) return;
    const { el, trigger } = selPop;
    selPop = null;
    el.remove();
    trigger.classList.remove('aberto');
    if (retornarFoco) trigger.focus();
  }

  function abrirSelectPop(sel) {
    fecharSelectPop();
    if (window.fecharCelulaPop) window.fecharCelulaPop(); // nunca dois popups ao mesmo tempo
    const trigger = sel._scTrigger;
    const el = document.createElement('div');
    el.className = 'cel-pop';
    el.setAttribute('role', 'listbox');
    document.body.appendChild(el);
    selPop = { sel, trigger, el };
    renderPopItems(sel);
    posicionarSelectPop();
    trigger.classList.add('aberto');
    const primeiro = el.querySelector('.cel-pop-item.sel:not(:disabled)') || el.querySelector('.cel-pop-item:not(:disabled)');
    if (primeiro) primeiro.focus({ preventScroll: true });
  }

  function renderPopItems(sel) {
    const el = selPop.el;
    el.innerHTML = [...sel.options].map(o => {
      const atual = o.value === sel.value;
      return `<button type="button" role="option" aria-selected="${atual}" class="cel-pop-item sc-pop-item${atual ? ' sel' : ''}" data-valor="${esc(o.value)}" ${o.disabled ? 'disabled' : ''}>${icOption(o)}${atual ? '<svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-check"></use></svg> ' : ''}${esc(o.textContent)}</button>`;
    }).join('');
  }

  // Posiciona junto ao trigger: abaixo; sem espaço, vira para cima; clamp horizontal.
  function posicionarSelectPop() {
    if (!selPop) return;
    const GAP = 6, M = 8;
    const r = selPop.trigger.getBoundingClientRect();
    const el = selPop.el;
    el.style.width = Math.max(r.width, 240) + 'px';
    const popH = el.offsetHeight, popW = el.offsetWidth;
    let y = r.bottom + GAP;
    if (y + popH > window.innerHeight - M) y = Math.max(M, r.top - popH - GAP);
    el.style.left = Math.min(Math.max(M, r.left), window.innerWidth - popW - M) + 'px';
    el.style.top = y + 'px';
  }

  // Clique fora fecha; clique em item escolhe (mesma delegação dos itens cel-pop)
  document.addEventListener('click', (e) => {
    if (selPop && !selPop.el.contains(e.target) && !e.target.closest('.select-trigger')) fecharSelectPop();
    const item = e.target.closest('.sc-pop-item');
    if (item && !item.disabled && selPop) {
      const { sel } = selPop;
      fecharSelectPop();
      sel.value = item.dataset.valor; // setter sincroniza o trigger
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!selPop) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const itens = [...selPop.el.querySelectorAll('.cel-pop-item:not(:disabled)')];
      if (!itens.length) return;
      const i = itens.indexOf(document.activeElement);
      let n = i;
      if (e.key === 'ArrowDown') n = i < 0 ? 0 : (i + 1) % itens.length;
      else if (e.key === 'ArrowUp') n = i < 0 ? itens.length - 1 : (i - 1 + itens.length) % itens.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = itens.length - 1;
      itens[n].focus();
      return;
    }
    if (e.key === 'Escape') fecharSelectPop(true);
  });
  window.addEventListener('scroll', (e) => {
    if (selPop && selPop.el.contains(e.target)) return;
    posicionarSelectPop();
  }, true);
  window.addEventListener('resize', posicionarSelectPop);

  function iniciarSelects() {
    document.querySelectorAll('select').forEach(sel => {
      if (sel.classList.contains('celula-escala')) return; // células já têm popup próprio (app.js)
      enhance(sel);
    });
  }

  // ---------- Diálogos de confirmação / valor (substituem confirm()/prompt()) ----------
  function abrirDialog({ titulo, corpo, confirmarTexto = 'Confirmar', cancelarTexto = 'Cancelar', perigo = false }) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      overlay.innerHTML = `
        <div class="modal${perigo ? ' modal-perigo' : ''}" role="alertdialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="${perigo ? 'titulo-perigo' : ''}">${esc(titulo)}</h3>
            <button type="button" class="btn btn-sm sc-dialog-fechar" title="Fechar"><svg class="ic" aria-hidden="true"><use href="/icons.svg#ph-x"></use></svg></button>
          </div>
          <div class="modal-body">
            ${corpo}
            <div class="modal-acoes mt-20">
              <button type="button" class="btn sc-dialog-cancelar">${esc(cancelarTexto)}</button>
              <button type="button" class="btn ${perigo ? 'btn-perigo' : 'btn-primary'} sc-dialog-ok">${esc(confirmarTexto)}</button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(overlay);

      const fechar = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); fechar(null); }
        if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && overlay.querySelector('.sc-dialog-valor') === e.target) fechar(overlay.querySelector('.sc-dialog-valor').value);
      };
      document.addEventListener('keydown', onKey, true);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) fechar(null); });
      overlay.querySelector('.sc-dialog-fechar').addEventListener('click', () => fechar(null));
      overlay.querySelector('.sc-dialog-cancelar').addEventListener('click', () => fechar(null));
      overlay.querySelector('.sc-dialog-ok').addEventListener('click', () => fechar(overlay.querySelector('.sc-dialog-valor') ? overlay.querySelector('.sc-dialog-valor').value : true));
      const ok = overlay.querySelector('.sc-dialog-ok');
      ok.focus();
    });
  }

  /** Confirmação estilizada. Retorna Promise<boolean>. */
  function confirmar(titulo, mensagemHtml, opts = {}) {
    return abrirDialog({
      titulo,
      corpo: mensagemHtml ? `<p>${mensagemHtml}</p>` : '',
      confirmarTexto: opts.confirmarTexto || 'Confirmar',
      cancelarTexto: opts.cancelarTexto || 'Cancelar',
      perigo: !!opts.perigo,
    }).then(v => v !== null);
  }

  /** Pede um valor numérico/texto. Retorna Promise<string|null> (null = cancelou). */
  function pedirValor(titulo, mensagemHtml, valorInicial = '') {
    return abrirDialog({
      titulo,
      corpo: `${mensagemHtml ? `<p class="muted">${mensagemHtml}</p>` : ''}
        <label class="field mt-12">Valor
          <input type="text" inputmode="decimal" class="sc-dialog-valor" value="${esc(valorInicial)}" placeholder="0,00" />
        </label>`,
      confirmarTexto: 'Registrar',
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciarSelects);
  else iniciarSelects();

  return { enhance, iniciarSelects, confirmar, pedirValor, fecharSelectPop };
})();