/**
 * Peças de movimento padrão das telas do mês (Orçamento e
 * Programação de Compra, aprovadas por Tiago em 2026-12-29):
 *
 *  · CardMesMovimento — card cheio no topo que, rolando ou com
 *    um grupo aberto, recolhe para a faixa breve resumida fixa:
 *    título e selo à esquerda, valor na ponta direita, linha
 *    branca colada e percentuais nas pontas — nada no meio,
 *    nada cortado. Metamorfose de verdade: cada peça viaja para
 *    o lugar dela na faixa, a linha de detalhe recolhe atrás da
 *    máscara do título e a barrinha sobe afinando.
 *  · CardStackCollapse — recolhimento tipo cartão de crédito:
 *    cada carta desliza para trás da de cima, a pilha junta e
 *    entra atrás do cabeçalho do grupo; expandindo, sai carta
 *    por carta pelo mesmo caminho. Nada esmaece, nada surge na
 *    frente, nenhuma carta atravessa a pilha inteira por trás
 *    das outras (letras vazando nos vãos — Tiago, 2026-12-29).
 */

import React from 'react';
import { View, Text } from 'react-native';
import Animated, {
  Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { formatBRL } from '../lib/money';

/** Símbolo desenhado do Orçamento: barrinhas brancas no
 *  círculo translúcido sobre a cor do card (sem emoji). */
export function BarrinhasIcon() {
  return (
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
  );
}

/** Símbolo desenhado da Programação: calendário branco no
 *  círculo translúcido sobre a cor do card (sem emoji). */
export function CalendarioIcon() {
  return (
    <View
      className="items-center justify-center rounded-full"
      style={{ width: 26, height: 26, backgroundColor: 'rgba(255,255,255,0.18)' }}
    >
      <View
        style={{
          width: 15, height: 14, borderRadius: 3,
          borderWidth: 1.8, borderColor: '#FFFFFF', overflow: 'hidden',
        }}
      >
        <View style={{ height: 4, backgroundColor: '#FFFFFF' }} />
        <View className="flex-row" style={{ gap: 2, paddingHorizontal: 2, paddingTop: 2 }}>
          <View style={{ width: 2.5, height: 2.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
          <View style={{ width: 2.5, height: 2.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
          <View style={{ width: 2.5, height: 2.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
        </View>
      </View>
    </View>
  );
}

/** Símbolo desenhado da Poupança: nota de dinheiro branca no
 *  círculo translúcido sobre a cor do card (sem emoji). */
export function DinheiroIcon() {
  return (
    <View
      className="items-center justify-center rounded-full"
      style={{ width: 26, height: 26, backgroundColor: 'rgba(255,255,255,0.18)' }}
    >
      <View
        className="items-center justify-center"
        style={{
          width: 16, height: 11, borderRadius: 2.5,
          borderWidth: 1.8, borderColor: '#FFFFFF',
        }}
      >
        <View style={{ width: 5, height: 5, borderRadius: 99, borderWidth: 1.6, borderColor: '#FFFFFF' }} />
      </View>
    </View>
  );
}

function segQ(q: number, a: number, b: number): number {
  'worklet';
  return Math.max(0, Math.min(1, (q - a) / (b - a)));
}

export function CardMesMovimento({
  bg, title, briefTitle, icon, seal, sub, pct, leftText, rightText,
  rightExitsBrief = false, footLabel, footLabelExitsBrief = false,
  footValueCents, brief,
}: {
  bg: string;
  title: string;
  /** Título curto da faixa breve (opção 2 aprovada por Tiago,
   *  2026-12-31): sem redundância, para título, selo e valor
   *  de 4+ dígitos caberem sem truncar nem grudar. O card
   *  cheio continua com o título inteiro. */
  briefTitle?: string;
  icon: React.ReactNode;
  seal: React.ReactNode;
  /** Linha de detalhe do card cheio (recolhe atrás do título). */
  sub: React.ReactNode;
  pct: number;
  leftText: string;
  rightText: string;
  /** Orçamento: o rótulo da direita sai na faixa breve (o
   *  Estourou/Falta ocupa a ponta). Programação: os dois
   *  percentuais ficam nas pontas. */
  rightExitsBrief?: boolean;
  footLabel: string;
  /** Programação: "Sobra do mês" sai na faixa breve (a ponta
   *  esquerda é do percentual). Orçamento: Estourou/Falta viaja
   *  para a ponta direita embaixo da linha. */
  footLabelExitsBrief?: boolean;
  footValueCents: number;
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
  const leftFlex = Math.max(0, Math.min(100, pct));
  const rightFlex = 100 - leftFlex;
  // Na faixa breve o rótulo do rodapé encosta na ponta direita.
  const labelTravelX = width > 0 ? Math.max(0, width - 28 - labelWidth) : 240;
  const containerStyle = useAnimatedStyle(() => ({
    height: 141 + (70 - 141) * q.value,
  }), [q]);
  // Cada peça na sua vez: detalhe e o que sai primeiro, o
  // percentual sobe, o rótulo do rodapé anda pela base e só
  // depois sobe junto do valor — nenhuma peça atravessa o
  // texto de outra no caminho.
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
    transform: [{ translateX: (rightExitsBrief ? 130 : 0) * segQ(q.value, 0, 0.45) }],
  }), [q, rightExitsBrief]);
  const footLabelStyle = useAnimatedStyle(() => ({
    transform: footLabelExitsBrief
      ? [{ translateX: -180 * segQ(q.value, 0, 0.45) }]
      : [
          { translateX: labelTravelX * segQ(q.value, 0, 0.55) },
          { translateY: -55 * segQ(q.value, 0.45, 1) },
        ],
  }), [q, labelTravelX, footLabelExitsBrief]);
  const sealStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -(valueWidth * 0.85 + 16) * segQ(q.value, 0.35, 1) }],
  }), [q, valueWidth]);
  const titleFullStyle = useAnimatedStyle(() => ({
    opacity: 1 - segQ(q.value, 0.35, 0.7),
  }), [q]);
  const titleBriefStyle = useAnimatedStyle(() => ({
    opacity: segQ(q.value, 0.35, 0.7),
  }), [q]);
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
          // Máscara sólida desde o topo: o detalhe recolhe
          // atrás do título sem vazar por baixo dele.
          position: 'absolute', left: 0, right: 0, top: 0, zIndex: 6,
          gap: 10, backgroundColor: bg,
          paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4,
        }}
      >
        {icon}
        <View className="flex-1" style={{ height: 19, justifyContent: 'center' }}>
          <Animated.Text
            className="font-extrabold text-white"
            style={[{ fontSize: 14, position: 'absolute', left: 0, right: 0 }, titleFullStyle]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            importantForAccessibility={brief && briefTitle ? 'no-hide-descendants' : 'auto'}
          >
            {title}
          </Animated.Text>
          {briefTitle ? (
            <Animated.Text
              className="font-extrabold text-white"
              style={[{ fontSize: 14, position: 'absolute', left: 0, right: 0 }, titleBriefStyle]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              importantForAccessibility={brief ? 'auto' : 'no-hide-descendants'}
            >
              {briefTitle}
            </Animated.Text>
          ) : null}
        </View>
        <Animated.View style={sealStyle}>
          {seal}
        </Animated.View>
      </View>
      <Animated.Text
        style={[{
          position: 'absolute', left: 16, right: 16, top: 44, zIndex: 2,
          fontSize: 12.5, color: 'rgba(255,255,255,0.88)',
        }, subStyle]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        importantForAccessibility={brief ? 'no-hide-descendants' : 'auto'}
      >
        {sub}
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
          // Fundo da cor do card: ao cruzar a barrinha subindo,
          // os rótulos passam na frente dela sem texto vazado.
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
          importantForAccessibility={brief && rightExitsBrief ? 'no-hide-descendants' : 'auto'}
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
        importantForAccessibility={brief && footLabelExitsBrief ? 'no-hide-descendants' : 'auto'}
      >
        {footLabel}
      </Animated.Text>
      <Animated.Text
        className="font-extrabold text-white tabular-nums"
        style={[{
          position: 'absolute', right: 14, top: 102, zIndex: 7, fontSize: 18, flexShrink: 0,
          backgroundColor: bg, paddingHorizontal: 2,
        }, valueStyle]}
        onLayout={(e) => setValueWidth(e.nativeEvent.layout.width)}
      >
        {formatBRL(Math.abs(footValueCents))}
      </Animated.Text>
    </Animated.View>
  );
}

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
 *  lugar dela. */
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
      collapsable={false}
      onLayout={(e) => onMeasure(index, e.nativeEvent.layout.height)}
    >
      {children}
    </Animated.View>
  );
}

export function CardStackCollapse({ open, items, fallbackHeights, onTouchStart, onTouchEnd }: {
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
      collapsable={false}
      pointerEvents={open ? 'auto' : 'none'}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {/* Desenha de trás para frente: no Android, sem elevation
          (que escapava do recorte), quem manda na pilha é a ordem
          de desenho — a última carta desenhada fica na frente. */}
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
