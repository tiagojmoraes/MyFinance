/**
 * LancamentoRow (v68) — ESQUELETO ÚNICO das linhas do Fluxo.
 *
 * Linha padrão (todos os tipos):
 *   Linha 1: título + valor à direita.
 *   Linha 2: subtítulo "categoria · conta" + status pequeno ("Pago", "Venceu dd/mm").
 *   Faixa lateral esquerda de 4px na cor do tipo (quando `accentClass` é passado)
 *   e barrinha cinza discreta na borda direita (dica de swipe).
 *
 * Sem chips e sem botões Alterar/Excluir na linha: as ações moram no gesto
 * (FlowSwipeRow) e no toque longo. Os cards de Orçamento/Poupança continuam
 * usando o mesmo componente (sem faixa/dica) e mantêm o rodapé expansível.
 *
 * v70: pictograma da categoria à esquerda da linha de lançamento e
 * liquidado com ✓ verde + valor apagado (título e subtítulo legíveis).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Card } from './ui';
import { ICONS } from '../theme/icons';

export interface LancamentoRowProps {
  keyHint?: string;
  /** Recuo tracejado dos itens internos do grupo (padrão v14). */
  dashed?: boolean;
  /** Long-press de 3 s → menu da linha (Duplicar). */
  longPress?: (() => void) | null;
  disabled?: boolean;
  /** Setinha de expansão (grupo/fatura/orçamento/poupança). */
  arrow?: { open: boolean; onPress: () => void; label: string } | null;
  /** Pictograma opcional na caixa da setinha (fatura = cartões, poupança…). */
  icon?: string | null;
  title: string;
  voided?: boolean;
  subtitle: string;
  /** Texto pequeno de status no fim do subtítulo (ex.: "Pago", "Venceu 02/12"). */
  statusText?: string | null;
  /** Classe de cor do status (ex.: text-rose-600). Ignorada quando `settled`. */
  statusClassName?: string;
  /** Marcador do item interno (bolinha ✓ / pill X/N) ANTES do subtítulo. */
  subLeading?: React.ReactNode | null;
  /** Press no corpo da linha (fatura abre a tela da fatura). */
  onBodyPress?: (() => void) | null;
  amount: string;
  amountClass?: string;
  /** Faixa lateral esquerda de 4px — classe bg-* na cor do tipo. */
  accentClass?: string;
  /** Barrinha cinza na borda direita (dica de que a linha desliza). */
  swipeHint?: boolean;
  /** Rodapé expansível (itens da fatura / conteúdo do orçamento/poupança). */
  footer?: React.ReactNode | null;
  /** Quando definido, o rodapé só aparece se footerOpen. */
  footerOpen?: boolean;
  /** Pictograma da categoria à esquerda da linha (v70; só nas linhas de lançamento). */
  categoryIcon?: string | null;
  /** Lançamento liquidado (pago/recebido): ✓ verde + valor apagado (v70) — sem deixar a linha toda cinza. */
  settled?: boolean;
  /** Botões de ação fixos na cabeça do card (v71; só o consolidado usa). */
  headerActions?: React.ReactNode | null;
}

export function LancamentoRowBase(a: LancamentoRowProps) {
  const { footerOpen = true } = a;
  const bodyPress = a.onBodyPress ?? undefined;
  const indent = a.arrow || a.icon || a.categoryIcon ? 'ml-8' : '';
  // v70: liquidado ganha ✓ verde no status — título e subtítulo continuam legíveis.
  const statusCls = a.settled
    ? 'text-emerald-600 font-semibold'
    : (a.statusClassName ?? 'text-slate-400');
  return (
    <Pressable
      onLongPress={a.longPress ?? undefined}
      delayLongPress={3000}
      accessibilityLabel={a.longPress ? `Segurar para abrir ações de ${a.title}` : a.title}
      disabled={a.disabled}
    >
      <Card
        muted={a.settled}
        className={`!py-3 overflow-hidden ${a.dashed ? 'ml-3 border-dashed' : ''} ${a.accentClass ? '!pl-5' : ''}`}
      >
        {a.accentClass ? (
          <View className={`absolute left-0 top-0 bottom-0 w-1 ${a.accentClass}`} />
        ) : null}
        {a.swipeHint ? (
          <View className="absolute right-0.5 top-3 bottom-3 w-[2px] rounded-full bg-slate-200" />
        ) : null}
        <View className="flex-row justify-between items-start gap-2">
          {a.arrow || a.icon ? (
            <Pressable
              onPress={a.arrow?.onPress}
              accessibilityLabel={a.arrow?.label}
              disabled={!a.arrow}
              hitSlop={8}
              className="w-6 h-6 rounded-md items-center justify-center bg-slate-100"
            >
              <Text className="text-sm font-bold text-slate-600">
                {a.arrow ? (a.arrow.open ? ICONS.recolher : ICONS.expandir) : (a.icon ?? '')}
              </Text>
            </Pressable>
          ) : a.categoryIcon ? (
            <View className="w-6 h-6 rounded-md items-center justify-center bg-slate-100">
              <Text className="text-sm">{a.categoryIcon}</Text>
            </View>
          ) : null}
          {a.settled ? (
            <Text className="text-sm font-bold text-emerald-600 mt-0.5">✓</Text>
          ) : null}
          <Pressable
            onPress={bodyPress}
            disabled={!bodyPress}
            className="flex-1"
          >
            {/* v10: descrição SEM truncamento — sempre legível por inteiro */}
            <Text className={`font-semibold ${a.settled ? 'text-slate-500' : 'text-slate-900'} ${a.voided ? 'line-through text-slate-400' : ''}`}>
              {a.title}
            </Text>
          </Pressable>
          <View className="items-end gap-1">
            <Text className={`font-bold ${a.settled ? 'text-slate-400' : (a.amountClass ?? 'text-slate-900')}`}>{a.amount}</Text>
          </View>
        </View>
        {a.headerActions ? (
          <View className={`flex-row gap-1.5 mt-2 ${indent} pr-2`}>{a.headerActions}</View>
        ) : null}
        {a.subtitle || a.statusText || a.subLeading ? (
          <View className={`flex-row items-center gap-1.5 ${indent} mt-1 pr-2`}>
            {a.subLeading}
            <Pressable onPress={bodyPress} disabled={!bodyPress} className="flex-1">
              <Text
                numberOfLines={1}
                className="text-xs leading-4 text-slate-500"
              >
                {a.subtitle}
                {a.statusText ? (
                  <Text className={statusCls}>
                    {a.subtitle ? ' · ' : ''}{a.statusText}
                  </Text>
                ) : null}
              </Text>
            </Pressable>
          </View>
        ) : null}
        {a.footer && footerOpen ? (
          <View className="mt-2 gap-1 border-t border-dashed border-slate-200 pt-2">{a.footer}</View>
        ) : null}
      </Card>
    </Pressable>
  );
}

/** Linha memoizada — quando o estado alheio muda (teclado, expansão de outro
 *  card, digitação), as linhas cujas props não mudaram não re-renderizam. */
export const LancamentoRow = React.memo(LancamentoRowBase);
