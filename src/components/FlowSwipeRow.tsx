/**
 * FlowSwipeRow (v70) — gesto horizontal das linhas do Fluxo.
 *
 * · DIREITA → ação principal (Pagar/Receber/Transferir/Pagar saldo/Pagar fatura
 *   e, quando já liquidado, Desfazer em cinza). Soltar depois da metade da
 *   largura CONFIRMA DIRETO; soltar antes abre a ação para toque.
 * · ESQUERDA → ações secundárias (Alterar / Excluir) que ficam abertas para
 *   toque (Excluir sempre passa pela confirmação do chamador).
 * · `demo` faz a linha deslizar sozinha e voltar (dica da primeira abertura do mês).
 *
 * v70: gesto mais contido (ativação com 18px, resistência além do botão,
 * abrir só com 55%/60%, mola mais firme, folga de 12px), botões menores
 * (84/64px) com ícone acima do texto, vão de 8px entre o card e os botões
 * e fechamento sozinho após 3s sem toque.
 *
 * v113: com 1 ação só na esquerda, arrastar até o fim dispara direto
 * (antes só abria o botão); com 2+ ações continua abrindo para toque.
 *
 * O eixo vertical continua com a lista: o Pan só vence depois de 18px no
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
  /** Pictograma acima do texto; sem ele, cai no mapa por rótulo. */
  icon?: string;
}

/** Símbolo do botão pelo rótulo: traço simples, sem emoji
 *  (Tiago, 2026-12-27: lápis/lixeira emoji no swipe ficaram feios). */
function iconForLabel(label: string): string | null {
  if (label.includes('Excluir')) return '✕';
  if (label.includes('Alterar')) return '✎';
  if (label.includes('Ajuste')) return '±';
  if (label.includes('Desfazer') || label.includes('Estornar')) return '↩';
  if (label.includes('Pagar')) return '↓';
  if (label.includes('Receber')) return '↑';
  if (label.includes('Transferir')) return '⇄';
  if (label.includes('Efetivar')) return '✓';
  return null;
}

const PRIMARY_W = 84;
const ACTION_W = 64;
/** Vão entre o card e os botões quando aberto (v70: card separado). */
const GAP = 8;
const SPRING = { damping: 28, stiffness: 380, mass: 0.5 };
const INTEGRATED_SHELL = { borderRadius: 0, overflow: 'hidden' as const };
/** Última linha do card grande do dia: recorte com o raio da base. */
const INTEGRATED_LAST_SHELL = {
  borderRadius: 0, borderBottomLeftRadius: 18, borderBottomRightRadius: 18,
  overflow: 'hidden' as const,
};
const ATTACHED_SHELL = {
  borderTopLeftRadius: 18, borderTopRightRadius: 18,
  borderBottomLeftRadius: 0, borderBottomRightRadius: 0,
  overflow: 'hidden' as const,
};
/** Fechar sozinho após este tempo sem toque (v70). */
const AUTO_CLOSE_MS = 3000;

export const FlowSwipeRow = React.memo(function FlowSwipeRow({
  children,
  primary = null,
  actions = [],
  actionWidth = ACTION_W,
  enabled = true,
  demo = false,
  onDemoDone,
  integrated = false,
  integratedLast = false,
  attachedBelow = false,
}: {
  children: React.ReactNode;
  /** Ação revelada ao deslizar para a DIREITA. */
  primary?: SwipeAction | null;
  /** Ações reveladas ao deslizar para a ESQUERDA (Alterar/Excluir). */
  actions?: SwipeAction[];
  /** Largura de cada ação da esquerda (rótulo comprido, ex.: Desvincular). */
  actionWidth?: number;
  enabled?: boolean;
  /** Primeira abertura do Fluxo no mês: desliza sozinha e volta (1× por mês, v131). */
  demo?: boolean;
  onDemoDone?: () => void;
  /** Filho do consolidado em um card só: ações grudadas na linha, sem
   *  vão e recortadas no card (desenho aprovado 2026-12-22). Gesto e
   *  limiares são os mesmos — muda só o acabamento. */
  integrated?: boolean;
  /** Integrado na última linha do card do dia: raio só na base. */
  integratedLast?: boolean;
  /** Cabeçalho aberto colado nos filhos: raio só em cima. */
  attachedBelow?: boolean;
}) {
  const gap = integrated || attachedBelow ? 0 : GAP;
  const translateX = useSharedValue(0);
  const rowWidth = useSharedValue(0);
  const [openSide, setOpenSide] = React.useState<0 | 1 | -1>(0);
  // Ações escondidas só montam sob demanda: eram 12 dos 35 hosts de
  // cada linha, invisíveis atrás do card fechado (auditoria
  // 2026-12-21). onBegin do Pan dispara antes da ativação (18px),
  // então a camada monta antes de qualquer sliver aparecer.
  const [actionsMounted, setActionsMounted] = React.useState(demo);
  const disarmTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const armActions = React.useCallback(() => {
    if (disarmTimer.current) { clearTimeout(disarmTimer.current); disarmTimer.current = null; }
    setActionsMounted(true);
  }, []);
  const scheduleDisarm = React.useCallback(() => {
    if (disarmTimer.current) clearTimeout(disarmTimer.current);
    // 650 ms cobre a mola de volta ao repouso: desmontar no meio do
    // deslize deixaria o vão vazio atrás da linha ainda deslocada.
    disarmTimer.current = setTimeout(() => setActionsMounted(false), 650);
  }, []);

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

  // v70: fechar sozinho após 3s sem toque.
  const autoCloseRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearAutoClose = React.useCallback(() => {
    if (autoCloseRef.current) {
      clearTimeout(autoCloseRef.current);
      autoCloseRef.current = null;
    }
  }, []);

  const close = React.useCallback(() => {
    clearAutoClose();
    // Camada montada durante os 150 ms de fechamento: sem isto, se ela
    // já tinha desmontado com a linha aberta, os botões sumiam de uma
    // vez em vez de serem cobertos pela linha voltando.
    armActions();
    scheduleDisarm();
    setOpenSide(0);
    translateX.value = withTiming(0, { duration: 150 });
  }, [translateX, clearAutoClose, armActions, scheduleDisarm]);

  // Aberto → agenda o fechamento sozinho; fechar/tocar cancela.
  React.useEffect(() => {
    if (openSide === 0) return;
    autoCloseRef.current = setTimeout(() => {
      armActions();
      scheduleDisarm();
      setOpenSide(0);
      translateX.value = withTiming(0, { duration: 150 });
    }, AUTO_CLOSE_MS);
    return () => {
      if (autoCloseRef.current) {
        clearTimeout(autoCloseRef.current);
        autoCloseRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSide]);

  // Cancela o timer ao desmontar.
  React.useEffect(() => () => { clearAutoClose(); if (disarmTimer.current) clearTimeout(disarmTimer.current); }, [clearAutoClose]);

  const fire = React.useCallback(
    (kind: 'primary' | number) => {
      close();
      const fn = kind === 'primary' ? callbacks.current.primary : callbacks.current.actions[kind];
      // Efetivar dispara já (status otimista na tela); Alterar/Excluir
      // esperam a linha fechar para não navegar por cima da animação.
      if (fn) { if (kind === 'primary') fn(); else setTimeout(fn, 160); }
    },
    [close]
  );

  const closeSide = React.useCallback(() => { scheduleDisarm(); setOpenSide(0); }, [scheduleDisarm]);
  const firePrimary = React.useCallback(() => fire('primary'), [fire]);

  /** v113 — disparar a ação única da esquerda (só existe quando há 1 ação). */
  const fireSingleAction = React.useCallback(() => fire(0), [fire]);

  const hasPrimary = !!primary;
  const actionCount = actions.length;

  const gesture = React.useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .activeOffsetX([-18, 18])
        .failOffsetY([-10, 10])
        .onBegin(() => {
          runOnJS(clearAutoClose)();
          runOnJS(armActions)();
        })
        // Toque que vira rolagem/toque simples: o Pan falha sem passar
        // pelo onEnd e a camada de ações ficava montada atrás da linha
        // para sempre — qualquer fresta (canto arredondado, emenda
        // entre linhas do card do dia, escala do toque) vazava a cor
        // dos botões (Tiago, 2026-12-22). Finalize roda em todo fim de
        // gesto; aberto, a camada continua pelo openSide.
        .onFinalize(() => {
          runOnJS(scheduleDisarm)();
        })
        .onUpdate((e) => {
          // v70: acompanha o dedo até o botão; além dele, resiste (0,35) e
          // para com 12px de folga — não vai mais até o meio da tela.
          const maxL = hasPrimary ? PRIMARY_W + 12 : 0;
          const maxR = actionCount > 0 ? actionCount * actionWidth + 12 : 0;
          let v = e.translationX;
          if (v > PRIMARY_W) v = PRIMARY_W + (v - PRIMARY_W) * 0.35;
          else if (v < 0 && -v > actionCount * actionWidth) {
            const total = actionCount * actionWidth;
            v = -(total + (-v - total) * 0.35);
          }
          translateX.value = Math.max(-maxR, Math.min(maxL, v));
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
            } else if (e.translationX > PRIMARY_W * 0.55) {
              translateX.value = withSpring(PRIMARY_W + gap, SPRING);
              runOnJS(setOpenSide)(1);
            } else {
              translateX.value = withSpring(0, SPRING);
              runOnJS(closeSide)();
            }
            return;
          }
          if (e.translationX < 0 && actionCount > 0) {
            const total = actionCount * actionWidth;
            // v113 — com 1 ação só, arrastar até o fim dispara direto
            // (espelho da direita); com 2+ ações, abre para toque.
            const fullLeft = -e.translationX > w * 0.5 || (e.velocityX < -1100 && -e.translationX > total);
            if (actionCount === 1 && fullLeft) {
              runOnJS(fireSingleAction)();
              return;
            }
            if (-e.translationX > total * 0.6) {
              translateX.value = withSpring(-(total + gap), SPRING);
              runOnJS(setOpenSide)(-1);
            } else {
              translateX.value = withSpring(0, SPRING);
              runOnJS(closeSide)();
            }
            return;
          }
          translateX.value = withSpring(0, SPRING);
          runOnJS(closeSide)();
        }),
    [enabled, hasPrimary, actionCount, actionWidth, gap, firePrimary, fireSingleAction, translateX, rowWidth, clearAutoClose, armActions, scheduleDisarm, closeSide]
  );

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  // Camada de ações só existe visualmente com a linha deslocada: em
  // repouso (toque, rolagem, linha reciclada) a opacidade é zero e
  // nenhuma cor vaza por canto/emenda/escala do toque, mesmo com a
  // camada montada. No primeiro pixel do deslize ela já está visível
  // no mesmo quadro — gesto e botões intactos.
  const actionsStyle = useAnimatedStyle(() => ({
    opacity: Math.abs(translateX.value) >= 1 ? 1 : 0,
  }));

  // Dica da primeira abertura: desliza na direção da ação principal (ou da
  // esquerda quando só existem ações secundárias) e volta.
  React.useEffect(() => {
    if (!demo) return;
    armActions();
    const dir = hasPrimary ? 1 : actionCount > 0 ? -1 : 0;
    if (dir === 0) {
      onDemoDoneRef.current?.();
      return;
    }
    const target = dir > 0 ? PRIMARY_W * 0.82 : -actionWidth * 0.82;
    translateX.value = withSequence(
      withTiming(target, { duration: 420 }),
      withDelay(220, withTiming(target, { duration: 0 })),
      withTiming(0, { duration: 320 })
    );
    const t = setTimeout(() => { scheduleDisarm(); onDemoDoneRef.current?.(); }, 1050);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo]);

  // Sem overflow-hidden no contêiner comum: o balão do nome completo
  // (LancamentoRow) precisa aparecer acima do card. O recorte
  // arredondado das ações mora na própria camada de ações.
  // Integrado/colado (consolidado um card só): recorta no raio do
  // card único — o balão do Fluxo é desenhado pela tela, por cima
  // da lista, então o recorte não come o balão.
  const shellStyle = integrated ? (integratedLast ? INTEGRATED_LAST_SHELL : INTEGRATED_SHELL) : attachedBelow ? ATTACHED_SHELL : undefined;
  return (
    <View className={shellStyle ? undefined : "rounded-2xl"} style={shellStyle} onLayout={(e) => { rowWidth.value = e.nativeEvent.layout.width; }}>
      {/* Ações ficam ATRÁS da linha: esquerda = principal, direita = Alterar/Excluir. */}
      {actionsMounted || openSide !== 0 ? (
      <Animated.View
        // Botão só recebe toque com a linha aberta para ele: fechada,
        // a camada invisível não intercepta toque em fresta nenhuma.
        pointerEvents={openSide !== 0 ? 'auto' : 'none'}
        style={[StyleSheet.absoluteFill, shellStyle, actionsStyle]}
        className={`flex-row justify-between overflow-hidden ${shellStyle ? '' : 'rounded-2xl'}`}
      >
        {/* Botões como peças arredondadas dentro do card, com respiro
            em volta (Tiago, 2026-12-27): bloco quadrado grudado na
            borda destoava do card. A pegada total continua a mesma
            (largura da ação), só o desenho encolhe 6px por botão. */}
        <View className="flex-row" style={{ paddingLeft: 6 }}>
          {primary ? (
            <Pressable
              onPress={() => fire('primary')}
              accessibilityRole="button"
              accessibilityLabel={primary.label}
              style={{ width: PRIMARY_W - 6, marginVertical: 5, borderRadius: 16 }}
              className={`items-center justify-center gap-0.5 px-1 ${primary.bgClass}`}
            >
              {iconForLabel(primary.label) ? (
                <Text className="text-base leading-5 font-bold text-white">{iconForLabel(primary.label)}</Text>
              ) : null}
              <Text numberOfLines={2} className="text-center text-[11px] font-bold text-white">{primary.label}</Text>
            </Pressable>
          ) : null}
        </View>
        <View className="flex-row" style={{ paddingRight: 6, gap: 6 }}>
          {actions.map((a, i) => (
            <Pressable
              key={`${a.label}-${i}`}
              onPress={() => fire(i)}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              style={{ width: actionWidth - 6, marginVertical: 5, borderRadius: 16 }}
              className={`items-center justify-center gap-0.5 px-1 ${a.bgClass}`}
            >
              {iconForLabel(a.label) ? (
                <Text className="text-base leading-5 font-bold text-white">{iconForLabel(a.label)}</Text>
              ) : null}
              <Text numberOfLines={2} className="text-center text-[11px] font-bold text-white">{a.label}</Text>
            </Pressable>
          ))}
        </View>
      </Animated.View>
      ) : null}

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
});
