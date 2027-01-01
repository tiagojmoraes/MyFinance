import React from 'react';
import { View, Text, Pressable, Keyboard, ScrollView, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import Animated, {
  cancelAnimation, Easing as ReanimatedEasing, runOnJS, useAnimatedScrollHandler,
  useAnimatedStyle, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Screen, Button, EmptyState, FixedDot, InstallmentPill, ProgressBar, CountBadge, SlidingCollapse, SearchField, NameBalloon, useNameBalloon, useTruncatedName } from './ui';
import { CalendarioIcon, DinheiroIcon } from './CardMesMovimento';
import { Ionicons } from './icons';
import { ConfirmDialog } from './ConfirmDialog';
import { LancamentoRow } from './LancamentoRow'; // v67 (BUG 2): esqueleto ÚNICO das linhas
import { BudgetDeckCard } from './BudgetResumo';
import { budgetCategoryGroups } from '../lib/budgetSummaryView';
import { FlowSwipeRow, type SwipeAction } from './FlowSwipeRow'; // v68: swipe das linhas
import { showToast } from '../lib/toast';
import { MonthScroller, MONTH_SCROLLER_COLLAPSE_DELTA, MONTH_SCROLLER_COLLAPSE_RANGE, createSortDirStore, type SortDirStore } from './MonthScroller';
import {
  resumoMesInitial, resumoMesPress, resumoMesResetScroll,
  resumoMesHeight, resumoMesCap, type ResumoMesState,
} from '../lib/resumoMes';
import { useDataEffect, useServices } from './useDataEffect';
import {
  runMaintenanceOncePerDay,
  maintenanceCoveredThrough,
  markMaintenanceCovered,
} from '../lib/maintenanceGuard';

// FlashList animada (Reanimated): handler de rolagem na thread
// NATIVA, igual à Fatura — o progresso do Resumo é função contínua
// da posição, sem ponte JS por evento (era o "brigando com a tela").
const AnimatedFlashList = Animated.createAnimatedComponent(FlashList) as typeof FlashList;
// Curva macia do abrir/fechar do Resumo: sai e chega devagar, sem
// o arranque do out(cubic) (vídeo 2026-12-29, "nem soft").
const RESUMO_EASING = ReanimatedEasing.bezier(0.32, 0.72, 0, 1);
import { formatBRL } from '../lib/money';
import { mergeDailyAdjust } from '../lib/monthEndBalance';
import { todaySP, monthOf, ymdToBr, dayLabelExtenso, lastDayNumberOf, normalizeYmd, wasShiftedToBusinessDay, dayInMonth, monthAdd, addDays, daysBetween, addMonths } from '../lib/dates';
import {
  groupMonthDate,
  groupMonthTotals,
  groupStatusInfo,
  groupStatusItems,
  sortGroupItems,
  type FlowTx,
  type GroupMonth,
  type InstAgg,
  type GroupSortedItem,
} from '../lib/flowModel';
import { useAppStore } from '../store/appStore';
import { SETTING_KEYS } from '../services/SettingsService';
import type { BudgetMonthSummary } from '../services/BudgetService';
import type { SavingsMonthOverview } from '../services/SavingsService';
import type { WishlistClassView, WishlistProjection } from '../services/WishlistService';
import { projectionMonthPlan } from '../services/WishlistService'; // v95: plano do mês visto (card fixo + Saldo do dia)
import { ICONS } from '../theme/icons';
import type { AccountRepo } from '../repos/accounts';

export type Filter = 'ALL' | 'INCOME' | 'EXPENSE';

export interface InvoiceAgg {
  invoiceId: string;
  cardId: string;
  cardName: string;
  dueDate: string;
  displayDate: string;
  paidOn: string | null;
  paidCents: number;
  totalCents: number;
  referenceMonth: string;
  dueCents: number;
  liveStatus: string;
  items: Array<{ description: string; date: string | null; amountCents: number; sequenceNumber: number | null; totalInstallments: number | null; sourceSystem: string | null }>;
}

export type Entry =
  | { kind: 'tx'; date: string; tx: FlowTx }
  | { kind: 'group'; date: string; grp: GroupMonth }
  | { kind: 'invoice'; date: string; inv: InvoiceAgg }
  | { kind: 'installment'; date: string; inst: InstAgg };

/** Linhas da lista virtualizada: cabeçalho de dia, divisor "Hoje" ou lançamento. */
export type FlowRow =
  | { kind: 'day'; key: string; day: string; prev?: number; efet?: number; adjustCents: number; showDaily: boolean }
  | { kind: 'today'; key: string; day: string }
  // Estado visual POR LINHA (open/demo), não global: expandir
  // um consolidado repinta só ele + filhos, não as ~25 linhas montadas
  // (auditoria 2026-12-21: extraData global = ~875 hosts por toque).
  | { kind: 'entry'; key: string; entry: Entry; open: boolean; demo: boolean; last: boolean }
  // Filho do consolidado aberto é LINHA PRÓPRIA da lista, não conteúdo
  // dentro da célula do cabeçalho: célula virtualizada que cresce por
  // dentro não redesenhava no aparelho (3 correções sem expandir,
  // 2026-12-21). Linha nova nos dados a lista sempre pinta.
  // Carta do consolidado (D v3 aprovado 2026-12-21): UMA linha com os
  // filhos paginados 5/página deslizando embaixo do cabeçalho fixo —
  // não 9 linhas com trilho cinza. Linha nova nos dados (como antes),
  // então a lista pinta ao abrir; nada cresce dentro da célula do
  // cabeçalho. Só página atual ± vizinha montam filhos.
  // Consolidado aberto = UM card só numa linha só da lista (print
  // aprovado 2026-12-22): cabeçalho + filhos + pontinhos dentro da
  // MESMA borda. Antes eram duas células (cabeçalho + filhos) e cada
  // uma desenhava a própria borda — nunca fundia. Chave/tipo próprios:
  // abrir troca a linha nos dados, a lista pinta o card novo inteiro.
  | { kind: 'groupExpanded'; key: string; entry: Entry; groupId: string; items: GroupSortedItem[]; settled: boolean; paginate: boolean; closing: boolean; demo: boolean; last: boolean }
  // Fatura aberta = UM cartão fusão numa linha só da lista (desenho
  // aprovado 2026-12-22, mesma ideia do consolidado): cabeçalho +
  // pontilhada + itens em carta 5/página + faixa bege com pontinhos
  // e botão âmbar, tudo dentro da MESMA borda. Antes itens/rodapé
  // eram linhas próprias coladas e nunca fundiam de verdade.
  | { kind: 'invoiceExpanded'; key: string; entry: Entry; invoiceId: string; items: InvoiceAgg['items']; paid: boolean; paginate: boolean; closing: boolean; demo: boolean; last: boolean };

export type DailyBalState = {
  efetivado: Record<string, number>;
  previsto: Record<string, number>;
  openingPrevisto?: number;
  openingEfetivado?: number;
};
export type DayAdjustState = { previsto: Record<string, number>; efetivado: Record<string, number> };

/**
 * Foto completa de um mês já carregado (lista + derivados), para pintar
 * NA HORA ao voltar a um mês visitado sem tocar no banco. A chave leva
 * o dataVersion: qualquer gravação (bump) invalida a foto, então número
 * velho nunca volta. Voltar o foco à tela revalida em segundo plano.
 */
export interface FluxoSnapshot {
  txs: FlowTx[];
  invoicesDue: InvoiceAgg[];
  accountInst: InstAgg[];
  groupMonths: Record<string, GroupMonth>;
  childrenMap: Record<string, FlowTx[]>;
  dailyBal: DailyBalState;
  monthLedgerRow: import('../../src/services/MonthLedgerService').MonthLedgerRow | null;
  budgetSum: BudgetMonthSummary | null;
  savingsSum: SavingsMonthOverview | null;
  budAdj: DayAdjustState | null;
  savAdj: DayAdjustState | null;
  wishProjection: WishlistProjection | null;
  /** Reservas efetivadas dentro do mês visto (execução do empenho). */
  wishSeparadoMesCents: number;
  wishClasses: WishlistClassView[];
  showDaily: boolean;
  budgetsOn: boolean;
  savingsOn: boolean;
  wishlistOn: boolean;
  /** Primeiro mês de planejamento (orçamento/poupança/programação). */
  planningFirstMonth: string | null;
  lastActivityDate: string | null;
  swipeHintSeen: boolean;
  /** focusTick em que a foto foi validada; foco novo revalida. */
  focusTick: number;
}

export const fluxoSnapshotCache = new Map<string, FluxoSnapshot>();
export const EMPTY_FLUXO_SNAPSHOT: FluxoSnapshot = {
  txs: [], invoicesDue: [], accountInst: [], groupMonths: {}, childrenMap: {},
  dailyBal: { efetivado: {}, previsto: {} }, monthLedgerRow: null,
  budgetSum: null, savingsSum: null, budAdj: null, savAdj: null,
  wishProjection: null, wishSeparadoMesCents: 0, wishClasses: [],
  showDaily: false, budgetsOn: false, savingsOn: false, wishlistOn: false, planningFirstMonth: null,
  lastActivityDate: null, swipeHintSeen: true, focusTick: 0,
};
/** Linha memoizada de verdade: só redesenha quando a entrada muda ou o
 *  estado visual (expansão/busca/filtro) muda — redesenho alheio da tela
 *  (Resumo, teclado, Calculando) não repinta os cards visíveis. */
export const entryNode = (e: Entry): unknown =>
  e.kind === 'tx' ? e.tx : e.kind === 'group' ? e.grp : e.kind === 'invoice' ? e.inv : e.inst;
export const FlowEntryRow = React.memo(
  function FlowEntryRow(props: {
    entry: Entry;
    demo: boolean;
    open: boolean;
    last: boolean;
    renderEntry: (e: Entry, demo: boolean, last: boolean) => React.ReactNode;
  }) {
    // Card grande do dia: linhas coladas, sem respiro entre elas —
    // a divisória fina e a borda contínua fazem o card único.
    return <>{props.renderEntry(props.entry, props.demo, props.last)}</>;
  },
  // Wrapper Entry é recriado a cada snapshot; quem manda é a identidade
  // do objeto subjacente + estado visual da própria linha.
  (a, b) =>
    a.demo === b.demo && a.open === b.open && a.last === b.last &&
    a.entry.kind === b.entry.kind && entryNode(a.entry) === entryNode(b.entry)
);
/** Cabeçalho de dia memoizado por primitivos: expandir/buscar não o repinta. */
export const FlowDayRow = React.memo(function FlowDayRow(props: {
  day: string; prev?: number; efet?: number; adjustCents: number; showDaily: boolean;
}) {
  const { day, prev, efet, adjustCents, showDaily } = props;
  return (
    // Cabeçalho DENTRO do card grande do dia: topo e laterais da
    // borda contínua, raio só em cima; Prev./Efet. moram aqui.
    <View style={flowDayCardStyle}>
      <View className="flex-row justify-between items-center gap-2">
        <Text className="font-extrabold text-slate-900 shrink-0" style={flowDayTextStyle} numberOfLines={1}>
          {dayLabelExtenso(day)}
        </Text>
        {showDaily && prev != null ? (
          <View className="flex-row gap-1 shrink">
            <View className="rounded-full px-2 py-px" style={prev < 0 ? flowPrevNegStyle : flowPrevPosStyle}>
              <Text className="font-extrabold" style={[flowPillTextStyle, { color: prev < 0 ? '#fff' : '#241D00' }]} numberOfLines={1}>Prev. {formatBRL(prev)}</Text>
            </View>
            {efet != null ? (
              <View className="rounded-full px-2 py-px" style={flowEfetStyle}>
                <Text className="font-extrabold" style={[flowPillTextStyle, { color: '#fff' }]} numberOfLines={1}>Efet. {formatBRL(efet)}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
      {adjustCents !== 0 ? (
        <Text className="text-[11px] text-slate-500 mt-1 text-right">
          Ajuste previsto (poupança/fora do escopo): {formatBRL(adjustCents)}
        </Text>
      ) : null}
    </View>
  );
});
// Performance (lições Kotlin, sem cache novo): funções/estilos estáveis
// fora do componente e reciclagem separada por tipo de card — a lista
// reaproveita a árvore certa em vez de remontar linha de outro tipo.
export const flowKeyExtractor = (row: FlowRow) => row.key;
export const flowItemType = (row: FlowRow) =>
  row.kind === 'entry' ? `entry:${row.entry.kind}:${row.last ? 'last' : 'mid'}`
  : row.kind === 'groupExpanded' || row.kind === 'invoiceExpanded' ? `${row.kind}:${row.last ? 'last' : 'mid'}`
  : row.kind;
export const flowDayCardStyle = {
  marginTop: 12, paddingTop: 10, paddingBottom: 9, paddingLeft: 12, paddingRight: 12,
  backgroundColor: '#FFFFFF', borderLeftWidth: 1.5, borderRightWidth: 1.5,
  borderTopWidth: 1.5, borderBottomWidth: 1,
  borderLeftColor: '#CBD5E1', borderRightColor: '#CBD5E1',
  borderTopColor: '#CBD5E1', borderBottomColor: '#EDF1F5',
  borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' as const,
};
export const flowListStyle = { flex: 1, overflow: 'hidden' as const };

/** Ordenação por data fora do estado da tela (print aprovado
 *  2026-12-25, mesmo desenho da Fatura): o toque no "⇅ Data" do
 *  seletor inverte os dias no encostar do dedo e repinta SÓ a
 *  lista e o próprio botão — hero, scroller, Resumo e diálogos
 *  não participam. A lojinha é fonte única no MonthScroller
 *  (rodada 7); a instância é desta tela. */
/** Menor→maior é só EXIBIÇÃO: inverte os BLOCOS de dia das
 *  linhas já montadas (cabeçalho + lançamentos do dia, na ordem
 *  de dentro intacta). Pílulas Prev./Efet. são as de cada dia —
 *  o saldo acumulado continua cronológico, nenhum número muda.
 *  O divisor "Hoje" é um bloco próprio: invertendo, ele cai
 *  entre os dias passados (acima) e os futuros (abaixo), que é
 *  o mesmo lugar dele na ordem de sempre. */
export function invertDayBlocks(rows: FlowRow[]): FlowRow[] {
  const blocks: FlowRow[][] = [];
  for (const row of rows) {
    if (row.kind === 'day' || row.kind === 'today' || blocks.length === 0) {
      blocks.push([row]);
    } else {
      blocks[blocks.length - 1].push(row);
    }
  }
  blocks.reverse();
  return blocks.flat();
}

/** A lista é a ÚNICA assinante da ordenação: inverter repinta
 *  só ela. As linhas exibidas vão para displayRowsRef, que as
 *  âncoras (voltar ao Hoje, alinhar expandido) leem frescas —
 *  índice certo nas duas ordens. */
export const FlowList = React.memo(function FlowList(props: {
  rows: FlowRow[];
  sortStore: SortDirStore;
  displayRowsRef: React.MutableRefObject<FlowRow[]>;
  listRef: React.RefObject<FlashListRef<FlowRow> | null>;
  style: never;
  renderItem: ({ item }: { item: FlowRow }) => React.ReactElement | null;
  onScroll: never;
  onScrollBeginDrag: () => void;
  contentContainerStyle: {
    paddingHorizontal: number;
    paddingTop: number;
    paddingBottom: number;
    minHeight?: number;
  };
  ListHeaderComponent: React.ReactElement | null;
  // Nascer já no divisor "Hoje" (só na remontagem ao voltar ao
  // mês atual): autoridade ÚNICA do posicionamento nessa volta
  // — nenhuma âncora roda depois corrigindo por cima.
  initialToday: boolean;
  initialViewOffset: number;
}) {
  const sortDir = React.useSyncExternalStore(
    props.sortStore.subscribe,
    props.sortStore.getSnapshot,
    props.sortStore.getSnapshot,
  );
  const data = React.useMemo(
    () => (sortDir === 'asc' ? invertDayBlocks(props.rows) : props.rows),
    [props.rows, sortDir],
  );
  // Layout effect (antes da pintura): a âncora do Hoje roda no
  // layout effect da tela e precisa do índice já da ordem/mês
  // novos — com useEffect ela lia as linhas do mês anterior e
  // a correção vinha depois da pintura, com pulo visível.
  React.useLayoutEffect(() => {
    props.displayRowsRef.current = data;
  }, [data, props.displayRowsRef]);
  const initialTodayIndex = props.initialToday
    ? data.findIndex((r) => r.kind === 'today')
    : -1;
  return (
    <AnimatedFlashList
      ref={props.listRef}
      style={props.style}
      data={data}
      initialScrollIndex={initialTodayIndex >= 0 ? initialTodayIndex : undefined}
      initialScrollIndexParams={{ viewOffset: props.initialViewOffset }}
      // Sem extraData global: estado visual mora na própria linha
      // (open/demo) — expandir repinta só o tocado.
      // Reciclagem por tipo: cabeçalho de dia, divisor e lançamento
      // têm alturas/árvores diferentes — sem separar, a lista
      // remonta linha errada na troca de mês e a pintura engasga.
      getItemType={flowItemType}
      drawDistance={350}
      keyExtractor={flowKeyExtractor}
      renderItem={props.renderItem}
      onScroll={props.onScroll}
      onScrollBeginDrag={props.onScrollBeginDrag}
      scrollEventThrottle={16}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={props.contentContainerStyle}
      ListHeaderComponent={props.ListHeaderComponent}
    />
  );
});
export const flowDayTextStyle = { fontSize: 14.5, lineHeight: 17, letterSpacing: -0.2 };
export const flowPillTextStyle = { fontSize: 11.5, lineHeight: 14 };
export const flowPrevNegStyle = { backgroundColor: '#E11D48' };
export const flowPrevPosStyle = { backgroundColor: '#F5C518' };
export const flowEfetStyle = { backgroundColor: '#64748B' };
export const FLUXO_CACHE_MAX = 24;
// Sem espera na troca de mês (2026-12-20): o toque muda o carrossel e a
// carga do mês novo começa na hora; carga substituída abandona nos
// pontos isCurrent() e a fila latest-only descarta a pendente. Toque
// rápido acompanha; se a conta atrasar, aparece só o "Calculando…".
/** Recolhimento do Resumo do mês ao rolar (pedido 2026-12-17, igual ao
 *  cartão de crédito): sensível — 160px de rolagem recolhem os módulos
 *  inteiros até sobrar só a linha "Resumo do mês"; voltar ao topo
 *  expande de volta, gradual, acompanhando o dedo. A máquina de
 *  estados (abrir pelo toque sem depender de medição nem da posição
 *  da lista) vive em src/lib/resumoMes.ts. */

/** Busca do Fluxo (v68) — texto sem acento/caixa e valor por dígitos. */
export function foldSearch(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Todos os termos precisam casar em algum texto OU em algum valor.
 *  Assim "91,11", "91" e "mercado 91" funcionam. */
export type SearchTokens = Array<{ text: string; digits: string; isText: boolean }>;
export function searchTokens(q: string): SearchTokens {
  return foldSearch(q).trim().split(/\s+/).filter(Boolean).map((tok) => ({
    text: tok,
    digits: tok.replace(/\D/g, ''),
    isText: /[a-z]/.test(tok),
  }));
}
/** Texto+valor já dobrados (sem acento/caixa, dígitos do valor):
 *  pré-dobra UMA vez por foto do mês — a tecla da busca só faz
 *  includes, sem normalize/regex em todos os textos de novo. */
export interface FoldedSearch { hay: string; digits: string }
export function foldForSearch(texts: Array<string | null | undefined>, amounts: number[]): FoldedSearch {
  return {
    hay: texts.filter((t): t is string => !!t).map(foldSearch).join(' '),
    // Dígitos do valor sem Intl: centavos com 2 casas = mesmos dígitos
    // de formatBRL (ex.: 9111 -> "9111", 5 -> "005" de "R$ 0,05").
    digits: amounts.map((a) => String(Math.abs(a)).padStart(3, '0')).join(' '),
  };
}
export function matchesFolded(tokens: SearchTokens, f: FoldedSearch): boolean {
  return tokens.every((tok) => (tok.isText ? f.hay.includes(tok.text) : f.digits.includes(tok.digits)));
}
export const foldTx = (tx: FlowTx): FoldedSearch => foldForSearch(
  [tx.description, tx.category_name, tx.account_name, tx.card_name, tx.transfer_account_name],
  [tx.amount_cents]
);
export const foldInst = (inst: InstAgg): FoldedSearch =>
  foldForSearch([inst.description, inst.accountName], [inst.amountCents]);

export function isTxSettled(tx: FlowTx): boolean {
  return (
    tx.status === 'CONFIRMED' &&
    (tx.type === 'TRANSFER' ||
      ((tx.type === 'INCOME' || tx.type === 'EXPENSE') && tx.kind === 'SIMPLE' && !tx.card_id))
  );
}

export const FlowSymbol = React.memo(function FlowSymbol({ kind, settled, overdue, fused }: { kind: 'fixed' | 'cash' | 'group' | 'invoice'; settled?: boolean; overdue?: boolean; fused?: boolean }) {
  // Lote aprovado 2026-12-21: símbolos harmônicos na borda — fixo 24,
  // consolidado/fatura 32; efetivado cinza, vencido vermelho.
  if (kind === 'cash') return (
    <View style={{ width: 17, alignItems: 'center' }}>
      <View style={{ width: 13, height: 13, borderRadius: 7, borderWidth: 2, borderColor: settled ? '#94A3B8' : overdue ? '#BE123C' : '#8A9A91', backgroundColor: settled ? '#64748B' : overdue ? '#BE123C' : '#fff' }} />
    </View>
  );
  if (kind === 'fixed') return (
    <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: settled ? '#64748B' : overdue ? '#BE123C' : '#0F172A', alignItems: 'center', justifyContent: 'center' }}>
      {/* Ícone desenhado (não o glifo ↻ da fonte, torto e fino):
          centrado na caixa; 17 no print v2 aprovado, traço mais grosso. */}
      <Ionicons name="refresh" size={17} color="#fff" />
    </View>
  );
  // Cartão fusão aberto (desenho aprovado): caixa 34 âmbar claro,
  // ícone sem o apagado do efetivado fechado.
  if (fused) return (
    <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: settled ? '#EEF2F7' : kind === 'invoice' ? '#FFF3E4' : '#FEF3C7', alignItems: 'center', justifyContent: 'center', marginLeft: 2, opacity: settled ? 0.68 : 1 }}>
      <Text style={{ fontSize: 19, lineHeight: 21 }}>{kind === 'invoice' ? ICONS.cartoes : ICONS.consolidado}</Text>
    </View>
  );
  return (
    <View style={{ width: 32, height: 32, borderRadius: 11, backgroundColor: settled ? '#EEF2F7' : kind === 'invoice' ? '#E6EEF8' : '#EAF7EF', alignItems: 'center', justifyContent: 'center', opacity: settled ? 0.68 : 1 }}>
      <Text style={{ fontSize: 17, lineHeight: 19 }}>{kind === 'invoice' ? ICONS.cartoes : ICONS.consolidado}</Text>
    </View>
  );
});

/** Nome do item da faturinha inline: cortado na tela, tocar mostra o
 *  nome inteiro no mesmo balão dos cards (medição no texto desenhado). */
export const InvoiceItemName = React.memo(function InvoiceItemName({ description, paid, onShowFullName, onHideFullName }: {
  description: string;
  paid: boolean;
  onShowFullName: (title: string, rect: { x: number; y: number; width: number; height: number }) => void;
  onHideFullName: () => void;
}) {
  const ref = React.useRef<React.ElementRef<typeof View>>(null);
  // Corte/medicao/limiar: fonte unica useTruncatedName (ui.tsx, rodada
  // 5) — limiar do card do Fluxo (>30 medido), nao mais o >28 daqui.
  const { displayTitle: display, truncated: valid, onTitleLayout } = useTruncatedName(description);
  // Mesmo padrão dos cards: balão no pouso do dedo (não ao soltar);
  // se o toque virar arrasto da carta/rolagem, cancela e apaga.
  const pressRef = React.useRef<{ pending: boolean; completed: boolean; shown: boolean; timer: ReturnType<typeof setTimeout> | null }>({ pending: false, completed: false, shown: false, timer: null });
  const show = React.useCallback(() => {
    ref.current?.measureInWindow((x, y, width, height) =>
      onShowFullName(description, { x, y, width, height })
    );
  }, [description, onShowFullName]);
  return (
    <Pressable
      ref={ref}
      collapsable={false}
      // Alvo na altura inteira da linha (48), não só na do texto.
      style={{ flex: 1, alignSelf: 'stretch', justifyContent: 'center' }}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      pressRetentionOffset={{ top: 24, left: 24, bottom: 24, right: 24 }}
      disabled={!valid}
      onPressIn={() => {
        pressRef.current = { pending: true, completed: false, shown: false, timer: null };
        pressRef.current.timer = setTimeout(() => { pressRef.current.shown = true; show(); }, 40);
      }}
      onPressOut={() => {
        setTimeout(() => {
          if (pressRef.current.pending && !pressRef.current.completed) {
            if (pressRef.current.timer) clearTimeout(pressRef.current.timer);
            onHideFullName();
          }
          pressRef.current.pending = false;
        }, 60);
      }}
      onPress={() => {
        pressRef.current.completed = true;
        if (!pressRef.current.shown) {
          if (pressRef.current.timer) clearTimeout(pressRef.current.timer);
          pressRef.current.shown = true;
          show();
        }
      }}
    >
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        onTextLayout={onTitleLayout}
        className={paid ? 'text-slate-400' : 'text-slate-700'}
        style={{ fontSize: 14.5, lineHeight: 17, fontWeight: '600' }}
      >
        {display}
      </Text>
    </Pressable>
  );
});

/** Carta paginada do cartão fusão (consolidado D v3 e fatura inline,
 *  desenhos aprovados): cabeçalho fixo na casca única e filhos/itens
 *  5 por página deslizando embaixo — UM gesto só para os dois.
 *  Eficiente: uma linha da lista (não uma por filho), só a página atual
 *  e a vizinha montam filhos, arrasto só na faixa de baixo — o swipe
 *  de cada filho não briga com a carta — e a animação roda na thread
 *  nativa (shared value), sem render por pixel. ≤5 ou busca: filhos
 *  empilhados no mesmo card (busca nunca esconde resultado); a fatura
 *  mantém a faixa mesmo sem paginar, pelo botão âmbar. */
export const GROUP_PAGE_SIZE = 5;
/** Carta aberta recolhe sozinha em 2,5s parado (Tiago, 2026-12-24:
 *  depois de testar 1,5s, "talvez dois segundos e meio melhor");
 *  tocar dentro dela segura o tempo enquanto o dedo está pousado e
 *  renova ao soltar. A animação de encolher continua 280ms — 2,5s
 *  é a espera, não o movimento. */
export const CARTA_IDLE_MS = 2500;
/** Memoizado por conteúdo: flowRows remonta o array de itens a cada
 *  tecla/expansão alheia, mas filho é o mesmo objeto — carta aberta
 *  não repinta os 5-10 filhos por redesenho da tela. */
export const PagedChildrenCard = React.memo(function PagedChildrenCard({ cardId, items, settled, paginate, closing, onCloseDone, onHold, onRenew, pageWidth, itemHeight = 52, emptyText, footerAction, childKey, renderChild }: {
  cardId: string;
  items: unknown[];
  settled: boolean;
  paginate: boolean;
  closing: boolean;
  onCloseDone: () => void;
  /** Dedo pousou dentro da carta: segura o recolhimento automático. */
  onHold?: (cardId: string) => void;
  /** Dedo soltou / paginou: renova os 2,5s parados. */
  onRenew?: (cardId: string) => void;
  pageWidth: number;
  itemHeight?: number;
  emptyText?: string;
  footerAction?: React.ReactNode;
  childKey: (item: never, index: number) => string;
  renderChild: (item: never, last: boolean) => React.ReactNode;
}) {
  const pages = paginate ? Math.max(1, Math.ceil(items.length / GROUP_PAGE_SIZE)) : 1;
  const [page, setPage] = React.useState(0);
  const translateX = useSharedValue(0);
  const pageSV = useSharedValue(0);
  const widthSV = useSharedValue(pageWidth);
  widthSV.value = pageWidth;
  // Célula reciclada para outro grupo / itens encolheram: volta à 1ª
  // página em vez de vazar o estado do grupo anterior.
  const shownGroupRef = React.useRef(cardId);
  React.useEffect(() => {
    if (shownGroupRef.current !== cardId || page >= pages) {
      shownGroupRef.current = cardId;
      setPage(0);
      pageSV.value = 0;
      translateX.value = 0;
    }
  }, [cardId, page, pages, pageSV, translateX]);
  // Rotação/redimensionamento: realinha a página atual na largura nova.
  React.useEffect(() => {
    translateX.value = -pageSV.value * pageWidth;
  }, [pageWidth, pageSV, translateX]);
  const goPage = React.useCallback((target: number) => {
    const t = Math.max(0, Math.min(pages - 1, target));
    pageSV.value = t;
    setPage(t);
    translateX.value = withSpring(-t * widthSV.value, { damping: 28, stiffness: 380, mass: 0.5 });
    onRenew?.(cardId);
  }, [pages, pageSV, translateX, widthSV, onRenew, cardId]);
  // Faixa de baixo (pedido do Tiago, 2026-12-22): só o joguinho de
  // pontinhos, sem ⇄ nem "1 de 2", faixa baixa; TOCAR na faixa já vai
  // para a próxima página (na última, volta à primeira) e arrastar
  // continua funcionando. Cor âmbar/bege do Resumo do mês: destaque
  // para ação "por fora" (paginar a carta), fora das funções normais
  // de pagar/receber/ajustar — verde aqui era cor emprestada.
  // Exclusive: o Pan só vence com movimento; toque parado é do Tap.
  const nextPage = React.useCallback(() => {
    goPage(pageSV.value >= pages - 1 ? 0 : pageSV.value + 1);
  }, [goPage, pageSV, pages]);
  const dragGesture = React.useMemo(
    () =>
      Gesture.Exclusive(
        Gesture.Pan()
          .activeOffsetX([-8, 8])
          .failOffsetY([-12, 12])
          .onUpdate((e) => {
            const base = -pageSV.value * widthSV.value;
            const min = -(pages - 1) * widthSV.value;
            translateX.value = Math.max(min, Math.min(0, base + e.translationX));
          })
          .onEnd((e) => {
            let target = Math.round(-translateX.value / Math.max(1, widthSV.value));
            if (e.velocityX < -500) target = pageSV.value + 1;
            else if (e.velocityX > 500) target = pageSV.value - 1;
            runOnJS(goPage)(target);
          }),
        Gesture.Tap()
          .maxDistance(10)
          .onEnd(() => {
            runOnJS(nextPage)();
          })
      ),
    [pages, goPage, nextPage, pageSV, translateX, widthSV]
  );
  const pagesStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));
  // Altura da carta FIXA (vídeo 2026-12-24): paginar vai-e-volta
  // mudava a altura (5 filhos → 4 na última página) e a lista
  // deslocava o cartão de lugar — "saiu da posição e voltou".
  // Carta tem tamanho de carta: sempre 5 lugares (ou o total, se
  // menor); a última página deixa o lugar vazio no bege, faixa de
  // pontinhos sempre no mesmo ponto e nada se mexe ao paginar.
  const pageSlots = Math.min(GROUP_PAGE_SIZE, items.length);
  const pagesHStyle = { height: pageSlots * itemHeight };
  // Recolher deslizando (vídeo 2026-12-24: "um soco, precisa ser
  // lento"; depois ele achou 550ms longo demais): 280ms e só
  // desmonta no fim (onCloseDone); tocar no meio reabre em 220ms.
  const footerH = pages > 1 || footerAction ? (footerAction ? 54 : 34) : 0;
  const naturalH = (items.length === 0
    ? itemHeight
    : pages > 1
      ? pageSlots * itemHeight
      : items.length * itemHeight) + footerH;
  const closeH = useSharedValue(naturalH);
  const closeDoneRef = React.useRef(onCloseDone);
  closeDoneRef.current = onCloseDone;
  // Callback JS estável para o worklet chamar via runOnJS. Antes a
  // seta era criada DENTRO do worklet capturando o ref — ao voltar
  // para a tela a animação disparava esse fechamento inválido e a
  // tela ficava toda branca, só reiniciando o app (2026-12-24).
  const notifyCloseDone = React.useCallback(() => closeDoneRef.current(), []);
  // Célula reciclada para outro cartão: altura volta ao natural na
  // hora — nunca herda o zero do recolhimento anterior (era outra
  // via para a carta voltar em branco).
  const closeCardRef = React.useRef(cardId);
  React.useEffect(() => {
    if (closeCardRef.current !== cardId) {
      closeCardRef.current = cardId;
      cancelAnimation(closeH);
      closeH.value = naturalH;
    }
  }, [cardId, naturalH, closeH]);
  React.useEffect(() => {
    if (closing) {
      closeH.value = withTiming(
        0,
        { duration: 280, easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic) },
        (finished) => {
          if (finished) runOnJS(notifyCloseDone)();
        }
      );
    } else {
      closeH.value = withTiming(naturalH, {
        duration: 220,
        easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic),
      });
    }
    // Desmontou/reciclou no meio: cancela — callback de animação
    // morta não fecha cartão alheio nem volta para tela branca.
    return () => cancelAnimation(closeH);
  }, [closing, naturalH, closeH, notifyCloseDone]);
  const closeStyle = useAnimatedStyle(() => ({ height: closeH.value, overflow: 'hidden' as const }));
  // Sem borda/fundo próprios: quem desenha o cartão é a casca única
  // do cartão fusão aberto (renderRow). Aqui só os filhos/itens
  // paginados e a faixa bege de pontinhos (+ ação âmbar da fatura,
  // fora do GestureDetector para o toque no botão não paginar junto).
  const dots = pages > 1 ? (
    <View className="flex-row items-center" style={{ gap: 7 }}>
      {Array.from({ length: Math.min(pages, 7) }, (_, i) => {
        const pg = (pages <= 7 ? 0 : Math.max(0, Math.min(page - 3, pages - 7))) + i;
        return (
          <View
            key={pg}
            className="rounded-full"
            style={pg === page
              ? { width: 24, height: 8, backgroundColor: '#B45309' }
              : { width: 8, height: 8, backgroundColor: '#D8C9A8' }}
          />
        );
      })}
    </View>
  ) : null;
  return (
    <Animated.View
      pointerEvents={closing ? 'none' : 'auto'}
      onTouchStart={onHold ? () => onHold(cardId) : undefined}
      onTouchEnd={onRenew ? () => onRenew(cardId) : undefined}
      onTouchCancel={onRenew ? () => onRenew(cardId) : undefined}
      style={[{ backgroundColor: '#FBF7EE' }, closeStyle]}
    >
        {items.length === 0 && emptyText ? (
          <View style={{ height: itemHeight, justifyContent: 'center', paddingLeft: 14 }}>
            <Text className="text-slate-400" style={{ fontSize: 13.5 }}>{emptyText}</Text>
          </View>
        ) : pages > 1 ? (
          <Animated.View className="overflow-hidden" style={pagesHStyle}>
            <Animated.View className="flex-row" style={[{ width: pages * pageWidth }, pagesStyle]}>
              {Array.from({ length: pages }, (_, pg) => (
                <View key={pg} style={{ width: pageWidth }}>
                  {Math.abs(pg - page) <= 1
                    ? items.slice(pg * GROUP_PAGE_SIZE, (pg + 1) * GROUP_PAGE_SIZE).map((item, i, pageItems) => (
                        <React.Fragment key={childKey(item as never, pg * GROUP_PAGE_SIZE + i)}>{renderChild(item as never, i === pageItems.length - 1)}</React.Fragment>
                      ))
                    : null}
                </View>
              ))}
            </Animated.View>
          </Animated.View>
        ) : (
          items.map((item, i) => (
            <React.Fragment key={childKey(item as never, i)}>{renderChild(item as never, i === items.length - 1)}</React.Fragment>
          ))
        )}
        {pages > 1 || footerAction ? (
          <View
            className="flex-row items-center"
            style={{ height: footerAction ? 54 : 34, backgroundColor: '#F3EFE6' }}
          >
            {pages > 1 ? (
              <GestureDetector gesture={dragGesture}>
                <View
                  className={footerAction ? 'flex-1 items-start justify-center' : 'flex-1 items-center justify-center'}
                  style={footerAction ? { height: 54, paddingLeft: 18 } : { height: 34 }}
                  accessibilityLabel={`Toque para a próxima página ou arraste para ver os outros itens. Página ${page + 1} de ${pages}`}
                  accessibilityRole="adjustable"
                  accessibilityActions={[{ name: 'increment', label: 'Próxima página' }, { name: 'decrement', label: 'Página anterior' }]}
                  onAccessibilityAction={(e) => goPage(page + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
                >
                  {dots}
                </View>
              </GestureDetector>
            ) : (
              <View className="flex-1" />
            )}
            {footerAction ? <View style={{ paddingRight: 10 }}>{footerAction}</View> : null}
          </View>
        ) : null}
    </Animated.View>
  );
}, (a, b) =>
  a.cardId === b.cardId && a.settled === b.settled &&
  a.paginate === b.paginate && a.closing === b.closing &&
  a.pageWidth === b.pageWidth &&
  a.itemHeight === b.itemHeight &&
  !!a.footerAction === !!b.footerAction &&
  a.items.length === b.items.length &&
  a.items.every((it, i) => {
    const other = b.items[i] as { kind?: string; node?: unknown } | null;
    const mine = it as { kind?: string; node?: unknown } | null;
    return it === other || (!!mine && !!other && mine.kind === other.kind && mine.node === other.node);
  })
);

/** Conteúdo expandido do Resumo segura montado durante o
 *  recolhimento: o contêiner do Resumo encolhe deslizando em
 *  ~220ms e recorta o conteúdo — desmontar no toque fazia o
 *  conteúdo sumir de uma vez e o contêiner encolher vazio
 *  depois (abrupto, Tiago 2026-12-28). */
export function useMountedWhileClosing(open: boolean): boolean {
  const [mounted, setMounted] = React.useState(open);
  React.useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const t = setTimeout(() => setMounted(false), 320);
    return () => clearTimeout(t);
    // mounted fora das deps: só o open manda montar/desmontar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return mounted || open;
}

/** Programação de Compra no Resumo (repaginada aprovada em
 *  print 2026-12-29): card marrom-âmbar com total, reservado,
 *  barra e o que cabe neste mês; tocar expande deslizando as
 *  classificações e recolhe em 2,5s pelo mecanismo do Resumo
 *  (um aberto por vez com Orçamento/Poupança). Vazio, tocar
 *  cadastra. Dados dos mesmos wishClasses/wishMonthPlan. */
export const WISH_CLASS_ICONS: Record<string, string> = {
  PRIORIDADE: '⭐',
  NECESSARIO: '🧺',
  DESEJO: '🎁',
};

