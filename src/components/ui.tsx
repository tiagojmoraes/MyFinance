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
export const CountBadge = React.memo(function CountBadge({ count, open = false, variant = 'pill' }: {
  count: number;
  open?: boolean;
  variant?: 'pill' | 'tile' | 'alert' | 'archived';
}) {
  if (variant === 'tile') {
    return (
      <View
        className="absolute items-center justify-center rounded-full bg-emerald-800"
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
