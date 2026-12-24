/** Máquina de estados do "Resumo do mês" do Fluxo (2026-12-18).
 *
 *  Por que existe: duas tentativas anteriores acoplaram o abrir do
 *  toque à posição/altura da lista e o Resumo não expandia no
 *  aparelho. As fragilidades eram três, todas eliminadas aqui:
 *  1. Altura dos módulos dependia de medição (onLayout) dentro de
 *     contêiner com altura 0 — se a medição não viesse, altura
 *     ficava 0 para sempre e o toque parecia morto. Depois, altura
 *     natural sem limite tomava a tela inteira e a lista sumia.
 *     Agora a área tem teto (resumoMesCap) e rola por dentro:
 *     sem medição vale o teto, com medição vale a menor das duas
 *     — abrir nunca depende de medição nem esconde a lista.
 *  2. Abrir o Resumo expande o cabeçalho fixo e encolhe a lista;
 *     a FlashList emite evento de rolagem sintético (reancoragem)
 *     que cancelava a abertura no mesmo instante. Agora, por
 *     400 ms após o toque, evento de rolagem só reancora — nunca
 *     recolhe.
 *  3. O recolhimento comparava com a posição absoluta da lista
 *     (que nasce rolada em "hoje", y grande): aberto pelo toque,
 *     qualquer rolagem já passava do limiar. Agora o recolhimento
 *     é RELATIVO à âncora (posição onde abriu / topo): rolar
 *     160 px para baixo recolhe gradual, voltar expande, topo
 *     sempre expandido.
 *
 *  Funções puras: a tela guarda o estado num ref e sincroniza o
 *  progresso para o shared value do Reanimated. */

export interface ResumoMesState {
  /** Aberto pelo toque (módulos montados). */
  open: boolean;
  /** Recolhido pela rolagem (só a linha aparece). */
  recolhido: boolean;
  /** 0 = expandido, 1 = recolhido de vez. */
  progress: number;
  /** Posição da lista onde o recolhimento começa a contar. */
  anchorY: number | null;
  /** Até quando evento de rolagem é sintético (só reancora). */
  ignoreScrollUntil: number;
}

const IGNORE_AFTER_PRESS_MS = 400;
const IGNORE_AFTER_RESET_MS = 800;

export function resumoMesInitial(): ResumoMesState {
  return { open: false, recolhido: false, progress: 0, anchorY: null, ignoreScrollUntil: 0 };
}

/** Toque na linha: fechado ou recolhido abre NA HORA; expandido fecha. */
export function resumoMesPress(s: ResumoMesState, y: number, now: number): ResumoMesState {
  const expandido = s.open && !s.recolhido;
  if (!expandido) {
    return {
      open: true,
      recolhido: false,
      progress: 0,
      anchorY: y,
      ignoreScrollUntil: now + IGNORE_AFTER_PRESS_MS,
    };
  }
  return {
    open: false,
    recolhido: false,
    progress: 0,
    anchorY: null,
    ignoreScrollUntil: now + IGNORE_AFTER_PRESS_MS,
  };
}

/** Troca de mês/carga: a lista se reposiciona sozinha (vai para
 *  "hoje"); esse reposicionamento não pode recolher o Resumo. */
export function resumoMesResetScroll(s: ResumoMesState, now: number): ResumoMesState {
  return {
    ...s,
    recolhido: false,
    progress: 0,
    anchorY: null,
    ignoreScrollUntil: now + IGNORE_AFTER_RESET_MS,
  };
}

/** Teto da área dos módulos expandidos (2026-12-18): os módulos
 *  vivem no cabeçalho FIXO, fora da lista. Com altura natural eles
 *  ocupavam a tela inteira (Orçamento + Programação + Poupança),
 *  a lista sumia e arrastar sobre os módulos não rolava nada —
 *  sem acesso à tela. Agora a área tem teto e rola por dentro;
 *  a lista sempre sobra visível embaixo. */
export function resumoMesCap(windowH: number): number {
  // 44% da janela, mas sempre sobrando ~380px para hero +
  // carrossel + linha do Resumo + um pedaço da lista + rodapé,
  // mesmo em aparelho baixo.
  return Math.max(180, Math.min(520, Math.round(windowH * 0.44), windowH - 380));
}

/** Altura do contêiner dos módulos: a menor entre a natural e o
 *  teto, encolhendo com o progresso do recolhimento. Sem medição
 *  ainda, vale o teto (nunca 0 nem natural sem limite): abrir
 *  NUNCA depende de medição e nunca toma a tela inteira. A
 *  medição vem do onLayout do conteúdo dentro da rolagem
 *  interna, que dispara mesmo com o contêiner limitado. */
export function resumoMesHeight(progress: number, measuredH: number, capH: number): number {
  'worklet';
  const base = measuredH > 0 ? Math.min(measuredH, capH) : capH;
  return Math.max(0, base * (1 - progress));
}
