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
const badgeClassCache = new Map<string, { textClasses: string; viewClasses: string }>();
export const Badge = React.memo(function Badge({ status, className = '' }: { status: string; className?: string }) {
  const label = STATUS_LABELS[status] ?? status;
  // v138 (item 70): separa fundo (View) de texto (Text). Classes por
  // status são fixas: separa uma vez e guarda, sem require/split/filter
  // a cada render (auditoria de desperdício 2026-12-22).
  let cached = badgeClassCache.get(status);
  if (!cached) {
    const classes = (statusStyles[status] ?? theme.surfaceAlt).split(' ');
    cached = {
      textClasses: classes.filter((c) => c.startsWith('text-') || c === 'line-through').join(' '),
      viewClasses: classes.filter((c) => !c.startsWith('text-') && c !== 'line-through').join(' '),
    };
    badgeClassCache.set(status, cached);
  }
  const { textClasses, viewClasses } = cached;
  return (
    <View className={`px-2 py-0.5 rounded-full self-start ${viewClasses} ${className}`}>
      <Text className={`text-xs font-semibold ${textClasses}`}>{label}</Text>
    </View>
  );
});

/**
 * Selo de quantidade — FONTE ÚNICA (rodada 5 de refatoração,
 * 2026-12-28: havia dois homônimos, este e um local na Visão Geral,
 * mais cópias exatas do alerta vermelho e do âmbar de arquivados).
 * Cada variante guarda EXATAMENTE as medidas/cores aprovadas da
 * peça que substitui — unificar o código, não o desenho:
 * - `pill` (padrão 2026-12-26): grupo expansível mostra quantos
 *   itens tem dentro, sem flechinha; aberto enche de verde-escuro,
 *   fechado fica claro. 24 de altura, largura mínima 24.
 * - `tile`: grudado embaixo do ícone do grupo na Visão Geral
 *   (20×20, emerald-800, borda branca de 2,5, canto -3/-3).
 * - `alert`: bolinha vermelha de pendentes no canto do botão/atalho
 *   (-top-1.5/-right-1.5, mínimo 20×20, teto "99+").
 * - `archived`: âmbar #D97706 no canto do ícone de arquivados
 *   (-top-1/-right-1, mínimo 22×22).
 */
export const CountBadge = React.memo(function CountBadge({ count, open = false, variant = 'pill', grey = false }: {
  count: number;
  open?: boolean;
  /** Mês fechado (2027-01-01): bolinha em cinza, retrato histórico. */
  grey?: boolean;
  variant?: 'pill' | 'tile' | 'alert' | 'archived';
}) {
  if (variant === 'tile') {
    return (
      <View
        className={`absolute items-center justify-center rounded-full ${grey ? 'bg-slate-500' : 'bg-emerald-800'}`}
        style={{ right: -3, bottom: -3, width: 20, height: 20, borderWidth: 2.5, borderColor: '#fff' }}
      >
        <Text className="text-white font-extrabold" style={{ fontSize: 11, lineHeight: 13 }}>{count}</Text>
      </View>
    );
  }
  if (variant === 'alert') {
    return (
      <View className="absolute -top-1.5 -right-1.5 bg-expense rounded-full min-w-[20px] h-5 px-1 items-center justify-center">
        <Text className="text-white text-xs font-bold">{count > 99 ? '99+' : String(count)}</Text>
      </View>
    );
  }
  if (variant === 'archived') {
    return (
      <View className="absolute -top-1 -right-1 bg-[#D97706] rounded-full min-w-[22px] h-[22px] px-1 items-center justify-center">
        <Text className="text-white text-xs font-bold">{count}</Text>
      </View>
    );
  }
  return (
    <View
      className="rounded-full items-center justify-center px-1.5"
      style={{ minWidth: 24, height: 24, backgroundColor: open ? '#064E3B' : '#E2E8F0' }}
    >
      <Text className="text-xs font-extrabold" style={{ color: open ? '#FFFFFF' : '#475569' }}>{count}</Text>
    </View>
  );
});

/**
 * Bolinha laranja com "✓" branco no centro — marca visual de CONTA FIXA.
 * Aparece em toda transação gerada por regra de recorrência (receita ou despesa)
 * e nas próprias regras, para o usuário reconhecer de imediato o lançamento fixo.
 * v143: volta a ser preta, como era antes da v138 — o símbolo da despesa
 * fixa é a bolinha preta com ✓ branco.
 */
export const FixedDot = React.memo(function FixedDot({ size = 18, settled = false }: { size?: number; settled?: boolean }) {
  return (
    <View
      className="rounded-full items-center justify-center"
      style={{ width: size, height: size, backgroundColor: settled ? '#64748B' : '#0F172A' }}
    >
      <Text className="text-white font-bold leading-none" style={{ fontSize: Math.round(size * 0.58) }}>
        ✓
      </Text>
    </View>
  );
});

/**
 * Etiqueta cinza-escura com letras brancas — "parcela atual / total" (ex.: 3/12).
 * Exibida em TUDO que for parcelado: itens da fatura, fluxo, planos e visão dual.
 * v138 (item 71): era preta, igual a transferência e conta fixa — agora
 * cinza-escuro, cor só dela (ver installmentStyle no tema).
 */
export const InstallmentPill = React.memo(function InstallmentPill({ current, total, className = '', settled = false, income = false, compact = false, mini = false }: {
  current: number;
  total: number;
  className?: string;
  /** Pílula dividida X/X|restante: cinza efetivada; aberta segue o sinal
   *  (aprovado 2026-12-22): crédito verde, débito vermelho. */
  settled?: boolean;
  income?: boolean;
  /** Fluxo (opção D aprovada): pílula mini encostada na borda, card baixo,
   *  centrada na vertical da linha (sem isso o self-start cola no topo,
   *  desalinhada do texto e encostada na pontilhada da fatura inline). */
  compact?: boolean;
  /** Fatura v4 aprovada: ainda menor (18) e centrada na vertical do card de 32. */
  mini?: boolean;
}) {
  const seq = Math.min(Math.max(1, current), Math.max(1, total));
  const rest = Math.max(0, total - seq);
  const tone = settled ? '#475569' : income ? '#059669' : '#E11D48';
  const small = compact || mini;
  const font = mini
    ? { fontSize: 10, lineHeight: 12 }
    : compact ? { fontSize: 10.5, lineHeight: 13 } : { fontSize: 13.5, lineHeight: 16 };
  return (
    <View
      className={`flex-row self-start overflow-hidden shrink-0 ${className}`}
      style={mini
        ? { height: 18, alignSelf: 'center', borderWidth: 1.5, borderColor: tone, borderRadius: 7 }
        : compact
          ? { height: 20, alignSelf: 'center', borderWidth: 1.5, borderColor: tone, borderRadius: 8 }
          : { height: 31, borderWidth: 2, borderColor: tone, borderRadius: 11 }}
    >
      <View className={`items-center justify-center ${small ? 'px-[3px]' : 'px-2'}`} style={{ backgroundColor: settled ? '#E2E8F0' : '#fff' }}>
        <Text className="font-extrabold" style={[font, { color: settled ? '#334155' : '#0F172A' }]}>{seq}/{total}</Text>
      </View>
      <View className={`items-center justify-center ${mini ? 'px-[3px]' : compact ? 'px-1' : 'px-1.5'}`} style={{ minWidth: mini ? 18 : compact ? 20 : 32, backgroundColor: tone }}>
        <Text className="text-white font-extrabold" style={font}>{rest}</Text>
      </View>
    </View>
  );
});

/**
 * BARRA DE PROGRESSÃO ÚNICA (harmonização aprovada 2026-12-28):
 * esquerda é o que já foi, direita é o que sobra ou falta —
 * consumiu 80, sobrando 20, em todo lugar. Dois segmentos
 * arredondados separados pelo fiozinho, percentual dos dois
 * lados (o % mora só aqui, não repete no texto ao redor).
 *  · consumo (orçamento): esquerda na cor da faixa de
 *    uso — 0–60% verde, 61–95% amarelo, acima de 95% vermelho;
 *    direita verde clarinho do que sobra. Estourou: barra cheia
 *    vermelha e só o quanto passou (+8%), nunca 108%.
 *  · meta (poupança/programação): esquerda verde do guardado/
 *    reservado, direita cinza do que falta. Passar da meta
 *    continua verde — guardar a mais não é estouro.
 * `onColor`: mesma barra em branco sobre card colorido/escuro.
 * `grey`: retrato histórico (fatura quitada), tudo em cinza.
 */
export const ProgressBar = React.memo(function ProgressBar({
  pct, kind = 'consumo', leftWord, leftLabel, rightLabel, overRightLabel,
  onColor = false, dark = false, grey = false, compact = false, className = '',
}: {
  pct: number;
  kind?: 'consumo' | 'meta';
  /** Palavra do lado esquerdo (consumido/guardado/reservado). */
  leftWord?: string;
  leftLabel?: string;
  rightLabel?: string;
  overRightLabel?: string;
  onColor?: boolean;
  /** Sobre fundo escuro (card preto): segmentos coloridos, rótulos claros. */
  dark?: boolean;
  grey?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const shown = Math.round(pct);
  const over = shown > 100;
  const leftFlex = Math.max(0, Math.min(100, pct));
  const rightFlex = 100 - leftFlex;
  const tone = shown > 95 ? 'vermelho' : shown > 60 ? 'amarelo' : 'verde';
  const leftColors: readonly [string, string] = grey
    ? ['#475569', '#334155']
    : onColor
      ? ['#FFFFFF', '#FFFFFF']
      : kind === 'meta' || tone === 'verde'
        ? ['#059669', '#34D399']
        : tone === 'amarelo'
          ? ['#D97706', '#F59E0B']
          : ['#E11D48', '#F43F5E'];
  const rightColor = grey
    ? '#94A3B8'
    : onColor
      ? 'rgba(255,255,255,0.35)'
      : kind === 'meta'
        ? '#E2E8F0'
        : '#BBF7D0';
  const leftTextColor = grey
    ? '#64748B'
    : onColor
      ? '#FFFFFF'
      : dark
        ? tone === 'verde' ? '#34D399' : tone === 'amarelo' ? '#FBBF24' : '#FCA5A5'
      : kind === 'meta' || tone === 'verde'
        ? '#047857'
        : tone === 'amarelo'
          ? '#B45309'
          : '#E11D48';
  const rightTextColor = grey
    ? '#94A3B8'
    : onColor
      ? '#FFFFFF'
      : dark
        ? '#6EE7B7'
      : over && kind === 'consumo'
        ? '#E11D48'
        : kind === 'meta' && shown >= 100
          ? '#047857'
          : kind === 'meta'
            ? '#94A3B8'
            : '#059669';
  const leftText = leftLabel ?? (over
    ? kind === 'meta' ? `+${shown - 100}% acima da meta` : `+${shown - 100}% acima`
    : `${Math.max(0, shown)}% ${leftWord ?? (kind === 'meta' ? 'guardado' : 'consumido')}`);
  const rightText = rightLabel ?? (over
    ? overRightLabel ?? (kind === 'meta' ? 'meta batida' : 'estourou')
    : kind === 'meta' && shown >= 100
      ? 'meta batida'
      : `${Math.max(0, 100 - shown)}% ${kind === 'meta' ? 'falta' : 'sobrando'}`);
  const labelStyle = {
    fontSize: compact ? 9.8 : 11.5,
    lineHeight: compact ? 12 : 14,
    letterSpacing: compact ? -0.2 : 0,
  } as const;
  return (
    <View className={className}>
      <View className="flex-row items-center" style={{ height: 13, gap: 2 }}>
        {leftFlex > 0 ? (
          <LinearGradient
            colors={leftColors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ flex: leftFlex, height: 8, borderRadius: 99 }}
          />
        ) : null}
        {leftFlex > 0 && rightFlex > 0 ? (
          <View
            style={{
              width: 2, height: 13, borderRadius: 99,
              backgroundColor: onColor || grey ? (grey ? '#CBD5E1' : '#FFFFFF') : '#CBD5E1',
            }}
          />
        ) : null}
        {rightFlex > 0 ? (
          <View style={{ flex: rightFlex, height: 8, borderRadius: 99, backgroundColor: rightColor }} />
        ) : null}
      </View>
      <View
        className="flex-row items-center justify-between"
        style={{ marginTop: compact ? 1 : 3, gap: 3 }}
      >
        <Text
          className="font-extrabold"
          style={[labelStyle, { color: leftTextColor, flexShrink: 1 }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          ● {leftText}
        </Text>
        <View
          style={{
            width: 1, height: 11,
            backgroundColor: onColor || dark ? 'rgba(255,255,255,0.38)' : '#CBD5E1',
          }}
        />
        <Text
          className="font-extrabold"
          style={[labelStyle, { color: rightTextColor, flexShrink: 1 }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {rightText} ●
        </Text>
      </View>
    </View>
  );
});

/** Pontos da divisória vertical do card preto (cartão/fatura): desenhados
 *  de verdade porque borderStyle dotted não pinta no Android (mesma lição
 *  da pontilhada do cartão fusão). Elemento único reaproveitado. */
const DOTTED_VERTICAL_DOTS = Array.from({ length: 40 }, (_, i) => (
  <View key={i} style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: 'rgba(255,255,255,0.6)' }} />
));

/** Linha vertical pontilhada, mais grossa e saliente (print v8 aprovado
 *  por Tiago em 2026-12-23): separa o Devido do Vence no card preto. */
export const DottedVerticalDivider = React.memo(function DottedVerticalDivider({ style }: { style?: ViewStyle }) {
  return (
    // flex: 1 porque o invólucro é coluna: sem isso a altura era
    // zero (conteúdo absoluto) e ponto nenhum pintava — a linha
    // sumiu do card da fatura (vídeo dele 2026-12-25).
    <View pointerEvents="none" style={[{ width: 3, flex: 1 }, style]}>
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden', gap: 5 }}>
        {DOTTED_VERTICAL_DOTS}
      </View>
    </View>
  );
});

/** Limite disponível do cartão na coluna direita do card preto
 *  compacto da fatura (prints/vídeo aprovados por Tiago em
 *  2026-12-25): rótulo, valor, barra Disponível (verde) × Utilizado
 *  (vermelho) em segmentos arredondados separados por fiozinho
 *  branco pequeno e, debaixo da barra,
 *  "88% | 12%" centralizado, sem ponto nem disp./util. (a cor já diz, Tiago 2026-12-29) por um fiozinho vertical
 *  fininho e discreto (a barrinha branca destacada ele rejeitou —
 *  separador só separa, não chama o olho). Sem limite cadastrado,
 *  não aparece. Na fatura quitada (`grey`, limite histórico
 *  aprovado em 2026-12-23) o bloco inteiro vai em cinza — é o
 *  retrato da época do fechamento, saldo já restabelecido;
 *  colorido só no que está em aberto consumindo o limite. `suffix`
 *  diz de quando é o número na quitada ("· 12/12"); na aberta
 *  é só "Limite disponível", sem "hoje" (vídeo dele 2026-12-25). */
export const CardLimitAvailable = React.memo(function CardLimitAvailable({ limitCents, usedCents, grey = false, suffix }: {
  limitCents: number | null | undefined;
  usedCents: number;
  grey?: boolean;
  suffix?: string;
}) {
  if (limitCents == null || limitCents <= 0) return null;
  const usedBarCents = Math.min(limitCents, Math.max(0, usedCents));
  const availableCents = limitCents - usedBarCents;
  const usedPct = Math.round((usedBarCents / limitCents) * 100);
  const availablePct = 100 - usedPct;
  return (
    <View>
      <Text
        className="text-[9.5px] font-semibold"
        style={{ color: '#94A3B8', lineHeight: 11, letterSpacing: -0.4 }}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        Limite disponível{suffix ? ` ${suffix}` : ''}
      </Text>
      <Text
        className="text-[15px] font-extrabold"
        style={{ color: grey ? '#CBD5E1' : '#34D399', lineHeight: 16, marginTop: 0 }}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {formatBRL(availableCents)}
      </Text>
      {/* Barrinha do cartão do jeito aprovado (2026-12-25,
          restaurada 2026-12-28 a pedido de Tiago — fora da
          harmonização): segmentos verde (disponível) e vermelho
          (utilizado) inteiros e arredondados, separados por
          respiro, com fiozinho branco pequeno arredondado entre
          eles sobrando um fio em cima e embaixo — separa sem
          chamar o olho. Na quitada, mesma geometria em cinza. */}
      <View
        className="flex-row items-center"
        style={{ height: 13, marginTop: 2, gap: 2 }}
      >
        {availableCents > 0 ? (
          <LinearGradient
            colors={grey ? ['#64748B', '#94A3B8'] : ['#34D399', '#6EE7B7']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ flex: availableCents, height: 8, borderRadius: 99 }}
          />
        ) : null}
        {availableCents > 0 && usedBarCents > 0 ? (
          <View style={{ width: 2, height: 13, borderRadius: 99, backgroundColor: grey ? '#CBD5E1' : '#FFFFFF' }} />
        ) : null}
        {usedBarCents > 0 ? (
          <LinearGradient
            colors={grey ? ['#475569', '#334155'] : ['#F87171', '#EF4444']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ flex: usedBarCents, height: 8, borderRadius: 99 }}
          />
        ) : null}
      </View>
      <View className="flex-row items-center justify-center" style={{ marginTop: 1, gap: 6 }}>
        <Text
          className="text-[9.8px] font-bold"
          style={{ color: grey ? '#94A3B8' : '#34D399', lineHeight: 12, letterSpacing: -0.2, flexShrink: 1 }}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {availablePct}%
        </Text>
        <View style={{ width: 1, height: 11, backgroundColor: 'rgba(255,255,255,0.38)' }} />
        <Text
          className="text-[9.8px] font-bold"
          style={{ color: grey ? '#64748B' : '#FCA5A5', lineHeight: 12, letterSpacing: -0.2, flexShrink: 1 }}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {usedPct}%
        </Text>
      </View>
    </View>
  );
});

/**
 * Ícone de QR Code desenhado com Views (sem dependência extra de ícones).
 * Usado no atalho "Ler NFC-e" do lançamento e no scanner da tela NFC-e.
 */
export function QrGlyph({ size = 24, color = '#ffffff' }: { size?: number; color?: string }) {
  // Padrão 7x7 com os três "finder patterns" de canto, lembrando um QR real.
  // Células pretas contíguas viram faixas horizontais: 57 → 21 hosts,
  // geometria idêntica.
  const pattern = [
    [1, 1, 1, 0, 1, 1, 1],
    [1, 0, 1, 0, 1, 0, 1],
    [1, 1, 1, 0, 1, 1, 1],
    [0, 0, 0, 1, 0, 0, 0],
    [1, 1, 1, 0, 1, 0, 0],
    [1, 0, 1, 0, 0, 1, 0],
    [1, 1, 1, 0, 1, 0, 1],
  ];
  const cell = size / 7;
  return (
    <View style={{ width: size, height: size }}>
      {pattern.flatMap((row, r) => {
        const runs: Array<{ start: number; len: number }> = [];
        row.forEach((on, c) => {
          if (!on) return;
          const last = runs[runs.length - 1];
          if (last && last.start + last.len === c) last.len += 1;
          else runs.push({ start: c, len: 1 });
        });
        return runs.map((run) => (
          <View
            key={`${r}-${run.start}`}
            style={{
              position: 'absolute',
              left: run.start * cell,
              top: r * cell,
              width: run.len * cell,
              height: cell,
              backgroundColor: color,
            }}
          />
        ));
      })}
    </View>
  );
}

