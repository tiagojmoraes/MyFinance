/**
 * Orçamento no Resumo do Fluxo (pilha aprovada 2026-12-28):
 * um card atrás do outro, alinhados na horizontalzinha — sem
 * cascata, sem leque, sem sensação de continuidade/carrossel.
 * Só a bordinha direita dos de trás passa um pouquinho (7 por
 * card, separação branca). Arrastar carteia: o da frente passa
 * e desce pra trás da pilha, em ciclo, igual ao baralho de
 * cartões mas reto. Tocar na frente abre a tela cheia do
 * Orçamento; tocar na bordinha que espia joga a frente pra trás.
 *
 * Selos: Aberto/Fechado uma vez só, no card do total (é do mês);
 * Dentro/Fora em cada card. Cor pela faixa de uso: 0–60% verde,
 * 61–95% amarelo, acima de 95% vermelho. Estourou mostra só o
 * quanto passou (+15%), nunca 115%, e troca "Falta" negativa
 * por "Estourou" com o valor que passou.
 */

import React from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, {
  runOnJS, useAnimatedStyle, useSharedValue, withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Button, ProgressBar } from './ui';
import { formatBRL } from '../lib/money';
import { ICONS } from '../theme/icons';
import {
  budgetMonthClosed, budgetOver, budgetTone,
  type BudgetCategoryGroup, type BudgetTone,
} from '../lib/budgetSummaryView';
import type { BudgetMonthSummary } from '../services/BudgetService';

const CARD_HEIGHT = 116;
const EDGE = 7;

const TONE_BG: Record<BudgetTone, string> = {
  verde: '#047857',
  amarelo: '#B45309',
  vermelho: '#9F1239',
};

interface DeckItem {
  key: string;
  title: string;
  amountCents: number;
  spentCents: number;
  remainingCents: number;
  pct: number;
  /** Selo Aberto/Fechado só no total: é do mês, uma vez só. */
  monthSeal: boolean;
}

function Seal({ label, bg, color }: { label: string; bg: string; color: string }) {
  return (
    <View
      className="rounded-full"
      style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: bg }}
    >
      <Text className="font-extrabold" style={{ fontSize: 11, color }}>{label}</Text>
    </View>
  );
}

const DeckCardFace = React.memo(function DeckCardFace({
  item, width, closed,
}: {
  item: DeckItem;
  width: number;
  closed: boolean;
}) {
  const over = budgetOver(item.pct);
  return (
    <View
      style={{
        width,
        height: CARD_HEIGHT,
        borderRadius: 16,
        backgroundColor: '#FFFFFF',
        padding: 3,
        // Sem sombra: raio maior que a bordinha de 7 sujava a
        // faixa do vizinho e cortava embaixo no container.
        // Borda fina separa a pilha do fundo bege.
        borderWidth: 1,
        borderColor: 'rgba(15,23,42,0.18)',
      }}
    >
      <View
        className="flex-1"
        style={{
          borderRadius: 13,
          backgroundColor: TONE_BG[budgetTone(item.pct)],
          paddingHorizontal: 14,
          paddingVertical: 8,
        }}
      >
        <View className="flex-row items-center" style={{ gap: 7 }}>
          <Text className="font-extrabold text-white flex-1" style={{ fontSize: 16 }} numberOfLines={1}>
            {item.title}
          </Text>
          {item.monthSeal ? (
            <Seal
              label={closed ? '● Fechado' : '● Aberto'}
              bg={closed ? 'rgba(255,255,255,0.28)' : '#FDE68A'}
              color={closed ? '#FFFFFF' : '#92400E'}
            />
          ) : null}
          <Seal
            label={over ? 'Fora' : 'Dentro'}
            bg={over ? '#FFE4E6' : '#D1FAE5'}
            color={over ? '#9F1239' : '#065F46'}
          />
        </View>
        <Text style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.88)', marginTop: 2 }} numberOfLines={1}>
          <Text className="font-extrabold">Orçado</Text>{' '}
          <Text className="font-extrabold text-white tabular-nums">{formatBRL(item.amountCents)}</Text>
          {' · '}
          <Text className="font-extrabold">Gasto</Text>{' '}
          <Text className="font-extrabold text-white tabular-nums">{formatBRL(item.spentCents)}</Text>
        </Text>
        {/* Barra única em branco sobre a cor da faixa; o % mora
            só nela (consumido × sobrando). */}
        <ProgressBar pct={item.pct} onColor className="mt-1" />
        <View className="flex-row items-end justify-between" style={{ marginTop: 3 }}>
          <Text className="font-extrabold text-white" style={{ fontSize: 12.5 }}>
            {item.remainingCents < 0 ? 'Estourou' : 'Falta'}
          </Text>
          <Text className="font-extrabold text-white tabular-nums" style={{ fontSize: 17 }}>
            {formatBRL(Math.abs(item.remainingCents))}
          </Text>
        </View>
      </View>
    </View>
  );
});

/**
 * Posição na pilha pela fase q do ciclo (0 = frente): q em [0,1)
 * é o card saindo — desliza reto pra esquerda por cima e, quase
 * fora, a camada cai pro fundo e ele volta por trás até assentar
 * atrás, só a bordinha passando. q em [1,n) é a pilha alinhada:
 * mesmo topo, mesma altura, deslocado EDGE por posição.
 */
const DeckCard = React.memo(function DeckCard({
  item, index, count, width, closed, progress,
}: {
  item: DeckItem;
  index: number;
  count: number;
  width: number;
  closed: boolean;
  progress: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const n = count;
    const q = (((progress.value - index) % n) + n) % n;
    let x: number; let zIndex: number;
    if (q >= 1) {
      const slot = n - q; // 0 = frente, 1 = próximo atrás…
      x = Math.min(slot, 2) * EDGE;
      // Sem fade: quem está além do segundo já nasce opaco em
      // x=14, embaixo da pilha, e é revelado pelo avanço.
      zIndex = 60 - Math.round(Math.min(slot, 3) * 10);
    } else {
      const backX = Math.min(n - 1, 2) * EDGE;
      // Sai INTEIRO por cima antes de cair pra trás: parar com
      // 24px visíveis e trocar de camada engolia a faixa num
      // frame só. Fora da tela, assenta atrás sem cruzar de
      // volta por baixo dos outros.
      const exitX = -(width + 16);
      if (q < 0.5) {
        const t = q / 0.5;
        const e = t * t * (3 - 2 * t);
        x = exitX * e;
        zIndex = 80;
      } else {
        x = backX;
        zIndex = 15;
      }
    }
    // Pixel inteiro: faixa de 7px com x fracionário piscava.
    return { zIndex, transform: [{ translateX: Math.round(x) }] };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: 0, top: 0 }, style]}
    >
      <DeckCardFace item={item} width={width} closed={closed} />
    </Animated.View>
  );
});

export const BudgetDeckCard = React.memo(function BudgetDeckCard({
  budgetSum, budgetGroups, month, currentMonth, onConfigure,
}: {
  budgetSum: BudgetMonthSummary | null;
  budgetGroups: BudgetCategoryGroup[];
  month: string;
  currentMonth: string;
  onConfigure: () => void;
}) {
  const items = React.useMemo<DeckItem[]>(() => {
    if (!budgetSum || budgetSum.items.length === 0) return [];
    const totalPct = budgetSum.budgetedCents > 0
      ? Math.round((budgetSum.spentCents / budgetSum.budgetedCents) * 100)
      : 0;
    return [
      {
        key: 'total',
        title: `${ICONS.orcamento} Orçamento`,
        amountCents: budgetSum.budgetedCents,
        spentCents: budgetSum.spentCents,
        remainingCents: budgetSum.remainingCents,
        pct: totalPct,
        monthSeal: true,
      },
      ...budgetGroups.map((g) => ({
        key: g.name,
        title: g.icon ? `${g.icon} ${g.name}` : g.name,
        amountCents: g.amountCents,
        spentCents: g.spentCents,
        remainingCents: g.remainingCents,
        pct: g.pct,
        monthSeal: false,
      })),
    ];
  }, [budgetSum, budgetGroups]);

  const [deckWidth, setDeckWidth] = React.useState(0);
  const [frontIndex, setFrontIndex] = React.useState(0);
  const progress = useSharedValue(0);
  const startProgress = useSharedValue(0);
  const many = items.length > 1;
  const cardWidth = deckWidth > 0 ? deckWidth - (many ? Math.min(items.length - 1, 2) * EDGE : 0) : 0;
  const closed = budgetMonthClosed(month, currentMonth);

  const goToStep = React.useCallback((target: number, velocity = 0) => {
    const n = items.length;
    if (n === 0) return;
    setFrontIndex(((Math.round(target) % n) + n) % n);
    progress.value = withSpring(target, {
      damping: 27, stiffness: 165, mass: 0.7, velocity,
    }, (finished) => {
      if (finished) progress.value = ((Math.round(target) % n) + n) % n;
    });
  }, [items.length, progress]);

  const goToIndex = React.useCallback((index: number) => {
    const n = items.length;
    const current = Math.round(progress.value);
    const frontNow = ((current % n) + n) % n;
    // Sempre carteando no mesmo sentido (sem caminho curto
    // invertendo a direção do gesto).
    const delta = (((index - frontNow) % n) + n) % n;
    goToStep(current + delta);
  }, [items.length, progress, goToStep]);

  React.useEffect(() => {
    if (frontIndex > items.length - 1) goToStep(Math.max(0, items.length - 1));
  }, [items.length, frontIndex, goToStep]);
  // Mês novo abre no total, não na categoria onde parou.
  React.useEffect(() => {
    progress.value = 0;
    setFrontIndex(0);
  }, [month, progress]);

  const tapStage = React.useCallback((x: number) => {
    // Bordinha que espia à direita: carteia. Frente: tela cheia.
    if (many && x > deckWidth - Math.min(items.length - 1, 2) * EDGE - 10) {
      // Só a bordinha que espia carteia; o resto da frente abre.
      goToStep(Math.round(progress.value) + 1);
    } else {
      onConfigure();
    }
  }, [many, deckWidth, items.length, progress, goToStep, onConfigure]);

  const gesture = React.useMemo(
    () => Gesture.Exclusive(
      Gesture.Pan()
        .enabled(many)
        .activeOffsetX([-8, 8])
        .failOffsetY([-14, 14])
        .onStart(() => { startProgress.value = progress.value; })
        .onUpdate((e) => {
          progress.value = startProgress.value - e.translationX / 190;
        })
        .onEnd((e) => {
          let target = Math.round(progress.value);
          if (e.velocityX < -450) target = Math.floor(progress.value) + 1;
          else if (e.velocityX > 450) target = Math.ceil(progress.value) - 1;
          runOnJS(goToStep)(target, -e.velocityX / 190);
        }),
      Gesture.Tap()
        .maxDistance(10)
        .onEnd((e) => { runOnJS(tapStage)(e.x); }),
    ),
    [many, progress, startProgress, goToStep, tapStage],
  );

  if (items.length === 0) {
    return (
      <View className="gap-2">
        <Text className="text-xs text-center text-emerald-900/70 py-1">
          Nenhum orçamento ativo — cadastre em Ações rápidas › Orçamento.
        </Text>
        <Button label="Cadastrar / alterar orçamento ›" variant="primary" bg="bg-[#064E3B]" onPress={onConfigure} />
      </View>
    );
  }

  const front = items[frontIndex];
  return (
    <View>
      <GestureDetector gesture={gesture}>
        <View
          style={{ height: CARD_HEIGHT, overflow: many ? 'hidden' : 'visible' }}
          onLayout={(e) => setDeckWidth(e.nativeEvent.layout.width)}
          accessibilityRole="button"
          accessibilityLabel={front ? `Abrir orçamento: ${front.title}` : undefined}
        >
          {deckWidth > 0 && front ? (
            many ? (
              items.map((item, index) => (
                <DeckCard
                  key={item.key}
                  item={item}
                  index={index}
                  count={items.length}
                  width={cardWidth}
                  closed={closed}
                  progress={progress}
                />
              ))
            ) : (
              <DeckCardFace item={front} width={cardWidth} closed={closed} />
            )
          ) : null}
        </View>
      </GestureDetector>
      {many ? (
        <View className="flex-row items-center justify-center" style={{ gap: 7, marginTop: 6, height: 16 }}>
          {items.map((item, index) => (
            <Pressable
              key={item.key}
              onPress={() => goToIndex(index)}
              accessibilityRole="button"
              accessibilityLabel={`Mostrar ${item.title}`}
              hitSlop={8}
              style={{
                width: 9,
                height: 9,
                borderRadius: 999,
                backgroundColor: index === frontIndex ? '#07503a' : '#cbd5e1',
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
});
