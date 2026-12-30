/** Tela Fluxo — v14/v16/v18:
 *  · v16 BUG 1+2: Fixo/Consolidado criados no MÊS VIGENTE aparecem no mês
 *    corrente (previsão PENDING do dia ainda não vencido) — saldo do grupo e
 *    chip Pago/Não pago presentes desde já (RecurrenceService.runForecast).
 *  · v16 BUG 3: CONTA FIXA no cartão ganha a bolinha ✓ também nos itens da
 *    fatura listados no Fluxo (mesma iconografia da tela da fatura).
 *  · v16 MELHORIA 1: itens AGLUTINADOS do consolidado não têm mais botão de
 *    status individual — o comando é exclusivo do CABEÇALHO do grupo.
 *  · v18 (bug 3): saldos do dia (Previsto/Efetivado) recalculados por rotina
 *    robusta e garantida (BalanceService v18) — recarregam a cada mudança de
 *    dados E ao voltar o foco para o Fluxo (useFocusEffect).
 *  · v21 (bug 1): "Alterar" em parcela/parcelamento abre a TELA DO PLANO
 *    (/plano/[id] — todos os campos, conta ou cartão); o cabeçalho do
 *    consolidado abre o formulário padrão.
 *  · v21 (bug 4): Excluir exige CONFIRMAÇÃO (modal, com escopo nas parcelas).
 *  · v21 (bug 2): previsões à vista vencidas são promovidas na abertura.
 *  · v18 (bug 4): parcela PAGA não oferece Excluir (pagas nunca são excluídas —
 *    era fonte de erro); exclusões cascata corrigidas nos serviços.
 *  · v18 (melhoria 1): o CABEÇALHO do consolidado fica LIMPO — sem texto nem
 *    ícone de Fixo/Parcelado; os marcadores padrão aparecem EXCLUSIVAMENTE nos
 *    itens internos do agrupamento.
 *  · v24 (bug "saldo do dia instável"): a carga de dados ganhou guardas de
 *    vigência (isCurrent) — quando algo muda (bump, foco, mês), as cargas
 *    antigas se abandonam e a ÚLTIMA é a que vence. Antes, uma carga velha
 *    podia terminar depois da nova e pintar saldos/lista desatualizados
 *    (o saldo do dia "não comportava alteração de datas"). O cálculo em si
 *    (BalanceService.getDailyBalancesDual) já relê TUDO do banco a cada carga:
 *    todo e qualquer lançamento — à vista, fixo, parcelado, fatura, editado,
 *    movido de data, pago ou excluído — é recalculado do zero para TODOS os
 *    dias do mês em cada atualização.
 *  · BUG 1: (limpeza em Ajustes — corrigido no banco; este card é o padrão único)
 *  · BUG 2: RECEITA PARCELADA — consolidado aceita linha Crédito + Parcelado
 *    (aluguel 36x, corretagem 36x, obras 5x): parcelas como CRÉDITO em conta ou
 *    item NEGATIVO na fatura do cartão; chip "Recebido/Não recebido" e sinal +.
 *  · BUG 3: a ÂNCORA interna do parcelamento (kind CONSOLIDATED/source
 *    INSTALLMENT) saiu da lista — criar um parcelado normal NÃO cria mais um
 *    "Consolidado" fantasma no Fluxo.
 *  · BUG 4 + MELHORIA 1 (LAYOUT ÚNICO): tudo que não é de cartão (comum,
 *    parcela em conta, consolidado — Fixo ou Parcelado — e itens do grupo) usa
 *    o MESMO card (renderFlowCard): título / data+detalhes / chips à esquerda;
 *    valor com Alterar/Excluir à direita, sempre nos mesmos lugares. O
 *    consolidado é o mesmo card + setinha + chip CONSOLIDADO + Saldo do mês; os
 *    filhos só ganham recuo tracejado (v13 2.B mantido: status do grupo cobre
 *    todo o agrupamento mesmo recolhido; bug 1.B mantido: expansão sem duplicar).
 *  · v67 (BUG 1): cabeçalho do dia em LINHAS EMPILHADAS — saldo Previsto /
 *    Efetivado em linha própria (nunca mais dividem a mesma linha).
 *  · v67 (BUG 2): o esqueleto das linhas virou o COMPONENTE LancamentoRow
 *    (src/components/LancamentoRow.tsx) — lançamentos, parcelas, grupos,
 *    faturas e os cards de Orçamento/Poupança usam O MESMO layout.
 *  · v67 (BUG 3): o saldo do cabeçalho dos cards Orçamento/Poupança NUNCA
 *    desaparece — sem dados mostra R$ 0,00.
 *  · v67 (MELHORIA 3): os atalhos Parcelamentos/Recorrências saíram daqui —
 *    dados e lógica intactos; lançamentos seguem na lista do mês.
 *  · v68 (BUGS 1–3): a linha de "Orçamentos" do cabeçalho do dia SAIU (nunca mais bloco
 *    separado). O que o usuário pediu:
 *     · expandir ORÇAMENTO mostra "Orçado • Previsto • Gasto" (limite, previsto
 *       = pendentes, gasto = já efetivados);
 *     · expandir POUPANÇA mostra o PLANO CADASTRADO: nome, modalidade, valor,
 *       guardado/falta;
 *     · o "Saldo do dia Previsto/Efetivado" incorpora os ajustes de Orçamento
 *       e Poupança. No último lançamento do mês, o previsto aplica a hierarquia:
 *       Orçamento → Programação de Compras → Poupança Mensal → Fechamento.
 *       Os cálculos são MEMOIZADOS (useMemo) — recalculam só quando mudam
 *       dados/mês, nunca a cada digitação.
 *  · v69 (BUGS Poupança):
 *     · o cabeçalho do card MOSTRA O PLANO — subtitle conta os planos
 *       cadastrados (não só as entradas do mês) e o valor é o PROGRAMADO
 *       (previsões + estimativa do Fechamento do Mês — o saldo que sobraria
 *       no fim do mês), nunca mais "R$ 0,00" com plano ativo;
 *     · v90 — card da Poupança ficou ENXUTO: por plano só nome +
 *       "Guardado X de Y" + barra; nada de linhas repetindo "Programado /
 *       Falta / Já transferido" (eram repetição do próprio cabeçalho),
 *       nem modalidade, nem últimas 5 transferências;
 *     · "Orçado • Previsto • Gasto" TUDO NA MESMA LINHA com porcentagem por
 *       movimento, sempre número redondo sem decimal (ex.: Orçado R$ 350,00 •
 *       Previsto R$ 250,00 (71%) • Gasto R$ 100,00 (29%));
 *     · no fechamento do mês, a sobra após Orçamento, Programação de Compras
 *       e Poupança Mensal é destinada à Poupança de Fechamento.
 *  · v70 (BUGS):
 *     · PROGRAMAÇÃO DE COMPRA é um BLOCO PRÓPRIO do Fluxo (mesma visualização de
 *       Orçamento/Poupança, com fechinha para expandir) — saiu de dentro do
 *       card de Orçamento; a ORDEM no Fluxo é Orçamentos → Programação de Compra
 *       → Poupança (MELHORIA 2.1);
 *     · FECHAMENTO MENSAL RECALCULA NA HORA — qualquer alteração de data,
 *       valor, lançamento ou transferência refaz a estimativa (nada travado);
 *     · nos meses regidos pelo "Fechamento do mês", o saldo carregado dos
 *       meses anteriores foi RETIDO para a poupança; o previsto começa zerado
 *       no dia 1, e o fim do mês segue a hierarquia de abatimentos.
 *  · v97 (Programação de Compra — CARD):
 *     · as etiquetas roxas de Prioridade/Necessário/Desejo saíram do cabeçalho;
 *     · cabeçalho = valor que CABE no mês visto (`projectionMonthPlan`), nunca
 *       o total planejado;
 *     · subcards expandidos mostram "Falta R$ …" (o que ainda falta pagar do
 *       grupo) e "cabe R$ …" (quanto daquele grupo cabe naquele mês).
 *  · v17 (Programação de Compra — FONTE ÚNICA NO LIVRO-RAZÃO):
 *     · valor do cabeçalho = PLANO do mês visto (o que cabe/foi abatido na
 *       `projectionMonthPlan`), zerado em meses que não estão no plano —
 *       a previsão só vale para o mês planejado; no mês seguinte só baixa
 *       se o valor planejado exceder a disponibilidade do mês atual;
 *     · Saldo do dia abate o que ENTRA no mês visto
 *       (`projectionMonthPlan.faltaInicioCents`), não a lista inteira — o
 *       plano não se reflete automaticamente nos outros meses;
 *     · botão do card renomeado para "Cadastrar / alterar programação ›";
 *     · `getMethodology` e `getProjection` LEEM o cascade já persistido em
 *       `month_ledger_wishlist` via `MonthLedgerService.getMonthWishlistEntries`
 *       (a janela passa a ser `mês atual → mês visto`, lendo o livro
 *       encadeado mês a mês: o `closing` de um mês é a abertura do seguinte).
 *       Nada de override `saldoPrevistoAjustadoFimCents` nem do `startMonth`
 *       como "hoje do dispositivo" — o livro-razão é a fonte única.
 *  · Mantém v11–v13: Fixo/Parcelado perpetuando nos meses seguintes; saldos do
 *    dia (Previsto/Efetivado); compras no CARTÃO estritamente na fatura;
 *    duplicar (segurar 3 s).
 */

import React from 'react';
import { View, Text, Pressable, Keyboard, ScrollView, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import Animated, {
  cancelAnimation, Easing as ReanimatedEasing, runOnJS, useAnimatedScrollHandler,
  useAnimatedStyle, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Screen, Card, Button, EmptyState, FixedDot, InstallmentPill, ProgressBar, CountBadge, SlidingCollapse, SearchField, NameBalloon, useNameBalloon, useTruncatedName } from '../../src/components/ui';
import { CalendarioIcon, DinheiroIcon } from '../../src/components/CardMesMovimento';
import { Ionicons } from '../../src/components/icons';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { LancamentoRow } from '../../src/components/LancamentoRow'; // v67 (BUG 2): esqueleto ÚNICO das linhas
import { BudgetDeckCard } from '../../src/components/BudgetResumo';
import { budgetCategoryGroups } from '../../src/lib/budgetSummaryView';
import { FlowSwipeRow, type SwipeAction } from '../../src/components/FlowSwipeRow'; // v68: swipe das linhas
import { showToast } from '../../lib/toast';
import { startLoad } from '../../src/lib/perf';
import { MonthScroller, MONTH_SCROLLER_COLLAPSE_DELTA, MONTH_SCROLLER_COLLAPSE_RANGE, createSortDirStore, type SortDirStore } from '../../src/components/MonthScroller';
import {
  resumoMesInitial, resumoMesPress, resumoMesResetScroll,
  resumoMesHeight, resumoMesCap, type ResumoMesState,
} from '../../src/lib/resumoMes';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import {
  runMaintenanceOncePerDay,
  maintenanceCoveredThrough,
  markMaintenanceCovered,
} from '../../src/lib/maintenanceGuard';

// FlashList animada (Reanimated): handler de rolagem na thread
// NATIVA, igual à Fatura — o progresso do Resumo é função contínua
// da posição, sem ponte JS por evento (era o "brigando com a tela").
const AnimatedFlashList = Animated.createAnimatedComponent(FlashList) as typeof FlashList;
// Curva macia do abrir/fechar do Resumo: sai e chega devagar, sem
// o arranque do out(cubic) (vídeo 2026-12-29, "nem soft").
const RESUMO_EASING = ReanimatedEasing.bezier(0.32, 0.72, 0, 1);
import { formatBRL } from '../../src/lib/money';
import { orcadoGastoLinha } from '../../src/lib/fluxoFormat'; // v69: linha única com % por movimento | v94: sem Previsto
import { mergeDailyAdjust } from '../../src/lib/monthEndBalance';
import { diffExtrato } from '../../src/lib/extrato'; // v34: paridade extrato × balance em __DEV__
import { todaySP, monthOf, ymdToBr, dayLabelExtenso, lastDayNumberOf, normalizeYmd, wasShiftedToBusinessDay, dayInMonth, monthAdd, addDays, daysBetween, addMonths } from '../../src/lib/dates';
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
} from '../../src/lib/flowModel';
import { useAppStore } from '../../src/store/appStore';
import { SETTING_KEYS } from '../../src/services/SettingsService';
import type { BudgetMonthSummary } from '../../src/services/BudgetService';
import type { SavingsMonthOverview } from '../../src/services/SavingsService';
import type { WishlistClassView, WishlistProjection } from '../../src/services/WishlistService';
import { projectionMonthPlan } from '../../src/services/WishlistService'; // v95: plano do mês visto (card fixo + Saldo do dia)
import { ICONS } from '../../src/theme/icons';
import type { AccountRepo } from '../../src/repos/accounts';

type Filter = 'ALL' | 'INCOME' | 'EXPENSE';

interface InvoiceAgg {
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

type Entry =
  | { kind: 'tx'; date: string; tx: FlowTx }
  | { kind: 'group'; date: string; grp: GroupMonth }
  | { kind: 'invoice'; date: string; inv: InvoiceAgg }
  | { kind: 'installment'; date: string; inst: InstAgg };

/** Linhas da lista virtualizada: cabeçalho de dia, divisor "Hoje" ou lançamento. */
type FlowRow =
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

type DailyBalState = {
  efetivado: Record<string, number>;
  previsto: Record<string, number>;
  openingPrevisto?: number;
  openingEfetivado?: number;
};
type DayAdjustState = { previsto: Record<string, number>; efetivado: Record<string, number> };

/**
 * Foto completa de um mês já carregado (lista + derivados), para pintar
 * NA HORA ao voltar a um mês visitado sem tocar no banco. A chave leva
 * o dataVersion: qualquer gravação (bump) invalida a foto, então número
 * velho nunca volta. Voltar o foco à tela revalida em segundo plano.
 */
interface FluxoSnapshot {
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

const fluxoSnapshotCache = new Map<string, FluxoSnapshot>();
const EMPTY_FLUXO_SNAPSHOT: FluxoSnapshot = {
  txs: [], invoicesDue: [], accountInst: [], groupMonths: {}, childrenMap: {},
  dailyBal: { efetivado: {}, previsto: {} }, monthLedgerRow: null,
  budgetSum: null, savingsSum: null, budAdj: null, savAdj: null,
  wishProjection: null, wishClasses: [],
  showDaily: false, budgetsOn: false, savingsOn: false, wishlistOn: false, planningFirstMonth: null,
  lastActivityDate: null, swipeHintSeen: true, focusTick: 0,
};
/** Linha memoizada de verdade: só redesenha quando a entrada muda ou o
 *  estado visual (expansão/busca/filtro) muda — redesenho alheio da tela
 *  (Resumo, teclado, Calculando) não repinta os cards visíveis. */
const entryNode = (e: Entry): unknown =>
  e.kind === 'tx' ? e.tx : e.kind === 'group' ? e.grp : e.kind === 'invoice' ? e.inv : e.inst;
const FlowEntryRow = React.memo(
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
const FlowDayRow = React.memo(function FlowDayRow(props: {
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
const flowKeyExtractor = (row: FlowRow) => row.key;
const flowItemType = (row: FlowRow) =>
  row.kind === 'entry' ? `entry:${row.entry.kind}:${row.last ? 'last' : 'mid'}`
  : row.kind === 'groupExpanded' || row.kind === 'invoiceExpanded' ? `${row.kind}:${row.last ? 'last' : 'mid'}`
  : row.kind;
const flowDayCardStyle = {
  marginTop: 12, paddingTop: 10, paddingBottom: 9, paddingLeft: 12, paddingRight: 12,
  backgroundColor: '#FFFFFF', borderLeftWidth: 1.5, borderRightWidth: 1.5,
  borderTopWidth: 1.5, borderBottomWidth: 1,
  borderLeftColor: '#CBD5E1', borderRightColor: '#CBD5E1',
  borderTopColor: '#CBD5E1', borderBottomColor: '#EDF1F5',
  borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' as const,
};
const flowListStyle = { flex: 1, overflow: 'hidden' as const };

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
function invertDayBlocks(rows: FlowRow[]): FlowRow[] {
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
const FlowList = React.memo(function FlowList(props: {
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
const flowDayTextStyle = { fontSize: 14.5, lineHeight: 17, letterSpacing: -0.2 };
const flowPillTextStyle = { fontSize: 11.5, lineHeight: 14 };
const flowPrevNegStyle = { backgroundColor: '#E11D48' };
const flowPrevPosStyle = { backgroundColor: '#F5C518' };
const flowEfetStyle = { backgroundColor: '#64748B' };
const FLUXO_CACHE_MAX = 24;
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
function foldSearch(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Todos os termos precisam casar em algum texto OU em algum valor.
 *  Assim "91,11", "91" e "mercado 91" funcionam. */
type SearchTokens = Array<{ text: string; digits: string; isText: boolean }>;
function searchTokens(q: string): SearchTokens {
  return foldSearch(q).trim().split(/\s+/).filter(Boolean).map((tok) => ({
    text: tok,
    digits: tok.replace(/\D/g, ''),
    isText: /[a-z]/.test(tok),
  }));
}
/** Texto+valor já dobrados (sem acento/caixa, dígitos do valor):
 *  pré-dobra UMA vez por foto do mês — a tecla da busca só faz
 *  includes, sem normalize/regex em todos os textos de novo. */
interface FoldedSearch { hay: string; digits: string }
function foldForSearch(texts: Array<string | null | undefined>, amounts: number[]): FoldedSearch {
  return {
    hay: texts.filter((t): t is string => !!t).map(foldSearch).join(' '),
    // Dígitos do valor sem Intl: centavos com 2 casas = mesmos dígitos
    // de formatBRL (ex.: 9111 -> "9111", 5 -> "005" de "R$ 0,05").
    digits: amounts.map((a) => String(Math.abs(a)).padStart(3, '0')).join(' '),
  };
}
function matchesFolded(tokens: SearchTokens, f: FoldedSearch): boolean {
  return tokens.every((tok) => (tok.isText ? f.hay.includes(tok.text) : f.digits.includes(tok.digits)));
}
const foldTx = (tx: FlowTx): FoldedSearch => foldForSearch(
  [tx.description, tx.category_name, tx.account_name, tx.card_name, tx.transfer_account_name],
  [tx.amount_cents]
);
const foldInst = (inst: InstAgg): FoldedSearch =>
  foldForSearch([inst.description, inst.accountName], [inst.amountCents]);

function isTxSettled(tx: FlowTx): boolean {
  return (
    tx.status === 'CONFIRMED' &&
    (tx.type === 'TRANSFER' ||
      ((tx.type === 'INCOME' || tx.type === 'EXPENSE') && tx.kind === 'SIMPLE' && !tx.card_id))
  );
}

const FlowSymbol = React.memo(function FlowSymbol({ kind, settled, overdue, fused }: { kind: 'fixed' | 'cash' | 'group' | 'invoice'; settled?: boolean; overdue?: boolean; fused?: boolean }) {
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
const InvoiceItemName = React.memo(function InvoiceItemName({ description, paid, onShowFullName, onHideFullName }: {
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
const GROUP_PAGE_SIZE = 5;
/** Carta aberta recolhe sozinha em 2,5s parado (Tiago, 2026-12-24:
 *  depois de testar 1,5s, "talvez dois segundos e meio melhor");
 *  tocar dentro dela segura o tempo enquanto o dedo está pousado e
 *  renova ao soltar. A animação de encolher continua 280ms — 2,5s
 *  é a espera, não o movimento. */
const CARTA_IDLE_MS = 2500;
/** Memoizado por conteúdo: flowRows remonta o array de itens a cada
 *  tecla/expansão alheia, mas filho é o mesmo objeto — carta aberta
 *  não repinta os 5-10 filhos por redesenho da tela. */
const PagedChildrenCard = React.memo(function PagedChildrenCard({ cardId, items, settled, paginate, closing, onCloseDone, onHold, onRenew, pageWidth, itemHeight = 52, emptyText, footerAction, childKey, renderChild }: {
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
function useMountedWhileClosing(open: boolean): boolean {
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
const WISH_CLASS_ICONS: Record<string, string> = {
  PRIORIDADE: '⭐',
  NECESSARIO: '🧺',
  DESEJO: '🎁',
};

const WishlistResumoCard = React.memo(function WishlistResumoCard({
  wishClasses, wishMonthPlan, month, open, classOpen,
  onToggle, onToggleClass, onConfigure,
}: {
  wishClasses: WishlistClassView[];
  wishMonthPlan: ReturnType<typeof projectionMonthPlan>;
  month: string;
  open: boolean;
  classOpen: Record<string, boolean>;
  onToggle: () => void;
  onToggleClass: (cls: string) => void;
  onConfigure: () => void;
}) {
  // Itens visíveis por classificação, estáveis: filter novo a cada
  // desenho furava o memo da linha da classificação. v38: item 100%
  // reservado some do card nos meses seguintes ao da última reserva.
  const visByClass = React.useMemo(() => {
    const m = new Map<string, WishlistClassView['items']>();
    for (const c of wishClasses) {
      m.set(c.cls, c.items.filter(
        (it) => !(it.pronto && it.lastReserveMonth && it.lastReserveMonth < month)
      ));
    }
    return m;
  }, [wishClasses, month]);
  const visItems = wishClasses.flatMap((c) => visByClass.get(c.cls) ?? []);
  const totalItens = visItems.length;
  const totalCents = visItems.reduce((a, it) => a + it.target_cents, 0);
  const reservedCents = visItems.reduce((a, it) => a + it.reserved_cents, 0);
  const pct = totalCents > 0 ? Math.round((reservedCents / totalCents) * 100) : 0;
  const mounted = useMountedWhileClosing(open);
  return (
    <View className="gap-1.5">
      <Pressable
        onPress={totalItens === 0 ? onConfigure : onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={totalItens === 0
          ? 'Programação de Compra, nenhum item cadastrado. Cadastrar'
          : `Programação de Compra, ${totalItens} ${totalItens === 1 ? 'item' : 'itens'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
      >
        <View
          className="rounded-3xl"
          style={{ backgroundColor: '#92400E', paddingHorizontal: 16, paddingVertical: 14 }}
        >
          <View className="flex-row items-center" style={{ gap: 7 }}>
            <CalendarioIcon />
            <Text
              className="font-extrabold text-white flex-1"
              style={{ fontSize: 14 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              Programação de Compra
            </Text>
            <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: '#FEF3C7' }}>
              <Text className="font-extrabold" style={{ fontSize: 11, color: '#92400E' }}>
                {totalItens} {totalItens === 1 ? 'item' : 'itens'}
              </Text>
            </View>
          </View>
          {totalItens === 0 ? (
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5, marginTop: 8 }}>
              Nenhum item cadastrado
            </Text>
          ) : (
            <Text
              style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.88)', marginTop: 8 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              <Text className="font-extrabold">Total</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(totalCents)}</Text>
              {' · '}
              <Text className="font-extrabold">Reservado</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(reservedCents)}</Text>
            </Text>
          )}
          <ProgressBar
            pct={pct}
            kind="meta"
            onColor
            leftLabel={`${pct}% reservado`}
            rightLabel={`${Math.max(0, 100 - pct)}% faltando`}
            className="mt-2"
          />
          <View className="flex-row items-end justify-between" style={{ marginTop: 6 }}>
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5 }}>Cabe neste mês</Text>
            <Text className="font-extrabold text-white tabular-nums" style={{ fontSize: 18 }}>
              {formatBRL(wishMonthPlan.planoCents)}
            </Text>
          </View>
        </View>
      </Pressable>
      {mounted ? (
        <View className="gap-1.5">
          {wishClasses.map((cOrig) => {
            const items = visByClass.get(cOrig.cls) ?? [];
            if (items.length === 0) return null;
            const faltaGrupoCents = items.reduce((a, it) => a + it.faltaCents, 0);
            const cabeCents = wishMonthPlan.classes.find((x) => x.cls === cOrig.cls)?.abatidoCents ?? 0;
            return (
              <WishlistClassRow
                key={cOrig.cls}
                cls={cOrig.cls}
                label={cOrig.label}
                items={items}
                faltaGrupoCents={faltaGrupoCents}
                cabeCents={cabeCents}
                open={!!classOpen[cOrig.cls]}
                onToggleClass={onToggleClass}
              />
            );
          })}
          <Button label="Cadastrar / alterar programação ›" variant="primary" bg="bg-[#064E3B]" onPress={onConfigure} />
        </View>
      ) : null}
    </View>
  );
});

/** Classificação da Programação memoizada: abrir uma não repinta as outras. */
const WishlistClassRow = React.memo(function WishlistClassRow({
  cls, label, items, faltaGrupoCents, cabeCents, open, onToggleClass,
}: {
  cls: string;
  label: string;
  items: WishlistClassView['items'];
  faltaGrupoCents: number;
  cabeCents: number;
  open: boolean;
  onToggleClass: (cls: string) => void;
}) {
  const handleToggle = React.useCallback(() => onToggleClass(cls), [onToggleClass, cls]);
  const totalCents = items.reduce((a, it) => a + it.target_cents, 0);
  const reservedCents = items.reduce((a, it) => a + it.reserved_cents, 0);
  const pct = totalCents > 0 ? Math.round((reservedCents / totalCents) * 100) : 0;
  return (
    <View
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <Pressable
        onPress={handleToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}, ${items.length} ${items.length === 1 ? 'item' : 'itens'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      >
        <View className="flex-row items-center" style={{ gap: 11 }}>
          <View
            className="items-center justify-center rounded-2xl"
            style={{ width: 42, height: 42, backgroundColor: '#FEF3C7' }}
          >
            <Text style={{ fontSize: 20 }}>{WISH_CLASS_ICONS[cls] ?? '⭐'}</Text>
            <CountBadge count={items.length} variant="tile" />
          </View>
          <View className="flex-1">
            <Text className="font-extrabold text-slate-900" style={{ fontSize: 15 }} numberOfLines={1}>
              {label}
            </Text>
            <Text className="text-xs text-slate-500" style={{ marginTop: 2 }} numberOfLines={1}>
              Falta{' '}
              <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(faltaGrupoCents)}</Text>
              {cabeCents > 0 ? (
                <>
                  {' · cabe '}
                  <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(cabeCents)}</Text>
                  {' neste mês'}
                </>
              ) : ' · não cabe neste mês'}
            </Text>
          </View>
        </View>
        <ProgressBar pct={pct} kind="meta" leftWord="reservado" className="mt-2" />
      </Pressable>
      <SlidingCollapse open={open} contentStyle={{ paddingTop: 10 }}>
        <View className="gap-2">
          {items.map((it) => (
            <View key={it.id} className="gap-0.5">
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-xs font-bold text-slate-700 flex-1" numberOfLines={1}>
                  {it.description}{it.pronto ? ' · ✓ Pronto para comprar' : ''}
                </Text>
                <Text className="text-xs font-extrabold text-slate-800 tabular-nums">{formatBRL(it.target_cents)}</Text>
              </View>
              <Text className="text-xs text-slate-500">
                reservado{' '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(it.reserved_cents)}</Text>
                {' · falta '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(it.faltaCents)}</Text>
              </Text>
              <ProgressBar pct={it.pct} kind="meta" leftWord="reservado" />
            </View>
          ))}
        </View>
      </SlidingCollapse>
    </View>
  );
});

/** Poupança no Resumo (repaginada aprovada em print
 *  2026-12-29): card verde-azulado com programado, guardado,
 *  barra e falta guardar; tocar expande deslizando Mensal e
 *  Fechamento em mini-cards e recolhe em 2,5s pelo mecanismo
 *  do Resumo (um aberto por vez). Vazio, tocar cadastra.
 *  Dados do mesmo savingsSum; efetivar fechamento intacto. */
const SAVINGS_GROUP_ICONS: Record<string, string> = {
  MONTHLY: '🗓️',
  CLOSING: '🌙',
};

const SavingsGroupRow = React.memo(function SavingsGroupRow({
  mode, label, plans, subtitle, pct, open, onToggle,
}: {
  mode: string;
  label: string;
  plans: SavingsMonthOverview['plans'];
  subtitle: React.ReactNode;
  pct: number;
  open: boolean;
  onToggle: (mode: string) => void;
}) {
  const handleToggle = React.useCallback(() => onToggle(mode), [onToggle, mode]);
  return (
    <View
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <Pressable
        onPress={handleToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}, ${plans.length} ${plans.length === 1 ? 'plano' : 'planos'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      >
        <View className="flex-row items-center" style={{ gap: 11 }}>
          <View
            className="items-center justify-center rounded-2xl"
            style={{ width: 42, height: 42, backgroundColor: '#CCFBF1' }}
          >
            <Text style={{ fontSize: 20 }}>{SAVINGS_GROUP_ICONS[mode] ?? '🐷'}</Text>
            <CountBadge count={plans.length} variant="tile" />
          </View>
          <View className="flex-1">
            <Text className="font-extrabold text-slate-900" style={{ fontSize: 15 }} numberOfLines={1}>
              {label}
            </Text>
            <Text className="text-xs text-slate-500" style={{ marginTop: 2 }} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
        </View>
        <ProgressBar pct={pct} kind="meta" leftWord="guardado" className="mt-2" />
      </Pressable>
      <SlidingCollapse open={open} contentStyle={{ paddingTop: 10 }}>
        <View className="gap-2">
          {plans.map((p) => (
            <View key={p.planId} className="gap-0.5">
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-xs font-bold text-slate-700 flex-1" numberOfLines={1}>
                  {p.modalityLabel} · {p.name}
                </Text>
                <Text className="text-xs font-extrabold text-slate-800 tabular-nums">
                  {formatBRL(p.amountCents ?? p.guardadoCents + p.faltaCents)}
                </Text>
              </View>
              <Text className="text-xs text-slate-500">
                guardado{' '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(p.guardadoCents)}</Text>
                {' · falta '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(p.faltaCents)}</Text>
              </Text>
            </View>
          ))}
        </View>
      </SlidingCollapse>
    </View>
  );
});

const SavingsResumoCard = React.memo(function SavingsResumoCard({
  savingsSum, open, efetivando, onToggle, onEfetivar, onConfigure,
}: {
  savingsSum: SavingsMonthOverview | null;
  open: boolean;
  efetivando: boolean;
  onToggle: () => void;
  onEfetivar: () => void;
  onConfigure: () => void;
}) {
  const mounted = useMountedWhileClosing(open);
  // Grupo aberto dentro do card (Mensal/Fechamento): estado
  // local, o abrir/recolher do Resumo não muda.
  const [groupOpen, setGroupOpen] = React.useState<string | null>(null);
  const toggleGroup = React.useCallback(
    (mode: string) => setGroupOpen((cur) => (cur === mode ? null : mode)),
    []
  );
  const plans = savingsSum?.plans ?? [];
  const totalPlanos = plans.length;
  const programado = savingsSum?.programadoCents ?? 0;
  const guardado = savingsSum?.effectedCents ?? 0;
  const pct = programado > 0 ? Math.round((guardado / programado) * 100) : 0;
  const monthlyPlans = plans.filter((p) => p.mode === 'MONTHLY');
  const closingPlans = plans.filter((p) => p.mode === 'CLOSING');
  const groupPct = (list: SavingsMonthOverview['plans']) => {
    const g = list.reduce((a, p) => a + p.guardadoCents, 0);
    const f = list.reduce((a, p) => a + p.faltaCents, 0);
    return g + f > 0 ? Math.round((g / (g + f)) * 100) : 0;
  };
  return (
    <View className="gap-1.5">
      <Pressable
        onPress={totalPlanos === 0 ? onConfigure : onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={totalPlanos === 0
          ? 'Poupança, nenhum plano de poupança. Cadastrar'
          : `Poupança, ${totalPlanos} ${totalPlanos === 1 ? 'plano' : 'planos'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
      >
        <View
          className="rounded-3xl"
          style={{ backgroundColor: '#0F766E', paddingHorizontal: 16, paddingVertical: 14 }}
        >
          <View className="flex-row items-center" style={{ gap: 7 }}>
            <DinheiroIcon />
            <Text
              className="font-extrabold text-white flex-1"
              style={{ fontSize: 14 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              Poupança
            </Text>
            <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: '#CCFBF1' }}>
              <Text className="font-extrabold" style={{ fontSize: 11, color: '#0F766E' }}>
                {totalPlanos} {totalPlanos === 1 ? 'plano' : 'planos'}
              </Text>
            </View>
          </View>
          {totalPlanos === 0 ? (
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5, marginTop: 8 }}>
              Nenhum plano de poupança
            </Text>
          ) : (
            <Text
              style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.88)', marginTop: 8 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              <Text className="font-extrabold">Programado</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(programado)}</Text>
              {' · '}
              <Text className="font-extrabold">Guardado</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(guardado)}</Text>
            </Text>
          )}
          <ProgressBar
            pct={pct}
            kind="meta"
            onColor
            leftLabel={`${pct}% guardado`}
            rightLabel={`${Math.max(0, 100 - pct)}% faltando`}
            className="mt-2"
          />
          <View className="flex-row items-end justify-between" style={{ marginTop: 6 }}>
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5 }}>Falta guardar</Text>
            <Text className="font-extrabold text-white tabular-nums" style={{ fontSize: 18 }}>
              {formatBRL(savingsSum?.remainingCents ?? 0)}
            </Text>
          </View>
        </View>
      </Pressable>
      {mounted ? (
        totalPlanos > 0 ? (
          <View className="gap-1.5">
            {monthlyPlans.length > 0 ? (
              <SavingsGroupRow
                mode="MONTHLY"
                label="Mensal"
                plans={monthlyPlans}
                pct={groupPct(monthlyPlans)}
                open={groupOpen === 'MONTHLY'}
                onToggle={toggleGroup}
                subtitle={(
                  <>
                    <Text className="font-extrabold text-slate-700 tabular-nums">
                      {formatBRL(monthlyPlans.reduce((a, p) => a + (p.amountCents ?? 0), 0))}
                    </Text>
                    {monthlyPlans.every((p) => p.faltaCents === 0 && p.guardadoCents > 0)
                      ? ' · guardado neste mês ✓'
                      : ` · falta ${formatBRL(monthlyPlans.reduce((a, p) => a + p.faltaCents, 0))}`}
                  </>
                )}
              />
            ) : null}
            {closingPlans.length > 0 ? (
              <SavingsGroupRow
                mode="CLOSING"
                label="Fechamento de mês"
                plans={closingPlans}
                pct={groupPct(closingPlans)}
                open={groupOpen === 'CLOSING'}
                onToggle={toggleGroup}
                subtitle={(
                  <>
                    {'Estimativa '}
                    <Text className="font-extrabold text-slate-700 tabular-nums">
                      {formatBRL(savingsSum?.closingSuggestion?.amountCents ?? 0)}
                    </Text>
                    {' · você efetiva quando quiser'}
                  </>
                )}
              />
            ) : null}
            {(savingsSum?.closingSuggestion && savingsSum.closingSuggestion.amountCents > 0) ||
            savingsSum?.entries.some((e) => e.kind === 'CLOSING' && !e.effected) ? (
              <Button
                label={efetivando ? 'Efetivando…' : 'Efetivar fechamento'}
                variant="primary"
                onPress={onEfetivar}
                loading={efetivando}
              />
            ) : null}
            <Button label="Cadastrar / alterar poupança ›" variant="primary" bg="bg-[#064E3B]" onPress={onConfigure} />
          </View>
        ) : (
          <View className="gap-1.5">
            <Text className="text-xs text-center text-emerald-900/70 py-1">Nenhum plano de poupança — cadastre em Ações rápidas › Poupança.</Text>
            <Button label="Cadastrar / alterar poupança ›" variant="primary" bg="bg-[#064E3B]" onPress={onConfigure} />
          </View>
        )
      ) : null}
    </View>
  );
});

export default function FluxoScreen() {
  const services = useServices(); // sem useFocusEffect dobrado só para pegar services
  const bump = useAppStore((s) => s.bump);
  const dataVersion = useAppStore((s) => s.dataVersion); // v49 — GARANTIA: qualquer alteração chama bump() -> dataVersion++ -> cache invalidado
  // v129 — abre no mês passado no endereço, quando houver (volta do
  // Alterar); sem mês, abre no mês de hoje, como sempre.
  const params = useLocalSearchParams<{ month?: string }>();
  const [month, setMonth] = React.useState(() => {
    const m = params.month ? String(params.month) : '';
    return /^\d{4}-\d{2}$/.test(m) ? m : monthOf(todaySP());
  });
  React.useEffect(() => {
    const m = params.month ? String(params.month) : '';
    if (/^\d{4}-\d{2}$/.test(m)) setMonth(m);
  }, [params.month]);
  // `month` é o mês do carrossel (muda no toque) e `loadMonth` acompanha
  // na hora, sem assentamento: a carga começa já e a substituída
  // abandona em isCurrent() (fila latest-only descarta a pendente).
  const [loadMonth, setLoadMonth] = React.useState(month);
  // Mês do carrossel em ref síncrono: a carga em andamento confere
  // contra ELE, não só contra a próxima carga. Antes, clicar adiante
  // durante a carga não cancelava nada — `isCurrent` só caía quando a
  // carga seguinte começava (após o assentamento), e os estágios
  // pesados do mês já abandonado rodavam inteiros na ponte do banco.
  const monthRef = React.useRef(month);
  monthRef.current = month;
  // Página pintada (buffer): lista/resumo/render pertencem a ELA, não
  // ao mês do carrossel. Clicar na seta não recomputa dias/linhas nem
  // redesenha a FlashList — só o carrossel anda; a página troca de
  // uma vez quando o destino carrega (ou vem do cache).
  // ESTADO ÚNICO da página: lista, saldo, livro e cards do mês moram num
  // objeto só e trocam num desenho só (paintSnapshot) — nada de pintar
  // em etapas redesenhando a tela inteira a cada estágio.
  const [page, setPage] = React.useState<{ month: string | null; snap: FluxoSnapshot }>({
    month: null,
    snap: EMPTY_FLUXO_SNAPSHOT,
  });
  const paintedMonth = page.month;
  const {
    txs, invoicesDue, accountInst, dailyBal, lastActivityDate, monthLedgerRow,
    showDaily, childrenMap, groupMonths, budgetsOn, savingsOn, wishlistOn,
    wishProjection, wishClasses, budgetSum, savingsSum, budAdj,
    savAdj, swipeHintSeen, planningFirstMonth,
  } = page.snap;
  const loading = paintedMonth !== month;
  const [loadPending, setLoadPending] = React.useState(true);
  const [showCalculando, setShowCalculando] = React.useState(false);
  // "Calculando…" SÓ em caso extremo (Tiago, 2026-12-20: a 250 ms
  // aparecia toda hora): troca normal de mês nunca mostra o aviso;
  // ele só surge se a carga passar de 1,5 s desde o último toque.
  React.useEffect(() => {
    if (!loadPending) { setShowCalculando(false); return; }
    const t = setTimeout(() => setShowCalculando(true), 1500);
    return () => clearTimeout(t);
  }, [loadPending, month]);
  const [filter, setFilter] = React.useState<Filter>('ALL');
  // Ordenar dias só por data (print aprovado 2026-12-25): botão
  // "⇅ Data" dentro do seletor, toque inverte na hora. Store
  // isolado: só a lista repinta, a tela não. Trocar de mês não
  // reseta — a ordem escolhida segue até inverter de novo.
  const [sortStore] = React.useState(createSortDirStore);
  const toggleSortDir = React.useCallback(() => sortStore.toggle(), [sortStore]);
  // Carrossel para no PRIMEIRO mês com dado (Tiago, 2026-12-23:
  // nem solto para trás, nem parado em junho/2025, que não era
  // o último dado antigo). A consulta NÃO pode falhar em
  // silêncio — era assim que a barra ficava no fallback de 18
  // meses: tenta de novo até o limite chegar.
  const [minMonth, setMinMonth] = React.useState<string | undefined>(undefined);
  React.useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const buscar = (tentativa: number) => {
      void services.monthLedger.firstFlowMonth().then((m) => {
        if (!alive) return;
        setMinMonth((cur) => (cur === m ? cur : m));
        setMonth((cur) => (cur < m ? m : cur));
      }).catch(() => {
        if (alive && tentativa < 5) timer = setTimeout(() => buscar(tentativa + 1), 800);
      });
    };
    buscar(0);
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [services, dataVersion]);
  // v51: filtros (Tudo/Entradas/Saídas) saíram da tela e moraram no menu ⋮ do cabeçalho
  const [filterOpen, setFilterOpen] = React.useState(false);
  // v11: saldos por dia nas DUAS visões (Previsto / Efetivado) — contas "SIM"
  // v17: linha do livro-razão do mês (Persistida em SQLite, encadeada).
  // Quando presente, é a fonte da verdade do saldo do dia Previsto/Efetivado
  // E da cascata da Programação de Compra (lida via
  // `MonthLedgerService.getMonthWishlistEntries` — não passa mais o
  // `saldoPrevistoAjustadoFimCents` para a tela).
  // v7.1: grupos consolidados
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  // v12 (bug A): o consolidado por mês — cabeçalho + ocorrências/parcelas do mês
  // v9: expansor das faturas de cartão
  const [expandedInv, setExpandedInv] = React.useState<Record<string, boolean>>({});
  // Recolhendo devagar (vídeo 2026-12-24): a carta continua montada
  // encolhendo em 280ms; expanded só cai no fim da animação.
  const [closing, setClosing] = React.useState<Record<string, boolean>>({});
  const [closingInv, setClosingInv] = React.useState<Record<string, boolean>>({});
  // Espelhos síncronos para o toque saber se está abrindo ou recolhendo
  // sem depender do desenho anterior da linha memoizada.
  const expandedRef = React.useRef(expanded);
  expandedRef.current = expanded;
  const expandedInvRef = React.useRef(expandedInv);
  expandedInvRef.current = expandedInv;
  const closingInvRef = React.useRef(closingInv);
  closingInvRef.current = closingInv;
  // Balão do nome completo: fonte única em ui.tsx (rodada 7) —
  // desenhado por cima da lista inteira, some em 1,2 s; recolher
  // suprime o título por 1,5 s (suppressNameBalloon, vídeo
  // 2026-12-21). listWrapRef é o recipiente da lista.
  const {
    wrapRef: listWrapRef, balloon: nameBalloon,
    showNameBalloon, hideNameBalloon, suppressNameBalloon,
  } = useNameBalloon();
  // Expansão é estado visual POR LINHA (open no FlowRow + filhos como
  // linhas próprias): o data muda de verdade e só o tocado repinta.
  /** Último mês carregado — a expansão só é limpa quando o MÊS muda. */
  const mesExpandidoRef = React.useRef(month);
  // focusTick só anda na virada de dia (ver useFocusEffect abaixo):
  // voltar o foco sem dado mudar não recarrega nada.
  const [focusTick, setFocusTick] = React.useState(0);
  // v42 — ORÇAMENTOS e POUPANÇA (flags de Ajustes; cards recolhidos/expandíveis)
  // v70 (BUG 1.1) — PROGRAMAÇÃO DE COMPRA: bloco PRÓPRIO no Fluxo (mesma visualização
  // de Orçamento/Poupança, com fechinha) — saiu de dentro do card de Orçamento.
  const [wishOpen, setWishOpen] = React.useState(false);
  const [wishClassOpen, setWishClassOpen] = React.useState<Record<string, boolean>>({});
  // v68: ajustes DIÁRIOS do saldo do dia vindos de Orçamento/Poupança (null = módulo desligado)
  const [resumoOpen, setResumoOpen] = React.useState(false);
  // Reserva da lista é CONSTANTE na altura aberta (vídeo
  // 2026-12-29, piscada): trocar o paddingTop da FlashList no fim
  // de abrir/fechar fazia ela reciclar as células e o branco de
  // baixo preenchia depois. Fechado, quem sobe a lista é o
  // deslocamento permanente (resumoListStyle); o padding nunca
  // troca, nenhuma célula recicla.
  const [resumoRecolhido, setResumoRecolhido] = React.useState(false);
  const [savingsOpen, setSavingsOpen] = React.useState(false);
  // Opção C (aprovada 2026-12-18): Orçamento/Programação/Poupança em
  // cartões de lado dentro do card do Resumo — página atual do
  // carrossel + altura natural medida de cada página (a maior manda
  // na altura da área; abrir nunca depende da medição).
  const [resumoPage, setResumoPage] = React.useState(0);
  const [resumoPageH, setResumoPageH] = React.useState<Record<string, number>>({});
  // Páginas do Resumo já visitadas (atual ± vizinha): módulo longe
  // nem constrói nem monta até ser vizinho — antes os 3 cards
  // montavam de uma vez ao abrir (auditoria 2026-12-22). Visitada
  // fica montada: salto por pictograma não pisca página em branco.
  const resumoMountedRef = React.useRef<Set<string>>(new Set());
  // Troca de módulo sem piscar (vídeo 2026-12-22, opção A): a
  // altura da área dos módulos MORFA na thread de UI (shared
  // value) e a lista DESCE JUNTO pelo mesmo deslocamento
  // (transform, sem layout) — a linha do dia acompanha o fundo
  // do card, nunca fica tampada. No fim da morfose a reserva
  // (padding) assume a altura nova e o deslocamento zera no
  // mesmo commit: sem salto. Antes a reserva mudava no fim com
  // compensação de posição: lançamentos parados e o card
  // crescendo por cima da linha do dia (cobre/descobre = piscar).
  const resumoPagerHAnim = useSharedValue(76);
  const [resumoReservaH, setResumoReservaH] = React.useState(76);
  // Altura medida do módulo único no overlay (reserva da lista).
  const [singleResumoH, setSingleResumoH] = React.useState(0);
  const resumoPagerRef = React.useRef<ScrollViewInstance | null>(null);
  // Autoridade única da seleção na troca por toque: o pictograma
  // grava a página-alvo aqui e o onScroll do carrossel NÃO
  // escreve em resumoPage enquanto desliza para o alvo (antes
  // escrevia a página antiga no começo do deslize: ícone novo →
  // antigo → novo). Arrastar na mão cancela o alvo e devolve o
  // controle ao onScroll.
  const resumoPageTargetRef = React.useRef<number | null>(null);
  const resumoPageTargetTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumoWasOpenRef = React.useRef(false);
  // Estado do Resumo num ref (fonte única, síncrono — toque rápido
  // repetido não lê estado velho) + progresso no shared value para
  // altura/opacidade na thread de UI. Ver src/lib/resumoMes.ts:
  // abrir pelo toque NÃO depende de medição de altura nem da
  // posição da lista (duas tentativas anteriores falharam nisso).
  const resumoStateRef = React.useRef<ResumoMesState>(resumoMesInitial());
  const resumoProgress = useSharedValue(0);
  // Metamorfose igual à Fatura (2026-12-18, "fica brigando com a
  // tela; o cartão de crédito é bem fluido"): progresso calculado
  // na thread NATIVA a partir da posição da lista, 1px de altura
  // por 1px rolado. Antes o progresso vinha do onScroll JS
  // (throttle 16ms, thread ocupada pintando linhas) e o card
  // vivia NO FLUXO acima da lista: cada px recolhido mudava o
  // tamanho da FlashList, que se reancorava e devolvia evento de
  // rolagem — realimentação brigando com o dedo, com fantasma do
  // conteúdo desvanecendo sobre a lista. Agora o card é um
  // container absoluto sobre a lista (fundo sólido), a reserva da
  // lista é FIXA durante a rolagem e nada muda de geometria.
  const resumoScrollY = useSharedValue(0);
  const resumoAnchorY = useSharedValue(-1);
  const resumoOpenSV = useSharedValue(0);
  const resumoIgnoreSV = useSharedValue(1);
  const resumoRecolhidoSV = useSharedValue(0);
  // Autorrecolhimento do Resumo (Tiago, 2026-12-28): expandido e
  // parado 2,5s, recolhe DESLIZANDO — o Orçamento mora aqui dentro
  // e era o expandido que não recolhia sozinho no Fluxo. Fechar na
  // mão usa o mesmo deslize (antes desmontava de uma vez).
  // Coreografia (vídeo 2026-12-29, "muito feio a expansão e
  // retração"): abrir era instantâneo — caixa bege vazia em altura
  // cheia cobrindo a lista e o card surgindo depois; fechar
  // encolhia POR CIMA, revelando os itens escondidos atrás. Agora
  // uma animação só (0 fechado → 1 aberto) manda na altura dos
  // módulos E no deslocamento da lista no mesmo quadro: abrir
  // empurra a lista para baixo, fechar puxa para cima, conteúdo
  // recortado deslizando — nunca sobrepondo, sem compensação de
  // rolagem no fim (a reserva assume/cai no mesmo commit em que
  // o deslocamento zera).
  const resumoClosingRef = React.useRef(false);
  const resumoAnimandoSV = useSharedValue(0);
  const resumoAnimSV = useSharedValue(0);
  // Empurrão extra ao expandir do recolhido pela rolagem: a lista
  // desce junto e, no fim, a rolagem absorve o empurrão.
  const resumoPushSV = useSharedValue(0);
  const resumoIdleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumoIdleArmAtRef = React.useRef(0);
  const armResumoIdleRef = React.useRef<(() => void) | null>(null);
  // Dedo pousado (lista ou dentro do Resumo) segura o timer:
  // fechar embaixo do dedo era a briga com a tela do vídeo.
  const resumoTouchHoldRef = React.useRef(0);
  // Compensação de rolagem aplicada no mesmo commit em que a
  // reserva muda (layout effect), nunca num setTimeout depois —
  // entre um e outro pintava um quadro saltado: o piscar.
  const resumoPendingScrollRef = React.useRef<number | null>(null);
  // Absorção do empurrão (expandir do recolhido): rolagem e
  // redução do deslocamento no mesmo layout effect, antes de
  // pintar — um sem o outro pintava um quadro saltado.
  const resumoPendingPushRef = React.useRef<{ alvo: number | null; resto: number } | null>(null);
  const [resumoScrollTick, setResumoScrollTick] = React.useState(0);
  const resumoPagerHRef = React.useRef(76);
  // Medição das páginas do Resumo: altura fechada conhecida de cada
  // módulo e janela em que a medição é ignorada (conteúdo ainda
  // montado enquanto o contêiner encolhe — medir ali desfaria o
  // encolhimento). Ver measureResumoPage.
  const resumoClosedHRef = React.useRef<Record<string, number>>({});
  const resumoMeasureIgnoreUntilRef = React.useRef<Record<string, number>>({});
  const resumoMeasureLastAtRef = React.useRef<Record<string, number>>({});
  const resumoMeasureTimerRef = React.useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const resumoMeasurePendingRef = React.useRef<Record<string, number>>({});
  // Scroller fininho ao rolar (vídeo v48 aprovado 2026-12-24):
  // mesma máquina do Resumo — progresso função contínua da
  // posição a partir da âncora onde o dedo pegou a lista, na
  // thread nativa; a peça mora em overlay sobre a lista com
  // reserva FIXA (junto do Resumo), então recolher não muda a
  // geometria da FlashList nem briga com o dedo. Rolagem
  // programática (âncora do hoje, troca de mês, busca) não
  // recolhe: ignore até o dedo assumir, igual ao Resumo.
  const scrollerProgress = useSharedValue(0);
  const scrollerAnchorY = useSharedValue(-1);
  const scrollerIgnoreSV = useSharedValue(1);
  const resetScroller = React.useCallback(() => {
    scrollerProgress.value = 0;
    scrollerAnchorY.value = -1;
    scrollerIgnoreSV.value = 1;
  }, [scrollerProgress, scrollerAnchorY, scrollerIgnoreSV]);
  /** Faixa do recolhimento = altura dos módulos (1:1 com o dedo,
   *  igual ao delta da Fatura); atualizada quando a página mede. */
  const resumoCollapsePx = useSharedValue(160);
  const syncResumoRecolhido = React.useCallback((v: boolean) => {
    resumoStateRef.current = { ...resumoStateRef.current, recolhido: v };
    setResumoRecolhido(v);
  }, []);
  const applyResumoState = React.useCallback((next: ResumoMesState) => {
    const prev = resumoStateRef.current;
    resumoStateRef.current = next;
    resumoProgress.value = next.progress;
    resumoOpenSV.value = next.open ? 1 : 0;
    resumoAnchorY.value = next.anchorY ?? -1;
    // Evento sintético (abrir/fechar/trocar de mês reposiciona a
    // lista) só reancora; quem libera o recolhimento é o dedo
    // começar a arrastar (onBeginDrag), nunca o relógio.
    resumoIgnoreSV.value = 1;
    resumoRecolhidoSV.value = next.recolhido ? 1 : 0;
    if (next.open !== prev.open) setResumoOpen(next.open);
    if (next.recolhido !== prev.recolhido) setResumoRecolhido(next.recolhido);
  }, [resumoProgress, resumoOpenSV, resumoAnchorY, resumoIgnoreSV, resumoRecolhidoSV]);
  const renewResumoIdle = React.useCallback(() => {
    armResumoIdleRef.current?.();
  }, []);
  const holdResumoIdle = React.useCallback(() => {
    resumoTouchHoldRef.current += 1;
    if (resumoIdleTimerRef.current) clearTimeout(resumoIdleTimerRef.current);
  }, []);
  const releaseResumoIdle = React.useCallback(() => {
    resumoTouchHoldRef.current = Math.max(0, resumoTouchHoldRef.current - 1);
    armResumoIdleRef.current?.();
  }, []);
  const resumoScrollHandler = useAnimatedScrollHandler({
    onBeginDrag: (e) => {
      // Dedo na lista SEGURA o autorrecolhimento (não só renova):
      // arrastar devagar ou segurar >2,5s fechava embaixo do dedo.
      runOnJS(holdResumoIdle)();
      resumoIgnoreSV.value = 0;
      scrollerIgnoreSV.value = 0;
      if (scrollerProgress.value === 0) {
        scrollerAnchorY.value = e.contentOffset.y;
      }
      if (resumoOpenSV.value && resumoProgress.value === 0) {
        resumoAnchorY.value = e.contentOffset.y;
      }
    },
    onScroll: (e) => {
      const y = e.contentOffset.y;
      resumoScrollY.value = y;
      // Scroller fininho: recolhe gradual a partir da âncora e
      // abre de volta pelo mesmo caminho ao voltar para ela.
      if (!scrollerIgnoreSV.value) {
        if (scrollerAnchorY.value < 0 || y <= scrollerAnchorY.value) {
          scrollerAnchorY.value = y;
          scrollerProgress.value = 0;
        } else {
          scrollerProgress.value = Math.min(
            1, (y - scrollerAnchorY.value) / MONTH_SCROLLER_COLLAPSE_RANGE
          );
        }
      }
      if (!resumoOpenSV.value) {
        resumoProgress.value = 0;
        return;
      }
      // Abrindo/fechando deslizando (timer ou toque): a animação
      // manda na altura; evento de rolagem não desfaz nem acelera
      // (a âncora é refeita no fim da animação).
      if (resumoAnimandoSV.value) return;
      if (resumoIgnoreSV.value) {
        resumoAnchorY.value = y;
        resumoProgress.value = 0;
        return;
      }
      if (y <= 4) {
        resumoAnchorY.value = 0;
        resumoProgress.value = 0;
      } else if (resumoAnchorY.value < 0 || y <= resumoAnchorY.value) {
        // Voltando para cima: expande e a âncora acompanha.
        resumoAnchorY.value = y;
        resumoProgress.value = 0;
      } else {
        const range = Math.max(resumoCollapsePx.value, 1);
        resumoProgress.value = Math.min(1, (y - resumoAnchorY.value) / range);
      }
      const recolhido = resumoProgress.value > 0.5 ? 1 : 0;
      if (recolhido !== resumoRecolhidoSV.value) {
        resumoRecolhidoSV.value = recolhido;
        runOnJS(syncResumoRecolhido)(recolhido === 1);
      }
    },
    // Soltou a lista: os 2,5s parados contam daqui.
    onEndDrag: () => {
      runOnJS(releaseResumoIdle)();
    },
    onMomentumEnd: () => {
      runOnJS(renewResumoIdle)();
    },
  });
  // Troca de mês: a lista se reposiciona sozinha (vai para "hoje");
  // esse reposicionamento não pode recolher o Resumo aberto.
  React.useEffect(() => {
    applyResumoState(resumoMesResetScroll(resumoStateRef.current, Date.now()));
    // Mês novo nasce com o scroller inteiro na posição padrão.
    resetScroller();
  }, [month, applyResumoState, resetScroller]);
  // Teto da área dos módulos: expandidos no cabeçalho fixo, sem
  // teto tomavam a tela inteira e a lista sumia (vídeo 2026-12-18).
  // Com teto, os módulos rolam por dentro e a lista sobra embaixo.
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const resumoCapH = resumoMesCap(windowHeight);
  // Sem translate/opacidade no conteúdo: recorte puro pela altura
  // do container (fundo sólido) — nada de fantasma desvanecendo
  // sobre a lista, igual ao recorte da Fatura.
  // v86 (DESEMPENHO): o foco só força recarga quando o DIA virou (o app pode
  // ficar aberto de um dia para o outro: promoção de vencidas e previsão das
  // fixas dependem de "hoje"). Voltar ao Fluxo sem mudanças não refaz a carga:
  // quem manda recarregar é o dataVersion (mudou dado) - ver useDataEffect.
  // A manutenção roda UMA vez por mês por versão do dado: antes rodava em toda
  // carga - inclusive depois de cada gravação - reescrevendo o banco antes de
  // pintar a lista.
  // Manutenção UMA vez por mês na sessão (conjunto, não só o último mês):
  // ir jan→fev→jan não refaz previsão/parcela de janeiro de novo — era
  // escrita no banco a cada volta do carrossel, sujando o livro e
  // segurando a pintura da lista (2026-12-17).
  // Mês -> dataVersion em que a manutenção rodou. Gravação (bump)
  // rearma: mês já visitado rematerializa previsão/parcela/ciclo na
  // próxima carga — sem isso, editar parcelamento/regra e voltar ao
  // Fluxo mostrava o mês velho, sem a parcela/ciclo novo, até forçar
  // atualizar (relato 2026-12-30, contribuição sindical).
  const maintenanceRef = React.useRef<Map<string, number>>(new Map());
  /** Promoção de vencidas e previsão da poupança não dependem do mês
   *  visto: rodam 1× por sessão/dia, não a cada mês novo do carrossel. */
  const maintenanceGlobalRef = React.useRef(false);
  /** Maior mês já mantido nesta versão/dia: mês anterior a ele já está
   *  coberto (materialização é "até"), não refaz recorrência/parcela
   *  ao voltar anos no carrossel (auditoria 2026-12-21). */
  const maintainedThroughRef = React.useRef<{ month: string; version: number; day: string } | null>(null);
  /** Transitória já sincronizada nesta versão/dia: varrer de novo a
   *  cada troca de mês era 5 consultas/79 linhas com 0 mudança.
   *  Qualquer escrita dá bump (versão muda) e rearma; manutenção que
   *  cria algo força a sincronização na mesma carga. */
  const transitorySyncedRef = React.useRef<{ version: number; day: string } | null>(null);
  /** Mês pintado direto do cache: a carga que o useDataEffect dispara
   *  pela troca de loadMonth NÃO refaz o mês inteiro por trás (era o
   *  "Calculando" mesmo com a página já pintada na hora). A chave leva
   *  dataVersion+focusTick: gravação ou virada de dia revalida. */
  const cachePaintedRef = React.useRef<string | null>(null);
  /** Último mês cuja LISTA já pintou — trocar de mês limpa os derivados
   *  (cards/saldo/livro do mês anterior) junto com a lista nova. */
  const paintedMonthRef = React.useRef<string | null>(null);
  const todayScrolledRef = React.useRef<string | null>(null);
  const searchOpenRef = React.useRef(false);
  const todayRef = React.useRef(todaySP());
  // NUNCA informação errada, sem recarregar à toa: a aba fica MONTADA e
  // voltar a ela sem dado mudar não refaz carga nenhuma (era o custo de
  // remontar/recarregar o Fluxo a cada volta). Quem manda recarregar é
  // o dataVersion — toda gravação dá bump e o useDataEffect recarrega
  // ao ganhar foco — e a VIRADA DE DIA, que rearma manutenção e força
  // a carga pelo focusTick. A primeira montagem não conta (a carga
  // inicial já roda pelo useDataEffect).
  const jaFocouRef = React.useRef(false);
  /** Reposiciona no dia de hoje ao voltar (padrão dele, 2026-12-22):
   *  a tela fica montada e carregada, só a rolagem volta para o hoje
   *  — sem recarregar nada. A função mora abaixo, junto da âncora. */
  const ancorarHojeRef = React.useRef<(() => void) | null>(null);
  useFocusEffect(
    React.useCallback(() => {
      const hoje = todaySP();
      const diaVirou = hoje !== todayRef.current;
      if (diaVirou) {
        todayRef.current = hoje;
        maintenanceRef.current = new Map(); // dia virou: refaz a manutenção
        maintenanceGlobalRef.current = false;
        maintainedThroughRef.current = null;
        transitorySyncedRef.current = null;
        if (jaFocouRef.current) setFocusTick((t) => t + 1);
      }
      // Saiu e voltou: começa no dia de hoje, posição padrão, mesmo
      // com a tela montada/carregada. Primeira montagem não conta
      // (a âncora inicial já posiciona quando a lista pinta).
      if (jaFocouRef.current) ancorarHojeRef.current?.();
      jaFocouRef.current = true;
      // Sair da tela apaga o balão do nome (não volta pendurado).
      return () => hideNameBalloon();
    }, [hideNameBalloon])
  );
  /** Pinta a página inteira num desenho só (estado único). */
  const paintSnapshot = React.useCallback((m: string, snap: FluxoSnapshot) => {
    paintedMonthRef.current = m;
    // Mês atual pintando: quem posiciona no Hoje é o
    // initialScrollIndex da lista remontada (autoridade única).
    // Marcar aqui impede a âncora de rodar depois e corrigir
    // por cima — eram duas/três correções brigando (pulo de
    // 2026-12-25: lista pintava 24dp abaixo e subia 67ms depois).
    if (m === monthOf(todaySP()) && !searchOpenRef.current) {
      todayScrolledRef.current = m;
    }
    setPage({ month: m, snap });
    if (mesExpandidoRef.current !== m) {
      mesExpandidoRef.current = m;
      // Identidade nova de objeto vazio invalidava flowRows à toa.
      setExpanded((cur) => (Object.keys(cur).length ? {} : cur));
      setExpandedInv((cur) => (Object.keys(cur).length ? {} : cur));
      setClosing((cur) => (Object.keys(cur).length ? {} : cur));
      setClosingInv((cur) => (Object.keys(cur).length ? {} : cur));
    }
    setLoadPending(false);
  }, []);
  // Troca de mês sem espera: cache pinta na hora; mês novo começa a
  // carga já (toque rápido acompanha — a substituída abandona em
  // isCurrent e a pendente é descartada pela fila latest-only).
  // Resumo some enquanto o mês visto não pintou (nunca número do mês
  // anterior sob o carrossel novo).
  React.useEffect(() => {
    if (month === loadMonth) return;
    const snap = fluxoSnapshotCache.get(`${month}|${dataVersion}`);
    if (snap) {
      fluxoSnapshotCache.delete(`${month}|${dataVersion}`);
      fluxoSnapshotCache.set(`${month}|${dataVersion}`, snap);
      cachePaintedRef.current = `${month}|${dataVersion}|${focusTick}`;
      paintSnapshot(month, snap);
      setLoadMonth(month);
      return;
    }
    setLoadPending(true);
    setLoadMonth(month);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, dataVersion]);
  // v21 (bug 4): CONFIRMAÇÃO antes de excluir/alterar — regra pedida pelo usuário
  type ConfirmState =
    | { kind: 'tx'; tx: FlowTx }
    | { kind: 'group'; tx: FlowTx }
    | { kind: 'fixa'; tx: FlowTx }
    | { kind: 'parcela'; planId: string; sequence: number; description: string }
    | null;
  const [confirm, setConfirm] = React.useState<ConfirmState>(null);

  // ---------- v68: busca, dica de swipe e menu da linha ----------
  const [searchOpen, setSearchOpen] = React.useState(false);
  searchOpenRef.current = searchOpen;
  const [query, setQuery] = React.useState('');
  const [rowMenu, setRowMenu] = React.useState<{ title: string; dupId: string } | null>(null);
  const listRef = React.useRef<FlashListRef<FlowRow> | null>(null);
  const preSearchOffsetRef = React.useRef(0);
  const anchorTokenRef = React.useRef(0);
  // Reserva do Resumo sobre a lista (valor vivo p/ ancoragem em "Hoje")
  // e se o dedo já assumiu a rolagem (não corrigir posição por cima).
  const resumoReservaRef = React.useRef(16);
  const userDraggedRef = React.useRef(false);
  // Expandir consolidado/fatura alinha o topo do cartão logo abaixo
  // do Resumo (pedido de Tiago, 2026-12-22): refs para o toque ler
  // linhas/geometria atuais sem recriar handler nem redesenhar nada.
  const flowRowsRef = React.useRef<FlowRow[]>([]);
  const resumoOverlayRef = React.useRef({ visible: false, open: false, reservaH: 76, singleVisible: false, singleH: 0 });
  const expandScrollTokenRef = React.useRef(0);

  // v86 (DESEMPENHO): a manutenção roda uma vez por mês (ver maintenanceRef).
  useDataEffect(async (svc, isCurrentRaw, dataVersion) => {
    // A carga persegue o mês do carrossel, sem assentamento.
    const month = loadMonth;
    // Cancelamento REAL ao navegar: vale enquanto esta for a carga
    // mais nova E o carrossel ainda estiver neste mês. Clicar adiante
    // abandona os estágios na hora, mesmo antes de a próxima carga
    // existir — era o empilhamento: estágio pesado de mês abandonado
    // rodava inteiro porque `isCurrent` só caía na carga seguinte.
    const isCurrent = () => isCurrentRaw() && monthRef.current === month;
    // Foto sendo montada estágio a estágio; guardada no fim da carga.
    const snap: Partial<FluxoSnapshot> = { focusTick };
    // v86: cronômetro por estágio — em desenvolvimento sai uma linha
    // `[perf] Fluxo · …` no terminal do Metro (em produção é no-op).
    const perf = startLoad('Fluxo');
    // v24: `isCurrent` em TODOS os estágios - carga antiga nunca sobrescreve
    // carga nova (era a fonte do saldo do dia instável ao editar datas).
    // Carga que já nasceu substituída (cliques repetidos na seta do
    // carrossel) nem começa a manutenção: ela escrevia previsão/parcela
    // do mês intermediário e segurava a fila global atrás dela.
    if (!isCurrent()) return false;
    // Página já pintada do cache nesta versão/foco: nada a recarregar.
    if (cachePaintedRef.current === `${month}|${dataVersion}|${focusTick}`) {
      cachePaintedRef.current = null;
      setLoadPending(false);
      return true;
    }
    // Revalidação do mês já pintado (volta de foco) não é "Calculando":
    // o aviso só existe enquanto o mês do carrossel não pintou.
    if (paintedMonthRef.current !== month) setLoadPending(true);
    try {
      // v21 (bug 2): previsões à vista vencidas viram efetivadas na abertura do Fluxo
      // v50 - promote + ensureForecast em PARALELO (independentes: tabelas diferentes).
      // v90 — savings.generateForecast entra na manutenção do Fluxo também:
      //   antes a previsão dos planos MENSAL ficava dependente da rotina de
      //   arranque terminar antes da tela pintar (a janela MONTHLY podia
      //   aparecer sem o lançamento do mês corrente no primeiro render).
      //   Agora, trocar de mês no Fluxo também REGERA as previsões.
      let maintenanceCreated = 0;
      const coveredThrough = maintainedThroughRef.current;
      const jaCoberto =
        coveredThrough != null &&
        coveredThrough.version === dataVersion &&
        coveredThrough.day === todaySP() &&
        month <= coveredThrough.month;
      // Rodada 3 (2026-12-25): guarda ÚNICA com o arranque
      // (maintenanceGuard) — promoção, recorrências vencidas e previsão
      // da poupança rodam uma vez por dia, por quem chegar primeiro; o
      // outro pula sem consultar o banco. Recorrências vencidas entram
      // aqui também: com o arranque dentro da fila, se a carga do Fluxo
      // pegar a fila antes, a fixa vencida precisa nascer antes da
      // lista pintar, não depois. Falha não marca a guarda: o arranque
      // (ou a próxima carga) tenta de novo.
      const rodarGlobais = async (): Promise<boolean> => {
        maintenanceCreated +=
          (await runMaintenanceOncePerDay('recorrencias-vencidas', () => svc.recurrences.runDueRecurrences())
            .catch(() => null))?.createdTransactions ?? 0;
        if (!isCurrent()) return false;
        maintenanceCreated +=
          (await runMaintenanceOncePerDay('promocao-pendencias', () => svc.transactions.promoteDuePendings())
            .catch(() => 0)) ?? 0;
        if (!isCurrent()) return false;
        // só roda se o módulo Poupança estiver ligado (a própria rotina é
        // idempotente e filtra por planos ativos).
        maintenanceCreated +=
          (await runMaintenanceOncePerDay('previsao-poupanca', () => svc.savings.generateForecast())
            .catch(() => 0)) ?? 0;
        return isCurrent();
      };
      if (maintenanceRef.current.get(month) !== dataVersion && !jaCoberto) {
        // SEQUENCIAL, não Promise.all (2026-12-17): o driver do aparelho
        // é síncrono — "paralelo" aqui só intercala microtasks sem ceder
        // a thread ao toque e mistura transações concorrentes na mesma
        // conexão (txDepth global). Uma rotina por vez, com o respiro
        // cooperativo do driver entre as consultas.
        if (!maintenanceGlobalRef.current) {
          if (!(await rodarGlobais())) return false;
        }
        // Arranque já materializou até além do mês visto e nada foi
        // editado nesta sessão (dataVersion 0): previsão/ciclo/parcela
        // não refazem. Com edição (versão > 0) vale a regra de sempre:
        // refaz até o mês visto, porque a edição pode ter criado regra
        // ou plano novo além do que o arranque cobriu.
        const cobertoArranque = maintenanceCoveredThrough();
        const arranqueJaCobriu =
          dataVersion === 0 && cobertoArranque != null && cobertoArranque >= month;
        if (!arranqueJaCobriu) {
          const previsao = await svc.recurrences.ensureForecastThrough(month).catch(() => null);
          maintenanceCreated += previsao?.createdForecast ?? 0;
          if (!isCurrent()) return false;
          let ciclosOk = true;
          maintenanceCreated += await svc.installments
            .ensureYearlyCycles(month)
            .then(async (ciclos) => ciclos + (await svc.installments.ensureThrough(month)))
            .catch(() => { ciclosOk = false; return 0; });
          // v120: meses de acordo dentro de card do mês nascem consolidados.
          if (ciclosOk) {
            maintenanceCreated += await svc.monthGroup.ensureThrough(month).catch(() => 0);
          }
          if (!isCurrent()) return false;
          // Cobertura compartilhada só com sucesso: falha aqui não pode
          // fazer o arranque pular a materialização até o horizonte.
          if (previsao != null && ciclosOk) markMaintenanceCovered(month);
        }
        maintenanceRef.current.set(month, dataVersion);
        maintenanceGlobalRef.current = true;
        const prevCovered = maintainedThroughRef.current;
        maintainedThroughRef.current = {
          month:
            prevCovered && prevCovered.version === dataVersion && prevCovered.month > month
              ? prevCovered.month
              : month,
          version: dataVersion,
          day: todaySP(),
        };
      } else if (!maintenanceGlobalRef.current) {
        // Mês já coberto, mas as globais ainda não rodaram nesta
        // sessão/dia: rodam uma vez (guarda única com o arranque), sem
        // refazer o resto.
        if (!(await rodarGlobais())) return false;
        maintenanceGlobalRef.current = true;
      }
      if (!isCurrent()) return false;
      perf.lap('manutenção');
      // v41 (DESEMPENHO): a LISTA (lançamentos, faturas, parcelas e grupos) não
      // depende dos cards — carrega EM PARALELO com a cadeia de cards/saldo, em
      // vez de esperar todas as etapas dela. Só depende da manutenção acima.
      const listPromise = (async () => {
        const [rows, invRows, instRows] = await Promise.all([
          svc.transactions.listFlow(month),
          svc.invoices.listInvoicesDueInMonth(month),
          svc.installments.listAccountInstallmentsDueInMonth(month),
        ]);
        const allRows = rows as unknown as FlowTx[];
        // v13 (bug 1.A): agregação mensal dos consolidados
        const built = await svc.flow.buildGroupMonths(month, allRows);
        return { allRows, invRows, instRows, built };
      })();
      listPromise.catch(() => undefined); // o erro (se houver) sobe no await abaixo
      // Nada é pintado pela metade: tudo monta na foto (snap) e a
      // página troca num desenho só no fim da carga.
      // v86 (DESEMPENHO): as preferências são lidas PRIMEIRO (leituras baratas) e
      // o saldo por dia só é calculado quando vai ser exibido — ou quando a
      // Programação de Compra depende dele. Antes, a rotina pesada (5 agregações
      // sobre o histórico inteiro) rodava em toda abertura do Fluxo, mesmo com a
      // opção "Exibir saldo por dia" desligada.
      type DailyDual = {
        efetivado: Record<string, number>;
        previsto: Record<string, number>;
        openingPrevisto?: number;
      };
      let showDailyFlag = false;
      let budgetsFlag = false;
      let savingsFlag = false;
      let wishlistFlag = false;
      try {
        const [show, lastDate, bFlag, sFlag, wFlag, swipeFlag, swipeMes] = await Promise.all([
          svc.settings.getBool(SETTING_KEYS.fluxoSaldoPorDia, false),
          svc.balance.getLastActivityDate(month),
          svc.settings.getBool(SETTING_KEYS.budgetsAtivado, false),
          svc.settings.getBool(SETTING_KEYS.poupancaAtivado, false),
          svc.settings.getBool(SETTING_KEYS.wishlistNaHome, false),
          svc.settings.getBool(SETTING_KEYS.fluxoSwipeDicaVista, false),
          svc.settings.get(SETTING_KEYS.fluxoSwipeDicaVistaEm),
        ]);
        if (!isCurrent()) return false;
        showDailyFlag = show;
        budgetsFlag = bFlag;
        savingsFlag = sFlag;
        wishlistFlag = wFlag;
        // v131: a dica de swipe reaparece 1× por mês — vista só vale no mês em que foi exibida.
        snap.showDaily = show;
        snap.budgetsOn = bFlag;
        snap.savingsOn = sFlag;
        snap.wishlistOn = wFlag;
        snap.lastActivityDate = lastDate;
        snap.swipeHintSeen = swipeFlag && swipeMes === monthOf(todaySP());
      } catch (err) {
        console.warn('[Fluxo] preferências falharam:', err);
      }
      perf.lap('preferências');

      if (!isCurrent()) return false;
      const { allRows, invRows, instRows, built } = await listPromise;
      if (!isCurrent()) return false;
      const { gm, occIds, instIds, childrenByGroup } = built;
      const isGroupHeader = (t: FlowTx) => t.kind === 'CONSOLIDATED' && t.source_system !== 'INSTALLMENT';
      snap.txs = allRows.filter((t) => !t.card_id && t.source_system !== 'INSTALLMENT' && !occIds.has(t.id) && !isGroupHeader(t));
      snap.invoicesDue =
        (invRows as Array<{
          invoice: { id: string; card_id: string; reference_month: string; due_date: string | null };
          cardId: string; cardName: string; dueDate: string; displayDate: string;
          paidOn: string | null; paidCents: number; totalCents: number;
          dueCents: number; liveStatus: string;
          items: InvoiceAgg['items'];
        }>).map((i) => ({
          invoiceId: i.invoice.id,
          cardId: i.cardId,
          cardName: i.cardName,
          dueDate: i.dueDate,
          displayDate: i.displayDate ?? i.dueDate,
          paidOn: i.paidOn ?? null,
          paidCents: i.paidCents ?? 0,
          totalCents: i.totalCents ?? i.dueCents,
          referenceMonth: i.invoice.reference_month,
          dueCents: i.dueCents,
          liveStatus: i.liveStatus,
          items: i.items,
        }));
      snap.accountInst = (instRows as unknown as InstAgg[]).filter((i) => !instIds.has(i.installmentId));
      snap.groupMonths = gm;
      snap.childrenMap = childrenByGroup;
      perf.lap('lista+grupos');

      // Transitória sincronizada ANTES dos estágios paralelos: ela é o link
      // compra-no-crédito → fechamento do mês. Sincronizar como efeito
      // colateral de um estágio paralelo fazia o estágio do livro ler a
      // linha velha (orçamento novo, Previsto do último dia velho) e só
      // acertar na carga seguinte. Aqui a linha nasce e a marca do livro
      // baixa antes de qualquer leitura de saldo.
      // Manutenção escreveu sem bump: linhas do ajuste guardadas por
      // versão estão velhas (rodada 2) — próxima leitura varre de novo.
      if (maintenanceCreated > 0) svc.budgets.invalidateAdjustRows();
      let transitorySynced = false;
      if (budgetsFlag) {
        const jaSincronizada =
          transitorySyncedRef.current?.version === dataVersion &&
          transitorySyncedRef.current?.day === todaySP() &&
          maintenanceCreated === 0;
        if (jaSincronizada) {
          transitorySynced = true;
        } else {
          await svc.budgets.syncTransitoryEntries(undefined, { dataVersion, force: maintenanceCreated > 0 }).then(() => {
            transitorySynced = true;
            transitorySyncedRef.current = { version: dataVersion, day: todaySP() };
          }).catch((err) => {
            console.error('[Fluxo] sincronização da transitória falhou:', err);
          });
          if (!isCurrent()) return false;
        }
      }

      // Rodada 2: escopo lido UMA vez nesta carga e compartilhado por
      // extrato, livro e ajustes (antes 3 leituras de accounts).
      let scopeContas: Awaited<ReturnType<AccountRepo['listScope']>> | undefined;
      if (showDailyFlag || wishlistFlag || budgetsFlag || savingsFlag) {
        scopeContas = await svc.repos.accounts.listScope().catch(() => undefined);
        if (!isCurrent()) return false;
      }

      // v26: o SALDO DO DIA é calculado e pintado PRIMEIRO, isolado do resto da
      // carga - uma falha na lista/grupos/faturas não deixa mais o saldo parado
      // com o valor antigo (as etapas seguintes escreviam o saldo por último).
      // v189 (DESEMPENHO): as etapas independentes da troca de mês arrancam
      // TODAS JUNTAS aqui (em vez de uma esperar a outra terminar) e os
      // a foto monta inteira e pinta uma vez no fim. Cada
      // etapa isola o próprio erro como antes; só os ajustes dependem do
      // escopo, que também entra no lote.
      // Derivados SEQUENCIAIS (2026-12-17): com driver síncrono,
      // Promise.all só intercala microtasks sem ceder a thread ao
      // toque e mistura a transação do livro com consultas dos
      // outros estágios na mesma conexão. Um estágio por vez,
      // conferindo isCurrent entre eles; o respiro cooperativo do
      // driver cede a thread a cada 12 consultas.
      const stageFns: Array<() => Promise<void>> = [
        // v26/v34: SALDO DO DIA — extrato escopado ao mês (abertura +
        // 1 consulta de deltas ≤ 31 dias). v49: mesma versão=cache.
        async (): Promise<void> => {
          if (!isCurrent()) return; // carga substituída não paga estágio pesado
          if (!(showDailyFlag || wishlistFlag)) {
            snap.dailyBal = { efetivado: {}, previsto: {} };
            return;
          }
          try {
            let dd: DailyDual | null = (await svc.statement.getDailyBalancesDual(month, dataVersion, scopeContas)) ?? null;
            if (__DEV__ && dd) {
              // v34 — PARIDADE (temporário): compara com o caminho antigo e, em
              // qualquer divergência, MANTÉM o número antigo na tela. Zero
              // diferença no log = pode remover este bloco.
              try {
                const legacy = await svc.balance.getDailyBalancesDual(month, dataVersion);
                const diffs = diffExtrato(dd, legacy);
                if (diffs.length > 0) {
                  console.warn(`[paridade] ${month}: extrato != balance`, diffs);
                  dd = legacy;
                }
              } catch {
                // diagnóstico best-effort: nunca derruba a carga da tela
              }
            }
            const out = dd ?? { efetivado: {}, previsto: {} };
            snap.dailyBal = out;
            return;
          } catch (err) {
            console.warn('[Fluxo] saldo do dia falhou:', err);
            return;
          }
        },
        // v16: LIVRO-RAZÃO — a linha do mês entra no state para uso no
        // `dailyShown` e no saldo passado à Programação de Compra.
        async (): Promise<void> => {
          if (!isCurrent()) return; // carga substituída não paga estágio pesado
          if (!(showDailyFlag || wishlistFlag || budgetsFlag || savingsFlag)) {
            snap.monthLedgerRow = null;
            return;
          }
          // Recálculo em andamento em outra carga devolve a linha velha
          // (guarda de reentrância do livro): enquanto a marca estiver
          // suja até o mês visto, tenta de novo em vez de congelar a tela
          // no livro velho. Erro não é engolido: loga e, sem linha do mês,
          // a tela mostra a base pura (delta zero em dailyShown).
          let ultimoErro: unknown = null;
          for (let tentativa = 0; tentativa < 10; tentativa++) {
            // Carga substituída (usuário já clicou para outro mês)
            // abandona o laço NA HORA: sem isto ela ocupava a fila
            // global de cargas repetindo o resumo (agora no máximo 3 tentativas)
            // e a tela congelava no mês velho, sem ir para frente —
            // clicar várias vezes na seta enfileirava cargas atrás
            // dela (2026-12-17). A carga nova recalcula e pinta.
            if (!isCurrent()) return;
            try {
              // A manutenção desta carga já materializou regra até o mês
              // (ou em visita anterior da sessão): o livro não repete.
              const row = await svc.monthLedger.getMonthLedgerSummary(month, {
                skipEnsureMaterialized: maintenanceRef.current.get(month) === dataVersion,
                shouldContinue: isCurrent,
                dataVersion,
                skipTransitorySync: transitorySynced,
                scopeContas,
              });
              if (!isCurrent()) return;
              const dirtyFrom = await svc.monthLedger.getSetting('dirtyFrom');
              if (!dirtyFrom || dirtyFrom > month) {
                snap.monthLedgerRow = row?.month === month ? row : null;
                return;
              }
            } catch (err) {
              if (!isCurrent()) return; // navegação mudou: abandona sem esperar
              ultimoErro = err;
              console.error('[Fluxo] livro-razão falhou, tentando de novo:', err);
            }
            await new Promise((r) => setTimeout(r, 75));
          }
          if (ultimoErro) console.error('[Fluxo] livro-razão sem recálculo:', ultimoErro);
          snap.monthLedgerRow = null;
          return;
        },
        // v42: cards de ORÇAMENTO e POUPANÇA (só quando a flag está ligada).
        async (): Promise<void> => {
          if (!isCurrent()) return; // carga substituída não paga estágio pesado
          try {
            const [bSum, sSum, firsts] = await Promise.all([
              budgetsFlag ? svc.budgets.getMonthSummary(month, dataVersion) : Promise.resolve(null),
              savingsFlag ? svc.savings.getMonthOverview(month, dataVersion) : Promise.resolve(null),
              Promise.all([
                budgetsFlag ? svc.budgets.firstMonth() : Promise.resolve(null),
                savingsFlag ? svc.savings.firstMonth() : Promise.resolve(null),
                wishlistFlag ? svc.wishlist.firstMonth() : Promise.resolve(null),
              ]),
            ]);
            snap.budgetSum = bSum;
            snap.savingsSum = sSum;
            snap.planningFirstMonth = firsts.filter(Boolean).sort()[0] ?? null;
            return;
          } catch (err) {
            console.warn('[Fluxo] orçamentos/poupança falharam:', err);
            return;
          }
        },
        // v70: Programação de Compra — itens abertos.
        async (): Promise<void> => {
          if (!isCurrent()) return; // carga substituída não paga estágio pesado
          if (!wishlistFlag) {
            snap.wishClasses = [];
            snap.wishProjection = null;
            return;
          }
          try {
            const items = await svc.wishlist.listOpen(dataVersion);
            snap.wishClasses = items;
            return;
          } catch {
            snap.wishClasses = [];
            return;
          }
        },
        // v68: ajustes do SALDO DO DIA — dependem do escopo (v98: o escopo
        // do saldo mora no AccountRepo).
        async (): Promise<void> => {
          if (!isCurrent()) return; // carga substituída não paga estágio pesado
          if (!(budgetsFlag || savingsFlag)) {
            snap.budAdj = null;
            snap.savAdj = null;
            return;
          }
          try {
            const scopeIds = scopeContas?.map((c) => c.id) ?? await svc.repos.accounts.listScopeIds();
            const [ba, sa] = await Promise.all([
              budgetsFlag ? svc.budgets.getMonthFluxAdjust(month, scopeIds, dataVersion, { skipTransitorySync: transitorySynced }) : Promise.resolve(null),
              savingsFlag ? svc.savings.getMonthFluxAdjust(month, scopeIds, dataVersion) : Promise.resolve(null),
            ]);
            snap.budAdj = ba;
            snap.savAdj = sa;
            return;
          } catch (err) {
            console.warn('[Fluxo] orçamentos/poupança falharam:', err);
            return;
          }
        },
        // v17: metodologia + projeção da Programação de Compra — as duas
        // só LEEM o cascade já persistido no livro (fonte única), então
        // rodam juntas em vez de uma esperar a outra.
        async (): Promise<void> => {
          if (!isCurrent()) return; // carga substituída não paga estágio pesado
          if (!wishlistFlag) return;
          await Promise.all([
            (async (): Promise<void> => {
              try {
                // null explícito: mês antigo sem linha do livro não relê o livro.
              } catch {
                  }
            })(),
            (async (): Promise<void> => {
              try {
                snap.wishProjection = await svc.wishlist.getProjection(month, { dataVersion, ledgerEnsured: !!snap.monthLedgerRow });
              } catch {
                // projeção ausente: card mostra zeros, como antes
              }
            })(),
          ]);
        },

      ];
      // Estágios só montam a foto; a página pinta uma vez, completa,
      // no fim — lista, saldo, livro e cards do mesmo mês, juntos.
      for (const stageFn of stageFns) {
        if (!isCurrent()) return false;
        await stageFn();
        if (!isCurrent()) return false;
      }
      perf.lap('cards');
      // Guarda a foto completa: voltar a este mês pinta sem banco.
      if (isCurrent()) {
        const full: FluxoSnapshot = {
          txs: snap.txs,
          invoicesDue: snap.invoicesDue,
          accountInst: snap.accountInst,
          groupMonths: snap.groupMonths,
          childrenMap: snap.childrenMap,
          dailyBal: snap.dailyBal ?? { efetivado: {}, previsto: {} },
          monthLedgerRow: snap.monthLedgerRow ?? null,
          budgetSum: snap.budgetSum ?? null,
          savingsSum: snap.savingsSum ?? null,
          budAdj: snap.budAdj ?? null,
          savAdj: snap.savAdj ?? null,
          wishProjection: snap.wishProjection ?? null,
          wishClasses: snap.wishClasses ?? [],
          showDaily: snap.showDaily ?? false,
          budgetsOn: snap.budgetsOn ?? false,
          savingsOn: snap.savingsOn ?? false,
          wishlistOn: snap.wishlistOn ?? false,
          planningFirstMonth: snap.planningFirstMonth ?? null,
          lastActivityDate: snap.lastActivityDate ?? null,
          swipeHintSeen: snap.swipeHintSeen ?? true,
          focusTick,
        };
        const cacheKey = `${month}|${dataVersion}`;
        fluxoSnapshotCache.delete(cacheKey);
        fluxoSnapshotCache.set(cacheKey, full);
        while (fluxoSnapshotCache.size > FLUXO_CACHE_MAX) {
          const oldest = fluxoSnapshotCache.keys().next().value;
          if (oldest === undefined) break;
          fluxoSnapshotCache.delete(oldest);
        }
        paintSnapshot(month, full);
      }
    } finally {
      // v24: qualquer que seja o desfecho (erro incluído), a tela nunca fica
      // presa no "Carregando..." — e uma carga abandonada não mexe no loading.
      if (isCurrent()) setLoadPending(false);
      perf.end();
    }
    return true;
  }, [loadMonth, focusTick], 'Fluxo', 0);

  const isGroup = (t: FlowTx) => t.child_count > 0;

  // ---------- Saldo do dia com hierarquia mensal (memoizado) ----------
  // No último lançamento: Orçamento → Programação de Compras → Poupança Mensal →
  // Fechamento do Mês. Os demais dias continuam mostrando os ajustes diários.
  // v70 (BUGS 1.2/1.3): com Poupança + "Fechamento do mês" ativos, o mês visto
  // a partir da criação do plano é REGIDO pelo fechamento — o saldo carregado
  // dos meses anteriores foi RETIDO para a poupança, então o "Saldo do dia
  // Previsto" NÃO começa com ele (abertura zerada) e o ÚLTIMO dia com
  // lançamento do mês subsequente começa sem carregar saldo positivo.
  const closingRegendo = React.useMemo(() => {
    if (!savingsOn) return false;
    const since = savingsSum?.closingSinceMonth ?? null;
    return since != null && (paintedMonth ?? month) >= since;
  }, [savingsOn, savingsSum, paintedMonth]); // eslint-disable-line react-hooks/exhaustive-deps

  /** v95: plano do mês visto (plano = parte do plano que cabe/foi abatida
   *  neste mês). Declarado AQUI porque o `dailyShown` (hierarquia do Saldo
   *  do dia) já o usa — o card e o Saldo do dia passam a depender do mesmo
   *  número. Vale a regra "previsão só para o mês planejado": a Projection
   *  só preenche meses a partir do mês corrente; para os demais devolve
   *  zeros (a falta não se reflete automaticamente). */
  const wishMonthPlan = React.useMemo(
    () => projectionMonthPlan(wishProjection, paintedMonth ?? month),
    [wishProjection, paintedMonth] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // ---------- Agrupamento por dia (v9 + v12) ----------
  // v48 #1 — totais por grupo calculados 1x, não 400x (1 por card). Sem mudar layout: mesmo valor, só cacheado.
  // v63.1 FIX — o useMemo referenciava `gm` (variável que NUNCA existiu como
  // estado — era o destrutura da função de carga) e crashava o Fluxo com
  // ReferenceError no render. O estado correto é `groupMonths` (setGroupMonths(gm)).
  const totalsByGroupV48 = React.useMemo(() => {
    const m = new Map<string, { debits: number; credits: number }>();
    for (const gid of Object.keys(groupMonths)) { m.set(gid, groupMonthTotals(groupMonths[gid])); }
    return m;
  }, [groupMonths]); // v49 GARANTIA: groupMonths é reconstruído do banco a cada bump, então cache invalida quando valor/data muda. Sem valor novo, sem cache velho.
  const entries: Entry[] = React.useMemo(() => {
    const list: Entry[] = [];
    // v162: a data da entrada é normalizada para 'YYYY-MM-DD' ao montar a
    // lista — o vencimento da fatura/parcela vem do banco e pode trazer hora
    // junto; sem isso a chave do dia quebra o dia da semana do cabeçalho.
    for (const t of txs) list.push({ kind: 'tx', date: normalizeYmd(t.occurred_on), tx: t });
    // v12 (bug A): o consolidado aparece EM TODO mês com conteúdo — no mês do
    // cabeçalho (linhas à vista) ou onde houver ocorrência/parcela daquele mês.
    for (const grp of Object.values(groupMonths)) {
      // v88 (BUG): a data do card é a DO MÊS VISTO (groupMonthDate) — no mês
      // do cabeçalho a data do lançamento; nos outros meses a 1ª ocorrência/
      // parcela do mês. Antes o card ficava preso na data do lançamento.
      list.push({ kind: 'group', date: normalizeYmd(groupMonthDate(grp)), grp });
    }
    for (const inv of invoicesDue) list.push({ kind: 'invoice', date: normalizeYmd(inv.displayDate ?? inv.dueDate), inv });
    for (const inst of accountInst) list.push({ kind: 'installment', date: normalizeYmd(inst.dueDate), inst });
    return list;
  }, [txs, groupMonths, invoicesDue, accountInst]);

  // ---------- Saldo do dia com hierarquia mensal (memoizado) ----------
  // v16 — livro-razão: a abertura do mês vem do closing do mês anterior
  // (persistido em `month_ledger`), e o saldo do dia-alvo vem do closing
  // do próprio mês (depois de orçamento → programação → poupança → fechamento).
  // Os dias do mês são construídos em cima da nova abertura + budAdj diário.
  const dailyShown = React.useMemo(() => {
    const basePrev: Record<string, number> = { ...dailyBal.previsto };
    const baseEfet: Record<string, number> = { ...dailyBal.efetivado };
    // 1) abertura nova (do ledger): diferença entre a abertura do ledger
    //    (que JÁ carrega o saldo líquido do mês anterior) e a abertura
    //    bruta do dual. O sinal é aplicado a TODOS os dias do mês.
    // Linha de outro mês (carga anterior) ou ausente NUNCA desloca o
    // Previsto: sem livro do mês visto, delta zero e vale a base pura.
    const ledgerRow = monthLedgerRow?.month === (paintedMonth ?? month) ? monthLedgerRow : null;
    const openPrevDelta = ledgerRow
      ? ledgerRow.openingPrevCents - (dailyBal.openingPrevisto ?? 0)
      : 0;
    let prev: Record<string, number> = {};
    // PARADIGMA: Efetivado intocável — base pura, sem delta de livro,
    // sem ajuste/devolução. Abertura = fechamento anterior = confirmados.
    const efet: Record<string, number> = { ...baseEfet };
    for (const ymd of Object.keys(basePrev)) {
      prev[ymd] = (basePrev[ymd] ?? 0) + openPrevDelta;
    }
    // 2) ajustes previstos visíveis diários (poupança/conta fora do escopo).
    //    Transitória do cartão orçado NÃO entra aqui: só no fechamento
    //    (último dia), via closing do livro, junto do saldo do orçamento.
    prev = mergeDailyAdjust(prev, budAdj?.previsto);
    prev = mergeDailyAdjust(prev, savAdj?.previsto);
    // 3) dia-alvo: a hierarquia completa já foi aplicada no livro —
    //    o closing_prev/efet é o saldo exibido nesse dia.
    // Fechamento vai no último dia REAL do mês visto, mesmo se o
    // targetDate gravado divergir (ex.: reparo moveu o último lançamento):
    // sem isso o dia mostra a base sem a falta da meta e o mês seguinte
    // abre com salto sem explicação.
    if (ledgerRow && lastActivityDate) {
      prev[lastActivityDate] = ledgerRow.closingPrevCents;
      // Efetivado do dia-alvo = base do dia, nunca substituído pelo livro.
    }
    return { previsto: prev, efetivado: efet };
  }, [
    dailyBal, budAdj, savAdj, monthLedgerRow, lastActivityDate, paintedMonth, // eslint-disable-line react-hooks/exhaustive-deps
  ]);

  const passesFilter = (e: Entry): boolean => {
    if (filter === 'ALL') return true;
    if (e.kind === 'invoice') return filter === 'EXPENSE';
    // v14 (bug 2): parcela de RECEITA PARCELADA entra no filtro Entradas
    if (e.kind === 'installment')
      return filter === 'EXPENSE' ? e.inst.type !== 'INCOME' : e.inst.type === 'INCOME';
    if (e.kind === 'group') {
      const { debits, credits } = totalsByGroupV48.get(e.grp?.header?.id) ?? groupMonthTotals(e.grp); // v48 cache
      if (filter === 'INCOME') return credits > 0;
      return debits > 0;
    }
    const t = e.tx;
    if (isGroup(t)) {
      if (filter === 'INCOME') return t.group_credits_cents > 0;
      return t.group_debits_cents > 0 || t.type === 'TRANSFER';
    }
    if (filter === 'INCOME') return t.type === 'INCOME';
    return t.type === 'EXPENSE' || t.type === 'TRANSFER';
  };

  // ---------- v68: índice da busca (em memória, dentro do mês visto) ----------
  type GroupSearch = { header: boolean; txIds: Set<string>; instIds: Set<string>; any: boolean };
  type InvoiceSearch = { header: boolean; itemIdx: Set<number>; any: boolean };
  const searchQuery = query.trim();
  // Corpus pré-dobrado da foto do mês: cabeçalho/filhos do grupo,
  // fatura/itens e linhas soltas dobram uma vez; digitar não
  // re-dobra texto nenhum (antes: normalize em tudo, a cada tecla).
  const searchActive = searchOpen || !!searchQuery;
  const searchCorpus = React.useMemo(() => {
    // Só dobra quando a busca abre: trocar de mês sem buscar não
    // paga a dobra de todos os textos da foto. A dependência é o
    // booleano — o texto da tecla NÃO reconstrói o corpus.
    if (!searchActive) {
      return {
        groups: {} as Record<string, { header: FoldedSearch; txs: Array<{ id: string; f: FoldedSearch }>; insts: Array<{ id: string; f: FoldedSearch }> }>,
        invoices: {} as Record<string, { header: FoldedSearch; items: FoldedSearch[] }>,
        txById: new Map<string, FoldedSearch>(),
        instById: new Map<string, FoldedSearch>(),
      };
    }
    const groups: Record<string, {
      header: FoldedSearch;
      txs: Array<{ id: string; f: FoldedSearch }>;
      insts: Array<{ id: string; f: FoldedSearch }>;
    }> = {};
    for (const grp of Object.values(groupMonths)) {
      const totals = totalsByGroupV48.get(grp.header.id) ?? groupMonthTotals(grp);
      const kids = grp.isHeaderMonth ? (childrenMap[grp.header.id] ?? []) : [];
      groups[grp.header.id] = {
        header: foldForSearch(
          [grp.header.description, grp.header.category_name, grp.header.account_name, grp.header.card_name, 'saldo do grupo'],
          [totals.credits - totals.debits]
        ),
        txs: [...kids, ...grp.occurrences].map((t) => ({ id: t.id, f: foldTx(t) })),
        insts: grp.installments.map((i) => ({ id: i.installmentId, f: foldInst(i) })),
      };
    }
    const invoices: Record<string, { header: FoldedSearch; items: FoldedSearch[] }> = {};
    for (const inv of invoicesDue) {
      invoices[inv.invoiceId] = {
        header: foldForSearch([`Fatura ${inv.cardName}`, inv.cardName, 'fatura'], [inv.dueCents]),
        items: inv.items.map((it) => foldForSearch([it.description], [it.amountCents])),
      };
    }
    const txById = new Map(txs.map((t) => [t.id, foldTx(t)]));
    const instById = new Map(accountInst.map((i) => [i.installmentId, foldInst(i)]));
    return { groups, invoices, txById, instById };
  }, [searchActive, groupMonths, childrenMap, invoicesDue, totalsByGroupV48, txs, accountInst]);
  const searchIndex = React.useMemo(() => {
    if (!searchQuery) return null;
    const tokens = searchTokens(searchQuery);
    const groups: Record<string, GroupSearch> = {};
    for (const [gid, corpus] of Object.entries(searchCorpus.groups)) {
      const header = matchesFolded(tokens, corpus.header);
      const txIds = new Set<string>();
      const instIds = new Set<string>();
      for (const t of corpus.txs) if (matchesFolded(tokens, t.f)) txIds.add(t.id);
      for (const i of corpus.insts) if (matchesFolded(tokens, i.f)) instIds.add(i.id);
      groups[gid] = { header, txIds, instIds, any: header || txIds.size > 0 || instIds.size > 0 };
    }
    const invoices: Record<string, InvoiceSearch> = {};
    for (const [invoiceId, corpus] of Object.entries(searchCorpus.invoices)) {
      const header = matchesFolded(tokens, corpus.header);
      const itemIdx = new Set<number>();
      corpus.items.forEach((f, idx) => {
        if (matchesFolded(tokens, f)) itemIdx.add(idx);
      });
      invoices[invoiceId] = { header, itemIdx, any: header || itemIdx.size > 0 };
    }
    return { groups, invoices };
  }, [searchQuery, searchCorpus]);

  const days = React.useMemo(() => {
    const tokens = searchQuery ? searchTokens(searchQuery) : [];
    const byDay = new Map<string, Entry[]>();
    for (const e of entries) {
      if (!passesFilter(e)) continue;
      if (searchIndex) {
        if (e.kind === 'tx') {
          const f = searchCorpus.txById.get(e.tx.id);
          if (!f || !matchesFolded(tokens, f)) continue;
        }
        if (e.kind === 'installment') {
          const f = searchCorpus.instById.get(e.inst.installmentId);
          if (!f || !matchesFolded(tokens, f)) continue;
        }
        if (e.kind === 'group' && !searchIndex.groups[e.grp.header.id]?.any) continue;
        if (e.kind === 'invoice' && !searchIndex.invoices[e.inv.invoiceId]?.any) continue;
      }
      const arr = byDay.get(e.date) ?? [];
      arr.push(e);
      byDay.set(e.date, arr);
    }
    return Array.from(byDay.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, filter, showDaily, closingRegendo, searchIndex, searchQuery, searchCorpus]);

  // ---------- v86: linhas da lista virtualizada ----------
  // Cada linha é OU o cabeçalho de um dia, o divisor "Hoje" OU um lançamento.
  const entryId = (e: Entry): string =>
    e.kind === 'invoice'
      ? `inv:${e.inv.invoiceId}`
      : e.kind === 'installment'
        ? `inst:${e.inst.installmentId}`
        : e.kind === 'group'
          ? `grp:${e.grp.header.id}`
          : `tx:${e.tx.id}`;

  const today = todaySP();
  const flowRows = React.useMemo<FlowRow[]>(() => {
    const rows: FlowRow[] = [];
    // Na busca o divisor "Hoje" sai: só ficam os dias com resultado.
    const showToday = (paintedMonth ?? month) === monthOf(today) && !searchQuery;
    let insertedToday = false;
    const pushToday = () => {
      if (!showToday || insertedToday) return;
      insertedToday = true;
      rows.push({ kind: 'today', key: 'today', day: today });
    };
    // Dica de swipe (1x por mês): primeira linha abaixo de "Hoje"
    // (ou a primeira do mês) — calculada aqui para morar NA linha.
    let demoAssigned = swipeHintSeen || searchOpen;
    for (const [day, list] of days) {
      // Divisor entre os dias FUTUROS (acima) e os PASSADOS (abaixo).
      if (day <= today) pushToday();
      rows.push({
        kind: 'day',
        key: `day:${day}`,
        day,
        prev: dailyShown.previsto[day],
        efet: dailyShown.efetivado[day],
        adjustCents: (budAdj?.previsto[day] ?? 0) + (savAdj?.previsto[day] ?? 0),
        // Na busca só os resultados entram no card: Prev./Efet. são
        // do dia inteiro e pareceriam soma do visível — escondem.
        showDaily: showDaily && !searchQuery,
      });
      list.forEach((entry, entryIdx) => {
        const last = entryIdx === list.length - 1;
        const open =
          entry.kind === 'invoice'
            ? !!searchIndex?.invoices[entry.inv.invoiceId] || !!expandedInv[entry.inv.invoiceId]
            : entry.kind === 'group'
              ? !!searchIndex?.groups[entry.grp.header.id] || !!expanded[entry.grp.header.id]
              : false;
        // Cabeçalho de grupo/fatura não muda com o texto da busca —
        // só abre (open) e os filhos filtram em linhas próprias.
        // visualKey = searchQuery repintava todo cabeçalho a cada
        // tecla sem mudar desenho nenhum; saiu.
        const demo = !demoAssigned && insertedToday;
        if (demo) demoAssigned = true;
        // Consolidado aberto com filhos: UMA linha = UM cartão fundido
        // (cabeçalho + pontilhada + filhos + faixa, borda externa
        // única). Fechado ou sem filho no mês: card normal.
        let groupRow: Extract<FlowRow, { kind: 'groupExpanded' }> | null = null;
        if (entry.kind === 'group') {
          const grp = entry.grp;
          const search = searchIndex?.groups[grp.header.id];
          if (search || expanded[grp.header.id]) {
            const children = childrenMap[grp.header.id] ?? [];
            const info = groupStatusInfo(grp, children);
            const settled = grp.header.status !== 'VOIDED' && !!info?.allDone;
            let items = sortGroupItems(grp.isHeaderMonth ? children : [], grp.occurrences, grp.installments);
            if (search && !search.header) {
              items = items.filter((it) =>
                it.kind === 'tx'
                  ? search.txIds.has((it.node as FlowTx).id)
                  : search.instIds.has((it.node as InstAgg).installmentId)
              );
            }
            if (items.length > 0) {
              groupRow = {
                kind: 'groupExpanded',
                key: `grpexpanded:${grp.header.id}`,
                entry,
                groupId: grp.header.id,
                items,
                settled,
                // Na busca todos os resultados aparecem: paginar
                // esconderia o item procurado na página seguinte.
                paginate: !search,
                closing: !search && !!closing[grp.header.id],
                demo,
                last,
              };
            }
          }
        }
        // Fatura aberta com a mesma ideia do consolidado: UMA linha =
        // UM cartão fusão (cabeçalho + pontilhada + carta de itens +
        // faixa bege), chave própria para a lista pintar o card novo.
        if (entry.kind === 'invoice' && open) {
          const inv = entry.inv;
          const search = searchIndex?.invoices[inv.invoiceId];
          const items = search && !search.header
            ? inv.items.filter((_, idx) => search.itemIdx.has(idx))
            : inv.items;
          rows.push({
            kind: 'invoiceExpanded',
            key: `invexpanded:${inv.invoiceId}`,
            entry,
            invoiceId: inv.invoiceId,
            items,
            paid: inv.liveStatus === 'PAID' && inv.dueCents === 0 && inv.paidCents > 0,
            // Na busca todos os resultados aparecem: paginar
            // esconderia o item procurado na página seguinte.
            paginate: !search,
            closing: !search && !!closingInv[inv.invoiceId],
            demo,
            last,
          });
        } else if (groupRow) {
          rows.push(groupRow);
        } else {
          rows.push({ kind: 'entry', key: entryId(entry), entry, open, demo, last });
        }
      });
    }
    pushToday();
    if (!demoAssigned && !swipeHintSeen && !searchOpen) {
      const first = rows.find((r) => r.kind === 'entry');
      if (first && first.kind === 'entry') first.demo = true;
    }
    return rows;
  }, [days, dailyShown, paintedMonth, today, searchQuery, expanded, expandedInv, closing, closingInv, childrenMap, searchIndex, budAdj, savAdj, showDaily, swipeHintSeen, searchOpen, totalsByGroupV48]); // eslint-disable-line react-hooks/exhaustive-deps
  // flowRowsRef guarda as linhas EXIBIDAS (FlowList escreve):
  // com a ordem invertida, índice de âncora lido daqui continua
  // certo; daqui sairia o índice da ordem maior→menor.

  const markSwipeHintSeen = React.useCallback(() => {
    setPage((cur) => ({ ...cur, snap: { ...cur.snap, swipeHintSeen: true } }));
    services.settings.setBool(SETTING_KEYS.fluxoSwipeDicaVista, true).catch(() => undefined);
    // v131: registra o mês da exibição — a dica volta a aparecer no mês seguinte.
    services.settings.set(SETTING_KEYS.fluxoSwipeDicaVistaEm, monthOf(todaySP())).catch(() => undefined);
  }, [services]);

  // Troca de mês: o dedo ainda não assumiu a lista nova. O
  // todayScrolled NÃO reseta aqui: quem marca é o paintSnapshot
  // (mês atual nasce no Hoje pelo initialScrollIndex) — o reset
  // passivo antigo apagava a marca e a âncora voltava a corrigir
  // por cima depois da pintura.
  React.useEffect(() => {
    userDraggedRef.current = false;
  }, [month]);

  // Abre a tela já rolada no divisor "Hoje" (só no mês corrente e 1× por mês).
  // O divisor para ABAIXO do Resumo fixo: sem o viewOffset negativo ele
  // alinhava no topo da lista e ficava escondido atrás do card do Resumo
  // (print 2026-12-18: abria nos lançamentos do dia 18, sem "Hoje · 18/12").
  // Vídeo 2026-12-25 (double clique junho → dezembro), medido
  // frame a frame: dezembro pintava com a lista INTEIRA 24dp
  // abaixo do lugar e subia de uma vez 67ms depois. Os 24dp são
  // o pb-6 do ListHeaderComponent vazio, que a estimativa de
  // posição não contava; somava a reserva encolhendo 52dp
  // durante o loading (Resumo some) e voltando ao pintar, e
  // três correções brigando (initialScrollIndex + âncora +
  // passada de 550ms). Correção na fonte, uma autoridade só:
  // header vazio tem altura ZERO, reserva estável durante o
  // loading e, ao voltar ao mês atual, a lista remonta e nasce
  // no Hoje pelo initialScrollIndex — esta âncora só roda nos
  // caminhos sem remontagem (busca fechando, por exemplo), sem
  // passada tardia corrigindo por cima.
  const todayRowIndex = React.useMemo(() => flowRows.findIndex((r) => r.kind === 'today'), [flowRows]);
  React.useLayoutEffect(() => {
    if (loading || searchOpen) return;
    if (month !== monthOf(todaySP())) return;
    if (todayRowIndex < 0) return;
    if (todayScrolledRef.current === month) return;
    const ancorar = () => {
      if (userDraggedRef.current) return;
      // Índice lido fresco das linhas exibidas: se ele inverteu
      // a ordem no meio das passadas, ancora no Hoje da ordem
      // que está na tela, não no da ordem padrão.
      const index = flowRowsRef.current.findIndex((r) => r.kind === 'today');
      if (index < 0) return;
      try {
        listRef.current?.scrollToIndex({
          index, animated: false, viewPosition: 0,
          viewOffset: -resumoReservaRef.current,
        });
        todayScrolledRef.current = month;
      } catch {
        // lista ainda sem layout: a próxima carga tenta de novo
        todayScrolledRef.current = null;
      }
    };
    ancorar();
    const raf = requestAnimationFrame(ancorar);
    return () => { cancelAnimationFrame(raf); };
  }, [loading, month, todayRowIndex, searchOpen]);

  // Voltar ao Fluxo (aba ou tela interna): mesma âncora do hoje, na
  // hora, sem recarregar — a lista montada só rola para a posição
  // padrão (divisor Hoje abaixo do Resumo, linhas do dia à vista).
  // Fora do mês corrente ou com busca aberta, fica onde estava.
  // Passadas curtas corrigem se uma gravação repintar a lista no
  // caminho (índice lido fresco); dedo assumindo cancela tudo.
  ancorarHojeRef.current = () => {
    if (searchOpen) return;
    if (month !== monthOf(todaySP())) return;
    if (loading) { todayScrolledRef.current = null; return; }
    resetScroller();
    userDraggedRef.current = false;
    const token = ++anchorTokenRef.current;
    const ancorar = () => {
      if (anchorTokenRef.current !== token || userDraggedRef.current) return;
      const index = flowRowsRef.current.findIndex((r) => r.kind === 'today');
      if (index < 0) return;
      try {
        listRef.current?.scrollToIndex({
          index, animated: false, viewPosition: 0,
          viewOffset: -resumoReservaRef.current,
        });
        todayScrolledRef.current = month;
      } catch {
        // lista ainda sem layout: a próxima passada tenta de novo
      }
    };
    requestAnimationFrame(ancorar);
    setTimeout(ancorar, 90);
    setTimeout(ancorar, 260);
  };

  const openSearch = () => {
    preSearchOffsetRef.current = resumoScrollY.value;
    setSearchOpen(true);
  };
  const closeSearch = () => {
    resetScroller();
    setSearchOpen(false);
    setQuery('');
    Keyboard.dismiss();
    const target = preSearchOffsetRef.current;
    setTimeout(() => {
      try {
        listRef.current?.scrollToOffset({ offset: target, animated: false });
      } catch {
        // sem layout: a lista volta ao topo naturalmente
      }
    }, 80);
  };

  const renderEntryRef = React.useRef<(e: Entry, demo: boolean, last: boolean) => React.ReactNode>(() => null);
  const renderGroupChildRef = React.useRef<(item: GroupSortedItem, last: boolean) => React.ReactNode>(() => null);
  const renderGroupChildrenRef = React.useRef<
    (row: Extract<FlowRow, { kind: 'groupExpanded' }>) => React.ReactNode
  >(() => null);
  const renderInvoiceChildrenRef = React.useRef<
    (row: Extract<FlowRow, { kind: 'invoiceExpanded' }>) => React.ReactNode
  >(() => null);
  const stableRenderEntry = React.useCallback(
    (e: Entry, demo: boolean, last: boolean) => renderEntryRef.current(e, demo, last),
    []
  );
  const stableRenderGroupChild = React.useCallback(
    (item: GroupSortedItem, last: boolean) => renderGroupChildRef.current(item, last),
    []
  );
  const renderRow = React.useCallback(({ item }: { item: FlowRow }) => {
    if (item.kind === 'today') {
      return (
        <View className="flex-row items-center gap-2 mt-4">
          <View className="flex-1 h-px bg-slate-300" />
          <Text className="text-xs font-bold text-slate-600">Hoje • {dayLabelExtenso(item.day)}</Text>
          <View className="flex-1 h-px bg-slate-300" />
        </View>
      );
    }
    if (item.kind === 'day') {
      return (
        <FlowDayRow
          day={item.day}
          prev={item.prev}
          efet={item.efet}
          adjustCents={item.adjustCents}
          showDaily={item.showDaily}
        />
      );
    }
    if (item.kind === 'groupExpanded' || item.kind === 'invoiceExpanded') {
      // Moldura do expandido (aprovado 2026-12-22 à noite): dentro do
      // card grande do dia, o expandido mora numa moldura bege
      // recuada (borda âmbar fina, raio 16) para começo e fim ficarem
      // óbvios entre parcelados vizinhos; cabeça em tom mais forte,
      // filhos/itens e faixa de pontinhos dentro dela. A casca de
      // fora continua desenhando só o pedaço do card do dia
      // (laterais e, se última linha, base com raio; senão divisória
      // fina para o lançamento seguinte). Um host a mais só na linha
      // expandida; swipe recortado dentro da moldura.
      return (
        <View
          style={{
            borderLeftWidth: 1.5, borderRightWidth: 1.5,
            borderLeftColor: '#CBD5E1', borderRightColor: '#CBD5E1',
            borderBottomWidth: item.last ? 1.5 : 1,
            borderBottomColor: item.last ? '#CBD5E1' : '#EDF1F5',
            borderBottomLeftRadius: item.last ? 18 : 0,
            borderBottomRightRadius: item.last ? 18 : 0,
            overflow: 'hidden', backgroundColor: '#FFFFFF',
            paddingHorizontal: 6, paddingTop: 6, paddingBottom: 6,
          }}
        >
          <View
            style={{
              borderWidth: 1.5, borderColor: '#E3C98F', borderRadius: 16,
              overflow: 'hidden', backgroundColor: '#FBF7EE',
            }}
          >
            {stableRenderEntry(item.entry, item.demo, item.last)}
            {item.kind === 'groupExpanded'
              ? renderGroupChildrenRef.current(item)
              : renderInvoiceChildrenRef.current(item)}
          </View>
        </View>
      );
    }
    return (
      <FlowEntryRow
        entry={item.entry}
        demo={item.demo}
        open={item.open}
        last={item.last}
        renderEntry={stableRenderEntry}
      />
    );
  }, [stableRenderEntry]);

  // ---------- Exclusão FÍSICA (v10) — v21 (bug 4): exige CONFIRMAÇÃO ----------
  const doExcluirTx = async (tx: FlowTx) => {
    try {
      // v12 (UX): CONSOLIDADO → exclusão do GRUPO INTEIRO (linhas à vista +
      // contas fixas criadas dentro + parcelamentos criados dentro).
      if (tx.external_ref_id?.startsWith('MONTH_GROUP:')) {
        await services.monthGroup.undo(tx.id);
      } else if (tx.kind === 'CONSOLIDATED' && tx.source_system !== 'INSTALLMENT') {
        await services.transactions.deleteGroupDeep(tx.id);
      } else {
        // v10: exclusão física — o registro sai de vez do banco de dados.
        // Ocorrência de conta fixa: apaga APENAS esta (o mês entra nas
        // exclusões da regra e não é recriado).
        await services.transactions.deleteTransaction(tx.id);
      }
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v11 (Req 1): exclusão de PARCELA em conta — regra padrão: da parcela em
   *  diante (pagas ficam intactas e o custo total é recalculado).
   *  v21 (bug 4): só roda após a confirmação, que também oferece "apenas esta". */
  const doExcluirParcela = async (info: { planId: string; sequence: number }, onlyOne: boolean) => {
    try {
      await services.installments.cancelFromSequence(info.planId, info.sequence, { onlyOne });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v177: exclusão de CONTA FIXA com escopo — igual à caixa da parcela.
   *  onlyOne = "só este": apaga APENAS esta ocorrência (o mês entra nas
   *  exclusões da regra e não é recriado; a fixa continua nos próximos
   *  meses — a recuperação é ajustar a ocorrência do mês seguinte).
   *  fromHere = "este e os próximos": apaga só as ocorrências PENDING a
   *  partir desta data e encerra a regra (end_date = véspera) — meses já
   *  efetivados ficam, como as parcelas pagas. Sem ruleId não há "próximos":
   *  cai no comportamento de só este. */
  const doExcluirFixa = async (tx: FlowTx, onlyOne: boolean) => {
    try {
      if (onlyOne || !tx.recurrence_rule_id) {
        await services.transactions.deleteTransaction(tx.id);
      } else {
        await services.recurrences.excludePendingFrom(tx.recurrence_rule_id, tx.occurred_on);
      }
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v13: expandir/recolher o grupo consolidado — as LINHAS À VISTA já vêm
   *  carregadas junto com o mês (childrenByGroup); expandir é só estado visual.
   *  BUG 1.B resolvido: a expansão NÃO refaz busca nem acumula linhas — o que
   *  aparece é exatamente o conteúdo real do mês do grupo. */
  const groupTimers = React.useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const invTimers = React.useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Cartão expandido inteiro na vista, pelos DOIS lados (Tiago,
  // 2026-12-22): topo logo abaixo do Resumo visível — título (8+44)
  // + módulos ainda não recolhidos pela rolagem + respiro 16; sem
  // Resumo sobre a lista (busca/módulo único), respiro de 8 — E
  // fundo/faixa de pontinhos livre acima do botão "+". Só olhar o
  // topo deixava a faixa atrás do "+" quando o Resumo estava aberto
  // ou a rolagem assentava no meio do caminho (print do Salário
  // Líquido). Vale para todo consolidado/fatura expandido, com ou
  // sem faixa: quem manda é a altura medida da linha expandida.
  const alinharExpandido = React.useCallback((key: string) => {
    const token = ++expandScrollTokenRef.current;
    hideNameBalloon(); // balão medido na posição antiga não acompanha a rolagem
    const topoResumo = () => {
      const o = resumoOverlayRef.current;
      // Fundo do scroller visível + respiro até o que vem abaixo
      // (12 do topo + peça inteira/fininha + 8 de respiro).
      const scrollerBottom = 12
        + (75 - MONTH_SCROLLER_COLLAPSE_DELTA * scrollerProgress.value) + 8;
      if (o.visible) {
        return scrollerBottom + 44
          + (o.open ? (o.reservaH + 12) * (1 - resumoProgress.value) : 0) + 16;
      }
      if (o.singleVisible) return scrollerBottom + o.singleH + 8;
      return scrollerBottom;
    };
    // Desenho aprovado enxergando o botão INTEIRO (Tiago,
    // 2026-12-22): o "+" tem Ø 66 e o topo dele sobe 17 acima do
    // fim da lista (marginTop -17 no Footer); a faixa de pontinhos
    // (34) termina 44 acima desse topo. Fundo do expandido a
    // 17 + 44 = 61 do fim da lista — corredor livre de 78 para o
    // dedo, sem encostar no "+" nem na bolinha do Fluxo (sobe 3).
    // Se no topo do Resumo a faixa já fica mais longe que isso,
    // manda o Resumo; se cairia mais perto, sobe até os 61.
    const FUNDO_ACIMA_DO_FIM = 61;
    const topoAlvo = (index: number) => {
      const topo = topoResumo();
      try {
        const list = listRef.current;
        const altura = list?.getLayout(index)?.height ?? 0;
        const listaH = list?.getWindowSize().height ?? 0;
        if (!altura || !listaH) return topo;
        const topoFaixa = listaH - FUNDO_ACIMA_DO_FIM - altura;
        return Math.min(topo, topoFaixa);
      } catch {
        return topo;
      }
    };
    // Dois frames: o estado de aberto já pintou e a linha nova
    // (cartão fusão) já tem altura medida antes de rolar.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (expandScrollTokenRef.current !== token) return;
      const corrigir = (passada: number) => {
        if (expandScrollTokenRef.current !== token) return;
        const index = flowRowsRef.current.findIndex((r) => r.key === key);
        if (index < 0) return; // sem filhos/itens: nada expandiu
        const topoVisual = topoAlvo(index);
        // Fechado, a lista vive deslocada -d (reserva constante):
        // alvo em coordenadas de conteúdo = visual - deslocamento.
        const o = resumoOverlayRef.current;
        const shift = o.visible && !o.open ? -(o.reservaH + 12) : 0;
        const topo = topoVisual - shift;
        // Onde o cartão realmente pousou (layout + reserva inicial
        // - rolagem atual): conferir a posição medida, não chutar
        // pelo alvo — a correção anterior lia o Resumo no meio do
        // recolhimento e assentava com a faixa atrás do "+".
        let topoAtual: number | null = null;
        let destino: number | null = null;
        let semRolagemAbaixo = false;
        try {
          const list = listRef.current;
          const layout = list?.getLayout(index);
          if (list && layout) {
            const conteudoY = layout.y + list.getFirstItemOffset();
            topoAtual = conteudoY - resumoScrollY.value;
            destino = Math.max(0, conteudoY - topo);
            // Fim REAL da rolagem: conteúdo + reserva final de 61
            // (paddingBottom) - janela. A conta anterior esquecia
            // a reserva e desistia antes de subir o necessário.
            const maxOffset = list.getFirstItemOffset()
              + list.getChildContainerDimensions().height + 61
              - list.getWindowSize().height;
            semRolagemAbaixo = resumoScrollY.value >= maxOffset - 2;
          }
        } catch {
          topoAtual = null;
        }
        if (topoAtual != null && Math.abs(topoAtual - topo) <= 3) return;
        // Sem rolagem para onde precisa ir: não insiste.
        if (passada > 0 && topoAtual != null && topoAtual > topo && semRolagemAbaixo) return;
        if (passada > 0 && topoAtual != null && topoAtual < topo && resumoScrollY.value <= 2) return;
        if (passada > 0) hideNameBalloon();
        // Rola por OFFSET direto, nunca scrollToIndex: o
        // scrollToIndex do FlashList trava no fim do conteúdo
        // SEM a reserva final (getMaxScrollOffset ignora o
        // paddingBottom) — expandido perto do fim do mês parava
        // com a faixa atrás do "+" mesmo com a conta certa
        // (vídeo 2026-12-22). O offset nativo usa a reserva.
        try {
          if (destino != null) {
            listRef.current?.scrollToOffset({ offset: destino, animated: true });
          }
        } catch {}
        // A rolagem recolhe/expande o Resumo no caminho e a altura
        // medida assenta: confere de novo pelo alvo final (no
        // máximo 4 passadas; dedo assumindo cancela pelo token).
        if (passada < 3) {
          setTimeout(() => {
            if (expandScrollTokenRef.current === token) corrigir(passada + 1);
          }, 620);
        }
      };
      corrigir(0);
    }));
  }, [resumoProgress, resumoScrollY, scrollerProgress, hideNameBalloon]);
  // Recolher da carta (vídeo 2026-12-24): toque e timer parado de
  // 2,5s só MARCAM closing — a carta encolhe em 280ms dentro do
  // PagedChildrenCard e expanded cai no fim (onCloseDone). O
  // timeout de segurança fecha mesmo se a célula reciclar no meio
  // da animação e o callback não voltar.
  const closingTimers = React.useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const finishCloseGroup = React.useCallback((id: string) => {
    if (closingTimers.current[`g:${id}`]) clearTimeout(closingTimers.current[`g:${id}`]);
    setClosing((cur) => (cur[id] ? { ...cur, [id]: false } : cur));
    setExpanded((cur) => (cur[id] ? { ...cur, [id]: false } : cur));
  }, []);
  const startCloseGroup = React.useCallback((id: string) => {
    if (groupTimers.current[id]) clearTimeout(groupTimers.current[id]);
    setClosing((cur) => ({ ...cur, [id]: true }));
    if (closingTimers.current[`g:${id}`]) clearTimeout(closingTimers.current[`g:${id}`]);
    closingTimers.current[`g:${id}`] = setTimeout(() => finishCloseGroup(id), 420);
  }, [finishCloseGroup]);
  const finishCloseInv = React.useCallback((id: string) => {
    if (closingTimers.current[`i:${id}`]) clearTimeout(closingTimers.current[`i:${id}`]);
    setClosingInv((cur) => (cur[id] ? { ...cur, [id]: false } : cur));
    setExpandedInv((cur) => (cur[id] ? { ...cur, [id]: false } : cur));
  }, []);
  const startCloseInv = React.useCallback((id: string) => {
    if (invTimers.current[id]) clearTimeout(invTimers.current[id]);
    setClosingInv((cur) => ({ ...cur, [id]: true }));
    if (closingTimers.current[`i:${id}`]) clearTimeout(closingTimers.current[`i:${id}`]);
    closingTimers.current[`i:${id}`] = setTimeout(() => finishCloseInv(id), 420);
  }, [finishCloseInv]);
  // 2,5s parado recolhe; dedo dentro da carta segura (onHold limpa)
  // e ao soltar/paginar renova (onRenew rearma) — consolidado e
  // fatura inline, mesma carta, mesmo tempo.
  const armGroupTimer = React.useCallback((id: string) => {
    if (groupTimers.current[id]) clearTimeout(groupTimers.current[id]);
    groupTimers.current[id] = setTimeout(() => startCloseGroup(id), CARTA_IDLE_MS);
  }, [startCloseGroup]);
  const holdGroupTimer = React.useCallback((id: string) => {
    if (groupTimers.current[id]) clearTimeout(groupTimers.current[id]);
  }, []);
  const armInvTimer = React.useCallback((id: string) => {
    if (invTimers.current[id]) clearTimeout(invTimers.current[id]);
    invTimers.current[id] = setTimeout(() => startCloseInv(id), CARTA_IDLE_MS);
  }, [startCloseInv]);
  const holdInvTimer = React.useCallback((id: string) => {
    if (invTimers.current[id]) clearTimeout(invTimers.current[id]);
  }, []);
  // Um expandido por vez no Fluxo (Tiago, 2026-12-28): abrir um
  // consolidado/fatura recolhe qualquer outro aberto, com a mesma
  // animação de 280ms; o novo recolhe sozinho em 2,5s parado.
  const closeOtherExpanded = (keepGroupId?: string, keepInvId?: string) => {
    Object.entries(expandedRef.current).forEach(([id, open]) => {
      if (open && id !== keepGroupId) startCloseGroup(id);
    });
    Object.entries(expandedInvRef.current).forEach(([id, open]) => {
      if (open && id !== keepInvId) startCloseInv(id);
    });
  };
  const toggleGroup = (grp: GroupMonth) => {
    const tx = grp.header;
    if (groupTimers.current[tx.id]) clearTimeout(groupTimers.current[tx.id]);
    // Tocou no meio do recolhimento: reabre de volta, sem desmontar.
    if (closing[tx.id]) {
      if (closingTimers.current[`g:${tx.id}`]) clearTimeout(closingTimers.current[`g:${tx.id}`]);
      setClosing((cur) => ({ ...cur, [tx.id]: false }));
      closeOtherExpanded(tx.id);
      armGroupTimer(tx.id);
      return;
    }
    const willOpen = !expanded[tx.id];
    if (willOpen) {
      closeOtherExpanded(tx.id);
      // Grupo aberto recolhe sozinho em 2,5s parado; tocar dentro
      // segura e renova (Tiago, 2026-12-24).
      armGroupTimer(tx.id);
      setExpanded((cur) => ({ ...cur, [tx.id]: true }));
      // Abrindo: topo do cartão na vista, rolando suave.
      alinharExpandido(`grpexpanded:${tx.id}`);
    } else {
      startCloseGroup(tx.id);
    }
  };

  // Status otimista do swipe: o selo vira na hora (só o status da linha;
  // saldo/cards/livro continuam vindo da recarga autoritativa do bump).
  // Falha ao gravar volta a foto anterior; trava por item evita 2º swipe
  // ler o status otimista e disparar escrita concorrente.
  const toggleInFlightRef = React.useRef<Set<string>>(new Set());
  const optimisticStatus = React.useCallback((
    txStatus: Map<string, string>,
    instStatus: Map<string, string>
  ): (() => void) => {
    let previous: { month: string | null; snap: FluxoSnapshot } | null = null;
    setPage((cur) => {
      previous = cur;
      const mapTx = (t: FlowTx) => txStatus.has(t.id) ? { ...t, status: txStatus.get(t.id)! } : t;
      const mapInst = (i: InstAgg) => instStatus.has(i.installmentId)
        ? { ...i, status: instStatus.get(i.installmentId)! } : i;
      // Só o grupo que contém id alterado é clonado: os demais mantêm
      // identidade e a linha memoizada não repinta (efetivar = 1 linha).
      const groupMonths: Record<string, GroupMonth> = {};
      for (const [gid, grp] of Object.entries(cur.snap.groupMonths)) {
        const afetado =
          txStatus.has(grp.header.id) ||
          grp.occurrences.some((t) => txStatus.has(t.id)) ||
          grp.installments.some((i) => instStatus.has(i.installmentId));
        groupMonths[gid] = afetado
          ? {
              ...grp,
              header: mapTx(grp.header),
              occurrences: grp.occurrences.map(mapTx),
              installments: grp.installments.map(mapInst),
            }
          : grp;
      }
      const childrenMap: Record<string, FlowTx[]> = {};
      for (const [gid, list] of Object.entries(cur.snap.childrenMap)) {
        childrenMap[gid] = list.some((t) => txStatus.has(t.id)) ? list.map(mapTx) : list;
      }
      return {
        ...cur,
        snap: {
          ...cur.snap,
          txs: cur.snap.txs.map(mapTx),
          accountInst: cur.snap.accountInst.map(mapInst),
          groupMonths,
          childrenMap,
        },
      };
    });
    return () => { if (previous) setPage(previous); };
  }, []);

  /** v13 (2.B): status do GRUPO — a ação vale para TODO o agrupamento contido
   *  no card (linhas à vista + ocorrências de fixas em conta + parcelas em
   *  conta; itens de CARTÃO não entram — são pagos pela fatura). */
  const toggleGroupPayment = async (grp: GroupMonth) => {
    const children = childrenMap[grp.header.id] ?? [];
    const info = groupStatusInfo(grp, children);
    if (!info) return;
    const next = !info.allDone;
    const { txs, insts } = groupStatusItems(grp, children);
    const guardKey = `group:${grp.header.id}`;
    if (toggleInFlightRef.current.has(guardKey)) return;
    toggleInFlightRef.current.add(guardKey);
    const rollback = optimisticStatus(
      new Map(txs.map((t) => [t.id, next ? 'CONFIRMED' : 'PENDING'])),
      new Map(insts.map((i) => [i.installmentId, next ? 'PAID' : 'PENDING']))
    );
    try {
      // v87 (BUG MÉDIA): o grupo era marcado item a item SEM transação — uma
      // falha no meio deixava o grupo PARCIALMENTE pago. Agora é tudo ou nada.
      await services.transactions.inTransaction(async () => {
        for (const t of txs) {
          // Contabiliza na data real da efetivação (hoje); o lançamento
          // continua na data prevista no Fluxo (Tiago, 2026-12-30).
          await services.transactions.setPaymentStatus(
            t.id, next, next ? { effectiveDate: todaySP() } : {}
          );
        }
        for (const i of insts) {
          // Parcela do grupo cai na data do grupo (15/12), igual às linhas —
          // não hoje (senão o saldo cai antes da hora, Tiago 2026-12-12).
          await services.installments.setPaymentStatus(i.installmentId, next, grp.header.occurred_on);
        }
      });
      bump();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      toggleInFlightRef.current.delete(guardKey);
    }
  };

  /** v9: alternar Pago/Não pago (despesa) e Recebido/Não recebido (receita). */
  const togglePayment = async (tx: FlowTx, child = false) => {
    const nowPaid = tx.status !== 'PENDING';
    const guardKey = `tx:${tx.id}`;
    if (toggleInFlightRef.current.has(guardKey)) return;
    toggleInFlightRef.current.add(guardKey);
    const rollback = optimisticStatus(
      new Map([[tx.id, nowPaid ? 'PENDING' : 'CONFIRMED']]), new Map()
    );
    try {
      // Contabiliza na data real da efetivação (hoje) — simples ou linha
      // filha: o dinheiro mexeu hoje e o saldo acompanha; o lançamento
      // continua na data prevista no Fluxo (Tiago, 2026-12-30).
      await services.transactions.setPaymentStatus(
        tx.id,
        !nowPaid,
        !nowPaid ? { effectiveDate: todaySP() } : {}
      );
      bump();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      toggleInFlightRef.current.delete(guardKey);
    }
  };

  const amountColor = (tx: FlowTx) =>
    tx.type === 'INCOME' ? 'text-emerald-600' : tx.type === 'TRANSFER' ? 'text-slate-600' : 'text-rose-600';

  /** v89: alterna Transferido/Não transferido da transferência do plano. */
  const toggleTransfer = async (tx: FlowTx) => {
    const nowTransferred = tx.status !== 'CONFIRMED';
    const guardKey = `tx:${tx.id}`;
    if (toggleInFlightRef.current.has(guardKey)) return;
    toggleInFlightRef.current.add(guardKey);
    const rollback = optimisticStatus(
      new Map([[tx.id, nowTransferred ? 'PENDING' : 'CONFIRMED']]), new Map()
    );
    try {
      await services.transactions.setTransferStatus(tx.id, nowTransferred, nowTransferred ? { effectiveDate: todaySP() } : {});
      bump();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      toggleInFlightRef.current.delete(guardKey);
    }
  };

  /** v10: toggle Pago/Não pago das PARCELAS em conta (mesmo visual dos comuns). */
  const toggleInstallment = async (inst: InstAgg) => {
    const guardKey = `inst:${inst.installmentId}`;
    if (toggleInFlightRef.current.has(guardKey)) return;
    toggleInFlightRef.current.add(guardKey);
    const rollback = optimisticStatus(
      new Map(),
      new Map([[inst.installmentId, inst.status !== 'PAID' ? 'PAID' : 'PENDING']])
    );
    try {
      await services.installments.setPaymentStatus(inst.installmentId, inst.status !== 'PAID');
      bump();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      toggleInFlightRef.current.delete(guardKey);
    }
  };

  /** v11 (Req 1): pode alterar? lançamentos SIMPLES (conta, transferência, fixa,
   *  OFX), LINHAS de grupo, o PRÓPRIO GRUPO e o CABEÇALHO do parcelamento. */
  const canEdit = (tx: FlowTx) =>
    tx.status !== 'VOIDED' && (tx.kind === 'SIMPLE' || isGroup(tx) || tx.source_system === 'INSTALLMENT');

  /** v68: desfazer o pagamento da fatura — estorna todos os pagamentos
   *  registrados (a fatura volta a dever e as parcelas quitadas reabrem). */
  const doUndoInvoice = async (inv: InvoiceAgg) => {
    try {
      const detail = await services.invoices.getInvoiceDetail(inv.invoiceId);
      const payments = detail?.payments ?? [];
      if (payments.length === 0) return;
      await services.transactions.inTransaction(async () => {
        for (const p of payments) await services.invoices.deletePayment(p.id);
      });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  // Ações estáveis por id: o onPress de cada linha não nasce de novo a
  // cada desenho — despacha pelo id para o dado atual (ref). É o que
  // deixa a linha memoizada pular redesenho alheio.
  const txById = React.useMemo(() => {
    const m = new Map<string, FlowTx>();
    for (const t of txs) m.set(t.id, t);
    for (const list of Object.values(childrenMap)) for (const t of list) m.set(t.id, t);
    for (const g of Object.values(groupMonths)) {
      m.set(g.header.id, g.header);
      for (const t of g.occurrences) m.set(t.id, t);
    }
    return m;
  }, [txs, childrenMap, groupMonths]);
  const instById = React.useMemo(() => {
    const m = new Map<string, InstAgg>();
    for (const i of accountInst) m.set(i.installmentId, i);
    for (const g of Object.values(groupMonths)) for (const i of g.installments) m.set(i.installmentId, i);
    return m;
  }, [accountInst, groupMonths]);
  const rowHandlersRef = React.useRef({ togglePayment, toggleTransfer, toggleGroupPayment, toggleGroup, toggleInstallment, doUndoInvoice });
  rowHandlersRef.current = { togglePayment, toggleTransfer, toggleGroupPayment, toggleGroup, toggleInstallment, doUndoInvoice };
  const paintedMonthRefForActions = React.useRef(paintedMonth);
  paintedMonthRefForActions.current = paintedMonth;
  const txByIdRef = React.useRef(txById); txByIdRef.current = txById;
  const instByIdRef = React.useRef(instById); instByIdRef.current = instById;
  const groupByIdRef = React.useRef(groupMonths); groupByIdRef.current = groupMonths;
  const invoiceByIdRef = React.useRef(invoicesDue); invoiceByIdRef.current = invoicesDue;
  const txPrimaryPress = React.useCallback((id: string, child: boolean) => {
    const tx = txByIdRef.current.get(id); if (!tx) return;
    if (tx.type === 'TRANSFER') void rowHandlersRef.current.toggleTransfer(tx);
    else void rowHandlersRef.current.togglePayment(tx, child);
  }, []);
  const txAlterarPress = React.useCallback((id: string) => {
    const tx = txByIdRef.current.get(id); if (!tx) return;
    if (tx.source_system === 'INSTALLMENT' && tx.plan_id) {
      router.push({ pathname: '/plano/[id]', params: { id: tx.plan_id } });
    } else {
      router.push({ pathname: '/lancamento', params: { edit: tx.id } });
    }
  }, []);
  const txExcluirPress = React.useCallback((id: string) => {
    const tx = txByIdRef.current.get(id); if (!tx) return;
    if (tx.kind === 'CONSOLIDATED' && tx.source_system !== 'INSTALLMENT') setConfirm({ kind: 'group', tx });
    else if (tx.source_system === 'RECURRENCE' || tx.recurrence_rule_id) setConfirm({ kind: 'fixa', tx });
    else setConfirm({ kind: 'tx', tx });
  }, []);
  const txMenuPress = React.useCallback((id: string) => {
    const tx = txByIdRef.current.get(id); if (!tx) return;
    setRowMenu({ title: tx.description, dupId: tx.id });
  }, []);
  const groupPrimaryPress = React.useCallback((id: string) => {
    const grp = groupByIdRef.current[id]; if (grp) void rowHandlersRef.current.toggleGroupPayment(grp);
  }, []);
  const groupTogglePress = React.useCallback((id: string) => {
    const grp = groupByIdRef.current[id]; if (!grp) return;
    // Recolhendo: balão não repete (só no abrir) e some se estiver na tela.
    if (expandedRef.current[id]) {
      suppressNameBalloon(grp.header.description);
      hideNameBalloon();
    }
    rowHandlersRef.current.toggleGroup(grp);
  }, [suppressNameBalloon, hideNameBalloon]);
  const groupAlterarPress = React.useCallback((id: string) => {
    const grp = groupByIdRef.current[id];
    if (grp?.header.external_ref_id?.startsWith('MONTH_GROUP:')) {
      router.push({ pathname: '/grupo-mes/[id]', params: { id } });
      return;
    }
    router.push({ pathname: '/lancamento', params: { edit: id, month: paintedMonthRefForActions.current ?? undefined } });
  }, []);
  const groupAjustePress = React.useCallback((id: string) => {
    const grp = groupByIdRef.current[id]; if (!grp) return;
    router.push({ pathname: '/ajustar-parcelas/[id]', params: { id, grupo: '1', nome: grp.header.description } });
  }, []);
  const invoicePrimaryPress = React.useCallback((id: string) => {
    const inv = invoiceByIdRef.current.find((i) => i.invoiceId === id); if (!inv) return;
    const paid = inv.liveStatus === 'PAID' && inv.dueCents === 0 && inv.paidCents > 0;
    if (paid) void rowHandlersRef.current.doUndoInvoice(inv);
    else router.push(`/cartoes/${inv.cardId}/fatura/${inv.referenceMonth}/pagamento`);
  }, []);
  const invoiceOpenPress = React.useCallback((id: string) => {
    const inv = invoiceByIdRef.current.find((i) => i.invoiceId === id); if (!inv) return;
    router.push(`/cartoes/${inv.cardId}/fatura/${inv.referenceMonth}`);
  }, []);
  // Alterna pelo estado ATUAL: clicar de novo recolhe, sem depender
  // do isOpen capturado no desenho anterior da linha memoizada.
  const invoiceTogglePress = React.useCallback((id: string) => {
    // Tocou no meio do recolhimento: reabre de volta, sem desmontar.
    if (closingInvRef.current[id]) {
      if (closingTimers.current[`i:${id}`]) clearTimeout(closingTimers.current[`i:${id}`]);
      setClosingInv((cur) => ({ ...cur, [id]: false }));
      closeOtherExpanded(undefined, id);
      armInvTimer(id);
      return;
    }
    const willOpen = !expandedInvRef.current[id];
    if (!willOpen) {
      const inv = invoiceByIdRef.current.find((i) => i.invoiceId === id);
      if (inv) suppressNameBalloon(`Fatura ${inv.cardName}`);
      hideNameBalloon();
      // Recolhe devagar, igual à carta do consolidado.
      startCloseInv(id);
      return;
    }
    closeOtherExpanded(undefined, id);
    armInvTimer(id);
    setExpandedInv((cur) => ({ ...cur, [id]: true }));
    alinharExpandido(`invexpanded:${id}`);
  }, [suppressNameBalloon, hideNameBalloon, alinharExpandido, startCloseInv, armInvTimer]);
  const instPrimaryPress = React.useCallback((id: string) => {
    const inst = instByIdRef.current.get(id); if (inst) void rowHandlersRef.current.toggleInstallment(inst);
  }, []);
  const instAlterarPress = React.useCallback((id: string) => {
    const inst = instByIdRef.current.get(id); if (!inst) return;
    router.push({ pathname: '/plano/[id]', params: { id: inst.planId, seq: String(inst.sequenceNumber) } });
  }, []);
  const instAjustePress = React.useCallback((id: string) => {
    const inst = instByIdRef.current.get(id); if (!inst) return;
    router.push({ pathname: '/ajustar-parcelas/[id]', params: { id: inst.planId } });
  }, []);
  const instExcluirPress = React.useCallback((id: string) => {
    const inst = instByIdRef.current.get(id); if (!inst) return;
    setConfirm({ kind: 'parcela', planId: inst.planId, sequence: inst.sequenceNumber, description: inst.description });
  }, []);

  // ---------- v68: ações de swipe (direita = efetivar/desfazer) ----------
  const primaryForTx = (tx: FlowTx, child = false): SwipeAction | null => {
    if (tx.status === 'VOIDED' || tx.card_id) return null;
    const done = tx.status === 'CONFIRMED';
    if (tx.type === 'TRANSFER') {
      return {
        label: done ? 'Desfazer' : 'Transferir',
        bgClass: done ? 'bg-slate-400' : 'bg-slate-700',
        onPress: () => txPrimaryPress(tx.id, child),
      };
    }
    if (tx.kind !== 'SIMPLE') return null;
    if (tx.type === 'INCOME') {
      return {
        label: done ? 'Desfazer' : 'Receber',
        bgClass: done ? 'bg-slate-400' : 'bg-emerald-600',
        onPress: () => txPrimaryPress(tx.id, child),
      };
    }
    if (tx.type === 'EXPENSE') {
      return {
        label: done ? 'Desfazer' : 'Pagar',
        bgClass: done ? 'bg-slate-400' : 'bg-rose-600',
        onPress: () => txPrimaryPress(tx.id, child),
      };
    }
    return null;
  };

  const leftActionsForTx = (tx: FlowTx, child: boolean): SwipeAction[] => {
    const out: SwipeAction[] = [];
    if (canEdit(tx)) out.push({ label: 'Alterar', bgClass: 'bg-slate-700', onPress: () => txAlterarPress(tx.id) });
    if (!child) {
      out.push({ label: 'Excluir', bgClass: 'bg-rose-600', onPress: () => txExcluirPress(tx.id) });
    }
    return out;
  };

  const txStatus = (tx: FlowTx): { text?: string; cls?: string } => {
    if (tx.status === 'VOIDED') return { text: 'Excluído' };
    if (tx.type === 'TRANSFER') return { text: tx.status === 'CONFIRMED' ? 'Transferido' : 'A transferir' };
    if (tx.kind !== 'SIMPLE' || tx.card_id) return {};
    if (tx.status === 'CONFIRMED') return { text: tx.type === 'INCOME' ? 'Recebido' : 'Pago' };
    if (tx.type === 'EXPENSE' && tx.occurred_on < today) {
      return { text: 'Venceu', cls: 'text-rose-600 font-semibold' };
    }
    // v116 — não efetivado volta a aparecer: "Não pago" / "Não recebido".
    return { text: tx.type === 'INCOME' ? 'Não recebido' : 'Não pago' };
  };

  const txSubtitle = (tx: FlowTx): string => {
    const cat = tx.category_name ?? '';
    const acc =
      tx.type === 'TRANSFER'
        ? [tx.account_name, tx.transfer_account_name].filter(Boolean).join(' → ')
        : (tx.account_name ?? tx.card_name ?? '');
    return [cat, acc].filter(Boolean).join(' · ');
  };

  const txAccent = (tx: FlowTx, settled: boolean): string => {
    if (settled) return 'bg-slate-300';
    if (tx.type === 'INCOME') return 'bg-emerald-500';
    if (tx.type === 'TRANSFER') return 'bg-slate-600';
    return 'bg-rose-500';
  };

  /** Linha padrão + gesto: todo card de lançamento passa por aqui. */
  /** Asterisco do dia útil — parcela: compara o vencimento com a data nominal da regra do plano. */
  const installmentShifted = (inst: InstAgg): boolean => {
    if (!inst.firstDueDate || inst.startSequence == null) return false;
    const offset = inst.sequenceNumber - inst.startSequence;
    const stepDays = inst.stepDays && inst.stepDays > 0 ? inst.stepDays : null;
    const stepMonths = Math.max(1, inst.stepMonths ?? 1);
    const nominal = stepDays
      ? addDays(inst.firstDueDate, offset * stepDays)
      : addMonths(inst.firstDueDate, offset * stepMonths);
    return wasShiftedToBusinessDay(nominal, inst.dueDate);
  };

  /** Asterisco do dia útil — conta fixa: compara a data com o dia da regra. */
  const fixedShifted = (tx: FlowTx): boolean => {
    if (tx.source_system !== 'RECURRENCE' && !tx.recurrence_rule_id) return false;
    const day = tx.rule_day_of_month;
    const month = monthOf(tx.occurred_on);
    if (day != null) {
      const nominalThis = dayInMonth(month, Math.min(day, lastDayNumberOf(month)));
      const prevMonth = monthAdd(month, -1);
      const nominalPrev = dayInMonth(prevMonth, Math.min(day, lastDayNumberOf(prevMonth)));
      if (wasShiftedToBusinessDay(nominalThis, tx.occurred_on) || wasShiftedToBusinessDay(nominalPrev, tx.occurred_on)) return true;
    }
    const stepDays = tx.rule_step_days;
    const start = tx.rule_start_date;
    if (stepDays && stepDays > 0 && start) {
      for (const back of [1, 2]) {
        const d = addDays(tx.occurred_on, -back);
        if (d >= start && daysBetween(start, d) % stepDays === 0 && wasShiftedToBusinessDay(d, tx.occurred_on)) return true;
      }
    }
    return false;
  };

  const renderFlowRow = (a: {
    key: string;
    dashed?: boolean;
    longPress?: (() => void) | null;
    disabled?: boolean;
    arrow?: { open: boolean; onPress: () => void; label: string } | null;
    title: string;
    voided?: boolean;
    subtitle: string;
    statusText?: string | null;
    statusClassName?: string;
    statusTone?: 'income' | 'expense' | 'neutral' | 'warning';
    statusSolid?: boolean;
    /** Asterisco vermelho no meio do chip do status — vencimento empurrado para o dia útil. */
    statusMark?: boolean;
    subLeading?: React.ReactNode | null;
    onBodyPress?: (() => void) | null;
    amount: string;
    amountClass?: string;
    accentClass?: string;
    settled?: boolean;
    overdue?: boolean;
    primary?: SwipeAction | null;
    actions?: SwipeAction[];
    demo?: boolean;
    footer?: React.ReactNode | null;
    footerOpen?: boolean;
    attachedBelow?: boolean;
    fusedBelow?: boolean;
    flat?: boolean;
    flatLast?: boolean;
    dayLast?: boolean;
    leading?: React.ReactNode | null;
    expandTone?: string;
  }) => (
    <FlowSwipeRow
      key={a.key}
      primary={a.primary ?? null}
      actions={a.actions ?? []}
      demo={a.demo}
      onDemoDone={markSwipeHintSeen}
      // Consolidado em um card só: filho desliza dentro do card
      // (ações grudadas, sem vão); cabeçalho aberto cola nos filhos.
      integrated={!!a.flat || !!a.fusedBelow || a.dayLast != null}
      integratedLast={!!a.dayLast}
      attachedBelow={!!a.attachedBelow}
    >
      <LancamentoRow
        settled={a.settled}
        overdue={a.overdue}
        dashed={a.dashed}
        longPress={a.longPress}
        disabled={a.disabled}
        arrow={a.arrow}
        title={a.title}
        voided={a.voided}
        subtitle={a.subtitle}
        statusText={a.statusText}
        statusClassName={a.statusClassName}
        statusTone={a.statusTone}
        statusSolid={a.statusSolid}
        statusMark={a.statusMark}
        subLeading={a.subLeading}
        onBodyPress={a.onBodyPress}
        amount={a.amount}
        amountClass={a.amountClass}
        accentClass={a.accentClass}
        swipeHint={!a.flat && !a.fusedBelow && a.dayLast == null}
        footer={a.footer}
        footerOpen={a.footerOpen}
        attachedBelow={a.attachedBelow}
        fusedBelow={a.fusedBelow}
        flat={a.flat}
        flatLast={a.flatLast}
        daySegment={a.dayLast == null ? undefined : a.dayLast ? 'last' : 'middle'}
        compact
        leading={a.leading}
        expandTone={a.expandTone}
        onShowFullName={showNameBalloon}
        onHideFullName={hideNameBalloon}
      />
    </FlowSwipeRow>
  );

  /** v14: MESMO card para todo lançamento comum (à vista, fixa, transferência,
   *  OFX, NFC-e e as LINHAS do grupo — com recuo tracejado). */
  const renderTxCard = (tx: FlowTx, opts: { child?: boolean; childLast?: boolean; demo?: boolean; dayLast?: boolean } = {}) => {
    // Continuação do consolidado (Tiago, 2026-12-29): linha histórica
    // dentro do grupo desenha IGUAL dezembro — parcela vira pílula
    // X/N com nome limpo, fixa ganha o símbolo de fixa, subtítulo sem
    // o prefixo da conta histórica.
    const hist = (opts.child && tx.parent_transaction_id?.startsWith('hist-cons-')) ||
        (tx.account_name?.startsWith('Histórico • ') && /\d+\/\d+$/.test(tx.description))
      ? tx.description.match(/^(.*?)\s+(\d+)\/(\d+)$/)
      : null;
    const hasPill = (tx.plan_total_installments != null && tx.plan_total_installments > 1) || !!hist;
    // Marcadores do item interno (bolinha ✓ de conta fixa / selo X/N de parcela)
    // à esquerda do subtítulo — nunca mais viram chips.
    const settled = isTxSettled(tx);
    const leading = hasPill ? (
      <InstallmentPill current={hist ? Number(hist[2]) : (tx.plan_paid_count ?? 0) + 1} total={hist ? Number(hist[3]) : tx.plan_total_installments ?? 1} settled={settled} income={tx.type === 'INCOME'} compact />
    ) : tx.source_system === 'RECURRENCE' || tx.recurrence_rule_id || (opts.child && tx.parent_transaction_id?.startsWith('hist-cons-')) ? (
      <FlowSymbol kind="fixed" settled={settled} overdue={!settled && tx.type === 'EXPENSE' && tx.occurred_on < today} />
    ) : (
      <FlowSymbol kind="cash" settled={settled} overdue={!settled && tx.type === 'EXPENSE' && tx.occurred_on < today} />
    );
    const status = txStatus(tx);
    const overdue = !settled && tx.type === 'EXPENSE' && tx.occurred_on < today;
    return renderFlowRow({
      key: tx.id,
      flat: opts.child,
      flatLast: opts.childLast,
      dayLast: opts.child ? undefined : opts.dayLast,
      dashed: opts.child,
      longPress: opts.child ? null : () => txMenuPress(tx.id),
      settled,
      overdue,
      title: hist ? hist[1] : tx.description,
      voided: tx.status === 'VOIDED',
      subtitle: hist
        ? (tx.account_name ?? '').replace(/^Histórico • /, '')
        : txSubtitle(tx).replace('Histórico • ', ''),
      statusText: status.text,
      statusClassName: status.cls,
      statusTone: tx.type === 'INCOME' ? 'income' : tx.type === 'EXPENSE' ? 'expense' : 'neutral',
      statusMark: fixedShifted(tx),
      leading,
      amount: `${tx.type === 'INCOME' ? '+' : tx.type === 'TRANSFER' ? '⇄ ' : '−'}${formatBRL(tx.amount_cents)}`,
      amountClass: `${amountColor(tx)} ${tx.status === 'VOIDED' ? 'line-through opacity-50' : ''}`,
      accentClass: overdue ? 'bg-rose-600' : txAccent(tx, settled),
      // v201.1 — linha filha simples efetiva sozinha no swipe para a
      // direita (Receber/Pagar/Desfazer); esquerda continua sem nada e
      // Alterar/Excluir seguem só no cabeçalho do grupo.
      primary:
        opts.child && (tx.kind !== 'SIMPLE' || tx.type === 'TRANSFER')
          ? null
          : primaryForTx(tx, !!opts.child),
      actions: opts.child ? [] : leftActionsForTx(tx, !!opts.child),
      demo: opts.demo,
    });
  };

  /** v14 → v68: consolidado — cor pelo SALDO do grupo (positivo verde,
   *  negativo vermelho, quitado cinza), valor sem o prefixo "Saldo:" e seta à
   *  esquerda. v109: itens internos mantêm a própria cor e NÃO deslizam —
   *  o comando (efetivar, alterar, excluir) é só do CABEÇALHO do grupo. */
  const renderGroupCard = (grp: GroupMonth, opts: { demo?: boolean; dayLast?: boolean } = {}) => {
    const tx = grp.header;
    const children = childrenMap[tx.id] ?? [];
    const { debits, credits } = totalsByGroupV48.get(grp.header.id) ?? groupMonthTotals(grp);
    const groupSaldo = credits - debits;
    const info = groupStatusInfo(grp, children);
    const settled = tx.status !== 'VOIDED' && !!info?.allDone;
    const amountClass = settled
      ? 'text-slate-400'
      : groupSaldo > 0
        ? 'text-emerald-600'
        : groupSaldo < 0
          ? 'text-rose-600'
          : 'text-slate-500';
    const overdue = !settled && groupSaldo < 0 && normalizeYmd(groupMonthDate(grp)) < today;
    const accentClass = settled
      ? 'bg-slate-300'
      : overdue
        ? 'bg-rose-600'
        : groupSaldo > 0
          ? 'bg-emerald-500'
          : groupSaldo < 0
            ? 'bg-rose-500'
          : 'bg-slate-400';
    // Itens EXATOS do mês — e, na busca, só os que combinam (ou todos quando o
    // próprio cabeçalho combinou). O grupo aparece sempre expandido na busca.
    const itemCount = (grp.isHeaderMonth ? tx.child_count : 0) + grp.occurrences.length + grp.installments.length;
    const search = searchIndex?.groups[tx.id];
    const isOpen = !!search || !!expanded[tx.id];
    const primary: SwipeAction | null =
      !info || tx.status === 'VOIDED'
        ? null
        : info.allDone
          ? { label: 'Desfazer', bgClass: 'bg-slate-400', onPress: () => groupPrimaryPress(tx.id) }
          : groupSaldo > 0
            ? { label: 'Receber saldo', bgClass: 'bg-emerald-600', onPress: () => groupPrimaryPress(tx.id) }
            : groupSaldo < 0
              ? { label: 'Pagar saldo', bgClass: 'bg-rose-600', onPress: () => groupPrimaryPress(tx.id) }
              : { label: 'Efetivar', bgClass: 'bg-slate-600', onPress: () => groupPrimaryPress(tx.id) };
    // Ajuste de parcelas na cabeça do card — duas situações (decisão dele
    // em 2026-12-12):
    //  · PARCELAMENTO PURO: grupo só de parcelas (sem fixa nem à vista) —
    //    Ajuste no cabeçalho, e o ajuste reflete para todos os componentes
    //    de despesa (ex.: Financiamento = Juros + Amortização + Seguro).
    //  · CONSOLIDADO FIXO COM PARCELAMENTO (grupo misto): sem Ajuste no
    //    cabeçalho; o Ajuste fica só na linha parcelada (individual).
    const headerChildren = grp.isHeaderMonth ? children : [];
    const pureInstallmentGroup =
      grp.installments.length > 0 &&
      grp.occurrences.length === 0 &&
      headerChildren.length === 0 &&
      grp.installments.some((i) => i.type !== 'INCOME');
    const actions: SwipeAction[] = [
      {
        label: 'Alterar',
        bgClass: 'bg-slate-700',
        onPress: () => groupAlterarPress(tx.id),
      },
      ...(pureInstallmentGroup
        ? [
            {
              label: 'Ajuste',
              bgClass: 'bg-violet-600',
              onPress: () => groupAjustePress(tx.id),
            } as SwipeAction,
          ]
        : []),
      { label: 'Excluir', bgClass: 'bg-rose-600', onPress: () => txExcluirPress(tx.id) },
    ];
    // Parcela atual/total na cabeça do parcelamento puro (pedido dele em
    // 2026-12-12): o selo 103/360 dos componentes de despesa — o de maior
    // total manda quando os componentes diferem.
    const expenseInsts = grp.installments.filter((i) => i.type !== 'INCOME');
    const headInst = pureInstallmentGroup && expenseInsts.length > 0
      ? expenseInsts.reduce((a, b) => (b.totalInstallments > a.totalInstallments ? b : a))
      : null;
    // Cabeçalho histórico do parcelamento puro também leva a pílula,
    // igual dezembro (116/360 em novembro).
    const histHead = !headInst && (tx.id.startsWith('hist-cons-') || tx.external_ref_id?.startsWith('MONTH_GROUP:'))
      ? grp.installments
          .filter((i) => i.type !== 'INCOME')
          .map((i) => ({ current: i.sequenceNumber, total: i.totalInstallments }))
          .sort((a, b) => b.total - a.total)[0] ??
        headerChildren
          .filter((c) => c.type !== 'INCOME')
          .map((c) => c.description.match(/(\d+)\/(\d+)$/))
          .filter(Boolean)
          .map((m) => ({ current: Number(m![1]), total: Number(m![2]) }))
          .sort((a, b) => b.total - a.total)[0] ?? null
      : null;
    // Filhos abertos são linhas próprias da lista (flowRows), não
    // conteúdo desta célula — ver FlowRow/groupChildren.
    return renderFlowRow({
          key: tx.id,
          arrow: {
            open: isOpen,
            onPress: () => groupTogglePress(tx.id),
            label: isOpen ? `Recolher grupo ${tx.description}` : `Expandir grupo ${tx.description}`,
          },
          voided: tx.status === 'VOIDED',
          settled,
          overdue,
          title: tx.description,
          subtitle: `Saldo do grupo · ${itemCount} ${itemCount === 1 ? 'item' : 'itens'}`,
          leading: headInst ? (
            <InstallmentPill current={headInst.sequenceNumber} total={headInst.totalInstallments} settled={settled} income={groupSaldo > 0} compact />
          ) : histHead ? (
            <InstallmentPill current={histHead.current} total={histHead.total} settled={settled} income={groupSaldo > 0} compact />
          ) : (
            <FlowSymbol kind="group" settled={settled} fused={isOpen && itemCount > 0} />
          ),
          expandTone: settled ? '#94A3B8' : groupSaldo > 0 ? '#059669' : '#E11D48',
          // Tocar no corpo do consolidado também expande/recolhe (não só
          // os pontinhos); nome cortado continua mostrando o balão.
          onBodyPress: () => groupTogglePress(tx.id),
          // v116 — grupo também mostra status: pelo sinal do saldo.
          statusText: settled
            ? (groupSaldo > 0 ? 'Recebido' : groupSaldo < 0 ? 'Pago' : 'Efetivado')
            : overdue
              ? 'Venceu'
              : (groupSaldo > 0 ? 'Não recebido' : 'Não pago'),
          statusTone: groupSaldo > 0 ? 'income' : groupSaldo < 0 ? 'expense' : 'neutral',
          amount: formatBRL(groupSaldo),
          amountClass,
          accentClass,
          primary,
          actions,
          demo: opts.demo,
          longPress: () => txMenuPress(tx.id),
          attachedBelow: isOpen && itemCount > 0,
          fusedBelow: isOpen && itemCount > 0,
          // Aberto, quem desenha a borda é a casca do expandido;
          // fechado, a linha desenha o seu pedaço do card do dia.
          dayLast: isOpen && itemCount > 0 ? undefined : opts.dayLast,
        });
  };

  /** v9 → v68: fatura do cartão — mesma linha, ícone de cartão, cor vermelha
   *  (cinza quando quitada) e swipe para pagar/desfazer. */
  const renderInvoiceCard = (inv: InvoiceAgg, opts: { demo?: boolean; dayLast?: boolean } = {}) => {
    const search = searchIndex?.invoices[inv.invoiceId];
    const isOpen = !!search || !!expandedInv[inv.invoiceId];
    const paid = inv.liveStatus === 'PAID' && inv.dueCents === 0 && inv.paidCents > 0;
    const partial = !paid && inv.paidCents > 0 && inv.dueCents > 0;
    const overdue = !paid && (inv.liveStatus === 'OVERDUE' || normalizeYmd(inv.dueDate) < today);
    const primary: SwipeAction = paid
      ? { label: 'Desfazer', bgClass: 'bg-slate-400', onPress: () => invoicePrimaryPress(inv.invoiceId) }
      : {
          label: 'Pagar Fatura',
          bgClass: 'bg-rose-600',
          onPress: () => invoicePrimaryPress(inv.invoiceId),
        };
    const actions: SwipeAction[] = [
      {
        label: 'Alterar',
        bgClass: 'bg-slate-700',
        onPress: () => invoiceOpenPress(inv.invoiceId),
      },
    ];
    return renderFlowRow({
      key: `inv-${inv.invoiceId}`,
      arrow: {
        open: isOpen,
        onPress: () => invoiceTogglePress(inv.invoiceId),
        label: isOpen ? `Recolher fatura ${inv.cardName}` : `Ver lançamentos da fatura ${inv.cardName}`,
      },
      leading: <FlowSymbol kind="invoice" settled={paid} fused={isOpen} />,
      expandTone: paid ? '#94A3B8' : '#E11D48',
      // Toque no corpo expande a faturinha inline (pontinhos são só
      // desenho, dono único é o card); fatura completa pelo rodapé.
      onBodyPress: () => invoiceTogglePress(inv.invoiceId),
      title: `Fatura ${inv.cardName}`,
      settled: paid,
      overdue,
      subtitle: paid
        ? `Paga em ${ymdToBr(inv.paidOn ?? inv.displayDate).slice(0, 5)} · Vence ${ymdToBr(inv.dueDate).slice(0, 5)} · ${inv.items.length} ${inv.items.length === 1 ? 'item' : 'itens'}`
        : partial
          ? `Vence ${ymdToBr(inv.dueDate).slice(0, 5)} · Falta ${formatBRL(inv.dueCents)} · ${inv.items.length} ${inv.items.length === 1 ? 'item' : 'itens'}`
          : `Vence ${ymdToBr(inv.dueDate).slice(0, 5)} · ${inv.items.length} ${inv.items.length === 1 ? 'item' : 'itens'}`,
      // Status inteligente (pedido do Tiago): quitada cinza, parcial
      // âmbar, aberta/fechada/vencida vermelha sólida.
      statusText: paid || inv.liveStatus === 'PAID'
        ? 'Quitada'
        : partial || inv.liveStatus === 'PARTIALLY_PAID'
          ? 'Parcial'
          : inv.liveStatus === 'CLOSED'
            ? 'Fechada'
            : inv.liveStatus === 'OVERDUE'
              ? 'Vencida'
              : 'Aberta',
      statusTone: partial || inv.liveStatus === 'PARTIALLY_PAID' ? 'warning' : 'expense',
      statusSolid: !paid,
      amount: `−${formatBRL(paid ? inv.totalCents : inv.dueCents)}`,
      amountClass: paid ? undefined : 'text-rose-600',
      accentClass: paid ? 'bg-slate-300' : overdue ? 'bg-rose-600' : 'bg-rose-500',
      primary,
      actions,
      demo: opts.demo,
      // Aberta, o cabeçalho mora dentro do cartão fusão (casca única
      // em renderRow/invoiceExpanded), separado dos itens só pela
      // linha pontilhada — igual ao consolidado aprovado.
      attachedBelow: isOpen,
      fusedBelow: isOpen,
      dayLast: isOpen ? undefined : opts.dayLast,
    });
  };

  /** Item da fatura dentro do cartão fusão (desenho aprovado): linha
   *  plana no bege suave da moldura, ponto/pílula/fixo à esquerda, nome numa linha com
   *  balão ao tocar e valor à direita; divisória fina entre itens. */
  const renderInvoiceItem = (it: InvoiceAgg['items'][number], paid: boolean, last: boolean) => (
    <View
      className="flex-row items-center"
      style={{
        height: 48, paddingLeft: 14, paddingRight: 12, gap: 10,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: '#F0E7D3',
        backgroundColor: '#FBF7EE',
      }}
    >
      {it.sequenceNumber != null && it.totalInstallments != null ? (
        <InstallmentPill current={it.sequenceNumber} total={it.totalInstallments} settled={paid} compact />
      ) : it.sourceSystem === 'RECURRENCE' ? (
        <FixedDot size={14} settled={paid} />
      ) : (
        <View style={{ width: 13, height: 13, borderRadius: 7, backgroundColor: paid ? '#94A3B8' : '#E11D48' }} />
      )}
      <InvoiceItemName description={it.description} paid={paid} onShowFullName={showNameBalloon} onHideFullName={hideNameBalloon} />
      <Text className={`font-bold ${paid ? 'text-slate-400' : 'text-rose-600'}`} style={{ fontSize: 14.5 }}>
        −{formatBRL(it.amountCents)}
      </Text>
    </View>
  );

  /** v14 (bug 4) → v68: parcela de PARCELADO em CONTA — mesma linha padrão,
   *  com selo X/N e cor da receita/despesa. */
  const renderInstallmentRow = (inst: InstAgg, opts: { child?: boolean; childLast?: boolean; demo?: boolean; dayLast?: boolean } = {}) => {
    const paid = inst.status === 'PAID';
    const isIncome = inst.type === 'INCOME';
    const pill = <InstallmentPill current={inst.sequenceNumber} total={inst.totalInstallments} settled={paid} income={isIncome} compact />;
    const late = !paid && !isIncome && inst.dueDate < today;
    const statusText = paid ? (isIncome ? 'Recebido' : 'Pago') : late ? 'Venceu' : (isIncome ? 'Não recebido' : 'Não pago');
    const primary: SwipeAction | null = opts.child
      ? null
      : paid
        ? { label: 'Desfazer', bgClass: 'bg-slate-400', onPress: () => instPrimaryPress(inst.installmentId) }
        : {
            label: isIncome ? 'Receber' : 'Pagar',
            bgClass: isIncome ? 'bg-emerald-600' : 'bg-rose-600',
            onPress: () => instPrimaryPress(inst.installmentId),
          };
    const actions: SwipeAction[] = [
      {
        label: 'Alterar',
        bgClass: 'bg-slate-700',
        onPress: () => instAlterarPress(inst.installmentId),
      },
    ];
    // Ajuste de parcelas: só parcela de DESPESA. No nível superior vai no
    // swipe junto com Alterar/Excluir; na linha filha do grupo (consolidado)
    // é a ÚNICA ação do swipe — é o atalho direto que o Tiago pediu (o
    // botão "± Ajuste" dentro de Alterar lançamento saiu).
    const ajusteAction: SwipeAction = {
      label: 'Ajuste',
      bgClass: 'bg-violet-600',
      onPress: () => instAjustePress(inst.installmentId),
    };
    if (!opts.child && !isIncome) {
      actions.push(ajusteAction);
    }
    // v18 (bug 4): parcela PAGA não oferece Excluir (pagas nunca são excluídas).
    if (!opts.child && !paid) {
      actions.push({
        label: 'Excluir',
        bgClass: 'bg-rose-600',
        onPress: () => instExcluirPress(inst.installmentId),
      });
    }
    return renderFlowRow({
      key: `inst-${inst.installmentId}`,
      flat: opts.child,
      flatLast: opts.childLast,
      dayLast: opts.child ? undefined : opts.dayLast,
      dashed: opts.child,
      settled: paid,
      overdue: late,
      title: inst.description,
      subtitle: inst.accountName ?? '',
      statusText,
      statusClassName: late ? 'text-rose-600 font-semibold' : undefined,
      statusTone: isIncome ? 'income' : 'expense',
      statusMark: installmentShifted(inst),
      leading: pill,
      amount: `${isIncome ? '+' : '−'}${formatBRL(inst.amountCents)}`,
      amountClass: paid ? 'text-slate-400' : isIncome ? 'text-emerald-600' : 'text-rose-600',
      accentClass: paid ? 'bg-slate-300' : late ? 'bg-rose-600' : isIncome ? 'bg-emerald-500' : 'bg-rose-500',
      primary,
      actions: opts.child ? (isIncome ? [] : [ajusteAction]) : actions,
      demo: opts.demo,
    });
  };

  const renderEntry = (e: Entry, demo = false, dayLast = false) => {
    if (e.kind === 'invoice') return renderInvoiceCard(e.inv, { demo, dayLast });
    if (e.kind === 'installment') return renderInstallmentRow(e.inst, { demo, dayLast });
    if (e.kind === 'group') return renderGroupCard(e.grp, { demo, dayLast });
    return renderTxCard(e.tx, { child: false, demo, dayLast });
  };
  renderEntryRef.current = renderEntry;
  renderGroupChildRef.current = (item, last) =>
    item.kind === 'tx'
      ? renderTxCard(item.node as FlowTx, { child: true, childLast: last })
      : renderInstallmentRow(item.node as InstAgg, { child: true, childLast: last });
  renderGroupChildrenRef.current = (row) => (
    <PagedChildrenCard
      key={`grp:${row.groupId}`}
      cardId={row.groupId}
      items={row.items}
      settled={row.settled}
      paginate={row.paginate}
      closing={row.closing}
      onCloseDone={() => finishCloseGroup(row.groupId)}
      onHold={holdGroupTimer}
      onRenew={armGroupTimer}
      pageWidth={Math.max(200, windowWidth - 30)}
      childKey={(item: GroupSortedItem) =>
        item.kind === 'tx' ? (item.node as FlowTx).id : (item.node as InstAgg).installmentId}
      renderChild={stableRenderGroupChild}
    />
  );
  renderInvoiceChildrenRef.current = (row) => (
    <PagedChildrenCard
      key={`inv:${row.invoiceId}`}
      cardId={row.invoiceId}
      items={row.items}
      settled={row.paid}
      paginate={row.paginate}
      closing={row.closing}
      onCloseDone={() => finishCloseInv(row.invoiceId)}
      onHold={holdInvTimer}
      onRenew={armInvTimer}
      pageWidth={Math.max(200, windowWidth - 30)}
      itemHeight={48}
      emptyText="Sem lançamentos nesta fatura."
      childKey={(_item: InvoiceAgg['items'][number], index: number) => `${row.invoiceId}:${index}`}
      renderChild={(item: InvoiceAgg['items'][number], last: boolean) =>
        renderInvoiceItem(item, row.paid, last)}
      footerAction={(
        <Pressable
          onPress={() => invoiceOpenPress(row.invoiceId)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Abrir fatura completa"
          style={({ pressed }) => ({
            backgroundColor: pressed ? '#FDE68A' : '#FEF3C7',
            borderWidth: 1, borderColor: '#F59E0B', borderRadius: 999,
            paddingHorizontal: 16, paddingVertical: 9,
          })}
        >
          <Text className="font-bold" style={{ fontSize: 14, color: '#92400E' }}>
            Abrir fatura completa ›
          </Text>
        </Pressable>
      )}
    />
  );

  // ---------- v90 — cards de ORÇAMENTO/POUPANÇA: ESCONDIDOS em meses anteriores
//  à criação do plano/orçamento. O usuário vinha vendo o card com "N plano(s)
//  cadastrado(s)" / "0 orçamento(s) ativo(s)" em meses onde nem existia —
//  era fonte de confusão. Agora o card só aparece a partir do mês de criação.
const budgetFirstMonth = React.useMemo(() => {
  if (!budgetSum) return null;
  let m: string | null = null;
  for (const it of budgetSum.items) {
    const cm = it.createdMonth;
    if (cm && (!m || cm < m)) m = cm;
  }
  return m;
}, [budgetSum]);
const savingsFirstMonth = React.useMemo(() => {
  if (!savingsSum) return null;
  let m: string | null = null;
  for (const p of savingsSum.plans) {
    const cm = p.createdMonth;
    if (cm && (!m || cm < m)) m = cm;
  }
  return m;
}, [savingsSum]);
// Planejamento começa num mês (dez/2026 no caso dele): antes dele
// o Resumo inteiro não aparece — nada de bolinha 0 em mês passado
// onde o planejamento nem existia (Tiago, 2026-12-29). Sem nenhum
// planejamento cadastrado, vale o mês corrente em diante.
const planningStarted = planningFirstMonth
  ? (paintedMonth ?? month) >= planningFirstMonth
  : (paintedMonth ?? month) >= monthOf(todaySP());
const showBudgetCard = budgetsOn && planningStarted && (budgetFirstMonth == null || (paintedMonth ?? month) >= budgetFirstMonth);
const showSavingsCard = savingsOn && planningStarted && (savingsFirstMonth == null || (paintedMonth ?? month) >= savingsFirstMonth);
const showWishlistCard = wishlistOn && planningStarted;
// Módulos do Resumo SEMPRE montados, recortados em altura 0 quando
// fechado (vídeo 2026-12-29, "não está fluido e nem soft"): montar
// no toque fazia a caixa bege nascer vazia já em altura cheia, o
// card surgir depois e a animação terminar antes da primeira
// pintura. Pré-montado, abrir/fechar é só altura + deslocamento na
// thread de UI, sem montagem nem medição no caminho do gesto.
const resumoModuleCount = (showBudgetCard ? 1 : 0) + (showWishlistCard ? 1 : 0) + (showSavingsCard ? 1 : 0);
const buildResumoCards = !searchOpen && !loading;
const resumoKeys: string[] = [];
if (showBudgetCard) resumoKeys.push('orcamento');
if (showWishlistCard) resumoKeys.push('programacao');
if (showSavingsCard) resumoKeys.push('poupanca');
if (buildResumoCards) {
  const idx = Math.min(resumoPage, Math.max(0, resumoKeys.length - 1));
  for (let i = Math.max(0, idx - 1); i <= Math.min(resumoKeys.length - 1, idx + 1); i++) {
    resumoMountedRef.current.add(resumoKeys[i]);
  }
}
const buildModule = (key: string) =>
  buildResumoCards && (resumoModuleCount <= 1 || resumoMountedRef.current.has(key));
// Pilha aprovada (2026-12-28): categorias derivadas UMA vez do
// resumo já calculado; cartear não consulta nada.
const budgetGroups = React.useMemo(() => budgetCategoryGroups(budgetSum), [budgetSum]);
// Cards do Resumo seguem o mesmo padrão (Tiago, 2026-12-28):
// um expandido por vez e recolhe sozinho em 2,5s parado.
// Interagir dentro (abrir classificação) renova a espera.
// Ao recolher, a altura da página cai para a fechada NA HORA e o
// contêiner encolhe deslizando recortando o conteúdo ainda
// montado (useMountedWhileClosing) — sem isso o conteúdo sumia
// de uma vez e o contêiner encolhia vazio depois.
const fecharPaginaResumo = React.useCallback((key: string) => {
  resumoMeasureIgnoreUntilRef.current[key] = Date.now() + 340;
  setResumoPageH((cur) => {
    const fechada = resumoClosedHRef.current[key] ?? 76;
    return cur[key] === fechada ? cur : { ...cur, [key]: fechada };
  });
}, []);
const wishWasOpenRef = React.useRef(false);
React.useEffect(() => {
  if (wishWasOpenRef.current && !wishOpen) fecharPaginaResumo('programacao');
  wishWasOpenRef.current = wishOpen;
}, [wishOpen, fecharPaginaResumo]);
const savingsWasOpenRef = React.useRef(false);
React.useEffect(() => {
  if (savingsWasOpenRef.current && !savingsOpen) fecharPaginaResumo('poupanca');
  savingsWasOpenRef.current = savingsOpen;
}, [savingsOpen, fecharPaginaResumo]);
const toggleWish = React.useCallback(() => {
  if (!wishOpen) setSavingsOpen(false);
  else setWishClassOpen({});
  setWishOpen(!wishOpen);
}, [wishOpen]);
const toggleSavings = React.useCallback(() => {
  if (!savingsOpen) { setWishOpen(false); setWishClassOpen({}); }
  setSavingsOpen(!savingsOpen);
}, [savingsOpen]);
const toggleWishClass = React.useCallback(
  (cls: string) => setWishClassOpen((cur) => (cur[cls] ? {} : { [cls]: true })), []
);
React.useEffect(() => {
  if (!wishOpen) return;
  const t = setTimeout(() => { setWishOpen(false); setWishClassOpen({}); }, CARTA_IDLE_MS);
  return () => clearTimeout(t);
}, [wishOpen, wishClassOpen]);
const configureWish = React.useCallback(() => {
  router.push({ pathname: '/lista-desejos', params: { month } });
}, [month]);
const configureSavings = React.useCallback(() => router.push('/poupanca'), []);
const configureBudget = React.useCallback(() => {
  router.push({ pathname: '/orcamento', params: { month } });
}, [month]);

  /** v42 → v68 (BUGS 1 e 2): cards aglutinados de ORÇAMENTO e POUPANÇA no
   *  MESMO esqueleto LancamentoRow das demais linhas. Expandidos:
   *   · ORÇAMENTO mostra "Orçado • Previsto • Gasto" por orçamento e no total
   *     (Orçado = limite cadastrado; Previsto = pendentes; Gasto = efetivados);
   *   · POUPANÇA mostra o PLANO CADASTRADO: nome, modalidade, valor e
   *     guardado/falta.
   *  A linha de orçamentos do cabeçalho dos dias SAIU — a participação
   *  do orçamento agora é DENTRO do saldo do dia (v68 BUG 1). */
  // v127 — igual ao consolidado: o conteúdo aberto sai do card e vira
  // cards separados embaixo do cabeçalho (antes era rodapé dentro do card).
  // Pilha horizontal (2026-12-28): total + categorias um atrás do
  // outro, carteando em ciclo; tocar na frente abre a tela cheia.
  const budgetCard = buildModule('orcamento') && showBudgetCard ? (
    <BudgetDeckCard
      key="card-orcamento"
      budgetSum={budgetSum}
      budgetGroups={budgetGroups}
      month={month}
      currentMonth={monthOf(todaySP())}
      onConfigure={configureBudget}
    />
  ) : null;

  // ---------- v70 (BUG 1.1 + MELHORIA 2.1) → v95: BLOCO PRÓPRIO da PROGRAMAÇÃO DE COMPRA
  // (mesma visualização de Orçamento/Poupança: fechinha para expandir) —
  // saiu de DENTRO do card de Orçamento. Ordem no Fluxo: Orçamentos →
  // Programação de Compra → Poupança.
  //
  // v95 (regras do usuário) → v97:
  //  · CONTRAÍDO NÃO mostra mais chips de Prioridade/Necessário/Desejo — o
  //    cabeçalho tem UM valor: o que CABE neste mês (`planoCents`);
  //  · valor do cabeçalho = `projectionMonthPlan.planoCents` (o que
  //    cabe/foi abatido NESTE mês). Meses fora do plano ficam zerados —
  //    a previsão só vale para o mês planejado (não se reflete);
  //  · cada linha de classificação EXPANDIDA mostra "Falta R$ …" (falta pagar
  //    do grupo) e "cabe R$ …" (o plano daquela classificação no mês visto,
  //    na ordem P → N → D);
  //  · o botão dentro do card virou "Cadastrar / alterar programação ›".
  const wishlistCard = buildModule('programacao') && showWishlistCard ? (
    <WishlistResumoCard
      key="card-lista-desejos"
      wishClasses={wishClasses}
      wishMonthPlan={wishMonthPlan}
      month={month}
      open={wishOpen}
      classOpen={wishClassOpen}
      onToggle={toggleWish}
      onToggleClass={toggleWishClass}
      onConfigure={configureWish}
    />
  ) : null;

  // v94: estado/busy do botão "Efetivar" do Fechamento do Mês (cria+efetiva
  // a transferência de fechamento quando o mês ainda não foi confirmado).
  const [efetivandoFechamento, setEfetivandoFechamento] = React.useState(false);
  const onEfetivarFechamento = React.useCallback(async () => {
    if (!savingsSum) return;
    if (efetivandoFechamento) return;
    setEfetivandoFechamento(true);
    try {
      const r = await services.savings.efetivarFechamento(month);
      if (r.efetivadas > 0) {
        showToast(`Fechamento de ${formatBRL(r.amountCents)} transferido`);
      } else {
        showToast('Sem sobra para guardar neste mês — nada a efetivar');
      }
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setEfetivandoFechamento(false);
    }
  }, [services, month, savingsSum, efetivandoFechamento, bump]);
  React.useEffect(() => {
    if (!savingsOpen || efetivandoFechamento) return;
    const t = setTimeout(() => setSavingsOpen(false), CARTA_IDLE_MS);
    return () => clearTimeout(t);
  }, [savingsOpen, efetivandoFechamento]);
  // v127 — igual ao consolidado: o conteúdo aberto sai do card e vira
  // um card separado embaixo do cabeçalho (antes era rodapé dentro do card).
  const savingsCard = buildModule('poupanca') && showSavingsCard ? (
    <SavingsResumoCard
      key="card-poupanca"
      savingsSum={savingsSum}
      open={savingsOpen}
      efetivando={efetivandoFechamento}
      onToggle={toggleSavings}
      onEfetivar={onEfetivarFechamento}
      onConfigure={configureSavings}
    />
  ) : null;

  /** v25 (menos é mais) + opção C aprovada (2026-12-18): com 2+
   *  módulos ativos (Orçamento, Programação, Poupança) o topo do
   *  Fluxo mostra UM card "Resumo do mês" — título e pontinhos
   *  DENTRO do card (ganha a linha que o título tomava fora) e os
   *  módulos em cartões de lado, arrastando, página inteira sem
   *  espiada da vizinha e altura da página atual (talento
   *  2026-12-18: fundo verde-claro, botão cadastrar verde-escuro,
   *  subitens com fundo próprio — nada de branco sobre branco).
   *  Acaba o "lista sob lista" embolado: um assunto por vez.
   *  Com 1 módulo só, o card aparece direto.
   *  O desaparecer ao rolar a lista continua igual (máquina de
   *  estados em src/lib/resumoMes.ts): rolar recolhe gradual até
   *  sobrar só a linha do título dentro do card; voltar ao topo
   *  expande; toque no título abre/fecha deslizando empurrando a
   *  lista (2026-12-29). */
  // Bolinha de quantidade nos pictogramas (Tiago, 2026-12-29):
  // quantos ativos em cada módulo no mês visto, zero incluído.
  // Orçamento conta só onde o forecast mora: subcategoria
  // orçada conta, categoria-mãe composta não; categoria com
  // forecast próprio e sem sub orçada conta ela mesma.
  const modulosMes: Array<{ key: string; label: string; node: React.ReactNode; count: number }> = [];
  if (showBudgetCard) modulosMes.push({ key: 'orcamento', label: 'Orçamento', node: budgetCard, count: budgetSum?.items.filter((it) => it.partOfParent || !it.composedFromSubs).length ?? 0 });
  if (showWishlistCard) modulosMes.push({ key: 'programacao', label: 'Programação', node: wishlistCard, count: wishClasses.reduce((a, c) => a + c.items.length, 0) });
  if (showSavingsCard) modulosMes.push({ key: 'poupanca', label: 'Poupança', node: savingsCard, count: savingsSum?.plans.length ?? 0 });
  // Toque no título: fechado ou recolhido abre deslizando
  // empurrando a lista (sem depender de medição); expandido
  // fecha deslizando puxando a lista de volta.
  const resumoExpandido = resumoOpen && !resumoRecolhido;
  // Geometria do carrossel: área útil = janela menos a margem de
  // 6 dos dois lados (bem perto da borda, desenho aprovado
  // 2026-12-18); página inteira recuada 16 dos dois lados
  // (alinhada ao título e centralizada no card). Sem espiada da
  // página vizinha: no aparelho ela lia como item da outra lista
  // vazando no fundo (vídeo 2026-12-18) — quem indica as outras
  // são os pontinhos.
  const resumoAvailW = Math.max(240, windowWidth - 12);
  const resumoPageW = resumoAvailW - 32;
  const resumoPageStep = resumoPageW + 16;
  const resumoPageIdx = Math.min(resumoPage, Math.max(0, modulosMes.length - 1));
  const resumoOverlayVisivel = !searchOpen && !loading && modulosMes.length >= 2;
  // Altura da área das páginas: a página ATUAL manda, limitada ao
  // teto — página mais alta que o teto rola por dentro, a lista
  // sempre sobra embaixo. (Antes a maior mandava e Programação/
  // Poupança vazias ficavam um vazio branco da altura do
  // Orçamento expandido — vídeo 2026-12-18.) Trocar de página
  // muda a reserva e a lista desce junto (opção A, abaixo).
  // Sem medição ainda: cabeçalho fechado estima baixo (sem piscar
  // alto e encolher); módulo aberto estima o teto.
  const resumoPaginaAtual = modulosMes[resumoPageIdx];
  const resumoMeasuredH = resumoPaginaAtual
    ? (resumoPageH[resumoPaginaAtual.key] ?? 0) : 0;
  const resumoAtualAberto = resumoPaginaAtual?.key === 'orcamento' ? true
    : resumoPaginaAtual?.key === 'programacao' ? wishOpen
    : resumoPaginaAtual?.key === 'poupanca' ? savingsOpen : false;
  const resumoFallbackH = resumoAtualAberto ? resumoCapH : 76;
  const resumoPagerH = Math.min(
    resumoMeasuredH > 0 ? resumoMeasuredH : resumoFallbackH, resumoCapH
  );
  resumoPagerHRef.current = resumoPagerH;
  // Faixa do recolhimento = altura dos módulos: 1px por px rolado.
  // Se a altura medida muda com o Resumo aberto (medição inicial,
  // módulo expandindo por dentro, troca de módulo), a lista
  // acompanha pelo deslocamento e a reserva assume no fim.
  // Morfose da altura ao trocar de módulo/expandir: fechado, sincroniza
  // na hora (abrir já nasce na altura certa); aberto, anima 220ms e a
  // reserva acompanha só no fim.
  React.useEffect(() => {
    if (!resumoOpen) {
      resumoPagerHAnim.value = resumoPagerH;
      setResumoReservaH(resumoPagerH);
      return;
    }
    resumoPagerHAnim.value = withTiming(resumoPagerH, { duration: 220 });
    const t = setTimeout(() => setResumoReservaH(resumoPagerH), 230);
    return () => clearTimeout(t);
  }, [resumoPagerH, resumoOpen, resumoPagerHAnim]);
  const resumoPrevPagerHRef = React.useRef(resumoReservaH);
  React.useEffect(() => {
    resumoCollapsePx.value = resumoReservaH + 12;
    const delta = resumoReservaH - resumoPrevPagerHRef.current;
    resumoPrevPagerHRef.current = resumoReservaH;
    // Opção A: expandido (progresso 0), a lista já desceu junto
    // pelo deslocamento — a reserva assumir NÃO compensa posição
    // nenhuma. Recolhido pela rolagem (progresso > 0), o card
    // sobre a lista não cresceu na mesma medida, então compensa
    // só a fração recolhida (delta × progresso) e a âncora fica:
    // o progresso recalculado do evento sintético é o mesmo.
    const compensar = delta * resumoProgress.value;
    if (compensar !== 0 && resumoStateRef.current.open) {
      const alvo = Math.max(0, resumoScrollY.value + compensar);
      setTimeout(() => {
        try { listRef.current?.scrollToOffset({ offset: alvo, animated: false }); } catch {}
      }, 0);
    }
  }, [resumoReservaH, resumoCollapsePx, resumoProgress, resumoScrollY]);
  // Abrir/fechar o Resumo DESLIZANDO empurrando a lista (vídeo
  // 2026-12-29): resumoAnimSV 0→1 abrindo, 1→0 fechando, manda na
  // altura dos módulos e no deslocamento da lista no mesmo quadro
  // (resumoListStyle) — a lista desce/sobe junto, nunca fica
  // escondida atrás do card. A reserva é constante na altura
  // aberta e o deslocamento é permanente quando fechado: nenhum
  // padding troca no fim, nenhuma célula recicla (piscada).
  const absorverResumoPush = React.useCallback(() => {
    const push = resumoPushSV.value;
    if (push <= 0) return;
    const y = resumoScrollY.value;
    const absorvido = Math.min(y, push);
    resumoPendingPushRef.current = {
      alvo: absorvido > 0 ? y - absorvido : null,
      resto: push - absorvido,
    };
    setResumoScrollTick((t) => t + 1);
  }, [resumoPushSV, resumoScrollY]);
  const finalizarAbrirResumo = React.useCallback(() => {
    // Fechamento assumiu no meio: quem finaliza é ele.
    if (resumoClosingRef.current) return;
    resumoAnimandoSV.value = 0;
    // Âncora refeita onde a lista parou: arrastar durante a
    // abertura não pode recolher de repente no primeiro evento.
    resumoStateRef.current = {
      ...resumoStateRef.current,
      recolhido: false, progress: 0, anchorY: resumoScrollY.value,
    };
    resumoAnchorY.value = resumoScrollY.value;
    resumoIgnoreSV.value = 1;
    syncResumoRecolhido(false);
    absorverResumoPush();
  }, [absorverResumoPush, resumoAnimandoSV, resumoAnchorY, resumoIgnoreSV, resumoScrollY, syncResumoRecolhido]);
  const abrirResumoDeslizando = (progressRecolhido?: number) => {
    resumoClosingRef.current = false;
    resumoAnimandoSV.value = 1;
    resumoIgnoreSV.value = 1;
    if (progressRecolhido != null && progressRecolhido > 0) {
      // Expandir do recolhido pela rolagem: a altura volta e a
      // lista desce junto pelo empurrão (absorvido no fim). O
      // progresso é capturado antes do applyResumoState zerar.
      const p = progressRecolhido;
      resumoProgress.value = p;
      const d = Math.min(resumoPagerHRef.current + 12, resumoCapH + 12);
      resumoPushSV.value = withTiming(resumoPushSV.value + d * p, {
        duration: 340, easing: RESUMO_EASING,
      });
      resumoProgress.value = withTiming(0, {
        duration: 340, easing: RESUMO_EASING,
      }, (finished) => {
        if (finished) runOnJS(finalizarAbrirResumo)();
      });
      return;
    }
    resumoAnimSV.value = withTiming(1, {
      duration: 380, easing: RESUMO_EASING,
    }, (finished) => {
      if (finished) runOnJS(finalizarAbrirResumo)();
    });
  };
  const finalizarFecharResumo = React.useCallback(() => {
    if (!resumoClosingRef.current) return;
    resumoClosingRef.current = false;
    resumoAnimandoSV.value = 0;
    setWishOpen(false);
    setWishClassOpen({});
    setSavingsOpen(false);
    applyResumoState({
      open: false, recolhido: false, progress: 0,
      anchorY: null, ignoreScrollUntil: Date.now() + 400,
    });
    absorverResumoPush();
  }, [absorverResumoPush, applyResumoState, resumoAnimandoSV]);
  const fecharResumoDeslizando = () => {
    const antes = resumoStateRef.current;
    if (!antes.open || antes.recolhido || resumoClosingRef.current) return;
    if (resumoIdleTimerRef.current) clearTimeout(resumoIdleTimerRef.current);
    resumoClosingRef.current = true;
    resumoAnimandoSV.value = 1;
    resumoIgnoreSV.value = 1;
    // Pictograma selecionado só apaga no fim (estado fecha lá):
    // apagar no início piscava com o card ainda na tela.
    resumoAnimSV.value = withTiming(0, {
      duration: 340, easing: RESUMO_EASING,
    }, (finished) => {
      if (finished) runOnJS(finalizarFecharResumo)();
    });
  };
  // Tocou de novo no meio do fechamento: cancela e reabre
  // deslizando de volta do ponto onde estava, sem completar.
  const cancelarFecharResumo = () => {
    if (!resumoClosingRef.current) return;
    abrirResumoDeslizando();
  };
  // Arma/renova os 2,5s parados do Resumo expandido. Pausa com
  // Programação/Poupança expandidos dentro (eles recolhem primeiro,
  // depois o Resumo arma de novo), busca aberta ou fechamento em
  // andamento. Tocar dentro, trocar de módulo e mexer na lista
  // renovam — parado é que recolhe.
  const armResumoIdle = () => {
    if (resumoIdleTimerRef.current) clearTimeout(resumoIdleTimerRef.current);
    resumoIdleArmAtRef.current = Date.now();
    const s = resumoStateRef.current;
    if (!s.open || s.recolhido || resumoClosingRef.current) return;
    if (wishOpen || savingsOpen || searchOpen || efetivandoFechamento) return;
    if (resumoTouchHoldRef.current > 0) return;
    resumoIdleTimerRef.current = setTimeout(() => {
      if (resumoTouchHoldRef.current > 0) { armResumoIdle(); return; }
      const atual = resumoStateRef.current;
      if (atual.open && !atual.recolhido) fecharResumoDeslizando();
    }, CARTA_IDLE_MS);
  };
  armResumoIdleRef.current = armResumoIdle;
  const touchResumoIdle = () => {
    // Toque/arrasto dentro do Resumo renova; freio para o
    // onTouchMove não armar timer a cada pixel.
    if (Date.now() - resumoIdleArmAtRef.current < 400) return;
    armResumoIdle();
  };
  React.useEffect(() => {
    armResumoIdle();
    return () => {
      if (resumoIdleTimerRef.current) clearTimeout(resumoIdleTimerRef.current);
    };
    // armResumoIdle lê o estado atual a cada render; as deps são os
    // eventos que devem rearmar/pausar a espera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumoOpen, resumoRecolhido, resumoPage, wishOpen, savingsOpen, searchOpen, efetivandoFechamento, month]);
  const onPressResumo = () => {
    const antes = resumoStateRef.current;
    // Expandido (ou abrindo): fechar deslizando puxando a lista.
    // No meio do fechamento, o toque cancela e reabre.
    if (resumoClosingRef.current) {
      cancelarFecharResumo();
      armResumoIdle();
      return;
    }
    if (antes.open && !antes.recolhido) {
      fecharResumoDeslizando();
      return;
    }
    // Fechado ou recolhido pela rolagem: monta e desliza abrindo
    // empurrando a lista — sem compensar a rolagem (era isso que
    // fazia o card nascer por cima dos lançamentos).
    const pRecolhido = antes.open && antes.recolhido ? resumoProgress.value : undefined;
    applyResumoState(resumoMesPress(antes, resumoScrollY.value, Date.now()));
    abrirResumoDeslizando(pRecolhido);
  };
  // Absorção do empurrão no commit, antes de pintar: rolagem
  // nova e deslocamento reduzido juntos, sem quadro saltado.
  // Resto que a rolagem não absorveu (perto do topo) desliza
  // para zero em vez de saltar.
  React.useLayoutEffect(() => {
    const alvo = resumoPendingScrollRef.current;
    if (alvo != null) {
      resumoPendingScrollRef.current = null;
      try { listRef.current?.scrollToOffset({ offset: alvo, animated: false }); } catch {}
    }
    const pend = resumoPendingPushRef.current;
    if (!pend) return;
    resumoPendingPushRef.current = null;
    if (pend.alvo != null) {
      try { listRef.current?.scrollToOffset({ offset: pend.alvo, animated: false }); } catch {}
    }
    resumoPushSV.value = pend.resto;
    if (pend.resto > 0) {
      resumoPushSV.value = withTiming(0, {
        duration: 220, easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
      });
    }
  }, [resumoOpen, resumoScrollTick, resumoPushSV]);
  const resumoModulosStyle = useAnimatedStyle(() => ({
    // Expandido: menor entre natural e teto; sem medição, a
    // estimativa — abrir nunca depende de medição nem esconde a
    // lista. Recolhendo ao rolar, encolhe gradual até zero;
    // abrindo/fechando pelo toque, a animação recorta o conteúdo
    // deslizando (nunca caixa vazia em altura cheia).
    // +12 = respiro embaixo das páginas, dentro do card.
    height: resumoMesHeight(
      resumoProgress.value,
      resumoPagerHAnim.value + 12,
      resumoCapH + 12
    ) * resumoAnimSV.value,
  }), [resumoPagerHAnim, resumoCapH, resumoAnimSV]);
  // Rolagem interna de cada página na MESMA altura animada: o card
  // que sai não é cortado de uma vez enquanto desliza.
  const resumoInnerHStyle = useAnimatedStyle(() => ({
    height: resumoPagerHAnim.value,
  }), [resumoPagerHAnim]);
  // Lista junto com o Resumo, no mesmo quadro da altura:
  // abrindo, desce o quanto o card já cresceu; fechando, sobe o
  // quanto já encolheu; trocando de módulo, acompanha a morfose
  // além da reserva vigente (opção A). Transform puro na thread
  // de UI — nenhum layout, nenhuma consulta, nenhum padding
  // trocando no fim da animação.
  const resumoShiftAtivo = !searchOpen && modulosMes.length >= 2;
  const resumoListStyle = useAnimatedStyle(() => {
    if (!resumoShiftAtivo) return { transform: [{ translateY: 0 }] };
    const d = Math.min(resumoPagerHAnim.value + 12, resumoCapH + 12);
    // Reserva constante na altura aberta: fechado, o deslocamento
    // é -d permanente; abrindo/fechando anda junto com a altura no
    // mesmo quadro; trocando de módulo, acompanha a morfose além
    // da reserva vigente (opção A). Nenhum padding troca no fim —
    // era a troca que reciclava as células e piscava.
    const shift =
      (resumoAnimSV.value - 1) * d
      + (resumoPagerHAnim.value - resumoReservaH) * (1 - resumoProgress.value)
      + resumoPushSV.value;
    return { transform: [{ translateY: shift }] };
  }, [resumoShiftAtivo, resumoReservaH, resumoPagerHAnim, resumoCapH, resumoAnimSV, resumoProgress, resumoPushSV]);
  // Toque no pictograma: seleção grava uma vez (alvo + página) e
  // o onScroll não desfaz durante o deslize programático.
  const setResumoPageTarget = (i: number | null) => {
    resumoPageTargetRef.current = i;
    if (resumoPageTargetTimerRef.current) {
      clearTimeout(resumoPageTargetTimerRef.current);
      resumoPageTargetTimerRef.current = null;
    }
    if (i != null) {
      // Rede de segurança: se o deslize não gerar evento de fim
      // (já estava no alvo), o alvo não fica travando o onScroll.
      resumoPageTargetTimerRef.current = setTimeout(() => {
        if (resumoPageTargetRef.current === i) resumoPageTargetRef.current = null;
      }, 1500);
    }
  };
  const irParaModulo = (i: number) => {
    if (resumoClosingRef.current) {
      cancelarFecharResumo();
      armResumoIdle();
    } else {
      touchResumoIdle();
    }
    setResumoPageTarget(i);
    setResumoPage(i);
    if (!resumoStateRef.current.open) {
      // Abrindo pelo pictograma: a altura-alvo já nasce na do
      // módulo tocado e o deslize empurra a lista até ela.
      const m = modulosMes[i];
      const aberto = m?.key === 'orcamento' ? true
        : m?.key === 'programacao' ? wishOpen
        : m?.key === 'poupanca' ? savingsOpen : false;
      const h = Math.min(
        (m && resumoPageH[m.key]) || (aberto ? resumoCapH : 76), resumoCapH
      );
      resumoPagerHAnim.value = h;
      setResumoReservaH(h);
      onPressResumo();
    } else {
      // Decide pelo ref (síncrono), não pelo render anterior:
      // cancelar o fechamento e cair aqui fechava de novo.
      const st = resumoStateRef.current;
      if (st.open && st.recolhido) onPressResumo();
      resumoPagerRef.current?.scrollTo({ x: i * resumoPageStep, animated: true });
    }
  };
  // Página fora do alcance (módulo desligou): volta para a última.
  React.useEffect(() => {
    if (resumoPage > modulosMes.length - 1) {
      const alvo = Math.max(0, modulosMes.length - 1);
      setResumoPageTarget(alvo);
      setResumoPage(alvo);
      if (resumoOpen) {
        resumoPagerRef.current?.scrollTo({ x: alvo * resumoPageStep, animated: false });
      }
    }
    // setResumoPageTarget é estável na prática (refs) — fora das deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumoPage, modulosMes.length, resumoOpen, resumoPageStep]);
  // Fechou pelo toque e reabriu: o carrossel remonta — devolve a
  // página onde estava, sem animar. O alvo trava o onScroll do
  // reposicionamento: o ícone não alterna na reabertura.
  React.useEffect(() => {
    if (resumoOpen && !resumoWasOpenRef.current && resumoPageIdx > 0) {
      setResumoPageTarget(resumoPageIdx);
      resumoPagerRef.current?.scrollTo({
        x: resumoPageIdx * resumoPageStep, animated: false,
      });
    }
    resumoWasOpenRef.current = resumoOpen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumoOpen, resumoPageIdx, resumoPageStep]);
  // Medição da altura natural de cada página do Resumo. Durante
  // um recolhimento deslizando a altura muda a cada quadro:
  // atualizar o estado a cada quadro repintava a tela inteira —
  // freio de 80ms com entrega final garantida. Na janela de
  // fechamento de Programação/Poupança a medição é ignorada (a
  // altura fechada já foi forçada; o conteúdo ainda montado
  // mediria a altura aberta e desfaria o encolhimento).
  const measureResumoPage = (key: string, h: number) => {
    if (h <= 0) return;
    if (Date.now() < (resumoMeasureIgnoreUntilRef.current[key] ?? 0)) return;
    if ((key === 'programacao' && !wishOpen) || (key === 'poupanca' && !savingsOpen)) {
      resumoClosedHRef.current[key] = h;
    }
    if (Math.abs(h - (resumoPageH[key] ?? 0)) <= 1) return;
    const now = Date.now();
    const last = resumoMeasureLastAtRef.current[key] ?? 0;
    if (now - last >= 80) {
      resumoMeasureLastAtRef.current[key] = now;
      setResumoPageH((cur) => ({ ...cur, [key]: h }));
      return;
    }
    resumoMeasurePendingRef.current[key] = h;
    if (!resumoMeasureTimerRef.current[key]) {
      resumoMeasureTimerRef.current[key] = setTimeout(() => {
        delete resumoMeasureTimerRef.current[key];
        const pending = resumoMeasurePendingRef.current[key];
        if (pending == null) return;
        if (Date.now() < (resumoMeasureIgnoreUntilRef.current[key] ?? 0)) return;
        resumoMeasureLastAtRef.current[key] = Date.now();
        setResumoPageH((cur) => ({ ...cur, [key]: pending }));
      }, 80 - (now - last));
    }
  };
  React.useEffect(() => () => {
    Object.values(resumoMeasureTimerRef.current).forEach(clearTimeout);
    if (resumoIdleTimerRef.current) clearTimeout(resumoIdleTimerRef.current);
  }, []);
  const resumoMes =
    modulosMes.length >= 2 ? (
      <View className="rounded-2xl overflow-hidden" style={{ backgroundColor: '#F3EFE6', borderWidth: 1, borderColor: '#DDD3BF' }}>
        {/* Lote aprovado 2026-12-21: bege neutro, pictograma próprio
            do Resumo (barrinhas em círculo âmbar cheio) e pictogramas
            dos módulos no lugar do texto — alvo, calendário, cofrinho
            (cash). Os pictogramas também trocam de página: um host
            por módulo, sem pontinhos separados. */}
        <View className="flex-row items-center min-h-[44px]" style={{ paddingLeft: 14, paddingRight: 12 }}>
          <Pressable
            onPress={() => onPressResumo()}
            hitSlop={8}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            className="flex-1 flex-row items-center min-h-[44px]"
            accessibilityRole="button"
            accessibilityState={{ expanded: resumoExpandido }}
            accessibilityLabel={resumoExpandido ? 'Recolher resumo do mês' : 'Expandir resumo do mês'}
          >
            <View className="items-center justify-center rounded-full" style={{ width: 34, height: 34, backgroundColor: '#B45309' }}>
              <Ionicons name="bar-chart" size={19} color="#fff" />
            </View>
            <Text className="font-bold text-slate-700" style={{ marginLeft: 9, fontSize: 14.5 }}>Resumo do mês</Text>
          </Pressable>
          <View className="flex-row items-center" style={{ gap: 8 }}>
            {modulosMes.map((m, i) => {
              const selected = resumoOpen && i === resumoPageIdx;
              return (
                <Pressable
                  key={m.key}
                  hitSlop={4}
                  onPress={() => irParaModulo(i)}
                  accessibilityRole="button"
                  accessibilityLabel={`Ver ${m.label}, ${m.count} ativo${m.count === 1 ? '' : 's'}`}
                  accessibilityState={{ selected }}
                  className="items-center justify-center rounded-full"
                  style={{ width: 34, height: 34, backgroundColor: selected ? '#B45309' : '#fff', borderWidth: 1, borderColor: selected ? '#B45309' : '#E7DDC8' }}
                >
                  <Ionicons
                    name={m.key === 'orcamento' ? 'locate-outline' : m.key === 'programacao' ? 'calendar-outline' : 'cash-outline'}
                    size={19}
                    color={selected ? '#fff' : '#B45309'}
                  />
                  {/* Bolinha na cor do módulo; zero em cinza —
                      zerado também é informação. */}
                  <View
                    className="absolute items-center justify-center rounded-full"
                    style={{
                      top: -7, right: -7, minWidth: 20, height: 20, paddingHorizontal: 4,
                      borderWidth: 2, borderColor: '#F3EFE6',
                      backgroundColor: m.count === 0 ? '#94A3B8'
                        : m.key === 'orcamento' ? '#059669'
                        : m.key === 'programacao' ? '#92400E' : '#0F766E',
                    }}
                  >
                    <Text className="font-extrabold text-white" style={{ fontSize: 11, lineHeight: 13 }}>
                      {m.count}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
        {(
          <Animated.View
            style={[{ overflow: 'hidden' }, resumoModulosStyle]}
            pointerEvents={resumoOpen && !resumoRecolhido ? 'auto' : 'none'}
            importantForAccessibility={resumoOpen ? 'auto' : 'no-hide-descendants'}
            onTouchStart={holdResumoIdle}
            onTouchEnd={releaseResumoIdle}
            onTouchCancel={releaseResumoIdle}
          >
              <ScrollView
                ref={resumoPagerRef}
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                decelerationRate="fast"
                snapToInterval={resumoPageStep}
                snapToAlignment="start"
                contentContainerStyle={{
                  paddingLeft: 16,
                  // Folga no fim para a última página encostar no
                  // mesmo alinhamento das outras ao parar.
                  paddingRight: 16,
                  gap: 16,
                  paddingBottom: 12,
                }}
                scrollEventThrottle={16}
                onScrollBeginDrag={() => {
                  // Dedo assumiu: cancela o alvo do toque e o
                  // onScroll volta a mandar na seleção.
                  setResumoPageTarget(null);
                }}
                onMomentumScrollEnd={(e) => {
                  // Fim do deslize: posição final é a verdade —
                  // sincroniza uma vez e libera o alvo.
                  if (resumoPageTargetRef.current == null) return;
                  setResumoPageTarget(null);
                  const i = Math.round(
                    e.nativeEvent.contentOffset.x / resumoPageStep
                  );
                  const clamped = Math.max(
                    0, Math.min(modulosMes.length - 1, i)
                  );
                  if (clamped !== resumoPage) setResumoPage(clamped);
                }}
                onScroll={(e) => {
                  const x = e.nativeEvent.contentOffset.x;
                  const alvo = resumoPageTargetRef.current;
                  if (alvo != null) {
                    // Deslize programático do toque: seleção já
                    // gravada, onScroll não escreve (era o
                    // novo → antigo → novo). Chegou, libera.
                    if (Math.abs(x - alvo * resumoPageStep) < 1) {
                      setResumoPageTarget(null);
                    }
                    return;
                  }
                  const i = Math.round(x / resumoPageStep);
                  const clamped = Math.max(
                    0, Math.min(modulosMes.length - 1, i)
                  );
                  if (clamped !== resumoPage) setResumoPage(clamped);
                }}
              >
                {modulosMes.map((m) => (
                  <View key={m.key} style={{ width: resumoPageW, overflow: 'hidden' }}>
                    {/* Página mais alta que o teto rola por dentro;
                        as outras ficam na mesma altura do carrossel. */}
                    <Animated.ScrollView
                      style={resumoInnerHStyle}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator={false}
                      keyboardShouldPersistTaps="handled"
                    >
                      <View
                        onLayout={(e) => {
                          // Altura natural da página: dentro da
                          // rolagem interna ela não encolhe com o
                          // recolhimento do Resumo, então medir é
                          // seguro — com freio e janela de
                          // fechamento (measureResumoPage).
                          measureResumoPage(m.key, e.nativeEvent.layout.height);
                        }}
                      >
                        {m.node}
                      </View>
                    </Animated.ScrollView>
                  </View>
                ))}
              </ScrollView>
          </Animated.View>
        )}
      </View>
    ) : (
      // Um módulo só também tem teto e rola por dentro: expandido
      // alto no cabeçalho fixo, escondia a lista do mesmo jeito.
      <ScrollView
        style={{ maxHeight: resumoCapH }}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {modulosMes.map((m) => (
          <View key={m.key}>{m.node}</View>
        ))}
      </ScrollView>
    );

  // ---------- v11 (Req 2): topo SEM "Saldo Consolidado" e SEM os textos
  //  "Saldo Efetivado"/"Saldo Previsto" — fica só o seletor de Mês/Ano ----------
  // v127 — Resumo do mês FIXO no topo, abaixo do seletor de mês: não some
  // quando a lista rola para hoje (antes era o cabeçalho da lista e sumia).
  // Scroller + Resumo num container só sobre a lista (fundo
  // sólido contínuo, igual à Fatura): rolando, o scroller afina
  // e o Resumo recolhe por cima, os itens sobem por baixo e a
  // lista ganha o espaço — sem mudar a geometria da FlashList.
  // Margem bem perto da borda (desenho aprovado 2026-12-18):
  // 6 da borda, mesma régua dos cards. Em repouso a geometria é
  // a de antes: 12 do hero ao scroller, 8 até o Resumo.
  const singleResumoVisivel = !searchOpen && !loading && modulosMes.length < 2;
  const topoOverlay = (
    <View
      style={{
        position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2,
        backgroundColor: '#f1f5f9',
        paddingTop: 12, paddingHorizontal: 6, paddingBottom: 8,
      }}
    >
      <MonthScroller
        value={month}
        onChange={setMonth}
        minMonth={minMonth}
        collapseProgress={scrollerProgress}
        onToggleSort={toggleSortDir}
        sortStore={sortStore}
      />
      {/* Na troca de mês, resumo some até os estágios do mês novo
          chegarem (lista já pintou; nunca número do mês anterior). */}
      {resumoOverlayVisivel ? (
        <View style={{ marginTop: 8 }}>{resumoMes}</View>
      ) : singleResumoVisivel ? (
        <View
          style={{ marginTop: 8 }}
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            if (Math.abs(h - singleResumoH) > 1) setSingleResumoH(h);
          }}
        >
          {resumoMes}
        </View>
      ) : null}
    </View>
  );

  // Reserva FIXA da lista sob o container do topo (igual ao
  // respiro fixo da Fatura): 12 + scroller inteiro fino (75) + 8 +
  // Resumo (título 44 + módulos quando aberto) + respiro 16.
  // Não muda durante a rolagem — scroller e Resumo recolhem por
  // cima, com fundo sólido, e os itens sobem por baixo sem
  // vazio nem salto.
  // Geometria estável durante o loading: o Resumo some da tela
  // enquanto o mês novo não pintou (nunca número do mês
  // anterior), mas a RESERVA não encolhe junto — encolher 52dp
  // e voltar ao pintar deslocava a lista inteira na troca de
  // mês (parte do pulo de 2026-12-25). Só a busca muda a
  // geometria, como sempre.
  const resumoReserva = !searchOpen && modulosMes.length >= 2
    ? 12 + 75 + 8 + 44 + resumoReservaH + 12 + 16
    : !searchOpen && modulosMes.length < 2
      ? 12 + 75 + 8 + singleResumoH + 16
      : 12 + 75 + 16;
  resumoReservaRef.current = resumoReserva;
  resumoOverlayRef.current.visible = resumoOverlayVisivel;
  resumoOverlayRef.current.open = resumoOpen;
  resumoOverlayRef.current.reservaH = resumoReservaH;
  resumoOverlayRef.current.singleVisible = singleResumoVisivel;
  resumoOverlayRef.current.singleH = singleResumoH;

  const searchField = (
    <SearchField
      value={query}
      onChangeText={setQuery}
      placeholder="Buscar no mês"
      accessibilityLabel="Buscar lançamentos no mês"
      onClose={closeSearch}
      surface="slate"
    />
  );

  // Hero verde-escuro do esboço aprovado — SÓ o cabeçalho muda: o título
  // "Fluxo" e os botões de busca e filtro viram botões translúcidos dentro
  // do hero. Todo o resto (carrossel, resumo, lista, gestos) continua igual.
  const hero = (
    <View className="flex-row items-center gap-3">
      {searchOpen ? (
        <View className="flex-1">{searchField}</View>
      ) : (
        <>
          <Text className="flex-1 text-2xl font-bold text-white" numberOfLines={1}>Fluxo</Text>
          <Pressable
            onPress={openSearch}
            accessibilityRole="button"
            accessibilityLabel="Buscar lançamentos"
            hitSlop={8}
            className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
          >
            <Ionicons name="search" size={20} color="#ffffff" />
          </Pressable>
          <Pressable
            onPress={() => setFilterOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`Opções e filtros${filter === 'ALL' ? '' : ` (filtro ativo: ${filter === 'INCOME' ? 'Entradas' : 'Saídas'})`}`}
            hitSlop={8}
            className="bg-white/20 rounded-full min-w-[44px] min-h-[44px] items-center justify-center flex-row gap-1.5 px-2"
          >
            {filter === 'ALL' ? (
              <Text className="text-2xl font-bold text-white leading-7">⋮</Text>
            ) : (
              <>
                {/* v131 — funil desenhado (não existe glifo de funil no Unicode):
                    triângulo + haste — no hero, em branco. */}
                <View className="items-center">
                  <View
                    style={{
                      width: 0,
                      height: 0,
                      borderLeftWidth: 7,
                      borderRightWidth: 7,
                      borderTopWidth: 8,
                      borderLeftColor: 'transparent',
                      borderRightColor: 'transparent',
                      borderTopColor: '#ffffff',
                    }}
                  />
                  <View className="w-[2px] h-[5px] bg-white" />
                </View>
                <Text className="text-xs font-bold text-white">
                  {filter === 'INCOME' ? 'Entradas' : 'Saídas'}
                </Text>
              </>
            )}
          </Pressable>
        </>
      )}
    </View>
  );

  return (
    <Screen
      hero={hero}
      // v86 (DESEMPENHO): LISTA VIRTUALIZADA — antes o mês inteiro (dias +
      // lançamentos + faturas + grupos) era montado dentro de uma ScrollView.
      body={
        <View ref={listWrapRef} collapsable={false} style={flowListStyle}>
        {/* Fechado, o deslocamento permanente sobe a lista -d e
            deixava vão branco embaixo (print 2026-12-29): a
            lista nasce estendida d para baixo (marginBottom
            negativo constante, recortada pelo pai) para o fundo
            continuar cheio. Constante ao abrir/fechar — nenhum
            layout troca no gesto, sem piscada. */}
        <Animated.View style={[{ flex: 1, marginBottom: resumoShiftAtivo ? -(resumoReservaH + 12) : 0 }, resumoListStyle]}>
        <FlowList
          // Remonta só ao entrar/sair do mês atual: voltar a ele
          // nasce já no Hoje pelo initialScrollIndex, autoridade
          // única do posicionamento (sem ocultar/revelar — a
          // FlashList não pinta itens no primeiro ciclo — e sem
          // âncora corrigindo depois). Entre meses vizinhos a
          // lista é a mesma de sempre.
          key={paintedMonth === monthOf(today) ? `fluxo-hoje-${paintedMonth}` : 'fluxo-outro'}
          initialToday={paintedMonth === monthOf(today) && !searchOpen}
          initialViewOffset={-resumoReserva}
          rows={flowRows}
          sortStore={sortStore}
          displayRowsRef={flowRowsRef}
          listRef={listRef}
          style={{ flex: 1 } as never}
          renderItem={renderRow}
          onScroll={resumoScrollHandler as never}
          onScrollBeginDrag={() => {
            userDraggedRef.current = true;
            // Dedo assumiu: cancela o alinhamento do expandir e a
            // âncora do hoje do retorno.
            expandScrollTokenRef.current++;
            anchorTokenRef.current++;
            hideNameBalloon();
          }}
          contentContainerStyle={{
            paddingHorizontal: 6, paddingTop: resumoReserva,
            // Reserva final = fundo do expandido a 61 do fim da
            // lista (17 do topo do "+" + 44 de respiro, desenho
            // aprovado): sem ela, expandido no fim do mês não tem
            // rolagem para subir até liberar a faixa.
            paddingBottom: 61,
            // Altura mínima rolável constante (não muda ao
            // abrir/fechar — mudar relayoutava a lista no meio do
            // gesto): garante o recolhimento completo mesmo com
            // poucos lançamentos, igual à Fatura.
            ...(modulosMes.length >= 2 ? { minHeight: 1600 } : null),
          }}
          // Header SÓ no estado vazio: vazio com pb-6 media 24dp
          // fantasmas que a estimativa de posição não contava —
          // a lista pintava 24dp abaixo e subia de uma vez ao
          // assentar (pulo do double clique, 2026-12-25).
          ListHeaderComponent={
            !loading && days.length === 0 ? (
              <View className="gap-3 pb-6">
                {searchQuery ? (
                  <EmptyState
                    icon={ICONS.busca}
                    title="Nenhum lançamento encontrado"
                    hint="Tente outro termo: título, categoria, conta ou valor."
                  />
                ) : (
                  <EmptyState
                    icon="🗓️"
                    title="Sem lançamentos no mês"
                    hint="Registre um lançamento manual ou importe um OFX."
                  />
                )}
              </View>
            ) : null
          }
        />
        </Animated.View>
        {/* UM container sobre a lista, fundo sólido contínuo
            (igual à Fatura): o card recolhe por cima e nenhum item
            vaza por vão/lateral nem aparece através do conteúdo. */}
        {showCalculando ? (
          <View pointerEvents="none" style={{ position: 'absolute', top: resumoReserva + 8, alignSelf: 'center', zIndex: 3, backgroundColor: '#064E3B', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 }}>
            <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }}>Calculando…</Text>
          </View>
        ) : null}
        {topoOverlay}
        <NameBalloon balloon={nameBalloon} fontSize={14.5} lineHeight={18} />
        </View>
      }
    >
      <ConfirmDialog
        visible={!!rowMenu}
        title="Ações do lançamento"
        message={rowMenu ? `"${rowMenu.title}"` : undefined}
        hint="Toque fora da caixa para fechar."
        buttons={[
          {
            label: 'Duplicar',
            color: 'gray',
            onPress: () => {
              const dup = rowMenu?.dupId;
              setRowMenu(null);
              if (dup) router.push({ pathname: '/lancamento', params: { dup } });
            },
          },
          { label: 'Cancelar', color: 'gray', onPress: () => setRowMenu(null) },
        ]}
        onClose={() => setRowMenu(null)}
      />
      <ConfirmDialog
        visible={filterOpen}
        title="Filtrar lançamentos"
        message={`Mostrando: ${filter === 'ALL' ? 'Tudo' : filter === 'INCOME' ? 'Entradas' : 'Saídas'}`}
        hint="Toque fora da caixa para fechar."
        buttons={(
          [
            { value: 'ALL', label: 'Tudo' },
            { value: 'INCOME', label: 'Entradas' },
            { value: 'EXPENSE', label: 'Saídas' },
          ] as Array<{ value: Filter; label: string }>
        ).map((o) => ({
          label: o.label,
          color: filter === o.value ? ('green' as const) : ('gray' as const),
          onPress: () => {
            setFilter(o.value);
            setFilterOpen(false);
          },
        }))}
        onClose={() => setFilterOpen(false)}
      />
      {/* v21 (bug 4): CONFIRMAÇÃO de exclusão/alteração */}
      <ConfirmDialog
        visible={confirm?.kind === 'tx'}
        title="Excluir lançamento?"
        message={
          confirm?.kind === 'tx'
            ? `"${confirm.tx.description}" sai definitivamente do app (movimento no banco incluído).`
            : undefined
        }
        buttons={[
          {
            label: 'Excluir',
            color: 'red',
            onPress: () => {
              if (confirm?.kind === 'tx') doExcluirTx(confirm.tx);
              setConfirm(null);
            },
          },
          { label: 'Cancelar', color: 'gray', onPress: () => setConfirm(null) },
        ]}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm?.kind === 'fixa'}
        title={
          confirm?.kind === 'fixa'
            ? `Excluir ${confirm.tx.type === 'INCOME' ? 'receita' : 'despesa'} fixa?`
            : 'Excluir conta fixa?'
        }
        message={
          confirm?.kind === 'fixa'
            ? `"${confirm.tx.description}": só este lançamento some, ou a conta fixa acaba a partir daqui. Os meses já pagos não são apagados.`
            : undefined
        }
        buttons={
          confirm?.kind === 'fixa'
            ? [
                {
                  label: 'Excluir apenas este lançamento',
                  color: 'red',
                  onPress: () => {
                    doExcluirFixa(confirm.tx, true);
                    setConfirm(null);
                  },
                },
                {
                  label: 'Excluir este e os próximos',
                  color: 'red',
                  onPress: () => {
                    doExcluirFixa(confirm.tx, false);
                    setConfirm(null);
                  },
                },
                { label: 'Cancelar', color: 'gray', onPress: () => setConfirm(null) },
              ]
            : []
        }
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm?.kind === 'group'}
        title="Excluir a operação consolidada?"
        message={
          confirm?.kind === 'group'
            ? `"${confirm.tx.description}": o GRUPO INTEIRO será apagado — linhas à vista, contas fixas criadas dentro e parcelamentos em aberto. Parcelas já pagas permanecem no histórico.`
            : undefined
        }
        buttons={[
          {
            label: 'Excluir o grupo inteiro',
            color: 'red',
            onPress: () => {
              if (confirm?.kind === 'group') doExcluirTx(confirm.tx);
              setConfirm(null);
            },
          },
          { label: 'Cancelar', color: 'gray', onPress: () => setConfirm(null) },
        ]}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm?.kind === 'parcela'}
        title="Excluir parcela(s) em aberto?"
        message={
          confirm?.kind === 'parcela'
            ? `Parcelas JÁ PAGAS nunca são excluídas — só as em aberto a partir da escolha. O custo total é recalculado (pagas + restante).`
            : undefined
        }
        buttons={
          confirm?.kind === 'parcela'
            ? [
                {
                  label: `Excluir apenas a ${confirm.sequence}º parcela`,
                  color: 'red',
                  onPress: () => {
                    doExcluirParcela({ planId: confirm.planId, sequence: confirm.sequence }, true);
                    setConfirm(null);
                  },
                },
                {
                  label: `Excluir da ${confirm.sequence}º em diante`,
                  color: 'red',
                  onPress: () => {
                    doExcluirParcela({ planId: confirm.planId, sequence: confirm.sequence }, false);
                    setConfirm(null);
                  },
                },
                { label: 'Cancelar', color: 'gray', onPress: () => setConfirm(null) },
              ]
            : []
        }
        onClose={() => setConfirm(null)}
      />
    </Screen>
  );
}
