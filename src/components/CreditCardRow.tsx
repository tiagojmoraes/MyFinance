/** Cartao de credito dentro do grupo aglutinado da Inicio (aprovado
 *  2026-12-24): linha compacta na cor original do banco (Inter =
 *  laranja, Nubank = roxo; sem cor definida, o gradiente escuro),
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
import { useRollingCents } from './ui';

/** Campos do resumo de cartao que a linha usa (o resumo completo da
 *  Inicio tem mais campos; a tipagem estrutural aceita ele aqui). */
export interface CardSummary {
  cardId: string;
  cardName: string;
  lastFour: string | null;
  hasInvoice: boolean;
  dueCents: number;
  dueDate: string | null;
  liveStatus: string | null;
}

/** Cor do cartao conforme o banco (predominante). */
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

export const CreditCardRow = React.memo(function CreditCardRow({ card, showBalance, onOpenInvoice }: {
  card: CardSummary;
  showBalance: boolean;
  onOpenInvoice: (cardId: string) => void;
}) {
  // Numero correndo (aprovado 2026-12-24): a fatura do mes sobe de zero
  // ao valor real junto com os outros numeros ao revelar pelo olho.
  const dueShown = useRollingCents(card.dueCents, showBalance && card.hasInvoice);
  const handlePress = React.useCallback(() => onOpenInvoice(card.cardId), [onOpenInvoice, card.cardId]);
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
        colors={bankCardGradient(card.cardName)}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View
        className="items-center justify-center rounded-full shrink-0"
        style={{ width: 43, height: 43, backgroundColor: 'rgba(255,255,255,0.16)' }}
      >
        <MaterialCommunityIcons name="credit-card-outline" size={22} color="#ffffff" />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="font-bold text-white" style={{ fontSize: 15.5 }} numberOfLines={1}>
          {card.cardName}
          {card.lastFour ? ` ••${card.lastFour}` : ''}
        </Text>
        <Text className="text-white/80" style={{ fontSize: 12.5 }} numberOfLines={1}>{subtitle}</Text>
      </View>
      <View className="items-end shrink-0">
        <Text className="font-semibold text-white/80" style={{ fontSize: 11.5 }}>A pagar</Text>
        <Text className={`font-extrabold tabular-nums ${card.hasInvoice ? 'text-white' : 'text-white/50'}`} style={{ fontSize: 16 }}>
          {card.hasInvoice ? (showBalance ? formatBRL(dueShown) : 'R$ ••••••') : '—'}
        </Text>
      </View>
    </Pressable>
  );
});
