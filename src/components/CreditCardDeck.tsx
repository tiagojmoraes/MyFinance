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
import { MaterialCommunityIcons } from './icons';
import { colors } from '../theme';
import { formatBRL } from '../lib/money';
import { ymdToBr } from '../lib/dates';
import { Badge, useRollingCents } from './ui';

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
const gradientCache = new Map<string, [string, string]>();
export function bankCardGradient(cardName: string): [string, string] {
  const hit = gradientCache.get(cardName);
  if (hit) return hit;
  const name = (cardName || '').toLowerCase();
  const gradient: [string, string] = name.includes('inter')
    ? ['#FF7A00', '#E85D00']
    : name.includes('nubank')
      ? ['#820AD1', '#5A0890']
      : ['#1E293B', colors.ink];
  gradientCache.set(cardName, gradient);
  return gradient;
}

const PEEK = 64; // quanto de cada cartão de trás espia para fora
const CARD_H = 168; // altura do cartão no baralho (como no desenho aprovado)

/** A cara de um cartão (a mesma da Início de hoje): ícone + nome, vencimento,
 *  selo de estado e "A pagar" com o valor. `tall` estica o cartão para a
 *  altura do baralho e empurra o "A pagar" para baixo; sem ele, a altura é
 *  a do conteúdo (como o cartão sozinho de hoje). */
export const CreditCardFace = React.memo(function CreditCardFace({ card, showBalance, onPress, onPressCard, index, offset, cardW, style, tall }: {
  card: DeckCard;
  showBalance: boolean;
  onPress?: () => void;
  /** Baralho: toque despacha por índice (callback estável do pai);
   *  posição/largura são primitivos — estilo nasce aqui, memoizado,
   *  em vez de objeto novo por cartão a cada desenho da Início. */
  onPressCard?: (index: number) => void;
  index?: number;
  offset?: number;
  cardW?: number;
  style?: StyleProp<ViewStyle>;
  tall?: boolean;
}) {
  // Numero correndo (aprovado 2026-12-24): a fatura do mes sobe de zero
  // ao valor real junto com os outros numeros ao revelar pelo olho.
  const dueShown = useRollingCents(card.dueCents, showBalance && card.hasInvoice);
  const handlePress = React.useCallback(() => {
    if (onPressCard && index != null) onPressCard(index);
    else onPress?.();
  }, [onPress, onPressCard, index]);
  const deckStyle = React.useMemo<ViewStyle | undefined>(
    () => (offset == null || cardW == null ? undefined : {
      position: 'absolute',
      left: 16 + offset * PEEK,
      top: 0,
      width: cardW,
      height: CARD_H,
      zIndex: 100 - Math.abs(offset),
    }),
    [offset, cardW]
  );
  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`Abrir fatura do cartão ${card.cardName}`}
      className={`rounded-card px-4 py-3.5 active:opacity-80 overflow-hidden${tall ? ' justify-between' : ''}`}
      style={deckStyle ?? style}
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
          {card.hasInvoice && card.liveStatus ? (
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
            {card.hasInvoice ? (showBalance ? formatBRL(dueShown) : 'R$ ••••••') : '—'}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

/** O baralho: cartões empilhados na horizontal, todos na mesma altura. */
export const CreditCardDeck = React.memo(function CreditCardDeck({ cards, showBalance, onOpenInvoice }: {
  cards: DeckCard[];
  showBalance: boolean;
  onOpenInvoice: (cardId: string) => void;
}) {
  const { width: screenWidth } = useWindowDimensions();
  const [activeIndex, setActiveIndex] = React.useState(0);
  const activeRef = React.useRef(0);
  const nRef = React.useRef(cards.length);
  nRef.current = cards.length;
  const cardsRef = React.useRef(cards);
  cardsRef.current = cards;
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

  // Criado uma vez: useRef(PanResponder.create(...)) avaliava a
  // criação a cada desenho e jogava o responder novo fora.
  const panResponderRef = React.useRef<ReturnType<typeof PanResponder.create> | null>(null);
  if (panResponderRef.current === null) {
    panResponderRef.current = PanResponder.create({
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
    });
  }
  const panResponder = panResponderRef.current;
  const pressCard = React.useCallback((i: number) => {
    if (i === activeRef.current) onOpenInvoice(cardsRef.current[i].cardId);
    else goTo(i);
  }, [goTo, onOpenInvoice]);

  return (
    <View style={{ width: screenWidth, marginHorizontal: -16 }}>
      <Animated.View
        style={{ height: CARD_H, transform: [{ translateX: dragX }] }}
        {...panResponder.panHandlers}
      >
        {cards.map((card, i) => (
          <CreditCardFace
            key={card.cardId}
            card={card}
            showBalance={showBalance}
            onPressCard={pressCard}
            index={i}
            offset={i - activeIndex}
            cardW={cardW}
            tall
          />
        ))}
      </Animated.View>
      {/* Bolinhas + "N de M": tocar numa bolinha traz o cartão para a frente. */}
      <View className="flex-row items-center justify-center gap-1.5 mt-3">
        {cards.map((card, i) => (
          <DeckDot key={card.cardId} index={i} total={n} active={i === activeIndex} onPress={goTo} />
        ))}
        <Text className="text-xs text-slate-500 ml-1">{`${activeIndex + 1} de ${n}`}</Text>
      </View>
    </View>
  );
});

/** Bolinha do baralho memoizada: trocar o cartão da frente só
 *  repinta as duas bolinhas que mudam de estado. */
const DeckDot = React.memo(function DeckDot({ index, total, active, onPress }: {
  index: number;
  total: number;
  active: boolean;
  onPress: (index: number) => void;
}) {
  const handlePress = React.useCallback(() => onPress(index), [onPress, index]);
  return (
    <Pressable
      onPress={handlePress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`Ir para o cartão ${index + 1} de ${total}`}
    >
      <View className={`rounded-full ${active ? 'bg-emerald-800 w-2.5 h-2.5' : 'bg-slate-300 w-2 h-2'}`} />
    </Pressable>
  );
});
