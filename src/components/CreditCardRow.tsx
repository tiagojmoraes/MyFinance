/** Cartao de credito dentro do grupo aglutinado da Inicio (aprovado
 *  2026-12-24; leque carteado 2026-12-28): carta slim na cor original do banco (Inter =
 *  laranja, Itaú = laranja, PicPay = verde; banco desconhecido,
 *  o gradiente escuro),
 *  icone em circulo translucido, nome, estado + vencimento e o
 *  "A pagar" a direita. Tocar abre a fatura do cartao. Sem flechinha:
 *  o grupo se explica pelo selo com a quantidade, igual as contas. */

import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Animated, {
  runOnJS, useAnimatedStyle, useSharedValue, withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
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

const CARD_HEIGHT = 104;
/** Leque carteado (modelo 2 aprovado 2026-12-28): carta da frente
 *  girada -3,4 graus, a proxima atras girada +5 espiando a direita,
 *  borda branca de 6 em volta de cada carta = a separacao entre elas.
 *  Girar o leque com o dedo traz a de tras (o verde) para a frente.
 *  Conjunto enxuto (2026-12-28): carta 116 -> 104 e palco 158 -> 132
 *  para o grupo expandido, bolinhas e "1 de 2" caberem na Visao
 *  Geral sem rolar a tela. */
const FAN_STAGE_HEIGHT = 132;
const FAN_BACK_X = 36;

const DeckCard = React.memo(function DeckCard({ card, width, showBalance }: {
  card: CardSummary;
  width: number;
  showBalance: boolean;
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
    <View
      style={{
        width,
        height: CARD_HEIGHT,
        borderRadius: 20,
        backgroundColor: '#FFFFFF',
        padding: 6,
        shadowColor: paint.gradient[1],
        shadowOpacity: 0.28,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 8 },
        elevation: 5,
      }}
    >
      <View
        className="flex-1 overflow-hidden"
        style={{ borderRadius: 14, paddingHorizontal: 10, paddingVertical: 7 }}
      >
        <LinearGradient
          colors={paint.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View className="flex-row items-center gap-2">
          <MaterialCommunityIcons name="credit-card-outline" size={19} color={paint.foreground} />
          <Text className="font-extrabold flex-1" style={{ fontSize: 17, color: paint.foreground }} numberOfLines={1}>
            {card.cardName}
            {card.lastFour ? ` ••${card.lastFour}` : ''}
          </Text>
        </View>
        <Text style={{ fontSize: 13, color: paint.muted, marginTop: 2 }} numberOfLines={1}>{dueLabel}</Text>
        {statusLabel ? (
          <View
            className="self-start rounded-full"
            style={{ marginTop: 5, paddingHorizontal: 9, paddingVertical: 3, backgroundColor: paint.iconBackground }}
          >
            <Text className="font-extrabold" style={{ fontSize: 11, color: paint.foreground }}>{statusLabel}</Text>
          </View>
        ) : null}
        <View className="absolute flex-row items-end justify-between" style={{ left: 10, right: 10, bottom: 5 }}>
          <Text style={{ fontSize: 12, color: paint.muted }}>A pagar</Text>
          <Text
            className="font-extrabold tabular-nums"
            style={{ fontSize: 19, color: card.hasInvoice ? paint.foreground : paint.faint }}
          >
            {card.hasInvoice ? (showBalance ? formatBRL(dueShown) : 'R$ ••••••') : '—'}
          </Text>
        </View>
      </View>
    </View>
  );
});

/** Posicao de uma carta na pilha pela distancia dela para a frente
 *  (0 = frente, 1 = proxima espiando a direita, 2+ = fundo). */
function slotPose(s: number) {
  'worklet';
  const t = Math.min(s, 1);
  const u = Math.min(Math.max(s - 1, 0), 1);
  return {
    x: FAN_BACK_X * t + 16 * u,
    y: 6 + 10 * t + 6 * u,
    rot: -3.4 + 8.4 * t + 2.6 * u,
    scale: 1 - 0.02 * t - 0.025 * u,
    opacity: Math.max(0, 1 - 0.25 * u - 0.35 * Math.max(s - 2, 0)),
  };
}

/** Uma carta do baralho em ciclo (carteado, 2026-12-28): pega a
 *  carta de cima e joga para tras. A fase q da carta no ciclo
 *  (0 = frente) nasce do progresso continuo, sem comeco nem fim de
 *  fila: q em [0,1) e a carta saindo — desliza por cima para a
 *  esquerda levantando, e quando ja esta quase toda fora a camada
 *  cai para o fundo e ela volta deslizando por tras ate assentar
 *  no fundo da pilha, espiando. q em [1,n) e a carta na pilha,
 *  subindo do fundo para a frente conforme o ciclo anda. Nenhuma
 *  carta mora espiando a esquerda; a troca de camada acontece com
 *  a carta quase fora do palco, para nao voltar o "surge na
 *  frente" da versao anterior. */
const FanCard = React.memo(function FanCard({ card, index, count, width, showBalance, progress }: {
  card: CardSummary;
  index: number;
  count: number;
  width: number;
  showBalance: boolean;
  progress: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const n = count;
    const q = (((progress.value - index) % n) + n) % n;
    let x: number; let y: number; let rot: number; let scale: number; let opacity = 1; let zIndex: number;
    if (q >= 1) {
      // Na pilha: q=1 e o fundo, q perto de n e a proxima a assumir.
      const s = n - q;
      const pose = slotPose(s);
      x = pose.x; y = pose.y; rot = pose.rot; scale = pose.scale; opacity = pose.opacity;
      zIndex = 60 - Math.round(s * 20);
    } else {
      // Saindo da frente para o fundo: primeiro por cima, depois por tras.
      const back = slotPose(n - 1);
      const exitX = -(width - 28);
      if (q < 0.55) {
        const t = q / 0.55;
        const e = t * t * (3 - 2 * t);
        x = exitX * e;
        y = 6 - 14 * Math.sin(Math.PI * t);
        rot = -3.4 - 8.6 * e;
        scale = 1 + 0.02 * Math.sin(Math.PI * t);
        zIndex = 80;
      } else {
        const t = (q - 0.55) / 0.45;
        const e = t * t * (3 - 2 * t);
        x = exitX + (back.x - exitX) * e;
        y = 6 + (back.y - 6) * e;
        rot = -12 + (back.rot + 12) * e;
        scale = 1 + (back.scale - 1) * e;
        opacity = back.opacity;
        zIndex = 60 - Math.round((n - 1) * 20) - 5;
      }
    }
    return {
      opacity,
      zIndex,
      transform: [
        { translateX: x },
        { translateY: y },
        { rotate: `${rot}deg` },
        { scale },
      ],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: 0, top: 0, transformOrigin: '50% 115%' }, style]}
    >
      <DeckCard card={card} width={width} showBalance={showBalance} />
    </Animated.View>
  );
});

/** Baralho carteado em ciclo: arrastar para a esquerda pega a carta
 *  de cima e joga para tras, a proxima assume a frente; continua
 *  scrollando no mesmo sentido sem bater em fim de fila (soltando,
 *  encaixa com mola). Arrastar para a direita faz o caminho inverso.
 *  Tocar na carta que espia joga a da frente para tras; tocar na da
 *  frente abre a fatura. Bolinhas e "1 de 2" acompanham. */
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
  const progress = useSharedValue(0);
  const startProgress = useSharedValue(0);
  const many = cards.length > 1;
  const cardWidth = deckWidth > 0 ? (many ? deckWidth - FAN_BACK_X : deckWidth) : 0;

  const hold = React.useCallback((held: boolean) => onHoldChange?.(held), [onHoldChange]);
  React.useEffect(() => () => onHoldChange?.(false), [onHoldChange]);

  // Progresso continuo sem clamp: cada inteiro e uma carta na
  // frente, e o ciclo gira quantas voltas o dedo quiser. Ao
  // assentar, normaliza para dentro de uma volta (visual identico).
  const goToStep = React.useCallback((target: number, velocity = 0) => {
    const n = cards.length;
    if (n === 0) return;
    setFrontIndex(((Math.round(target) % n) + n) % n);
    // Mola macia e sem repique: a carta desliza e assenta, nao
    // balanca depois de chegar.
    progress.value = withSpring(target, {
      damping: 27, stiffness: 165, mass: 0.7, velocity,
    }, (finished) => {
      if (finished) progress.value = ((Math.round(target) % n) + n) % n;
    });
  }, [cards.length, progress]);

  // Bolinha: gira pelo caminho mais curto ate aquela carta.
  const goToIndex = React.useCallback((index: number) => {
    const n = cards.length;
    const current = Math.round(progress.value);
    const frontNow = ((current % n) + n) % n;
    let delta = (((index - frontNow) % n) + n) % n;
    if (delta > n / 2) delta -= n;
    goToStep(current + delta);
  }, [cards.length, progress, goToStep]);

  // Conjunto mudou (cartao novo/removido): frente nunca aponta para
  // fora da lista.
  React.useEffect(() => {
    if (frontIndex > cards.length - 1) goToStep(Math.max(0, cards.length - 1));
  }, [cards.length, frontIndex, goToStep]);

  const front = cards[frontIndex];
  const tapStage = React.useCallback((x: number) => {
    if (!front) return;
    // Toque na faixa que espia a direita: joga a carta da frente
    // para tras e a proxima assume. Na faixa da esquerda, o ciclo
    // anda ao contrario. No meio da carta da frente, abre a fatura.
    if (many && x > deckWidth - FAN_BACK_X - 24) {
      goToStep(Math.round(progress.value) + 1);
    } else if (many && x < 28) {
      goToStep(Math.round(progress.value) - 1);
    } else {
      onOpenInvoice(front.cardId);
    }
  }, [front, many, deckWidth, progress, goToStep, onOpenInvoice]);

  const gesture = React.useMemo(
    () => Gesture.Exclusive(
      Gesture.Pan()
        .enabled(many)
        .activeOffsetX([-8, 8])
        .failOffsetY([-14, 14])
        .onBegin(() => { runOnJS(hold)(true); })
        .onStart(() => { startProgress.value = progress.value; })
        .onUpdate((e) => {
          progress.value = startProgress.value - e.translationX / 190;
        })
        .onEnd((e) => {
          let target = Math.round(progress.value);
          if (e.velocityX < -450) target = Math.floor(progress.value) + 1;
          else if (e.velocityX > 450) target = Math.ceil(progress.value) - 1;
          runOnJS(goToStep)(target, -e.velocityX / 190);
        })
        .onFinalize(() => { runOnJS(hold)(false); }),
      Gesture.Tap()
        .maxDistance(10)
        .onBegin(() => { runOnJS(hold)(true); })
        .onEnd((e) => { runOnJS(tapStage)(e.x); })
        .onFinalize(() => { runOnJS(hold)(false); }),
    ),
    [many, progress, startProgress, hold, goToStep, tapStage],
  );

  return (
    <View>
      <GestureDetector gesture={gesture}>
        <View
          style={{
            height: many ? FAN_STAGE_HEIGHT : CARD_HEIGHT,
            // A carta que sai desliza para fora do palco; o recorte
            // deixa so a espiada dentro do grupo.
            overflow: many ? 'hidden' : 'visible',
          }}
          onLayout={(e) => setDeckWidth(e.nativeEvent.layout.width)}
          accessibilityRole="button"
          accessibilityLabel={front ? `Abrir fatura do cartão ${front.cardName}` : undefined}
        >
          {deckWidth > 0 && front ? (
            many ? (
              cards.map((card, index) => (
                <FanCard
                  key={card.cardId}
                  card={card}
                  index={index}
                  count={cards.length}
                  width={cardWidth}
                  showBalance={showBalance}
                  progress={progress}
                />
              ))
            ) : (
              <DeckCard card={front} width={cardWidth} showBalance={showBalance} />
            )
          ) : null}
        </View>
      </GestureDetector>
      {many ? (
        <View className="flex-row items-center justify-center" style={{ gap: 7, marginTop: 2, height: 16 }}>
          {cards.map((card, index) => (
            <Pressable
              key={card.cardId}
              onPress={() => goToIndex(index)}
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
