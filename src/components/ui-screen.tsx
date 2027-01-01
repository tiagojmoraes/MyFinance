/** Componentes base do design system (NativeWind). */

import React from 'react';
import {
  View, Text, TextInput, Pressable, ActivityIndicator, ScrollView, Modal, Switch,
  type ScrollViewInstance, type TextInputInstance, type ViewStyle,
} from 'react-native';
import { router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  cancelAnimation, Easing as ReanimatedEasing, runOnJS,
  useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { theme, colors, STATUS_LABELS, statusStyles } from '../theme';
import { formatBRL } from '../lib/money';
import {
  ymdToBr, dayLabelExtenso, todaySP, monthOf, monthAdd, monthLabel, partsOf, makeYmd,
  firstDayOf, lastDayOfMonth, type Ym,
} from '../lib/dates';
import { ICONS } from '../theme/icons';
import { Ionicons } from './icons';
import { rollingClock } from '../lib/rollingClock';

/** Telas "raiz" (rodapé + início): não mostram o botão Voltar. */
const MAIN_SCREENS = ['/', '/lancamento', '/fluxo', '/cadastro', '/ajustes'];
const HERO_COLORS = [colors.hero, colors.heroDeep] as const;
const HERO_START = { x: 0, y: 0 } as const;
const HERO_END = { x: 1, y: 1 } as const;

export function Screen({ title, titleNode, subtitle, children, action, accent, accentTextClass, footerArea, headerArea, body, overlay, scrollRef, onScroll, hero }: {
  /** v195: opcional quando `hero` está presente (o hero substitui o cabeçalho). */
  title?: string;
  /** Substitui o texto do título (ex.: campo de busca inline no Fluxo). */
  titleNode?: React.ReactNode;
  subtitle?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  /** Classe bg-* de acento: pinta a barra sob o header e o subtítulo (tema por tipo — v7.0.3). */
  accent?: string;
  /** Classe text-* aplicada ao subtítulo quando `accent` está presente. */
  accentTextClass?: string;
  /** Conteúdo FIXO acima do rodapé (não rola junto com a lista). */
  footerArea?: React.ReactNode;
  /** v10: conteúdo FIXO abaixo do cabeçalho (ex.: saldo consolidado + seletor de mês do Fluxo) —
   *  fica preso no layout e não some quando a lista rola. */
  headerArea?: React.ReactNode;
  /** v86 (DESEMPENHO): corpo próprio no lugar da ScrollView — usado pelas telas
   *  com LISTA VIRTUALIZADA (FlashList/FlatList). A tela monta só as linhas
   *  visíveis em vez de todas as do mês. */
  body?: React.ReactNode;
  /** v86: conteúdo flutuante (modais/diálogos) — renderizado sempre. */
  overlay?: React.ReactNode;
  /** v137: ref da ScrollView interna — a tela rola até o topo (ex.: ao tocar
   *  em "Alterar" num orçamento lá embaixo, o formulário fica visível). */
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
  /** Rolagem da ScrollView interna — a tela guarda a posição para devolver
   *  o usuário ao mesmo lugar depois de uma recarga (ex.: Fatura). */
  onScroll?: (e: { nativeEvent: { contentOffset: { y: number }; layoutMeasurement: { height: number }; contentSize: { height: number } } }) => void;
  /** v195: hero no lugar do cabeçalho branco (ex.: "Saldo geral" da Início,
   *  sobre o verde-escuro da marca). A barra de status fica clara sobre ele. */
  hero?: React.ReactNode;
}) {
  const pathname = usePathname() ?? '/';
  const insets = useSafeAreaInsets();
  const isMain = MAIN_SCREENS.includes(pathname);
  return (
    <View className={`flex-1 ${theme.bg}`}>
      {hero ? (
        <>
          {/* v195: ícones da barra de status claros sobre o hero escuro. */}
          <StatusBar style="light" />
          <LinearGradient
            // v197: gradiente de verdade (#064E3B → #04382B, esboço); o
            // círculo escuro da v196 virou uma mancha no aparelho e saiu.
            // paddingBottom 28 dá respiro ao valor grande do hero (v197).
            colors={HERO_COLORS}
            start={HERO_START}
            end={HERO_END}
            style={{
              paddingTop: Math.max(insets.top, 12) + 8,
              paddingHorizontal: 16,
              paddingBottom: 28,
              borderBottomLeftRadius: 28,
              borderBottomRightRadius: 28,
              overflow: 'hidden',
            }}
          >
            {hero}
          </LinearGradient>
        </>
      ) : (
        <>
          <StatusBar style="dark" />
          <View
            className={`px-4 pb-3 ${theme.surface} ${theme.border} border-b`}
            // v8: respeita a safe area SUPERIOR (notch/status bar) em qualquer aparelho
            style={{ paddingTop: Math.max(insets.top, 12) + 8 }}
          >
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center flex-1 gap-2">
            {/* v8: botão VOLTAR padrão (mesmo pictograma em todas as telas internas) */}
            {!isMain ? (
              <Pressable
                onPress={() => {
                  if (router.canGoBack()) router.back();
                  else router.navigate('/');
                }}
                accessibilityRole="button"
                accessibilityLabel="Voltar para a tela principal"
                /* v16 (melhoria 2): área de toque maior — alvo mínimo de 44px
                   (HIG) + hitSlop extra, para voltar sem errar o toque */
                hitSlop={8}
                className="bg-slate-100 rounded-xl min-w-[44px] min-h-[44px] px-3 py-2.5 items-center justify-center"
              >
                <Text className="text-2xl font-bold text-slate-600 leading-7">{ICONS.voltar}</Text>
              </Pressable>
            ) : null}
            <View className="flex-1">
              {titleNode ?? <Text className={`text-2xl font-bold ${theme.text}`}>{title}</Text>}
              {subtitle ? (
                <Text className={`text-sm mt-0.5 font-semibold ${accentTextClass ?? theme.textMuted}`}>{subtitle}</Text>
              ) : null}
            </View>
          </View>
          {action}
          </View>
        </View>
        {accent ? <View className={`h-1.5 ${accent}`} /> : null}
        </>
      )}
      {/* v10: área fixa abaixo do cabeçalho (não rola) — saldo consolidado + seletor de mês */}
      {headerArea ? <View className="px-4 pt-3 gap-2">{headerArea}</View> : null}
      {/* Animated.ScrollView (Reanimated): permite handler de rolagem na
          thread nativa (ex.: recolhimento gradual da Fatura) sem custo
          nas demais telas. Estilos em style, não className: componente
          Animated não passa pelo NativeWind. Valores = px-4 pt-4 pb-8 gap-3. */}
      {body ? <View className="flex-1">{body}</View> : (
        <Animated.ScrollView ref={scrollRef as never} onScroll={onScroll as never} scrollEventThrottle={16} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 12 }}>
          {children}
        </Animated.ScrollView>
      )}
      {/* v86: no modo lista, os filhos são só modais/diálogos (não ocupam espaço). */}
      {body ? children : null}
      {/* v9: área fixa acima do rodapé (não rola) — cards de saldo do Fluxo */}
      {footerArea ? (
        <View className={`${theme.surface} border-t ${theme.border} px-3 pt-2.5 pb-1.5 gap-1.5`}>
          {footerArea}
        </View>
      ) : null}
      {/* Rodapé de navegação é ÚNICO na raiz (app/_layout.tsx), fora do
          Stack: instância por tela deslizava/vibrava na transição. */}
      {overlay}
    </View>
  );
}

export function Card({ children, className = '', muted = false, style, bare = false }: { children: React.ReactNode; className?: string; muted?: boolean; style?: ViewStyle; bare?: boolean }) {
  // bare: sem borda/raio/respiro do tema — só o style explícito.
  // Filho/cabeçalho do cartão fusão moram dentro da casca única;
  // a classe do tema (border rounded-2xl p-4) brigava com o style
  // e cada parte voltava a parecer um card separado (2026-12-22).
  if (bare) return <View style={style}>{children}</View>;
  return (
    // v28: `muted` (liquidado) troca o fundo branco por cinza — NÃO somar bg-slate-50 à className,
    // porque ele conflita com o bg-white do tema.
    <View className={`${muted ? 'bg-slate-50' : theme.surface} ${theme.border} border rounded-2xl p-4 ${className}`} style={style}>
      {children}
    </View>
  );
}

/** Expandido que abre e recolhe DESLIZANDO (Tiago, 2026-12-28:
 *  "tem que ser um negócio deslizando, fechando; não pode ser um
 *  negócio tá lá, não está mais"). Peça única do recolhimento:
 *  a altura anima em 280ms na thread nativa (mesma duração da
 *  carta do consolidado) e o conteúdo só desmonta no fim do
 *  fechamento — quem está embaixo sobe junto, sem salto.
 *  O pai passa os filhos sempre; fechado e assentado, nada monta.
 *  Espaçamento de cima vai DENTRO (contentStyle), para encolher
 *  junto em vez de sobrar um vão que some de uma vez no fim. */
export function SlidingCollapse({ open, children, contentStyle, onTouchStart, onTouchEnd }: {
  open: boolean;
  children: React.ReactNode;
  contentStyle?: ViewStyle;
  onTouchStart?: () => void;
  onTouchEnd?: () => void;
}) {
  const [mounted, setMounted] = React.useState(open);
  const naturalRef = React.useRef(0);
  // Nasceu aberto (rodapé fixo): primeira medição assenta na hora,
  // sem animar entrada de linha reciclada/montada.
  const snapFirstRef = React.useRef(open);
  const height = useSharedValue(0);
  const unmount = React.useCallback(() => setMounted(false), []);
  React.useEffect(() => {
    if (open) {
      setMounted(true);
      if (naturalRef.current > 0) {
        height.value = withTiming(naturalRef.current, {
          duration: 280, easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic),
        });
      }
    } else if (mounted) {
      height.value = withTiming(0, {
        duration: 280, easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic),
      }, (finished) => {
        if (finished) runOnJS(unmount)();
      });
    }
    return () => cancelAnimation(height);
    // mounted fora das deps: quem manda é o open; incluir mounted
    // reiniciaria a animação ao montar para abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, height, unmount]);
  const style = useAnimatedStyle(() => ({
    height: height.value,
    overflow: 'hidden' as const,
  }));
  if (!mounted && !open) return null;
  return (
    <Animated.View style={style} pointerEvents={open ? 'auto' : 'none'}>
      {/* Conteúdo absoluto: mede a altura natural mesmo com o
          contêiner em 0 (nascendo fechado, medir dentro do
          recorte devolvia 0 e o grupo nunca expandia). */}
      <View
        style={[{ position: 'absolute', left: 0, right: 0, top: 0 }, contentStyle]}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h <= 0 || Math.abs(h - naturalRef.current) <= 1) return;
          const prev = naturalRef.current;
          naturalRef.current = h;
          if (snapFirstRef.current) {
            snapFirstRef.current = false;
            height.value = h;
            return;
          }
          if (!open) return;
          // Já estava aberto e o conteúdo mudou de altura (ex.:
          // classificação abrindo dentro): acompanha na hora, sem
          // uma segunda animação brigando com a de dentro.
          if (prev > 0 && Math.abs(height.value - prev) <= 2) {
            height.value = h;
          } else {
            height.value = withTiming(h, {
              duration: 280, easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic),
            });
          }
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

