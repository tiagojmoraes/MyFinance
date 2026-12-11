/**
 * v82 — confirmação de ALTERAÇÃO com escopo ("só este / este e os próximos").
 * Era o mesmo ConfirmDialog em Lançamento (grupo consolidado), Plano e
 * Alterar conta fixa — só mudavam os rótulos. Sem escopo (só `confirmLabel`),
 * vira a confirmação simples de um botão.
 */
import React from 'react';
import { ConfirmDialog } from './ConfirmDialog';

export type ScopeChoice = 'ONE' | 'FROM_HERE';

export function ScopeConfirmDialog({ visible, title, message, oneLabel, fromHereLabel, confirmLabel, onChoose, onConfirm, onClose, tone = 'income' }: {
  visible: boolean;
  title: string;
  message?: string;
  /** Rótulo de "só este" (ausente = sem escolha de escopo). */
  oneLabel?: string;
  /** Rótulo de "este e os próximos". */
  fromHereLabel?: string;
  /** Rótulo do botão único quando não há escopo (padrão "Salvar"). */
  confirmLabel?: string;
  onChoose?: (scope: ScopeChoice) => void | Promise<void>;
  onConfirm?: () => void | Promise<void>;
  onClose: () => void;
  /** Cor dos botões de escopo: segue a cor semântica do lançamento —
   *  despesa = vermelho, receita = verde (numa despesa, verde é estranho). */
  tone?: 'expense' | 'income';
}) {
  const scopeColor = tone === 'expense' ? 'red' as const : 'green' as const;
  const buttons = oneLabel && fromHereLabel && onChoose
    ? [
        { label: oneLabel, color: scopeColor, onPress: () => onChoose('ONE') },
        { label: fromHereLabel, color: scopeColor, onPress: () => onChoose('FROM_HERE') },
        { label: 'Cancelar', color: 'gray' as const, onPress: onClose },
      ]
    : [
        { label: confirmLabel ?? 'Salvar', color: 'green' as const, onPress: onConfirm ?? onClose },
        { label: 'Cancelar', color: 'gray' as const, onPress: onClose },
      ];
  return <ConfirmDialog visible={visible} title={title} message={message} buttons={buttons} onClose={onClose} />;
}
