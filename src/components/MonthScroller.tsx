/**
 * MonthScroller (v9/v10/v11) — seletor horizontal de Mês/Ano para o Fluxo.
 *  - REGRA (v10): mês do ANO CORRENTE mostra apenas o NOME do mês ("out");
 *    mês de outro ano mostra MÊS/ANO ("out/2026").
 *  - Inicia no MÊS ATUAL e permite avançar/retroceder rolando a barra
 *    horizontal ou usando as setas das pontas.
 *  - v11: ao TOCAR em um mês (ou usar as setas), o chip selecionado ANIMA e
 *    se move AUTOMATICAMENTE para o CENTRO da barra — sempre, a cada seleção.
 *    O cálculo usa o passo real entre chips (largura + margem), então o chip
 *    selecionado fica exatamente no centro em qualquer posição da lista.
 *  - v156: chips maiores e mais espaçados (120px, vão de 10px, texto maior),
 *    no estilo do carrossel que o usuário mandou — mês atual em destaque,
 *    vizinhos aparecendo nas bordas. Rolagem, centro automático e setas iguais.
 *  - v160: chips menores de novo (96px, vão de 8px, texto menor) — os de 120px
 *    ficaram grandes demais e o nome do mês vizinho saía cortado no meio da
 *    palavra; setas maiores e redondas, com toque de 44px.
 *  - v164: a barra já nasce centralizada — o deslocamento inicial vai no
 *    contentOffset (primeira pintura), em vez do scrollTo 60 ms depois de
 *    montar, que sobrepunha a animação de navegação e duplicava os chips
 *    ("dez dez atual atual") ao voltar para a Fatura. O efeito da v11
 *    continua cuidando das MUDANÇAS de mês (rolagem animada até o centro).
 *  - v185: ARRASTAR a barra também troca o mês — ao soltar, o mês cujo chip
 *    ficou mais perto do CENTRO vira o selecionado (mesmo gesto do vídeo
 *    de referência). Toque no chip e setas continuam iguais.
 *  - v188: seletor FIXO no centro — pílula clara atrás dos meses, como no
 *    vídeo de referência; os chips viram só texto, sem caixa. Ao arrastar,
 *    o mês que passa por baixo da pílula já vira o selecionado NA HORA
 *    (seleção ao vivo); ao soltar, encaixa o mês no centro. Setas em
 *    bolinha branca. Toque no chip e setas continuam iguais.
 *  - v201.1 (ideia do Tiago, 2026-12-17): com o histórico de muitos anos,
 *    SEGURAR o mês do centro por 3 segundos (barrinha de progresso embaixo
 *    dele) vira o MESMO carrossel para ANO — arrasta pelos anos e TOCA
 *    num ano (sem segurar de novo) para aparecerem os MESES daquele ano
 *    (mesmo mês do ano, limitado ao primeiro/último mês navegável), aí
 *    escolhe o mês. Sem calendáriozinho. Só onde enableYearMode (Fluxo).
 *  - Correção (2026-12-17, print do Tiago): o style do chip virou FUNÇÃO
 *    (pressed) e, junto do className, o NativeWind descartou a largura
 *    fixa — os chips encolheram para o tamanho do texto, os anos colaram
 *    ("'20272027") e o centro calculado pelo passo de 104px caiu longe.
 *    Chip volta a style OBJETO estático (largura + flexShrink 0) e o sinal
 *    de toque vem de estado. Mês/ano numa LINHA SÓ ("jul/2027", "2026"),
 *    sem a segunda linha do ano.
 */

import React from 'react';
import { View, Text, Pressable, ScrollView, Animated, Easing, type ScrollViewInstance } from 'react-native';
import { monthOf, todaySP, monthAdd, type Ym } from '../lib/dates';
import { ICONS } from '../theme/icons';

const PAST_MONTHS = 18;
// Sem teto fixo para o futuro (Tiago, 2026-12-13): a barra sempre tem
// 12 meses além do mês selecionado — foi indo para frente, tem data lá.
const FUTURE_MONTHS = 18;
const CHIP_W = 96; // px — largura fixa do chip (v160: menor que os 120px da v156)
const CHIP_H = 48; // px — altura fixa do chip E da pílula (mês e ano iguais)
const CHIP_GAP = 8; // px — mr-2 entre chips (passo real = 104)
const PITCH = CHIP_W + CHIP_GAP;
const PAD_X = 4; // paddingHorizontal do conteúdo

/** Mês curto pt-BR sem ponto ("out"). */
export function shortMonthName(ym: Ym): string {
  const [y, m] = ym.split('-').map((x) => parseInt(x, 10));
  const raw = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
  return raw.replace('.', '');
}

/**
 * Rótulo do chip (v10): ANO CORRENTE -> só o nome do mês ("out");
 * outro ano -> Mês/Ano ("out/2026").
 */
export function shortMonthLabel(ym: Ym): string {
  const currentYear = monthOf(todaySP()).slice(0, 4);
  const name = shortMonthName(ym);
  return ym.slice(0, 4) === currentYear ? name : `${name}/${ym.slice(0, 4)}`;
}

export function MonthScroller({ value, onChange, minMonth, enableYearMode = false }: {
  value: Ym;
  onChange: (ym: Ym) => void;
  /** v201.1 — mês mais antigo navegável (primeiro mês com lançamento no
   *  Fluxo, incluindo histórico arquivado): a barra começa NELE, sem teto
   *  de meses no passado. Sem ele, volta 18 meses como antes. */
  minMonth?: Ym;
  /** v201.1 — segurar o mês do centro por 3s vira ano no mesmo
   *  carrossel; tocar num ano volta para os meses dele (ideia do Tiago
   *  para o histórico longo). Só o Fluxo liga. */
  enableYearMode?: boolean;
}) {
  const current = monthOf(todaySP());
  const currentYear = current.slice(0, 4);
  const months: Ym[] = [];
  const aheadOfValue = (() => {
    const [vy, vm] = value.split('-').map(Number);
    const [cy, cm] = current.split('-').map(Number);
    return (vy - cy) * 12 + (vm - cm) + 12;
  })();
  // Sem teto no passado (histórico importado, ex.: Construção 2019): a
  // barra começa no minMonth (primeiro mês com lançamento, incluindo
  // conta histórica arquivada), não 18 meses atrás do mês atual. Sem
  // minMonth, volta 18 meses como antes.
  const behindCurrent = (() => {
    if (!minMonth) return PAST_MONTHS;
    const [my, mm] = minMonth.split('-').map(Number);
    const [cy, cm] = current.split('-').map(Number);
    return Math.max(PAST_MONTHS, (cy - my) * 12 + (cm - mm));
  })();
  for (let i = -behindCurrent; i <= Math.max(FUTURE_MONTHS, aheadOfValue); i++) {
    const ym = monthAdd(current, i);
    if (minMonth && ym < minMonth) continue;
    months.push(ym);
  }
  // v201.1: modo ANO no mesmo carrossel — anos do primeiro ao último mês
  // navegável. yearCursor é só navegação: o mês visto (value) só muda ao
  // voltar para o modo mês, no ano escolhido.
  const [mode, setMode] = React.useState<'month' | 'year'>('month');
  const [yearCursor, setYearCursor] = React.useState(value.slice(0, 4));
  const years: string[] = [];
  if (months.length > 0) {
    const firstYear = parseInt(months[0].slice(0, 4), 10);
    const lastYear = parseInt(months[months.length - 1].slice(0, 4), 10);
    for (let y = firstYear; y <= lastYear; y++) years.push(String(y));
  }
  const items: string[] = mode === 'year' ? years : months;
  const activeItem = mode === 'year' ? yearCursor : value;
  const selectedIndex = items.indexOf(activeItem);
  const selectItem = (item: string) => {
    if (mode === 'year') setYearCursor(item);
    else onChange(item as Ym);
  };
  // Sinal de toque sem style-função (ver correção no topo): estado guarda
  // o que está apertado e o style continua OBJETO estático com a largura.
  const [pressedKey, setPressedKey] = React.useState<string | null>(null);
  // Segurar 3s o mês do centro vira ano; barrinha mostra o progresso.
  const [holding, setHolding] = React.useState(false);
  const holdProgress = React.useRef(new Animated.Value(0)).current;
  const lastLongPressAt = React.useRef(0);
  const modeSwitchRef = React.useRef(false); // troca mês↔ano centraliza sem varrer a barra
  const startHold = () => {
    setHolding(true);
    holdProgress.setValue(0);
    Animated.timing(holdProgress, {
      toValue: 1,
      duration: 3000,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();
  };
  const stopHold = () => {
    holdProgress.stopAnimation();
    holdProgress.setValue(0);
    setHolding(false);
  };
  // Segurar o mês do centro por 3s vira ANO (só na ida).
  const enterYearMode = () => {
    lastLongPressAt.current = Date.now();
    modeSwitchRef.current = true;
    stopHold();
    setYearCursor(value.slice(0, 4));
    setMode('year');
  };
  // Na volta NÃO segura de novo (Tiago, 2026-12-17): TOCAR num ano já
  // mostra os MESES daquele ano — mesmo mês do ano, limitado ao
  // primeiro/último mês navegável (ex.: ano do histórico que começa
  // em outubro não volta para janeiro daquele ano).
  const exitYearMode = (year: string) => {
    modeSwitchRef.current = true;
    setYearCursor(year);
    const target = `${year}-${value.slice(5, 7)}`;
    const clamped = target < months[0] ? months[0] : target > months[months.length - 1] ? months[months.length - 1] : target;
    setMode('month');
    if (clamped !== value) onChange(clamped as Ym);
  };

  const scrollerRef = React.useRef<ScrollViewInstance | null>(null);
  const didInitialScroll = React.useRef(false);
  // v185: posição atual da barra (para achar o mês do centro ao soltar).
  const scrollX = React.useRef(0);
  // v188: arrasto em andamento — enquanto arrasta, a seleção é AO VIVO
  // (o mês do centro vira o selecionado) e o efeito da v11 não re-centra
  // por cima do gesto do usuário.
  const draggingRef = React.useRef(false);
  // v10: largura visível da barra — necessária para CENTRAR o chip selecionado
  const [viewW, setViewW] = React.useState(0);

  /**
   * v164: deslocamento central da PRIMEIRA pintura — a barra já nasce no mês
   * selecionado, sem o salto do scrollTo depois de montar. A largura da barra
   * é exata: janela − px-4 do headerArea (32) − 2 setas de 44px (88) − 2 vãos
   * de 6px (12) = janela − 132. Vale para o Fluxo e para a Fatura — os dois
   * usam o carrossel dentro do headerArea do Screen.
   */
  // v201.1 — respiro nas pontas para o PRIMEIRO e o ÚLTIMO mês também
  // centralizarem na pílula (antes quem dava esse espaço eram os 18 meses
  // passados; com o carrossel começando no mês atual, dez ficava colado
  // na esquerda, fora do centro). Com esse respiro, o deslocamento que
  // centraliza o chip idx é simplesmente idx * PITCH.
  const padX = viewW > 0 ? Math.max(PAD_X, viewW / 2 - CHIP_W / 2) : PAD_X;
  const initialOffset = React.useMemo(() => {
    if (selectedIndex < 0) return 0;
    return selectedIndex * PITCH;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * v11: deslocamento que deixa o chip do índice informado EXATAMENTE NO CENTRO:
   * centro do chip (PAD_X + idx*PITCH + CHIP_W/2) menos metade da largura visível.
   */
  const centerOffset = (idx: number) =>
    Math.max(0, Math.round(padX + idx * PITCH + CHIP_W / 2 - viewW / 2));

  React.useEffect(() => {
    if (selectedIndex < 0 || viewW === 0) return;
    if (!didInitialScroll.current) {
      // v164: a primeira montagem já nasce centralizada (contentOffset) — sem salto.
      // Correção (2026-12-08): o contentOffset usa uma largura ESTIMADA e no
      // aparelho o mês abria fora do centro; ao medir a largura real, corrige
      // o deslocamento sem animação (uma única vez, na primeira pintura).
      didInitialScroll.current = true;
      scrollerRef.current?.scrollTo({ x: centerOffset(selectedIndex), animated: false });
      return;
    }
    // v188: durante o arrasto, NÃO re-centra — o dedo manda; o encaixe
    // acontece ao soltar (endDrag).
    if (draggingRef.current) return;
    if (modeSwitchRef.current) {
      modeSwitchRef.current = false;
      scrollerRef.current?.scrollTo({ x: centerOffset(selectedIndex), animated: false });
      return;
    }
    // v11: mudança de seleção (toque no chip ou setas) — ANIMA até o CENTRO
    const target = centerOffset(selectedIndex);
    const t = setTimeout(() => scrollerRef.current?.scrollTo({ x: target, animated: true }), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, viewW, mode]);

  const nudge = (dir: -1 | 1) => {
    const nextIndex = Math.min(Math.max(0, selectedIndex + dir), items.length - 1);
    selectItem(items[nextIndex]); // o efeito acima re-centra sozinho (animado)
  };

  /**
   * v185: ao SOLTAR a barra depois de arrastar, seleciona o mês cujo chip
   * está mais perto do CENTRO da área visível. Se já for o selecionado,
   * não faz nada (o efeito da v11 re-centra sozinho, animado).
   */
  /** v188: índice do mês mais perto do CENTRO da área visível. */
  const nearestIndex = () => {
    if (viewW === 0) return -1;
    const centerX = scrollX.current + viewW / 2;
    return Math.min(
      Math.max(0, Math.round((centerX - padX - CHIP_W / 2) / PITCH)),
      items.length - 1
    );
  };

  const selectNearestToCenter = () => {
    const idx = nearestIndex();
    if (idx < 0) return;
    if (items[idx] !== activeItem) selectItem(items[idx]);
  };

  /**
   * v188: ao SOLTAR a barra, seleciona o mês do centro e ENCAIXA ele no
   * centro da pílula (se já for o selecionado, só centraliza).
   */
  const endDrag = () => {
    draggingRef.current = false;
    const idx = nearestIndex();
    if (idx < 0) return;
    if (items[idx] !== activeItem) selectItem(items[idx]);
    else scrollerRef.current?.scrollTo({ x: centerOffset(idx), animated: true });
  };

  return (
    <View className="flex-row items-center gap-1.5">
      <Pressable
        onPress={() => nudge(-1)}
        onPressIn={() => setPressedKey('seta-esq')}
        onPressOut={() => setPressedKey(null)}
        accessibilityLabel={mode === 'year' ? 'Ano anterior' : 'Mês anterior'}
        className="w-11 h-11 rounded-full bg-white border border-slate-200 items-center justify-center"
        style={{ elevation: 2, opacity: selectedIndex <= 0 ? 0.35 : pressedKey === 'seta-esq' ? 0.55 : 1, transform: [{ scale: pressedKey === 'seta-esq' ? 0.92 : 1 }] }}
      >
        <Text className="text-xl font-bold text-slate-600">{ICONS.voltar}</Text>
      </Pressable>
      {/* v188: a pílula fica FIXA no centro, ATRÁS dos meses — pointerEvents
          none para não roubar o toque; os meses deslizam por trás dela. */}
      {/* Altura travada em CHIP_H nos dois modos: pílula, barra e chips
          têm exatamente a mesma altura e o texto centraliza nela —
          no modo ano o 2026 aparecia para baixo dentro da pílula
          (print do Tiago, 2026-12-17). */}
      <View className="flex-1 relative" style={{ height: CHIP_H, justifyContent: 'center' }}>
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
          ref={scrollerRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ height: CHIP_H }}
          contentContainerStyle={{ paddingHorizontal: padX, height: CHIP_H, alignItems: 'center' }}
          contentOffset={{ x: initialOffset, y: 0 }}
          className="flex-1"
          onLayout={(e) => setViewW(e.nativeEvent.layout.width)}
          scrollEventThrottle={16}
          onScroll={(e) => {
            scrollX.current = e.nativeEvent.contentOffset.x;
            if (draggingRef.current) selectNearestToCenter();
          }}
          onScrollBeginDrag={() => { draggingRef.current = true; }}
          onScrollEndDrag={endDrag}
          onMomentumScrollEnd={endDrag}
        >
        {items.map((item) => {
          const active = item === activeItem;
          const isCurrent = mode === 'year' ? item === currentYear : item === current;
          // Segurar 3s só no MÊS do centro (vira ano). No ano, toque
          // simples já volta para os meses daquele ano.
          const holdable = enableYearMode && active && mode === 'month';
          return (
            <Pressable
              key={item}
              onPress={() => {
                // Toque que soltou depois do segurar de 3s não seleciona de novo.
                if (Date.now() - lastLongPressAt.current < 600) return;
                if (mode === 'year') exitYearMode(item);
                else selectItem(item);
              }}
              onLongPress={holdable ? enterYearMode : undefined}
              delayLongPress={3000}
              onPressIn={() => { setPressedKey(item); if (holdable) startHold(); }}
              onPressOut={() => { setPressedKey(null); if (holdable) stopHold(); }}
              accessibilityRole="button"
              accessibilityLabel={mode === 'year' ? `Ano ${item}` : `Mês ${shortMonthLabel(item as Ym)}`}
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
                opacity: pressedKey === item ? 0.55 : 1,
                transform: [{ scale: pressedKey === item ? 0.94 : 1 }],
              }}
            >
              {/* UMA linha só: "jul/2027" / "dez" / "2026" — sem segunda
                  linha de ano colando nos vizinhos e sem a palavra
                  "atual" (pedido do Tiago em 2026-12-17). Chip sem
                  caixa; o destaque é a pílula fixa atrás do item do
                  centro, com o texto em negrito. */}
              {/* UM Text só nos dois modos, mesma caixa de linha:
                  includeFontPadding false tira o respiro extra que o
                  Android soma em cima da fonte e empurrava o ano
                  (fonte maior) para baixo dentro da pílula; lineHeight
                  fixo igual mantém mês e ano no mesmo centro vertical. */}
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
                {mode === 'year' ? item : shortMonthLabel(item as Ym)}
              </Text>
              {/* Sinal do segurar: barrinha enche em 3s e vira o modo. */}
              {holdable && holding ? (
                <Animated.View
                  style={{
                    position: 'absolute',
                    bottom: 1,
                    left: 8,
                    height: 3,
                    borderRadius: 2,
                    backgroundColor: '#047857',
                    width: holdProgress.interpolate({ inputRange: [0, 1], outputRange: [0, CHIP_W - 16] }),
                  }}
                />
              ) : null}
            </Pressable>
          );
        })}
        </ScrollView>
      </View>
      <Pressable
        onPress={() => nudge(1)}
        onPressIn={() => setPressedKey('seta-dir')}
        onPressOut={() => setPressedKey(null)}
        accessibilityLabel={mode === 'year' ? 'Próximo ano' : 'Próximo mês'}
        className="w-11 h-11 rounded-full bg-white border border-slate-200 items-center justify-center"
        style={{ elevation: 2, opacity: pressedKey === 'seta-dir' ? 0.55 : 1, transform: [{ scale: pressedKey === 'seta-dir' ? 0.92 : 1 }] }}
      >
        <Text className="text-xl font-bold text-slate-600">{ICONS.avancar}</Text>
      </Pressable>
    </View>
  );
}
