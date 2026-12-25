import { create } from 'zustand';
import { api, fmtDateISO, mondayOf } from './lib/util';

// Estado global (zustand) — usuário/sessão, aba ativa, semana compartilhada
// Escala↔Finanças, cache de profissionais/folgas e o "tick" do SSE que
// manda as abas recarregarem quando outra pessoa altera algo.
export const useStore = create((set, get) => ({
  usuario: null, // { id, nome, email, papel }
  carregandoSessao: true,
  erroLogin: '',
  tab: 'escala',
  // No celular (tela estreita), a escala já abre na visão semanal — é a que dá para usar com o polegar.
  vistaEscala:
    typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches
      ? 'semana'
      : 'mes', // 'mes' | 'semana'
  mesAtualISO: fmtDateISO(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
  semanaAtualISO: fmtDateISO(mondayOf(new Date())), // segunda-feira (compartilhada Escala/Finanças)
  profissionais: [],
  folgasPorProf: {}, // profId -> Set(dataISO) (materializado a partir de /api/folgas)
  disponiveisPorData: [], // datas "disponho" registradas (bolinha ● na escala)
  escalaApenasAtualEmDiante: false, // config do admin: profissionais só veem de hoje em diante
  tick: 0, // incrementa a cada evento SSE recebido
  badgePendentes: 0,
  mostrarBoasVindas: false,

  setUsuario: (usuario, opts = {}) =>
    set({ usuario, carregandoSessao: false, erroLogin: '', mostrarBoasVindas: !!opts.boasVindas }),
  limparSessao: (erroLogin = '') => set({ usuario: null, carregandoSessao: false, erroLogin, badgePendentes: 0 }),
  setTab: (tab) => set({ tab }),
  setVistaEscala: (vistaEscala) => set({ vistaEscala }),
  setMesAtualISO: (mesAtualISO) => set({ mesAtualISO }),
  setSemanaAtualISO: (semanaAtualISO) => set({ semanaAtualISO }),
  setMostrarBoasVindas: (mostrarBoasVindas) => set({ mostrarBoasVindas }),
  setBadgePendentes: (badgePendentes) => set({ badgePendentes }),
  bumpTick: () => set((s) => ({ tick: s.tick + 1 })),

  ehAdmin: () => get().usuario?.papel === 'admin',

  async refreshProfissionais() {
    try {
      const rows = await api('/api/profissionais');
      set({ profissionais: rows });
      return rows;
    } catch {
      return get().profissionais;
    }
  },

  async refreshFolgas() {
    try {
      const folgas = await api('/api/folgas');
      const mapa = {};
      for (const f of folgas) {
        if (!mapa[f.prof_id]) mapa[f.prof_id] = new Set();
        mapa[f.prof_id].add(f.data);
      }
      set({ folgasPorProf: mapa });
    } catch { /* mantém o cache */ }
  },

  async refreshDisponiveis() {
    try {
      const rows = await api('/api/solicitacoes?status=registrada');
      set({ disponiveisPorData: rows.map((r) => r.data) });
    } catch { /* papel profissional pode não listar — a bolinha é só um hint */ }
  },

  async refreshConfigEscala() {
    try {
      const r = await api('/api/configuracoes/escala');
      set({ escalaApenasAtualEmDiante: !!r.mostrarApenasAtualEmDiante });
    } catch { /* mantém o estado atual */ }
  },

  async refreshTudo() {
    await Promise.all([get().refreshProfissionais(), get().refreshFolgas(), get().refreshDisponiveis(), get().refreshConfigEscala()]);
  },
}));

// ---------- Diálogos imperativos (confirmar / pedirValor), no lugar de confirm()/prompt() ----------

export const useDialogoStore = create((set) => ({
  confirmacao: null, // { titulo, mensagem(ReactNode), textoConfirmar, perigo, resolver }
  prompt: null, // { titulo, mensagem, valorInicial, resolver }

  abrirConfirmacao: ({ titulo, mensagem, textoConfirmar = 'Confirmar', perigo = false }) =>
    new Promise((resolver) => set({ confirmacao: { titulo, mensagem, textoConfirmar, perigo, resolver } })),
  fecharConfirmacao: (valor) => {
    const atual = useDialogoStore.getState().confirmacao;
    set({ confirmacao: null });
    atual?.resolver(!!valor);
  },

  abrirPrompt: ({ titulo, mensagem, valorInicial = '' }) =>
    new Promise((resolver) => set({ prompt: { titulo, mensagem, valorInicial, resolver } })),
  fecharPrompt: (valor) => {
    const atual = useDialogoStore.getState().prompt;
    set({ prompt: null });
    atual?.resolver(valor === undefined ? null : valor);
  },
}));

export function confirmar(titulo, mensagem, opts = {}) {
  return useDialogoStore.getState().abrirConfirmacao({ titulo, mensagem, ...opts });
}

export function pedirValor(titulo, mensagem, valorInicial = '') {
  return useDialogoStore.getState().abrirPrompt({ titulo, mensagem, valorInicial });
}
