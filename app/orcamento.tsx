/**
 * Tela ORÇAMENTO — tela cheia repaginada (aprovada 2026-12-28):
 *  · selo Aberto/Fechado do mês, uma vez só: aberto recebe valor
 *    e a falta de quem está dentro fica segurada no Previsto;
 *    virando o mês passa a régua, libera o saldo que não gastou
 *    e vira Fechado (a liberação já é do livro — mês fechado não
 *    carrega reserva; aqui é só o selo, derivado do mês);
 *  · selo Dentro/Fora em cada orçamento e suborçamento, valendo
 *    também depois de fechado (retroativo recalcula);
 *  · composição visível sem abrir: orçado, gasto, saldo e
 *    percentual — estourou mostra só o quanto passou (+8%,
 *    +52%), nunca 108%/152%;
 *  · "Lista completa" é por suborçamento (Proteína tem a sua,
 *    FVL tem a sua): pílula vermelha se estourou, verde se tem
 *    saldo, bolinha com a quantidade de itens em cima, perto do
 *    "ta". A contagem bate com a lista que abre (mesma junção).
 * Cadastro continua o mesmo: um orçamento por categoria, com
 * vigência do mês visto para frente. "Alterar" fica direto em
 * cada suborçamento, sempre visível, verde-escuro do padrão —
 * o grupo é soma dos subs, sem botão próprio. Estourou troca
 * "Falta" negativa por "Estourou" com o valor que passou.
 * Grupo recolhido/expandido (aprovado 2026-12-28): começa
 * recolhido, bolinha no tile com quantas subcategorias orçadas
 * tem dentro, tocar expande (um grupo aberto por vez) e dentro
 * do expandido entra "＋ Nova subcategoria" — telinha travada
 * na categoria do grupo, só nome e valor; cria a subcategoria
 * se não existir (ou aproveita a de mesmo nome) e já orça.
 * Expandido recolhe sozinho em 2,5s parado (tocar dentro renova)
 * e abrir um grupo fecha o outro (Tiago, 2026-12-28).
 * Recolhimento tipo cartão de crédito (aprovado em vídeo,
 * 2026-12-29): cada subcard desliza e entra atrás do de cima,
 * a pilha junta e entra atrás do cabeçalho do grupo — nada
 * esmaece, nada surge na frente. Com um grupo aberto, o card
 * verde do mês recolhe para uma faixa breve (título, selo,
 * percentual, Estourou/Falta e barrinha) e sobra tela para os
 * cards; recolheu o grupo, o verde volta a expandir.
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Animated, {
  Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { Screen, Card, EmptyState, ProgressBar, CountBadge } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthOf } from '../src/lib/dates';
import {
  budgetCategoryGroups, budgetMonthClosed, budgetOver,
  type BudgetSubRow,
} from '../src/lib/budgetSummaryView';
import type { BudgetRow, BudgetMonthSummary } from '../src/services/BudgetService';

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function Seal({ over }: { over: boolean }) {
  return (
    <View
      className="rounded-full"
      style={{
        paddingHorizontal: 8, paddingVertical: 2,
        backgroundColor: over ? '#FFE4E6' : '#D1FAE5',
      }}
    >
      <Text className="font-extrabold" style={{ fontSize: 11, color: over ? '#9F1239' : '#065F46' }}>
        {over ? 'Fora' : 'Dentro'}
      </Text>
    </View>
  );
}

/** Saldo com sinal explícito: +R$ 208,74 dentro, -R$ 49,98 fora. */
function saldoLabel(cents: number): string {
  return cents > 0 ? `+${formatBRL(cents)}` : formatBRL(cents);
}

/** Mini-card de composição de um suborçamento, com a Lista
 *  completa dele: pílula pela cor do saldo e bolinha da
 *  quantidade em cima, perto do "ta". */
const SubCard = React.memo(function SubCard({
  sub, count, onList, onEdit,
}: {
  sub: BudgetSubRow;
  count: number | undefined;
  onList: (sub: BudgetSubRow) => void;
  onEdit: (sub: BudgetSubRow) => void;
}) {
  const over = budgetOver(sub.pct);
  return (
    <View
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <View className="flex-row items-center" style={{ gap: 7 }}>
        <Text className="font-bold text-slate-900 flex-1" style={{ fontSize: 15 }} numberOfLines={1}>
          {sub.icon ? `${sub.icon} ` : ''}{sub.name}
        </Text>
        <Seal over={over} />
        <View className="items-end">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>SALDO</Text>
          <Text
            className="font-extrabold tabular-nums"
            style={{ fontSize: 15, color: over ? '#E11D48' : '#047857' }}
          >
            {saldoLabel(sub.remainingCents)}
          </Text>
        </View>
      </View>
      <View className="flex-row" style={{ marginTop: 7 }}>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>ORÇADO</Text>
          <Text className="font-extrabold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(sub.budgetCents)}
          </Text>
        </View>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>GASTO</Text>
          <Text className="font-extrabold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(sub.spentCents)}
          </Text>
        </View>
      </View>
      <ProgressBar pct={sub.pct} className="mt-2" />
      <View className="flex-row items-center justify-between" style={{ marginTop: 10 }}>
        <Pressable
          onPress={() => onList(sub)}
          accessibilityRole="button"
          accessibilityLabel={`Lista completa de ${sub.name}${count != null ? `, ${count} itens` : ''}`}
          className="rounded-full"
          style={{
            paddingHorizontal: 18, paddingVertical: 8,
            borderWidth: 1.5,
            borderColor: over ? '#FDA4AF' : '#6EE7B7',
            backgroundColor: over ? '#FFF1F2' : '#ECFDF5',
          }}
        >
          <Text className="font-extrabold" style={{ fontSize: 14, color: over ? '#BE123C' : '#047857' }}>
            Lista completa
          </Text>
          {count != null ? (
            <View
              className="absolute items-center justify-center rounded-full"
              style={{
                top: -12, right: -8, minWidth: 21, height: 21, paddingHorizontal: 5,
                backgroundColor: over ? '#E11D48' : '#047857',
                borderWidth: 2, borderColor: '#FFFFFF',
              }}
            >
              <Text className="font-extrabold text-white" style={{ fontSize: 11 }}>{count}</Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          onPress={() => onEdit(sub)}
          accessibilityRole="button"
          accessibilityLabel={`Alterar orçamento de ${sub.name}`}
          className="rounded-full items-center justify-center"
          style={{ backgroundColor: '#D97706', paddingHorizontal: 26, paddingVertical: 9 }}
        >
          <Text className="font-extrabold text-white" style={{ fontSize: 14 }}>Alterar</Text>
        </Pressable>
      </View>
    </View>
  );
});

/** Recolhimento tipo cartão (vídeo aprovado 2026-12-29): as
 *  peças são cartas numa pilha. Recolhendo, a de baixo sai
 *  primeiro e desliza para trás da de cima, a pilha vai
 *  juntando e por fim entra atrás do cabeçalho do grupo;
 *  expandindo, sai carta por carta pelo mesmo caminho.
 *  `a` é o quanto está aberto (0 recolhido, 1 expandido) e
 *  anda linear: quem dá a maciez é a curva de cada carta,
 *  com a de baixo partindo antes da de cima. A altura do
 *  contêiner acompanha a base da pilha, então quem está
 *  embaixo sobe/desce junto, sem salto nem fantasma. */
const STACK_TOP = 12;
const STACK_GAP = 10;

function stackEase(t: number): number {
  'worklet';
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Posição de cada carta na pilha. Recolhendo, cada carta
 *  primeiro junta atrás da carta de cima — viagem curta, só
 *  até atrás da vizinha — e depois a pilha juntada sobe junta
 *  para trás do cabeçalho. Expandindo é o inverso: a pilha
 *  desce junta e cada carta sai de trás da vizinha para o
 *  lugar dela. Nenhuma carta atravessa a pilha inteira por
 *  trás das outras: era o botão Nova subcategoria viajando
 *  do cabeçalho até a ponta, com as letras vazando nos vãos
 *  entre os cards (Tiago apontou em 2026-12-29). */
function stackYs(a: number, count: number, tops: number[], hs: number[]): number[] {
  'worklet';
  const p = 1 - a; // progresso do recolhimento
  const ys: number[] = [];
  // Carta da frente: só entra atrás do cabeçalho na segunda
  // metade, já com a pilha juntada atrás dela.
  const t0 = Math.max(0, Math.min(1, (p - 0.5) / 0.5));
  // A frente entra 7px a mais por carta atrás dela, para a
  // pilha inteira sumir atrás do cabeçalho, sem bordinha fora.
  ys[0] = tops[0] + (-hs[0] - 7 * (count - 1) - tops[0]) * stackEase(t0);
  const step = count > 2 ? Math.min(0.12, 0.35 / (count - 2)) : 0;
  for (let i = 1; i < count; i++) {
    const rank = count - 1 - i; // 0 = carta de baixo, junta primeiro
    const start = step * rank;
    const t = Math.max(0, Math.min(1, (p - start) / 0.33));
    // Alvo vivo: atrás da vizinha de cima, onde ela estiver.
    ys[i] = tops[i] + (ys[i - 1] + 7 - tops[i]) * stackEase(t);
  }
  return ys;
}

function StackPiece({ a, index, count, tops, hs, onMeasure, children }: {
  a: { value: number };
  index: number;
  count: number;
  tops: number[];
  hs: number[];
  onMeasure: (index: number, height: number) => void;
  children: React.ReactNode;
}) {
  const top = tops[index];
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: stackYs(a.value, count, tops, hs)[index] - top }],
    // tops/hs mudam quando a medida chega: o estilo relê os dois.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [a, index, count, tops.join(','), hs.join(',')]);
  return (
    <Animated.View
      style={[{
        position: 'absolute', left: 0, right: 0, top,
        // Sem elevation: no Android ela faz a carta escapar do
        // recorte do contêiner e desenhar por cima do card de
        // baixo — o fantasma que Tiago viu no vídeo (2026-12-29).
        zIndex: count - index,
      }, style]}
      onLayout={(e) => onMeasure(index, e.nativeEvent.layout.height)}
    >
      {children}
    </Animated.View>
  );
}

function CardStackCollapse({ open, items, fallbackHeights, onTouchStart, onTouchEnd }: {
  open: boolean;
  items: React.ReactNode[];
  fallbackHeights: number[];
  onTouchStart?: () => void;
  onTouchEnd?: () => void;
}) {
  const [mounted, setMounted] = React.useState(false);
  const [heights, setHeights] = React.useState<number[]>([]);
  const a = useSharedValue(0);
  const count = items.length;
  const measured = heights.length >= count && heights.slice(0, count).every((h) => h > 0);
  const hs = items.map((_, i) => heights[i] ?? fallbackHeights[i] ?? 140);
  const tops: number[] = [];
  hs.forEach((h, i) => {
    tops.push(i === 0 ? STACK_TOP : tops[i - 1] + hs[i - 1] + (i === count - 1 && count > 1 ? 12 : STACK_GAP));
  });
  const onMeasure = React.useCallback((index: number, height: number) => {
    setHeights((prev) => {
      if (Math.abs((prev[index] ?? 0) - height) <= 1) return prev;
      const next = [...prev];
      next[index] = height;
      return next;
    });
  }, []);
  const unmount = React.useCallback(() => setMounted(false), []);
  // Alvo já disparado: medida nova no meio do caminho não
  // reinicia a animação nem estica a duração.
  const targetRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (open) {
      setMounted(true);
      // Primeira abertura mede as cartas recolhidas atrás do
      // cabeçalho (contêiner em 0, recortado) e só então abre:
      // nada nasce sobreposto nem pula quando a medida chega.
      if (measured && targetRef.current !== 1) {
        targetRef.current = 1;
        a.value = withTiming(1, { duration: 550, easing: Easing.linear });
      }
    } else if (mounted && targetRef.current !== 0) {
      targetRef.current = 0;
      a.value = withTiming(0, { duration: 450, easing: Easing.linear }, (finished) => {
        if (finished) runOnJS(unmount)();
      });
    }
  }, [open, mounted, measured, a, unmount]);
  const containerStyle = useAnimatedStyle(() => {
    let bottom = 0;
    const ys = stackYs(a.value, count, tops, hs);
    for (let i = 0; i < count; i++) {
      bottom = Math.max(bottom, ys[i] + hs[i]);
    }
    return { height: Math.max(0, bottom), overflow: 'hidden' as const };
    // tops/hs mudam quando a medida chega: o estilo relê os dois.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, count, tops.join(','), hs.join(',')]);
  if (!mounted) return null;
  return (
    <Animated.View
      style={containerStyle}
      pointerEvents={open ? 'auto' : 'none'}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {/* Desenha de trás para frente: no Android, sem elevation
          (que escapava do recorte), quem manda na pilha é a ordem
          de desenho — a última carta desenhada fica na frente.
          Na ordem natural, Restante/Nova desenhavam por cima de
          Proteína/FVL e as letras passavam por trás (Tiago,
          2026-12-29; no Automóvel, com uma sub só, não aparecia). */}
      {items.map((item, i) => count - 1 - i).map((i) => (
        <StackPiece
          key={i}
          a={a}
          index={i}
          count={count}
          tops={tops}
          hs={hs}
          onMeasure={onMeasure}
        >
          {items[i]}
        </StackPiece>
      ))}
    </Animated.View>
  );
}

/** Card verde do mês: com um grupo aberto recolhe para a
 *  faixa breve aprovada (título, selo, percentual,
 *  Estourou/Falta e barrinha na borda de baixo) para sobrar
 *  tela aos cards; recolheu o grupo, volta a expandir.
 *  Metamorfose de verdade: o valor viaja para a linha do
 *  percentual, orçado/gasto recolhe atrás do título e a
 *  barrinha desce afinando — nada esmaece por cima. A barra
 *  aqui é a mesma geometria da ProgressBar sobre cor, só que
 *  em peças separadas, porque barra e rótulos viajam para
 *  lugares diferentes na faixa breve. */
function segQ(q: number, a: number, b: number): number {
  'worklet';
  return Math.max(0, Math.min(1, (q - a) / (b - a)));
}

function TotalCard({ summary, pct, over, brief }: {
  summary: BudgetMonthSummary;
  pct: number;
  over: boolean;
  brief: boolean;
}) {
  const q = useSharedValue(0);
  const [width, setWidth] = React.useState(0);
  const [valueWidth, setValueWidth] = React.useState(105);
  const [labelWidth, setLabelWidth] = React.useState(52);
  React.useEffect(() => {
    q.value = withTiming(brief ? 1 : 0, {
      duration: brief ? 550 : 450,
      easing: Easing.inOut(Easing.cubic),
    });
  }, [brief, q]);
  // Cor comunica o estado (Tiago, 2026-12-29): estourou, o
  // card inteiro fica vermelho-escuro — verde diria que está
  // tudo certo. Dentro da meta, verde do padrão.
  const bg = over ? '#7F1D1D' : '#064E3B';
  const shown = Math.round(pct);
  const leftFlex = Math.max(0, Math.min(100, pct));
  const rightFlex = 100 - leftFlex;
  const leftText = shown > 100 ? `+${shown - 100}% acima` : `${Math.max(0, shown)}% consumido`;
  const rightText = shown > 100 ? 'estourou' : `${Math.max(0, 100 - shown)}% sobrando`;
  const label = summary.remainingCents < 0 ? 'Estourou' : 'Falta';
  // Na faixa breve o rótulo encosta no valor, que mora na direita.
  const labelTravelX = width > 0 ? Math.max(0, width - 28 - labelWidth) : 240;
  const containerStyle = useAnimatedStyle(() => ({
    height: 141 + (70 - 141) * q.value,
  }), [q]);
  // Cada peça na sua vez: orçado/gasto e o rótulo da direita
  // saem primeiro, o percentual sobe, o Estourou/Falta anda
  // pela base e só depois sobe junto do valor — nenhuma peça
  // atravessa o texto de outra no caminho.
  const subStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -24 * segQ(q.value, 0, 0.5) }],
  }), [q]);
  const barStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -25 * segQ(q.value, 0.5, 1) },
      { scaleY: 1 - 0.45 * segQ(q.value, 0.5, 1) },
    ],
  }), [q]);
  const labelsStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -33 * segQ(q.value, 0.15, 0.8) }],
  }), [q]);
  const rightLabelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: 130 * segQ(q.value, 0, 0.45) }],
  }), [q]);
  const footLabelStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: labelTravelX * segQ(q.value, 0, 0.55) },
      { translateY: -55 * segQ(q.value, 0.45, 1) },
    ],
  }), [q, labelTravelX]);
  const sealStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -(valueWidth * 0.85 + 8) * segQ(q.value, 0.35, 1) }],
  }), [q, valueWidth]);
  const valueStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -89 * segQ(q.value, 0.35, 1) }, { scale: 1 - 0.15 * segQ(q.value, 0.35, 1) }],
  }), [q]);
  return (
    <Animated.View
      className="rounded-3xl"
      style={[{ backgroundColor: bg, overflow: 'hidden' }, containerStyle]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <View
        className="flex-row items-center"
        style={{
          // Máscara sólida desde o topo: orçado/gasto recolhe
          // atrás do título sem vazar por baixo dele.
          position: 'absolute', left: 0, right: 0, top: 0, zIndex: 6,
          gap: 7, backgroundColor: bg,
          paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4,
        }}
      >
        {/* Símbolo desenhado (Tiago, 2026-12-29): barrinhas
            brancas no círculo âmbar, mesma família dos
            pictogramas do Resumo — o emoji saiu. */}
        <View
          className="items-center justify-center rounded-full"
          style={{ width: 26, height: 26, backgroundColor: 'rgba(255,255,255,0.18)' }}
        >
          <View className="flex-row items-end" style={{ gap: 2.5, paddingBottom: 1 }}>
            <View style={{ width: 3.5, height: 7, borderRadius: 2, backgroundColor: '#FFFFFF' }} />
            <View style={{ width: 3.5, height: 11, borderRadius: 2, backgroundColor: '#FFFFFF' }} />
            <View style={{ width: 3.5, height: 15, borderRadius: 2, backgroundColor: '#FFFFFF' }} />
          </View>
        </View>
        <Text className="font-extrabold text-white flex-1" style={{ fontSize: 14 }} numberOfLines={1}>
          Orçamento do mês
        </Text>
        <Animated.View style={sealStyle}>
          <Seal over={over} />
        </Animated.View>
      </View>
      <Animated.Text
        style={[{
          position: 'absolute', left: 16, right: 16, top: 44, zIndex: 2,
          fontSize: 12.5, color: 'rgba(255,255,255,0.88)',
        }, subStyle]}
        importantForAccessibility={brief ? 'no-hide-descendants' : 'auto'}
      >
        <Text className="font-extrabold">Orçado</Text>{' '}
        <Text className="font-extrabold text-white tabular-nums">{formatBRL(summary.budgetedCents)}</Text>
        {' · '}
        <Text className="font-extrabold">Gasto</Text>{' '}
        <Text className="font-extrabold text-white tabular-nums">{formatBRL(summary.spentCents)}</Text>
      </Animated.Text>
      <Animated.View
        style={[{
          position: 'absolute', left: 16, right: 16, top: 67, zIndex: 2,
          flexDirection: 'row', alignItems: 'center', height: 13, gap: 2,
        }, barStyle]}
      >
        {leftFlex > 0 ? (
          <View style={{ flex: leftFlex, height: 8, borderRadius: 99, backgroundColor: '#FFFFFF' }} />
        ) : null}
        {leftFlex > 0 && rightFlex > 0 ? (
          <View style={{ width: 2, height: 13, borderRadius: 99, backgroundColor: '#FFFFFF' }} />
        ) : null}
        {rightFlex > 0 ? (
          <View style={{ flex: rightFlex, height: 8, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.35)' }} />
        ) : null}
      </Animated.View>
      <Animated.View
        style={[{
          // Fundo verde: ao cruzar a barrinha subindo, os
          // rótulos passam na frente dela sem texto vazado.
          position: 'absolute', left: 16, right: 16, top: 83, zIndex: 3,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 3,
          backgroundColor: bg, paddingVertical: 2,
        }, labelsStyle]}
      >
        <Text className="font-extrabold" style={{ fontSize: 11.5, lineHeight: 14, color: '#FFFFFF' }}>
          ● {leftText}
        </Text>
        <Animated.Text
          className="font-extrabold"
          style={[{ fontSize: 11.5, lineHeight: 14, color: '#FFFFFF' }, rightLabelStyle]}
          importantForAccessibility={brief ? 'no-hide-descendants' : 'auto'}
        >
          {rightText} ●
        </Animated.Text>
      </Animated.View>
      <Animated.Text
        style={[{
          position: 'absolute', left: 14, top: 105, zIndex: 5,
          fontSize: 12.5, fontWeight: '800', color: '#FFFFFF',
          backgroundColor: bg, paddingHorizontal: 2,
        }, footLabelStyle]}
        onLayout={(e) => setLabelWidth(e.nativeEvent.layout.width)}
      >
        {label}
      </Animated.Text>
      <Animated.Text
        className="font-extrabold text-white tabular-nums"
        style={[{
          position: 'absolute', right: 14, top: 102, zIndex: 7, fontSize: 18,
          backgroundColor: bg, paddingHorizontal: 2,
        }, valueStyle]}
        onLayout={(e) => setValueWidth(e.nativeEvent.layout.width)}
      >
        {formatBRL(Math.abs(summary.remainingCents))}
      </Animated.Text>
    </Animated.View>
  );
}

export default function OrcamentoScreen() {
  const services = useServices();

  const [list, setList] = React.useState<BudgetRow[]>([]);
  const [summary, setSummary] = React.useState<BudgetMonthSummary | null>(null);
  const [counts, setCounts] = React.useState<Record<string, number>>({});
  // Grupo aberto (nome da categoria): começa tudo recolhido e
  // só um expande por vez; tocar de novo recolhe.
  const [expandedGroup, setExpandedGroup] = React.useState<string | null>(null);
  // Rolou, o card do mês encolhe para a faixa resumida e fica
  // fixo no topo (Tiago, vídeo 2026-12-29); voltou ao topo,
  // abre inteiro. Histerese para não piscar no limiar.
  const [scrolled, setScrolled] = React.useState(false);
  const expandedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const armExpandedTimer = React.useCallback((name?: string) => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
    // Fecha só o grupo que armou: timer velho não mata grupo novo.
    expandedTimer.current = setTimeout(
      () => setExpandedGroup((cur) => (name == null || cur === name ? null : cur)),
      2500
    );
  }, []);
  // Dedo pousado dentro segura o recolhimento; soltar rearma os
  // 2,5s parados (antes o relógio corria com o dedo na tela).
  const holdExpandedTimer = React.useCallback(() => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);
  React.useEffect(() => () => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);
  // Mês visto no Fluxo é a fonte única desta tela: selo, total,
  // composição, lista e qualquer alteração usam o MESMO mês do
  // card que abriu a tela. Sem parâmetro, cai no mês de hoje.
  const { month: fluxoMonthParam } = useLocalSearchParams<{ month?: string }>();
  const month =
    typeof fluxoMonthParam === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(fluxoMonthParam)
      ? fluxoMonthParam
      : monthOf(todaySP());
  const closed = budgetMonthClosed(month, monthOf(todaySP()));

  const load = React.useCallback(async (_svc?: unknown, _isCurrent?: unknown, dataVersion?: number) => {
    const [list, summary] = await Promise.all([
      services.budgets.list(month),
      services.budgets.getMonthSummary(month, dataVersion),
    ]);
    setList(list);
    setSummary(summary);
    // Bolinha da Lista completa de cada suborçamento, em lote.
    const groups = budgetCategoryGroups(summary);
    const ids = groups.flatMap((g) =>
      g.subs.length > 0 ? g.subs.map((s) => s.categoryId) : [g.categoryId]
    ).filter(Boolean);
    setCounts(ids.length > 0 ? await services.budgets.countBudgetItems(ids, month) : {});
  }, [services, month]);

  useDataEffect(load);

  const groups = React.useMemo(() => budgetCategoryGroups(summary), [summary]);
  const inactive = list.filter((b) => b.is_active !== 1);

  /** Alterar/novo abre tela à parte (orcamento-editar): a lista
   *  fica onde estava e voltar cai no mesmo lugar. */
  const startEdit = React.useCallback((b: BudgetRow) => {
    router.push({ pathname: '/orcamento-editar', params: { month, edit: b.id } });
  }, [month]);

  const openList = React.useCallback((sub: BudgetSubRow) => {
    router.push({
      pathname: '/orcamento-detalhe',
      params: { categoryId: sub.categoryId, month, title: sub.name },
    });
  }, [month]);

  const editSub = React.useCallback((sub: BudgetSubRow) => {
    const row = list.find((b) => b.category_id === sub.categoryId && b.is_active === 1)
      ?? list.find((b) => b.category_id === sub.categoryId);
    if (row) startEdit(row);
  }, [list, startEdit]);

  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Orçamento</Text>
      <Pressable onPress={() => router.push({ pathname: '/orcamento-editar', params: { month } })} className="bg-white/20 rounded-full w-11 h-11 items-center justify-center">
        <Text className="text-2xl font-bold text-white leading-7">＋</Text>
      </Pressable>
    </View>
  );

  const totalPct = summary && summary.budgetedCents > 0
    ? Math.round((summary.spentCents / summary.budgetedCents) * 100)
    : 0;
  const totalOver = budgetOver(totalPct);

  return (
    <Screen
      hero={hero}
      onScroll={(e) => {
        const y = e.nativeEvent.contentOffset.y;
        setScrolled((cur) => (cur ? y > 8 : y > 40));
      }}
      headerArea={summary && summary.items.length > 0 && list.length > 0 ? (
        <TotalCard
          summary={summary}
          pct={totalPct}
          over={totalOver}
          brief={expandedGroup != null || scrolled}
        />
      ) : undefined}
    >
      {/* Mês + selo Aberto/Fechado, uma vez só. */}
      <View className="flex-row items-center" style={{ gap: 8, marginTop: 2 }}>
        <Text className="font-extrabold" style={{ fontSize: 13, letterSpacing: 0.6, color: '#475569' }}>
          {(MONTHS_LONG[parseInt(month.slice(5, 7), 10) - 1] ?? '').toUpperCase()} DE {month.slice(0, 4)}
        </Text>
        <View
          className="rounded-full"
          style={{
            paddingHorizontal: 8, paddingVertical: 2,
            backgroundColor: closed ? '#E2E8F0' : '#FDE68A',
          }}
        >
          <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#64748B' : '#92400E' }}>
            {closed ? '● Fechado' : '● Aberto'}
          </Text>
        </View>
      </View>

      {list.length === 0 ? (
        <EmptyState icon="📊" title="Nenhum orçamento" />
      ) : (
        <>
          {groups.map((g) => {
            const over = budgetOver(g.pct);
            const subs: BudgetSubRow[] = g.subs.length > 0 ? g.subs : [{
              key: g.categoryId,
              categoryId: g.categoryId,
              name: g.name,
              icon: g.icon,
              budgetCents: g.amountCents,
              spentCents: g.spentCents,
              remainingCents: g.remainingCents,
              pct: g.pct,
            }];
            const expanded = expandedGroup === g.name;
            // Pai do grupo para a Nova subcategoria: orçamento de
            // sub traz parent_id; orçamento na categoria toda é
            // ele mesmo o pai.
            const parentRow = list.find(
              (b) => b.is_active === 1 && (b.parent_name ?? b.category_name) === g.name
            );
            const parentId = parentRow ? (parentRow.parent_id ?? parentRow.category_id) : g.categoryId;
            return (
              <Card key={g.name} className="!py-3.5" style={{ overflow: 'hidden' }}>
                <Pressable
                  onPress={() => {
                    if (expanded) {
                      if (expandedTimer.current) clearTimeout(expandedTimer.current);
                      setExpandedGroup(null);
                    } else {
                      setExpandedGroup(g.name);
                      armExpandedTimer(g.name);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  accessibilityLabel={`${g.name}, ${subs.length} subcategoria${subs.length === 1 ? '' : 's'} orçada${subs.length === 1 ? '' : 's'}. ${expanded ? 'Recolher' : 'Expandir'}`}
                  style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                >
                  <View className="flex-row items-center" style={{ gap: 11 }}>
                  <View
                    className="items-center justify-center rounded-2xl"
                    style={{
                      width: 48, height: 48,
                      backgroundColor: over ? '#FFF1F2' : g.pct > 60 ? '#FEF3C7' : '#ECFDF5',
                    }}
                  >
                    <Text style={{ fontSize: 24 }}>{g.icon ?? ICONS.orcamento}</Text>
                    <CountBadge count={subs.length} variant="tile" />
                  </View>
                  <View className="flex-1">
                    <Text className="font-extrabold text-slate-900" style={{ fontSize: 17 }} numberOfLines={1}>
                      {g.name}
                    </Text>
                    <Text className="text-xs text-slate-500" style={{ marginTop: 3 }}>
                      Orçado{' '}
                      <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(g.amountCents)}</Text>
                      {' · Gasto '}
                      <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(g.spentCents)}</Text>
                    </Text>
                  </View>
                  <Seal over={over} />
                  </View>
                  {/* Barra dentro do alvo: o card inteiro parece
                      tocável, então o card inteiro toca. */}
                  <ProgressBar pct={g.pct} className="mt-2" overRightLabel={`estourou ${formatBRL(Math.abs(g.remainingCents))}`} />
                </Pressable>
                {/* Recolhe tipo cartão: subcards entram atrás um
                    do outro e a pilha atrás do cabeçalho; o timer
                    de 2,5s e o toque no grupo só mudam o open. */}
                <CardStackCollapse
                  open={expanded}
                  fallbackHeights={[...subs.map(() => 160), 46]}
                  onTouchStart={holdExpandedTimer}
                  onTouchEnd={() => armExpandedTimer(g.name)}
                  items={[
                    ...subs.map((sub) => (
                      <SubCard
                        key={sub.key}
                        sub={sub}
                        count={counts[sub.categoryId]}
                        onList={openList}
                        onEdit={editSub}
                      />
                    )),
                    <Pressable
                      key="nova-subcategoria"
                      onPress={() => router.push({
                        pathname: '/orcamento-editar',
                        params: { month, parentId },
                      })}
                      accessibilityRole="button"
                      accessibilityLabel={`Nova subcategoria em ${g.name}`}
                      className="items-center justify-center rounded-2xl"
                      style={{
                        paddingVertical: 13,
                        borderWidth: 1.8, borderStyle: 'dashed', borderColor: '#34D399',
                        backgroundColor: '#ECFDF5',
                      }}
                    >
                      <Text className="font-extrabold" style={{ fontSize: 14, color: '#065F46' }}>
                        ＋ Nova subcategoria
                      </Text>
                    </Pressable>,
                  ]}
                />
              </Card>
            );
          })}

          {inactive.map((b) => (
            <Card key={b.id} className="!py-3">
              <View className="flex-row justify-between items-center gap-2">
                <View className="flex-1">
                  <Text className="font-semibold text-slate-500" numberOfLines={1}>
                    {b.parent_name ? `${b.parent_name} ▸ ${b.category_name}` : b.category_name} · inativo
                  </Text>
                  <Text className="text-xs text-slate-400">{formatBRL(b.amount_cents)} por mês</Text>
                </View>
                <Pressable
                  onPress={() => startEdit(b)}
                  className="rounded-full items-center justify-center"
                  style={{ backgroundColor: '#D97706', paddingHorizontal: 26, paddingVertical: 9 }}
                >
                  <Text className="font-extrabold text-white" style={{ fontSize: 14 }}>Alterar</Text>
                </Pressable>
              </View>
            </Card>
          ))}
        </>
      )}

    </Screen>
  );
}
