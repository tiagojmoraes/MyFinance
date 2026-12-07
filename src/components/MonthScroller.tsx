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
 */

import React from 'react';
import { View, Text, Pressable, ScrollView, Dimensions, type ScrollViewInstance } from 'react-native';
import { monthOf, todaySP, monthAdd, type Ym } from '../lib/dates';
import { theme } from '../theme';
import { ICONS } from '../theme/icons';

const PAST_MONTHS = 18;
const FUTURE_MONTHS = 18;
const CHIP_W = 96; // px — largura fixa do chip (v160: menor que os 120px da v156)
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

export function MonthScroller({ value, onChange }: {
  value: Ym;
  onChange: (ym: Ym) => void;
}) {
  const current = monthOf(todaySP());
  const currentYear = current.slice(0, 4);
  const months: Ym[] = [];
  for (let i = -PAST_MONTHS; i <= FUTURE_MONTHS; i++) months.push(monthAdd(current, i));
  const selectedIndex = months.indexOf(value);

  const scrollerRef = React.useRef<ScrollViewInstance | null>(null);
  const didInitialScroll = React.useRef(false);
  // v185: posição atual da barra (para achar o mês do centro ao soltar).
  const scrollX = React.useRef(0);
  // v10: largura visível da barra — necessária para CENTRAR o chip selecionado
  const [viewW, setViewW] = React.useState(0);

  /**
   * v164: deslocamento central da PRIMEIRA pintura — a barra já nasce no mês
   * selecionado, sem o salto do scrollTo depois de montar. A largura da barra
   * é exata: janela − px-4 do headerArea (32) − 2 setas de 44px (88) − 2 vãos
   * de 6px (12) = janela − 132. Vale para o Fluxo e para a Fatura — os dois
   * usam o carrossel dentro do headerArea do Screen.
   */
  const initialOffset = React.useMemo(() => {
    if (selectedIndex < 0) return 0;
    const estViewW = Dimensions.get('window').width - 132;
    return Math.max(0, Math.round(PAD_X + selectedIndex * PITCH + CHIP_W / 2 - estViewW / 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * v11: deslocamento que deixa o chip do índice informado EXATAMENTE NO CENTRO:
   * centro do chip (PAD_X + idx*PITCH + CHIP_W/2) menos metade da largura visível.
   */
  const centerOffset = (idx: number) =>
    Math.max(0, Math.round(PAD_X + idx * PITCH + CHIP_W / 2 - viewW / 2));

  React.useEffect(() => {
    if (selectedIndex < 0 || viewW === 0) return;
    if (!didInitialScroll.current) {
      // v164: a primeira montagem já nasce centralizada (contentOffset) — sem salto.
      didInitialScroll.current = true;
      return;
    }
    // v11: mudança de seleção (toque no chip ou setas) — ANIMA até o CENTRO
    const target = centerOffset(selectedIndex);
    const t = setTimeout(() => scrollerRef.current?.scrollTo({ x: target, animated: true }), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, viewW]);

  const nudge = (dir: -1 | 1) => {
    const nextIndex = Math.min(Math.max(0, selectedIndex + dir), months.length - 1);
    onChange(months[nextIndex]); // o efeito acima re-centra sozinho (animado)
  };

  /**
   * v185: ao SOLTAR a barra depois de arrastar, seleciona o mês cujo chip
   * está mais perto do CENTRO da área visível. Se já for o selecionado,
   * não faz nada (o efeito da v11 re-centra sozinho, animado).
   */
  const selectNearestToCenter = () => {
    if (viewW === 0) return;
    const centerX = scrollX.current + viewW / 2;
    const idx = Math.min(
      Math.max(0, Math.round((centerX - PAD_X - CHIP_W / 2) / PITCH)),
      months.length - 1
    );
    if (months[idx] !== value) onChange(months[idx]);
  };

  return (
    <View className="flex-row items-center gap-1.5">
      <Pressable
        onPress={() => nudge(-1)}
        accessibilityLabel="Mês anterior"
        className="w-11 h-11 rounded-full bg-slate-100 items-center justify-center"
      >
        <Text className="text-xl font-bold text-slate-600">{ICONS.voltar}</Text>
      </Pressable>
      <ScrollView
        ref={scrollerRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAD_X }}
        contentOffset={{ x: initialOffset, y: 0 }}
        className="flex-1"
        onLayout={(e) => setViewW(e.nativeEvent.layout.width)}
        scrollEventThrottle={16}
        onScroll={(e) => { scrollX.current = e.nativeEvent.contentOffset.x; }}
        onScrollEndDrag={selectNearestToCenter}
        onMomentumScrollEnd={selectNearestToCenter}
      >
        {months.map((ym) => {
          const active = ym === value;
          const isCurrent = ym === current;
          return (
            <Pressable
              key={ym}
              onPress={() => onChange(ym)}
              accessibilityRole="button"
              accessibilityLabel={`Mês ${shortMonthLabel(ym)}`}
              style={{ width: CHIP_W, marginRight: CHIP_GAP }}
              className={`items-center justify-center rounded-xl border py-2 ${
                active
                  ? 'bg-emerald-600 border-transparent'
                  : isCurrent
                    ? `bg-emerald-50 border-emerald-200`
                    : `${theme.surface} ${theme.border} border`
              }`}
            >
              {/* v48: mês numa linha e, embaixo, "atual" ou o ANO (outro ano) —
                  "jan/2027" numa linha só não cabia no chip e o Android quebrava
                  depois da barra, deixando só "jan/" visível. */}
              <Text numberOfLines={1} className={`text-sm font-bold ${active ? 'text-white' : isCurrent ? 'text-emerald-700' : theme.text}`}>
                {shortMonthName(ym)}
              </Text>
              {isCurrent || ym.slice(0, 4) !== currentYear ? (
                <Text numberOfLines={1} className={`text-xs font-semibold ${active ? 'text-emerald-50' : isCurrent ? 'text-emerald-600' : 'text-slate-400'}`}>
                  {isCurrent ? 'atual' : ym.slice(0, 4)}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <Pressable
        onPress={() => nudge(1)}
        accessibilityLabel="Próximo mês"
        className="w-11 h-11 rounded-full bg-slate-100 items-center justify-center"
      >
        <Text className="text-xl font-bold text-slate-600">{ICONS.avancar}</Text>
      </Pressable>
    </View>
  );
}
