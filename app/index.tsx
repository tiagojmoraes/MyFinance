/** Tela Início — LIQUIDEZ ATUAL (spec v7) + CARTÕES com a fatura do mês vigente (v9).
 *  v9: seção "PRÓXIMOS COMPROMISSOS" removida; nova seção CARTÕES lista os cartões
 *  cadastrados e o valor a pagar da fatura do mês vigente (vence, status, valor).
 *  Ações Rápidas = OFX · Despensa · Programação de Compra + Orçamento/Poupança
 *  quando ligados (v72: o atalho NFC-e saiu — ler nota é só pelo Novo
 *  Lançamento, botão QR).
 *  v42 — ORÇAMENTO e POUPANÇA entram em "Ações rápidas" QUANDO o usuário liga
 *  a opção na tela Ajustes (persistida no banco — sempre visível após reabrir).
 *  v68 — NFC-e, OFX e Despensa viraram TOGGLES em Ajustes › Preferencias e a
 *  seção "AÇÕES RÁPIDAS" só é formada com ALGUMA opção ativada — se nenhuma
 *  estiver, a seção some.
 *  v69 — NOVOS ATALHOS "Mensagens bancárias" e "Programação de Compra" (toggles em
 *  Ajustes) e, na seção CONTAS, a FECHINHA das contas que guardam reserva da
 *  Programação de Compra: expande e separa "Poupança normal" / "Reserva Lista de
 *  Desejos" (caixinha fora do saldo geral) com a barrinha de cada item
 *  (valor total do item, quanto já reservou e quanto falta).
 *  v173 — ao abrir o app a Início sincroniza sozinha em segundo plano
 *  (syncAll, uma vez por abertura) e o botão "Sincronizar banco" ganha a
 *  bolinha vermelha com os pendentes da revisão (novos + ambíguos).
 */

import React from 'react'; // v48 #2 — useMemo para totais da Home
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { router } from 'expo-router';
import { Ionicons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import { Screen, SectionTitle, EmptyState, ProgressBar, ListGroup, ListRow, Avatar, Amount, Skeleton, HeaderAction } from '../src/components/ui';
import { CreditCardDeck, CreditCardFace } from '../src/components/CreditCardDeck';
import { useDataEffect } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { todaySP, addDays } from '../src/lib/dates';
import { loadCategories } from '../src/lib/formOptions';
import { ICONS } from '../src/theme/icons';
import { SETTING_KEYS } from '../src/services/SettingsService';
import type { Services } from '../src/services';
import type { AccountBalance } from '../src/services/BalanceService';
import type { PluggyReviewItem } from '../src/services/PluggyService';
import { RESERVA_ACCOUNT_NAME } from '../src/services/WishlistService';

// v173 — marca de sessão (módulo): a sincronização automática roda uma vez
// por abertura do app; fechar e reabrir recarrega o módulo e zera a marca.
let autoSyncDoneThisSession = false;

/** v173 — itens esperando decisão na revisão: novos + ambíguos. */
function countPending(items: PluggyReviewItem[]): number {
  return items.filter((i) => i.status === 'NEW_TX' || i.status === 'AMBIGUOUS').length;
}

/** Atalhos da fileira da Início — ordem definida pelo usuário arrastando. */
type ShortcutId = 'ofx' | 'despensa' | 'mensagens';
const DEFAULT_SHORTCUT_ORDER: ShortcutId[] = ['ofx', 'despensa', 'mensagens'];
/** Valida a ordem salva: só ids conhecidos, sem repetição; o que faltar
 *  volta no fim, na ordem padrão (ex.: atalho novo no futuro). */
function parseShortcutOrder(raw: string | null): ShortcutId[] {
  const ids = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is ShortcutId => s === 'ofx' || s === 'despensa' || s === 'mensagens');
  const seen = new Set(ids);
  return [...ids, ...DEFAULT_SHORTCUT_ORDER.filter((id) => !seen.has(id))];
}

interface CardInvoiceSummary {
  cardId: string;
  cardName: string;
  lastFour: string | null;
  closingDay: number;
  dueDay: number;
  hasInvoice: boolean;
  dueCents: number;
  dueDate: string | null;
  liveStatus: string | null;
  referenceMonth: string;
}

interface ReservaAccountInfo {
  totalCents: number;
  items: Array<{ itemId: string; description: string; targetCents: number; reservedCents: number }>;
}

export default function HomeScreen() {
  const services = useDataEffect();
  const [general, setGeneral] = React.useState<number | null>(null);
  const [accounts, setAccounts] = React.useState<AccountBalance[]>([]);
  const [cardsSummary, setCardsSummary] = React.useState<CardInvoiceSummary[]>([]);
  // v68: atalhos OFX / Despensa — toggles em Ajustes › Preferencias
  // v72: atalho NFC-e REMOVIDO (entrada única para ler nota = Novo Lançamento)
  // v88: o padrão é DESLIGADO (na 1ª abertura nada vem ligado) e a tela
  // inicial mostra SÓ OFX, Despensa e Notificações do banco.
  // v158: atalho "Sincronizar banco" — LIGADO por padrão (exceção ao v88, pedido do usuário).
  const [showOfx, setShowOfx] = React.useState(false);
  const [showDespensa, setShowDespensa] = React.useState(false);
  // v69: atalho Mensagens bancárias + reservas por conta
  const [showMensagens, setShowMensagens] = React.useState(false);
  const [showSincronizarBanco, setShowSincronizarBanco] = React.useState(false);
  // Ordem dos atalhos da fileira (OFX · Despensa · Mensagens), definida pelo
  // usuário arrastando — carregada da chave atalhosOrdem, salva a cada troca.
  const [shortcutOrder, setShortcutOrder] = React.useState<ShortcutId[]>(DEFAULT_SHORTCUT_ORDER);
  const [reservas, setReservas] = React.useState<Record<string, ReservaAccountInfo>>({});
  const [accountOpen, setAccountOpen] = React.useState<Record<string, boolean>>({});
  /** v181 — Depósito (investido) e Juros (lucro) por poupança vinculada,
   *  vindos do saldo guardado da sincronização (v168/v171); sem vínculo,
   *  a poupança não tem esses valores e a linha não aparece. */
  const [invDetails, setInvDetails] = React.useState<Record<string, { investedCents: number | null; profitCents: number | null }>>({});
  const [loading, setLoading] = React.useState(true);
  // v173 — pendentes da revisão (novos + ambíguos) para a bolinha do botão
  // "Sincronizar banco"; zero = sem bolinha.
  const [pendingCount, setPendingCount] = React.useState(0);
  // Mensagens sem classificar (status NEW, esperando decisão) para a bolinha
  // do atalho Mensagens; zero = sem bolinha.
  const [msgCount, setMsgCount] = React.useState(0);
  // Olho do hero (esboço): mostra/oculta o saldo geral e o previsto.
  const [showBalance, setShowBalance] = React.useState(true);

  // v173 — sincronização automática (syncAll unificado da v170), em segundo
  // plano: atualiza o saldo guardado dos investimentos e conta os pendentes.
  // Sem internet ou com erro, fica com os últimos valores, sem aviso.
  const runAutoSync = React.useCallback(async (svc: Services) => {
    try {
      const cats = await loadCategories(svc.db);
      const dateTo = todaySP();
      const synced = await svc.pluggy.syncAll(addDays(dateTo, -30), dateTo, cats);
      const invBalances = await svc.pluggy.getInvestmentBalancesByAccount();
      setAccounts((prev) =>
        prev.map((account) => {
          const inv = account.type === 'SAVINGS' ? invBalances[account.accountId] : undefined;
          return inv?.balanceCents != null ? { ...account, balanceCents: inv.balanceCents } : account;
        })
      );
      // v181 — Depósito/Juros acompanham a sincronização (mesmo mapa).
      setInvDetails((prev) => {
        const next = { ...prev };
        for (const [id, inv] of Object.entries(invBalances)) {
          next[id] = { investedCents: inv.investedCents ?? null, profitCents: inv.profitCents ?? null };
        }
        return next;
      });
      setPendingCount(countPending(synced.review.items));
    } catch {
      // v173 — sem internet ou com erro: abre normal com os últimos valores.
    }
  }, []);

  // v173 — atualiza só a contagem da bolinha, sem refazer a sincronização
  // completa (a Revisão já sincronizou ao abrir); sem internet ou com erro,
  // a bolinha fica com o último valor.
  const refreshPendingCount = React.useCallback(async (svc: Services) => {
    try {
      const cats = await loadCategories(svc.db);
      const dateTo = todaySP();
      const review = await svc.pluggy.fetchReview(addDays(dateTo, -30), dateTo, cats);
      setPendingCount(countPending(review.items));
    } catch {
      // v173 — sem internet ou com erro: mantém a última contagem.
    }
  }, []);
  // v48 #2 — totais memoizados: recalcula só quando accounts/cards mudam, não a cada setState
  const totalAccounts = React.useMemo(() => accounts.reduce((s, a) => s + a.balanceCents, 0), [accounts]);
  const totalCardsDue = React.useMemo(() => cardsSummary.reduce((s, c) => s + (c.dueCents || 0), 0), [cardsSummary]);
  // v181 — poupanças aglutinadas numa linha só na Início: as demais contas
  // continuam uma linha por conta; o total da poupança é a soma das poupanças.
  const savingsAccounts = React.useMemo(() => accounts.filter((a) => a.type === 'SAVINGS'), [accounts]);
  const otherAccounts = React.useMemo(() => accounts.filter((a) => a.type !== 'SAVINGS'), [accounts]);
  const savingsTotal = React.useMemo(() => savingsAccounts.reduce((s, a) => s + a.balanceCents, 0), [savingsAccounts]);

  useDataEffect(async (svc) => {
    const [list, cards, oFlag, dFlag, mFlag, sbFlag, ordemRaw, reservasMap, invBalances, msgPending] = await Promise.all([
      svc.balance.listAccountBalances(),
      svc.invoices.listCardsWithCurrentInvoice(),
      svc.settings.getBool(SETTING_KEYS.ofxNaHome, false),
      svc.settings.getBool(SETTING_KEYS.despensaNaHome, false),
      svc.settings.getBool(SETTING_KEYS.mensagensNaHome, false),
      svc.settings.getBool(SETTING_KEYS.sincronizarBancoNaHome, true),
      svc.settings.get(SETTING_KEYS.atalhosOrdem),
      svc.wishlist.reservesByAccount(),
      // v171 — saldo guardado dos investimentos vinculados (somado por
      // conta, v171 no serviço); poupança vinculada mostra o saldo da
      // Pluggy em vez do saldo local, igual à tela de Contas (v168).
      svc.pluggy.getInvestmentBalancesByAccount(),
      // Mensagens sem classificar (bolinha do atalho Mensagens).
      svc.bankMessages.countPending(),
    ]);
    const g = list.reduce(
      (total, account) => total + (account.includeInGeneral ? account.balanceCents : 0),
      0
    );
    setGeneral(g);
    // v171 — o saldo geral não muda (poupança continua fora dele, v94):
    // a sobreposição vale só para a exibição de cada conta.
    setAccounts(list.map((account) => {
      const inv = account.type === 'SAVINGS' ? invBalances[account.accountId] : undefined;
      return inv?.balanceCents != null ? { ...account, balanceCents: inv.balanceCents } : account;
    }));
    // v181 — Depósito/Juros por poupança vinculada (só exibição).
    const details: Record<string, { investedCents: number | null; profitCents: number | null }> = {};
    for (const [id, inv] of Object.entries(invBalances)) {
      details[id] = { investedCents: inv.investedCents ?? null, profitCents: inv.profitCents ?? null };
    }
    setInvDetails(details);
    setCardsSummary(cards as unknown as CardInvoiceSummary[]);
    setShowOfx(oFlag);
    setShowDespensa(dFlag);
    setShowMensagens(mFlag);
    setMsgCount(msgPending);
    setShowSincronizarBanco(sbFlag);
    setShortcutOrder(parseShortcutOrder(ordemRaw));
    setReservas(reservasMap as Record<string, ReservaAccountInfo>);
    setLoading(false);
    // v173 — sincronização automática, uma vez por abertura: roda em
    // segundo plano, sem travar a abertura (a tela já abriu com os valores
    // guardados e atualiza quando a busca termina). Nas voltas seguintes
    // para a Início, só atualiza a contagem da bolinha quando há pendência.
    if (!autoSyncDoneThisSession) {
      autoSyncDoneThisSession = true;
      void runAutoSync(svc);
    } else if (pendingCount > 0) {
      void refreshPendingCount(svc);
    }
  });

  // v68: "AÇÕES RÁPIDAS" só é formada se estiver alguma opção ativada —
  // se nenhuma estiver, a seção INTEIRA some.
  // v88 (MELHORIA): a tela inicial mostra SÓ TRÊS atalhos — OFX, Despensa e
  // Notificações do banco. Orçamento, Poupança e Programação de Compra
  // continuam nos cards do FLUXO (ligados nos toggles de Ajustes), mas saem
  // da tela inicial.
  const anyQuickAction = showOfx || showDespensa || showMensagens;
  // Atalhos do esboço — numa linha só, dentro de um cartão branco, logo
  // abaixo do hero; "Sincronizar banco" foi para o botão do hero.
  // Orçamento saiu da fileira a pedido de Tiago (2026-12-08): a fileira
  // é só OFX, Despensa e Mensagens (regra v88). A ordem é a que o usuário
  // definiu arrastando (shortcutOrder); atalho desligado não ocupa lugar.
  const visibleShortcuts = React.useMemo(() => {
    const defs: Record<ShortcutId, { icon: React.ReactNode; label: string; onPress: () => void; badge?: number }> = {
      ofx: { icon: <Feather name="download" size={24} color="#047857" />, label: 'OFX', onPress: () => router.push('/ofx') },
      despensa: { icon: <MaterialCommunityIcons name="basket-outline" size={26} color="#047857" />, label: 'Despensa', onPress: () => router.push('/despensa') },
      // v69→v70: Mensagens do banco (toggle em Ajustes) — com a bolinha de
      // sem classificar (mesmo estilo da do botão sincronizar).
      mensagens: { icon: <Ionicons name="chatbubble-ellipses-outline" size={24} color="#047857" />, label: 'Mensagens', onPress: () => router.push('/mensagens'), badge: msgCount },
    };
    const isOn = (id: ShortcutId) => (id === 'ofx' ? showOfx : id === 'despensa' ? showDespensa : showMensagens);
    return shortcutOrder.filter(isOn).map((id) => ({ id, ...defs[id] }));
  }, [shortcutOrder, showOfx, showDespensa, showMensagens, msgCount]);

  // Nova ordem vinda do arrastar: os desligados ficam no fim, na ordem
  // anterior — quando religar, voltam ao fim da fileira.
  const commitShortcutOrder = React.useCallback((nextVisible: ShortcutId[]) => {
    setShortcutOrder((prev) => {
      const next = [...nextVisible, ...prev.filter((id) => !nextVisible.includes(id))];
      void services.settings.set(SETTING_KEYS.atalhosOrdem, next.join(',')).catch(() => undefined);
      return next;
    });
  }, [services]);

  // Hero no formato do esboço: título + botão de sincronizar com a bolinha
  // dos pendentes, "Saldo geral" com olho e valor grande.
  const hero = (
    <View className="gap-1">
      <View className="flex-row items-center justify-between">
        <Text className="text-2xl font-bold text-white">Visão Geral</Text>
        {showSincronizarBanco ? (
          <View className="relative">
            <HeaderAction onPress={() => router.push('/pluggy-revisao')} accessibilityLabel="Sincronizar banco">
              <Ionicons name="refresh" size={22} color="#ffffff" />
            </HeaderAction>
            {/* v173 — bolinha vermelha com o nº de pendentes (só quando há algum). */}
            {pendingCount > 0 ? (
              <View className="absolute -top-1.5 -right-1.5 bg-expense rounded-full min-w-[20px] h-5 px-1 items-center justify-center">
                <Text className="text-white text-xs font-bold">{pendingCount > 99 ? '99+' : String(pendingCount)}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
      <View className="flex-row items-center gap-2 mt-2">
        <Text className="text-sm font-semibold text-brand-200">Saldo geral</Text>
        <Pressable
          onPress={() => setShowBalance((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={showBalance ? 'Ocultar saldo' : 'Mostrar saldo'}
          hitSlop={8}
        >
          <Ionicons name={showBalance ? 'eye-outline' : 'eye-off-outline'} size={18} color="#a7f3d0" />
        </Pressable>
      </View>
      {loading || general == null ? (
        <Skeleton tone="dark" className="h-14 w-56" />
      ) : showBalance ? (
        <Amount cents={general} onDark display />
      ) : (
        // Olho fechado: o cifrão fica no mesmo tamanho de quando o valor
        // está visível (text-xl) e só o número vira bolinhas (52px).
        <View className="flex-row items-end">
          <Text className="tabular-nums font-bold text-xl text-white">R$ </Text>
          <Text className="tabular-nums font-bold text-[52px] leading-[56px] text-white">••••••</Text>
        </View>
      )}
    </View>
  );

  return (
    <Screen hero={hero}>
      {loading || general == null ? (
        <View className="gap-3">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-[60px] rounded-row" />
          <Skeleton className="h-[60px] rounded-row" />
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-[120px] rounded-row" />
        </View>
      ) : (
        <>
      {/* Atalhos do esboço — cartão branco logo abaixo do hero. */}
      {anyQuickAction ? <ShortcutsRow items={visibleShortcuts} onReorder={commitShortcutOrder} /> : null}

      <SectionTitle large>Contas</SectionTitle>
      {accounts.length === 0 ? (
        <EmptyState icon={ICONS.contas} title="Nenhuma conta" hint="Toque em Cadastro (rodapé) › Contas para criar a primeira." />
      ) : (
        <ListGroup>
          {otherAccounts.map((acc, i) => (
            <ListRow
              key={acc.accountId}
              last={savingsAccounts.length === 0 && i === otherAccounts.length - 1}
              avatar={<Avatar tile size={48}><MaterialCommunityIcons name="bank" size={24} color="#047857" /></Avatar>}
              title={acc.name}
              subtitle={acc.includeInGeneral ? undefined : 'fora do saldo geral'}
              value={showBalance ? <Amount cents={acc.balanceCents} className="text-base shrink-0" /> : <Text className="text-base shrink-0 font-bold">R$ ••••••</Text>}
            >
            {/* v69 (5.5): FECHINHA da conta que guarda reserva da Programação de Compra —
                separa "Poupança normal" / "Reserva Programação de Compra" (a caixinha
                "Reserva · Programação de Compra" fica fora do saldo geral) e mostra a
                barrinha de cada item: valor total, quanto já reservou e quanto falta. */}
            {reservas[acc.accountId] ? (
              <ReservaChevron
                accName={acc.name}
                accBalance={acc.balanceCents}
                info={reservas[acc.accountId]}
                hidden={!showBalance}
                open={!!accountOpen[acc.accountId]}
                onToggle={() => setAccountOpen((cur) => ({ ...cur, [acc.accountId]: !cur[acc.accountId] }))}
              />
            ) : null}
            {/* v179: META da poupança — setinha que abre a barrinha de
                progresso (saldo atual de meta, porcentagem). Só aparece
                quando a poupança tem meta; sem meta, a linha fica como está. */}
            {acc.type === 'SAVINGS' && acc.targetCents != null && acc.targetCents > 0 ? (
              <MetaChevron
                accName={acc.name}
                accBalance={acc.balanceCents}
                targetCents={acc.targetCents}
                hidden={!showBalance}
                open={!!accountOpen[`meta:${acc.accountId}`]}
                onToggle={() => setAccountOpen((cur) => ({ ...cur, [`meta:${acc.accountId}`]: !cur[`meta:${acc.accountId}`] }))}
              />
            ) : null}
            </ListRow>
          ))}
          {/* v181: POUPANÇA aglutinada — uma linha com o total das poupanças;
              a setinha abre uma linha por poupança, com Meta + barrinha
              (se tiver meta) e Depósito/Juros (se vinculada). Com 1 poupança,
              o total é o dela. Sem poupança, a linha não aparece. */}
          {savingsAccounts.length > 0 ? (
            <ListRow
              last
              avatar={<Avatar tile size={48}><MaterialCommunityIcons name="piggy-bank-outline" size={26} color="#047857" /></Avatar>}
              title={`${accountOpen.savings ? ICONS.recolher : ICONS.expandir} Poupança`}
              subtitle={`fora do saldo geral · ${savingsAccounts.length === 1 ? '1 poupança' : `${savingsAccounts.length} poupanças`}`}
              value={showBalance ? <Amount cents={savingsTotal} className="text-base shrink-0" /> : <Text className="text-base shrink-0 font-bold">R$ ••••••</Text>}
              onPress={() => setAccountOpen((cur) => ({ ...cur, savings: !cur.savings }))}
              accessibilityLabel={`${accountOpen.savings ? 'Recolher' : 'Expandir'} poupanças`}
            >
              {accountOpen.savings ? (
                <View className="gap-3 px-4 pb-3">
                  {savingsAccounts.map((acc) => {
                    // v183: Depósito e Rendimento numa linha só; lucro guardado
                    // quando existe, senão saldo − depósito.
                    const det = invDetails[acc.accountId];
                    const investedCents = det?.investedCents ?? null;
                    const profitCents = det?.profitCents ?? (investedCents != null ? acc.balanceCents - investedCents : null);
                    return (
                    <View key={acc.accountId} className="border-t border-dashed border-line pt-3 gap-1">
                      <View className="flex-row justify-between items-center">
                        <Text className="font-semibold text-slate-900 flex-1 min-w-0" numberOfLines={1}>{acc.name}</Text>
                        <Text className={`font-bold shrink-0 ${acc.balanceCents < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                          {showBalance ? formatBRL(acc.balanceCents) : 'R$ ••••••'}
                        </Text>
                      </View>
                      {/* v183: uma linha só — "Depósito: R$ X • Rendimento: R$ Y";
                          só quando vinculada (lucro guardado ou saldo − depósito). */}
                      {investedCents != null || profitCents != null ? (
                        <Text className="text-xs text-slate-500">
                          {investedCents != null ? `Depósito: ${showBalance ? formatBRL(investedCents) : 'R$ ••••••'}` : null}
                          {investedCents != null && profitCents != null ? ' • ' : null}
                          {profitCents != null ? (
                            <Text className={profitCents < 0 ? 'text-rose-600' : 'text-slate-500'}>
                              {profitCents < 0 ? 'Prejuízo' : 'Rendimento'}: {showBalance ? formatBRL(profitCents) : 'R$ ••••••'}
                            </Text>
                          ) : null}
                        </Text>
                      ) : null}
                      {reservas[acc.accountId] ? (
                        <ReservaChevron
                          accName={acc.name}
                          accBalance={acc.balanceCents}
                          info={reservas[acc.accountId]}
                          hidden={!showBalance}
                          open={!!accountOpen[acc.accountId]}
                          onToggle={() => setAccountOpen((cur) => ({ ...cur, [acc.accountId]: !cur[acc.accountId] }))}
                        />
                      ) : null}
                      {acc.targetCents != null && acc.targetCents > 0 ? (
                        <MetaChevron
                          accName={acc.name}
                          accBalance={acc.balanceCents}
                          targetCents={acc.targetCents}
                          hidden={!showBalance}
                          open={!!accountOpen[`meta:${acc.accountId}`]}
                          onToggle={() => setAccountOpen((cur) => ({ ...cur, [`meta:${acc.accountId}`]: !cur[`meta:${acc.accountId}`] }))}
                        />
                      ) : null}
                    </View>
                    );
                  })}
                </View>
              ) : null}
            </ListRow>
          ) : null}
        </ListGroup>
      )}

      {/* v9: seção CARTÕES — fatura do mês vigente de cada cartão.
          1 cartão: sozinho, como hoje (só a cor virou a do banco).
          2+: baralho — arrastar para o lado troca o cartão da frente. */}
      <SectionTitle large>Cartões de Crédito</SectionTitle>
      {cardsSummary.length === 0 ? (
        <EmptyState icon={ICONS.cartoes} title="Nenhum cartão de crédito" hint="Toque em Cadastro (rodapé) › Cartões de Crédito para cadastrar o primeiro." />
      ) : cardsSummary.length === 1 ? (
        <CreditCardFace
          card={cardsSummary[0]}
          showBalance={showBalance}
          onPress={() => router.push(`/cartoes/${cardsSummary[0].cardId}/fatura/${todaySP().slice(0, 7)}`)}
        />
      ) : (
        <CreditCardDeck
          cards={cardsSummary}
          showBalance={showBalance}
          onOpenInvoice={(cardId) => router.push(`/cartoes/${cardId}/fatura/${todaySP().slice(0, 7)}`)}
        />
      )}

        </>
      )}
    </Screen>
  );
}

/** Mola dos atalhos — a mesma do swipe do Fluxo (FlowSwipeRow). */
const SHORTCUT_SPRING = { damping: 28, stiffness: 380, mass: 0.5 };

interface DragShared {
  dragId: SharedValue<string | null>;
  fromIndex: SharedValue<number>;
  toIndex: SharedValue<number>;
  isSettling: SharedValue<boolean>;
  centers: SharedValue<number[]>;
  /** Ids por lugar, na ordem atual (para o gesto saber quem é o vizinho). */
  order: SharedValue<ShortcutId[]>;
  /** Deslocamento (translateX) de cada atalho — cada um é animado por conta
   *  própria: o arrastado segue o dedo (cru) e os vizinhos deslizam com
   *  mola. NUNCA um vizinho é função direta do dedo: isso fazia ele
   *  tremer junto com cada micro-movimento do dedo. */
  offsets: Record<ShortcutId, SharedValue<number>>;
  /** Alvo atual de cada atalho (para só disparar a mola quando muda). */
  targets: SharedValue<Record<ShortcutId, number>>;
}

export interface ShortcutItem {
  id: ShortcutId;
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  /** Bolinha vermelha com a quantidade (ex.: mensagens sem classificar);
   *  só aparece quando > 0. */
  badge?: number;
}

/** Fileira de atalhos da Início com reordenação por arrastar: segurar o
 *  ícone e arrastar — ao soltar, encaixa na posição mais próxima entre os
 *  visíveis. O toque normal (abrir a tela) continua igual: o arrastar só
 *  começa depois de segurar, então o toque rápido não é afetado.
 *  O arrastado SÓ muda de lugar (sem crescer, sem sombra, sem
 *  transparência) e os vizinhos deslizam com mola para abrir espaço. */
function ShortcutsRow({ items, onReorder }: {
  items: ShortcutItem[];
  onReorder: (nextVisible: ShortcutId[]) => void;
}) {
  const dragId = useSharedValue<string | null>(null);
  const fromIndex = useSharedValue(-1);
  const toIndex = useSharedValue(-1);
  const isSettling = useSharedValue(false);
  const centers = useSharedValue<number[]>([]);
  const order = useSharedValue<ShortcutId[]>([]);
  const offsetOfx = useSharedValue(0);
  const offsetDespensa = useSharedValue(0);
  const offsetMensagens = useSharedValue(0);
  const offsets = React.useMemo<Record<ShortcutId, SharedValue<number>>>(() => ({
    ofx: offsetOfx,
    despensa: offsetDespensa,
    mensagens: offsetMensagens,
  }), [offsetOfx, offsetDespensa, offsetMensagens]);
  const targets = useSharedValue<Record<ShortcutId, number>>({ ofx: 0, despensa: 0, mensagens: 0 });
  // Largura da fileira (a fileira tem px-2 e gap-1; os atalhos são flex-1):
  // os centros dos lugares são calculados dela — sem medir cada atalho.
  const [rowWidth, setRowWidth] = React.useState(0);
  React.useEffect(() => {
    const n = items.length;
    if (rowWidth <= 0 || n < 2) {
      centers.value = [];
      return;
    }
    const inner = rowWidth - 16;
    const tileW = (inner - 4 * (n - 1)) / n;
    const next: number[] = [];
    for (let i = 0; i < n; i++) next.push(8 + i * (tileW + 4) + tileW / 2);
    centers.value = next;
  }, [rowWidth, items.length, centers]);
  // Ids por lugar, na ordem atual (o gesto lê daqui, sem closure do React).
  React.useEffect(() => {
    order.value = items.map((it) => it.id);
  }, [items, order]);

  const resetDrag = React.useCallback(() => {
    dragId.value = null;
    fromIndex.value = -1;
    toIndex.value = -1;
    isSettling.value = false;
    offsetOfx.value = 0;
    offsetDespensa.value = 0;
    offsetMensagens.value = 0;
    targets.value = { ofx: 0, despensa: 0, mensagens: 0 };
  }, [dragId, fromIndex, toIndex, isSettling, offsetOfx, offsetDespensa, offsetMensagens, targets]);

  const commitDrag = React.useCallback((from: number, to: number) => {
    if (from === to) {
      resetDrag();
      return;
    }
    const next = items.map((it) => it.id);
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onReorder(next);
    resetDrag();
  }, [items, onReorder, resetDrag]);

  const shared: DragShared = { dragId, fromIndex, toIndex, isSettling, centers, order, offsets, targets };

  // Com menos de 2 atalhos não há o que reordenar: fileira normal.
  if (items.length < 2) {
    return (
      <View className="bg-surface rounded-row px-2 py-3 flex-row gap-1">
        {items.map((it) => (
          <View key={it.id} className="flex-1">
            <TileShortcut icon={it.icon} label={it.label} onPress={it.onPress} badge={it.badge} />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View
      className="bg-surface rounded-row px-2 py-3 flex-row gap-1"
      onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}
    >
      {items.map((it, i) => (
        <DraggableShortcut
          key={it.id}
          id={it.id}
          index={i}
          icon={it.icon}
          label={it.label}
          onPress={it.onPress}
          badge={it.badge}
          offset={offsets[it.id]}
          shared={shared}
          onCommit={commitDrag}
          onReset={resetDrag}
        />
      ))}
    </View>
  );
}

/** Um atalho arrastável: o gesto só ativa depois de segurar (250 ms) — o
 *  toque rápido continua abrindo a tela. Enquanto arrasta, o ícone segue o
 *  dedo; os vizinhos deslizam com mola para o lugar que vai ficar livre.
 *  Cada atalho tem o seu próprio deslocamento (`offset`): o arrastado é
 *  posto cru (segue o dedo) e os vizinhos só recebem mola quando o lugar
 *  de destino MUDA — nunca a cada quadro, para não tremer com o dedo. */
function DraggableShortcut({ id, index, icon, label, onPress, badge, offset, shared, onCommit, onReset }: {
  id: ShortcutId;
  index: number;
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  /** Bolinha vermelha com a quantidade (ex.: mensagens sem classificar). */
  badge?: number;
  /** Deslocamento deste atalho (valor compartilhado, só dele). */
  offset: SharedValue<number>;
  shared: DragShared;
  onCommit: (from: number, to: number) => void;
  onReset: () => void;
}) {
  const pan = Gesture.Pan()
    .activateAfterLongPress(250)
    .onStart(() => {
      'worklet';
      shared.fromIndex.value = index;
      shared.toIndex.value = index;
      shared.dragId.value = id;
      shared.isSettling.value = false;
    })
    .onUpdate((e) => {
      'worklet';
      const cs = shared.centers.value;
      const n = cs.length;
      if (n < 2 || shared.dragId.value !== id) return;
      const from = cs[shared.fromIndex.value];
      if (!Number.isFinite(from)) return;
      const first = cs[0];
      const last = cs[n - 1];
      if (!Number.isFinite(first) || !Number.isFinite(last)) return;
      const min = first - from;
      const max = last - from;
      // O arrastado segue o dedo, cru (o dedo está em cima dele, então
      // qualquer micro-tremor do dedo não aparece).
      offset.value = Math.max(min, Math.min(max, e.translationX));
      // Posição mais próxima do centro arrastado.
      const c = from + offset.value;
      let best = shared.fromIndex.value;
      let bestD = Math.abs(cs[best] - c);
      for (let i = 0; i < n; i++) {
        const d = Math.abs(cs[i] - c);
        if (Number.isFinite(d) && d < bestD) {
          bestD = d;
          best = i;
        }
      }
      // Só quando o lugar de destino MUDA os vizinhos deslizam (com mola)
      // para abrir espaço — a mola é desacoplada do dedo, então o vizinho
      // desliza liso e não treme junto com o dedo.
      if (best !== shared.toIndex.value) {
        shared.toIndex.value = best;
        const step =
          cs.length > 1 && Number.isFinite(cs[1]) && Number.isFinite(cs[0]) ? cs[1] - cs[0] : 0;
        const orderIds = shared.order.value;
        const fromIdx = shared.fromIndex.value;
        const cur = shared.targets.value;
        const merged: Record<ShortcutId, number> = { ...cur };
        let changed = false;
        for (let i = 0; i < orderIds.length; i++) {
          const oid = orderIds[i];
          if (oid === id) continue;
          let t = 0;
          if (step > 0) {
            // Indo para a direita: os lugares from+1..best andam 1 para a esquerda.
            if (best > fromIdx && i > fromIdx && i <= best) t = -step;
            // Indo para a esquerda: os lugares best..from-1 andam 1 para a direita.
            else if (best < fromIdx && i >= best && i < fromIdx) t = step;
          }
          if (cur[oid] !== t) {
            merged[oid] = t;
            shared.offsets[oid].value = withSpring(t, SHORTCUT_SPRING);
            changed = true;
          }
        }
        if (changed) shared.targets.value = merged;
      }
    })
    .onEnd(() => {
      'worklet';
      const from = shared.fromIndex.value;
      const to = shared.toIndex.value;
      shared.isSettling.value = true;
      if (from === to) {
        offset.value = withSpring(0, SHORTCUT_SPRING, () => {
          runOnJS(onReset)();
        });
        return;
      }
      const cs = shared.centers.value;
      const target = cs[to] - cs[from];
      if (!Number.isFinite(target)) {
        offset.value = withSpring(0, SHORTCUT_SPRING, () => {
          runOnJS(onReset)();
        });
        return;
      }
      offset.value = withSpring(target, SHORTCUT_SPRING, () => {
        runOnJS(onCommit)(from, to);
      });
    })
    .onFinalize(() => {
      'worklet';
      // Cancelado antes de soltar (ex.: gesto interrompido): tudo volta ao
      // lugar sem trocar a ordem. Depois de um fim normal, isSettling já é true.
      if (!shared.isSettling.value && shared.dragId.value === id) {
        shared.toIndex.value = shared.fromIndex.value;
        const orderIds = shared.order.value;
        const cur = shared.targets.value;
        const merged: Record<ShortcutId, number> = { ...cur };
        let changed = false;
        for (let i = 0; i < orderIds.length; i++) {
          const oid = orderIds[i];
          if (oid === id) continue;
          if (cur[oid] !== 0) {
            merged[oid] = 0;
            shared.offsets[oid].value = withSpring(0, SHORTCUT_SPRING);
            changed = true;
          }
        }
        if (changed) shared.targets.value = merged;
        offset.value = withSpring(0, SHORTCUT_SPRING, () => {
          runOnJS(onReset)();
        });
      }
    });

  // O estilo SÓ LÊ o deslocamento deste atalho — nenhuma animação é criada
  // aqui (o FlowSwipeRow faz igual: molas só nos callbacks do gesto).
  // Criar withSpring dentro do estilo recriava a animação a cada quadro e
  // era o que fazia o atalho sumir ao segurar.
  const style = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ translateX: offset.value }],
      // O arrastado SÓ muda de lugar: sem crescer, sem sombra, sem
      // transparência — o levantamento (maior + sombra) fazia o ícone
      // parecer um cartão/foto por cima e era a "piscada" que o Tiago
      // apontou. O zIndex só decide quem pinta por cima no cruzamento.
      zIndex: shared.dragId.value === id ? 1 : 0,
    };
  });

  return (
    <Animated.View className="flex-1" style={style}>
      <GestureDetector gesture={pan}>
        <TileShortcut icon={icon} label={label} onPress={onPress} badge={badge} />
      </GestureDetector>
    </Animated.View>
  );
}

/** v196 — atalho em QUADRADO da Início (esboço): quadrado de cantos
 *  arredondados (52px, fundo verde-claro) com o ícone de linha e o rótulo
 *  embaixo. Os atalhos ficam numa linha só, dentro de um cartão branco
 *  logo abaixo do hero (ver `quickActions`). */
function TileShortcut({ icon, label, onPress, badge }: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  /** Bolinha vermelha com a quantidade (ex.: mensagens sem classificar);
   *  só aparece quando > 0, no mesmo estilo da do botão sincronizar. */
  badge?: number;
}) {
  // Sem feedback de transparência no toque nem no arrastar: o `active:opacity-70`
  // do botão brigava com o gesto de arrastar e fazia o atalho piscar enquanto
  // segurava; e o nome sumindo/voltando era outra piscada. O arrastado só
  // muda de lugar, sem crescer, sem sombra e sem sumir.
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Segure e arraste para mudar a posição"
      className="flex-1 items-center gap-1.5 py-1"
    >
      <View className="relative w-[52px] h-[52px] rounded-2xl bg-brand-50 items-center justify-center">
        {icon}
        {badge != null && badge > 0 ? (
          <View className="absolute -top-1.5 -right-1.5 bg-expense rounded-full min-w-[20px] h-5 px-1 items-center justify-center">
            <Text className="text-white text-xs font-bold">{badge > 99 ? '99+' : String(badge)}</Text>
          </View>
        ) : null}
      </View>
      <Text className="text-xs font-medium text-ink text-center leading-tight" numberOfLines={2}>{label}</Text>
    </Pressable>
  );
}

/** v69 (5.5) — fechinha da conta com RESERVA da Programação de Compra:
 *  expande para separar "Poupança normal" x "Reserva Programação de Compra" e ver
 *  a barrinha de cada item (total, reservado, falta). */
function ReservaChevron({ accName, accBalance, info, hidden, open, onToggle }: {
  accName: string;
  accBalance: number;
  info: ReservaAccountInfo;
  hidden: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const ehCaixinha = accName === RESERVA_ACCOUNT_NAME;
  const normal = Math.max(0, accBalance - info.totalCents);
  return (
    <View className="mt-2 border-t border-dashed border-line pt-2 gap-1">
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} reserva da Programação de Compra em ${accName}`}
        className="flex-row items-center gap-2 self-start"
      >
        <Text className="text-xs font-bold text-violet-700">{open ? ICONS.recolher : ICONS.expandir}</Text>
        <Text className="text-xs font-semibold text-violet-700">
          {ICONS.reserva} Reserva Programação de Compra: {hidden ? 'R$ ••••••' : formatBRL(info.totalCents)}
        </Text>
      </Pressable>
      {open ? (
        <View className="gap-1.5">
          {!ehCaixinha ? (
            <View className="flex-row justify-between">
              <Text className="text-xs text-slate-600">Poupança normal</Text>
              <Text className="text-xs font-semibold text-slate-800">{hidden ? 'R$ ••••••' : formatBRL(normal)}</Text>
            </View>
          ) : null}
          <View className="flex-row justify-between">
            <Text className="text-xs text-slate-600">Reserva Programação de Compra</Text>
            <Text className="text-xs font-semibold text-violet-700">{hidden ? 'R$ ••••••' : formatBRL(info.totalCents)}</Text>
          </View>
          {info.items.map((it) => {
            const falta = Math.max(0, it.targetCents - it.reservedCents);
            const pct = it.targetCents > 0 ? Math.round((it.reservedCents / it.targetCents) * 100) : 0;
            return (
              <View key={it.itemId} className="gap-0.5">
                <Text className="text-xs text-slate-700" numberOfLines={1}>
                  {hidden
                    ? `${it.description} — total R$ •••••• · reservado R$ •••••• · falta R$ ••••••`
                    : `${it.description} — total ${formatBRL(it.targetCents)} · reservado ${formatBRL(it.reservedCents)} · falta ${formatBRL(falta)}`}
                </Text>
                {hidden ? null : <ProgressBar pct={pct} />}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** v179 — META da poupança: setinha que abre a barrinha de progresso
 *  (saldo atual de meta, porcentagem) — mesmo padrão da fechinha da
 *  Programação de Compra (v69). O saldo é o da conta (da sincronização
 *  quando vinculada, v168); acima da meta, a barrinha fica vermelha
 *  (o ProgressBar já faz isso). */
function MetaChevron({ accName, accBalance, targetCents, hidden, open, onToggle }: {
  accName: string;
  accBalance: number;
  targetCents: number;
  hidden: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const pct = targetCents > 0 ? Math.round((accBalance / targetCents) * 100) : 0;
  return (
    <View className="mt-2 border-t border-dashed border-line pt-2 gap-1">
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} meta da poupança ${accName}`}
        className="flex-row items-center gap-2 self-start"
      >
        <Text className="text-xs font-bold text-emerald-700">{open ? ICONS.recolher : ICONS.expandir}</Text>
        <Text className="text-xs font-semibold text-emerald-700">
          {hidden ? `Meta: R$ •••••• de ${formatBRL(targetCents)}` : `Meta: ${formatBRL(accBalance)} de ${formatBRL(targetCents)} (${pct}%)`}
        </Text>
      </Pressable>
      {open && !hidden ? (
        <View className="gap-1.5">
          <ProgressBar pct={pct} />
        </View>
      ) : null}
    </View>
  );
}
