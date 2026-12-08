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
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import { colors } from '../src/theme';
import { Screen, SectionTitle, EmptyState, Badge, ProgressBar, ListGroup, ListRow, Avatar, Amount, Skeleton } from '../src/components/ui';
import { useDataEffect } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { ymdToBr, todaySP, addDays, spDateOfIso, nowIso } from '../src/lib/dates';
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

/** v186: "HH:mm" do instante ISO no fuso de São Paulo (UTC-3 fixo, mesmo
 *  padrão de ymdInSP em dates.ts). */
function spTimeOfIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16);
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
  // v186 — hora da última sincronização (guardada do syncNow em Bancos ou
  // da automática ao abrir o app); null = nunca sincronizou, nada aparece.
  const [lastSyncAt, setLastSyncAt] = React.useState<string | null>(null);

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
      // v186 — a automática acabou de rodar: a hora exibida é agora. (A
      // guardada no cofre só anda no syncNow de Bancos — sem isto, a hora
      // ficaria velha mesmo com a sincronização automática em dia.)
      setLastSyncAt(nowIso());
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
    const [list, cards, oFlag, dFlag, mFlag, sbFlag, reservasMap, invBalances, lastSync] = await Promise.all([
      svc.balance.listAccountBalances(),
      svc.invoices.listCardsWithCurrentInvoice(),
      svc.settings.getBool(SETTING_KEYS.ofxNaHome, false),
      svc.settings.getBool(SETTING_KEYS.despensaNaHome, false),
      svc.settings.getBool(SETTING_KEYS.mensagensNaHome, false),
      svc.settings.getBool(SETTING_KEYS.sincronizarBancoNaHome, true),
      svc.wishlist.reservesByAccount(),
      // v171 — saldo guardado dos investimentos vinculados (somado por
      // conta, v171 no serviço); poupança vinculada mostra o saldo da
      // Pluggy em vez do saldo local, igual à tela de Contas (v168).
      svc.pluggy.getInvestmentBalancesByAccount(),
      // v186 — hora da última sincronização guardada.
      svc.pluggy.getLastSyncAt(),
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
    // v186 — hora guardada (a automática atualiza ao terminar, acima).
    setLastSyncAt(lastSync);
    setCardsSummary(cards as unknown as CardInvoiceSummary[]);
    setShowOfx(oFlag);
    setShowDespensa(dFlag);
    setShowMensagens(mFlag);
    setShowSincronizarBanco(sbFlag);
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
  const anyQuickAction = showOfx || showDespensa || showMensagens || showSincronizarBanco;
  // v186 — hora da última sincronização ("hoje às HH:mm" ou "em dd/mm às
  // HH:mm"); sem sincronização ainda, nada aparece.
  // v196: sem o prefixo "Última sincronização: " — no esboço a hora é o
  // subtexto do atalho "Sincronizar banco" ("hoje às 10:41").
  const lastSyncLabel = React.useMemo(() => {
    if (lastSyncAt == null) return null;
    const day = spDateOfIso(lastSyncAt);
    const time = spTimeOfIso(lastSyncAt);
    if (!time) return null;
    return day === todaySP() ? `hoje às ${time}` : `em ${ymdToBr(day).slice(0, 5)} às ${time}`;
  }, [lastSyncAt]);
  // v196: atalhos em QUADRADOS (esboço) — 4 numa linha só, dentro de um
  // cartão branco, com ícones de linha; na mesma ordem de antes.
  const quickActions = React.useMemo(() => (
    <View className="bg-surface rounded-row px-2 py-3 flex-row gap-1">
      {showOfx ? <TileShortcut icon={<Feather name="download" size={24} color="#047857" />} label="Importar extrato (OFX)" onPress={() => router.push('/ofx')} /> : null}
      {showDespensa ? <TileShortcut icon={<MaterialCommunityIcons name="basket-outline" size={26} color="#047857" />} label="Despensa" onPress={() => router.push('/despensa')} /> : null}
      {/* v69→v70: Notificações do banco (toggle em Ajustes) */}
      {showMensagens ? (
        <TileShortcut icon={<Ionicons name="chatbubble-ellipses-outline" size={24} color="#047857" />} label="Notificações do banco" onPress={() => router.push('/mensagens')} />
      ) : null}
      {/* v158: Sincronizar banco — abre a Revisão para classificar o que tem de novo */}
      {/* v173: bolinha vermelha com os pendentes da revisão (só quando há algum) */}
      {/* v186: hora da última sincronização como subtexto do atalho. */}
      {showSincronizarBanco ? (
        <TileShortcut
          icon={<Ionicons name="refresh" size={24} color="#047857" />}
          label="Sincronizar banco"
          badge={pendingCount}
          caption={lastSyncLabel}
          onPress={() => router.push('/pluggy-revisao')}
        />
      ) : null}
    </View>
  ), [showOfx, showDespensa, showMensagens, showSincronizarBanco, pendingCount, lastSyncLabel]);

  // v195 — hero verde-escuro com o "Saldo geral" (sem olho e sem "Previsto
  // para 31/12": nenhum dos dois existe no app hoje — varredura).
  // v196: título "Início" em branco no topo do hero e valor no formato do
  // esboço ("R$" pequeno, inteiro enorme, centavos menores).
  const hero = (
    <View className="gap-1">
      <Text className="text-2xl font-bold text-white">Início</Text>
      <Text className="text-sm font-semibold text-brand-200 mt-2">Saldo geral</Text>
      {loading || general == null ? (
        <Skeleton tone="dark" className="h-14 w-56" />
      ) : (
        <Amount cents={general} onDark display />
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
              value={<Amount cents={acc.balanceCents} className="text-base shrink-0" />}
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
              value={<Amount cents={savingsTotal} className="text-base shrink-0" />}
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
                          {formatBRL(acc.balanceCents)}
                        </Text>
                      </View>
                      {/* v183: uma linha só — "Depósito: R$ X • Rendimento: R$ Y";
                          só quando vinculada (lucro guardado ou saldo − depósito). */}
                      {investedCents != null || profitCents != null ? (
                        <Text className="text-xs text-slate-500">
                          {investedCents != null ? `Depósito: ${formatBRL(investedCents)}` : null}
                          {investedCents != null && profitCents != null ? ' • ' : null}
                          {profitCents != null ? (
                            <Text className={profitCents < 0 ? 'text-rose-600' : 'text-slate-500'}>
                              {profitCents < 0 ? 'Prejuízo' : 'Rendimento'}: {formatBRL(profitCents)}
                            </Text>
                          ) : null}
                        </Text>
                      ) : null}
                      {reservas[acc.accountId] ? (
                        <ReservaChevron
                          accName={acc.name}
                          accBalance={acc.balanceCents}
                          info={reservas[acc.accountId]}
                          open={!!accountOpen[acc.accountId]}
                          onToggle={() => setAccountOpen((cur) => ({ ...cur, [acc.accountId]: !cur[acc.accountId] }))}
                        />
                      ) : null}
                      {acc.targetCents != null && acc.targetCents > 0 ? (
                        <MetaChevron
                          accName={acc.name}
                          accBalance={acc.balanceCents}
                          targetCents={acc.targetCents}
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

      {/* v9: seção CARTÕES — fatura do mês vigente de cada cartão */}
      <SectionTitle large>Cartões de Crédito</SectionTitle>
      {cardsSummary.length === 0 ? (
        <EmptyState icon={ICONS.cartoes} title="Nenhum cartão de crédito" hint="Toque em Cadastro (rodapé) › Cartões de Crédito para cadastrar o primeiro." />
      ) : (
        <View className="gap-3">
          {cardsSummary.map((c) => (
            <Pressable
              key={c.cardId}
              onPress={() => router.push(`/cartoes/${c.cardId}`)}
              accessibilityRole="button"
              accessibilityLabel={`Abrir fatura do cartão ${c.cardName}`}
              className="rounded-card px-4 py-3.5 active:opacity-80 overflow-hidden"
            >
              {/* v197: gradiente de verdade no cartão escuro (esboço);
                  o brilho da v196 saiu. */}
              <LinearGradient
                colors={['#1E293B', colors.ink]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              />
              <View className="flex-row items-center gap-1.5">
                <MaterialCommunityIcons name="credit-card-outline" size={20} color="#ffffff" />
                <Text className="font-semibold text-white" numberOfLines={1}>
                  {c.cardName}
                  {c.lastFour ? ` ••${c.lastFour}` : ''}
                </Text>
              </View>
              <Text className="text-xs text-slate-400 mt-0.5">
                {c.hasInvoice ? `vence ${c.dueDate ? ymdToBr(c.dueDate).slice(0, 5) : '—'}` : 'sem fatura no mês'}
              </Text>
              <View className="flex-row gap-1 mt-1 items-center flex-wrap">
                {c.hasInvoice && c.liveStatus && ['PAID', 'OVERDUE', 'PARTIALLY_PAID'].includes(c.liveStatus) ? (
                  <Badge status={c.liveStatus} />
                ) : null}
              </View>
              {/* v196: setinha "›" à ESQUERDA e "A pagar" com o valor à
                  direita, como no esboço. */}
              <View className="flex-row justify-between items-end mt-2">
                {/* v139 (item 12): só o CARTÃO tem setinha "›" — ele abre ao
                    tocar; as linhas de conta não abrem nada e ficam sem seta. */}
                <Text className="text-xl leading-none text-slate-500">›</Text>
                <View className="items-end gap-0.5">
                  <Text className="text-xs font-semibold text-slate-400">A pagar</Text>
                  {/* v197: valor "A pagar" em BRANCO como no esboço (antes
                      rosa/verde pela cor do sinal). */}
                  <Text
                    className={`text-lg font-bold tabular-nums ${!c.hasInvoice ? 'text-slate-400' : 'text-white'}`}
                  >
                    {c.hasInvoice ? formatBRL(c.dueCents) : '—'}
                  </Text>
                </View>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      {/* v68: a seção só existe quando há pelo menos UMA opção ativada em
          Ajustes › Preferencias — sem nenhuma, "Ações rápidas" some. */}
      {anyQuickAction ? (
        <>
          <SectionTitle large>Ações rápidas</SectionTitle>
          {quickActions}
        </>
      ) : null}
        </>
      )}
    </Screen>
  );
}

/** v196 — atalho em QUADRADO da Início (esboço): quadrado de cantos
 *  arredondados (52px, fundo verde-claro) com o ícone de linha, rótulo
 *  embaixo e, no "Sincronizar banco", a hora da última sincronização
 *  (v186) como subtexto e a bolinha vermelha com os pendentes da
 *  revisão (v173). Os 4 atalhos ficam numa linha só, dentro de um
 *  cartão branco (ver `quickActions`). */
function TileShortcut({ icon, label, onPress, badge, caption }: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  badge?: number;
  /** Texto pequeno embaixo do rótulo (ex.: hora da última sincronização). */
  caption?: string | null;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="flex-1 items-center gap-1.5 py-1 active:opacity-70"
    >
      <View className="relative w-[52px] h-[52px] rounded-2xl bg-brand-50 items-center justify-center">
        {icon}
        {/* v173 — bolinha vermelha com o nº de pendentes (só quando há algum). */}
        {badge != null && badge > 0 ? (
          <View className="absolute -top-1.5 -right-1.5 bg-expense rounded-full min-w-[20px] h-5 px-1 items-center justify-center">
            <Text className="text-white text-xs font-bold">{badge > 99 ? '99+' : String(badge)}</Text>
          </View>
        ) : null}
      </View>
      <Text className="text-xs font-medium text-ink text-center leading-tight" numberOfLines={2}>{label}</Text>
      {caption != null ? <Text className="text-xs text-muted text-center leading-tight" numberOfLines={2}>{caption}</Text> : null}
    </Pressable>
  );
}

/** v69 (5.5) — fechinha da conta com RESERVA da Programação de Compra:
 *  expande para separar "Poupança normal" x "Reserva Programação de Compra" e ver
 *  a barrinha de cada item (total, reservado, falta). */
function ReservaChevron({ accName, accBalance, info, open, onToggle }: {
  accName: string;
  accBalance: number;
  info: ReservaAccountInfo;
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
          {ICONS.reserva} Reserva Programação de Compra: {formatBRL(info.totalCents)}
        </Text>
      </Pressable>
      {open ? (
        <View className="gap-1.5">
          {!ehCaixinha ? (
            <View className="flex-row justify-between">
              <Text className="text-xs text-slate-600">Poupança normal</Text>
              <Text className="text-xs font-semibold text-slate-800">{formatBRL(normal)}</Text>
            </View>
          ) : null}
          <View className="flex-row justify-between">
            <Text className="text-xs text-slate-600">Reserva Programação de Compra</Text>
            <Text className="text-xs font-semibold text-violet-700">{formatBRL(info.totalCents)}</Text>
          </View>
          {info.items.map((it) => {
            const falta = Math.max(0, it.targetCents - it.reservedCents);
            const pct = it.targetCents > 0 ? Math.round((it.reservedCents / it.targetCents) * 100) : 0;
            return (
              <View key={it.itemId} className="gap-0.5">
                <Text className="text-xs text-slate-700" numberOfLines={1}>
                  {it.description} — total {formatBRL(it.targetCents)} · reservado {formatBRL(it.reservedCents)} · falta {formatBRL(falta)}
                </Text>
                <ProgressBar pct={pct} />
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
function MetaChevron({ accName, accBalance, targetCents, open, onToggle }: {
  accName: string;
  accBalance: number;
  targetCents: number;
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
          Meta: {formatBRL(accBalance)} de {formatBRL(targetCents)} ({pct}%)
        </Text>
      </Pressable>
      {open ? (
        <View className="gap-1.5">
          <ProgressBar pct={pct} />
        </View>
      ) : null}
    </View>
  );
}
