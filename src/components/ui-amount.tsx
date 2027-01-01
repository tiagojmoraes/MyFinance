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
import { CountBadge } from './ui-badges';
import { ListRow } from './ui-fields';

/** Telas "raiz" (rodapé + início): não mostram o botão Voltar. */
export function RollingOrHiddenAmount({ cents, show, muted = false }: {
  cents: number;
  show: boolean;
  muted?: boolean;
}) {
  return show ? (
    <RollingAmount cents={cents} active={show} muted={muted} className="text-base shrink-0" />
  ) : (
    <Text className={`text-base shrink-0 font-bold ${muted ? 'text-slate-400' : ''}`}>R$ ••••••</Text>
  );
}

/**
 * Cabeçalho de grupo aglutinado da Visão Geral — FONTE ÚNICA
 * (rodada 5: o mesmo cabeçalho existia 3×, cartões à mão e
 * Conta Corrente/Poupança via ListRow). Ícone no quadradinho com o
 * selo da quantidade grudado, título e total à direita.
 * As duas cascas guardam EXATAMENTE o desenho/gesto aprovados:
 * - `row` (Conta Corrente/Poupança): delega ao ListRow de sempre
 *   (px-4 py-3, min-h 56, toque esmaece a 0,55, filete embaixo
 *   salvo `last`, conteúdo expandido dentro do mesmo toque).
 * - `card` (Cartões): Pressable próprio px-4 py-2 min-h 56 com
 *   active:opacity-70 e rótulo "A pagar" sobre o valor; o conteúdo
 *   expandido (baralho) fica FORA do cabeçalho, como já era —
 *   nada do gesto do baralho nem do recolhimento muda aqui.
 */
export function GroupHeader({ tile, count, title, dimmed = false, valueCents, showValue, valueLabel, onPress, accessibilityLabel, variant = 'row', last = false, children }: {
  tile: React.ReactNode;
  count: number;
  title: string;
  dimmed?: boolean;
  valueCents: number;
  showValue: boolean;
  valueLabel?: string;
  onPress: () => void;
  accessibilityLabel: string;
  variant?: 'row' | 'card';
  last?: boolean;
  children?: React.ReactNode;
}) {
  const avatar = (
    <View className="relative shrink-0">
      {tile}
      <CountBadge count={count} variant="tile" />
    </View>
  );
  const value = <RollingOrHiddenAmount cents={valueCents} show={showValue} muted={dimmed} />;
  if (variant === 'card') {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        className="flex-row items-center gap-3 px-4 py-2 min-h-[56px] active:opacity-70"
      >
        {avatar}
        <View className="flex-1 min-w-0">
          <Text className={`font-semibold text-base ${dimmed ? 'text-slate-600' : 'text-ink'}`} numberOfLines={1}>{title}</Text>
        </View>
        {valueLabel ? (
          <View className="items-end shrink-0">
            <Text className="text-xs text-slate-400 font-semibold">{valueLabel}</Text>
            {value}
          </View>
        ) : value}
      </Pressable>
    );
  }
  return (
    <ListRow
      last={last}
      avatar={avatar}
      title={title}
      dimmed={dimmed}
      value={value}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
    >
      {children}
    </ListRow>
  );
}

/**
 * Cabeçalho "Arquivadas/Arquivados" — FONTE ÚNICA (rodada 5: bloco
 * idêntico copiado em Contas e Cartões, só título/subtítulo mudavam).
 * Ícone de arquivar em círculo 52 #E6F2EC com selo âmbar da
 * quantidade, título 15 negrito e subtítulo 13; toque esmaece a 0,65.
 */
export function ArchivedGroupHeader({ count, title, subtitle, accessibilityLabel, onPress }: {
  count: number;
  title: string;
  subtitle: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      className="flex-row items-center gap-3 px-4 py-3.5"
    >
      <View className="relative">
        <View className="w-[52px] h-[52px] rounded-full bg-[#E6F2EC] items-center justify-center">
          <Text className="text-[22px]">{ICONS.arquivar}</Text>
        </View>
        <CountBadge count={count} variant="archived" />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="font-bold text-slate-900 text-[15px]">{title}</Text>
        <Text className="text-[13px] text-slate-500">{subtitle}</Text>
      </View>
    </Pressable>
  );
}

/** Campo de busca das listas — FONTE ÚNICA (rodada 7 de
 *  otimização, 2026-12-25: era quase idêntico copiado no Fluxo
 *  e na Fatura). Só muda o que já mudava entre as telas: fundo
 *  (areia-cinza no Fluxo, branco na Fatura), placeholder e
 *  rótulo. Fechar continua decisão de cada tela (no Fluxo ele
 *  devolve a rolagem ao lugar de antes da busca). */
export function SearchField({ value, onChangeText, placeholder, accessibilityLabel, onClose, surface }: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  accessibilityLabel: string;
  onClose: () => void;
  surface: 'slate' | 'white';
}) {
  return (
    <View className={`flex-row items-center ${surface === 'white' ? 'bg-white' : 'bg-slate-100'} rounded-xl px-3 min-h-[44px]`}>
      <View className="mr-2"><Ionicons name="search" size={18} color="#64748b" /></View>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#94a3b8"
        className="flex-1 text-base text-slate-900 py-2"
        autoFocus
        returnKeyType="search"
        accessibilityLabel={accessibilityLabel}
      />
      <Pressable
        onPress={onClose}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Fechar busca"
        className="w-8 h-8 items-center justify-center"
      >
        <Text className="text-lg font-bold text-slate-500">{ICONS.fechar}</Text>
      </Pressable>
    </View>
  );
}

/**
 * Nome cortado com " (...)" — FONTE ÚNICA (rodada 5: existia em 3
 * lugares com limiares divergentes — card do Fluxo >30, faturinha
 * inline >28 e item da Fatura sem limiar, só medição). Vale o
 * comportamento da peça principal/mais usada (LancamentoRow):
 * o corte é MEDIDO no texto desenhado (onTextLayout), não por
 * contagem — a largura útil muda com símbolo, valor e recuo; nome
 * com mais de 30 caracteres já nasce cortado (mostrando 31) até a
 * medição refinar, e o espaço antes do "(...)" recua 1 caractere
 * ("Tiago Julio (...)", nunca colado). Só linha cortada repinta.
 * Quem mostra o balão e com qual gesto continua decisão de cada
 * tela (pouso do dedo no Fluxo/faturinha, toque na Fatura) —
 * gesto aprovado não muda nesta unificação.
 */
export function useTruncatedName(title: string, enabled = true) {
  const [trunc, setTrunc] = React.useState<{ title: string; shown: number } | null>(null);
  const truncValid = enabled && !!trunc && trunc.title === title;
  const truncated = truncValid || (enabled && title.length > 30);
  const shownChars = truncValid ? trunc.shown : 31;
  const displayTitle = truncated
    ? `${title.slice(0, Math.max(6, shownChars - 5)).trimEnd()} (...)`
    : title;
  const onTitleLayout = React.useCallback(
    (e: { nativeEvent: { lines: Array<{ text: string }> } }) => {
      if (!enabled) return;
      const line = e.nativeEvent.lines[0];
      if (!line || line.text === title) return;
      // Só mede com o título inteiro na tela; depois do (...) o texto
      // desenhado é outro e não pode desfazer a medição.
      if (displayTitle !== title) return;
      const shown = line.text.replace(/…$/, '').length;
      setTrunc((cur) =>
        cur && cur.title === title && cur.shown === shown
          ? cur
          : { title, shown }
      );
    },
    [enabled, title, displayTitle]
  );
  return { displayTitle, truncated, onTitleLayout };
}

/** Retângulo medido do nome tocado (measureInWindow da linha). */
export type NameRect = { x: number; y: number; width: number; height: number };

export interface NameBalloonState {
  title: string;
  left: number;
  top?: number;
  bottom?: number;
  maxWidth: number;
  below: boolean;
}

/** Geometria do balão do nome completo, pura: perto do topo do
 *  recipiente abre ABAIXO do card (acima era cortado/coberto);
 *  senão acima, com a setinha apontando para o nome. */
export function nameBalloonPlacement(
  title: string,
  rect: NameRect,
  wrap: { x: number; y: number; width: number; height: number },
): NameBalloonState {
  const relY = rect.y - wrap.y;
  const left = Math.max(8, rect.x - wrap.x + 8);
  const below = relY < 76 && wrap.height - (relY + rect.height) > 76;
  return {
    title,
    left,
    ...(below
      ? { top: relY + rect.height + 7 }
      : { bottom: wrap.height - relY + 7 }),
    maxWidth: Math.max(120, Math.min(rect.width * 0.88, wrap.width - left - 8)),
    below,
  };
}

/** Balão do nome completo — FONTE ÚNICA (rodada 7 de
 *  otimização, 2026-12-25: era quase idêntico copiado no Fluxo
 *  e na Fatura). Desenhado pela tela, por cima da lista inteira
 *  (dentro da célula/card o vizinho desenhava por cima), some
 *  em 1,2 s. A tela põe `wrapRef` no recipiente da lista e
 *  desenha <NameBalloon balloon={balloon} .../> dentro dele.
 *  `suppressNameBalloon` (só o Fluxo usa): recolher consolidado/
 *  fatura não repete o balão — a medição assíncrona podia pousar
 *  depois do recolhimento (vídeo 2026-12-21); o título fica
 *  suprimido por 1,5 s e abrir continua mostrando. */
export function useNameBalloon() {
  const [balloon, setBalloon] = React.useState<NameBalloonState | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = React.useRef<React.ElementRef<typeof View>>(null);
  const openRef = React.useRef(false);
  const suppressRef = React.useRef<Map<string, number>>(new Map());
  const suppressNameBalloon = React.useCallback((title: string) => {
    suppressRef.current.set(title, Date.now() + 1500);
  }, []);
  const hideNameBalloon = React.useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (!openRef.current) return; // sem balão: sem render da tela
    openRef.current = false;
    setBalloon(null);
  }, []);
  const showNameBalloon = React.useCallback((title: string, rect: NameRect) => {
    if ((suppressRef.current.get(title) ?? 0) > Date.now()) return;
    const place = (x: number, y: number, width: number, height: number) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      openRef.current = true;
      setBalloon(nameBalloonPlacement(title, rect, { x, y, width, height }));
      timerRef.current = setTimeout(() => { openRef.current = false; setBalloon(null); }, 1200);
    };
    if (wrapRef.current) {
      wrapRef.current.measureInWindow((x, y, w, h) => place(x, y, w, h));
    } else {
      place(0, 0, rect.x + rect.width + 16, rect.y + rect.height + 400);
    }
  }, []);
  React.useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);
  return { wrapRef, balloon, showNameBalloon, hideNameBalloon, suppressNameBalloon };
}

/** O balão desenhado. A fonte é a de cada tela, como já era:
 *  Fluxo 14,5/18, Fatura 13/16 — desenho intacto nos dois. */
export function NameBalloon({ balloon, fontSize, lineHeight }: {
  balloon: NameBalloonState | null;
  fontSize: number;
  lineHeight: number;
}) {
  if (!balloon) return null;
  return (
    <View
      pointerEvents="none"
      className="absolute rounded-xl bg-slate-900 px-3.5 py-2"
      style={{ left: balloon.left, top: balloon.top, bottom: balloon.bottom, maxWidth: balloon.maxWidth, zIndex: 50, elevation: 50 }}
    >
      <Text className="font-bold text-white" style={{ fontSize, lineHeight }}>{balloon.title}</Text>
      <View
        className="absolute bg-slate-900"
        style={{ left: 44, ...(balloon.below ? { top: -5 } : { bottom: -5 }), width: 10, height: 10, transform: [{ rotate: '45deg' }] }}
      />
    </View>
  );
}

/** Botão redondo de ação do cabeçalho/hero (alvo mínimo de 44 px). */
export function HeaderAction({ children, onPress, accessibilityLabel }: {
  children: React.ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const [pressed, setPressed] = React.useState(false);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      style={{ opacity: pressed ? 0.55 : 1 }}
      className="min-w-[44px] min-h-[44px] rounded-full bg-white/15 items-center justify-center px-2"
    >
      {children}
    </Pressable>
  );
}

/** Numero correndo (aprovado 2026-12-24): ao revelar pelo olho, o valor
 *  sobe de zero ate o real em ~1,15s (rapido no comeco, pousando macio);
 *  ja visivel e o valor mudando (sincronizacao), corre do antigo ao novo
 *  sem voltar ao zero. Rodada 6 (2026-12-25): um relogio so para todos os
 *  valores (rollingClock) e sem redesenhar quando o valor arredondado nao
 *  mudou — mesmo desenho e duracao. Oculto, nao anima nada. */
export function useRollingCents(cents: number, active: boolean): number {
  const [display, setDisplay] = React.useState(active ? 0 : cents);
  const [prevActive, setPrevActive] = React.useState(active);
  const wasActiveRef = React.useRef(false);
  const prevCentsRef = React.useRef(cents);
  // O que esta desenhado agora: o relogio nao entrega valor igual a ele.
  const displayRef = React.useRef(display);
  displayRef.current = display;
  // Revelou agora: zera antes de pintar, para nao piscar o valor final.
  if (active !== prevActive) {
    setPrevActive(active);
    if (active) setDisplay(0);
  }
  React.useEffect(() => {
    if (!active) {
      wasActiveRef.current = false;
      prevCentsRef.current = cents;
      return;
    }
    const from = wasActiveRef.current ? prevCentsRef.current : 0;
    const duration = wasActiveRef.current ? 600 : 1150;
    wasActiveRef.current = true;
    prevCentsRef.current = cents;
    if (from === cents) {
      setDisplay(cents);
      return;
    }
    return rollingClock.subscribe({
      from,
      to: cents,
      duration,
      last: displayRef.current,
      onValue: setDisplay,
    });
  }, [active, cents]);
  return display;
}

/** Amount com o numero correndo ao revelar (ver useRollingCents). */
export function RollingAmount({ cents, active, className, onDark, display, muted }: {
  cents: number;
  active: boolean;
  className?: string;
  onDark?: boolean;
  display?: boolean;
  /** Valor apagado (ex.: grupo fora do Saldo Geral). */
  muted?: boolean;
}) {
  const shown = useRollingCents(cents, active);
  return <Amount cents={shown} className={className} onDark={onDark} display={display} muted={muted} />;
}

/** Valor em dinheiro: tabular-nums, peso 700, cor por sinal.
 *  `onDark` (hero/cartão escuro): positivo branco, negativo rosa-claro.
 *  `display` (v196 — formato do esboço): "R$" pequeno, parte inteira
 *  enorme em negrito e centavos menores, no lugar do valor todo do
 *  mesmo tamanho.
 *  v197: linha horizontal com 3 Texts separados — o Text de 52px
 *  aninhado num Text pai de linha pequena era cortado pelo RN. */
export function Amount({ cents, className = '', onDark = false, display = false, muted = false }: {
  cents: number;
  className?: string;
  onDark?: boolean;
  display?: boolean;
  muted?: boolean;
}) {
  const color = muted
    ? 'text-slate-400'
    : onDark
      ? cents < 0 ? 'text-rose-300' : 'text-white'
      : cents < 0 ? 'text-expense' : 'text-ink';
  if (display) {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(cents);
    const integer = Math.floor(abs / 100).toLocaleString('pt-BR');
    const frac = String(abs % 100).padStart(2, '0');
    return (
      <View className={`flex-row items-end ${className}`}>
        <Text className={`tabular-nums font-bold text-xl ${color}`}>{sign}R$ </Text>
        <Text className={`tabular-nums font-bold text-[52px] leading-[56px] ${color}`}>{integer}</Text>
        <Text className={`tabular-nums font-bold text-xl ${color}`}>,{frac}</Text>
      </View>
    );
  }
  return (
    <Text className={`tabular-nums font-bold ${color} ${className}`}>{formatBRL(cents)}</Text>
  );
}

/** Bloco cinza no lugar do conteúdo enquanto carrega (sem texto de "carregando"). */
export function Skeleton({ className = '', tone = 'light', style }: {
  className?: string;
  /** `dark`: sobre fundo escuro (hero) — branco translúcido no lugar de cinza. */
  tone?: 'light' | 'dark';
  style?: ViewStyle;
}) {
  return (
    <View
      className={`${tone === 'dark' ? 'bg-white/20' : 'bg-slate-200'} rounded-lg ${className}`}
      style={style}
      accessibilityLabel="Carregando"
    />
  );
}
