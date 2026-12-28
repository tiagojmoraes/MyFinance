/** Cartao de credito dentro do grupo aglutinado da Inicio (aprovado
 *  2026-12-24): linha compacta na cor original do banco (Inter =
 *  laranja, Itaú = laranja, PicPay = verde; banco desconhecido,
 *  o gradiente escuro),
 *  icone em circulo translucido, nome, estado + vencimento e o
 *  "A pagar" a direita. Tocar abre a fatura do cartao. Sem flechinha:
 *  o grupo se explica pelo selo com a quantidade, igual as contas. */

import React from 'react';
import {
  View, Text, Pressable, StyleSheet, ScrollView,
  type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from './icons';
import { colors, STATUS_LABELS } from '../theme';
import { formatBRL } from '../lib/money';
import { ymdToBr } from '../lib/dates';
import { bankForCard } from '../lib/banks';
import { useRollingCents } from './ui';

/** Campos do resumo de cartao que a linha usa (o resumo completo da
 *  Inicio tem mais campos; a tipagem estrutural aceita ele aqui). */
export interface CardSummary {
  cardId: string;
  cardName: string;
  bankCode?: string | null;
  lastFour: string | null;
  hasInvoice: boolean;
  dueCents: number;
  dueDate: string | null;
  liveStatus: string | null;
}

interface BankCardPaint {
  gradient: [string, string];
  foreground: string;
  muted: string;
  faint: string;
  iconBackground: string;
}

function shade(hex: string, factor: number): string {
  const value = hex.replace('#', '');
  const channel = (start: number) => Math.round(parseInt(value.slice(start, start + 2), 16) * factor)
    .toString(16).padStart(2, '0');
  return `#${channel(0)}${channel(2)}${channel(4)}`.toUpperCase();
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((start) => parseInt(value.slice(start, start + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Cor do cartão conforme o banco emissor: código gravado manda e o
 *  nome é a reserva. A cor vem do catálogo único de bancos, então
 *  banco novo no catálogo já nasce colorido aqui também. */
const paintCache = new Map<string, BankCardPaint>();
export function bankCardPaint(cardName: string, bankCode?: string | null): BankCardPaint {
  const key = `${bankCode ?? ''}|${cardName}`;
  const hit = paintCache.get(key);
  if (hit) return hit;
  const bank = bankForCard(cardName, bankCode);
  const base = bank?.color ?? '#1E293B';
  const darkText = !!bank?.textColor || luminance(base) > 0.62;
  const paint: BankCardPaint = {
    gradient: [base, bank ? shade(base, 0.78) : colors.ink],
    foreground: bank?.textColor ?? (darkText ? '#10233B' : '#FFFFFF'),
    muted: darkText ? 'rgba(16,35,59,0.72)' : 'rgba(255,255,255,0.80)',
    faint: darkText ? 'rgba(16,35,59,0.52)' : 'rgba(255,255,255,0.50)',
    iconBackground: darkText ? 'rgba(16,35,59,0.10)' : 'rgba(255,255,255,0.16)',
  };
  paintCache.set(key, paint);
  return paint;
}

const CARD_HEIGHT = 116;
const CARD_GAP = 12;
const DECK_SIDE = 14;
/** Quanto da proxima carta espia alem da separacao (print aprovado:
 *  frente de 284 numa tela de 390, espiando 48 da seguinte). */
const PEEK = 48;

const DeckCard = React.memo(function DeckCard({ card, width, showBalance, front, onPress }: {
  card: CardSummary;
  width: number;
  showBalance: boolean;
  front: boolean;
  onPress: () => void;
}) {
  // Numero correndo (aprovado 2026-12-24): a fatura do mes sobe de zero
  // ao valor real junto com os outros numeros ao revelar pelo olho.
  const dueShown = useRollingCents(card.dueCents, showBalance && card.hasInvoice);
  const paint = bankCardPaint(card.cardName, card.bankCode);
  const statusLabel = card.hasInvoice && card.liveStatus ? STATUS_LABELS[card.liveStatus] : null;
  const dueLabel = !card.hasInvoice
    ? 'sem fatura no mês'
    : `vence ${card.dueDate ? ymdToBr(card.dueDate).slice(0, 5) : '—'}`;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={front
        ? `Abrir fatura do cartão ${card.cardName}`
        : `Trazer o cartão ${card.cardName} para a frente`}
      className="rounded-[18px] overflow-hidden active:opacity-90"
      style={{
        width,
        height: CARD_HEIGHT,
        paddingHorizontal: 16,
        paddingVertical: 14,
        shadowColor: paint.gradient[1],
        shadowOpacity: front ? 0.28 : 0,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 8 },
        elevation: front ? 5 : 0,
      }}
    >
      <LinearGradient
        colors={paint.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View className="flex-row items-center gap-2">
        <MaterialCommunityIcons name="credit-card-outline" size={20} color={paint.foreground} />
        <Text className="font-extrabold flex-1" style={{ fontSize: 18, color: paint.foreground }} numberOfLines={1}>
          {card.cardName}
          {card.lastFour ? ` ••${card.lastFour}` : ''}
        </Text>
      </View>
      <Text style={{ fontSize: 13, color: paint.muted, marginTop: 4 }} numberOfLines={1}>{dueLabel}</Text>
      {statusLabel ? (
        <View
          className="self-start rounded-full"
          style={{ marginTop: 7, paddingHorizontal: 9, paddingVertical: 4, backgroundColor: paint.iconBackground }}
        >
          <Text className="font-extrabold" style={{ fontSize: 11, color: paint.foreground }}>{statusLabel}</Text>
        </View>
      ) : null}
      <View className="absolute flex-row items-end justify-between" style={{ left: 16, right: 16, bottom: 12 }}>
        <Text style={{ fontSize: 12, color: paint.muted }}>A pagar</Text>
        <Text
          className="font-extrabold tabular-nums"
          style={{ fontSize: 20, color: card.hasInvoice ? paint.foreground : paint.faint }}
        >
          {card.hasInvoice ? (showBalance ? formatBRL(dueShown) : 'R$ ••••••') : '—'}
        </Text>
      </View>
    </Pressable>
  );
});

/** Baralho horizontal: a rolagem nativa arrasta e encaixa carta a
 *  carta (snap pelo passo carta + separacao); a carta da frente e a
 *  do indice atual, a seguinte espia depois da separacao branca. */
export const CreditCardDeck = React.memo(function CreditCardDeck({
  cards, showBalance, onOpenInvoice, onHoldChange,
}: {
  cards: CardSummary[];
  showBalance: boolean;
  onOpenInvoice: (cardId: string) => void;
  /** Segurando/arrastando/tocando: o pai pausa o recolhimento. */
  onHoldChange?: (held: boolean) => void;
}) {
  const [deckWidth, setDeckWidth] = React.useState(0);
  const [frontIndex, setFrontIndex] = React.useState(0);
  const scrollRef = React.useRef<ScrollViewInstance>(null);
  const many = cards.length > 1;
  // Carta da frente: sobra a margem da esquerda, a separacao e a
  // espiada da proxima. Com um cartao so, ocupa a largura toda.
  const cardWidth = deckWidth > 0
    ? (many ? deckWidth - DECK_SIDE - CARD_GAP - PEEK : deckWidth - DECK_SIDE * 2)
    : 0;
  const step = cardWidth + CARD_GAP;

  // Conjunto mudou (cartao novo/removido): indice nunca aponta para
  // fora da lista.
  React.useEffect(() => {
    if (frontIndex > cards.length - 1) setFrontIndex(Math.max(0, cards.length - 1));
  }, [cards.length, frontIndex]);

  const goTo = React.useCallback((index: number) => {
    setFrontIndex(index);
    if (step > 0) scrollRef.current?.scrollTo({ x: index * step, animated: true });
  }, [step]);

  const settle = React.useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (step <= 0) return;
    const index = Math.round(e.nativeEvent.contentOffset.x / step);
    setFrontIndex(Math.min(Math.max(index, 0), cards.length - 1));
  }, [step, cards.length]);

  const hold = React.useCallback((held: boolean) => onHoldChange?.(held), [onHoldChange]);
  React.useEffect(() => () => onHoldChange?.(false), [onHoldChange]);

  return (
    <View>
      <View
        style={{ height: CARD_HEIGHT, marginHorizontal: -DECK_SIDE }}
        onLayout={(e) => setDeckWidth(e.nativeEvent.layout.width)}
      >
        {deckWidth > 0 ? (
          <ScrollView
            ref={scrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            bounces={false}
            decelerationRate="fast"
            snapToInterval={many ? step : undefined}
            snapToAlignment="start"
            onTouchStart={() => hold(true)}
            onTouchEnd={() => hold(false)}
            onTouchCancel={() => hold(false)}
            onMomentumScrollEnd={settle}
            onScrollEndDrag={settle}
            contentContainerStyle={{
              paddingHorizontal: DECK_SIDE,
              gap: CARD_GAP,
              // Respiro no fim para a ultima carta encaixar na frente
              // deixando a separacao + espiada vazias a direita.
              paddingRight: many ? CARD_GAP + PEEK : DECK_SIDE,
            }}
          >
            {cards.map((card, index) => (
              <DeckCard
                key={card.cardId}
                card={card}
                width={cardWidth}
                showBalance={showBalance}
                front={index === frontIndex}
                onPress={() => (index === frontIndex ? onOpenInvoice(card.cardId) : goTo(index))}
              />
            ))}
          </ScrollView>
        ) : null}
      </View>
      {many ? (
        <View className="flex-row items-center justify-center" style={{ gap: 7, marginTop: 12 }}>
          {cards.map((card, index) => (
            <Pressable
              key={card.cardId}
              onPress={() => goTo(index)}
              onPressIn={() => hold(true)}
              onPressOut={() => hold(false)}
              accessibilityRole="button"
              accessibilityLabel={`Mostrar o cartão ${card.cardName}`}
              hitSlop={8}
              style={{
                width: index === frontIndex ? 10 : 8,
                height: index === frontIndex ? 10 : 8,
                borderRadius: 999,
                backgroundColor: index === frontIndex ? '#07503a' : '#cbd5e1',
              }}
            />
          ))}
          <Text style={{ fontSize: 12, color: '#64748b', marginLeft: 2 }}>
            {frontIndex + 1} de {cards.length}
          </Text>
        </View>
      ) : null}
    </View>
  );
});
