/**
 * FlowSwipeRow (v68) — gesto horizontal das linhas do Fluxo.
 *
 * · DIREITA → ação principal (Pagar/Receber/Transferir/Pagar saldo/Pagar fatura
 *   e, quando já liquidado, Desfazer em cinza). Soltar depois da metade da
 *   largura CONFIRMA DIRETO; soltar antes abre a ação para toque.
 * · ESQUERDA → ações secundárias (Alterar / Excluir) que ficam abertas para
 *   toque (Excluir sempre passa pela confirmação do chamador).
 * · `demo` faz a linha deslizar sozinha e voltar (dica da primeira abertura).
 *
 * O eixo vertical continua com a lista: o Pan só vence depois de 10px no
 * horizontal e falha com 10px no vertical (failOffsetY), então rolar a tela
 * não abre ações sem querer.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

export interface SwipeAction {
  label: string;
  /** Classe bg-* do fundo do botão de ação. */
  bgClass: string;
  onPress: () => void;
}

const PRIMARY_W = 116;
const ACTION_W = 88;
const SPRING = { damping: 20, stiffness: 220, mass: 0.5 };

export function FlowSwipeRow({
  children,
  primary = null,
  actions = [],
  enabled = true,
  demo = false,
  onDemoDone,
}: {
  children: React.ReactNode;
  /** Ação revelada ao deslizar para a DIREITA. */
  primary?: SwipeAction | null;
  /** Ações reveladas ao deslizar para a ESQUERDA (Alterar/Excluir). */
  actions?: SwipeAction[];
  enabled?: boolean;
  /** Primeira abertura do Fluxo: desliza sozinha e volta (1× por instalação). */
  demo?: boolean;
  onDemoDone?: () => void;
}) {
  const translateX = useSharedValue(0);
  const rowWidth = useSharedValue(0);
  const [openSide, setOpenSide] = React.useState<0 | 1 | -1>(0);

  const callbacks = React.useRef<{ primary?: () => void; actions: Array<() => void> }>({
    primary: undefined,
    actions: [],
  });
  callbacks.current = {
    primary: primary?.onPress,
    actions: actions.map((a) => a.onPress),
  };
  const onDemoDoneRef = React.useRef(onDemoDone);
  onDemoDoneRef.current = onDemoDone;

  const close = React.useCallback(() => {
    setOpenSide(0);
    translateX.value = withTiming(0, { duration: 150 });
  }, [translateX]);

  const fire = React.useCallback(
    (kind: 'primary' | number) => {
      close();
      const fn = kind === 'primary' ? callbacks.current.primary : callbacks.current.actions[kind];
      if (fn) setTimeout(fn, 160);
    },
    [close]
  );

  const firePrimary = React.useCallback(() => fire('primary'), [fire]);

  const hasPrimary = !!primary;
  const actionCount = actions.length;

  const gesture = React.useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .activeOffsetX([-10, 10])
        .failOffsetY([-10, 10])
        .onUpdate((e) => {
          const maxL = hasPrimary ? PRIMARY_W + 28 : 0;
          const maxR = actionCount > 0 ? actionCount * ACTION_W + 28 : 0;
          const v = Math.max(-maxR, Math.min(maxL, e.translationX));
          translateX.value = v;
        })
        .onEnd((e) => {
          const w = rowWidth.value || 320;
          if (e.translationX > 0) {
            if (!hasPrimary) {
              translateX.value = withSpring(0, SPRING);
              return;
            }
            const full = e.translationX > w * 0.5 || (e.velocityX > 1100 && e.translationX > PRIMARY_W);
            if (full) {
              runOnJS(firePrimary)();
            } else if (e.translationX > PRIMARY_W * 0.35) {
              translateX.value = withSpring(PRIMARY_W, SPRING);
              runOnJS(setOpenSide)(1);
            } else {
              translateX.value = withSpring(0, SPRING);
              runOnJS(setOpenSide)(0);
            }
            return;
          }
          if (e.translationX < 0 && actionCount > 0) {
            const total = actionCount * ACTION_W;
            if (-e.translationX > total * 0.45) {
              translateX.value = withSpring(-total, SPRING);
              runOnJS(setOpenSide)(-1);
            } else {
              translateX.value = withSpring(0, SPRING);
              runOnJS(setOpenSide)(0);
            }
            return;
          }
          translateX.value = withSpring(0, SPRING);
          runOnJS(setOpenSide)(0);
        }),
    [enabled, hasPrimary, actionCount, firePrimary, translateX, rowWidth]
  );

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  // Dica da primeira abertura: desliza na direção da ação principal (ou da
  // esquerda quando só existem ações secundárias) e volta.
  React.useEffect(() => {
    if (!demo) return;
    const dir = hasPrimary ? 1 : actionCount > 0 ? -1 : 0;
    if (dir === 0) {
      onDemoDoneRef.current?.();
      return;
    }
    const target = dir > 0 ? PRIMARY_W * 0.82 : -ACTION_W * 0.82;
    translateX.value = withSequence(
      withTiming(target, { duration: 420 }),
      withDelay(220, withTiming(target, { duration: 0 })),
      withTiming(0, { duration: 320 })
    );
    const t = setTimeout(() => onDemoDoneRef.current?.(), 1050);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo]);

  return (
    <View className="rounded-2xl overflow-hidden" onLayout={(e) => { rowWidth.value = e.nativeEvent.layout.width; }}>
      {/* Ações ficam ATRÁS da linha: esquerda = principal, direita = Alterar/Excluir. */}
      <View style={StyleSheet.absoluteFill} className="flex-row justify-between">
        <View className="flex-row">
          {primary ? (
            <Pressable
              onPress={() => fire('primary')}
              accessibilityRole="button"
              accessibilityLabel={primary.label}
              style={{ width: PRIMARY_W }}
              className={`h-full items-center justify-center px-1 ${primary.bgClass}`}
            >
              <Text numberOfLines={2} className="text-center text-xs font-bold text-white">{primary.label}</Text>
            </Pressable>
          ) : null}
        </View>
        <View className="flex-row">
          {actions.map((a, i) => (
            <Pressable
              key={`${a.label}-${i}`}
              onPress={() => fire(i)}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              style={{ width: ACTION_W }}
              className={`h-full items-center justify-center px-1 ${a.bgClass}`}
            >
              <Text numberOfLines={2} className="text-center text-xs font-bold text-white">{a.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <GestureDetector gesture={gesture}>
        <Animated.View style={rowStyle}>
          {children}
          {openSide !== 0 ? (
            <Pressable
              style={StyleSheet.absoluteFill}
              accessibilityLabel="Fechar ações da linha"
              onPress={close}
            />
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}
