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
export function EmptyState({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <View className="items-center py-10 gap-2">
      <Text className="text-4xl">{icon}</Text>
      <Text className={`text-base font-semibold ${theme.text}`}>{title}</Text>
      {hint ? <Text className={`text-sm text-center px-8 ${theme.textMuted}`}>{hint}</Text> : null}
    </View>
  );
}

export function KeyValue({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <View className="flex-row justify-between py-1">
      <Text className={`${theme.textMuted} text-sm`}>{k}</Text>
      <Text className={`${bold ? 'font-bold' : 'font-medium'} ${theme.text} text-sm`}>{v}</Text>
    </View>
  );
}

/**
 * CALENDÁRIO (v8) — seletor de data em pt-BR, semana iniciando no domingo.
 * Abre obrigatoriamente ao tocar em qualquer campo de data; traz hoje como padrão.
 */
// v138 (item 66): 2 letras por dia — "T" era terça e quinta, "S" era sábado
// e domingo. Sexta é "Sx" para não repetir o "Se" da segunda.
const WEEK_DAYS = ['Do', 'Se', 'Te', 'Qa', 'Qi', 'Sx', 'Sa'];

export function CalendarModal({ visible, onClose, value, onSelect }: {
  visible: boolean;
  onClose: () => void;
  value: string | null;
  onSelect: (ymd: string) => void;
}) {
  const [viewYm, setViewYm] = React.useState<Ym>(monthOf(value ?? todaySP()));
  React.useEffect(() => {
    if (visible) setViewYm(monthOf(value ?? todaySP()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const { y, m } = partsOf(firstDayOf(viewYm));
  const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = lastDayOfMonth(y, m);
  const cells: (number | null)[] = [
    ...Array.from({ length: firstDow }, () => null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const today = todaySP();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 items-center justify-center px-6" onPress={onClose}>
        <Pressable className={`${theme.surface} rounded-2xl p-4 w-full`} onPress={() => {}} accessibilityLabel="Calendário">
          <View className="flex-row items-center justify-between mb-2">
            <Pressable onPress={() => setViewYm(monthAdd(viewYm, -1))} className="bg-slate-100 rounded-lg px-3 py-1.5">
              <Text className="font-bold text-slate-600 text-base">{ICONS.voltar}</Text>
            </Pressable>
            <Text className={`text-base font-bold ${theme.text}`}>{monthLabel(viewYm)}</Text>
            <Pressable onPress={() => setViewYm(monthAdd(viewYm, 1))} className="bg-slate-100 rounded-lg px-3 py-1.5">
              <Text className="font-bold text-slate-600 text-base">{ICONS.avancar}</Text>
            </Pressable>
          </View>
          <View className="flex-row mb-1">
            {WEEK_DAYS.map((d, i) => (
              <Text key={`wd-${i}`} className="flex-1 text-center text-xs font-semibold text-slate-600">{d}</Text>
            ))}
          </View>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <View key={`w-${w}`} className="flex-row">
              {cells.slice(w * 7, w * 7 + 7).map((day, i) => {
                if (day == null) return <View key={`e-${w}-${i}`} className="flex-1 h-10" />;
                const ymd = makeYmd(y, m, day);
                const selected = value === ymd;
                const isToday = today === ymd;
                return (
                  <Pressable
                    key={`d-${w}-${i}`}
                    onPress={() => { onSelect(ymd); onClose(); }}
                    className={`flex-1 h-10 items-center justify-center rounded-lg mx-0.5 ${
                      selected ? 'bg-emerald-600' : isToday ? 'bg-emerald-50' : ''
                    }`}
                  >
                    <Text
                      className={`text-sm font-semibold ${
                        selected ? 'text-white' : isToday ? 'text-emerald-700' : theme.text
                      }`}
                    >
                      {day}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
          <View className="flex-row justify-between items-center mt-3">
            <Pressable
              onPress={() => { onSelect(today); onClose(); }}
              className="bg-emerald-50 rounded-lg px-3 py-2"
            >
              <Text className="text-emerald-700 font-semibold text-sm">Hoje</Text>
            </Pressable>
            <Pressable onPress={onClose} className="bg-slate-100 rounded-lg px-3 py-2">
              <Text className="text-slate-500 font-semibold text-sm">Cancelar</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * Campo de data (v8): ao TOCAR abre obrigatoriamente o CALENDÁRIO.
 * O valor default das telas continua sendo HOJE; o formato exibido é pt-BR dd/mm/aaaa.
 * O valor trafegado continua sendo 'YYYY-MM-DD' (formato interno do banco).
 */
export function DateField({ label, value, onChange, extenso = false }: { label: string; value: string; onChange: (v: string) => void; /** "23 de dez • qua" (mesma data do Fluxo/Fatura). */ extenso?: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <View className="gap-1">
      <Text className={`text-sm font-medium ${theme.textMuted}`}>{label}</Text>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: abrir calendário`}
        className={`${theme.surface} ${theme.border} border rounded-xl px-3 py-2.5 flex-row items-center justify-between`}
      >
        <Text className={`${theme.text} text-base ${value ? '' : 'opacity-40'}`}>
          {value ? (extenso ? dayLabelExtenso(value) : ymdToBr(value)) : 'dd/mm/aaaa'}
        </Text>
        <Text className="text-lg">{ICONS.calendario}</Text>
      </Pressable>
      {open ? (
        <CalendarModal
          visible
          onClose={() => setOpen(false)}
          value={value || null}
          onSelect={onChange}
        />
      ) : null}
    </View>
  );
}

/** Interruptor com rótulo (v8) — ex.: "Aparece no saldo do Fluxo" em Contas. */
export function ToggleRow({ label, description, value, onChange, hidden, icon }: {
  label: string;
  icon?: React.ReactNode;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  /** v94: quando true, NÃO renderiza (ex.: SAVINGS não tem o toggle). */
  hidden?: boolean;
}) {
  if (hidden) return null;
  return (
    <View className="flex-row items-center justify-between gap-3 py-1">
      <View className="flex-1">
        <View className="flex-row items-center gap-1.5">
          {icon}
          <Text className={`text-sm font-medium ${theme.text}`}>{label}</Text>
        </View>
        {description ? <Text className="text-xs text-slate-500 leading-4 mt-0.5">{description}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: '#e2e8f0', true: '#059669' }}
        thumbColor="#ffffff"
        accessibilityLabel={label}
      />
    </View>
  );
}

function SegmentedInner<T extends string>({ options, value, onChange, activeBg }: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  /** Override da classe bg-* do segmento ativo (tema por tipo — v7.0.3). */
  activeBg?: string;
}) {
  return (
    // Trilho cinza-azulado em pílula (mesma língua do scroller, aprovado
    // 2026-12-23): escolha neutra; a cor entra só no selecionado.
    <View className="flex-row bg-[#e8eef3] border border-[#dbe4ec] rounded-full p-1 gap-0.5">
      {options.map((opt) => (
        <Pressable
          key={opt.value}
          onPress={() => onChange(opt.value)}
          className={`flex-1 py-2 px-1 rounded-full items-center ${value === opt.value ? (activeBg ?? 'bg-[#053f31]') : 'bg-transparent'}`}
        >
          <Text
            className={`text-sm font-semibold ${value === opt.value ? 'text-white' : theme.textMuted}`}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {opt.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export const Segmented = React.memo(SegmentedInner) as typeof SegmentedInner;

/* ------------------------------------------------------------------ */
/* v195 — fundação do redesign: listas, avatar, valor e esqueleto.    */
/* ------------------------------------------------------------------ */

/**
 * Lista em UM cartão branco só, com as linhas separadas por filete —
 * no lugar da pilha de cartões bordados de antes. Cada linha é um ListRow.
 */
export function ListGroup({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <View className={`bg-surface rounded-row overflow-hidden ${className}`}>
      {children}
    </View>
  );
}

/**
 * Linha de lista: avatar à esquerda, título + subtítulo, valor à direita
 * e setinha quando abre alguma coisa. `last` tira o filete da última linha.
 * `children` (ex.: conteúdo expandido) fica abaixo da linha, no mesmo cartão.
 */
export function ListRow({ avatar, title, subtitle, value, chevron = false, onPress, children, last = false, accessibilityLabel, dimmed = false }: {
  avatar?: React.ReactNode;
  title: string;
  /** Título apagado (ex.: grupo fora do Saldo Geral na Visão Geral). */
  dimmed?: boolean;
  subtitle?: string;
  value?: React.ReactNode;
  chevron?: boolean;
  onPress?: () => void;
  children?: React.ReactNode;
  last?: boolean;
  accessibilityLabel?: string;
}) {
  const [pressed, setPressed] = React.useState(false);
  const content = (
    <>
      <View className="flex-row items-center gap-3 px-4 py-3 min-h-[56px]">
        {avatar}
        <View className="flex-1 min-w-0">
          <Text className={`font-semibold text-base ${dimmed ? 'text-slate-600' : 'text-ink'}`} numberOfLines={1}>{title}</Text>
          {subtitle ? <Text className="text-xs text-muted mt-0.5" numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        {value}
        {chevron ? <Text className="text-xl leading-none text-slate-300">›</Text> : null}
      </View>
      {children}
    </>
  );
  const wrapClass = `${last ? '' : 'border-b border-line'}`;
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? title}
        style={{ opacity: pressed ? 0.55 : 1 }}
        className={wrapClass}
      >
        {content}
      </Pressable>
    );
  }
  return <View className={wrapClass}>{content}</View>;
}

/** Valor da Visão Geral: correndo ao revelar, ou "R$ ••••••" com o
 *  olho fechado (apagado quando o grupo não soma no Saldo Geral).
 *  FONTE ÚNICA (rodada 5): era a mesma expressão copiada no cabeçalho
 *  dos cartões, da Conta Corrente, da Poupança e da conta avulsa. */
