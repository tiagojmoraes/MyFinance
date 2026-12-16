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
 *  · Pagamentos registrados aparecem com pictograma de confirmação ✓, DATA e
 *    VALOR. Exclusão do pagamento: SEGURAR o toque por 3 SEGUNDOS → alerta de
 *    "Exclusão" → confirmado, o pagamento é apagado do banco e todo o
 *    movimento vinculado é ESTORNADO (conta e status da fatura voltam).
 *  · SEM alertas de sucesso (v10): ações concluem em silêncio e a tela se
 *    atualiza sozinha.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, TextInput, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Extrapolation, interpolate, interpolateColor, useAnimatedScrollHandler,
  useAnimatedStyle, useSharedValue,
} from 'react-native-reanimated';
import { colors } from '../../../../../src/theme';
import { showToast } from '../../../../../lib/toast';
import { useLocalSearchParams, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Screen, Card, Badge, SectionTitle, Button, FixedDot, InstallmentPill, HeaderAction } from '../../../../../src/components/ui';
import { ConfirmDialog } from '../../../../../src/components/ConfirmDialog';
import { MonthScroller, shortMonthName } from '../../../../../src/components/MonthScroller';
import { useDataEffect, type IsCurrent } from '../../../../../src/components/useDataEffect';
import type { Services } from '../../../../../src/services';
import { useAppStore } from '../../../../../src/store/appStore';
import { formatBRL } from '../../../../../src/lib/money';
import { loadAccounts } from '../../../../../src/lib/formOptions';
import { ymdToBr, monthLabel, todaySP, monthAdd } from '../../../../../src/lib/dates';
import { ICONS } from '../../../../../src/theme/icons';
import { normalizeText } from '../../../../../src/lib/text';

interface Detail {
  liveStatus: string;
  dueCents: number;
  /** v149: fechamento do cartão (sugestão do estorno) + itens já estornados. */
  card: { closing_day: number; name: string } | null;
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
    transaction_id: string | null; installment_id: string | null;
  }>;
  payments: Array<{ id: string; amount_cents: number; paid_on: string | null; account_name: string | null }>;
}

/** v157 — "24 de junho" (ou "Sem data"). */
function dayMonthLabel(ymd: string | null): string {
  if (!ymd) return 'Sem data';
  const [y, m, d] = ymd.split('-').map((x) => parseInt(x, 10));
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d))
  );
}

/** v157 — itens agrupados por data (ordem original preservada). */
function groupItemsByDate(items: Detail['items']): Array<{ key: string; label: string; items: Detail['items'] }> {
  const groups: Array<{ key: string; label: string; items: Detail['items'] }> = [];
  for (const item of items) {
    const key = item.occurred_on ?? 'sem-data';
    const found = groups.find((g) => g.key === key);
    if (found) found.items.push(item);
    else groups.push({ key, label: dayMonthLabel(item.occurred_on), items: [item] });
  }
  return groups;
}

/** Data curta "13 nov" para o Período (mais limpa que 13/11/2026). */
const shortDate = (ymd: string) => `${parseInt(ymd.slice(8, 10), 10)} ${shortMonthName(ymd.slice(0, 7))}`;

/** Rótulo de uma "outra fatura" (esboço): estado + data de referência. */
function otherInvoiceLabel(liveStatus: string, referenceMonth: string, dueDate: string | null, periodEnd: string | null): string {
  const currentYm = todaySP().slice(0, 7);
  switch (liveStatus) {
    case 'PAID': return 'Paga';
    case 'CLOSED': return dueDate ? `Fechada · vence ${ymdToBr(dueDate).slice(0, 5)}` : 'Fechada';
    case 'OVERDUE': return 'Vencida';
    case 'PARTIALLY_PAID': return dueDate ? `Pagamento parcial · vence ${ymdToBr(dueDate).slice(0, 5)}` : 'Pagamento parcial';
    default:
      if (referenceMonth > currentYm) {
        return periodEnd ? `Fatura futura · fecha ${ymdToBr(periodEnd).slice(0, 5)}` : 'Fatura futura';
      }
      return dueDate ? `Aberta · vence ${ymdToBr(dueDate).slice(0, 5)}` : 'Aberta';
  }
}

export default function FaturaScreen() {
  const { id, mes } = useLocalSearchParams<{ id: string; mes: string }>();
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);
  const [detail, setDetail] = React.useState<Detail | null>(null);
  /** v164: a carga terminou (com fatura ou sem) — sem isso, mês sem fatura
   *  ficava preso no "Carregando..." para sempre. */
  const [loaded, setLoaded] = React.useState(false);
  /** "Outras faturas deste cartão" (esboço): faturas do cartão com status ao vivo. */
  const [otherInvoices, setOtherInvoices] = React.useState<Awaited<ReturnType<Services['invoices']['listInvoicesByCard']>>>([]);
  /** v201.1 — busca nos itens da fatura (mesma lupa do Fluxo). */
  const [searchOpen, setSearchOpen] = React.useState(false);
  // v201.1 — carrossel começa na fatura mais antiga do cartão.
  const minMonth = otherInvoices.reduce<string>(
    (min, o) => (o.invoice.reference_month < min ? o.invoice.reference_month : min),
    mes
  );
  const [query, setQuery] = React.useState('');
  /** v202.1 — conjunto resumo+pagamento recolhe ao rolar (desenho aprovado):
   *  expandido no topo, uma linha só rolando; 2+ pagamentos sintetizados. */
  const [paymentsOpen, setPaymentsOpen] = React.useState(false);
  /** Recolhimento do conjunto resumo+pagamento — collapsing header
   *  clássico, refeito após o vídeo frame a frame (2026-12-15): o card
   *  ficava inteiro enquanto os itens rolavam por baixo e sumia de
   *  repente para a linha verde, com um vazio enorme abaixo do ITENS.
   *
   *  Causa: a faixa de recolhimento era 96px, mas a altura que some é
   *  ~220px (expandido − linha). O card terminava de sumir muito antes
   *  de o primeiro item chegar embaixo do ITENS (vazio), e rolando
   *  rápido os 96px passavam num frame só (sem gradual nenhum).
   *
   *  Desenho atual — UM container animado nativo só:
   *  · faixa = expandido − linha (delta): a altura do container encolhe
   *    1px por px rolado, do topo até o primeiro item encostar embaixo
   *    do ITENS — sem vazio, sem salto, acompanhando dedo rápido e
   *    lento, porque tudo é função contínua da posição da rolagem;
   *  · opacidade contínua: o expandido some aos poucos (0→75% do
   *    caminho), a superfície verde emerge por baixo dele e o texto da
   *    linha aparece no fim (60→100%) — metamorfose, sem fantasma de
   *    dois textos legíveis sobrepostos;
   *  · ITENS dentro do container, ancorado embaixo: desce junto com o
   *    fundo do container e trava na linha; fundo sólido contínuo do
   *    topo até o fim do ITENS, nenhum item vaza por vão/lateral;
   *  · lista com respiro inicial FIXO (= expandido + ITENS): não muda
   *    durante a rolagem, então a lista não pula nem duplica;
   *  · sem snap/encaixe e sem ponte JS por evento de rolagem: o
   *    handler só grava a posição num shared value (thread nativa). */
  const scrollRef = React.useRef<ScrollViewInstance | null>(null);
  const scrollY = useSharedValue(0);
  /** Altura natural do conjunto expandido (medida no layout). O estado
   *  JS alimenta o respiro fixo da lista; o SV alimenta a animação. */
  const headH = useSharedValue(264);
  const [headHeightPx, setHeadHeightPx] = React.useState(264);
  /** Lista só aparece depois da primeira medida: o respiro inicial já
   *  nasce certo, sem o pulo de corrigir a altura depois. */
  const [headMeasured, setHeadMeasured] = React.useState(false);
  const BAR_H = 44;
  const ITENS_H = 36;
  const HEAD_GAP = 16;
  /** Nivelamento sob o carrossel (vídeo 2026-12-15): o card da fatura
   *  encostava no carrossel (0px) e o "Sem fatura neste mês" ficava
   *  16px abaixo — ao trocar de mês, um saltava em relação ao outro.
   *  Os dois nascem no mesmo ponto, 8px abaixo do carrossel: o
   *  sem-fatura sobe um pouquinho, o card desce um pouquinho. */
  const CARD_TOP_GAP = 8;
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => { scrollY.value = e.contentOffset.y; },
  });
  /** Delta do recolhimento e progresso 0→1, na thread nativa. */
  const headDelta = () => {
    'worklet';
    return Math.max(headH.value - BAR_H, 1);
  };
  const headContainerStyle = useAnimatedStyle(() => ({
    height: interpolate(
      scrollY.value, [0, headDelta()],
      [CARD_TOP_GAP + headH.value + HEAD_GAP + ITENS_H, CARD_TOP_GAP + BAR_H + HEAD_GAP + ITENS_H],
      Extrapolation.CLAMP
    ),
  }));
  /** Recorte da metamorfose: UM formato só para card, superfície de
   *  trás e linha verde. A borda de baixo já nasce curva ao arrastar
   *  (nunca corte reto) e o raio acompanha o card (20) até a linha
   *  verde (16) em cima e embaixo, durante todo o caminho. */
  const headClipStyle = useAnimatedStyle(() => {
    const d = headDelta();
    return {
      height: interpolate(scrollY.value, [0, d], [headH.value, BAR_H], Extrapolation.CLAMP),
      borderRadius: interpolate(scrollY.value, [0, d], [20, 16], Extrapolation.CLAMP),
    };
  });
  /** Superfície que vira a linha verde: transparente no repouso (os
   *  cards separados aparecem), verde sólido no fim do caminho.
   *  Preenche o recorte inteiro — a forma de trás é a forma do card. */
  const headMorphStyle = useAnimatedStyle(() => {
    const d = headDelta();
    return {
      backgroundColor: interpolateColor(
        interpolate(scrollY.value, [0, d], [0, 1], Extrapolation.CLAMP),
        [0, 0.45, 1],
        ['rgba(6,95,70,0)', 'rgba(6,95,70,0.55)', colors.brand800]
      ),
    };
  });
  const headExpandedStyle = useAnimatedStyle(() => {
    const d = headDelta();
    return {
      opacity: interpolate(scrollY.value, [0, d * 0.75], [1, 0], Extrapolation.CLAMP),
      transform: [{
        translateY: interpolate(scrollY.value, [0, d], [0, -24], Extrapolation.CLAMP),
      }],
    };
  });
  const headBarStyle = useAnimatedStyle(() => {
    const d = headDelta();
    return {
      opacity: interpolate(scrollY.value, [d * 0.6, d], [0, 1], Extrapolation.CLAMP),
    };
  });
  /** ITENS centraliza devagar conforme o conjunto recolhe (visão curta
   *  centralizada) e volta à esquerda ao expandir — gradual, ligado à
   *  rolagem, sem salto. */
  const { width: windowWidth } = useWindowDimensions();
  const itensTextW = useSharedValue(52);
  const itensStyle = useAnimatedStyle(() => {
    const d = headDelta();
    const target = Math.max((windowWidth - itensTextW.value) / 2 - 16, 0);
    return {
      transform: [{
        translateX: interpolate(scrollY.value, [0, d], [0, target], Extrapolation.CLAMP),
      }],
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
    setPaymentsOpen(false);
  }, [mes]);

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

  const load = React.useCallback(async (svc: Services, isCurrent: IsCurrent) => {
    // v189 (DESEMPENHO): as 5 leituras independentes da troca de mês
    // arrancam juntas (em vez de uma esperar a outra) — mesmos dados.
    await svc.installments.ensureThrough(mes).catch(() => undefined);
    await svc.recurrences.ensureForecastThrough(mes).catch(() => undefined);
    const [d, accounts, refundedKeys, refundBlockedInstallmentIds, others] = await Promise.all([
      svc.invoices.getInvoiceDetailByCardMonth(id, mes),
      loadAccounts(svc.db, { includeArchived: true }),
      svc.invoices.listRefundedItemKeys(id),
      // v166: parcelas de planos com alguma parcela já paga (sem botão Estornar).
      svc.invoices.listRefundBlockedInstallmentIds(id),
      // "Outras faturas deste cartão" (esboço).
      svc.invoices.listInvoicesByCard(id),
    ]);
    if (!isCurrent()) return;
    setOtherInvoices(others);
    // v164: mês sem fatura (ainda não existe) — NÃO cria a fatura só por olhar
    // o mês; marca a carga como pronta para sair do "Carregando...".
    // v190: sem fatura no mês novo — só agora limpa o detalhe (para mostrar
    // "Sem fatura neste mês"); até aqui, a fatura do mês anterior seguia visível.
    if (!d) { setDetail(null); setLoaded(true); return; }
    const accNames = new Map<string, string>(
      accounts.map((a) => [a.id, a.label])
    );
    if (!isCurrent()) return;
    setDetail({
      liveStatus: d.liveStatus,
      dueCents: d.dueCents,
      card: d.card ? { closing_day: d.card.closing_day, name: d.card.name } : null,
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
      })),
      payments: (d.payments ?? []).map((p) => ({
        id: p.id,
        amount_cents: p.amount_cents,
        paid_on: p.paid_on,
        account_name: p.from_account_id ? accNames.get(p.from_account_id) ?? null : null,
      })),
    });
    setLoaded(true);
  }, [id, mes]);

  useDataEffect(load, [id, mes]);

  /** Voltar — o hero não tem o botão padrão do cabeçalho. */
  const goBack = React.useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);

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
            key={minMonth}
            value={mes}
            onChange={(m) => router.setParams({ mes: m })}
            minMonth={minMonth}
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

  /** Exclusão do pagamento com ESTORNO total (long-press 3 s) — v21: confirma antes. */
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
            <Badge status={detail.liveStatus} />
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

  const filteredItems = query.trim()
    ? detail.items.filter((i) => normalizeText(i.description).includes(normalizeText(query)))
    : detail.items;

  // "Outras faturas" sem o mês visto, da mais recente.
  const otherMonths = otherInvoices
    .filter((o) => o.invoice.reference_month !== mes)
    .sort((a, b) => (a.invoice.reference_month < b.invoice.reference_month ? 1 : -1));

  /** Itens + outras faturas: conteúdo da lista que rola por baixo do
   *  conjunto sobreposto e do ITENS travado. */
  const itemsContent = (
    <View className="gap-3">
      {filteredItems.length === 0 ? (
        <Card><Text className="text-slate-500 text-sm">{query.trim() ? `Nada encontrado para "${query.trim()}".` : 'Nenhum item nesta fatura.'}</Text></Card>
      ) : (
        groupItemsByDate(filteredItems).map((g) => (
          <View key={g.key}>
            <Text className="text-xs font-bold uppercase tracking-wide text-slate-500 mt-1 mb-1">{g.label}</Text>
            {g.items.map((item) => {
          // v149: item já estornado (crédito registrado) — sem botão, com marca.
          const refundKey = item.transaction_id
            ? `TX:${item.transaction_id}`
            : item.installment_id
              ? `INST:${item.installment_id}`
              : null;
          const isRefunded = refundKey != null && detail.refundedKeys.includes(refundKey);
          // v166: parcela de plano com alguma parcela já PAGA — sem botão
          // Estornar em nenhuma parcela do plano. À vista não muda.
          const refundBlocked = item.installment_id != null
            && detail.refundBlockedInstallmentIds.includes(item.installment_id);
          // Parcela que não é a 1ª (ex.: 2/2, a última) não tem Estornar —
          // não faz sentido estornar uma coisa que já está terminando de pagar.
          // Item fixo também não tem Estornar na fatura.
          const isLaterInstallment = item.sequence_number != null && item.sequence_number > 1;
          const isFixed = item.source_system === 'RECURRENCE';
          const canRefund = !locked && item.amount_cents > 0 && !isRefunded && refundKey != null && !refundBlocked && !isLaterInstallment && !isFixed;
          return (
          <Card key={item.id} className="!py-2.5">
            <View className="flex-row justify-between items-center gap-2">
              <View className="flex-1">
                {/* v22 (bug 5): pill X/N na MESMA linha do título, ANTES da descrição —
                    exatamente onde fica a bolinha ✓ do Fixo (mesmo alinhamento) */}
                <View className={`flex-row items-center gap-1.5 ${locked ? 'opacity-60' : ''}`}>
                  {item.source_system === 'RECURRENCE' ? <FixedDot /> : null}
                  {item.sequence_number != null && item.total_installments ? (
                    <InstallmentPill current={item.sequence_number} total={item.total_installments} />
                  ) : null}
                  <Text className={`font-medium ${locked ? 'text-slate-400' : 'text-slate-900'}`} numberOfLines={2}>{item.description}</Text>
                  {isRefunded ? (
                    <Text className="text-[10px] font-bold text-emerald-700 bg-emerald-100 rounded-full px-2 py-0.5">Estornado</Text>
                  ) : null}
                </View>
              </View>
              <View className="items-end gap-1">
                {/* v12: receita fixa no cartão entra como item NEGATIVO (crédito) */}
                <Text className={`font-semibold ${locked ? 'text-slate-400' : item.amount_cents < 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {item.amount_cents < 0 ? '+' : ''}{formatBRL(item.amount_cents)}
                </Text>
              </View>
            </View>
            {/* v10 (Req 6): Ações Alterar/Excluir — fatura paga trava tudo */}
            {!locked ? (
            <View className="flex-row gap-1 mt-2 justify-end">
              {/* v149: Estornar — crédito do item na fatura escolhida */}
              {canRefund ? (
                <Pressable
                  onPress={() => openRefund(item)}
                  accessibilityLabel={`Estornar ${item.description}`}
                  className="px-2 py-1 rounded-lg bg-emerald-50"
                >
                  <Text className="text-xs font-semibold text-emerald-700">Estornar</Text>
                </Pressable>
              ) : null}
              {item.transaction_id ? (
                <>
                  <Pressable
                    onPress={() => router.push({ pathname: '/lancamento', params: { edit: item.transaction_id! } })}
                    accessibilityLabel={`Alterar ${item.description}`}
                    className="px-2 py-1 rounded-lg bg-slate-100"
                  >
                    <Text className="text-xs font-semibold text-slate-600">Alterar</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setConfirm({ kind: 'tx', txId: item.transaction_id!, label: item.description })}
                    accessibilityLabel={`Excluir ${item.description}`}
                    className="px-2 py-1 rounded-lg bg-rose-50"
                  >
                    <Text className="text-xs font-semibold text-rose-600">Excluir</Text>
                  </Pressable>
                </>
              ) : item.installment_id ? (
                <>
                  <Pressable
                    onPress={async () => {
                      // v21 (bug 1): abre a TELA ESPECÍFICA do plano (todos os campos)
                      // v87: sem try/catch (erro virava unhandled rejection) e sem
                      // navegar com id VAZIO (a tela do plano abria em branco).
                      try {
                        const row = await services.installments.getPlanRefByInstallment(item.installment_id!);
                        if (!row?.plan_id) {
                          showToast('Parcelamento não encontrado', 'err');
                          return;
                        }
                        router.push({ pathname: '/plano/[id]', params: { id: row.plan_id } });
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : String(err), 'err');
                      }
                    }}
                    accessibilityLabel={`Alterar parcelamento ${item.description}`}
                    className="px-2 py-1 rounded-lg bg-slate-100"
                  >
                    <Text className="text-xs font-semibold text-slate-600">Alterar</Text>
                  </Pressable>
                  {item.amount_cents >= 0 ? (
                    <Pressable
                      onPress={async () => {
                        try {
                          const row = await services.installments.getPlanRefByInstallment(item.installment_id!);
                          if (!row?.plan_id) {
                            showToast('Parcelamento não encontrado', 'err');
                            return;
                          }
                          router.push({ pathname: '/ajustar-parcelas/[id]', params: { id: row.plan_id } });
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : String(err), 'err');
                        }
                      }}
                      accessibilityLabel={`Ajustar parcelas ${item.description}`}
                      className="px-2 py-1 rounded-lg bg-violet-50"
                    >
                      <Text className="text-xs font-semibold text-violet-700">{ICONS.ajuste} Ajuste</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={async () => {
                      // v87: sem try/catch (erro virava unhandled rejection)
                      try {
                        const row = await services.installments.getPlanRefByInstallment(item.installment_id!);
                        if (row) {
                          // v21 (bug 4): exclusão com confirmação (escopo no modal)
                          setConfirm({ kind: 'parcela', planId: row.plan_id, sequence: row.sequence_number, label: item.description });
                        }
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : String(err), 'err');
                      }
                    }}
                    accessibilityLabel={`Excluir ${item.description} da parcela em diante`}
                    className="px-2 py-1 rounded-lg bg-rose-50"
                  >
                    <Text className="text-xs font-semibold text-rose-600">Excluir</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
            ) : null}
          </Card>
          );
            })}
          </View>
        ))
      )}

      {/* "Outras faturas deste cartão" (esboço): as demais faturas do cartão,
          da mais recente — tocar abre a fatura daquele mês. */}
      {otherMonths.length > 0 ? (
        <>
          <SectionTitle>Outras faturas deste cartão</SectionTitle>
          {otherMonths.map((o) => (
            <Pressable
              key={o.invoice.id}
              onPress={() => router.setParams({ mes: o.invoice.reference_month })}
              accessibilityRole="button"
              accessibilityLabel={`Abrir fatura de ${monthLabel(o.invoice.reference_month)}`}
            >
              <Card className="!py-2.5">
                <View className="flex-row justify-between items-center gap-2">
                  <View className="flex-1">
                    <Text className="font-medium text-slate-900">{monthLabel(o.invoice.reference_month)}</Text>
                    <Text className="text-xs text-slate-500">
                      {otherInvoiceLabel(o.liveStatus, o.invoice.reference_month, o.invoice.due_date, o.invoice.period_end)}
                    </Text>
                  </View>
                  <Text className="font-semibold text-slate-900">{formatBRL(o.invoice.total_cents)}</Text>
                </View>
              </Card>
            </Pressable>
          ))}
        </>
      ) : null}
    </View>
  );

  return (
    <Screen
      hero={hero}
      headerArea={(
        <MonthScroller
          key={minMonth}
          value={mes}
          onChange={(m) => router.setParams({ mes: m })}
          minMonth={minMonth}
        />
      )}
      body={(
        <View style={{ flex: 1, overflow: 'hidden' }}>
          {/* Lista por baixo do container: respiro inicial FIXO
              (expandido + ITENS) — não muda durante a rolagem, então a
              lista não pula; ao fim do recolhimento o primeiro item
              encosta embaixo do ITENS, sem vazio. */}
          <Animated.ScrollView
            ref={scrollRef as never}
            onScroll={scrollHandler as never}
            scrollEventThrottle={16}
            style={{ flex: 1, opacity: headMeasured ? 1 : 0 }}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: CARD_TOP_GAP + headHeightPx + HEAD_GAP + ITENS_H + 12,
              paddingBottom: 32,
              gap: 12,
            }}
          >
            {itemsContent}
          </Animated.ScrollView>
          {/* UM container animado nativo: fundo sólido contínuo do topo
              até o fim do ITENS; altura encolhe 1px por px rolado até a
              linha verde + ITENS travado embaixo dele. */}
          <Animated.View
            style={[{
              position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2,
              overflow: 'hidden', backgroundColor: '#f1f5f9',
            }, headContainerStyle]}
          >
            {/* Recorte arredondado da metamorfose: card, superfície de
                trás e linha verde dividem o mesmo formato — borda de
                baixo curva desde o primeiro arrasto, sem corte reto, e
                o verde atrás segue as bordas do card em cima e embaixo. */}
            <Animated.View
              style={[{
                position: 'absolute', top: CARD_TOP_GAP, left: 16, right: 16,
                overflow: 'hidden',
              }, headClipStyle]}
            >
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, headMorphStyle]}
            />
            <Animated.View
              style={[headExpandedStyle, {
                position: 'absolute', top: 0, left: 0, right: 0,
              }]}
              onLayout={(e) => {
                const h = e.nativeEvent.layout.height;
                if (h > 0 && Math.abs(h - headH.value) > 1) {
                  headH.value = h;
                  setHeadHeightPx(h);
                }
                if (h > 0 && !headMeasured) setHeadMeasured(true);
              }}
            >
          <View className="gap-3">
        {/* Cartão-resumo — MODELO B aprovado por Tiago (2026-12-08): duas
            colunas no cartão escuro (mesmo gradiente do cartão da Início,
            v197); valor à esquerda, Vence e Período à direita. */}
        <View className="rounded-card px-4 py-3.5 overflow-hidden">
          <LinearGradient
            colors={['#1E293B', colors.ink]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <Text className="text-lg font-bold text-white">Fatura de {monthLabel(detail.invoice.reference_month)}</Text>
          <View className="flex-row mt-3">
            <View style={{ flex: 1.4 }}>
              <Text className="text-xs font-medium text-slate-400">
                {detail.dueCents > 0 ? 'Devido' : 'Quitado'}
              </Text>
              <Text className="text-[28px] font-bold text-white" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                {formatBRL(detail.dueCents)}
              </Text>
            </View>
            <View className="w-px self-stretch mx-3" style={{ backgroundColor: 'rgba(255,255,255,0.14)' }} />
            <View style={{ flex: 1 }} className="items-end">
              <Text className="text-xs font-medium text-slate-400">Vence</Text>
              <Text className="text-[15px] font-bold text-white">
                {detail.invoice.due_date ? ymdToBr(detail.invoice.due_date).slice(0, 5) : '—'}
              </Text>
              <Text className="text-xs font-medium text-slate-400 mt-2.5">Período</Text>
              <Text className="text-[15px] font-medium text-white">
                {`${detail.invoice.period_start ? shortDate(detail.invoice.period_start) : '—'} até ${detail.invoice.period_end ? shortDate(detail.invoice.period_end) : '—'}`}
              </Text>
            </View>
          </View>
          {/* Crédito anterior e Pago só aparecem quando têm valor. */}
          {detail.invoice.credit_from_prev_cents !== 0 || detail.invoice.paid_cents !== 0 ? (
            <>
              <View className="h-px my-3" style={{ backgroundColor: 'rgba(255,255,255,0.12)' }} />
              {detail.invoice.credit_from_prev_cents !== 0 ? (
                <View className="flex-row justify-between py-1">
                  <Text className="text-sm text-slate-400">Crédito anterior</Text>
                  <Text className="text-sm font-medium text-white">− {formatBRL(detail.invoice.credit_from_prev_cents)}</Text>
                </View>
              ) : null}
              {detail.invoice.paid_cents !== 0 ? (
                <View className="flex-row justify-between py-1">
                  <Text className="text-sm text-slate-400">Pago</Text>
                  <Text className="text-sm font-medium text-white">− {formatBRL(detail.invoice.paid_cents)}</Text>
                </View>
              ) : null}
            </>
          ) : null}
        </View>

          {/* Botão só quando ainda falta pagar. */}
          {detail.dueCents > 0 ? (
            <Button
              compact
              label="Pagar fatura"
              onPress={() => router.push(`/cartoes/${id}/fatura/${mes}/pagamento`)}
            />
          ) : null}

          {/* Pagamento logo abaixo do resumo/botão — informação de primeiro.
              Card separado do resumo; 1 pagamento inteiro, 2+ sintetizado. */}
          {detail.payments.length === 1 ? (
            <Card className="gap-1.5">
              {detail.payments.map((pay) => (
                <Pressable
                  key={pay.id}
                  onLongPress={() => setConfirm({ kind: 'pagamento', paymentId: pay.id, label: formatBRL(pay.amount_cents) })}
                  delayLongPress={3000}
                  accessibilityLabel={`Pagamento de ${formatBRL(pay.amount_cents)} em ${pay.paid_on ? ymdToBr(pay.paid_on) : '—'}. Segure 3 segundos para excluir.`}
                  className="flex-row items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2"
                >
                  <View className="w-7 h-7 rounded-full bg-emerald-600 items-center justify-center">
                    <Text className="text-white font-bold text-sm">{ICONS.check}</Text>
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-semibold text-emerald-800">Pagamento confirmado</Text>
                    <Text className="text-xs text-emerald-700">
                      {pay.paid_on ? ymdToBr(pay.paid_on) : '—'}{pay.account_name ? ` · ${pay.account_name}` : ''}
                    </Text>
                  </View>
                  <Text className="font-bold text-emerald-700">− {formatBRL(pay.amount_cents)}</Text>
                </Pressable>
              ))}
              <Text className="text-xs text-slate-400 text-center">
                Segure o pagamento por 3 segundos para excluir (com estorno total).
              </Text>
            </Card>
          ) : detail.payments.length > 1 ? (
            <Card className="gap-1.5">
              <Pressable
                onPress={() => setPaymentsOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel={`${detail.payments.length} pagamentos. Toque para ${paymentsOpen ? 'recolher' : 'abrir um a um'}.`}
                className="flex-row items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2"
              >
                <View className="w-7 h-7 rounded-full bg-emerald-600 items-center justify-center">
                  <Text className="text-white font-bold text-sm">{ICONS.check}</Text>
                </View>
                <Text className="flex-1 text-sm font-semibold text-emerald-800">
                  {detail.payments.length} pagamentos
                </Text>
                <Text className="font-bold text-emerald-700">
                  − {formatBRL(detail.payments.reduce((a, pay) => a + pay.amount_cents, 0))}
                </Text>
                <Text className="text-emerald-700 font-bold">{paymentsOpen ? '▾' : '▸'}</Text>
              </Pressable>
              {paymentsOpen ? detail.payments.map((pay) => (
                <Pressable
                  key={pay.id}
                  onLongPress={() => setConfirm({ kind: 'pagamento', paymentId: pay.id, label: formatBRL(pay.amount_cents) })}
                  delayLongPress={3000}
                  accessibilityLabel={`Pagamento de ${formatBRL(pay.amount_cents)} em ${pay.paid_on ? ymdToBr(pay.paid_on) : '—'}. Segure 3 segundos para excluir.`}
                  className="flex-row items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2"
                >
                  <View className="w-7 h-7 rounded-full bg-emerald-600 items-center justify-center">
                    <Text className="text-white font-bold text-sm">{ICONS.check}</Text>
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-semibold text-emerald-800">Pagamento confirmado</Text>
                    <Text className="text-xs text-emerald-700">
                      {pay.paid_on ? ymdToBr(pay.paid_on) : '—'}{pay.account_name ? ` · ${pay.account_name}` : ''}
                    </Text>
                  </View>
                  <Text className="font-bold text-emerald-700">− {formatBRL(pay.amount_cents)}</Text>
                </Pressable>
              )) : null}
              {paymentsOpen ? (
                <Text className="text-xs text-slate-400 text-center">
                  Segure o pagamento por 3 segundos para excluir (com estorno total).
                </Text>
              ) : null}
            </Card>
          ) : null}
          </View>
          </Animated.View>
          {/* Texto da linha verde: aparece no fim do caminho, sobre a
              superfície já verde — sem dois textos legíveis juntos. */}
          <Animated.View
            pointerEvents="none"
            style={[{
              position: 'absolute', left: 0, right: 0, top: 0, height: BAR_H,
              paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center',
            }, headBarStyle]}
          >
            <Text className="text-white font-bold" numberOfLines={1}>
              {`Fatura ${monthLabel(detail.invoice.reference_month)} · `}{detail.liveStatus === 'PAID' ? 'Paga' : detail.liveStatus === 'PARTIALLY_PAID' ? 'Pagamento parcial' : detail.liveStatus === 'CLOSED' ? 'Fechada' : detail.liveStatus === 'OVERDUE' ? 'Vencida' : 'Aberta'}
            </Text>
          </Animated.View>
            </Animated.View>
          {/* ITENS ancorado embaixo do container, fundo sólido: sobe
              junto com o fundo do container e trava; os itens passam
              por baixo dele. */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute', left: 0, right: 0, bottom: 0, height: ITENS_H,
              backgroundColor: '#f1f5f9', paddingHorizontal: 16, justifyContent: 'center',
            }}
          >
            <Animated.View
              style={[{ alignSelf: 'flex-start' }, itensStyle]}
              onLayout={(e) => { itensTextW.value = e.nativeEvent.layout.width; }}
            >
              <Text className="text-sm font-semibold uppercase tracking-wide text-slate-500">Itens</Text>
            </Animated.View>
          </View>
          </Animated.View>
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
      <ConfirmDialog
        visible={confirm?.kind === 'pagamento'}
        title="Excluir pagamento?"
        message={confirm?.kind === 'pagamento' ? `O pagamento de ${confirm.label} será apagado e o movimento ESTORNADO (a fatura volta a dever; a conta recebe o valor de volta).` : undefined}
        buttons={[
          { label: 'Excluir pagamento (estorna)', color: 'red', onPress: () => { if (confirm?.kind === 'pagamento') doExcluirPagamento(confirm.paymentId); setConfirm(null); } },
          { label: 'Cancelar', color: 'gray', onPress: () => setConfirm(null) },
        ]}
        onClose={() => setConfirm(null)}
      />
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
