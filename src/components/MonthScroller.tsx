/**
 * MonthScroller — seletor de Mês/Ano do Fluxo e da Fatura
 * (modelo 1 sem "Hoje", aprovado pelo Tiago em 2026-12-24,
 * vídeo v47): card branco irmão dos cards da página, título
 * grande à esquerda ("Dezembro 2026"), setas em círculo
 * verde-suave à direita e, embaixo da divisória fina, os
 * vizinhos por extenso ("Novembro · Janeiro 2027") com a
 * alcinha de arrastar no meio. Sem botão "Hoje" (redundante):
 * dois toques no título voltam ao mês atual.
 *
 * Funções mantidas, nenhuma perdida:
 *  - Setas mudam o mês; no modo ano, mudam o ano. Na ponta do
 *    limite a seta apaga (minMonth = primeiro dado/primeira
 *    fatura; maxMonth = última fatura). Para frente sem teto
 *    onde não há maxMonth (projeção do Fluxo).
 *  - Tocar no vizinho vai direto àquele mês; no modo ano,
 *    tocar num ano vai para janeiro dele (limitado ao
 *    primeiro/último mês navegável). Vizinho além do limite
 *    fica apagado, sem mês inventado (Fatura com dois meses:
 *    um lado apagado, seta da ponta apagada).
 *  - Arrastar a peça (alcina, vizinhos ou título) passa mês a
 *    mês, cruzando o ano; arrasto longo/giro passa mais de um.
 *  - Segurar o título por 1,2s vira ano: sem barrinha
 *    (vídeo aprovado 2026-12-25) — nasce uma pílula areia
 *    atrás SÓ do nome do mês (o ano fica fora dela, a pílula
 *    acompanha o nome: Dezembro/Setembro longas, Maio curta)
 *    enchendo de âmbar forte da esquerda para a direita,
 *    igual ao botão Falta Pagar, com o nome clareando onde a
 *    cor já passou. O mês fica legível até perto do fim e
 *    só então os rótulos trocam (meses sobem e somem, anos
 *    sobem de baixo), sem comer número nenhum. Soltou antes,
 *    a cor volta proporcional pelo mesmo caminho, sem
 *    piscada. Completou, vira ano e a pílula some. Tocar num
 *    ano volta leve pelo caminho inverso.
 *  - Dois toques no título voltam ao mês atual, nos dois modos.
 *  - Ano de referência do vizinho: só some quando vizinho E
 *    centro estão no ano corrente (dez/2026: Novembro sem ano,
 *    Janeiro 2027 com; jan/2027: Dezembro 2026 e Fevereiro
 *    2027, senão perde a referência de onde está).
 *  - Vale Fluxo e Fatura, mesma peça sem divergir (parte é
 *    parte, sem fundir com o cabeçalho/card preto).
 *  - Rolando a lista, o card recolhe FININHO (vídeo v48
 *    aprovado 2026-12-24): vizinhos e divisória somem, o título
 *    encolhe um fio e sobra "Dezembro 2026" + setas; flechas e
 *    botão Data NÃO encolhem nem saem do eixo (print aprovado
 *    2026-12-25: estavam ~2,5dp acima do centro e escalavam
 *    0,8 ao recolher, parecendo desalinhadas/pulando). Seletor
 *    FINO (print aprovado 2026-12-25 à tarde: era mais alto que
 *    o card preto da Fatura com menos informação): expandido
 *    72, fininho 38 — a mesma altura da barra recolhida da
 *    Fatura; título 20 (18 no fininho), Data 26, flechas 27 com
 *    toque na altura toda da faixa; grupo Data + flechas 2dp
 *    para o canto (print aprovado 2026-12-25): a borda direita
 *    do círculo da flecha alinha com o fim do ano do vizinho
 *    direito ("Janeiro 2027"), sem o respiro da área de toque
 *    (31) em volta do círculo (27) desalinhar os dois;
 *    voltando, abre de novo pelo mesmo caminho. Quem manda o
 *    progresso (0 = inteiro, 1 = fininho) é a tela, num shared
 *    value da rolagem dela — a peça mora em overlay sobre a
 *    lista com reserva fixa, igual ao Resumo/card da Fatura,
 *    então a lista ganha o espaço sem mudar de geometria.
 *    No fininho as setas continuam mudando mês/ano e o título
 *    mantém segurar/dois toques/arrastar.
 *  - Botão "⇅ Data" OPCIONAL (Fluxo e Fatura passam
 *    onToggleSort + sortStore, prints aprovados 2026-12-25):
 *    mora no espaço livre entre o título e as setas, continua
 *    na mesma linha no fininho e inverte a ordem dos dias no
 *    encostar. Um botão só por tela, sem redundância: na
 *    Fatura ele saiu de junto ao ITENS para cá. Sensação de
 *    clicado: ordem invertida (menor→maior) preenche o botão
 *    de âmbar forte com texto claro; padrão (maior→menor) é o
 *    areia claro. Quem assina o store é o próprio botão —
 *    inverter repinta botão e lista, nunca a tela.
 *
 * Eficiência: sem barra rolável nem janela de chips — são só
 * os rótulos do centro e dos vizinhos (duas camadas, mês e
 * ano, cruzando no progresso do segurar, driver nativo).
 * Seleção local responde ao toque na hora; o onChange para a
 * tela é coalescido (rajada de toques carrega um mês só, o
 * final). Gestos nativos do gesture-handler: segurar não
 * disputa responder com arrasto nem com a carga da tela.
 */

import React from 'react';
import { View, Text, Pressable, Animated, Easing } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS, interpolate, Extrapolation, useAnimatedStyle, useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { monthOf, todaySP, monthAdd, type Ym } from '../lib/dates';

// Segurar o título por 1,2s vira ano (gesto NATIVO, ver
// cabeçalho das versões anteriores: timer JS/Pressable perdia
// a primeira segurada disputando com a barra e com a carga).
const HOLD_MS = 1200;
// O visual do segurar (pílula enchendo + rótulos virando ano) só arma
// depois disto com o dedo parado: toque de double clique dura
// menos que isso e não pode esmaecer o título — era a confusão
// que o Tiago apontou em 2026-12-25 ("confundindo o double
// click com um negócio"): cada toque do double clique armava o
// segurar e o título desvanecia e voltava duas vezes. Quem
// decide o ano continua sendo o gesto nativo (1,2s do pouso);
// o desenho entra já no progresso certo pelo relógio.
const HOLD_VISUAL_DELAY_MS = 160;
// Volta do ano para os meses: transição leve pelo mesmo
// caminho do segurar, em 0,55s.
const RETURN_MS = 550;
// Dois toques rápidos no título voltam ao mês atual. Janela
// generosa para o segundo toque, curta o bastante para o
// toque simples no ano (janeiro) não demorar a entrar.
const DOUBLE_TAP_MAX_DELAY_MS = 300;
const TAP_MAX_DURATION_MS = 300;
const TAP_MAX_DISTANCE = 24;
// Arrastar: passou disto, anda um mês/ano; cada trecho a mais
// anda outro. Giro rápido com pouco deslocamento também anda.
const DRAG_STEP_PX = 48;
const DRAG_EXTRA_STEP_PX = 90;
const DRAG_FLING_VX = 700;
// Commit coalescido para a tela: toque isolado comita rápido,
// rajada espaça para carregar UM mês, o final.
const COMMIT_DELAY_SINGLE_MS = 70;
const COMMIT_DELAY_MS = 140;
const COMMIT_DELAY_BURST_MS = 210;
const BURST_WINDOW_MS = 450;

/** Quanto o card afina rolando (72 → 38, print fino aprovado
 *  2026-12-25): é o espaço que a lista ganha com a peça
 *  fininha. Com o respiro de 3 acima, a peça inteira mede 75
 *  expandida e 41 fininha nas reservas das telas. */
export const MONTH_SCROLLER_COLLAPSE_DELTA = 34;
/** Rolagem (px) até ficar fininho de vez: gradual, acompanhando
 *  o dedo, já no começo da rolagem (vídeo v48). */
export const MONTH_SCROLLER_COLLAPSE_RANGE = 56;

const MONTH_FULL = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function fullMonthLabel(ym: Ym): string {
  return MONTH_FULL[parseInt(ym.slice(5, 7), 10) - 1] ?? '';
}

type ArrowProps = {
  dir: -1 | 1;
  label: string;
  dimmed: boolean;
  onNudge: (dir: -1 | 1) => void;
};

/** Seta em círculo verde-suave (modelo v47): chevron
 *  verde-escuro grosso; apertando, o círculo acende
 *  verde-escuro com chevron branco. Estado próprio de toque:
 *  apertar não repinta a peça. */
const ScrollerArrow = React.memo(function ScrollerArrow({ dir, label, dimmed, onNudge }: ArrowProps) {
  const [pressed, setPressed] = React.useState(false);
  // Responde no pressIn (dedo pousou = já anda); o onPress que
  // vem atrás é o MESMO toque e não anda de novo. TalkBack
  // ativa sem pressIn: aí o onPress é quem anda.
  const lastPressInAt = React.useRef(0);
  return (
    <Pressable
      onPress={() => { if (Date.now() - lastPressInAt.current >= 1500) onNudge(dir); }}
      onPressIn={() => { setPressed(true); lastPressInAt.current = Date.now(); onNudge(dir); }}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: dimmed }}
      hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
      style={{
        width: 31,
        height: 38,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: dimmed ? 0.35 : 1,
        transform: [{ scale: pressed && !dimmed ? 1.07 : 1 }],
        zIndex: 4,
      }}
    >
      <View
        style={{
          width: 27,
          height: 27,
          borderRadius: 14,
          backgroundColor: pressed && !dimmed ? '#064e3b' : '#e7f4ec',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: 8,
            height: 8,
            borderTopWidth: 2.6,
            borderRightWidth: 2.6,
            borderColor: pressed && !dimmed ? '#ffffff' : '#065f46',
            borderTopRightRadius: 2,
            transform: [
              { rotate: dir > 0 ? '45deg' : '-135deg' },
              { translateX: dir > 0 ? -1.5 : 1.5 },
            ],
          }}
        />
      </View>
    </Pressable>
  );
});

/** Lojinha da ordem dos dias — FONTE ÚNICA (rodada 7 de
 *  otimização, 2026-12-25: era idêntica copiada no Fluxo e na
 *  Fatura). Cada tela cria a SUA instância: inverter numa não
 *  inverte a outra, como sempre foi. Assinada só pelo botão
 *  Data e pela lista da tela — inverter repinta os dois, nunca
 *  a tela inteira. 'desc' = maior→menor (padrão ao abrir),
 *  'asc' = menor→maior (invertido, botão preenchido forte). */
export type SortDir = 'asc' | 'desc';
export function createSortDirStore() {
  let value: SortDir = 'desc';
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => value,
    toggle: () => {
      value = value === 'asc' ? 'desc' : 'asc';
      listeners.forEach((listener) => listener());
    },
  };
}
export type SortDirStore = ReturnType<typeof createSortDirStore>;

/** Botão "⇅ Data" (prints aprovados 2026-12-25, Fluxo e
 *  Fatura): areia, toque instantâneo no encostar, apertando
 *  escurece e encolhe. Invertido, fica PREENCHIDO de âmbar
 *  forte com texto claro — sensação de clicado; no padrão,
 *  areia claro. Estado próprio de toque e assinatura própria
 *  do store: apertar/inverter não repinta a peça nem a tela.
 *  Fica fora da área do título, então não rouba segurar/dois
 *  toques/arrastar dele. Altura 26 nos dois estados do
 *  scroller fino (não encolhe no fininho). */
const ScrollerDataButton = React.memo(function ScrollerDataButton({ onToggle, sortStore }: {
  onToggle: () => void;
  sortStore?: SortDirStore;
}) {
  const [pressed, setPressed] = React.useState(false);
  const sortDir = React.useSyncExternalStore(
    sortStore?.subscribe ?? (() => () => undefined),
    sortStore?.getSnapshot ?? (() => 'desc' as const),
    sortStore?.getSnapshot ?? (() => 'desc' as const),
  );
  const active = sortDir === 'asc';
  // Inverte no pressIn (dedo pousou = já inverteu); o onPress
  // que vem atrás é o MESMO toque e não inverte de novo.
  // TalkBack ativa sem pressIn: aí o onPress é quem inverte.
  const lastPressInAt = React.useRef(0);
  return (
    <Pressable
      onPress={() => { if (Date.now() - lastPressInAt.current >= 1000) onToggle(); }}
      onPressIn={() => { setPressed(true); lastPressInAt.current = Date.now(); onToggle(); }}
      onPressOut={() => setPressed(false)}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel="Ordenar por data. Toque para inverter."
      accessibilityState={{ selected: active }}
      style={{
        backgroundColor: active
          ? (pressed ? '#92400E' : '#B45309')
          : (pressed ? '#ECD9AC' : '#F5EAD2'),
        borderWidth: 1, borderColor: active ? '#92400E' : '#E7D3A8',
        borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4,
        // Sombra de apertado do print aprovado: só no clicado,
        // sem confundir com o feedback momentâneo do toque.
        shadowColor: '#92400E',
        shadowOpacity: active ? 0.35 : 0,
        shadowRadius: 3,
        shadowOffset: { width: 0, height: 1 },
        elevation: active ? 2 : 0,
        transform: [{ scale: pressed ? 0.94 : 1 }],
        zIndex: 4,
      }}
    >
      <Text style={{
        fontSize: 12.5, lineHeight: 16, fontWeight: '800',
        color: active ? '#FFF7E6' : '#92600A',
      }}>
        {'⇅  Data'}
      </Text>
    </Pressable>
  );
});

function MonthScrollerBase({ value, onChange, minMonth, maxMonth, collapseProgress, onToggleSort, sortStore }: {
  value: Ym;
  onChange: (ym: Ym) => void;
  /** Progresso do recolhimento ao rolar a lista da tela
   *  (0 = card inteiro, 1 = fininho), na thread nativa.
   *  Sem ele, a peça fica inteira (ex.: mês sem fatura). */
  collapseProgress?: SharedValue<number>;
  /** Mês mais antigo navegável: primeiro mês com dado no Fluxo,
   *  primeira fatura na Fatura. A peça PARA nele. */
  minMonth?: Ym;
  /** Mês mais recente navegável (última fatura): mês sem fatura
   *  não é alcançável por seta, toque ou arrasto. Sem ele
   *  (Fluxo), futuro sem teto. */
  maxMonth?: Ym;
  /** Inversão da ordem dos dias (botão "⇅ Data" entre título e
   *  setas). Fluxo e Fatura passam; sem a prop, o botão não
   *  aparece (ex.: mês sem fatura). */
  onToggleSort?: () => void;
  /** Store da ordem para o estado clicado do botão; quem
   *  assina é só o botão, a peça não repinta ao inverter. */
  sortStore?: SortDirStore;
}) {
  const current = monthOf(todaySP());
  const currentYear = parseInt(current.slice(0, 4), 10);
  const minYear = minMonth ? parseInt(minMonth.slice(0, 4), 10) : null;
  const maxYear = maxMonth ? parseInt(maxMonth.slice(0, 4), 10) : null;

  const [mode, setMode] = React.useState<'month' | 'year'>('month');
  // Seleção LOCAL: responde ao toque na hora, antes de a tela
  // terminar de carregar o mês. `value` é o mês já comitado.
  const [localMonth, setLocalMonth] = React.useState<Ym>(value);
  const [yearCursor, setYearCursor] = React.useState(parseInt(value.slice(0, 4), 10));
  const [pillVisible, setPillVisible] = React.useState(false);
  // Largura real do nome do mês (onTextLayout): a pílula do
  // segurar acompanha o nome, o ano fica fora dela.
  const [monthNameW, setMonthNameW] = React.useState(0);

  // Refs espelho síncronos: toque repetido avança a cada toque
  // mesmo sem render no meio.
  const modeRef = React.useRef(mode);
  const localMonthRef = React.useRef(localMonth);
  const yearCursorRef = React.useRef(yearCursor);
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const limitsRef = React.useRef({ minMonth, maxMonth });
  limitsRef.current = { minMonth, maxMonth };

  // Progresso do segurar: 0 = meses, 1 = anos. É o MESMO valor
  // que enche a pílula atrás do nome do mês e cruza as
  // camadas de rótulos.
  const holdProgress = React.useRef(new Animated.Value(0)).current;
  // Opacidade da pílula: cheia segurando/voltando; ao completar
  // e virar ano ela some desvanecendo (vídeo aprovado), sem
  // sumir de uma vez sobre o ano que acabou de nascer.
  const pillOpacity = React.useRef(new Animated.Value(1)).current;
  // Deslize horizontal dos rótulos (arrasto seguindo o dedo e
  // entrada do mês/ano novo ao trocar).
  const slideX = React.useRef(new Animated.Value(0)).current;
  const labelOpacity = React.useRef(new Animated.Value(1)).current;
  const holdPhaseRef = React.useRef<
    | { kind: 'idle' }
    | { kind: 'holding'; startedAt: number; from: number }
    | { kind: 'returning'; startedAt: number; from: number; duration: number; smooth: boolean }
  >({ kind: 'idle' });
  const lastLongPressAt = React.useRef(0);
  const holdArmTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomWRef = React.useRef(0);

  // Commit coalescido para a tela.
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const burstRef = React.useRef({ count: 0, lastAt: 0 });
  const pendingCommitRef = React.useRef<Ym | null>(null);
  const lastCommittedRef = React.useRef<Ym>(value);

  const flushCommit = React.useCallback(() => {
    if (commitTimerRef.current) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const target = pendingCommitRef.current;
    pendingCommitRef.current = null;
    burstRef.current = { count: 0, lastAt: 0 };
    if (target && target !== lastCommittedRef.current) {
      lastCommittedRef.current = target;
      onChangeRef.current(target);
    }
  }, []);

  const scheduleCommit = React.useCallback((ym: Ym) => {
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    const now = Date.now();
    burstRef.current = now - burstRef.current.lastAt < BURST_WINDOW_MS
      ? { count: burstRef.current.count + 1, lastAt: now }
      : { count: 1, lastAt: now };
    if (ym === lastCommittedRef.current) {
      pendingCommitRef.current = null;
      commitTimerRef.current = null;
      return;
    }
    pendingCommitRef.current = ym;
    const delay = burstRef.current.count <= 1
      ? COMMIT_DELAY_SINGLE_MS
      : burstRef.current.count === 2 ? COMMIT_DELAY_MS : COMMIT_DELAY_BURST_MS;
    commitTimerRef.current = setTimeout(flushCommit, delay);
  }, [flushCommit]);

  React.useEffect(() => () => {
    if (holdArmTimerRef.current) clearTimeout(holdArmTimerRef.current);
    flushCommit();
    holdProgress.stopAnimation();
    slideX.stopAnimation();
    labelOpacity.stopAnimation();
  }, [flushCommit, holdProgress, slideX, labelOpacity]);

  /** Rótulos novos entram deslizando do lado do sentido. */
  const slideIn = React.useCallback((dir: number) => {
    if (dir === 0) return;
    slideX.stopAnimation();
    labelOpacity.stopAnimation();
    slideX.setValue(dir * 20);
    labelOpacity.setValue(0.25);
    Animated.parallel([
      Animated.timing(slideX, { toValue: 0, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(labelOpacity, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
  }, [slideX, labelOpacity]);

  const clampMonth = React.useCallback((ym: Ym): Ym => {
    const { minMonth: min, maxMonth: max } = limitsRef.current;
    if (min && ym < min) return min;
    if (max && ym > max) return max;
    return ym;
  }, []);

  /** Seleciona o mês NA HORA; a tela recebe coalescido. */
  const selectMonth = React.useCallback((ym: Ym, opts: { commit: 'debounce' | 'now'; dir?: number }) => {
    const target = clampMonth(ym);
    if (target === localMonthRef.current) return;
    localMonthRef.current = target;
    setLocalMonth(target);
    if (opts.dir) slideIn(opts.dir);
    if (opts.commit === 'debounce') scheduleCommit(target);
    else {
      pendingCommitRef.current = target;
      flushCommit();
    }
  }, [clampMonth, scheduleCommit, flushCommit, slideIn]);

  const selectYear = React.useCallback((year: number, dir: number) => {
    const { minMonth: min, maxMonth: max } = limitsRef.current;
    let target = year;
    if (min && target < parseInt(min.slice(0, 4), 10)) target = parseInt(min.slice(0, 4), 10);
    if (max && target > parseInt(max.slice(0, 4), 10)) target = parseInt(max.slice(0, 4), 10);
    if (target === yearCursorRef.current) return;
    yearCursorRef.current = target;
    setYearCursor(target);
    slideIn(dir);
  }, [slideIn]);

  // Progresso estimado pelo relógio: quem decide que segurou
  // tempo suficiente é o gesto nativo, isto é só o desenho
  // (soltar antes volta proporcional; segurar de novo no meio
  // da volta retoma de onde está).
  const holdProgressNow = React.useCallback((): number => {
    const phase = holdPhaseRef.current;
    if (phase.kind === 'idle') return modeRef.current === 'year' ? 1 : 0;
    const elapsed = Date.now() - phase.startedAt;
    if (phase.kind === 'holding') {
      return Math.min(1, phase.from + elapsed / HOLD_MS);
    }
    const t = Math.min(1, elapsed / phase.duration);
    const eased = phase.smooth ? t * t * (3 - 2 * t) : t;
    return Math.max(0, phase.from * (1 - eased));
  }, []);

  const resetHold = React.useCallback(() => {
    holdPhaseRef.current = { kind: 'idle' };
    holdProgress.stopAnimation();
    holdProgress.setValue(modeRef.current === 'year' ? 1 : 0);
    pillOpacity.stopAnimation();
    // Sem restaurar a opacidade aqui: a pílula ainda está
    // montada até o render seguinte e voltaria âmbar por um
    // frame (a piscada ao soltar, vídeo 2026-12-25 18:32).
    // Quem arma o próximo segurar restaura antes de mostrar.
    setPillVisible(false);
  }, [holdProgress, pillOpacity]);

  // Soltou antes de completar (ou arrastou/seta interrompeu):
  // os rótulos voltam pelo mesmo caminho, proporcional.
  const cancelHold = React.useCallback(() => {
    if (holdArmTimerRef.current) {
      clearTimeout(holdArmTimerRef.current);
      holdArmTimerRef.current = null;
    }
    const phase = holdPhaseRef.current;
    if (phase.kind !== 'holding') return;
    const progress = holdProgressNow();
    if (progress <= 0.01) {
      resetHold();
      return;
    }
    const duration = Math.max(80, progress * HOLD_MS);
    holdPhaseRef.current = { kind: 'returning', startedAt: Date.now(), from: progress, duration, smooth: false };
    holdProgress.stopAnimation();
    holdProgress.setValue(progress);
    Animated.timing(holdProgress, {
      toValue: 0,
      duration,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && holdPhaseRef.current.kind === 'returning') {
        holdPhaseRef.current = { kind: 'idle' };
        setPillVisible(false);
      }
    });
  }, [holdProgress, holdProgressNow, resetHold]);

  // Volta do ano para os meses: progresso desce leve de 1 a 0,
  // meses entram de cima e anos saem para baixo.
  const startReturnTransition = React.useCallback(() => {
    holdPhaseRef.current = { kind: 'returning', startedAt: Date.now(), from: 1, duration: RETURN_MS, smooth: true };
    pillOpacity.stopAnimation();
    // Idem resetHold: nada de opacidade 1 com a pílula montada.
    setPillVisible(false);
    holdProgress.stopAnimation();
    holdProgress.setValue(1);
    Animated.timing(holdProgress, {
      toValue: 0,
      duration: RETURN_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && holdPhaseRef.current.kind === 'returning') {
        holdPhaseRef.current = { kind: 'idle' };
      }
    });
  }, [holdProgress, pillOpacity]);

  // Segurar o título por 1,2s vira ANO: ao completar, os
  // rótulos já são os anos — trocar de modo é o mesmo desenho.
  const enterYearMode = React.useCallback(() => {
    if (modeRef.current !== 'month') return;
    if (holdArmTimerRef.current) {
      clearTimeout(holdArmTimerRef.current);
      holdArmTimerRef.current = null;
    }
    lastLongPressAt.current = Date.now();
    holdPhaseRef.current = { kind: 'idle' };
    holdProgress.stopAnimation();
    holdProgress.setValue(1);
    // Completou: virou ano e a pílula some desvanecendo sobre
    // ele (vídeo aprovado), sem piscada.
    pillOpacity.stopAnimation();
    pillOpacity.setValue(1);
    Animated.timing(pillOpacity, {
      toValue: 0, duration: 500, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }).start(({ finished }) => {
      // Só desmonta, sem restaurar a opacidade: restaurar com
      // a pílula ainda montada fazia ela voltar âmbar por um
      // frame ao soltar (piscada do vídeo 2026-12-25 18:32).
      // O próximo segurar restaura antes de mostrar de novo.
      if (finished) setPillVisible(false);
    });
    modeRef.current = 'year';
    setMode('year');
  }, [holdProgress, pillOpacity]);

  // Dedo parado no título: pílula e rótulos andam juntos. A
  // camada de anos nasce no ano do mês do centro. O progresso
  // nasce onde o relógio já está (o visual arma com atraso, o
  // gesto conta do pouso) e a animação dura só o restante.
  const armHoldVisual = React.useCallback((elapsedMs: number) => {
    if (modeRef.current !== 'month') return;
    if (holdPhaseRef.current.kind === 'holding') return;
    const year = parseInt(localMonthRef.current.slice(0, 4), 10);
    yearCursorRef.current = year;
    setYearCursor(year);
    const from = Math.max(holdProgressNow(), Math.min(1, elapsedMs / HOLD_MS));
    pillOpacity.stopAnimation();
    pillOpacity.setValue(1);
    setPillVisible(true);
    holdPhaseRef.current = { kind: 'holding', startedAt: Date.now(), from };
    holdProgress.stopAnimation();
    holdProgress.setValue(from);
    Animated.timing(holdProgress, {
      toValue: 1,
      duration: Math.max(1, (1 - from) * HOLD_MS),
      easing: Easing.linear,
      useNativeDriver: true,
    }).start();
  }, [holdProgress, holdProgressNow, pillOpacity]);

  // Dedo pousou: agenda o visual. Soltou antes (toque/double
  // clique) ou arrastou, o cancelHold desarma e nada esmaece.
  const scheduleHoldVisual = React.useCallback(() => {
    if (modeRef.current !== 'month') return;
    if (holdArmTimerRef.current) clearTimeout(holdArmTimerRef.current);
    const beganAt = Date.now();
    holdArmTimerRef.current = setTimeout(() => {
      holdArmTimerRef.current = null;
      armHoldVisual(Date.now() - beganAt);
    }, HOLD_VISUAL_DELAY_MS);
  }, [armHoldVisual]);

  // Tocar num ano vai direto para JANEIRO dele, limitado ao
  // primeiro/último mês navegável.
  const exitYearMode = React.useCallback((year: number) => {
    if (modeRef.current !== 'year') return;
    const { minMonth: min, maxMonth: max } = limitsRef.current;
    if (min && year < parseInt(min.slice(0, 4), 10)) return;
    if (max && year > parseInt(max.slice(0, 4), 10)) return;
    yearCursorRef.current = year;
    setYearCursor(year);
    modeRef.current = 'month';
    setMode('month');
    selectMonth(`${year}-01` as Ym, { commit: 'now' });
    startReturnTransition();
  }, [selectMonth, startReturnTransition]);

  // DOIS TOQUES no título voltam ao MÊS ATUAL (substitui o
  // botão "Hoje"), nos dois modos, limitado aos limites.
  const goCurrentMonth = React.useCallback(() => {
    if (holdArmTimerRef.current) {
      clearTimeout(holdArmTimerRef.current);
      holdArmTimerRef.current = null;
    }
    const target = clampMonth(current);
    if (modeRef.current === 'year') {
      const wasCurrentYear = yearCursorRef.current === currentYear;
      yearCursorRef.current = currentYear;
      setYearCursor(currentYear);
      modeRef.current = 'month';
      setMode('month');
      selectMonth(target, { commit: 'now' });
      // Volta leve só se o ano do centro já é o corrente
      // (rótulos contínuos); vindo de outro ano é salto.
      if (wasCurrentYear) startReturnTransition();
      else resetHold();
    } else {
      // Salto para o mês atual não desliza nem esmaece rótulo:
      // slideIn é entrada de vizinho; no double clique ele
      // somava ao pulo da lista. Visual do segurar zera na hora.
      resetHold();
      selectMonth(target, { commit: 'now' });
    }
  }, [clampMonth, current, currentYear, selectMonth, startReturnTransition, resetHold]);

  // Toque simples no título: no modo ano entra em janeiro do
  // ano do centro; no modo mês não faz nada (já é o mês).
  const titleSingleTap = React.useCallback(() => {
    if (Date.now() - lastLongPressAt.current < 600) return;
    if (modeRef.current === 'year') exitYearMode(yearCursorRef.current);
  }, [exitYearMode]);

  const nudge = React.useCallback((dir: -1 | 1) => {
    cancelHold();
    if (modeRef.current === 'year') {
      selectYear(yearCursorRef.current + dir, dir);
    } else {
      selectMonth(monthAdd(localMonthRef.current, dir), { commit: 'debounce', dir });
    }
  }, [cancelHold, selectYear, selectMonth]);

  // Tocar no vizinho: mês vizinho direto; ano vizinho, janeiro
  // dele. Além do limite, nada (vizinho apagado).
  const tapNeighbor = React.useCallback((side: -1 | 1) => {
    cancelHold();
    if (modeRef.current === 'year') {
      exitYearMode(yearCursorRef.current + side);
    } else {
      selectMonth(monthAdd(localMonthRef.current, side), { commit: 'debounce', dir: side });
    }
  }, [cancelHold, exitYearMode, selectMonth]);

  const tapNeighborZone = React.useCallback((x: number) => {
    const w = bottomWRef.current;
    if (w <= 0) return;
    if (x < w * 0.4) tapNeighbor(-1);
    else if (x > w * 0.6) tapNeighbor(1);
  }, [tapNeighbor]);

  // Arrastar: rótulos seguem o dedo com resistência; ao
  // soltar, anda os meses/anos do deslocamento (e do giro).
  const dragUpdate = React.useCallback((dx: number) => {
    slideX.stopAnimation();
    labelOpacity.stopAnimation();
    slideX.setValue(Math.max(-30, Math.min(30, dx * 0.4)));
    labelOpacity.setValue(Math.max(0.55, 1 - Math.abs(dx) / 500));
  }, [slideX, labelOpacity]);

  const dragEnd = React.useCallback((dx: number, vx: number, success: boolean) => {
    let steps = 0;
    if (success) {
      const adx = Math.abs(dx);
      if (adx >= DRAG_STEP_PX) {
        steps = 1 + Math.floor((adx - DRAG_STEP_PX) / DRAG_EXTRA_STEP_PX);
      } else if (adx >= 18 && Math.abs(vx) >= DRAG_FLING_VX) {
        steps = 1;
      }
      if (dx > 0) steps = -steps; // arrastar para a direita volta
    }
    if (steps === 0) {
      Animated.parallel([
        Animated.timing(slideX, { toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(labelOpacity, { toValue: 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      ]).start();
      return;
    }
    const dir = Math.sign(steps);
    const beforeMonth = localMonthRef.current;
    const beforeYear = yearCursorRef.current;
    if (modeRef.current === 'year') {
      selectYear(yearCursorRef.current + steps, dir);
    } else {
      selectMonth(monthAdd(localMonthRef.current, steps), { commit: 'debounce', dir });
    }
    // No limite, a seleção não muda e slideIn não roda: os
    // rótulos voltam para o lugar do mesmo jeito.
    if (localMonthRef.current === beforeMonth && yearCursorRef.current === beforeYear) {
      Animated.parallel([
        Animated.timing(slideX, { toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(labelOpacity, { toValue: 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      ]).start();
    }
  }, [slideX, labelOpacity, selectYear, selectMonth]);

  const dragBegin = React.useCallback(() => {
    cancelHold();
  }, [cancelHold]);

  // Gestos NATIVOS do título, compostos:
  //  - Race: segurar 1,2s disputa com toques e arrasto — quem
  //    completar primeiro ganha. Arrastar (≥14px) mata a
  //    segurada; segurar parado não vira toque ao soltar.
  //  - Exclusive(dois toques, toque simples): o simples só
  //    confirma depois que o duplo falha, senão o primeiro
  //    toque de um duplo no modo ano cairia em janeiro.
  const titleGesture = React.useMemo(() => {
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDuration(TAP_MAX_DURATION_MS)
      .maxDelay(DOUBLE_TAP_MAX_DELAY_MS)
      .maxDistance(TAP_MAX_DISTANCE)
      .shouldCancelWhenOutside(false)
      .onStart(() => { runOnJS(goCurrentMonth)(); });
    const singleTap = Gesture.Tap()
      .numberOfTaps(1)
      .maxDuration(1000)
      .maxDistance(TAP_MAX_DISTANCE)
      .shouldCancelWhenOutside(false)
      .onStart(() => { runOnJS(titleSingleTap)(); });
    const hold = Gesture.LongPress()
      .minDuration(HOLD_MS)
      .maxDistance(90)
      .shouldCancelWhenOutside(false)
      .onBegin(() => { runOnJS(scheduleHoldVisual)(); })
      .onStart(() => { runOnJS(enterYearMode)(); })
      .onFinalize(() => { runOnJS(cancelHold)(); });
    const pan = Gesture.Pan()
      .minDistance(14)
      .shouldCancelWhenOutside(false)
      .onStart(() => { runOnJS(dragBegin)(); })
      .onUpdate((e) => { runOnJS(dragUpdate)(e.translationX); })
      .onFinalize((e, success) => { runOnJS(dragEnd)(e.translationX, e.velocityX, success); });
    return Gesture.Race(Gesture.Exclusive(doubleTap, singleTap), hold, pan);
  }, [goCurrentMonth, titleSingleTap, scheduleHoldVisual, enterYearMode, cancelHold, dragBegin, dragUpdate, dragEnd]);

  // Vizinhos/alcina: arrastar passa mês/ano, tocar no vizinho
  // vai direto a ele.
  const bottomGesture = React.useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(14)
      .shouldCancelWhenOutside(false)
      .onStart(() => { runOnJS(dragBegin)(); })
      .onUpdate((e) => { runOnJS(dragUpdate)(e.translationX); })
      .onFinalize((e, success) => { runOnJS(dragEnd)(e.translationX, e.velocityX, success); });
    const tap = Gesture.Tap()
      .numberOfTaps(1)
      .maxDuration(TAP_MAX_DURATION_MS)
      .maxDistance(TAP_MAX_DISTANCE)
      .shouldCancelWhenOutside(false)
      .onStart((e) => { runOnJS(tapNeighborZone)(e.x); });
    return Gesture.Race(pan, tap);
  }, [dragBegin, dragUpdate, dragEnd, tapNeighborZone]);

  // Mudança de mês vinda de FORA: adota. Eco do nosso próprio
  // commit é ignorado — o usuário pode já ter tocado adiante.
  React.useEffect(() => {
    if (value === localMonthRef.current) {
      lastCommittedRef.current = value;
      return;
    }
    if (value === lastCommittedRef.current) return;
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    pendingCommitRef.current = null;
    lastCommittedRef.current = value;
    localMonthRef.current = value;
    setLocalMonth(value);
    if (modeRef.current === 'year') {
      const year = parseInt(value.slice(0, 4), 10);
      yearCursorRef.current = year;
      setYearCursor(year);
    }
  }, [value]);

  // Camadas mês × ano cruzando no progresso do segurar:
  // meses sobem e somem, anos sobem de baixo (odômetro leve),
  // card, setas e divisória parados.
  // Cruzamento do vídeo aprovado: o mês fica legível dentro
  // da pílula até perto do fim (some entre 72% e 90% do
  // segurar) e o ano só nasce no trecho final (82%→100%).
  const monthLayerOpacity = holdProgress.interpolate({
    inputRange: [0, 0.72, 0.9, 1], outputRange: [1, 1, 0, 0], extrapolate: 'clamp',
  });
  const monthLayerY = holdProgress.interpolate({
    inputRange: [0, 0.72, 1], outputRange: [0, 0, -8], extrapolate: 'clamp',
  });
  const yearLayerOpacity = holdProgress.interpolate({
    inputRange: [0, 0.82, 1], outputRange: [0, 0, 1], extrapolate: 'clamp',
  });
  const yearLayerY = holdProgress.interpolate({
    inputRange: [0, 0.82, 1], outputRange: [8, 8, 0], extrapolate: 'clamp',
  });
  // Recorte do nome claro sobre a parte já enchida da pílula:
  // o recipiente encolhe com o progresso e o texto dentro
  // compensa na mesma proporção — o nome não deforma, só é
  // revelado onde o âmbar forte já passou (driver nativo).
  const pillClipScale = holdProgress.interpolate({
    inputRange: [0, 1], outputRange: [0.02, 1], extrapolate: 'clamp',
  });
  const pillClipInnerScale = Animated.divide(1, pillClipScale);

  // Recolhimento ao rolar (v48): só altura/opacidade/escala na
  // thread nativa — nenhum layout da lista, nenhum estado novo.
  const fallbackCollapse = useSharedValue(0);
  const collapse = collapseProgress ?? fallbackCollapse;
  const cardCollapseStyle = useAnimatedStyle(() => ({
    height: interpolate(collapse.value, [0, 1], [72, 72 - MONTH_SCROLLER_COLLAPSE_DELTA], Extrapolation.CLAMP),
    // Fininho: linha do título (27) centrada no card de 38 —
    // paddingTop 5,5 põe o eixo em 19, o centro do card, o
    // mesmo eixo do expandido (7 + 13,5 = 20,5 de 72 com a
    // linha em 27: título/Data/flechas não pulam ao recolher).
    paddingTop: interpolate(collapse.value, [0, 1], [7, 5.5], Extrapolation.CLAMP),
    borderRadius: interpolate(collapse.value, [0, 1], [18, 19], Extrapolation.CLAMP),
  }), [collapse]);
  const titleCollapseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(collapse.value, [0, 1], [1, 0.9], Extrapolation.CLAMP) }],
  }), [collapse]);
  // Flechas e botão Data não encolhem ao recolher (print
  // aprovado 2026-12-25): mesmo tamanho (27/26) e mesmo lugar nos
  // dois estados, sem pulo — só título e vizinhos recolhem.
  const dividerCollapseStyle = useAnimatedStyle(() => ({
    opacity: interpolate(collapse.value, [0, 0.7], [1, 0], Extrapolation.CLAMP),
    marginTop: interpolate(collapse.value, [0, 1], [5, 2], Extrapolation.CLAMP),
  }), [collapse]);
  const bottomCollapseStyle = useAnimatedStyle(() => ({
    height: interpolate(collapse.value, [0, 1], [26, 0], Extrapolation.CLAMP),
    opacity: interpolate(collapse.value, [0, 0.7], [1, 0], Extrapolation.CLAMP),
  }), [collapse]);

  const localYear = parseInt(localMonth.slice(0, 4), 10);
  const prevMonth = monthAdd(localMonth, -1);
  const nextMonth = monthAdd(localMonth, 1);
  // Ano de referência do vizinho: só some com vizinho E centro
  // no ano corrente.
  const neighborYearLabel = (ym: Ym): string | undefined => {
    const y = parseInt(ym.slice(0, 4), 10);
    return y === currentYear && localYear === currentYear ? undefined : String(y);
  };
  const prevDimmed = mode === 'year'
    ? minYear != null && yearCursor <= minYear
    : !!minMonth && prevMonth < minMonth;
  const nextDimmed = mode === 'year'
    ? maxYear != null && yearCursor >= maxYear
    : !!maxMonth && nextMonth > maxMonth;
  const prevMonthDimmed = !!minMonth && prevMonth < minMonth;
  const nextMonthDimmed = !!maxMonth && nextMonth > maxMonth;
  const prevYearDimmed = minYear != null && yearCursor - 1 < minYear;
  const nextYearDimmed = maxYear != null && yearCursor + 1 > maxYear;

  const titleStyle = {
    color: '#064e3b',
    fontSize: 20,
    lineHeight: 23,
    fontWeight: '800' as const,
    letterSpacing: -0.35,
    includeFontPadding: false,
  };
  const titleYearStyle = {
    color: '#94a3b8',
    fontSize: 11.5,
    fontWeight: '700' as const,
    letterSpacing: 0.2,
  };
  const neighborStyle = {
    color: '#64748b',
    fontSize: 11.5,
    lineHeight: 14,
    fontWeight: '600' as const,
    includeFontPadding: false,
  };
  const neighborYearStyle = {
    color: '#94a3b8',
    fontSize: 10,
    fontWeight: '700' as const,
    letterSpacing: 0.15,
  };

  const neighborLabel = (text: string, yearLabel: string | undefined, dimmed: boolean, align: 'left' | 'right') => (
    <Text
      numberOfLines={1}
      style={{ ...neighborStyle, textAlign: align, opacity: dimmed ? 0.35 : 1 }}
    >
      {text}
      {yearLabel ? <Text style={neighborYearStyle}>{`  ${yearLabel}`}</Text> : null}
    </Text>
  );

  // Pílula do segurar: nome do mês + respiro de 8 de cada
  // lado, o ano fora dela (vídeo aprovado 2026-12-25).
  const pillW = (monthNameW > 0 ? monthNameW : 93) + 16;

  return (
    <View style={{ paddingTop: 3 }}>
      <Reanimated.View
        style={[{
          borderWidth: 1,
          borderColor: '#d7e0ea',
          paddingHorizontal: 13,
          overflow: 'hidden',
          elevation: 2,
          shadowColor: '#0f172a',
          shadowOpacity: 0.07,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
        }, cardCollapseStyle]}
      >
        <LinearGradient
          pointerEvents="none"
          colors={['#ffffff', '#fbfdfc']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        {/* Linha do título: título à esquerda, setas à direita.
            Sem "Hoje" — dois toques no título voltam ao atual. */}
        <View style={{ height: 27, flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1, height: 27, marginRight: 8 }}>
            <Reanimated.View
              pointerEvents="none"
              style={[{
                position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
                transformOrigin: 'left center',
              }, titleCollapseStyle]}
            >
            {/* Pílula do segurar atrás SÓ do nome do mês (ano
                fora dela): areia parada, enchendo de âmbar forte
                da esquerda para a direita com o progresso, igual
                ao botão Falta Pagar. Parado, não existe. Não
                cruza com os rótulos: fica cheia até completar e
                some desvanecendo sobre o ano. */}
            {pillVisible ? (
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute', left: -8, top: -2, width: pillW, height: 31,
                  borderRadius: 999, backgroundColor: '#FEF3C7', overflow: 'hidden',
                  opacity: Animated.multiply(labelOpacity, pillOpacity),
                  transform: [{ translateX: slideX }],
                }}
              >
                <Animated.View
                  style={{
                    position: 'absolute', left: 0, top: 0, bottom: 0, width: pillW,
                    transformOrigin: 'left center',
                    transform: [{ scaleX: holdProgress }],
                  }}
                >
                  <LinearGradient
                    colors={['#92400E', '#D97706']}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={{ flex: 1 }}
                  />
                </Animated.View>
              </Animated.View>
            ) : null}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute', left: 0, right: 0, top: 2,
                opacity: Animated.multiply(labelOpacity, monthLayerOpacity),
                transform: [{ translateX: slideX }, { translateY: monthLayerY }],
              }}
            >
              {/* Nome e ano em textos irmãos na mesma linha de
                  base: a largura real do nome (onTextLayout)
                  manda no tamanho da pílula, o ano fica fora
                  dela. Com o botão Data, mês de nome longo
                  (Fevereiro) encolhe um fio em vez de cortar o
                  ano; sem botão (mês sem fatura), como sempre. */}
              <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit={!!onToggleSort}
                  minimumFontScale={0.82}
                  onTextLayout={(e) => {
                    const w = e.nativeEvent.lines[0]?.width ?? 0;
                    if (w > 0 && Math.abs(w - monthNameW) > 0.5) setMonthNameW(w);
                  }}
                  style={{ ...titleStyle, flexShrink: 1 }}
                >
                  {fullMonthLabel(localMonth)}
                </Text>
                <Text numberOfLines={1} style={{ ...titleYearStyle, marginLeft: 6, flexShrink: 0 }}>
                  {String(localYear)}
                </Text>
              </View>
            </Animated.View>
            {/* Nome claro recortado onde o âmbar já passou:
                mesmo lugar e tamanho do nome escuro, revelado
                pelo progresso sem deformar. */}
            {pillVisible ? (
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute', left: -8, top: -2, width: pillW, height: 31,
                  overflow: 'hidden',
                  opacity: Animated.multiply(
                    Animated.multiply(labelOpacity, pillOpacity),
                    monthLayerOpacity,
                  ),
                  transformOrigin: 'left center',
                  transform: [{ translateX: slideX }, { scaleX: pillClipScale }],
                }}
              >
                <Animated.View
                  style={{
                    width: pillW, height: 31, justifyContent: 'center', paddingLeft: 8,
                    transformOrigin: 'left center',
                    transform: [{ scaleX: pillClipInnerScale }],
                  }}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit={!!onToggleSort}
                    minimumFontScale={0.82}
                    style={{ ...titleStyle, color: '#FFFBEB' }}
                  >
                    {fullMonthLabel(localMonth)}
                  </Text>
                </Animated.View>
              </Animated.View>
            ) : null}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute', left: 0, right: 0, top: 2,
                opacity: Animated.multiply(labelOpacity, yearLayerOpacity),
                transform: [{ translateX: slideX }, { translateY: yearLayerY }],
              }}
            >
              <Text numberOfLines={1} style={titleStyle}>{String(yearCursor)}</Text>
            </Animated.View>
            </Reanimated.View>
            {/* Dona do toque no título: segurar vira ano, dois
                toques voltam ao mês atual, toque no ano entra
                em janeiro, arrastar passa mês/ano. */}
            <GestureDetector gesture={titleGesture}>
              <View
                accessible
                accessibilityRole="button"
                accessibilityLabel={mode === 'year'
                  ? `Ano ${yearCursor}. Tocar para janeiro. Dois toques para voltar ao mês atual`
                  : `Mês ${fullMonthLabel(localMonth)} de ${localYear}. Segurar para escolher o ano. Dois toques para voltar ao mês atual`}
                accessibilityActions={[
                  { name: 'activate', label: mode === 'year' ? 'Ir para janeiro' : 'Escolher o ano' },
                  { name: 'voltarMesAtual', label: 'Voltar ao mês atual' },
                ]}
                onAccessibilityAction={(e) => {
                  if (e.nativeEvent.actionName === 'voltarMesAtual') goCurrentMonth();
                  else if (mode === 'year') exitYearMode(yearCursor);
                  else enterYearMode();
                }}
                style={{ position: 'absolute', left: 0, top: -5.5, width: '100%', height: 38, zIndex: 3 }}
              />
            </GestureDetector>
          </View>
          {/* Grupo Data + flechas 2dp para o canto (print
              aprovado 2026-12-25): o círculo da flecha (27)
              centrado na área de toque (31) terminava 2dp antes
              do fim do ano do vizinho direito; andando o grupo,
              a borda direita do círculo alinha com o último
              número. Área de toque mantida, título sem apertar. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: -2 }}>
            {onToggleSort ? (
              // Sem encolher no fininho, igual às flechas: mesma
              // linha, mesmo eixo, sempre à mão rolando.
              <View style={{ marginRight: 6 }}>
                <ScrollerDataButton onToggle={onToggleSort} sortStore={sortStore} />
              </View>
            ) : null}
            <View style={{ flexDirection: 'row' }}>
              <ScrollerArrow
                dir={-1}
                label={mode === 'year' ? 'Ano anterior' : 'Mês anterior'}
                dimmed={prevDimmed}
                onNudge={nudge}
              />
              <ScrollerArrow
                dir={1}
                label={mode === 'year' ? 'Próximo ano' : 'Próximo mês'}
                dimmed={nextDimmed}
                onNudge={nudge}
              />
            </View>
          </View>
        </View>
        <Reanimated.View style={[{ height: 1, backgroundColor: '#e6edf3', marginHorizontal: -13 }, dividerCollapseStyle]} />
        {/* Vizinhos por extenso + alcinha de arrastar no meio. */}
        <Reanimated.View
          style={[{ position: 'relative', overflow: 'hidden' }, bottomCollapseStyle]}
          onLayout={(e) => { bottomWRef.current = e.nativeEvent.layout.width; }}
        >
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute', left: 0, right: 0, top: 0, height: 26,
              flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
              opacity: Animated.multiply(labelOpacity, monthLayerOpacity),
              transform: [{ translateX: slideX }, { translateY: monthLayerY }],
            }}
          >
            {neighborLabel(fullMonthLabel(prevMonth), neighborYearLabel(prevMonth), prevMonthDimmed, 'left')}
            {neighborLabel(fullMonthLabel(nextMonth), neighborYearLabel(nextMonth), nextMonthDimmed, 'right')}
          </Animated.View>
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute', left: 0, right: 0, top: 0, height: 26,
              flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
              opacity: Animated.multiply(labelOpacity, yearLayerOpacity),
              transform: [{ translateX: slideX }, { translateY: yearLayerY }],
            }}
          >
            {neighborLabel(String(yearCursor - 1), undefined, prevYearDimmed, 'left')}
            {neighborLabel(String(yearCursor + 1), undefined, nextYearDimmed, 'right')}
          </Animated.View>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute', left: '50%', top: 11, marginLeft: -16,
              width: 32, height: 4, borderRadius: 99, backgroundColor: '#dbe4ee',
            }}
          />
          <GestureDetector gesture={bottomGesture}>
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={mode === 'year'
                ? 'Anos vizinhos. Tocar para ir a janeiro do ano'
                : 'Meses vizinhos. Tocar para ir ao mês, arrastar para passar os meses'}
              accessibilityActions={[
                { name: 'anterior', label: mode === 'year' ? 'Janeiro do ano anterior' : 'Mês anterior' },
                { name: 'proximo', label: mode === 'year' ? 'Janeiro do próximo ano' : 'Próximo mês' },
              ]}
              onAccessibilityAction={(e) => {
                tapNeighbor(e.nativeEvent.actionName === 'anterior' ? -1 : 1);
              }}
              style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 26, zIndex: 3 }}
            />
          </GestureDetector>
        </Reanimated.View>
      </Reanimated.View>
    </View>
  );
}

/**
 * Memoizado: a tela repintando durante a carga do mês não
 * repinta a peça (props estáveis entre cargas).
 */
export const MonthScroller = React.memo(MonthScrollerBase);
