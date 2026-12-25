/** Fatura do mês — v10:
 *  · v22 (bug 5): o indicador de PARCELAS (pill X/N) segue o MESMO padrão de
 *    alinhamento do símbolo de Fixo (bolinha ✓): fica na LINHA DO TÍTULO,
 *    ANTES da descrição — não mais solto à direita, abaixo do valor.
 *  · Itens com AÇÕES: "Alterar" e "Excluir" em cada lançamento da fatura.
 *    - Lançamento simples: exclusão FÍSICA (sai do banco de verdade).
 *    - Lançamento PARCELADO: regra padrão "daquela parcela em diante".
 *  · Bloco PAGAMENTO limpo: SEM campos de conta/valor — o botão "Pagar fatura"
 *    fica em destaque logo abaixo do resumo e abre a tela própria.
 *    (v157: o botão subiu para baixo do resumo; a seção só mostra os
 *    pagamentos feitos, quando há algum.)
 *  · v157: carrossel de meses no topo (troca de fatura sem voltar) e itens
 *    agrupados por data ("24 de junho"), com o nome do cartão em destaque
 *    no cartão de resumo — no estilo do print que o usuário mandou.
 *  · v164: mês SEM fatura não trava mais no "Carregando..." — mostra o estado
 *    vazio ("Sem fatura neste mês"), sem criar a fatura só por olhar o mês;
 *    o carrossel continua funcionando para voltar a um mês com fatura.
 *  · v166: Estornar em parcelado some quando QUALQUER parcela do plano já
 *    foi paga — na prática, só a 1ª parcela, antes de pagar, tem o botão.
 *    À vista não muda nada.
 *  · Pagamento mora dentro do card preto, síntese sem histórico
 *    (vídeo aprovado 2026-12-25): um botão só, a cor conta o
 *    estado — verde "Pagar Fatura", âmbar "Falta Pagar" na parcial
 *    (valor grande é a falta, card continua fino), selinho
 *    "✓ Paga: dd/mm" na paga total. Toque curto no âmbar paga o
 *    que falta; SEGURAR 1,5 SEGUNDO enche o próprio botão de cor
 *    (sem barrinha embaixo) e abre "Excluir R$ [valor]" →
 *    confirmado, o pagamento é apagado do banco e todo o
 *    movimento vinculado é ESTORNADO (conta e status da fatura voltam).
 *  · SEM alertas de sucesso (v10): ações concluem em silêncio e a tela se
 *    atualiza sozinha.
 */

import React from 'react';
import { View, Text, Pressable, Modal, StyleSheet, TextInput, Animated as NativeAnimated, Easing as NativeEasing, type ScrollViewInstance } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Extrapolation, interpolate, useAnimatedScrollHandler,
  useAnimatedStyle, useDerivedValue, useSharedValue,
} from 'react-native-reanimated';
import { colors } from '../../../../../src/theme';
import { showToast } from '../../../../../lib/toast';
import { useLocalSearchParams, router } from 'expo-router';
import { Ionicons } from '../../../../../src/components/icons';
import { Screen, Card, Badge, InstallmentPill, HeaderAction, DottedVerticalDivider, CardLimitAvailable } from '../../../../../src/components/ui';
import { ConfirmDialog } from '../../../../../src/components/ConfirmDialog';
import { FlowSwipeRow, type SwipeAction } from '../../../../../src/components/FlowSwipeRow';
import { MonthScroller, MONTH_SCROLLER_COLLAPSE_RANGE } from '../../../../../src/components/MonthScroller';
import { useDataEffect, type IsCurrent, useServices } from '../../../../../src/components/useDataEffect';
import type { Services } from '../../../../../src/services';
import { useAppStore } from '../../../../../src/store/appStore';
import { formatBRL } from '../../../../../src/lib/money';
import { ymdToBr, dayLabelExtenso, monthLabel, todaySP, monthAdd } from '../../../../../src/lib/dates';
import { ICONS } from '../../../../../src/theme/icons';
import { normalizeText } from '../../../../../src/lib/text';
import { MonthSnapshotCache } from '../../../../../src/lib/monthSnapshotCache';
import { marcarMaterializadoAlemDoHorizonte } from '../../../../../src/lib/maintenanceGuard';

interface Detail {
  liveStatus: string;
  dueCents: number;
  /** v149: fechamento do cartão (sugestão do estorno) + itens já estornados. */
  card: { closing_day: number; name: string; limit_cents: number | null } | null;
  /** Limite utilizado na fatura vista, 1 consulta em paralelo: aberta =
   *  consumo de hoje; quitada = retrato do fechamento dela (cinza). */
  limitUsedCents: number;
  limitSettled: boolean;
  refundedKeys: string[];
  /** v166: parcelas com estorno bloqueado (plano com alguma parcela PAGA). */
  refundBlockedInstallmentIds: string[];
  invoice: {
    id: string; reference_month: string; total_cents: number; paid_cents: number;
    credit_from_prev_cents: number; due_date: string | null; period_start: string | null; period_end: string | null;
  };
  items: Array<{
    id: string; amount_cents: number; description: string; occurred_on: string | null;
    sequence_number: number | null; total_installments: number | null; source_system: string | null;
    transaction_id: string | null; installment_id: string | null; plan_id: string | null;
  }>;
  payments: Array<{ id: string; amount_cents: number; paid_on: string | null; account_name: string | null }>;
}

/** Foto completa de um mês já visitado (rodada 5, igual ao Fluxo):
 *  detalhe + limites do carrossel, para pintar NA HORA ao voltar
 *  sem tocar no banco (antes: 11 consultas a cada troca de mês,
 *  inclusive voltando). A chave leva dataVersion + dia: qualquer
 *  gravação dá bump e invalida, virada de dia idem — número velho
 *  nunca volta. Mês sem fatura também fotografa (detail null). */
interface FaturaSnapshot {
  detail: Detail | null;
  minMonth: string;
  maxMonth: string | null;
}
const faturaSnapshotCache = new MonthSnapshotCache<FaturaSnapshot>(24);
const faturaFotoKey = (cardId: string, mes: string, dataVersion: number) =>
  MonthSnapshotCache.key(cardId, mes, dataVersion, todaySP());

/** Cabeçalho do card do dia, igual ao Fluxo: "14 de dez • seg"
 *  (aprovado 2026-12-23) ou "Sem data". */
function dayLabel(ymd: string | null): string {
  return ymd ? dayLabelExtenso(ymd) : 'Sem data';
}

/** v157 — itens agrupados por data (ordem original preservada). */
type SortDir = 'asc' | 'desc';

/** Ordenação por data fora do estado da tela (vídeo aprovado
 *  2026-12-24; prints 2026-12-25): o toque no Data — agora
 *  dentro do seletor de mês, igual ao Fluxo — inverte os dias
 *  no encostar do dedo e repinta SÓ a lista de itens e o
 *  próprio botão (preenchido forte quando invertido) — hero,
 *  scroller, conjunto e barra não participam. Estado na tela
 *  repintava tudo e parecia lento. Padrão ao abrir:
 *  maior→menor, igual ao Fluxo. */
function createSortDirStore() {
  let value: SortDir = 'desc';
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => value,
    toggle: () => {
      value = value === 'asc' ? 'desc' : 'asc';
      listeners.forEach((listener) => listener());
    },
  };
}
type SortDirStore = ReturnType<typeof createSortDirStore>;

function groupItemsByDate(
  items: Detail['items'],
  sortDir: SortDir,
  dayTotals: Map<string, number>,
): Array<{ key: string; label: string; items: Detail['items']; totalCents: number }> {
  const groups: Array<{ key: string; label: string; items: Detail['items']; totalCents: number }> = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  for (const item of items) {
    const key = item.occurred_on ?? 'sem-data';
    const found = byKey.get(key);
    if (found) { found.items.push(item); }
    else {
      // Pílula é o acumulado do DIA inteiro (vídeo aprovado), mesmo
      // com a busca filtrando os itens visíveis.
      const g = { key, label: dayLabel(item.occurred_on), items: [item], totalCents: dayTotals.get(key) ?? item.amount_cents };
      byKey.set(key, g);
      groups.push(g);
    }
  }
  // Só a ordem dos DIAS muda (filtro de data aprovado 2026-12-24);
  // dentro do dia, a ordem original fica. "Sem data" sempre por último.
  groups.sort((a, b) => {
    if (a.key === 'sem-data') return 1;
    if (b.key === 'sem-data') return -1;
    return sortDir === 'asc' ? (a.key < b.key ? -1 : 1) : (a.key > b.key ? -1 : 1);
  });
  return groups;
}


/** Card grande por dia (aprovado 2026-12-23, mesma disposição do
 *  Fluxo): um card só por dia, cabeçalho dentro dele e itens
 *  separados por divisória fina — sem card individual por item. */
const DAY_CARD_STYLE = {
  marginBottom: 12, paddingBottom: 5, backgroundColor: '#FFFFFF', borderWidth: 1,
  borderColor: '#E2E8F0', borderRadius: 18, overflow: 'hidden' as const,
  shadowColor: '#0F172A', shadowOpacity: 0.05, shadowRadius: 10,
  shadowOffset: { width: 0, height: 3 }, elevation: 2,
} as const;
const DAY_HEAD_STYLE = {
  flexDirection: 'row' as const, alignItems: 'center' as const,
  justifyContent: 'space-between' as const, gap: 10,
  paddingTop: 13, paddingBottom: 8, paddingLeft: 13, paddingRight: 13,
  backgroundColor: '#FFFFFF',
} as const;
const DAY_HEAD_TEXT_STYLE = { fontSize: 14.5, lineHeight: 17, letterSpacing: -0.2 } as const;
/** Pílula do acumulado do dia (aprovado 2026-12-24): só o valor, sem
 *  "No dia" — a data já está do lado. Vermelha no gasto, verde se o
 *  dia fechar em crédito, cinza na fatura paga (efetivado é cinza). */
const DAY_TOTAL_PILL_STYLE = {
  borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, flexShrink: 0,
} as const;
const DAY_TOTAL_TEXT_STYLE = { fontSize: 12.5, lineHeight: 16, fontWeight: '800' as const, color: '#FFFFFF' } as const;
const DAY_ITEM_STYLE = {
  flexDirection: 'row' as const, alignItems: 'center' as const, gap: 9,
  paddingTop: 8, paddingBottom: 8, paddingLeft: 13, paddingRight: 13,
  borderTopWidth: 1, borderTopColor: '#F1F5F9', backgroundColor: '#FFFFFF',
} as const;
const DAY_ITEM_FIRST_STYLE = { ...DAY_ITEM_STYLE, borderTopWidth: 0 } as const;
const CASH_DOT_STYLE = { width: 11, height: 11, borderRadius: 6 } as const;
const FIXED_SYMBOL_STYLE = {
  width: 24, height: 24, borderRadius: 12,
  alignItems: 'center' as const, justifyContent: 'center' as const,
} as const;

/** Ciclo do botão da fatura (vídeo aprovado 2026-12-25): um
 *  botão só, a cor conta o estado — verde "Pagar Fatura" (aberta),
 *  âmbar "Falta Pagar" (parcial), selinho "✓ Paga:" (paga total).
 *  Toque curto no âmbar abre Registrar Pagamento já com a falta;
 *  SEGURAR 1,5 s enche o PRÓPRIO botão de cor mais forte, da
 *  esquerda pra direita, sem barrinha embaixo e sem espaço novo —
 *  encheu, abre a exclusão; soltou antes, a cor volta e NÃO abre
 *  pagamento nenhum (toque só vale toque curto, até 400 ms e sem
 *  arrastar). Com 2+ pagamentos, segurar exclui o último (repetir
 *  exclui os anteriores, um a um) e o ×quantidade diminui. Mesmo
 *  mecanismo de sempre (scaleX no driver nativo, sem thread JS). */
const HOLD_MS = 1500;
const TAP_MAX_MS = 400;

function HoldFillButton({ onTap, onHoldComplete, accessibilityLabel, buttonStyle, fillColors, badge, children }: {
  onTap?: () => void;
  onHoldComplete: () => void;
  accessibilityLabel: string;
  buttonStyle: object;
  fillColors: [string, string];
  badge?: string;
  children: (textLight: boolean) => React.ReactNode;
}) {
  const holdProgress = React.useRef(new NativeAnimated.Value(0)).current;
  const [holding, setHolding] = React.useState(false);
  const [textLight, setTextLight] = React.useState(false);
  const pressStartRef = React.useRef(0);
  const pressPosRef = React.useRef({ x: 0, y: 0 });
  const longFiredRef = React.useRef(false);
  const lightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearLightTimer = React.useCallback(() => {
    if (lightTimerRef.current) { clearTimeout(lightTimerRef.current); lightTimerRef.current = null; }
  }, []);
  const resetFill = React.useCallback((animated: boolean) => {
    clearLightTimer();
    holdProgress.stopAnimation();
    if (animated) {
      // Soltou antes de encher: a cor volta (vídeo aprovado).
      NativeAnimated.timing(holdProgress, {
        toValue: 0, duration: 200, easing: NativeEasing.out(NativeEasing.quad), useNativeDriver: true,
      }).start(() => { setHolding(false); setTextLight(false); });
    } else {
      holdProgress.setValue(0);
      setHolding(false);
      setTextLight(false);
    }
  }, [holdProgress, clearLightTimer]);
  return (
    <Pressable
      onPressIn={(e) => {
        pressStartRef.current = Date.now();
        pressPosRef.current = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
        longFiredRef.current = false;
        setHolding(true);
        holdProgress.stopAnimation();
        holdProgress.setValue(0);
        NativeAnimated.timing(holdProgress, {
          toValue: 1, duration: HOLD_MS, easing: NativeEasing.linear, useNativeDriver: true,
        }).start();
        // Texto clareia quando o enchimento passa da metade, pra
        // continuar legível com o botão cheio (print aprovado).
        clearLightTimer();
        lightTimerRef.current = setTimeout(() => setTextLight(true), HOLD_MS * 0.45);
      }}
      onPressOut={(e) => {
        if (longFiredRef.current) return;
        const duration = Date.now() - pressStartRef.current;
        const moved = Math.hypot(
          e.nativeEvent.locationX - pressPosRef.current.x,
          e.nativeEvent.locationY - pressPosRef.current.y,
        );
        resetFill(true);
        // Toque só vale toque curto: segurou um pouco e soltou,
        // cancela e não abre pagamento nenhum (vídeo aprovado).
        if (onTap && duration <= TAP_MAX_MS && moved <= 12) onTap();
      }}
      onLongPress={() => { longFiredRef.current = true; resetFill(false); onHoldComplete(); }}
      delayLongPress={HOLD_MS}
      hitSlop={{ top: 5, bottom: 5 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={{ position: 'relative', flexShrink: 0 }}
    >
      <View style={{ borderRadius: 999, overflow: 'hidden', height: 27, justifyContent: 'center', ...buttonStyle }}>
        {holding ? (
          <NativeAnimated.View
            pointerEvents="none"
            style={{
              position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
              transformOrigin: 'left center',
              transform: [{ scaleX: holdProgress }],
            }}
          >
            <LinearGradient
              colors={fillColors}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ flex: 1, borderTopRightRadius: 999, borderBottomRightRadius: 999 }}
            />
          </NativeAnimated.View>
        ) : null}
        {children(textLight)}
      </View>
      {badge ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute', bottom: -7, right: -7, zIndex: 2,
            backgroundColor: '#FFFBEB', borderWidth: 1.5, borderColor: '#F59E0B',
            borderRadius: 999, height: 16, paddingHorizontal: 5,
            alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 9.5, lineHeight: 12, fontWeight: '900', color: '#92400E' }} numberOfLines={1}>
            {badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

type NameRect = { x: number; y: number; width: number; height: number };

/**
 * Linha do item dentro do card do dia (aprovado 2026-12-23, mesma
 * disposição do Fluxo): símbolo na borda — ponto à vista, circular
 * de fixo, pílula dividida de parcelado — nome no início e valor à
 * direita, linha limpa; as funções moram no swipe (print v2 aprovado
 * 2026-12-23). Título numa linha só, cortado
 * com " (...)" e balão do nome inteiro ao tocar (some em 1,2 s).
 * O corte é medido no texto desenhado; só linha cortada repinta.
 */
const InvoiceItemRow = React.memo(function InvoiceItemRow({ description, locked, isFixed, sequence, total, isRefunded, amount, amountClassName, credit, first, onShowFullName }: {
  description: string;
  locked: boolean;
  isFixed: boolean;
  sequence: number | null;
  total: number | null;
  isRefunded: boolean;
  amount: string;
  amountClassName: string;
  credit: boolean;
  first: boolean;
  onShowFullName: (title: string, rect: NameRect) => void;
}) {
  const [trunc, setTrunc] = React.useState<{ title: string; shown: number } | null>(null);
  const truncValid = !!trunc && trunc.title === description;
  const displayTitle = truncValid
    ? `${description.slice(0, Math.max(6, trunc.shown - 5)).trimEnd()} (...)`
    : description;
  const rootRef = React.useRef<React.ElementRef<typeof View>>(null);
  const onTitleLayout = React.useCallback(
    (e: { nativeEvent: { lines: Array<{ text: string }> } }) => {
      const line = e.nativeEvent.lines[0];
      if (!line || line.text === description || displayTitle !== description) return;
      const shown = line.text.replace(/…$/, '').length;
      setTrunc((cur) =>
        cur && cur.title === description && cur.shown === shown
          ? cur
          : { title: description, shown }
      );
    },
    [description, displayTitle]
  );
  const handlePress = React.useCallback(() => {
    if (!truncValid) return;
    rootRef.current?.measureInWindow((x, y, width, height) => {
      onShowFullName(description, { x, y, width, height });
    });
  }, [truncValid, description, onShowFullName]);
  return (
    <View ref={rootRef} collapsable={false} style={first ? DAY_ITEM_FIRST_STYLE : DAY_ITEM_STYLE}>
      {sequence != null && total ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <InstallmentPill mini settled={locked} income={credit} current={sequence} total={total} />
        </View>
      ) : isFixed ? (
        <View style={[FIXED_SYMBOL_STYLE, { backgroundColor: locked ? '#64748B' : '#0F172A' }]}>
          <Ionicons name="refresh" size={17} color="#fff" />
        </View>
      ) : (
        <View style={[CASH_DOT_STYLE, { backgroundColor: locked ? '#94A3B8' : credit ? '#059669' : '#E11D48' }]} />
      )}
      <View className="flex-1" style={{ minWidth: 0 }}>
        <Pressable
          onPress={truncValid ? handlePress : undefined}
          hitSlop={{ top: 8, bottom: 8 }}
          accessibilityLabel={description}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            onTextLayout={onTitleLayout}
            className={`font-semibold ${locked ? 'text-slate-400' : 'text-slate-900'}`}
            style={{ fontSize: 14.5, lineHeight: 18, minWidth: 0 }}
          >
            {displayTitle}
          </Text>
        </Pressable>
      </View>
      {isRefunded ? (
        <Text className="text-[10px] font-bold text-emerald-700 bg-emerald-100 rounded-full px-2 py-0.5 shrink-0">Estornado</Text>
      ) : null}
      <Text
        className={`font-bold shrink-0 ${amountClassName}`}
        style={{ fontSize: 14.5, lineHeight: 18, fontWeight: '800' }}
      >
        {amount}
      </Text>
    </View>
  );
});

type InvoiceItem = Detail['items'][number];

/** Linha do item memoizada: tecla da busca refaz a lista filtrada,
 *  mas linha que continua nela não repinta (item é o mesmo objeto da
 *  carga; ações despacham por callbacks estáveis da tela). */
const InvoiceItemCard = React.memo(function InvoiceItemCard({
  item, locked, isFixed, isRefunded, canRefund, first, last,
  showNameBalloon, onRefund, onConfirmTx, onConfirmParcela,
}: {
  item: InvoiceItem;
  locked: boolean;
  isFixed: boolean;
  isRefunded: boolean;
  canRefund: boolean;
  first: boolean;
  last: boolean;
  showNameBalloon: (title: string, rect: NameRect) => void;
  onRefund: (item: InvoiceItem) => void;
  onConfirmTx: (txId: string, label: string) => void;
  onConfirmParcela: (planId: string, sequence: number, label: string) => void;
}) {
  const handleRefund = React.useCallback(() => onRefund(item), [onRefund, item]);
  const handleAlterar = React.useCallback(() => {
    if (item.transaction_id) {
      router.push({ pathname: '/lancamento', params: { edit: item.transaction_id } });
    } else if (!item.plan_id) {
      showToast('Parcelamento não encontrado', 'err');
    } else {
      router.push({ pathname: '/plano/[id]', params: { id: item.plan_id } });
    }
  }, [item]);
  const handleAjuste = React.useCallback(() => {
    if (!item.plan_id) { showToast('Parcelamento não encontrado', 'err'); return; }
    router.push({ pathname: '/ajustar-parcelas/[id]', params: { id: item.plan_id } });
  }, [item]);
  const handleExcluir = React.useCallback(() => {
    if (item.transaction_id) onConfirmTx(item.transaction_id, item.description);
    else if (item.plan_id && item.sequence_number != null) {
      onConfirmParcela(item.plan_id, item.sequence_number, item.description);
    }
  }, [item, onConfirmTx, onConfirmParcela]);
  // Swipe no mesmo gesto do Fluxo (print v2 aprovado 2026-12-23):
  // deslizar para a DIREITA revela o Estornar à esquerda; para a
  // ESQUERDA, Alterar/Ajuste/Excluir à direita. Sem botõezinhos embaixo
  // do nome. Fatura paga (locked) e item sem função: linha pura, sem
  // gesto nem camada de ações montada.
  const primary: SwipeAction | null = !locked && canRefund
    ? { label: 'Estornar', bgClass: 'bg-emerald-600', icon: '↩', onPress: handleRefund }
    : null;
  const actions: SwipeAction[] = [];
  if (!locked && item.transaction_id) {
    actions.push(
      { label: 'Alterar', bgClass: 'bg-slate-700', onPress: handleAlterar },
      { label: 'Excluir', bgClass: 'bg-rose-600', onPress: handleExcluir },
    );
  } else if (!locked && item.installment_id) {
    actions.push({ label: 'Alterar', bgClass: 'bg-slate-700', onPress: handleAlterar });
    if (item.amount_cents >= 0) {
      actions.push({ label: 'Ajuste', bgClass: 'bg-violet-600', onPress: handleAjuste });
    }
    actions.push({ label: 'Excluir', bgClass: 'bg-rose-600', onPress: handleExcluir });
  }
  const row = (
    <InvoiceItemRow
      description={item.description}
      locked={locked}
      isFixed={isFixed}
      sequence={item.sequence_number}
      total={item.total_installments}
      isRefunded={isRefunded}
      amount={`${item.amount_cents < 0 ? '+' : ''}${formatBRL(item.amount_cents)}`}
      amountClassName={locked ? 'text-slate-400' : item.amount_cents < 0 ? 'text-emerald-600' : 'text-rose-600'}
      credit={item.amount_cents < 0}
      first={first}
      onShowFullName={showNameBalloon}
    />
  );
  if (!primary && actions.length === 0) return row;
  return (
    <FlowSwipeRow primary={primary} actions={actions} integrated integratedLast={last}>
      {row}
    </FlowSwipeRow>
  );
});

/** Lista de itens memoizada: balão do nome, pagamentos e medidas do
 *  cabeçalho repintam a tela, mas NÃO reconstróem os N itens (antes:
 *  agrupar + formatBRL + closures por item a cada estado da tela —
 *  auditoria de desperdício 2026-12-22). Só detail/query/locked e a
 *  ordenação por data (store isolado, assinado aqui) mudam. */
const InvoiceItemsList = React.memo(function InvoiceItemsList({
  detail, query, locked, sortStore, showNameBalloon, onRefund, onConfirmTx, onConfirmParcela,
}: {
  detail: Detail;
  query: string;
  locked: boolean;
  sortStore: SortDirStore;
  showNameBalloon: (title: string, rect: NameRect) => void;
  onRefund: (item: InvoiceItem) => void;
  onConfirmTx: (txId: string, label: string) => void;
  onConfirmParcela: (planId: string, sequence: number, label: string) => void;
}) {
// Descrição normalizada uma vez por carga: cada tecla da busca
// comparava normalizeText em TODAS as descrições de novo.
const normalizedDescriptions = React.useMemo(
  () => detail.items.map((i) => normalizeText(i.description)),
  [detail.items]
);
const normalizedQuery = normalizeText(query.trim());
const filteredItems = normalizedQuery
  ? detail.items.filter((_, idx) => normalizedDescriptions[idx].includes(normalizedQuery))
  : detail.items;
const refundedSet = React.useMemo(() => new Set(detail.refundedKeys), [detail.refundedKeys]);
const refundBlockedSet = React.useMemo(
  () => new Set(detail.refundBlockedInstallmentIds),
  [detail.refundBlockedInstallmentIds]
);
const sortDir = React.useSyncExternalStore(sortStore.subscribe, sortStore.getSnapshot, sortStore.getSnapshot);
const dayTotals = React.useMemo(() => {
  const totals = new Map<string, number>();
  for (const item of detail.items) {
    const key = item.occurred_on ?? 'sem-data';
    totals.set(key, (totals.get(key) ?? 0) + item.amount_cents);
  }
  return totals;
}, [detail.items]);
const groups = React.useMemo(
  () => groupItemsByDate(filteredItems, sortDir, dayTotals),
  [filteredItems, sortDir, dayTotals]
);

/** Itens: conteúdo da lista que rola por baixo do
 *  conjunto sobreposto e do ITENS travado. */
return (
  <View>
    {filteredItems.length === 0 ? (
      <Card><Text className="text-slate-500 text-sm">{query.trim() ? `Nada encontrado para "${query.trim()}".` : 'Nenhum item nesta fatura.'}</Text></Card>
    ) : (
      groups.map((g) => (
        <View key={g.key} style={DAY_CARD_STYLE}>
          <View style={DAY_HEAD_STYLE}>
            <Text className="font-extrabold text-slate-800" style={DAY_HEAD_TEXT_STYLE}>
              {g.label}
            </Text>
            <View style={[DAY_TOTAL_PILL_STYLE, {
              backgroundColor: locked || g.totalCents === 0 ? '#64748B'
                : g.totalCents < 0 ? '#059669' : '#E11D48',
            }]}>
              <Text style={DAY_TOTAL_TEXT_STYLE}>{formatBRL(g.totalCents)}</Text>
            </View>
          </View>
          {g.items.map((item, idx) => {
        const refundKey = item.transaction_id
          ? `TX:${item.transaction_id}`
          : item.installment_id
            ? `INST:${item.installment_id}`
            : null;
        const isRefunded = refundKey != null && refundedSet.has(refundKey);
        // v166: parcela de plano com alguma parcela já PAGA — sem botão
        // Estornar em nenhuma parcela do plano. À vista não muda.
        const refundBlocked = item.installment_id != null
          && refundBlockedSet.has(item.installment_id);
        const isLaterInstallment = item.sequence_number != null && item.sequence_number > 1;
        const isFixed = item.source_system === 'RECURRENCE';
        const canRefund = !locked && item.amount_cents > 0 && !isRefunded && refundKey != null && !refundBlocked && !isLaterInstallment && !isFixed;
        return (
          <InvoiceItemCard
            key={item.id}
            item={item}
            locked={locked}
            isFixed={isFixed}
            isRefunded={isRefunded}
            canRefund={canRefund}
            first={idx === 0}
            last={idx === g.items.length - 1}
            showNameBalloon={showNameBalloon}
            onRefund={onRefund}
            onConfirmTx={onConfirmTx}
            onConfirmParcela={onConfirmParcela}
          />
        );
          })}
        </View>
      ))
    )}

  </View>
);

});

/** Maior mês já mantido nesta versão/dia (sessão): trocar de mês na
 *  Fatura não refaz parcela/fixa que já nasceu. */
let faturaMaintainedThrough: { month: string; version: number; day: string } | null = null;

export default function FaturaScreen() {
  const { id, mes } = useLocalSearchParams<{ id: string; mes: string }>();
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  /** Foto do mês já visitado nesta versão/dia (rodada 5): remontar
   *  a tela pinta dela no primeiro quadro, sem banco. Sem foto,
   *  nasce como antes e a carga monta. */
  const [fotoInicial] = React.useState(() =>
    faturaSnapshotCache.get(faturaFotoKey(id, mes, useAppStore.getState().dataVersion))
  );
  const [detail, setDetail] = React.useState<Detail | null>(fotoInicial?.detail ?? null);
  /** v164: a carga terminou (com fatura ou sem) — sem isso, mês sem fatura
   *  ficava preso no "Carregando..." para sempre. */
  const [loaded, setLoaded] = React.useState(fotoInicial !== undefined);
  /** v201.1 — busca nos itens da fatura (mesma lupa do Fluxo). */
  const [searchOpen, setSearchOpen] = React.useState(false);
  // v201.1 — carrossel começa na fatura mais antiga do cartão (MIN no banco,
  // sem ler todas as faturas a cada troca de mês).
  const [minMonth, setMinMonth] = React.useState(fotoInicial?.minMonth ?? mes);
  // Carrossel travado nos meses com fatura (Tiago, vídeo 2026-12-21):
  // dez/26 e jan/27 com fatura, fev/27 sem — fev não aparece nem é
  // alcançável. undefined = ainda carregando; null = fixa no cartão
  // sem fim (todo mês futuro tem fatura, sem teto).
  const [maxMonth, setMaxMonth] = React.useState<string | null | undefined>(fotoInicial?.maxMonth);
  const [query, setQuery] = React.useState('');
  /** Ordenar itens só por data (prints aprovados 2026-12-25):
   *  botão "⇅ Data" dentro do seletor de mês, igual ao Fluxo —
   *  encostar inverte os dias na hora, sem folha nem mensagem,
   *  e o botão fica preenchido forte enquanto invertido. Store
   *  isolado: só lista e botão repintam, a tela não. */
  const [sortStore] = React.useState(createSortDirStore);
  const toggleSortDir = React.useCallback(() => sortStore.toggle(), [sortStore]);
  /** Larguras medidas da faixa do ITENS e do rótulo: alimentam
   *  o deslocamento do rótulo até o centro ao rolar. */
  const [itensFaixaW, setItensFaixaW] = React.useState(0);
  const [itensLabelW, setItensLabelW] = React.useState(0);
  /** Larguras medidas do conjunto e do valor do card preto: o valor
   *  viaja para a direita ao rolar até encostar onde a barra
   *  recolhida mostra o mesmo número (vídeo aprovado 2026-12-25). */
  const [headW, setHeadW] = React.useState(0);
  const [valorW, setValorW] = React.useState(0);
  /** Altura natural do card preto (conteúdo medido): a peça única
   *  do morph nasce com ela e encolhe até a barra fina de 38 (print altura fina aprovado 2026-12-25). */
  const [cardH, setCardH] = React.useState(92);
  // Balão do nome completo do item: desenhado pela tela, por cima da
  // lista inteira (dentro do card o vizinho desenhava por cima).
  const [nameBalloon, setNameBalloon] = React.useState<{ title: string; left: number; top?: number; bottom?: number; maxWidth: number; below: boolean } | null>(null);
  const nameBalloonTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyWrapRef = React.useRef<React.ElementRef<typeof View>>(null);
  const hideNameBalloon = React.useCallback(() => {
    if (nameBalloonTimer.current) clearTimeout(nameBalloonTimer.current);
    nameBalloonTimer.current = null;
    setNameBalloon((cur) => (cur ? null : cur));
  }, []);
  const showNameBalloon = React.useCallback((title: string, rect: NameRect) => {
    const place = (wrapX: number, wrapY: number, wrapW: number, wrapH: number) => {
      if (nameBalloonTimer.current) clearTimeout(nameBalloonTimer.current);
      const relY = rect.y - wrapY;
      const left = Math.max(8, rect.x - wrapX + 8);
      // Item perto do topo: balão acima ficaria sob o conjunto
      // resumo/ITENS — abre abaixo do card.
      const below = relY < 76 && wrapH - (relY + rect.height) > 76;
      setNameBalloon({
        title,
        left,
        ...(below
          ? { top: relY + rect.height + 7 }
          : { bottom: wrapH - relY + 7 }),
        maxWidth: Math.max(120, Math.min(rect.width * 0.88, wrapW - left - 8)),
        below,
      });
      nameBalloonTimer.current = setTimeout(() => setNameBalloon(null), 1200);
    };
    if (bodyWrapRef.current) {
      bodyWrapRef.current.measureInWindow((x, y, w, h) => place(x, y, w, h));
    } else {
      place(0, 0, rect.x + rect.width + 16, rect.y + rect.height + 400);
    }
  }, []);
  React.useEffect(() => () => {
    if (nameBalloonTimer.current) clearTimeout(nameBalloonTimer.current);
  }, []);
  /** Recolhimento do conjunto resumo+pagamento ao rolar: expandido
   *  no topo, barra de uma linha + ITENS travados rolando. O desenho
   *  atual (sem animar altura nem top) está detalhado junto dos
   *  estilos animados, abaixo do scrollerProgress. Sem snap/encaixe
   *  e sem ponte JS por evento de rolagem: o handler só grava a
   *  posição num shared value (thread nativa). */
  const scrollRef = React.useRef<ScrollViewInstance | null>(null);
  const scrollY = useSharedValue(0);
  /** Altura natural do conjunto expandido (medida no layout). O estado
   *  JS alimenta a altura mínima rolável; o SV, a faixa da animação. */
  const headH = useSharedValue(88);
  const [headHeightPx, setHeadHeightPx] = React.useState(88);
  /** Lista só aparece depois da primeira medida: o respiro inicial já
   *  nasce certo, sem o pulo de corrigir a altura depois. */
  const [headMeasured, setHeadMeasured] = React.useState(false);
  /** Altura visível da lista (medida no layout) — alimenta a altura
   *  mínima rolável abaixo. */
  const [listViewportH, setListViewportH] = React.useState(0);
  const BAR_H = 38;
  const ITENS_H = 36;
  /** ITENS encostado no conjunto (print aprovado 2026-12-23): o vão
   *  de 16 entre a barra recolhida e o rótulo sumiu — restam 2 + o
   *  respiro interno do próprio rótulo. Vale expandido e recolhido,
   *  porque o respiro da lista usa a mesma constante: o primeiro
   *  item continua 12 abaixo do ITENS nos dois estados. */
  const HEAD_GAP = 2;
  /** Nivelamento sob o carrossel (vídeo 2026-12-15): o card da fatura
   *  encostava no carrossel (0px) e o "Sem fatura neste mês" ficava
   *  16px abaixo — ao trocar de mês, um saltava em relação ao outro.
   *  Os dois nascem no mesmo ponto, 8px abaixo do carrossel: o
   *  sem-fatura sobe um pouquinho, o card desce um pouquinho. */
  const CARD_TOP_GAP = 8;
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => { scrollY.value = e.contentOffset.y; },
  });
  // Scroller fininho ao rolar (vídeo v48 aprovado 2026-12-24,
  // mesma peça do Fluxo): a lista da Fatura nasce no topo, então
  // o progresso é função direta da posição — recolhe gradual no
  // começo da rolagem e abre de volta voltando ao topo. A peça
  // mora numa faixa fixa sobre a lista e afina dentro dela; o
  // conjunto expandido rola junto com o conteúdo, por baixo.
  const scrollerProgress = useDerivedValue(() =>
    Math.min(1, Math.max(0, scrollY.value / MONTH_SCROLLER_COLLAPSE_RANGE))
  );
  /** Recolhimento SEM animar altura nem top (correção dos vídeos
   *  2026-12-24, terceira tentativa): as duas anteriores mantinham
   *  recorte com altura animada / barra com top animado sobre a
   *  lista, e o conjunto congelava no meio da rolagem — vão maior
   *  que a barra, ITENS deslocado, tudo só destravando quando um
   *  toque num item forçava o redesenho. Agora:
   *  · o conjunto expandido mora DENTRO da lista e sai de cena
   *    rolando junto com o conteúdo (só a opacidade dele anima);
   *  · barra recolhida e ITENS moram em posição FIXA final
   *    (logo abaixo do scroller fininho) e só animam
   *    opacidade/translate — nenhuma altura, nenhum top;
   *  · o ITENS desce por translateY até encostar embaixo do
   *    conjunto expandido em repouso e sobe 1px por px rolado
   *    até travar na posição final: é a mesma peça nos dois
   *    estados, sem duplicar rótulo.
   *  Geometria (somas conferidas, seletor fino 2026-12-25): repouso = 12 + scroller 75
   *  + 8 + conjunto + 2 + ITENS 36, primeiro item 12 abaixo;
   *  recolhido = scroller fininho até 53, barra fina 61–99, ITENS
   *  99–137, primeiro item em 149. O encolhimento total do
   *  topo é conjunto + 1, então a faixa de rolagem do
   *  recolhimento é essa — item encosta embaixo do ITENS sem
   *  vão e sem salto (a faixa antiga era só conjunto − barra,
   *  menor que o encolhimento total: sobrava vão). */
  const headRange = () => {
    'worklet';
    return Math.max(34 + headH.value - BAR_H, 1);
  };
  /** Fatura paga recolhe em cinza do efetivado (#64748B), igual ao
   *  limite histórico e ao pagamento (print aprovado 2026-12-23);
   *  quem ainda deve recolhe em VERMELHO (vídeo dele 2026-12-25:
   *  "se tem coisa a pagar, não pode estar preto... preto para
   *  cinza é pouca diferença. Tem que ficar vermelho, porque eu
   *  tenho que pagar isso aí"). O card expandido continua preto;
   *  a cor entra por dentro da peça ao encolher. */
  const invoicePaid = detail?.liveStatus === 'PAID';
  /** Data da quitação (último pagamento) para a linha recolhida. */
  const lastPaidOn = detail?.payments.reduce<string | null>(
    (acc, pay) => (pay.paid_on && (!acc || pay.paid_on > acc) ? pay.paid_on : acc), null
  ) ?? null;
  /** Vídeo 2026-12-24 19:40: o conjunto esmaecendo desde o começo
   *  virava fantasma no meio da tela e deixava faixa vazia ("sumiu
   *  de uma vez", "cards passando lá no fundo"). Agora ele rola
   *  SÓLIDO e vai sendo coberto pela tela sólida de cima (faixa do
   *  scroller até 99 + ITENS de largura total subindo encostado
   *  nele): a janela visível do conjunto encolhe até fechar, e só
   *  no trecho final (últimos 15%) a fatia que resta esmaece
   *  enquanto a barra de uma linha termina de nascer — a
   *  transformação continua, sem fantasma nem faixa vazia. */
  /** PEÇA ÚNICA do morph (vídeo dele 2026-12-25, terceira rodada:
   *  "o preto ele não se transforma, ele é substituído, não quero
   *  essa gambiarra"): o card preto NÃO mora mais na lista nem
   *  existe barra separada nascendo por cima. É um contêiner fixo
   *  só, acima da faixa sólida, que ao rolar sobe (topo 95 → 61)
   *  e encolhe (altura do card 92 → barra 38) acompanhando o dedo — o
   *  fundo dele é o card e vira a barra, a mesma peça do começo
   *  ao fim. Altura animada aqui não trava nada: o contêiner é
   *  absoluto sobre a lista, animar a altura dele não mexe no
   *  layout da lista (o congelamento antigo era recorte/top
   *  animados SEGURANDO a geometria da lista). O fundo da peça
   *  encosta no ITENS o caminho inteiro (baixo do card e topo do
   *  ITENS descem os mesmos cardH + 1). */
  const morphRange = 34 + cardH - BAR_H;
  const morphCardStyle = useAnimatedStyle(() => ({
    height: interpolate(scrollY.value, [0, morphRange], [cardH, BAR_H], Extrapolation.CLAMP),
    transform: [{
      translateY: interpolate(scrollY.value, [0, morphRange], [34, 0], Extrapolation.CLAMP),
    }],
  }), [cardH, morphRange]);
  /** Cor da barra recolhida entra POR DENTRO da peça, sobre o
   *  degradê, na segunda metade do caminho: cinza na paga,
   *  vermelho padrão do sistema (colors.expense, o mesmo das
   *  pílulas e valores de despesa — vídeo dele 2026-12-25:
   *  "esse vermelho não é o vermelho padrão de sistema não")
   *  em quem ainda deve (aberta, fechada,
   *  parcial, vencida). Sem devido e sem paga (fatura zerada),
   *  fica o preto do card. */
  const invoiceOwing = !invoicePaid && (detail?.dueCents ?? 0) > 0;
  const morphBarColorStyle = useAnimatedStyle(() => ({
    opacity: invoicePaid || invoiceOwing
      ? interpolate(scrollY.value, [morphRange * 0.55, morphRange], [0, 1], Extrapolation.CLAMP)
      : 0,
  }), [invoicePaid, invoiceOwing, morphRange]);
  // Status/vencimento dentro da peça: entra no fim, quando o
  // valor já está pousando à direita — sem competir com ele.
  const headBarStatusStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [morphRange * 0.6, morphRange * 0.92], [0, 1], Extrapolation.CLAMP),
    transform: [{
      translateX: interpolate(scrollY.value, [morphRange * 0.6, morphRange * 0.92], [-8, 0], Extrapolation.CLAMP),
    }],
  }), [morphRange]);
  /** Morph do card preto compacto (vídeo aprovado 2026-12-25):
   *  transformação gradual acompanhando o dedo, só transform/
   *  opacidade na thread nativa — nenhuma altura nem top animados
   *  (a lição do congelamento continua valendo). Fases do vídeo:
   *  na primeira metade título, limite, divisória, Vence e Pagar
   *  encolhem e saem (cortados pela faixa sólida de cima, sem
   *  esmaecer por cima da lista); o valor sobe diminuindo e viaja
   *  para a direita até o lugar dele na barra recolhida, que
   *  termina de nascer por cima no mesmo ponto — um número só,
   *  em todos os estados (paga inclusive: o valor é o total). */
  // Valor exibido e fonte unica do card e da barra recolhida:
  // paga mostra o total da fatura (nunca o devido zerado, o
  // "zero zero" do video dele 2026-12-25); parcial mostra a
  // falta; aberta/fechada/vencida, o devido. Sendo o mesmo
  // numero nos dois lugares, o valor viaja em TODOS os estados
  // com o mesmo movimento — antes, na paga, ele ficava parado
  // na camada fixa e sobrepunha o pagamento confirmado.
  const valorExibidoCents = detail
    ? (invoicePaid
      ? Math.max(detail.invoice.total_cents - detail.invoice.credit_from_prev_cents, 0)
      : detail.dueCents)
    : 0;
  /** Parcial (vídeo aprovado 2026-12-25): o número grande é a
   *  falta em âmbar e o mesmo botão fica âmbar "Falta Pagar" —
   *  sem "Fatura: cheio" no card: 92dp igual à aberta e à paga
   *  (selinho ×quantidade embaixo do botão, print aprovado
   *  2026-12-25; altura única, sem pulo ao trocar de mês).
   *  Quanto pagou não aparece, ali é síntese. */
  const invoicePartial = detail?.liveStatus === 'PARTIALLY_PAID';
  /** Último pagamento: é ele que o segurar exclui/estorna. */
  const lastPayment = detail?.payments.reduce<Detail['payments'][number] | null>(
    (acc, pay) => (!acc || (pay.paid_on ?? '') >= (acc.paid_on ?? '') ? pay : acc), null
  ) ?? null;
  const paymentsCount = detail?.payments.length ?? 0;
  /** Topo do valor dentro da peça, igual em todos os estados:
   *  respiro 7 + linha do título 16 + respiro 4 (prints aprovados
   *  2026-12-25, título ligado ao vencimento e selinho embaixo). */
  const valorTop = 27;
  const valorShiftX = headW > 0 && valorW > 0
    ? Math.max(headW - 24 - valorW * 0.73, 0)
    : 0;
  const cardTitleStyle = useAnimatedStyle(() => {
    const r = morphRange;
    return {
      opacity: interpolate(scrollY.value, [0, r * 0.32], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: interpolate(scrollY.value, [0, r * 0.5], [0, -14], Extrapolation.CLAMP) },
        { scale: interpolate(scrollY.value, [0, r * 0.5], [1, 0.82], Extrapolation.CLAMP) },
      ],
    };
  }, [morphRange]);
  const cardLimitStyle = useAnimatedStyle(() => {
    const r = morphRange;
    return {
      opacity: interpolate(scrollY.value, [0, r * 0.34], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: interpolate(scrollY.value, [0, r * 0.5], [0, 56], Extrapolation.CLAMP) },
        { scale: interpolate(scrollY.value, [0, r * 0.5], [1, 0.85], Extrapolation.CLAMP) },
      ],
    };
  }, [morphRange]);
  const cardDividerStyle = useAnimatedStyle(() => {
    const r = morphRange;
    return {
      opacity: interpolate(scrollY.value, [0, r * 0.34], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: interpolate(scrollY.value, [0, r * 0.5], [0, 36], Extrapolation.CLAMP) },
        { scaleY: interpolate(scrollY.value, [0, r * 0.5], [1, 0], Extrapolation.CLAMP) },
      ],
    };
  }, [morphRange]);
  const cardVencePagarStyle = useAnimatedStyle(() => {
    const r = morphRange;
    return {
      opacity: interpolate(scrollY.value, [0, r * 0.32], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: interpolate(scrollY.value, [0, r * 0.5], [0, -18], Extrapolation.CLAMP) },
        { scale: interpolate(scrollY.value, [0, r * 0.5], [1, 0.8], Extrapolation.CLAMP) },
      ],
    };
  }, [morphRange]);
  const cardValorStyle = useAnimatedStyle(() => ({
    // UM número só, dentro da peça e POR CIMA de tudo nela (é o
    // último filho): nunca some nem é substituído. A causa do
    // valor sumido na recolhida (vídeo 2026-12-25) era ordem de
    // desenho — ele morava ABAIXO da barra separada e o fundo
    // opaco dela cobria o número pousado. Agora não há barra
    // separada e o número desenha por último: visível do início
    // ao fim, viaja para a direita diminuindo e pousa no centro
    // vertical da barra fina (centro em 19 dos 38).
    // Pousa em 0,73 ≈ 16dp sobre o valor de 22: recolhida estava "muito grande"
    // (vídeo dele 2026-12-25).
    transform: [
      { translateX: interpolate(scrollY.value, [morphRange * 0.08, morphRange * 0.9], [0, valorShiftX], Extrapolation.CLAMP) },
      { translateY: interpolate(scrollY.value, [0, morphRange * 0.9], [0, -(valorTop - 7.5)], Extrapolation.CLAMP) },
      { scale: interpolate(scrollY.value, [0, morphRange * 0.9], [1, 0.73], Extrapolation.CLAMP) },
    ],
  }), [valorShiftX, morphRange, valorTop]);
  /** ITENS: posição fixa final (top 99, respiro de 2 dentro) e
   *  translateY que mantém a faixa encostada embaixo do conjunto
   *  expandido em repouso, subindo com a rolagem até travar na
   *  posição final — a mesma peça nos dois estados, sem duplicar
   *  rótulo. */
  const itensWrapStyle = useAnimatedStyle(() => {
    const r = headRange();
    return {
      transform: [{
        translateY: interpolate(scrollY.value, [0, r], [r, 0], Extrapolation.CLAMP),
      }],
    };
  });
  /** ITENS volta a ir para o centro da página ao rolar (prints
   *  aprovados 2026-12-25): era a transformação antiga que ele
   *  adorava e deixou de fazer quando o botão Data ficou fixo
   *  ao lado do rótulo; com o Data dentro do seletor, o rótulo
   *  sai da esquerda em repouso e chega ao centro — com os
   *  fiozinhos dos lados — quando o recolhimento completa.
   *  Deslocamento medido: centro da faixa menos a margem de 16
   *  e metade do rótulo. Só transform/opacidade, thread nativa. */
  const itensCenterShift = itensFaixaW > 0 && itensLabelW > 0
    ? (itensFaixaW - itensLabelW) / 2 - 16
    : 0;
  const itensLabelStyle = useAnimatedStyle(() => {
    const r = headRange();
    return {
      transform: [{
        translateX: interpolate(scrollY.value, [0, r], [0, itensCenterShift], Extrapolation.CLAMP),
      }],
    };
  }, [itensCenterShift]);
  const itensFioStyle = useAnimatedStyle(() => {
    const r = headRange();
    return {
      opacity: interpolate(scrollY.value, [r * 0.5, r], [0, 1], Extrapolation.CLAMP),
    };
  });
  /** Troca de mês: volta ao topo (lista nova, conjunto expandido).
   *  Recarga do MESMO mês não mexe na rolagem — a lista não desmonta,
   *  a posição fica onde o usuário deixou (sem restaurar com salto). */
  const lastMesRef = React.useRef(mes);
  React.useEffect(() => {
    if (lastMesRef.current === mes) return;
    lastMesRef.current = mes;
    scrollY.value = 0;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    hideNameBalloon();
  }, [mes, hideNameBalloon]);

  // v190: ao trocar de mês, NÃO apaga mais a fatura anterior — ela fica
  // visível até a nova chegar (sem a piscada do "Carregando..."); quando
  // não há fatura no mês novo, é a carga que limpa o detalhe (ver `load`).
  // Antes (v164), um efeito zerava o detalhe e o `loaded` a cada mês.

  // v21 (bug 4): CONFIRMAÇÃO antes de excluir (lançamento, parcela, pagamento)
  type ConfirmState =
    | { kind: 'tx'; txId: string; label: string }
    | { kind: 'parcela'; planId: string; sequence: number; label: string }
    | { kind: 'pagamento'; paymentId: string; label: string }
    | null;
  const [confirm, setConfirm] = React.useState<ConfirmState>(null);
  const [dialogPressed, setDialogPressed] = React.useState<'cancelar' | 'excluir' | null>(null);

  /** v149 — ESTORNO de um item: fatura sugerida pelo fechamento + escolha final. */
  type RefundState = {
    label: string;
    amountCents: number;
    txId: string | null;
    instId: string | null;
    suggested: string;
    options: string[];
  } | null;
  const [refund, setRefund] = React.useState<RefundState>(null);

  /** Pinta a foto do mês num desenho só (detalhe + limites). */
  const paintFoto = React.useCallback((foto: FaturaSnapshot) => {
    setDetail(foto.detail);
    setMinMonth(foto.minMonth);
    setMaxMonth(foto.maxMonth);
    setLoaded(true);
  }, []);

  const load = React.useCallback(async (svc: Services, isCurrent: IsCurrent, dataVersion: number) => {
    // Carga substituída (troca de mês/bump) nem começa: pintar foto
    // de versão velha por cima da nova era número velho na tela.
    if (!isCurrent() || useAppStore.getState().dataVersion !== dataVersion) return false;
    // Foto do mês já visitado nesta versão/dia (rodada 5, igual ao
    // Fluxo): pinta sem tocar no banco — nem manutenção, que já
    // cobriu este mês quando a foto nasceu. Voltar ao mês: 0
    // consultas (antes 11). Gravação dá bump e a chave muda;
    // virada de dia idem.
    const foto = faturaSnapshotCache.get(faturaFotoKey(id, mes, dataVersion));
    if (foto) { paintFoto(foto); return true; }
    // Manutenção (parcelas + fixas até o mês) trava a pintura: rodava
    // as duas varreduras inteiras a CADA troca de mês/recarga, mesmo
    // sem nada a criar. Guarda igual à do Fluxo: mês já coberto nesta
    // versão dos dados/dia não refaz — qualquer gravação dá bump
    // (versão muda) e rearma; materialização é "até", então mês
    // anterior ao coberto já está pronto.
    const covered = faturaMaintainedThrough;
    const jaCoberto = covered != null
      && covered.version === dataVersion
      && covered.day === todaySP()
      && mes <= covered.month;
    if (!jaCoberto) {
      // SEQUENCIAL: as duas escrevem em transações na mesma conexão;
      // em paralelo uma fura a fila e entra na transação da outra.
      await svc.installments.ensureThrough(mes).catch(() => undefined);
      await svc.recurrences.ensureForecastThrough(mes).catch(() => undefined);
      faturaMaintainedThrough = {
        month: covered && covered.version === dataVersion && covered.day === todaySP() && covered.month > mes
          ? covered.month
          : mes,
        version: dataVersion,
        day: todaySP(),
      };
    }
    // Materializou além do horizonte: a poda do arranque não pode
    // apagar estes itens sem bump por baixo da foto (rodada 5).
    if (mes > monthAdd(todaySP().slice(0, 7), 2)) marcarMaterializadoAlemDoHorizonte();
    // Extras primeiro: limites + cartão são invariantes por
    // versão/dia (mês frio seguinte não relê) e o cartão lido aqui
    // é o mesmo do detalhe — uma leitura só por carga (antes duas).
    const extras = await svc.invoices.getInvoiceScreenExtras(id, mes, dataVersion);
    if (!isCurrent()) return false;
    setMinMonth(extras.minMonth);
    setMaxMonth(extras.maxMonth);
    // Mês fora do intervalo com fatura (link antigo, mês vazio além da
    // última fatura): volta para a ponta com fatura em vez de mostrar
    // "Sem fatura neste mês" navegável para sempre.
    if (mes < extras.minMonth) { router.setParams({ mes: extras.minMonth }); return false; }
    if (extras.maxMonth && mes > extras.maxMonth) { router.setParams({ mes: extras.maxMonth }); return false; }
    const [d, limit] = await Promise.all([
      svc.invoices.getInvoiceDetailByCardMonth(id, mes, { knownCard: extras.card }),
      // Limite disponível no card preto (Tiago, 2026-12-23: a
      // informação tem que estar na fatura do mês, onde ele olha).
      // Aberta mostra o consumo de hoje; quitada, o retrato do
      // fechamento dela. Uma consulta só, em paralelo.
      svc.invoices.getInvoiceLimitUsedCents(id, mes),
    ]);
    const { refundedKeys, refundBlockedInstallmentIds } = extras;
    if (!isCurrent()) return false;
    // v164: mês sem fatura (ainda não existe) — NÃO cria a fatura só por olhar
    // o mês; marca a carga como pronta para sair do "Carregando...".
    // v190: sem fatura no mês novo — só agora limpa o detalhe (para mostrar
    // "Sem fatura neste mês"); até aqui, a fatura do mês anterior seguia visível.
    const detail: Detail | null = !d ? null : {
      liveStatus: d.liveStatus,
      dueCents: d.dueCents,
      card: d.card ? { closing_day: d.card.closing_day, name: d.card.name, limit_cents: d.card.limit_cents } : null,
      limitUsedCents: limit.usedCents,
      limitSettled: limit.settled,
      refundedKeys,
      refundBlockedInstallmentIds,
      invoice: d.invoice,
      items: d.items.map((i) => ({
        id: i.id, amount_cents: i.amount_cents,
        description: i.description ?? (i.sequence_number != null ? 'Parcela' : 'Lançamento'),
        occurred_on: i.occurred_on,
        sequence_number: i.sequence_number ?? null,
        total_installments: i.total_installments ?? null,
        source_system: i.source_system ?? null,
        transaction_id: i.transaction_id ?? null,
        installment_id: i.installment_id ?? null,
        plan_id: i.plan_id ?? null,
      })),
      payments: (d.payments ?? []).map((p) => ({
        id: p.id,
        amount_cents: p.amount_cents,
        paid_on: p.paid_on,
        account_name: p.account_name ?? null,
      })),
    };
    // Guarda a foto completa: voltar a este mês pinta sem banco.
    const novaFoto: FaturaSnapshot = {
      detail,
      minMonth: extras.minMonth,
      maxMonth: extras.maxMonth,
    };
    faturaSnapshotCache.set(faturaFotoKey(id, mes, dataVersion), novaFoto);
    paintFoto(novaFoto);
    return true;
  }, [id, mes, paintFoto]);

  useDataEffect(load, [id, mes], 'fatura', 0);

  /** Voltar — o hero não tem o botão padrão do cabeçalho. */
  const goBack = React.useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.navigate('/');
  }, []);
  const changeMonth = React.useCallback((m: string) => {
    // Troca de mês não mistura estados: volta ao topo já no toque
    // (a peça nasce expandida no mês novo, nunca recolhida com o
    // conteúdo do mês anterior por baixo do seletor novo).
    scrollY.value = 0;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    // Mês já visitado nesta versão/dia pinta da foto já no toque
    // (rodada 5, igual ao Fluxo); a carga que o useDataEffect
    // dispara pela troca de mês acha a mesma foto e não toca no
    // banco. Mês frio segue como antes: conteúdo velho não pinta
    // sob o seletor novo (detailMatchesMonth).
    const foto = faturaSnapshotCache.get(
      faturaFotoKey(id, m, useAppStore.getState().dataVersion)
    );
    if (foto) paintFoto(foto);
    router.setParams({ mes: m });
  }, [scrollY, id, paintFoto]);
  // Callbacks estáveis para a lista memoizada de itens (a lógica de
  // estorno mora no ref, sempre com detail/mes/services atuais).
  const openRefundRef = React.useRef<(item: InvoiceItem) => void>(() => undefined);
  const openRefundStable = React.useCallback(
    (item: InvoiceItem) => openRefundRef.current(item), []
  );
  const confirmTxStable = React.useCallback(
    (txId: string, label: string) => setConfirm({ kind: 'tx', txId, label }), []
  );
  const confirmParcelaStable = React.useCallback(
    (planId: string, sequence: number, label: string) =>
      setConfirm({ kind: 'parcela', planId, sequence, label }), []
  );

  if (!loaded) {
    return <Screen title="Fatura"><Card><Text className="text-slate-500">Carregando...</Text></Card></Screen>;
  }

  // v164: mês sem fatura — estado vazio (sem "Pagar fatura", sem itens), com o
  // carrossel no topo para voltar a um mês com fatura.
  if (!detail) {
    return (
      <Screen
        hero={(
          <View className="gap-1">
            <View className="flex-row items-center gap-2">
              <HeaderAction onPress={goBack} accessibilityLabel="Voltar">
                <Ionicons name="chevron-back" size={22} color="#ffffff" />
              </HeaderAction>
              <Text className="text-2xl font-bold text-white">Fatura</Text>
            </View>
            <Text className="text-sm font-semibold text-brand-200 mt-2">{monthLabel(mes)}</Text>
          </View>
        )}
        headerArea={
          <MonthScroller
            value={mes}
            onChange={changeMonth}
            minMonth={minMonth}
            maxMonth={maxMonth ?? undefined}
          />
        }
        scrollRef={scrollRef}
        body={(
          <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: CARD_TOP_GAP }}>
            <Card><Text className="text-slate-500 text-sm">Sem fatura neste mês — nenhum lançamento neste mês.</Text></Card>
          </View>
        )}
      />
    );
  }

  /** Exclusão FÍSICA de um lançamento simples da fatura — v21 (bug 4): só após confirmação. */
  const doExcluirTx = async (txId: string) => {
    try {
      await services.transactions.deleteTransaction(txId);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** Exclusão PARCELADA — v21 (bug 4): confirmação com escopo (apenas esta / em diante). */
  const doExcluirParcela = async (planId: string, sequence: number, onlyOne: boolean) => {
    try {
      await services.installments.cancelFromSequence(planId, sequence, { onlyOne });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** Exclusão do pagamento com ESTORNO total (long-press 1,5 s) — v21: confirma antes. */
  const doExcluirPagamento = async (paymentId: string) => {
    try {
      await services.invoices.deletePayment(paymentId);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v149 — abre o estorno: sugere a fatura pelo dia de hoje vs. fechamento
   *  do cartão (até o fechamento = fatura atual; depois = próxima) e deixa o
   *  usuário escolher a fatura final (a vista + sugerida + próxima). */
  const openRefund = (item: { description: string; amount_cents: number; transaction_id: string | null; installment_id: string | null }) => {
    if (!detail.card) {
      showToast('Cartão não encontrado', 'err');
      return;
    }
    const suggested = services.invoices.suggestReferenceMonth(
      { closing_day: detail.card.closing_day },
      todaySP()
    );
    const options = Array.from(new Set([mes, suggested, monthAdd(suggested, 1)])).sort();
    setRefund({
      label: item.description,
      amountCents: item.amount_cents,
      txId: item.transaction_id,
      instId: item.installment_id,
      suggested,
      options,
    });
  };

  openRefundRef.current = openRefund;

  /** v149 — confirma o estorno na fatura escolhida (crédito no cartão). */
  const doRefund = async (referenceMonth: string) => {
    if (!refund) return;
    try {
      await services.invoices.registerRefund({
        cardId: id,
        referenceMonth,
        amountCents: refund.amountCents,
        description: refund.label,
        originalTransactionId: refund.txId,
        originalInstallmentId: refund.instId,
      });
      setRefund(null);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };




  // Hero no formato do esboço (mesmo da Início): voltar + "Fatura" + estado,
  // nome do cartão abaixo; o seletor de mês continua fixo logo abaixo do hero.
  // v201.1: lupa abre a busca nos itens (mesmo padrão do Fluxo).
  const closeSearch = () => { setSearchOpen(false); setQuery(''); };
  /** O detalhe ainda é do mês anterior enquanto o novo carrega:
   *  não pintar o conteúdo velho sob o seletor do mês novo
   *  (mistura de estados vista no vídeo dele 2026-12-25). */
  const detailMatchesMonth = detail.invoice.reference_month === mes;
  const hero = (
    <View className="gap-1">
      {searchOpen ? (
        <View className="flex-row items-center bg-white rounded-xl px-3 min-h-[44px]">
          <View className="mr-2"><Ionicons name="search" size={18} color="#64748b" /></View>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar na fatura"
            placeholderTextColor="#94a3b8"
            className="flex-1 text-base text-slate-900 py-2"
            autoFocus
            returnKeyType="search"
            accessibilityLabel="Buscar itens na fatura"
          />
          <Pressable
            onPress={closeSearch}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Fechar busca"
            className="w-8 h-8 items-center justify-center"
          >
            <Text className="text-lg font-bold text-slate-500">{ICONS.fechar}</Text>
          </Pressable>
        </View>
      ) : (
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2">
            <HeaderAction onPress={goBack} accessibilityLabel="Voltar">
              <Ionicons name="chevron-back" size={22} color="#ffffff" />
            </HeaderAction>
            <Text className="text-2xl font-bold text-white">Fatura</Text>
          </View>
          <View className="flex-row items-center gap-2">
            <HeaderAction onPress={() => setSearchOpen(true)} accessibilityLabel="Buscar itens na fatura">
              <Ionicons name="search" size={20} color="#ffffff" />
            </HeaderAction>
            {detailMatchesMonth ? <Badge status={detail.liveStatus} /> : null}
          </View>
        </View>
      )}
      <Text className="text-sm font-semibold text-brand-200 mt-2">{detail.card?.name ?? 'Cartão'}</Text>
    </View>
  );

  /** Fatura paga trava os lançamentos (desenho aprovado 2026-12-15):
   *  cinza no padrão do sistema, sem Alterar/Excluir/Estornar/Ajuste.
   *  Só reabre estornando o pagamento. Parcial editável normal. */
  const locked = detail.liveStatus === 'PAID';

  const itemsContent = (
    <InvoiceItemsList
      detail={detail}
      query={query}
      locked={locked}
      sortStore={sortStore}
      showNameBalloon={showNameBalloon}
      onRefund={openRefundStable}
      onConfirmTx={confirmTxStable}
      onConfirmParcela={confirmParcelaStable}
    />
  );

  if (!detailMatchesMonth) {
    return (
      <Screen
        hero={hero}
        body={(
          <View style={{ flex: 1, backgroundColor: '#f1f5f9', paddingTop: 12, paddingHorizontal: 16 }}>
            <MonthScroller
              value={mes}
              onChange={changeMonth}
              minMonth={minMonth}
              maxMonth={maxMonth ?? undefined}
              onToggleSort={toggleSortDir}
              sortStore={sortStore}
            />
          </View>
        )}
      />
    );
  }

  return (
    <Screen
      hero={hero}
      body={(
        <View ref={bodyWrapRef} collapsable={false} style={{ flex: 1, overflow: 'hidden' }}>
          {/* Lista com o conjunto expandido DENTRO dela: ele sai de
              cena rolando junto com o conteúdo, sem recorte de
              altura animada segurando a geometria (o congelamento
              dos vídeos). Respiro inicial fixo só para o scroller
              expandido (12 + 75 + 8); barra recolhida e ITENS
              moram no overlay em posição fixa final. */}
          <Animated.ScrollView
            ref={scrollRef as never}
            onScroll={scrollHandler as never}
            onScrollBeginDrag={hideNameBalloon}
            scrollEventThrottle={16}
            style={{ flex: 1, opacity: headMeasured ? 1 : 0 }}
            onLayout={(e) => setListViewportH(e.nativeEvent.layout.height)}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 12 + 75 + 8,
              paddingBottom: 32,
              // Poucos itens (ex.: jan, 2 itens): a lista natural é curta
              // demais e a rolagem acabava antes do fim do recolhimento.
              // Altura mínima = tela + faixa do recolhimento (conjunto
              // + 1) garante rolagem completa até a barra recolhida;
              // com muitos itens a altura natural já passa disso e nada
              // muda. Voltar ao topo expande igual.
              minHeight: listViewportH > 0
                ? listViewportH + 34 + headHeightPx - BAR_H
                : undefined,
            }}
          >
            {/* Conjunto expandido dentro da lista: rola junto e só
                a opacidade anima. A medida dele alimenta a faixa
                do recolhimento e a altura mínima rolável. */}
            <View
              onLayout={(e) => {
                const { height: h, width: w } = e.nativeEvent.layout;
                if (h > 0 && Math.abs(h - headH.value) > 1) {
                  headH.value = h;
                  setHeadHeightPx(h);
                }
                if (w > 0 && Math.abs(w - headW) > 1) setHeadW(w);
                if (h > 0 && !headMeasured) setHeadMeasured(true);
              }}
            >
            {/* Espaço do card preto na lista: a peça em si mora
                no overlay e encolhe virando a barra (morph de
                peça única); aqui fica só a altura dela, para os
                itens nascerem no lugar certo e rolarem por baixo
                da faixa sólida e do ITENS. Pagamento mora dentro
                do card preto (síntese, sem card separado). */}
            <View style={{ height: cardH }} />
            </View>
            {/* Respiro do ITENS em repouso (2 + 36) + 12 até o
                primeiro item: o rótulo mora no overlay, descendo
                por translateY até encostar aqui. */}
            <View style={{ marginTop: HEAD_GAP + ITENS_H + 12 }}>
              {itemsContent}
            </View>
          </Animated.ScrollView>
          {/* Topo fixo sobre a lista, sem animar altura nem top:
              faixa sólida do scroller (altura fixa, a peça afina
              dentro dela), barra recolhida e ITENS em posição
              fixa final, só opacidade/translate animados. O
              container não captura toque (box-none): quem recebe
              é o scroller (com o botão Data dentro); barra e ITENS são só leitura. */}
          <View
            pointerEvents="box-none"
            style={{
              // Tela toda (box-none): o ITENS deslocado por
              // translateY em repouso fica abaixo dos 149 finais e
              // não pode nascer cortado pelos limites do pai.
              position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 2,
            }}
          >
            {/* Faixa sólida até 99 (encosta no ITENS recolhido):
                do ITENS para cima é tela sólida de largura total,
                nada da lista passa atrás (vídeo 2026-12-24 19:40).
                Em repouso o conjunto nasce em 95, então os 4 a
                mais são só fundo da página, sem cobrir nada. */}
            <View
              style={{
                position: 'absolute', top: 0, left: 0, right: 0, height: 99,
                backgroundColor: '#f1f5f9', paddingTop: 12, paddingHorizontal: 16,
              }}
            >
              <MonthScroller
                value={mes}
                onChange={changeMonth}
                minMonth={minMonth}
                maxMonth={maxMonth ?? undefined}
                collapseProgress={scrollerProgress}
                onToggleSort={toggleSortDir}
                sortStore={sortStore}
              />
            </View>
          {/* PEÇA ÚNICA do morph: o card preto que encolhe e vira
              a barra de uma linha — sem barra separada nascendo
              por cima, sem número substituído (vídeo dele
              2026-12-25: "o preto ele não se transforma, ele é
              substituído, não quero essa gambiarra"). Nasce no
              lugar do card (topo 95), sobe e encolhe até a barra
              (61–99) acompanhando o dedo, encostada no ITENS o
              caminho inteiro. box-none: o arrasto sobre ela rola
              a lista; só o Pagar fatura recebe toque. */}
          {/* Sem medidor de largura aqui (rodada 5): a altura desta
              peça anima a cada frame da rolagem e o onLayout dela
              chamava o JS por frame só para conferir a largura,
              que não muda. A largura vem do espaço do card na
              lista (mesma largura: padding 16 = left/right 16),
              medido fora do morph. */}
          <Animated.View
            pointerEvents="box-none"
            collapsable={false}
            style={[{
              position: 'absolute', top: 61, left: 16, right: 16,
              borderRadius: 16, overflow: 'hidden',
            }, morphCardStyle]}
          >
            <LinearGradient
              colors={['#1E293B', colors.ink]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: invoicePaid ? '#64748B' : colors.expense }, morphBarColorStyle]}
            />
            {/* Conteúdo do card expandido: altura natural medida
                aqui (alimenta cardH); ao encolher, a peça corta
                o que sai, sem esmaecer por cima da lista. */}
            <View
              pointerEvents="box-none"
              onLayout={(e) => {
                const h = e.nativeEvent.layout.height;
                if (h > 0 && Math.abs(h - cardH) > 1) setCardH(h);
              }}
              style={{
                position: 'absolute', top: 0, left: 0, right: 0,
                paddingHorizontal: 12, paddingTop: 7, paddingBottom: 5,
                ...(detail.card?.limit_cents ? { minHeight: 92 } : null),
              }}
            >
              {/* Título ligado ao vencimento (print aprovado
                  2026-12-25): "Fatura de jan. de 2027 · Vence:
                  18/01" numa linha só, título, ponto, Vence: e
                  data todos no mesmo tamanho 13,5 e peso — uma
                  coisa só; o vencimento só um fio mais leve na
                  cor, sem cara de botão. A linha ocupa a largura
                  do card e o limite começa abaixo dela. */}
              <Animated.View pointerEvents="none" style={[{ transformOrigin: 'left top' }, cardTitleStyle]}>
                <Text
                  className="text-[13.5px] font-bold text-white"
                  style={{ lineHeight: 16 }}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  Fatura de {monthLabel(detail.invoice.reference_month)}
                  {detail.invoice.due_date ? (
                    <Text>
                      <Text style={{ color: '#64748B' }}>{' · '}</Text>
                      <Text style={{ color: '#B6C2D2' }}>
                        Vence: {ymdToBr(detail.invoice.due_date).slice(0, 5)}
                      </Text>
                    </Text>
                  ) : null}
                </Text>
              </Animated.View>
              <View pointerEvents="box-none" className="flex-row" style={{ marginTop: 4, gap: 9 }}>
                <View pointerEvents="box-none" style={detail.card?.limit_cents ? { flexBasis: 188, flexShrink: 0 } : { flex: 1 }}>
                  {/* Lugar do valor: o texto é o último filho da
                      peça, por cima de tudo, viajando ao rolar.
                      Igual em todos os estados — parcial não
                      incha o card (vídeo aprovado 2026-12-25). */}
                  <View style={{ height: 23, marginBottom: 3 }} />
                  <Animated.View pointerEvents="box-none" style={[{ transformOrigin: 'left center' }, cardVencePagarStyle]}>
                    <View pointerEvents="box-none" className="flex-row items-center" style={{ flexWrap: 'nowrap' }}>
                      {/* Botão sozinho à esquerda como ação,
                          alinhado com título e valor (print
                          aprovado 2026-12-25): o selinho Vence:
                          com contorno saiu daqui — parecia botão
                          e não era; o vencimento mora no título.
                          Um botão só, a cor conta o estado (vídeo
                          aprovado 2026-12-25): verde "Pagar Fatura"
                          sem pagamento; âmbar "Falta Pagar" na
                          parcial — toque curto paga o que falta,
                          segurar enche o botão e exclui; selinho
                          "✓ Paga:" na paga total, segurar exclui
                          enchendo de verde mais forte. */}
                      {detail.dueCents > 0 && !invoicePartial ? (
                        <Pressable
                          onPress={() => router.push(`/cartoes/${id}/fatura/${mes}/pagamento`)}
                          accessibilityRole="button"
                          accessibilityLabel="Pagar Fatura"
                          hitSlop={{ top: 5, bottom: 5 }}
                          style={({ pressed }) => ({
                            flexShrink: 0, opacity: pressed ? 0.85 : 1,
                          })}
                        >
                          <View
                            style={{
                              backgroundColor: '#059669', borderRadius: 999,
                              height: 27, justifyContent: 'center', paddingHorizontal: 7,
                            }}
                          >
                            <Text
                              style={{ fontSize: 12.5, lineHeight: 16, fontWeight: '800', color: '#FFFFFF' }}
                              numberOfLines={1}
                            >
                              Pagar Fatura
                            </Text>
                          </View>
                        </Pressable>
                      ) : invoicePartial && detail.dueCents > 0 ? (
                        <HoldFillButton
                          onTap={() => router.push(`/cartoes/${id}/fatura/${mes}/pagamento`)}
                          onHoldComplete={() => { if (lastPayment) setConfirm({ kind: 'pagamento', paymentId: lastPayment.id, label: formatBRL(lastPayment.amount_cents) }); }}
                          accessibilityLabel={`Falta Pagar ${formatBRL(valorExibidoCents)}. Toque para pagar o que falta. Segure 1,5 segundo para excluir o pagamento.`}
                          buttonStyle={{ backgroundColor: '#F59E0B', paddingHorizontal: 7 }}
                          fillColors={['#92400E', '#B45309']}
                          badge={paymentsCount >= 2 ? `×${paymentsCount}` : undefined}
                        >
                          {(textLight) => (
                            <Text
                              style={{ fontSize: 12.5, lineHeight: 16, fontWeight: '800', color: textLight ? '#FFFBEB' : '#451A03' }}
                              numberOfLines={1}
                            >
                              Falta Pagar
                            </Text>
                          )}
                        </HoldFillButton>
                      ) : invoicePaid ? (
                        lastPayment ? (
                          <HoldFillButton
                            onHoldComplete={() => setConfirm({ kind: 'pagamento', paymentId: lastPayment.id, label: formatBRL(lastPayment.amount_cents) })}
                            accessibilityLabel={`Paga${lastPaidOn ? ` em ${ymdToBr(lastPaidOn)}` : ''}. Segure 1,5 segundo para excluir o pagamento.`}
                            buttonStyle={{
                              borderWidth: 1.5, borderColor: 'rgba(52,211,153,0.55)',
                              backgroundColor: 'rgba(5,150,105,0.22)', paddingHorizontal: 6,
                            }}
                            fillColors={['#065F46', '#059669']}
                          >
                            {(textLight) => (
                              <Text
                                style={{ fontSize: 12.5, lineHeight: 16, fontWeight: '800', color: textLight ? '#FFFFFF' : '#A7F3D0' }}
                                numberOfLines={1}
                              >
                                {ICONS.check} Paga{lastPaidOn ? `: ${ymdToBr(lastPaidOn).slice(0, 5)}` : ''}
                              </Text>
                            )}
                          </HoldFillButton>
                        ) : (
                          <View
                            pointerEvents="none"
                            style={{
                              borderWidth: 1.5, borderColor: 'rgba(52,211,153,0.55)', borderRadius: 999,
                              backgroundColor: 'rgba(5,150,105,0.22)',
                              height: 27, justifyContent: 'center', paddingHorizontal: 6, flexShrink: 0,
                            }}
                          >
                            <Text
                              style={{ fontSize: 12.5, lineHeight: 16, fontWeight: '800', color: '#A7F3D0' }}
                              numberOfLines={1}
                            >
                              {ICONS.check} Paga{lastPaidOn ? `: ${ymdToBr(lastPaidOn).slice(0, 5)}` : ''}
                            </Text>
                          </View>
                        )
                      ) : null}
                    </View>
                  </Animated.View>
                </View>
                {detail.card?.limit_cents ? (
                  <>
                    <Animated.View pointerEvents="none" style={[{ alignSelf: 'stretch' }, cardDividerStyle]}>
                      <DottedVerticalDivider />
                    </Animated.View>
                    <Animated.View pointerEvents="none" style={[{ flex: 1, paddingTop: 4, transformOrigin: 'right top' }, cardLimitStyle]}>
                      <CardLimitAvailable
                        limitCents={detail.card?.limit_cents}
                        usedCents={detail.limitUsedCents}
                        grey={detail.limitSettled}
                        suffix={detail.limitSettled && detail.invoice.period_end && detail.invoice.period_end < todaySP()
                          ? `· ${ymdToBr(detail.invoice.period_end).slice(0, 5)}`
                          : undefined}
                      />
                    </Animated.View>
                  </>
                ) : null}
              </View>
              {detail.invoice.credit_from_prev_cents !== 0 ? (
                <>
                  <View className="h-px my-2" style={{ backgroundColor: 'rgba(255,255,255,0.12)' }} />
                  <View className="flex-row justify-between py-1">
                    <Text className="text-sm text-slate-400">Crédito anterior</Text>
                    <Text className="text-sm font-medium text-white">− {formatBRL(detail.invoice.credit_from_prev_cents)}</Text>
                  </View>
                </>
              ) : null}
            </View>
            {/* Status da barra recolhida, dentro da peça: entra no
                fim do caminho, à esquerda, com a reserva do valor
                pousado à direita. Paga curta — "Paga: 15/12", sem
                "em" e sem vencimento, economizando espaço (vídeo
                dele 2026-12-25); as outras, status e Vence. */}
            <Animated.View
              pointerEvents="none"
              style={[{
                position: 'absolute', left: 16, top: 0, bottom: 0,
                right: valorW > 0 ? valorW * 0.73 + 28 : 110,
                justifyContent: 'center',
              }, headBarStatusStyle]}
            >
              <Text
                numberOfLines={1}
                style={{ fontSize: 12.5, fontWeight: '700', color: invoicePaid ? '#e2e8f0' : '#FEE2E2' }}
              >
                {detail.liveStatus === 'PAID'
                  ? `Paga${lastPaidOn ? `: ${ymdToBr(lastPaidOn).slice(0, 5)}` : ''}`
                  : detail.liveStatus === 'PARTIALLY_PAID' ? <Text style={{ color: '#FBBF24', fontWeight: '800' }}>Pagamento parcial</Text>
                  : detail.liveStatus === 'CLOSED' ? 'Fechada'
                  : detail.liveStatus === 'OVERDUE' ? 'Vencida' : 'Aberta'}
                {detail.liveStatus !== 'PAID' && detail.invoice.due_date ? (
                  <Text>{' · Vence: '}<Text style={{ color: '#fff', fontWeight: '800' }}>{ymdToBr(detail.invoice.due_date).slice(0, 5)}</Text></Text>
                ) : null}
              </Text>
            </Animated.View>
            {/* O valor, último filho da peça, por cima de tudo:
                um número só, visível do início ao fim, pousando
                à direita da barra. */}
            <Animated.View
              pointerEvents="none"
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                if (w > 0 && Math.abs(w - valorW) > 1) setValorW(w);
              }}
              style={[{
                position: 'absolute', left: 12, top: valorTop,
                maxWidth: headW > 0 ? (headW - 24) * 0.62 : undefined,
                transformOrigin: 'left center',
              }, cardValorStyle]}
            >
              <Text
                className="text-[22px] font-extrabold"
                style={{ lineHeight: 23, letterSpacing: -0.4, color: invoicePartial ? '#FBBF24' : '#FFFFFF' }}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {formatBRL(valorExibidoCents)}
              </Text>
            </Animated.View>
          </Animated.View>
          {/* ITENS em posição fixa final (top 99 = barra 61–99,
              respiro de 2 dentro dos 38), fundo sólido de LARGURA
              TOTAL (vídeo 2026-12-24 19:40: "tem que ser como se
              fosse a tela dali para cima" — com left/right 16 os
              cards apareciam passando nas laterais). O translateY
              mantém a faixa encostada embaixo do conjunto
              expandido em repouso e sobe com a rolagem até travar
              aqui; os itens somem atrás dela, sem passar no
              fundo. Sem botão ao lado (o Data mora no seletor):
              o rótulo volta a ir para o centro ao rolar, com os
              fiozinhos dos lados (prints aprovados 2026-12-25). */}
          <Animated.View
            pointerEvents="none"
            collapsable={false}
            onLayout={(e) => {
              const w = e.nativeEvent.layout.width;
              if (Math.abs(w - itensFaixaW) > 1) setItensFaixaW(w);
            }}
            style={[{
              position: 'absolute', top: 99, left: 0, right: 0,
              height: HEAD_GAP + ITENS_H, paddingTop: HEAD_GAP,
              paddingHorizontal: 16,
              backgroundColor: '#f1f5f9',
              flexDirection: 'row', alignItems: 'center',
            }, itensWrapStyle]}
          >
            {/* Fiozinhos do print aprovado: nascem conforme o
                rótulo chega ao centro, sem tocar nele. */}
            <Animated.View
              pointerEvents="none"
              style={[{
                position: 'absolute', left: 16, top: HEAD_GAP + ITENS_H / 2,
                width: Math.max((itensFaixaW - itensLabelW) / 2 - 32, 0),
                height: 1, backgroundColor: '#D8E1E9',
              }, itensFioStyle]}
            />
            <Animated.View
              pointerEvents="none"
              style={[{
                position: 'absolute', right: 16, top: HEAD_GAP + ITENS_H / 2,
                width: Math.max((itensFaixaW - itensLabelW) / 2 - 32, 0),
                height: 1, backgroundColor: '#D8E1E9',
              }, itensFioStyle]}
            />
            <Animated.View
              pointerEvents="none"
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                if (Math.abs(w - itensLabelW) > 1) setItensLabelW(w);
              }}
              style={itensLabelStyle}
            >
              <Text
                className="font-semibold uppercase text-slate-500"
                style={{ fontSize: 14, lineHeight: 18, letterSpacing: 0.84 }}
              >
                Itens
              </Text>
            </Animated.View>
          </Animated.View>
          </View>
          {nameBalloon ? (
            <View
              pointerEvents="none"
              className="absolute rounded-xl bg-slate-900 px-3.5 py-2"
              style={{ left: nameBalloon.left, top: nameBalloon.top, bottom: nameBalloon.bottom, maxWidth: nameBalloon.maxWidth, zIndex: 50, elevation: 50 }}
            >
              <Text className="font-bold text-white" style={{ fontSize: 13, lineHeight: 16 }}>{nameBalloon.title}</Text>
              <View
                className="absolute bg-slate-900"
                style={{ left: 44, ...(nameBalloon.below ? { top: -5 } : { bottom: -5 }), width: 10, height: 10, transform: [{ rotate: '45deg' }] }}
              />
            </View>
          ) : null}
        </View>
      )}
    >
      {/* v21 (bug 4): modais de confirmação — exclusões só acontecem após confirmar */}
      <ConfirmDialog
        visible={confirm?.kind === 'tx'}
        title="Excluir lançamento da fatura?"
        message={confirm?.kind === 'tx' ? `"${confirm.label}" sai definitivamente do app e da fatura.` : undefined}
        buttons={[
          { label: 'Excluir', color: 'red', onPress: () => { if (confirm?.kind === 'tx') doExcluirTx(confirm.txId); setConfirm(null); } },
          { label: 'Cancelar', color: 'gray', onPress: () => setConfirm(null) },
        ]}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm?.kind === 'parcela'}
        title="Excluir parcela(s) em aberto?"
        message={confirm?.kind === 'parcela' ? `"${confirm.label}": parcelas já pagas nunca são excluídas; o custo total é recalculado.` : undefined}
        buttons={
          confirm?.kind === 'parcela'
            ? [
                { label: `Excluir apenas a ${confirm.sequence}º parcela`, color: 'red', onPress: () => { doExcluirParcela(confirm.planId, confirm.sequence, true); setConfirm(null); } },
                { label: `Excluir da ${confirm.sequence}º em diante`, color: 'red', onPress: () => { doExcluirParcela(confirm.planId, confirm.sequence, false); setConfirm(null); } },
                { label: 'Cancelar', color: 'gray', onPress: () => setConfirm(null) },
              ]
            : []
        }
        onClose={() => setConfirm(null)}
      />
      {/* Excluir pagamento (vídeo aprovado 2026-12-25): mensagem
          enxuta, sem texto explicativo — o botão vermelho cheio
          diz o valor daquele pagamento. Cancelar à esquerda. */}
      {confirm?.kind === 'pagamento' ? (
        <Modal transparent visible animationType="fade" onRequestClose={() => setConfirm(null)}>
          <Pressable
            style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', paddingHorizontal: 16 }}
            onPress={() => setConfirm(null)}
          >
            <Pressable
              style={{
                backgroundColor: '#FFFFFF', borderRadius: 20,
                paddingTop: 20, paddingHorizontal: 16, paddingBottom: 18,
                shadowColor: '#0F172A', shadowOpacity: 0.35, shadowRadius: 32,
                shadowOffset: { width: 0, height: 12 }, elevation: 12,
              }}
              onPress={() => {}}
              accessibilityLabel="Excluir pagamento?"
            >
              <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '800', color: '#0F172A' }}>
                Excluir pagamento?
              </Text>
              {/* Valor inteiro sempre legível: diálogo mais largo,
                  Excluir com mais largura que o Cancelar e fonte
                  que encolhe para caber, sem reticências (print
                  dele 2026-12-25 17:41 — "Excluir R$ 109,...").
                  Fundo/altura na View interna, nunca no style-função
                  do Pressable: neste app ele não renderiza (print dele
                  2026-12-25 17:36 — botões sem fundo, texto branco do
                  Excluir invisível no branco). Mesmo padrão do botão
                  Pagar Fatura e do ConfirmDialog. */}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
                <Pressable
                  onPress={() => setConfirm(null)}
                  onPressIn={() => setDialogPressed('cancelar')}
                  onPressOut={() => setDialogPressed(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Cancelar"
                  style={{ flex: 0.85 }}
                >
                  <View
                    style={{
                      height: 52, borderRadius: 999, alignItems: 'center', justifyContent: 'center',
                      backgroundColor: dialogPressed === 'cancelar' ? '#E2E8F0' : '#F1F5F9',
                    }}
                  >
                    <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#334155' }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                      Cancelar
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => { if (confirm?.kind === 'pagamento') doExcluirPagamento(confirm.paymentId); setConfirm(null); }}
                  onPressIn={() => setDialogPressed('excluir')}
                  onPressOut={() => setDialogPressed(null)}
                  accessibilityRole="button"
                  accessibilityLabel={`Excluir ${confirm.label}`}
                  style={{ flex: 1.5 }}
                >
                  <View
                    style={{
                      height: 52, borderRadius: 999, alignItems: 'center', justifyContent: 'center',
                      paddingHorizontal: 10, backgroundColor: colors.expense,
                      opacity: dialogPressed === 'excluir' ? 0.85 : 1,
                    }}
                  >
                    <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#FFFFFF' }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                      Excluir {confirm.label}
                    </Text>
                  </View>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
      {/* v149: estorno — o usuário escolhe a fatura do crédito; a sugerida vem
          do fechamento do cartão, mas o banco pode demorar para lançar. */}
      <ConfirmDialog
        visible={refund != null}
        title={refund ? `Estornar "${refund.label}"?` : 'Estornar item?'}
        message={
          refund && detail.card
            ? `O crédito de ${formatBRL(refund.amountCents)} entra na fatura escolhida. Sugerido: ${monthLabel(refund.suggested)} (fechamento dia ${detail.card.closing_day}). A compra continua na fatura — só o valor volta como crédito.`
            : undefined
        }
        buttons={
          refund
            ? [
                ...refund.options.map((m) => ({
                  label: `Fatura ${monthLabel(m)}${m === refund.suggested ? ' (sugerida)' : ''}`,
                  color: 'green' as const,
                  onPress: () => { void doRefund(m); },
                })),
                { label: 'Cancelar', color: 'gray' as const, onPress: () => setRefund(null) },
              ]
            : []
        }
        onClose={() => setRefund(null)}
      />

    </Screen>
  );
}
