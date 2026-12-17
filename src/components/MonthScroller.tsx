/**
 * MonthScroller — seletor horizontal de Mês/Ano para o Fluxo.
 *  - Mês do ANO CORRENTE mostra apenas o NOME do mês ("out"); mês de
 *    outro ano mostra MÊS/ANO ("out/2026"). Uma linha só, sem "atual".
 *  - Pílula FIXA no centro, atrás dos chips (só texto, sem caixa): o
 *    item do centro é o selecionado, em negrito. Toque no chip, setas
 *    e arrastar selecionam e centralizam o item na pílula.
 *  - Sem teto no passado nem no futuro: com minMonth (primeiro mês com
 *    lançamento, incluindo histórico arquivado) a barra começa nele;
 *    para frente a barra se ESTENDE sozinha conforme o usuário avança
 *    (mês ou ano) — enquanto ele quiser ir, tem data lá (2026-12-17:
 *    o modo ano parava em 2028 porque o futuro era fixo em 18 meses
 *    e selecionar ano não estendia nada).
 *  - Ideia do Tiago (2026-12-17): SEGURAR o mês do centro por 3s
 *    (barrinha de progresso embaixo dele) vira o MESMO carrossel para
 *    ANO; TOCAR num ano (sem segurar de novo) vai direto para
 *    JANEIRO daquele ano, centralizado (limitado só ao primeiro mês
 *    navegável, se janeiro for antes dele). Um toque só basta: o
 *    toque vale ao SOLTAR o dedo (pressOut com candidato registrado
 *    no pressIn e cancelado se começar arrasto), porque o primeiro
 *    toque num ano com o carrossel ainda em movimento só parava o
 *    giro e o onPress se perdia — precisava clicar de novo.
 *    Sem calendáriozinho. Só onde enableYearMode (Fluxo).
 *  - Segurar medido pelo TOQUE no container, não pelo onLongPress
 *    do chip (2026-12-17, vídeo do Tiago: apertar o mês do centro
 *    e segurar só virava ano na SEGUNDA vez): o primeiro toque com
 *    o carrossel ainda assentando para o giro e o Pressable perde
 *    o long press, mesmo com o dedo parado no centro. Agora o
 *    onTouchStart na área da pílula arma o timer de 3s e só soltar
 *    o dedo ou arrastar para longe cancela — a primeira segurada
 *    sempre vira ano. Barrinha de progresso mora no pai, sobre a
 *    pílula, pelo mesmo motivo.
 *  - Cancelar ao soltar NÃO pode depender de um caminho só
 *    (2026-12-17, vídeo do Tiago: toque curto no mês, barrinha
 *    continuou rodando depois de tirar o dedo e virou ano sozinha
 *    — o onTouchEnd do container não chegou, o toque nasceu no
 *    chip/ScrollView filho). Agora TODO sinal de soltar cancela:
 *    onTouchEnd/Cancel do container, da barra e da linha externa,
 *    onPressOut e onPress do chip e o começo de arrasto. O chip
 *    não tem mais onLongPress de reserva (segundo timer de 3s
 *    independente, outro jeito de virar ano sem dedo), e o timer
 *    carrega uma geração: callback de segurada já cancelada é
 *    ignorado mesmo se algum cancelamento se perder no caminho.
 *    Segurar 3s só vira ano com o dedo ainda na tela.
 *  - Soltar com a barrinha cheia CONFIRMA (2026-12-17, Tiago:
 *    soltar depois dos 3s não reconhecia e precisava clicar duas
 *    vezes depois de setar mês/ano): todo caminho de soltar chama
 *    releaseHold — confirma se já deu o tempo, cancela se soltou
 *    antes, uma vez só por toque. Armar também tem dois caminhos
 *    (toque no container e pressIn do chip do centro) sem um
 *    reiniciar o relógio do outro.
 *  - Correção (2026-12-17, vídeo do Tiago — "filtro lento, tem que
 *    tocar várias vezes, não centraliza"):
 *    · CENTRO: ao sair do modo ano para um ano antigo, o scrollTo do
 *      mês-alvo era CORTADO pelo tamanho da barra de anos (conteúdo
 *      curto) e nunca recentralizava — o mês certo carregava, mas o
 *      chip parado era outro (jul/2020 no centro, lista de dez/2020).
 *      Agora a barra REMONTA a cada troca mês↔ano já nascendo no
 *      deslocamento do item do centro (contentOffset), e o
 *      onContentSizeChange + rAF conferem o centro depois da
 *      montagem. Arrastar encaixa no passo exato (snapToInterval =
 *      passo entre chips = deslocamento que centraliza).
 *    · TOQUE IMEDIATO: a seleção visual é LOCAL e síncrona (ref +
 *      estado) — seta/toque repetido avança a cada toque mesmo com a
 *      tela ainda carregando o mês anterior (antes cada toque lia o
 *      índice do render anterior e vários toques viravam um só). O
 *      onChange para a tela é COALESCIDO (140 ms após o último
 *      toque): tocar 5× na seta carrega UM mês, o último, em vez de
 *      disparar 5 cargas pesadas do Fluxo disputando a thread.
 *      Arrastar idem: o mês do centro muda na hora no carrossel e só
 *      comita para a tela ao soltar (antes cada mês cruzado no
 *      arrasto disparava uma carga completa do Fluxo).
 *    · RENDER: chips memoizados com estado próprio de toque/segurar
 *      (apertar um chip não repinta os ~100 chips), nome do mês de
 *      tabela fixa (antes um Intl.DateTimeFormat novo por chip a
 *      cada render) e o componente inteiro memoizado (a carga do
 *      Fluxo repintando a tela não repinta o carrossel).
 *    · Chip com style OBJETO estático e largura fixa (style-função +
 *      className fazia o NativeWind descartar a largura e os anos
 *      colarem — print de 2026-12-17). Altura travada igual para
 *      pílula/barra/chip e um Text só com lineHeight fixo +
 *      includeFontPadding false: mês e ano no mesmo centro vertical.
 */

import React from 'react';
import { View, Text, Pressable, ScrollView, Animated, Easing, type ScrollViewInstance } from 'react-native';
import { monthOf, todaySP, monthAdd, type Ym } from '../lib/dates';
import { ICONS } from '../theme/icons';

const PAST_MONTHS = 18;
// Futuro SEM teto (Tiago, 2026-12-13/17): a barra nasce com
// INITIAL_FUTURE_MONTHS à frente e se estende sozinha — sempre com
// folga além do mês/ano selecionado (FUTURE_BUFFER_MONTHS /
// FUTURE_BUFFER_YEARS) — conforme o usuário avança por toque, seta
// ou arrasto. Estender só ACRESCENTA no fim: índices e centro dos
// itens existentes não mudam.
const INITIAL_FUTURE_MONTHS = 36;
const FUTURE_BUFFER_MONTHS = 36;
const FUTURE_BUFFER_YEARS = 5;
const CHIP_W = 96; // px — largura fixa do chip
const CHIP_H = 48; // px — altura fixa do chip E da pílula (mês e ano iguais)
const CHIP_GAP = 8; // px — vão entre chips (passo real = 104)
const PITCH = CHIP_W + CHIP_GAP;
const PAD_X = 4; // respiro mínimo nas pontas
// Espera após o ÚLTIMO toque para comitar o mês na tela: toques
// repetidos na seta/chip viram uma carga só, a do mês final. O
// carrossel responde na hora (seleção local); a lista segue atrás.
const COMMIT_DELAY_MS = 140;
// Segurar o mês do centro: timer de 3s com o dedo na tela vira ano;
// SOLTAR com a barrinha cheia também confirma (ver releaseHold).
const HOLD_MS = 3000;
// Tolerância da confirmação ao soltar: a barrinha (animação) e o
// timer não andam no mesmo relógio — soltar ao ver a barrinha cheia
// pode chegar um instante antes do callback do timer.
const HOLD_RELEASE_CONFIRM_MS = 2850;

/** Meses de `from` até `to` (positivo se `to` é depois). */
function diffMonths(from: Ym, to: Ym): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

const MONTH_NAMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Mês curto pt-BR sem ponto ("out") — tabela fixa, sem Intl por chip. */
export function shortMonthName(ym: Ym): string {
  return MONTH_NAMES[parseInt(ym.slice(5, 7), 10) - 1] ?? '';
}

/**
 * Rótulo do chip: ANO CORRENTE -> só o nome do mês ("out");
 * outro ano -> Mês/Ano ("out/2026").
 */
export function shortMonthLabel(ym: Ym): string {
  const currentYear = monthOf(todaySP()).slice(0, 4);
  const name = shortMonthName(ym);
  return ym.slice(0, 4) === currentYear ? name : `${name}/${ym.slice(0, 4)}`;
}

/** Respiro nas pontas para o PRIMEIRO e o ÚLTIMO item também
 *  centralizarem na pílula. Com ele, o deslocamento que centraliza o
 *  item idx é idx * PITCH (para largura visível >= CHIP_W). */
function padXFor(viewW: number): number {
  return viewW > 0 ? Math.max(PAD_X, viewW / 2 - CHIP_W / 2) : PAD_X;
}

/** Deslocamento que deixa o item idx EXATAMENTE no centro da pílula. */
function centerOffsetFor(idx: number, viewW: number): number {
  return Math.max(0, Math.round(padXFor(viewW) + idx * PITCH + CHIP_W / 2 - viewW / 2));
}

type ChipProps = {
  item: string;
  label: string;
  active: boolean;
  isCurrent: boolean;
  mode: 'month' | 'year';
  onPressItem: (item: string) => void;
  /** Toque no ano vale ao soltar o dedo (ver cabeçalho): pressIn
   *  registra o candidato, pressOut confirma se não virou arrasto. */
  onPressInItem: (item: string, pageX: number, pageY: number) => void;
  /** released=false é terminação do toque (carrossel parando o
   *  giro) com o dedo AINDA na tela: não cancela a segurada. */
  onPressOutItem: (item: string, released: boolean) => void;
};

/**
 * Chip memoizado com estado PRÓPRIO de toque/segurar: apertar ou
 * segurar um chip repinta só ele, nunca os ~100 chips da barra.
 */
const ScrollerChip = React.memo(function ScrollerChip({
  item, label, active, isCurrent, mode, onPressItem, onPressInItem, onPressOutItem,
}: ChipProps) {
  const [pressed, setPressed] = React.useState(false);

  return (
    <Pressable
      onPress={() => onPressItem(item)}
      // SEM onLongPress aqui: o segurar de 3s é um timer só, o do
      // toque no container do pai. Um segundo timer independente
      // no chip é outro jeito de virar ano sem o dedo na tela se
      // o pressOut dele se perder (vídeo de 2026-12-17).
      onPressIn={(e) => { setPressed(true); onPressInItem(item, e.nativeEvent.pageX, e.nativeEvent.pageY); }}
      onPressOut={(e) => {
        setPressed(false);
        // touches vazio = dedo saiu da tela. Com dedo ainda nela
        // é terminação (primeiro toque parando o giro): a segurada
        // do container continua valendo até soltar de verdade.
        onPressOutItem(item, (e.nativeEvent.touches?.length ?? 0) === 0);
      }}
      accessibilityRole="button"
      accessibilityLabel={mode === 'year' ? `Ano ${item}` : `Mês ${label}`}
      // Style OBJETO estático: com style-função + className o
      // NativeWind descartava a largura e o chip encolhia para o
      // texto (anos colados no print de 2026-12-17). flexShrink 0
      // trava o passo real de 104px que o centro usa na conta.
      style={{
        width: CHIP_W,
        height: CHIP_H,
        flexShrink: 0,
        flexGrow: 0,
        marginRight: CHIP_GAP,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.55 : 1,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      }}
    >
      {/* UMA linha só: "jul/2027" / "dez" / "2026", sem a palavra
          "atual". Chip sem caixa; o destaque é a pílula fixa atrás
          do item do centro, com o texto em negrito. UM Text só nos
          dois modos, mesma caixa de linha: includeFontPadding false
          tira o respiro extra que o Android soma em cima da fonte e
          empurrava o ano (fonte maior) para baixo dentro da pílula. */}
      <Text
        numberOfLines={1}
        className={active ? (mode === 'year' ? 'text-emerald-900' : 'text-slate-900') : isCurrent ? 'text-emerald-700' : 'text-slate-500'}
        style={{
          fontSize: mode === 'year' ? 18 : 16,
          lineHeight: 22,
          fontWeight: '700',
          textAlign: 'center',
          textAlignVertical: 'center',
          includeFontPadding: false,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
});

type ArrowProps = {
  dir: -1 | 1;
  label: string;
  dimmed: boolean;
  onNudge: (dir: -1 | 1) => void;
};

/** Seta com estado próprio de toque: apertar não repinta a barra. */
const ScrollerArrow = React.memo(function ScrollerArrow({ dir, label, dimmed, onNudge }: ArrowProps) {
  const [pressed, setPressed] = React.useState(false);
  return (
    <Pressable
      onPress={() => onNudge(dir)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={label}
      // Área de toque MAIOR que o círculo desenhado (Tiago,
      // 2026-12-17: setas mais sensíveis e afastadas da borda):
      // alvo de 54x54 + hitSlop, círculo visual de 44 no centro.
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      style={{
        width: 54,
        height: 54,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: dimmed ? 0.35 : pressed ? 0.55 : 1,
        transform: [{ scale: pressed ? 0.92 : 1 }],
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: '#ffffff',
          borderWidth: 1,
          borderColor: '#e2e8f0',
          alignItems: 'center',
          justifyContent: 'center',
          elevation: 2,
        }}
      >
        <Text className="text-xl font-bold text-slate-600">{dir < 0 ? ICONS.voltar : ICONS.avancar}</Text>
      </View>
    </Pressable>
  );
});

function MonthScrollerBase({ value, onChange, minMonth, enableYearMode = false }: {
  value: Ym;
  onChange: (ym: Ym) => void;
  /** Mês mais antigo navegável (primeiro mês com lançamento no
   *  Fluxo, incluindo histórico arquivado): a barra começa NELE, sem
   *  teto de meses no passado. Sem ele, volta 18 meses como antes. */
  minMonth?: Ym;
  /** Segurar o mês do centro por 3s vira ano no mesmo carrossel;
   *  tocar num ano volta para os meses dele (ideia do Tiago para o
   *  histórico longo). Só o Fluxo liga. */
  enableYearMode?: boolean;
}) {
  const current = monthOf(todaySP());
  const currentYear = current.slice(0, 4);
  // Horizonte do futuro (meses à frente do mês corrente): cresce
  // conforme o usuário avança, sem teto. O ref espelha de forma
  // síncrona para toque repetido rápido nunca bater numa ponta velha.
  const [futureMonths, setFutureMonths] = React.useState(INITIAL_FUTURE_MONTHS);
  const futureMonthsRef = React.useRef(INITIAL_FUTURE_MONTHS);
  const ensureFutureThrough = React.useCallback((ym: Ym) => {
    const needed = diffMonths(current, ym) + FUTURE_BUFFER_MONTHS;
    if (needed > futureMonthsRef.current) {
      futureMonthsRef.current = needed;
      setFutureMonths(needed);
    }
  }, [current]);
  const ensureFutureYear = React.useCallback((year: string) => {
    ensureFutureThrough(`${parseInt(year, 10) + FUTURE_BUFFER_YEARS}-12` as Ym);
  }, [ensureFutureThrough]);

  const months = React.useMemo<Ym[]>(() => {
    const [vy, vm] = value.split('-').map(Number);
    const [cy, cm] = current.split('-').map(Number);
    const aheadOfValue = (vy - cy) * 12 + (vm - cm) + FUTURE_BUFFER_MONTHS;
    // Sem teto no passado (histórico importado, ex.: Construção
    // 2019): a barra começa no minMonth, não 18 meses atrás do mês
    // atual. Sem minMonth, volta 18 meses como antes.
    let behindCurrent = PAST_MONTHS;
    if (minMonth) {
      const [my, mm] = minMonth.split('-').map(Number);
      behindCurrent = Math.max(PAST_MONTHS, (cy - my) * 12 + (cm - mm));
    }
    const list: Ym[] = [];
    for (let i = -behindCurrent; i <= Math.max(futureMonths, aheadOfValue); i++) {
      const ym = monthAdd(current, i);
      if (minMonth && ym < minMonth) continue;
      list.push(ym);
    }
    return list;
  }, [current, minMonth, value, futureMonths]);

  const years = React.useMemo<string[]>(() => {
    if (months.length === 0) return [];
    const firstYear = parseInt(months[0].slice(0, 4), 10);
    const lastYear = parseInt(months[months.length - 1].slice(0, 4), 10);
    const list: string[] = [];
    for (let y = firstYear; y <= lastYear; y++) list.push(String(y));
    return list;
  }, [months]);

  const [mode, setMode] = React.useState<'month' | 'year'>('month');
  // Seleção LOCAL do carrossel: responde ao toque na hora, antes de a
  // tela terminar de carregar o mês. `value` (prop) é o mês já
  // comitado na tela; os dois se encontram no commit coalescido.
  const [localMonth, setLocalMonth] = React.useState<Ym>(value);
  const [yearCursor, setYearCursor] = React.useState(value.slice(0, 4));
  const [viewW, setViewW] = React.useState(0);

  const items: string[] = mode === 'year' ? years : months;
  const activeItem = mode === 'year' ? yearCursor : localMonth;
  // Índice por conta, não indexOf: o item ativo pode estar além da
  // lista já renderizada por um instante (futuro estendendo).
  const selectedIndex = months.length === 0 ? -1
    : mode === 'year'
      ? parseInt(yearCursor, 10) - parseInt(months[0].slice(0, 4), 10)
      : diffMonths(months[0], localMonth);
  const padX = padXFor(viewW);

  // Refs espelho: os handlers leem/escrevem AQUI, de forma síncrona —
  // toque repetido avança a cada toque mesmo sem render no meio.
  const modeRef = React.useRef(mode);
  const localMonthRef = React.useRef(localMonth);
  const yearCursorRef = React.useRef(yearCursor);
  const monthsRef = React.useRef(months);
  const yearsRef = React.useRef(years);
  const itemsRef = React.useRef(items);
  const viewWRef = React.useRef(0);
  const onChangeRef = React.useRef(onChange);
  modeRef.current = mode;
  monthsRef.current = months;
  yearsRef.current = years;
  itemsRef.current = items;
  onChangeRef.current = onChange;
  // localMonthRef/yearCursorRef/modeRef são escritos nos handlers
  // (antes do setState) e aqui só na montagem — não espelhar no
  // render, senão um render atrasado desfaz o toque seguinte.

  /** Índice do mês na barra por conta (vale além da lista renderizada). */
  const indexOfMonth = React.useCallback((ym: Ym) => {
    const first = monthsRef.current[0];
    return first ? diffMonths(first, ym) : -1;
  }, []);
  const indexOfYear = React.useCallback((year: string) => {
    const first = monthsRef.current[0];
    return first ? parseInt(year, 10) - parseInt(first.slice(0, 4), 10) : -1;
  }, []);

  const scrollerRef = React.useRef<ScrollViewInstance | null>(null);
  const scrollX = React.useRef(0);
  const draggingRef = React.useRef(false);
  const lastLongPressAt = React.useRef(0);
  // Candidato a toque no ano: registrado no pressIn, cancelado se o
  // gesto virar arrasto (onScrollBeginDrag) e confirmado no
  // pressOut — um toque só entra, mesmo parando o carrossel em giro.
  const yearTapCandidateRef = React.useRef<{ item: string; at: number } | null>(null);
  // Último pressIn de chip: se o toque no container chegar depois
  // dele, a identidade do chip tocado decide se pode armar.
  const lastPressInRef = React.useRef<{ item: string; at: number } | null>(null);
  // Segurar o mês do centro medido pelo TOQUE no container (ver
  // cabeçalho): timer armado no onTouchStart sobre a pílula,
  // cancelado ao soltar o dedo ou arrastar para longe. Não depende
  // do Pressable do chip, cujo long press o primeiro toque que
  // para o giro do carrossel cancela.
  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStartRef = React.useRef<{ x: number; y: number; at: number } | null>(null);
  // Geração da segurada: armar e cancelar avançam a geração; o
  // callback do timer só vira ano se a geração dele ainda for a
  // atual E o dedo ainda estiver registrado — timer de segurada
  // já solta nunca dispara, mesmo se um cancelamento se perder.
  const holdGenRef = React.useRef(0);
  // Posição do container na tela: o toque é localizado por pageX
  // menos ela (locationX de toque nascido no chip vem relativo ao
  // chip, não ao container — não serve para achar a pílula).
  const containerRef = React.useRef<React.ComponentRef<typeof View> | null>(null);
  const containerPageRef = React.useRef<{ x: number; y: number } | null>(null);
  const holdProgress = React.useRef(new Animated.Value(0)).current;
  const [holdingCenter, setHoldingCenter] = React.useState(false);
  const didFirstCenterRef = React.useRef(false);
  // Deslocamento com que a barra (re)monta: na troca mês↔ano ela
  // nasce já no item do centro, sem depender de scrollTo sobre um
  // conteúdo ainda do tamanho do modo anterior (era o corte que
  // deixava o chip fora do centro ao voltar de um ano antigo).
  const mountOffsetRef = React.useRef(Math.max(0, months.indexOf(value)) * PITCH);
  // Centro a conferir depois da remontagem da troca de modo.
  const pendingCenterRef = React.useRef<{ mode: 'month' | 'year'; idx: number } | null>(null);

  // Commit coalescido para a tela (ver COMMIT_DELAY_MS).
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCommitRef = React.useRef<Ym | null>(null);
  const lastCommittedRef = React.useRef<Ym>(value);

  const scrollToIndex = React.useCallback((idx: number, animated: boolean) => {
    if (idx < 0) return;
    const x = centerOffsetFor(idx, viewWRef.current);
    if (!animated) scrollX.current = x;
    scrollerRef.current?.scrollTo({ x, animated });
  }, []);

  const flushCommit = React.useCallback(() => {
    if (commitTimerRef.current) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const target = pendingCommitRef.current;
    pendingCommitRef.current = null;
    if (target && target !== lastCommittedRef.current) {
      lastCommittedRef.current = target;
      onChangeRef.current(target);
    }
  }, []);

  const scheduleCommit = React.useCallback((ym: Ym) => {
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    if (ym === lastCommittedRef.current) {
      // Voltou para o mês que a tela já mostra: nada a carregar.
      pendingCommitRef.current = null;
      commitTimerRef.current = null;
      return;
    }
    pendingCommitRef.current = ym;
    commitTimerRef.current = setTimeout(flushCommit, COMMIT_DELAY_MS);
  }, [flushCommit]);

  // Sair da tela com commit pendente não perde a escolha do mês.
  React.useEffect(() => () => { flushCommit(); }, [flushCommit]);

  /** Seleciona o mês no carrossel NA HORA; a tela recebe coalescido. */
  const selectMonth = React.useCallback((ym: Ym, opts: { commit: 'debounce' | 'now' | 'none'; center: boolean }) => {
    ensureFutureThrough(ym);
    localMonthRef.current = ym;
    setLocalMonth(ym);
    if (opts.center) {
      const idx = indexOfMonth(ym);
      // Além da lista renderizada (extensão a caminho): o centro é
      // conferido quando o conteúdo crescer (onContentSizeChange).
      if (idx >= monthsRef.current.length) pendingCenterRef.current = { mode: 'month', idx };
      scrollToIndex(idx, true);
    }
    if (opts.commit === 'debounce') scheduleCommit(ym);
    else if (opts.commit === 'now') {
      pendingCommitRef.current = ym;
      flushCommit();
    }
  }, [scheduleCommit, flushCommit, scrollToIndex, ensureFutureThrough, indexOfMonth]);

  const selectYear = React.useCallback((year: string, center: boolean) => {
    ensureFutureYear(year);
    yearCursorRef.current = year;
    setYearCursor(year);
    if (center) {
      const idx = indexOfYear(year);
      if (idx >= yearsRef.current.length) pendingCenterRef.current = { mode: 'year', idx };
      scrollToIndex(idx, true);
    }
  }, [scrollToIndex, ensureFutureYear, indexOfYear]);

  /** Depois da remontagem da troca de modo, confere o centro. */
  const queueCenterCheck = React.useCallback((targetMode: 'month' | 'year', idx: number) => {
    pendingCenterRef.current = { mode: targetMode, idx };
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const pending = pendingCenterRef.current;
        if (pending && pending.mode === targetMode && pending.idx === idx) {
          pendingCenterRef.current = null;
          scrollToIndex(idx, false);
        }
      });
    });
  }, [scrollToIndex]);

  const cancelHold = React.useCallback(() => {
    // Invalida qualquer timer já armado, mesmo que o clearTimeout
    // abaixo não alcance um callback já enfileirado.
    holdGenRef.current += 1;
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
    holdProgress.stopAnimation();
    holdProgress.setValue(0);
    setHoldingCenter(false);
  }, [holdProgress]);

  // Segurar o mês do centro por 3s vira ANO (só na ida).
  const enterYearMode = React.useCallback(() => {
    if (modeRef.current !== 'month') return;
    cancelHold();
    lastLongPressAt.current = Date.now();
    const year = localMonthRef.current.slice(0, 4);
    ensureFutureYear(year);
    const idx = indexOfYear(year);
    yearCursorRef.current = year;
    setYearCursor(year);
    modeRef.current = 'year';
    mountOffsetRef.current = Math.max(0, idx) * PITCH;
    setMode('year');
    queueCenterCheck('year', idx);
  }, [queueCenterCheck, ensureFutureYear, indexOfYear, cancelHold]);

  // Arma a segurada UMA vez por toque. Dois caminhos chamam aqui —
  // toque no container sobre a pílula e pressIn do chip do centro —
  // e o segundo NÃO reinicia o timer (era um jeito de a primeira
  // segurada depois de setar mês/ano não completar: cada caminho
  // cancelava e rearmava a segurada do outro). Quem já está
  // segurando continua segurando, com o relógio original.
  const armHold = React.useCallback((pageX: number, pageY: number) => {
    if (!enableYearMode || modeRef.current !== 'month') return;
    if (holdStartRef.current) return;
    cancelHold();
    const gen = holdGenRef.current;
    holdStartRef.current = { x: pageX, y: pageY, at: Date.now() };
    setHoldingCenter(true);
    holdProgress.setValue(0);
    Animated.timing(holdProgress, {
      toValue: 1,
      duration: HOLD_MS,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();
    holdTimerRef.current = setTimeout(() => {
      // Com o dedo ainda na tela, vira ano segurando. Se qualquer
      // caminho de soltar já resolveu (geração avançou / dedo
      // desregistrado), este callback é de segurada morta.
      if (holdGenRef.current !== gen || !holdStartRef.current) return;
      enterYearMode();
    }, HOLD_MS);
  }, [enableYearMode, cancelHold, enterYearMode, holdProgress]);

  // Soltar o dedo RESOLVE a segurada, uma vez só (Tiago,
  // 2026-12-17: "quando você solta a barrinha depois dos três
  // segundos ele não estava reconhecendo... tenho que clicar duas
  // vezes para mudar depois que eu setei o mês e o ano"): soltar
  // com a barrinha cheia CONFIRMA a troca para ano, mesmo que o
  // evento de soltar chegue um instante antes do callback do
  // timer — antes, todo caminho de soltar só cancelava, e soltar
  // ao ver a barrinha cheia matava a troca. Soltar antes cancela.
  // Todos os caminhos de soltar chamam aqui; o primeiro resolve e
  // limpa o estado, os seguintes não veem segurada e não fazem
  // nada — nunca muda duas vezes pelo mesmo toque.
  const releaseHold = React.useCallback(() => {
    const start = holdStartRef.current;
    if (!start) return;
    if (modeRef.current === 'month' && Date.now() - start.at >= HOLD_RELEASE_CONFIRM_MS) {
      enterYearMode();
    } else {
      cancelHold();
    }
  }, [enterYearMode, cancelHold]);

  // Na volta NÃO segura de novo (Tiago, 2026-12-17): TOCAR num ano
  // vai direto para JANEIRO daquele ano, centralizado — limitado só
  // no passado (ex.: histórico que começa em abril não volta para
  // janeiro daquele ano); para o futuro não há teto.
  const exitYearMode = React.useCallback((year: string) => {
    cancelHold();
    if (modeRef.current !== 'year') return;
    const list = monthsRef.current;
    if (list.length === 0) return;
    ensureFutureYear(year);
    const target = `${year}-01` as Ym;
    // Só limita no PASSADO (primeiro mês navegável); futuro não tem
    // teto — a barra se estende até o ano tocado e além.
    const clamped = target < list[0] ? list[0] : target;
    const idx = indexOfMonth(clamped);
    yearCursorRef.current = year;
    setYearCursor(year);
    modeRef.current = 'month';
    mountOffsetRef.current = Math.max(0, idx) * PITCH;
    setMode('month');
    queueCenterCheck('month', idx);
    // A barra remonta já centrada (contentOffset); comita na hora —
    // é um toque deliberado, a lista do mês escolhido carrega já.
    selectMonth(clamped, { commit: 'now', center: false });
  }, [queueCenterCheck, selectMonth, ensureFutureYear, indexOfMonth, cancelHold]);

  const pressItem = React.useCallback((item: string) => {
    // onPress só existe depois de soltar o dedo: resolve a
    // segurada ANTES de qualquer retorno — confirma se a barrinha
    // já encheu, cancela se soltou antes (releaseHold).
    releaseHold();
    // Ano já confirmado no pressOut: o onPress que vem atrás não
    // seleciona "2023" como se fosse mês.
    if (!item.includes('-') && modeRef.current !== 'year') return;
    // Toque que soltou depois do segurar de 3s não seleciona de novo.
    if (Date.now() - lastLongPressAt.current < 600) return;
    if (modeRef.current === 'year') exitYearMode(item);
    else selectMonth(item as Ym, { commit: 'debounce', center: true });
  }, [exitYearMode, selectMonth, releaseHold]);

  const pressInItem = React.useCallback((item: string, pageX: number, pageY: number) => {
    lastPressInRef.current = { item, at: Date.now() };
    yearTapCandidateRef.current =
      modeRef.current === 'year' && !item.includes('-')
        ? { item, at: Date.now() }
        : null;
    // Segundo caminho de armar a segurada, pela IDENTIDADE do chip
    // do centro — não depende da geometria medida do container
    // (posição velha depois da troca ano→mês fazia a primeira
    // segurada não armar). armHold não reinicia segurada já armada
    // pelo toque no container: um toque, um relógio só.
    if (modeRef.current === 'month' && item === localMonthRef.current) {
      armHold(pageX, pageY);
    } else if (modeRef.current === 'month') {
      // Identidade vence geometria: toque fora do chip do centro
      // não segura, mesmo se a posição medida do container estiver
      // velha e o toque no container tiver armado por engano.
      cancelHold();
    }
  }, [armHold, cancelHold]);

  const pressOutItem = React.useCallback((item: string, released: boolean) => {
    if (!released) {
      // Terminação com o dedo ainda na tela (parando o giro): não
      // cancela a segurada — quem cancela é soltar de verdade.
      yearTapCandidateRef.current = null;
      return;
    }
    // Soltou o dedo: resolve a segurada aqui, SEMPRE, antes de
    // qualquer retorno — confirma com a barrinha cheia, cancela
    // se soltou antes (releaseHold). No modo mês o candidato de
    // ano é null e o retorno abaixo era justamente o caminho que
    // deixava a barrinha rodando sem dedo (vídeo de 2026-12-17).
    releaseHold();
    const candidate = yearTapCandidateRef.current;
    yearTapCandidateRef.current = null;
    if (!candidate || candidate.item !== item) return;
    if (modeRef.current !== 'year') return;
    // Toque curto e sem arrasto: entra já, num toque só. Segurar o
    // ano por mais tempo cai no onPress normal, que também entra.
    if (Date.now() - candidate.at < 800) exitYearMode(item);
  }, [exitYearMode, releaseHold]);

  // Toque sobre a pílula (mês do centro) arma o segurar de 3s já
  // na PRIMEIRA vez, mesmo que esse toque só pare o giro do
  // carrossel e o Pressable do chip nunca receba o long press.
  const holdTouchStart = React.useCallback((e: { nativeEvent: { pageX: number; pageY: number } }) => {
    if (!enableYearMode || modeRef.current !== 'month') return;
    const vw = viewWRef.current;
    const origin = containerPageRef.current;
    if (vw <= 0 || !origin) return;
    const { pageX, pageY } = e.nativeEvent;
    if (Math.abs(pageX - origin.x - vw / 2) > CHIP_W / 2) return;
    const pressIn = lastPressInRef.current;
    if (pressIn && Date.now() - pressIn.at < 400 && pressIn.item !== localMonthRef.current) return;
    armHold(pageX, pageY);
  }, [enableYearMode, armHold]);

  const holdTouchMove = React.useCallback((e: { nativeEvent: { pageX: number; pageY: number } }) => {
    const start = holdStartRef.current;
    if (!start) return;
    const { pageX, pageY } = e.nativeEvent;
    // Arrastou para longe: é navegação, não segurar. Micro-movimento
    // do dedo parado não cancela.
    if (Math.abs(pageX - start.x) > 16 || Math.abs(pageY - start.y) > 16) cancelHold();
  }, [cancelHold]);

  // Sair da tela no meio do segurar não deixa timer armado.
  React.useEffect(() => () => { cancelHold(); }, [cancelHold]);

  const nudge = React.useCallback((dir: -1 | 1) => {
    cancelHold();
    // Para frente NÃO há ponta: o próximo mês/ano é calculado e a
    // barra se estende até ele (antes a seta morria no último item
    // renderizado — 2028 no modo ano). Para trás, para no primeiro.
    if (modeRef.current === 'year') {
      const active = yearCursorRef.current;
      const firstYear = monthsRef.current[0]?.slice(0, 4);
      if (dir < 0 && firstYear && active <= firstYear) {
        scrollToIndex(indexOfYear(active), true);
        return;
      }
      selectYear(String(parseInt(active, 10) + dir), true);
    } else {
      const active = localMonthRef.current;
      const first = monthsRef.current[0];
      if (dir < 0 && first && active <= first) {
        scrollToIndex(indexOfMonth(active), true);
        return;
      }
      selectMonth(monthAdd(active, dir), { commit: 'debounce', center: true });
    }
  }, [selectYear, selectMonth, scrollToIndex, indexOfYear, indexOfMonth, cancelHold]);

  // Mudança de mês vinda de FORA (ex.: voltar do Alterar com mês no
  // endereço): adota e centraliza. Eco do nosso próprio commit é
  // ignorado — o usuário pode já ter tocado adiante no carrossel.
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
    ensureFutureThrough(value);
    if (modeRef.current === 'year') {
      const year = value.slice(0, 4);
      yearCursorRef.current = year;
      setYearCursor(year);
      scrollToIndex(indexOfYear(year), true);
    } else {
      scrollToIndex(indexOfMonth(value), true);
    }
  }, [value, scrollToIndex, ensureFutureThrough, indexOfYear, indexOfMonth]);

  /** Índice do item mais perto do CENTRO da área visível. */
  const nearestIndex = React.useCallback(() => {
    const vw = viewWRef.current;
    if (vw === 0) return -1;
    const centerX = scrollX.current + vw / 2;
    return Math.min(
      Math.max(0, Math.round((centerX - padXFor(vw) - CHIP_W / 2) / PITCH)),
      itemsRef.current.length - 1
    );
  }, []);

  const endDrag = React.useCallback(() => {
    draggingRef.current = false;
    const idx = nearestIndex();
    if (idx < 0) return;
    const item = itemsRef.current[idx];
    if (modeRef.current === 'year') selectYear(item, true);
    else selectMonth(item as Ym, { commit: 'debounce', center: true });
  }, [nearestIndex, selectYear, selectMonth]);

  return (
    // Soltar o dedo em QUALQUER ponto da linha cancela a segurada:
    // caminhos redundantes de propósito (container, barra, chip e
    // aqui) porque o onTouchEnd de um nível só já se perdeu.
    <View
      className="flex-row items-center"
      style={{ paddingHorizontal: 6 }}
      onTouchEnd={releaseHold}
      onTouchCancel={cancelHold}
    >
      <ScrollerArrow
        dir={-1}
        label={mode === 'year' ? 'Ano anterior' : 'Mês anterior'}
        dimmed={selectedIndex <= 0}
        onNudge={nudge}
      />
      {/* A pílula fica FIXA no centro, ATRÁS dos itens — pointerEvents
          none para não roubar o toque; os itens deslizam por trás.
          Altura travada em CHIP_H nos dois modos: pílula, barra e
          chips têm exatamente a mesma altura e o texto centraliza
          nela (no modo ano o 2026 aparecia para baixo na pílula). */}
      <View
        ref={containerRef}
        className="flex-1 relative"
        style={{ height: CHIP_H, justifyContent: 'center' }}
        onLayout={() => {
          requestAnimationFrame(() => {
            containerRef.current?.measureInWindow((x, y) => {
              containerPageRef.current = { x, y };
            });
          });
        }}
        onTouchStart={holdTouchStart}
        onTouchMove={holdTouchMove}
        onTouchEnd={releaseHold}
        onTouchCancel={cancelHold}
      >
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            height: CHIP_H,
            left: '50%',
            width: CHIP_W,
            transform: [{ translateX: -CHIP_W / 2 }],
            backgroundColor: mode === 'year' ? '#D1FAE5' : '#ECEFF1', // ano: pílula verde, sinal do modo
            borderRadius: 14,
          }}
        />
        <ScrollView
          // Remonta na troca mês↔ano: nasce no deslocamento do item
          // do centro (contentOffset), sem scrollTo cortado pelo
          // tamanho do conteúdo do modo anterior.
          key={mode}
          ref={scrollerRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ height: CHIP_H }}
          contentContainerStyle={{ paddingHorizontal: padX, height: CHIP_H, alignItems: 'center' }}
          contentOffset={{ x: mountOffsetRef.current, y: 0 }}
          className="flex-1"
          // Encaixe no passo exato entre chips: ao soltar o arrasto,
          // um item para exatamente no centro da pílula.
          snapToInterval={PITCH}
          decelerationRate="fast"
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (Math.abs(w - viewWRef.current) > 0.5) {
              viewWRef.current = w;
              setViewW(w);
            }
            if (!didFirstCenterRef.current && w > 0) {
              // Primeira pintura já centrada no mês selecionado,
              // agora com a largura real medida.
              didFirstCenterRef.current = true;
              const active = modeRef.current === 'year' ? yearCursorRef.current : localMonthRef.current;
              scrollToIndex(modeRef.current === 'year' ? indexOfYear(active) : indexOfMonth(active as Ym), false);
            }
          }}
          onContentSizeChange={() => {
            const pending = pendingCenterRef.current;
            if (pending && pending.mode === modeRef.current) {
              // Limpa ao aplicar: conteúdo crescendo de novo (nova
              // extensão do futuro) não pode puxar de volta para um
              // centro velho. Na troca de modo o rAF do
              // queueCenterCheck confere o centro final.
              pendingCenterRef.current = null;
              scrollToIndex(pending.idx, false);
            }
          }}
          scrollEventThrottle={16}
          onScroll={(e) => {
            scrollX.current = e.nativeEvent.contentOffset.x;
            if (!draggingRef.current) return;
            // Seleção AO VIVO só no carrossel (local): o item do
            // centro vira o selecionado na hora, sem disparar a
            // carga da tela a cada mês cruzado. Comita ao soltar.
            const idx = nearestIndex();
            if (idx < 0) return;
            const item = itemsRef.current[idx];
            // Chegando perto da ponta no arrasto, estende o futuro
            // na hora: o conteúdo cresce e dá para continuar indo.
            if (idx >= itemsRef.current.length - 12) {
              if (modeRef.current === 'year') ensureFutureYear(item);
              else ensureFutureThrough(item as Ym);
            }
            if (modeRef.current === 'year') {
              if (item !== yearCursorRef.current) {
                yearCursorRef.current = item;
                setYearCursor(item);
              }
            } else if (item !== localMonthRef.current) {
              localMonthRef.current = item as Ym;
              setLocalMonth(item as Ym);
            }
          }}
          onTouchEnd={releaseHold}
          onTouchCancel={cancelHold}
          onScrollBeginDrag={() => { draggingRef.current = true; yearTapCandidateRef.current = null; cancelHold(); }}
          onScrollEndDrag={endDrag}
          onMomentumScrollEnd={endDrag}
        >
          {items.map((item) => (
            <ScrollerChip
              key={item}
              item={item}
              label={mode === 'year' ? item : item.slice(0, 4) === currentYear ? shortMonthName(item as Ym) : `${shortMonthName(item as Ym)}/${item.slice(0, 4)}`}
              active={item === activeItem}
              isCurrent={mode === 'year' ? item === currentYear : item === current}
              mode={mode}
              onPressItem={pressItem}
              onPressInItem={pressInItem}
              onPressOutItem={pressOutItem}
            />
          ))}
        </ScrollView>
        {/* Sinal do segurar: barrinha sobre a pílula enche em 3s e
            vira o modo. Mora no pai (não no chip) porque o segurar
            é medido pelo toque no container. */}
        {holdingCenter ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              bottom: 1,
              left: '50%',
              marginLeft: -(CHIP_W - 16) / 2,
              height: 3,
              borderRadius: 2,
              backgroundColor: '#047857',
              width: holdProgress.interpolate({ inputRange: [0, 1], outputRange: [0, CHIP_W - 16] }),
            }}
          />
        ) : null}
      </View>
      <ScrollerArrow
        dir={1}
        label={mode === 'year' ? 'Próximo ano' : 'Próximo mês'}
        dimmed={false /* futuro sem teto: a seta nunca morre */}
        onNudge={nudge}
      />
    </View>
  );
}

/**
 * Memoizado: a tela repintando durante a carga do mês não repinta o
 * carrossel (props do Fluxo são estáveis entre cargas).
 */
export const MonthScroller = React.memo(MonthScrollerBase);
