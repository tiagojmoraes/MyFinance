/** Baralho de cartões de crédito da Início (2026-12-08, aprovado por Tiago):
 *  com 2+ cartões, eles ficam um do ladinho do outro, na mesma altura, um
 *  atrás do outro — o da frente inteiro e os de trás espiando só um
 *  pedacinho, como carteira de verdade. Arrastar para o lado (tipo Tinder)
 *  troca o cartão da frente; tocar no cartão abre a fatura dele direto;
 *  tocar num cartão de trás (ou numa bolinha) traz ele para a frente.
 *  A cor do cartão segue a cor predominante do banco (Inter = laranja,
 *  Nubank = roxo; os outros bancos entram um por um). Com 1 cartão só, a
 *  Início mostra o cartão sozinho (sem baralho), com a cor do banco. */

import React from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Animated,
  PanResponder,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { colors } from '../theme';
import { formatBRL } from '../lib/money';
import { ymdToBr } from '../lib/dates';
import { Badge } from './ui';

/** Campos do resumo de cartão que o baralho usa (o resumo completo da
 *  Início tem mais campos; a tipagem estrutural aceita ele aqui). */
export interface DeckCard {
  cardId: string;
  cardName: string;
  lastFour: string | null;
  hasInvoice: boolean;
  dueCents: number;
  dueDate: string | null;
  liveStatus: string | null;
}

/** Cor do cartão conforme o banco (predominante). Inter = laranja,
 *  Nubank = roxo; sem cor definida, o gradiente escuro de hoje. */
export function bankCardGradient(cardName: string): [string, string] {
  const name = (cardName || '').toLowerCase();
  if (name.includes('inter')) return ['#FF7A00', '#E85D00'];
  if (name.includes('nubank')) return ['#820AD1', '#5A0890'];
  return ['#1E293B', colors.ink];
}

/** A cara de um cartão (a mesma da Início de hoje): ícone + nome, vencimento,
 *  selo de estado e "A pagar" com o valor. `tall` estica o cartão para a
 *  altura do baralho e empurra o "A pagar" para baixo; sem ele, a altura é
 *  a do conteúdo (como o cartão sozinho de hoje). */
export function CreditCardFace({ card, showBalance, onPress, style, tall }: {
  card: DeckCard;
  showBalance: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  tall?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Abrir fatura do cartão ${card.cardName}`}
      className={`rounded-card px-4 py-3.5 active:opacity-80 overflow-hidden${tall ? ' justify-between' : ''}`}
      style={style}
    >
      <LinearGradient
        colors={bankCardGradient(card.cardName)}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View>
        <View className="flex-row items-center gap-1.5">
          <MaterialCommunityIcons name="credit-card-outline" size={20} color="#ffffff" />
          <Text className="font-semibold text-white" numberOfLines={1}>
            {card.cardName}
            {card.lastFour ? ` ••${card.lastFour}` : ''}
          </Text>
        </View>
        <Text className="text-xs text-white/70 mt-0.5">
          {card.hasInvoice ? `vence ${card.dueDate ? ymdToBr(card.dueDate).slice(0, 5) : '—'}` : 'sem fatura no mês'}
        </Text>
        <View className="flex-row gap-1 mt-1 items-center flex-wrap">
          {card.hasInvoice && card.liveStatus && ['PAID', 'OVERDUE', 'PARTIALLY_PAID'].includes(card.liveStatus) ? (
            <Badge status={card.liveStatus} />
          ) : null}
        </View>
      </View>
      {/* Setinha "›" removida a pedido de Tiago (2026-12-08) — o toque
          continua abrindo a fatura direto. "A pagar" com o valor à direita. */}
      <View className="flex-row justify-end items-end mt-2">
        <View className="items-end gap-0.5">
          <Text className="text-xs font-semibold text-white/70">A pagar</Text>
          {/* v197: valor "A pagar" em BRANCO como no esboço. */}
          <Text
            className={`text-lg font-bold tabular-nums ${!card.hasInvoice ? 'text-white/50' : 'text-white'}`}
          >
            {card.hasInvoice ? (showBalance ? formatBRL(card.dueCents) : 'R$ ••••••') : '—'}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const PEEK = 64; // quanto de cada cartão de trás espia para fora
const CARD_H = 168; // altura do cartão no baralho (como no desenho aprovado)

/** O baralho: cartões empilhados na horizontal, todos na mesma altura. */
export function CreditCardDeck({ cards, showBalance, onOpenInvoice }: {
  cards: DeckCard[];
  showBalance: boolean;
  onOpenInvoice: (cardId: string) => void;
}) {
  const { width: screenWidth } = useWindowDimensions();
  const [activeIndex, setActiveIndex] = React.useState(0);
  const activeRef = React.useRef(0);
  const nRef = React.useRef(cards.length);
  nRef.current = cards.length;
  const dragX = React.useRef(new Animated.Value(0)).current;

  const n = cards.length;
  // Largura do cartão da frente: reserva espaço para até 2 cartões espiando.
  const cardW = screenWidth - 16 - PEEK * Math.min(2, n - 1);

  // Mantém o índice válido se a lista de cartões mudar.
  React.useEffect(() => {
    if (activeIndex > n - 1) {
      activeRef.current = n - 1;
      setActiveIndex(n - 1);
    }
  }, [n, activeIndex]);

  const goTo = React.useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(nRef.current - 1, next));
    activeRef.current = clamped;
    setActiveIndex(clamped);
  }, []);

  const panResponder = React.useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderMove: (_e, g) => {
        // Não deixa arrastar para além das pontas do baralho.
        let dx = g.dx;
        if (activeRef.current === 0 && dx > 0) dx = 0;
        if (activeRef.current === nRef.current - 1 && dx < 0) dx = 0;
        // Trava o arrasto num passo e meio, para o cartão não sumir da tela.
        dx = Math.max(-(PEEK + 40), Math.min(PEEK + 40, dx));
        dragX.setValue(dx);
      },
      onPanResponderRelease: (_e, g) => {
        const dx = g.dx;
        if (dx < -60 && activeRef.current < nRef.current - 1) {
          // Vai para o próximo: anima o baralho um passo para a esquerda e
          // só então troca o índice (sem pulo visual).
          Animated.timing(dragX, { toValue: -PEEK, duration: 160, useNativeDriver: true }).start(() => {
            goTo(activeRef.current + 1);
            dragX.setValue(0);
          });
        } else if (dx > 60 && activeRef.current > 0) {
          Animated.timing(dragX, { toValue: PEEK, duration: 160, useNativeDriver: true }).start(() => {
            goTo(activeRef.current - 1);
            dragX.setValue(0);
          });
        } else {
          Animated.spring(dragX, { toValue: 0, useNativeDriver: true }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(dragX, { toValue: 0, useNativeDriver: true }).start();
      },
    }),
  ).current;

  return (
    <View style={{ width: screenWidth, marginHorizontal: -16 }}>
      <Animated.View
        style={{ height: CARD_H, transform: [{ translateX: dragX }] }}
        {...panResponder.panHandlers}
      >
        {cards.map((card, i) => {
          const offset = i - activeIndex;
          return (
            <CreditCardFace
              key={card.cardId}
              card={card}
              showBalance={showBalance}
              onPress={() => {
                if (i === activeIndex) onOpenInvoice(card.cardId);
                else goTo(i);
              }}
              tall
              style={{
                position: 'absolute',
                left: 16 + offset * PEEK,
                top: 0,
                width: cardW,
                height: CARD_H,
                zIndex: 100 - Math.abs(offset),
              }}
            />
          );
        })}
      </Animated.View>
      {/* Bolinhas + "N de M": tocar numa bolinha traz o cartão para a frente. */}
      <View className="flex-row items-center justify-center gap-1.5 mt-3">
        {cards.map((card, i) => (
          <Pressable
            key={card.cardId}
            onPress={() => goTo(i)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Ir para o cartão ${i + 1} de ${n}`}
          >
            <View className={`rounded-full ${i === activeIndex ? 'bg-emerald-800 w-2.5 h-2.5' : 'bg-slate-300 w-2 h-2'}`} />
          </Pressable>
        ))}
        <Text className="text-xs text-slate-500 ml-1">{`${activeIndex + 1} de ${n}`}</Text>
      </View>
    </View>
  );
}
