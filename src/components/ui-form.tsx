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
export function SectionTitle({ children, large = false, sand = false }: { children: React.ReactNode; large?: boolean; sand?: boolean }) {
  // v196: `large` é o título de seção do esboço — escuro e grande
  // ("Contas", "Cartões de Crédito", "Ações rápidas" da Início).
  // O padrão (pequeno, caixa alta, cinza) continua nas outras telas.
  if (sand) return (
    <Text className="text-[10.5px] font-extrabold uppercase mt-3" style={{ color: '#A07C3A', letterSpacing: 0.8 }}>{children}</Text>
  );
  return large ? (
    <Text className="text-lg font-bold text-ink mt-2">{children}</Text>
  ) : (
    <Text className={`text-sm font-semibold uppercase tracking-wide ${theme.textMuted} mt-2`}>{children}</Text>
  );
}

export function Button({ label, onPress, variant = 'primary', disabled, loading, busy, bg, outlineClass, outlineTextClass, compact }: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'outline' | 'danger' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  /** Ocupado mostrando andamento no próprio rótulo (etapa + %): trava o
   *  toque sem apagar o texto nem trocar por spinner mudo (2026-12-26). */
  busy?: boolean;
  /** Botão um pouco mais fino (ex.: Pagar fatura, pedido dele). */
  compact?: boolean;
  /** Override da classe bg-* do variant primary (tema por tipo — v7.0.3). */
  bg?: string;
  /** v68: override do esqueleto do variant OUTLINE (fundo escuro do scanner —
   *  o "Colar e consultar" ficava preto no preto e o usuário não via). */
  outlineClass?: string;
  /** v68: override da cor do TEXTO do variant OUTLINE. */
  outlineTextClass?: string;
}) {
  const styles: Record<string, string> = {
    primary: `${bg ?? theme.primary} border-0`,
    outline: outlineClass ?? `bg-transparent border ${theme.border}`,
    danger: `${theme.danger} border-0`,
    ghost: 'bg-transparent border-0',
  };
  const textStyles: Record<string, string> = {
    primary: 'text-white',
    outline: outlineTextClass ?? theme.text,
    danger: 'text-white',
    ghost: theme.primaryText,
  };
  // v201.1 — sinal de toque: ao apertar, o botão escurece (pedido dele:
  // "um verdinho mais escuro, que teve uma interação"). Estado próprio,
  // sem depender do style-função do Pressable com className.
  const [pressed, setPressed] = React.useState(false);
  // Verde padrão (ou o verde-escuro explícito do Salvar) escurece; botão
  // de outra cor (vermelho da despesa etc.) só clareia pela opacidade.
  const darkens = variant === 'primary' && (!bg || bg.includes('064E3B'));
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={disabled || loading || busy}
      // v138 (item 64): altura mínima de 48 px.
      style={{
        opacity: disabled ? 0.5 : pressed && !darkens ? 0.6 : 1,
        ...(pressed && !disabled && !loading && darkens
          ? { backgroundColor: '#022C22' }
          : null),
      }}
      className={`rounded-xl px-4 ${compact ? 'py-2 min-h-[40px]' : 'py-3 min-h-[48px]'} items-center justify-center ${styles[variant]}`}
    >
      {loading ? (
        // v138 (item 64): spinner visível — branco só sobre fundo escuro
        // (primary/danger); no outline/ghost, que é fundo claro, é escuro.
        <ActivityIndicator color={variant === 'outline' || variant === 'ghost' ? '#334155' : '#ffffff'} />
      ) : (
        <Text className={`text-base font-semibold ${textStyles[variant]}`}>{label}</Text>
      )}
    </Pressable>
  );
}

export function TextField({ label, value, onChangeText, placeholder, keyboardType, multiline, autoCapitalize, autoCorrect, autoFocus }: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric' | 'decimal-pad';
  multiline?: boolean;
  /** v33: teclado "de dados" (chaves de API, e-mails) — sem maiúscula automática. */
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  /** v68: foco automático (ex.: campo da subcategoria inline). */
  autoFocus?: boolean;
}) {
  const inputRef = React.useRef<TextInputInstance>(null);
  // Campo de texto com conteúdo ganha o ✕ de limpar de uma vez
  // (aprovado 2026-12-24): descrição vinda da fatura é longa e apagar
  // letra por letra atrapalha classificar. Numérico fica fora.
  const showClear = value.length > 0 && (!keyboardType || keyboardType === 'default');
  return (
    <View className="gap-1">
      <Text className={`text-sm font-medium ${theme.textMuted}`}>{label}</Text>
      <View
        className={`${theme.surface} ${theme.border} border rounded-xl flex-row ${multiline ? 'items-start' : 'items-center'} ${showClear ? 'pr-2' : ''}`}
      >
        <TextInput
          ref={inputRef}
          className={`flex-1 px-3 py-2.5 ${theme.text} text-base`}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#94a3b8"
          keyboardType={keyboardType}
          multiline={multiline}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          autoFocus={autoFocus}
        />
        {showClear ? (
          <Pressable
            onPress={() => {
              onChangeText('');
              inputRef.current?.focus();
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Limpar ${label}`}
            className={`w-8 h-8 rounded-full items-center justify-center ${multiline ? 'mt-2' : ''}`}
            style={{ backgroundColor: '#FDF3DF', borderWidth: 1, borderColor: '#ECD9AE' }}
          >
            <Text style={{ color: '#92400E', fontSize: 16, fontWeight: '800', lineHeight: 18 }}>✕</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const normSelectText = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function SelectInner<T extends { id: string; label: string }>({ label, items, selectedId, onSelect, allowEmpty, emptyLabel, error }: {
  label: string;
  items: T[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  /** v137: marca o campo com erro (borda vermelha + mensagem embaixo). */
  error?: string | null;
}) {
  const [open, setOpen] = React.useState(false);
  // Modal/opções só montam aberto: fechado, eram ~2 hosts por opção
  // repintando a cada tecla do formulário. Desmonta 200ms após fechar
  // para preservar o fade de saída.
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    if (open) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), 200);
    return () => clearTimeout(t);
  }, [open]);
  // v138 (item 68): busca dentro da lista + botão Fechar (lista longa
  // não tinha busca e só fechava tocando fora).
  const [query, setQuery] = React.useState('');
  const selected = items.find((i) => i.id === selectedId);
  // Rótulos normalizados uma vez por lista (não por tecla): a busca só
  // normaliza o que foi digitado e compara com a chave pronta.
  const keyedItems = React.useMemo(
    () => items.map((item) => ({ item, key: normSelectText(item.label) })),
    [items]
  );
  const filtered = React.useMemo(() => {
    const q = normSelectText(query.trim());
    return q ? keyedItems.filter((k) => k.key.includes(q)).map((k) => k.item) : items;
  }, [items, keyedItems, query]);
  const openList = React.useCallback(() => { setQuery(''); setOpen(true); }, []);
  const pick = React.useCallback((id: string | null) => { onSelect(id); setOpen(false); }, [onSelect]);
  return (
    <View className="gap-1">
      <Text className={`text-sm font-medium ${theme.textMuted}`}>{label}</Text>
      <Pressable
        onPress={openList}
        className={`${theme.surface} border rounded-xl px-3 py-2.5 flex-row items-center justify-between ${error ? 'border-rose-500' : theme.border}`}
      >
        <Text className={`${selected ? theme.text : theme.textMuted} text-base`}>
          {selected ? selected.label : (emptyLabel ?? 'Selecione...')}
        </Text>
        <Text className={theme.textMuted}>▾</Text>
      </Pressable>
      {error ? <Text className="text-xs text-rose-600 font-medium">{error}</Text> : null}
      {mounted ? (
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable className="flex-1 bg-black/40 justify-end" onPress={() => setOpen(false)}>
          {/* v147: termina acima do menu de baixo (Footer ~64-72px + folga) */}
          <View className={`${theme.surface} rounded-3xl max-h-[70%] pb-8 mb-[88px]`}>
            <Text className={`text-lg font-bold px-4 pt-3 ${theme.text}`}>{label}</Text>
            <View className="px-4 py-2">
              <TextInput
                className={`${theme.surfaceAlt} ${theme.border} border rounded-xl px-3 py-2.5 ${theme.text} text-base`}
                value={query}
                onChangeText={setQuery}
                placeholder="Buscar..."
                placeholderTextColor="#94a3b8"
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel={`Buscar em ${label}`}
              />
            </View>
            <ScrollView className="px-2">
              {allowEmpty && !query.trim() ? (
                <OptionRow
                  id={null}
                  label={emptyLabel ?? '— nenhum —'}
                  active={selectedId == null}
                  onPick={pick}
                />
              ) : null}
              {filtered.map((item) => (
                <OptionRow
                  key={item.id}
                  id={item.id}
                  label={item.label}
                  active={item.id === selectedId}
                  onPick={pick}
                />
              ))}
              {filtered.length === 0 ? (
                <Text className={`text-sm text-center py-4 ${theme.textMuted}`}>Nada encontrado para "{query.trim()}".</Text>
              ) : null}
            </ScrollView>
            <View className="px-4 pt-2">
              <Pressable
                onPress={() => setOpen(false)}
                style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
                className="rounded-xl px-4 py-3 min-h-[48px] items-center justify-center bg-slate-100"
                accessibilityRole="button"
                accessibilityLabel="Fechar lista"
              >
                <Text className="text-base font-semibold text-slate-700">Fechar</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>
      ) : null}
    </View>
  );
}

export const Select = React.memo(SelectInner) as typeof SelectInner;

const OptionRow = React.memo(function OptionRow({ id, label, active, onPick }: {
  id: string | null; label: string; active: boolean; onPick: (id: string | null) => void;
}) {
  return (
    <Pressable
      onPress={() => onPick(id)}
      className={`px-4 py-3 rounded-xl flex-row justify-between items-center ${active ? theme.primarySoft : ''}`}
    >
      <Text className={`text-base ${active ? theme.primaryText : theme.text} font-medium`}>{label}</Text>
      {active ? <Text className={theme.primaryText}>✓</Text> : null}
    </Pressable>
  );
});

