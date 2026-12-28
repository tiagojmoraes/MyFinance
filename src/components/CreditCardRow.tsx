/** Cartao de credito dentro do grupo aglutinado da Inicio (aprovado
 *  2026-12-24): linha compacta na cor original do banco (Inter =
 *  laranja, Itaú = laranja, PicPay = verde; banco desconhecido,
 *  o gradiente escuro),
 *  icone em circulo translucido, nome, estado + vencimento e o
 *  "A pagar" a direita. Tocar abre a fatura do cartao. Sem flechinha:
 *  o grupo se explica pelo selo com a quantidade, igual as contas. */

import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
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

export const CreditCardRow = React.memo(function CreditCardRow({ card, showBalance, onOpenInvoice }: {
  card: CardSummary;
  showBalance: boolean;
  onOpenInvoice: (cardId: string) => void;
}) {
  // Numero correndo (aprovado 2026-12-24): a fatura do mes sobe de zero
  // ao valor real junto com os outros numeros ao revelar pelo olho.
  const dueShown = useRollingCents(card.dueCents, showBalance && card.hasInvoice);
  const handlePress = React.useCallback(() => onOpenInvoice(card.cardId), [onOpenInvoice, card.cardId]);
  const paint = bankCardPaint(card.cardName, card.bankCode);
  const statusLabel = card.liveStatus ? STATUS_LABELS[card.liveStatus] : null;
  const subtitle = !card.hasInvoice
    ? 'sem fatura no mês'
    : `${statusLabel ? `${statusLabel} · ` : ''}vence ${card.dueDate ? ymdToBr(card.dueDate).slice(0, 5) : '—'}`;
  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`Abrir fatura do cartão ${card.cardName}`}
      className="rounded-card px-3.5 py-3 active:opacity-80 overflow-hidden flex-row items-center gap-3"
    >
      <LinearGradient
        colors={paint.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View
        className="items-center justify-center rounded-full shrink-0"
        style={{ width: 43, height: 43, backgroundColor: paint.iconBackground }}
      >
        <MaterialCommunityIcons name="credit-card-outline" size={22} color={paint.foreground} />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="font-bold" style={{ fontSize: 15.5, color: paint.foreground }} numberOfLines={1}>
          {card.cardName}
          {card.lastFour ? ` ••${card.lastFour}` : ''}
        </Text>
        <Text style={{ fontSize: 12.5, color: paint.muted }} numberOfLines={1}>{subtitle}</Text>
      </View>
      <View className="items-end shrink-0">
        <Text className="font-semibold" style={{ fontSize: 11.5, color: paint.muted }}>A pagar</Text>
        <Text className="font-extrabold tabular-nums" style={{ fontSize: 16, color: card.hasInvoice ? paint.foreground : paint.faint }}>
          {card.hasInvoice ? (showBalance ? formatBRL(dueShown) : 'R$ ••••••') : '—'}
        </Text>
      </View>
    </Pressable>
  );
});
