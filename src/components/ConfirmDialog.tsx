/**
 * ConfirmDialog — caixa de diálogo de exclusão com botões coloridos (v7.0.6).
 * Regra (v138, item 67): VERMELHO só na ação destrutiva (Excluir/Apagar);
 * "Cancelar" (e "Fechar") é sempre CINZA — antes o Cancelar era verde
 * (e em dois lugares vermelho) e o confirmar verde, o contrário do perigo.
 * Verde fica só para confirmação NÃO destrutiva (ex.: Antecipar, Salvar).
 *  - Exatamente os botões que o chamador passar (ex.: "Excluir apenas este" /
 *    "Excluir este e as próximas"); tocar fora (backdrop) fecha sem executar nada.
 */

import React from 'react';
import { Modal, View, Text, Pressable } from 'react-native';

export interface DialogButton {
  label: string;
  /** red = SÓ ação destrutiva (Excluir/Apagar) · green = confirmação não destrutiva · gray = neutro (Cancelar/Fechar) */
  color: 'red' | 'green' | 'gray';
  onPress: () => void | Promise<void>;
}

/** Botão da caixa com sinal de toque: ao apertar, a cor realça (fundo
 *  mais forte) — estado próprio, sem depender do style-função. */
function DialogButtonView({ button }: { button: DialogButton }) {
  const [pressed, setPressed] = React.useState(false);
  const pressedBg = button.color === 'red' ? '#FECDD3' : button.color === 'gray' ? '#CBD5E1' : '#A7F3D0';
  return (
    <Pressable
      onPress={button.onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={pressed ? { backgroundColor: pressedBg } : undefined}
      className={`rounded-xl border px-3 py-3 ${
        button.color === 'red'
          ? 'border-rose-100 bg-rose-50'
          : button.color === 'gray'
            ? 'border-slate-200 bg-slate-50'
            : 'border-emerald-100 bg-emerald-50'
      }`}
      accessibilityRole="button"
      accessibilityLabel={button.label}
    >
      <Text
        className={`text-center text-[13px] font-bold leading-5 ${
          button.color === 'red' ? 'text-rose-600' : button.color === 'gray' ? 'text-slate-700' : 'text-emerald-600'
        }`}
      >
        {button.label}
      </Text>
    </Pressable>
  );
}

export function ConfirmDialog(props: {
  visible: boolean;
  title: string;
  message?: string;
  buttons: DialogButton[];
  onClose: () => void;
  /** Rodapé de ajuda; `null` esconde (padrão: aviso de fechar sem excluir). */
  hint?: string | null;
}) {
  // Fechado não monta Modal nem botões: são vários diálogos por tela,
  // invisíveis o tempo todo (desperdício medido 2026-12-21).
  if (!props.visible) return null;
  return (
    <Modal transparent visible={props.visible} animationType="fade" onRequestClose={props.onClose}>
      {/* Backdrop: tocar fora fecha sem excluir */}
      <Pressable className="flex-1 bg-black/40 justify-end" onPress={props.onClose}>
        {/* v147: termina acima do menu de baixo (Footer ~64-72px + folga) */}
        <Pressable
          className="bg-white rounded-2xl mx-3 mb-[88px] p-4"
          style={{ gap: 10 }}
          onPress={() => {}}
          accessibilityLabel={props.title}
        >
          <Text className="text-base font-bold text-slate-900">{props.title}</Text>
          {props.message ? (
            <Text className="text-xs text-slate-500 leading-4">{props.message}</Text>
          ) : null}
          {props.buttons.map((b) => (
            <DialogButtonView key={b.label} button={b} />
          ))}
          {props.hint === null ? null : (
            <Text className="text-xs text-slate-600 text-center">
              {props.hint ?? 'Toque fora da caixa para fechar sem excluir.'}
            </Text>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
