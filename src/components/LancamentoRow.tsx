/**
 * LancamentoRow (v67 — BUG 2) — ESQUELETO ÚNICO das linhas do Fluxo.
 *
 * Vindo do v14 (bug 4): tudo que NÃO é de cartão (lançamento comum, parcela
 * em conta, grupo consolidado e itens internos do grupo) usava o MESMO card.
 * v67: o esqueleto saiu do corpo da tela e virou COMPONENTE — agora as linhas
 * de Orçamento e Poupança (cards aglutinados v42) usam O MESMO layout do
 * Consolidado/Fatura/Parcela: [setinha] [pictograma] título / detalhes / chips
 * à esquerda; VALOR sempre no MESMO ponto à direita. v25: Alterar/Duplicar/
 * Excluir saíram da linha — tocar na linha abre a folha de ações. Filhos de grupo mudam só o recuo tracejado. Proibido conceito
 * duplo: nenhuma tela do Fluxo monta card de linha à mão.
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Card } from './ui';
import { ConfirmDialog, type DialogButton } from './ConfirmDialog';
import { ICONS } from '../theme/icons';

export interface LancamentoRowProps {
  keyHint?: string;
  /** Recuo tracejado dos itens internos do grupo (padrão v14). */
  dashed?: boolean;
  /** Long-press de 3 s → duplicar (v11, Req 5). */
  longPress?: (() => void) | null;
  disabled?: boolean;
  /** Setinha de expansão (grupo/fatura/poupança/orçamento). */
  arrow?: { open: boolean; onPress: () => void; label: string; tone?: 'violet' | 'rose' } | null;
  /** Pictograma opcional na caixa da setinha (fatura = cartões, poupança…). */
  icon?: string | null;
  title: string;
  voided?: boolean;
  subtitle: string;
  /** v19: marcador do item interno (bolinha ✓ / pill X/N) ANTES da linha de detalhes. */
  subLeading?: React.ReactNode | null;
  chips?: React.ReactNode;
  /** Press no corpo da linha (fatura abre a tela da fatura). */
  onBodyPress?: (() => void) | null;
  amount: string;
  amountClass?: string;
  onAlterar?: (() => void) | null;
  onExcluir?: (() => void) | null;
  /** Cor da borda do card (fatura em aberto usa rose-300). */
  borderClass?: string;
  /** v67: rodapé expansível (itens da fatura / conteúdo do orçamento/poupança). */
  footer?: React.ReactNode | null;
  /** v67 (BUG 3): quando definido, o rodapé só aparece se footerOpen. */
  footerOpen?: boolean;
  /** Lançamento liquidado (pago/recebido): card inteiro em cinza. */
  settled?: boolean;
  /** v42: botões Alterar/Excluir visíveis no CABEÇALHO (grupo consolidado). */
  headerActions?: boolean;
}

export function LancamentoRowBase(a: LancamentoRowProps) {
  const { footerOpen = true } = a;
  const [sheet, setSheet] = React.useState(false);
  const hasActions = !a.disabled && !!(a.onAlterar || a.onExcluir || a.longPress);
  const onlyAlterar = !!a.onAlterar && !a.onExcluir && !a.longPress;
  const run = (fn?: (() => void) | null) => {
    setSheet(false);
    if (fn) setTimeout(fn, 150); // deixa a folha fechar antes de abrir outra caixa/tela
  };
  const sheetButtons: DialogButton[] = [];
  if (a.onAlterar) sheetButtons.push({ label: 'Alterar', color: 'gray', onPress: () => run(a.onAlterar) });
  if (a.longPress) sheetButtons.push({ label: 'Duplicar', color: 'gray', onPress: () => run(a.longPress) });
  if (a.onExcluir) sheetButtons.push({ label: 'Excluir', color: 'red', onPress: () => run(a.onExcluir) });
  const bodyPress =
    a.onBodyPress ?? (hasActions ? (onlyAlterar ? a.onAlterar! : () => setSheet(true)) : undefined);
  const showHeaderActions = !!a.headerActions && !a.disabled && !!(a.onAlterar || a.onExcluir);
  const arrowBoxClass = a.arrow?.tone === 'rose' ? 'bg-rose-50' : 'bg-violet-50';
  const arrowTextClass = a.arrow?.tone === 'rose' ? 'text-rose-700' : 'text-violet-700';
  return (
    <Pressable
      onLongPress={a.longPress ?? undefined}
      delayLongPress={3000}
      accessibilityLabel={a.longPress ? `Segurar para duplicar ${a.title}` : a.title}
      disabled={a.disabled}
    >
      <Card muted={a.settled} className={`!py-3 ${a.dashed ? 'ml-3 border-dashed' : ''} ${a.settled ? '' : (a.borderClass ?? '')}`}>
        <View className="flex-row justify-between items-start gap-2">
          {a.arrow || a.icon ? (
            <Pressable
              onPress={a.arrow?.onPress}
              accessibilityLabel={a.arrow?.label}
              disabled={!a.arrow}
              hitSlop={8}
              className={`w-6 h-6 rounded-md items-center justify-center ${a.arrow ? arrowBoxClass : ''}`}
            >
              <Text className={`text-sm font-bold ${a.arrow ? arrowTextClass : 'text-slate-700'}`}>
                {a.arrow ? (a.arrow.open ? ICONS.recolher : ICONS.expandir) : (a.icon ?? '')}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={bodyPress}
            disabled={!bodyPress}
            accessibilityLabel={hasActions && !a.onBodyPress ? `Ações de ${a.title}` : undefined}
            className="flex-1"
          >
            {/* v10: descrição SEM truncamento — sempre legível por inteiro */}
            <Text className={`font-semibold ${a.settled ? 'text-slate-400' : 'text-slate-900'} ${a.voided ? 'line-through text-slate-400' : ''}`}>
              {a.title}
            </Text>
          </Pressable>
          <View className="items-end gap-1">
            <Text className={`font-bold ${a.settled ? 'text-slate-400' : (a.amountClass ?? 'text-slate-900')}`}>{a.amount}</Text>
          </View>
        </View>
        {/* v46: LINHA ÚNICA de detalhes na LARGURA TODA do card — subtítulo à
            esquerda e status (chips) no canto direito. No grupo consolidado
            (headerActions): [Alterar] [Excluir] à esquerda e o status no canto direito, como nos demais cards. */}
        {a.subtitle || a.chips || a.subLeading || showHeaderActions ? (
          <View className={`flex-row items-center gap-1.5 ${a.arrow || a.icon ? 'ml-8 mt-1' : 'mt-1'}`}>
            {a.subLeading}
            {a.subtitle ? (
              <Pressable onPress={bodyPress} disabled={!bodyPress} className={showHeaderActions ? 'flex-shrink' : 'flex-1'}>
                <Text className={`text-xs ${a.settled ? 'text-slate-400' : 'text-slate-500'}`}>{a.subtitle}</Text>
              </Pressable>
            ) : showHeaderActions ? null : (
              <View className="flex-1" />
            )}
            {showHeaderActions && a.onAlterar ? (
              <Pressable
                onPress={a.onAlterar}
                accessibilityRole="button"
                accessibilityLabel={`Alterar ${a.title}`}
                hitSlop={8}
                className="bg-emerald-600 rounded-full px-3 py-0.5"
              >
                <Text className="text-xs font-bold text-white">Alterar</Text>
              </Pressable>
            ) : null}
            {showHeaderActions && a.onExcluir ? (
              <Pressable
                onPress={a.onExcluir}
                accessibilityRole="button"
                accessibilityLabel={`Excluir ${a.title}`}
                hitSlop={8}
                className="bg-rose-600 rounded-full px-3 py-0.5"
              >
                <Text className="text-xs font-bold text-white">Excluir</Text>
              </Pressable>
            ) : null}
            {showHeaderActions ? <View className="flex-1" /> : null}
            {a.chips ? <View className="flex-row items-center gap-1 flex-shrink-0">{a.chips}</View> : null}
          </View>
        ) : null}
        {sheet ? (
          <ConfirmDialog visible title={a.title} hint={null} buttons={sheetButtons} onClose={() => setSheet(false)} />
        ) : null}
        {a.footer && footerOpen ? (
          <View className="mt-2 gap-1 border-t border-dashed border-slate-200 pt-2">{a.footer}</View>
        ) : null}
      </Card>
    </Pressable>
  );
}

/** v68 (DESEMPENHO): linha memoizada — quando o estado alheio muda (teclado,
 *  expansão de outro card, digitação), as linhas cujas props não mudaram não
 *  re-renderizam. */
export const LancamentoRow = React.memo(LancamentoRowBase);
