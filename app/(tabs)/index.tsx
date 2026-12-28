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
import { View, Text, Pressable, Animated, PanResponder } from 'react-native';
import Reanimated, {
  Easing as ReanimatedEasing, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons, MaterialCommunityIcons, Feather } from '../../src/components/icons';
import { Screen, SectionTitle, EmptyState, ProgressBar, ListGroup, ListRow, RollingAmount, Skeleton, HeaderAction, CountBadge as SeloQtd } from '../../src/components/ui';
import { CreditCardDeck } from '../../src/components/CreditCardRow';
import { BankLogo, hasBankLogo } from '../../src/components/BankWallet';
import { bankByName } from '../../src/lib/banks';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { formatBRL } from '../../src/lib/money';
import { todaySP, addDays } from '../../src/lib/dates';
import { ICONS } from '../../src/theme/icons';
import { SETTING_KEYS } from '../../src/services/SettingsService';
import { getCapturedBankNotifications } from '../../src/lib/bankNotifications';
import { enqueueLoad } from '../../src/lib/loadQueue';
import { createFocusGate } from '../../src/lib/focusGate';
import type { Services } from '../../src/services';
import type { AccountBalance } from '../../src/services/BalanceService';
import type { PluggyReviewItem } from '../../src/services/PluggyService';
import { RESERVA_ACCOUNT_NAME } from '../../src/services/WishlistService';

// v173 — marca de sessão (módulo): a sincronização automática roda uma vez
// por abertura do app; fechar e reabrir recarrega o módulo e zera a marca.
let autoSyncDoneThisSession = false;

// Rodada 6 (2026-12-25) — Visão Geral quieta no foco: voltar para a aba
// dentro de 5 min, sem escrita e no mesmo dia, não refaz categorias +
// revisão + ingestão + contagem (a bolinha pode atrasar até o prazo,
// decisão do plano). Escrita (dataVersion) ou virada de dia fura o prazo
// na hora: número velho depois de gravar, nunca. Marca de módulo: vale
// mesmo se a tela remontar na mesma sessão.
const homeFocusGate = createFocusGate();

/** v173 — itens esperando decisão na revisão: novos + ambíguos. */
function countPending(items: PluggyReviewItem[]): number {
  return items.filter((i) => i.status === 'NEW_TX' || i.status === 'AMBIGUOUS').length;
}

/** Atalhos da fileira da Início — ordem definida pelo usuário arrastando. */
type ShortcutId = 'ofx' | 'despensa' | 'mensagens' | 'relatorios';
const DEFAULT_SHORTCUT_ORDER: ShortcutId[] = ['ofx', 'despensa', 'relatorios', 'mensagens'];
/** Valida a ordem salva: só ids conhecidos, sem repetição; o que faltar
 *  volta no fim, na ordem padrão (ex.: atalho novo no futuro). */
function parseShortcutOrder(raw: string | null): ShortcutId[] {
  const ids = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is ShortcutId => s === 'ofx' || s === 'despensa' || s === 'mensagens' || s === 'relatorios');
  const seen = new Set(ids);
  return [...ids, ...DEFAULT_SHORTCUT_ORDER.filter((id) => !seen.has(id))];
}

/** Ícones e destinos dos atalhos: elementos estáveis — mudar a
 *  bolinha do Mensagens não recria ícone/onPress dos outros três. */
const SHORTCUT_ICONS: Record<ShortcutId, React.ReactNode> = {
  ofx: <Feather name="download" size={24} color="#047857" />,
  despensa: <MaterialCommunityIcons name="basket-outline" size={26} color="#047857" />,
  relatorios: <MaterialCommunityIcons name="chart-pie" size={26} color="#047857" />,
  mensagens: <Ionicons name="chatbubble-ellipses-outline" size={24} color="#047857" />,
};
const SHORTCUT_PRESS: Record<ShortcutId, () => void> = {
  ofx: () => router.push('/ofx'),
  despensa: () => router.push('/despensa'),
  relatorios: () => router.push('/relatorios'),
  mensagens: () => router.push('/mensagens'),
};
const SHORTCUT_LABELS: Record<ShortcutId, string> = {
  ofx: 'OFX', despensa: 'Despensa', relatorios: 'Relatórios', mensagens: 'Mensagens',
};

interface CardInvoiceSummary {
  cardId: string;
  cardName: string;
  bankCode: string | null;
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
  const services = useServices(); // sem useFocusEffect dobrado só para pegar services
  // Atalho ligado/desligado em Ajustes recarrega SÓ a Início (deps abaixo),
  // sem o bump global que recarregava todas as telas montadas.
  const homePrefsVersion = useAppStore((s) => s.homePrefsVersion);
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
  const [showRelatorios, setShowRelatorios] = React.useState(true);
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
  // v201.1 — contas/cartões/investimentos encontrados sem decisão
  // (nem vinculados, nem "não quero vincular"): somam na bolinha.
  const [undecidedCount, setUndecidedCount] = React.useState(0);
  // Mensagens sem classificar (status NEW, esperando decisão) para a bolinha
  // do atalho Mensagens; zero = sem bolinha.
  const [msgCount, setMsgCount] = React.useState(0);
  // Olho do hero (esboço): mostra/oculta o saldo geral e o previsto.
  // v201.1: começa escondido — o usuário toca no olho para mostrar.
  const [showBalance, setShowBalance] = React.useState(false);
  // Atalhos reduzidos a bolinha no verde (aprovado 2026-12-24): a grade
  // nao ocupa mais a pagina; tocar na bolinha abre.
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const [shortcutsHeld, setShortcutsHeld] = React.useState(false);
  // Cartoes aglutinados (aprovado 2026-12-24): grupo com selo da
  // quantidade e total a pagar; tocar expande quais sao os cartoes.
  const [cardsOpen, setCardsOpen] = React.useState(false);
  // Arrastando/tocando no baralho de cartoes, o recolhimento espera
  // soltar, igual aos atalhos: nao fecha no meio da troca de carta.
  const [cardsHeld, setCardsHeld] = React.useState(false);
  // Todos recolhem sozinhos em 2,5s (pedido 2026-12-24; era 1,5s e ele
  // achou rapido demais no aparelho; 3s ele achou dobrar demais):
  // atalhos, Conta Corrente, Poupanca, Cartoes e as fechinhas internas (reserva/meta) — espaco nobre so com
  // o que ele quer na hora. Um timer so: qualquer abrir/fechar rearma a
  // contagem; segurando/arrastando um atalho, o recolhimento espera
  // soltar e so entao conta de novo.
  React.useEffect(() => {
    const anyOpen = shortcutsOpen || cardsOpen || Object.values(accountOpen).some(Boolean);
    if (!anyOpen || shortcutsHeld || cardsHeld) return;
    const timer = setTimeout(() => {
      setShortcutsOpen(false);
      setCardsOpen(false);
      setAccountOpen((cur) => (Object.values(cur).some(Boolean) ? {} : cur));
    }, 2500);
    return () => clearTimeout(timer);
  }, [shortcutsOpen, shortcutsHeld, cardsOpen, cardsHeld, accountOpen]);

  // v173 — sincronização automática (syncAll unificado da v170), em segundo
  // plano: atualiza o saldo guardado dos investimentos e conta os pendentes.
  // Sem internet ou com erro, fica com os últimos valores, sem aviso.
  // Bolinhas sem trabalho dobrado: sincronização automática e
  // refresh da bolinha não rodam juntos (os dois buscavam a revisão
  // e contavam os sem-decisão); refresh simultâneo coalesce num só.
  const autoSyncRef = React.useRef<Promise<boolean> | null>(null);
  const badgeRefreshRef = React.useRef<Promise<void> | null>(null);
  const runAutoSync = React.useCallback((svc: Services): Promise<boolean> => {
    if (autoSyncRef.current) return autoSyncRef.current;
    const run = (async (): Promise<boolean> => {
    try {
      const cats = await svc.form.loadCategories();
      const dateTo = todaySP();
      // Sem force: dentro do TTL de 5 min (mesmo fechando/reabrindo) vale a
      // revisão guardada — bolinha e saldo de investimento saem dela/vínculos.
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
      setUndecidedCount(await svc.pluggy.countUndecided().catch(() => 0));
      return true;
    } catch {
      // v173 — sem internet ou com erro: abre normal com os últimos valores.
      return false;
    }
    })();
    autoSyncRef.current = run;
    void run.finally(() => {
      if (autoSyncRef.current === run) autoSyncRef.current = null;
    });
    return run;
  }, []);

  // v173 — atualiza só a contagem da bolinha, sem refazer a sincronização
  // completa (a Revisão já sincronizou ao abrir); sem internet ou com erro,
  // a bolinha fica com o último valor.
  const refreshPendingCount = React.useCallback((svc: Services, versionAtStart?: number): Promise<void> => {
    if (badgeRefreshRef.current) return badgeRefreshRef.current;
    const run = (async () => {
      // Sincronização automática em andamento já conta as bolinhas
      // com dado mais novo: esperar ela em vez de buscar de novo.
      if (autoSyncRef.current && await autoSyncRef.current) return;
      try {
        const cats = await svc.form.loadCategories();
        const dateTo = todaySP();
        const review = await svc.pluggy.fetchReview(addDays(dateTo, -30), dateTo, cats);
        const undecided = await svc.pluggy.countUndecided().catch(() => 0);
        // Rodada 6: escrita durante a conferência invalida esta contagem —
        // pintar por cima do número novo, nunca; o próximo foco fura o
        // prazo (dataVersion mudou) e conta de novo.
        if (versionAtStart != null && useAppStore.getState().dataVersion !== versionAtStart) return;
        setPendingCount(countPending(review.items));
        setUndecidedCount(undecided);
      } catch {
        // v173 — sem internet ou com erro: mantém a última contagem.
      }
    })();
    badgeRefreshRef.current = run;
    void run.finally(() => {
      if (badgeRefreshRef.current === run) badgeRefreshRef.current = null;
    });
    return run;
  }, []);
  // v48 #2 — totais memoizados: recalcula só quando accounts/cards mudam, não a cada setState
  const totalCardsDue = React.useMemo(() => cardsSummary.reduce((s, c) => s + (c.dueCents || 0), 0), [cardsSummary]);
  // v181 — poupanças aglutinadas numa linha só na Início: as demais contas
  // continuam uma linha por conta; o total da poupança é a soma das poupanças.
  const savingsAccounts = React.useMemo(() => accounts.filter((a) => a.type === 'SAVINGS'), [accounts]);
  // Conta Corrente agrupada igual a Poupanca (aprovado 2026-12-24): uma
  // linha "Conta Corrente" com selo da quantidade; apertando, abre o
  // saldo de cada conta vinculada. As demais (ex.: dinheiro) seguem
  // uma linha por conta.
  const checkingAccounts = React.useMemo(() => accounts.filter((a) => a.type === 'CHECKING'), [accounts]);
  const otherAccounts = React.useMemo(() => accounts.filter((a) => a.type !== 'SAVINGS' && a.type !== 'CHECKING'), [accounts]);
  const savingsTotal = React.useMemo(() => savingsAccounts.reduce((s, a) => s + a.balanceCents, 0), [savingsAccounts]);
  const checkingTotal = React.useMemo(() => checkingAccounts.reduce((s, a) => s + a.balanceCents, 0), [checkingAccounts]);

  useDataEffect(async (svc) => {
    const [list, cards, oFlag, dFlag, mFlag, rFlag, sbFlag, ordemRaw, reservasMap, invBalances, msgPending] = await Promise.all([
      svc.balance.listAccountBalances(),
      svc.invoices.listCardsWithCurrentInvoice(),
      svc.settings.getBool(SETTING_KEYS.ofxNaHome, false),
      svc.settings.getBool(SETTING_KEYS.despensaNaHome, false),
      svc.settings.getBool(SETTING_KEYS.mensagensNaHome, false),
      svc.settings.getBool(SETTING_KEYS.relatoriosNaHome, true),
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
    setShowRelatorios(rFlag);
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
  }, [homePrefsVersion]);

  // Bolinhas (sincronizar + Mensagens) atualizam quando a Visão Geral ganha
  // foco. O useDataEffect pula a carga quando dataVersion não mudou, então
  // voltar para a tela não atualizava as contagens e a bolinha ficava em
  // branco mesmo com pendência.
  // Rodada 6 (2026-12-25) — quieta no foco: dentro do prazo de 5 min, sem
  // escrita e no mesmo dia, voltar não faz trabalho nenhum (a bolinha pode
  // atrasar até o prazo — decisão do plano autorizado). Escrita ou virada
  // de dia fura o prazo na hora, então número velho depois de gravar não
  // acontece. A ingestão das notificações vai em lote (ingestNew, igual à
  // tela Mensagens) e DENTRO da fila de cargas, serializada com as cargas
  // das telas na mesma conexão; a contagem lê depois dela, na mesma fila.
  // v201 — guarda de corrida: só a leitura mais recente escreve no estado,
  // senão uma leitura velha sobrescreve a nova e a bolinha some mesmo com
  // mensagem pendente. Rodada 6 soma: se houve escrita no meio, esta
  // contagem nem pinta (a carga da escrita já contou / o próximo foco
  // fura o prazo e conta de novo).
  const badgeRefreshRun = React.useRef(0);
  useFocusEffect(
    React.useCallback(() => {
      const now = Date.now();
      const version = useAppStore.getState().dataVersion;
      const day = todaySP();
      if (!homeFocusGate.tryAcquire(now, version, day)) return;
      // refreshPendingCount já conta pendentes + sem-decisão:
      // a chamada solta de countUndecided daqui dobrava a leitura.
      void refreshPendingCount(services, version);
      const run = ++badgeRefreshRun.current;
      // v201 — a bolinha do Mensagens tem que mostrar quantas mensagens
      // ele ainda não resolveu, mesmo antes de abrir a tela: importa
      // primeiro as notificações capturadas com valor (ex.: Pix recebido)
      // para a lista, igual ao auto-import da tela Mensagens; sem valor
      // (promo) não entra. O dedupe do ingestNew evita duplicar.
      void enqueueLoad(async () => {
        try {
          const caps = getCapturedBankNotifications();
          await services.bankMessages.ingestNew(
            caps.filter((c) => c?.body).map((c) => ({
              sender: c.appName ?? c.appPackage,
              body: c.body,
              receivedAt: c.postTime ? new Date(c.postTime).toISOString() : undefined,
              title: c.title,
            }))
          );
        } catch {
          // sem captura ou erro na ingestão: segue só com a contagem.
        }
        try {
          const n = await services.bankMessages.countPending();
          if (
            badgeRefreshRun.current === run &&
            useAppStore.getState().dataVersion === version
          ) {
            setMsgCount(n);
          }
        } catch {
          // Contagem falhou: solta o prazo para o próximo foco tentar,
          // em vez de ficar 5 min com a bolinha velha.
          homeFocusGate.release(now, version, day);
        }
      }, 'inicio-bolinhas');
    }, [services, refreshPendingCount])
  );

  // v68: "AÇÕES RÁPIDAS" só é formada se estiver alguma opção ativada —
  // se nenhuma estiver, a seção INTEIRA some.
  // v88 (MELHORIA): a tela inicial mostra SÓ TRÊS atalhos — OFX, Despensa e
  // Notificações do banco. Orçamento, Poupança e Programação de Compra
  // continuam nos cards do FLUXO (ligados nos toggles de Ajustes), mas saem
  // da tela inicial.
  const anyQuickAction = showOfx || showDespensa || showMensagens || showRelatorios;
  // Atalhos do esboço — numa linha só, dentro de um cartão branco, logo
  // abaixo do hero; "Sincronizar banco" foi para o botão do hero.
  // Orçamento saiu da fileira a pedido de Tiago (2026-12-08): a fileira
  // é só OFX, Despensa e Mensagens (regra v88). A ordem é a que o usuário
  // definiu arrastando (shortcutOrder); atalho desligado não ocupa lugar.
  const visibleShortcuts = React.useMemo(() => {
    const isOn = (id: ShortcutId) => (id === 'ofx' ? showOfx : id === 'despensa' ? showDespensa : id === 'relatorios' ? showRelatorios : showMensagens);
    return shortcutOrder.filter(isOn).map((id) => ({
      id,
      icon: SHORTCUT_ICONS[id],
      label: SHORTCUT_LABELS[id],
      onPress: SHORTCUT_PRESS[id],
      // Bolinha de sem classificar (mesmo estilo da do sincronizar).
      badge: id === 'mensagens' ? msgCount : undefined,
    }));
  }, [shortcutOrder, showOfx, showDespensa, showMensagens, showRelatorios, msgCount]);

  // Nova ordem vinda do arrastar: os desligados ficam no fim, na ordem
  // anterior — quando religar, voltam ao fim da fileira.
  const commitShortcutOrder = React.useCallback((nextVisible: ShortcutId[]) => {
    const next = [...nextVisible, ...shortcutOrder.filter((id) => !nextVisible.includes(id))];
    setShortcutOrder(next);
    void services.settings.set(SETTING_KEYS.atalhosOrdem, next.join(',')).catch(() => undefined);
  }, [services, shortcutOrder]);

  const toggleAccountOpen = React.useCallback((key: string) => {
    setAccountOpen((cur) => ({ ...cur, [key]: !cur[key] }));
  }, []);
  // Grupos Conta Corrente x Poupanca: abrir um fecha o outro (video
  // aprovado 2026-12-24), sem mexer nas fechinhas internas (reserva).
  const toggleGroupOpen = React.useCallback((key: 'checking' | 'savings') => {
    setAccountOpen((cur) => ({
      ...cur,
      checking: key === 'checking' ? !cur.checking : false,
      savings: key === 'savings' ? !cur.savings : false,
    }));
  }, []);
  const openInvoice = React.useCallback((cardId: string) => {
    router.push(`/cartoes/${cardId}/fatura/${todaySP().slice(0, 7)}`);
  }, []);
  const toggleShortcuts = React.useCallback(() => setShortcutsOpen((v) => !v), []);
  const toggleCards = React.useCallback(() => setCardsOpen((v) => !v), []);

  // Hero no formato do esboço: título + botão de sincronizar com a bolinha
  // dos pendentes, "Saldo Geral" com olho e valor grande.
  const hero = (
    <View className="gap-1">
      <View className="flex-row items-center justify-between">
        <Text className="text-2xl font-bold text-white">Visão Geral</Text>
        <View className="flex-row items-center gap-2.5">
          {anyQuickAction && !loading ? (
            <ShortcutsBubble
              count={visibleShortcuts.length}
              open={shortcutsOpen}
              onPress={toggleShortcuts}
            />
          ) : null}
          {showSincronizarBanco ? (
            <View className="relative">
              <HeaderAction onPress={() => router.push('/pluggy-revisao')} accessibilityLabel="Sincronizar banco">
                <Ionicons name="refresh" size={22} color="#ffffff" />
              </HeaderAction>
              {/* v173 — bolinha vermelha com o nº de pendentes (só quando há algum). */}
              {pendingCount + undecidedCount > 0 ? (
                <View className="absolute -top-1.5 -right-1.5 bg-expense rounded-full min-w-[20px] h-5 px-1 items-center justify-center">
                  <Text className="text-white text-xs font-bold">{pendingCount + undecidedCount > 99 ? '99+' : String(pendingCount + undecidedCount)}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
      <View className="flex-row items-center gap-2 mt-2">
        <Text className="text-sm font-semibold text-brand-200">Saldo Geral</Text>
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
        <RollingAmount cents={general} active={showBalance} onDark display />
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
      {/* Atalhos na bolinha do verde (aprovado 2026-12-24): fechados,
          ocupam zero na pagina; abertos, a grade atual volta inteira
          logo abaixo do hero, com arrastar para reordenar igual. */}
      {anyQuickAction ? (
        <Collapsible open={shortcutsOpen} gap={12}>
          <ShortcutsRow items={visibleShortcuts} onReorder={commitShortcutOrder} onHoldChange={setShortcutsHeld} />
        </Collapsible>
      ) : null}

      <SectionTitle large>Contas</SectionTitle>
      {accounts.length === 0 ? (
        <EmptyState icon={ICONS.contas} title="Nenhuma conta" hint="Toque em Cadastro (rodapé) › Contas para criar a primeira." />
      ) : (
        <ListGroup>
          {checkingAccounts.length > 0 ? (
            <CheckingAccountsRow
              accounts={checkingAccounts}
              totalCents={checkingTotal}
              last={otherAccounts.length === 0 && savingsAccounts.length === 0}
              open={!!accountOpen.checking}
              showBalance={showBalance}
              reservas={reservas}
              accountOpen={accountOpen}
              onToggleGroup={toggleGroupOpen}
              onToggle={toggleAccountOpen}
            />
          ) : null}
          {otherAccounts.map((acc, i) => (
            <AccountRow
              key={acc.accountId}
              acc={acc}
              last={savingsAccounts.length === 0 && i === otherAccounts.length - 1}
              showBalance={showBalance}
              reserva={reservas[acc.accountId]}
              reservaOpen={!!accountOpen[acc.accountId]}
              metaOpen={!!accountOpen[`meta:${acc.accountId}`]}
              onToggle={toggleAccountOpen}
            />
          ))}
          {/* v181: POUPANÇA aglutinada — uma linha com o total das poupanças;
              a setinha abre uma linha por poupança, com Meta + barrinha
              (se tiver meta) e Depósito/Juros (se vinculada). Com 1 poupança,
              o total é o dela. Sem poupança, a linha não aparece. */}
          {savingsAccounts.length > 0 ? (
            <SavingsAccountsRow
              accounts={savingsAccounts}
              totalCents={savingsTotal}
              open={!!accountOpen.savings}
              showBalance={showBalance}
              reservas={reservas}
              accountOpen={accountOpen}
              invDetails={invDetails}
              onToggleGroup={toggleGroupOpen}
              onToggle={toggleAccountOpen}
            />
          ) : null}
        </ListGroup>
      )}

      {/* Cartoes aglutinados (aprovado 2026-12-24): grupo igual as
          contas — selo com a quantidade, total a pagar da fatura do
          mes; tocar expande quais sao os cartoes, cada um na cor do
          seu banco, e tocar num cartao abre a fatura dele. Sem
          flechinha e sem titulo de secao repetindo o nome do grupo. */}
      {cardsSummary.length === 0 ? (
        <EmptyState icon={ICONS.cartoes} title="Nenhum cartão de crédito" hint="Toque em Cadastro (rodapé) › Cartões de Crédito para cadastrar o primeiro." />
      ) : (
        <CardsGroup
          cards={cardsSummary}
          totalDueCents={totalCardsDue}
          open={cardsOpen}
          showBalance={showBalance}
          onToggle={toggleCards}
          onOpenInvoice={openInvoice}
          onHoldChange={setCardsHeld}
        />
      )}

        </>
      )}
    </Screen>
  );
}

/** Bolinha dos atalhos no verde do hero (aprovado 2026-12-24): grade
 *  de 4 quadradinhos desenhada com Views (a fonte subset nao tem o
 *  glifo) e selo ambar com quantos atalhos estao ativos. Aberta, a
 *  bolinha acende branca com a grade verde-escura — o sinal de aberto. */
const ShortcutsBubble = React.memo(function ShortcutsBubble({ count, open, onPress }: {
  count: number;
  open: boolean;
  onPress: () => void;
}) {
  const square = open ? '#065f46' : '#ffffff';
  return (
    <View className="relative">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={open ? 'Recolher atalhos' : `Abrir atalhos (${count} ativos)`}
        hitSlop={8}
        className={`min-w-[44px] min-h-[44px] rounded-full items-center justify-center active:opacity-70 ${open ? 'bg-white' : 'bg-white/15'}`}
      >
        <View className="flex-row flex-wrap" style={{ width: 19, gap: 3 }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={{ width: 8, height: 8, borderRadius: 2.5, backgroundColor: square }} />
          ))}
        </View>
      </Pressable>
      <View
        className="absolute items-center justify-center rounded-full"
        style={{ right: -3, bottom: -3, minWidth: 20, height: 20, paddingHorizontal: 4, backgroundColor: '#f59e0b', borderWidth: 2.5, borderColor: '#064e3b' }}
        pointerEvents="none"
      >
        <Text className="text-white font-extrabold" style={{ fontSize: 11, lineHeight: 13 }}>{count}</Text>
      </View>
    </View>
  );
});

/** Abrir/recolher devagarzinho (pedido 2026-12-24: "recolhendo muito
 *  abruptamente, tinha que ser mais devagarzinho"): a altura desliza
 *  nos dois sentidos. A primeira versao animava a altura pelo driver
 *  JS do Animated e no aparelho continuou saltando (2026-12-24:
 *  "nao esta funcionando porcaria nenhuma") — agora quem anima e o
 *  Reanimated na thread nativa, a mesma peca do scroller fininho que
 *  ele ja confirmou no dedo: um progresso 0..1, altura derivada da
 *  medida do conteudo, opacidade e subida curta junto (abrir 450ms,
 *  recolher 550ms, easing macio), desmontando so no fim do
 *  recolhimento. `gap` compensa o respiro do pai para nao sobrar
 *  salto quando desmonta. Conteudo que muda de altura ja aberto
 *  (fechinha interna abrindo) e acompanhado sozinho, porque a altura
 *  deriva da medida; recolhendo, a medida guardada fica a do aberto
 *  para reabrir nao cortar conteudo.
 *  Correcao 2026-12-24 ("nao esta expandindo nada"): o conteudo era
 *  medido dentro do container ja com altura zero e recortado — a
 *  medida nao chegava, a altura ficava zero e nenhum grupo abria.
 *  Agora o conteudo mora absoluto (mede a altura natural, independente
 *  do recorte) e a abertura comeca sem esperar a medida: a altura e
 *  progresso x medida, entao acompanha assim que a medida chega. */
function Collapsible({ open, gap = 0, children }: {
  open: boolean;
  gap?: number;
  children: React.ReactNode;
}) {
  const [rendered, setRendered] = React.useState(open);
  const progress = useSharedValue(0);
  const measured = useSharedValue(0);

  const animateTo = React.useCallback((toOpen: boolean) => {
    progress.value = withTiming(
      toOpen ? 1 : 0,
      { duration: toOpen ? 450 : 550, easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic) },
      (finished) => {
        if (finished && !toOpen) runOnJS(setRendered)(false);
      }
    );
  }, [progress]);

  React.useEffect(() => {
    if (open) {
      setRendered(true);
      // Comeca ja, sem esperar a medida: altura = progresso x medida,
      // entao quando a medida chega (primeira abertura) o deslize ja
      // esta andando e a altura acompanha. Reabrir no meio do
      // recolhimento desliza de onde esta.
      animateTo(true);
    } else if (rendered) {
      animateTo(false);
    }
    // rendered fora das deps: so interessa a virada do open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, animateTo]);

  const style = useAnimatedStyle(() => ({
    height: progress.value * measured.value,
    opacity: progress.value,
    marginBottom: -gap * (1 - progress.value),
    transform: [{ translateY: -6 * (1 - progress.value) }],
  }));

  if (!rendered) return null;
  return (
    <Reanimated.View
      pointerEvents={open ? 'auto' : 'none'}
      style={[{ overflow: 'hidden' }, style]}
    >
      <View
        // Absoluto: mede a altura natural do conteudo sem depender da
        // altura (zero, no comeco) do container recortado.
        style={{ position: 'absolute', top: 0, left: 0, right: 0 }}
        onLayout={(e) => {
          // Recolhendo, a medida guardada fica a do conteudo aberto:
          // a fechinha interna encolhendo junto nao pode encolher a
          // referencia, senao reabrir cortava o conteudo.
          if (!open) return;
          const h = e.nativeEvent.layout.height;
          if (h <= 0) return;
          measured.value = h;
        }}
      >
        {children}
      </View>
    </Reanimated.View>
  );
}

/** Cor do icone diz se soma no Saldo Geral (aprovado 2026-12-25,
 *  print1 cinza bem apagado): verde vivo entra, cinza bem apagado
 *  nao entra — sem check nem circulo cortado, cor fala mais que
 *  simbolo. Grupo com parte dentro: quadradinho meio a meio.
 *  O texto fica so no rotulo de acessibilidade. */
type SaldoState = 'in' | 'out' | 'part';
const SALDO_STATE_LABEL: Record<SaldoState, string> = {
  in: 'entra no Saldo Geral',
  out: 'fora do Saldo Geral',
  part: 'parte no Saldo Geral',
};
function saldoStateOf(accounts: AccountBalance[]): SaldoState {
  const included = accounts.filter((a) => a.includeInGeneral).length;
  return included === accounts.length ? 'in' : included === 0 ? 'out' : 'part';
}
const SALDO_TILE_BG: Record<SaldoState, string> = {
  in: '#c9f2dc', out: '#eef1f4', part: '#eef1f4',
};
const SALDO_ICON_COLOR: Record<SaldoState, string> = {
  in: '#047857', out: '#a8b3bf', part: '#047857',
};
function SaldoTile({ state, children }: { state: SaldoState; children: React.ReactNode }) {
  return (
    <View
      accessibilityLabel={SALDO_STATE_LABEL[state]}
      className="items-center justify-center rounded-2xl overflow-hidden shrink-0"
      style={{ width: 48, height: 48, backgroundColor: SALDO_TILE_BG[state] }}
    >
      {state === 'part' ? (
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '50%', backgroundColor: '#c9f2dc' }} />
      ) : null}
      {children}
    </View>
  );
}

/** Selo da quantidade grudado embaixo do icone do grupo. */
function CountBadge({ count }: { count: number }) {
  return (
    <View
      className="absolute items-center justify-center rounded-full bg-emerald-800"
      style={{ right: -3, bottom: -3, width: 20, height: 20, borderWidth: 2.5, borderColor: '#fff' }}
    >
      <Text className="text-white font-extrabold" style={{ fontSize: 11, lineHeight: 13 }}>{count}</Text>
    </View>
  );
}

/** Cartoes de Credito aglutinados (aprovado 2026-12-24): mesma peca
 *  das contas — icone com selo da quantidade, total a pagar da fatura
 *  do mes a direita; tocar no cabecalho expande o baralho de cartas
 *  (leque carteado slim de 2026-12-28, girando com o dedo) e tocar
 *  de novo recolhe. */
const CardsGroup = React.memo(function CardsGroup({
  cards, totalDueCents, open, showBalance, onToggle, onOpenInvoice, onHoldChange,
}: {
  cards: CardInvoiceSummary[];
  totalDueCents: number;
  open: boolean;
  showBalance: boolean;
  onToggle: () => void;
  onOpenInvoice: (cardId: string) => void;
  onHoldChange: (held: boolean) => void;
}) {
  return (
    <ListGroup>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} cartões de crédito`}
        className="flex-row items-center gap-3 px-4 py-3 min-h-[56px] active:opacity-70"
      >
        <View className="relative shrink-0">
          {/* Cinza: "A pagar" nao soma no Saldo Geral (print aprovado). */}
          <SaldoTile state="out">
            <MaterialCommunityIcons name="credit-card-outline" size={24} color={SALDO_ICON_COLOR.out} />
          </SaldoTile>
          <CountBadge count={cards.length} />
        </View>
        <View className="flex-1 min-w-0">
          <Text className="font-semibold text-slate-600 text-base" numberOfLines={1}>Cartões de Crédito</Text>
        </View>
        <View className="items-end shrink-0">
          <Text className="text-xs text-slate-400 font-semibold">A pagar</Text>
          {showBalance ? (
            <RollingAmount cents={totalDueCents} active={showBalance} muted className="text-base shrink-0" />
          ) : (
            <Text className="text-base shrink-0 font-bold text-slate-400">R$ ••••••</Text>
          )}
        </View>
      </Pressable>
      <Collapsible open={open}>
          <View className="px-3.5 pb-3.5">
            <View className="border-t border-dashed" style={{ borderColor: '#d7e3dc', marginBottom: 14 }} />
            <CreditCardDeck
              cards={cards}
              showBalance={showBalance}
              onOpenInvoice={onOpenInvoice}
              onHoldChange={onHoldChange}
            />
          </View>
      </Collapsible>
    </ListGroup>
  );
});

/** Linha de conta memoizada: abrir uma fechinha/olho/bolinha não
 *  repinta as outras contas (avatar/valor nascem aqui dentro). */
const AccountRow = React.memo(function AccountRow({
  acc, last, showBalance, reserva, reservaOpen, metaOpen, onToggle,
}: {
  acc: AccountBalance;
  last: boolean;
  showBalance: boolean;
  reserva?: ReservaAccountInfo;
  reservaOpen: boolean;
  metaOpen: boolean;
  onToggle: (key: string) => void;
}) {
  return (
    <ListRow
      last={last}
      avatar={(
        <SaldoTile state={acc.includeInGeneral ? 'in' : 'out'}>
          <MaterialCommunityIcons name="bank" size={24} color={SALDO_ICON_COLOR[acc.includeInGeneral ? 'in' : 'out']} />
        </SaldoTile>
      )}
      title={acc.name}
      dimmed={!acc.includeInGeneral}
      value={showBalance ? <RollingAmount cents={acc.balanceCents} active={showBalance} muted={!acc.includeInGeneral} className="text-base shrink-0" /> : <Text className={`text-base shrink-0 font-bold ${acc.includeInGeneral ? '' : 'text-slate-400'}`}>R$ ••••••</Text>}
    >
      {reserva ? (
        <ReservaChevron
          accName={acc.name}
          accBalance={acc.balanceCents}
          info={reserva}
          hidden={!showBalance}
          open={reservaOpen}
          toggleKey={acc.accountId}
          onToggle={onToggle}
        />
      ) : null}
      {acc.type === 'SAVINGS' && acc.targetCents != null && acc.targetCents > 0 ? (
        <MetaChevron
          accName={acc.name}
          accBalance={acc.balanceCents}
          targetCents={acc.targetCents}
          hidden={!showBalance}
          open={metaOpen}
          toggleKey={`meta:${acc.accountId}`}
          onToggle={onToggle}
        />
      ) : null}
    </ListRow>
  );
});

/** Banco da conta para o logo sutil da linha expandida (print aprovado
 *  2026-12-24): o logo já diz o banco, o nome escrito era redundância.
 *  Sem logo original (outro banco/sem banco), volta null e o nome fica. */
function accountLogoCode(acc: AccountBalance): string | null {
  const code = acc.bankCode ?? bankByName(acc.name)?.code ?? null;
  return hasBankLogo(code) ? code : null;
}

/** Conta Corrente agrupada memoizada (aprovado 2026-12-24): mesma peca
 *  da Poupanca — selo com a quantidade de contas vinculadas grudado no
 *  icone; apertando, abre o saldo de cada conta. Abrir fecha a Poupanca
 *  e vice-versa (toggleGroupOpen). */
const CheckingAccountsRow = React.memo(function CheckingAccountsRow({
  accounts, totalCents, last, open, showBalance, reservas, accountOpen, onToggleGroup, onToggle,
}: {
  accounts: AccountBalance[];
  totalCents: number;
  last: boolean;
  open: boolean;
  showBalance: boolean;
  reservas: Record<string, ReservaAccountInfo>;
  accountOpen: Record<string, boolean>;
  onToggleGroup: (key: 'checking' | 'savings') => void;
  onToggle: (key: string) => void;
}) {
  const handlePress = React.useCallback(() => onToggleGroup('checking'), [onToggleGroup]);
  const state = saldoStateOf(accounts);
  return (
    <ListRow
      last={last}
      avatar={(
        <View className="relative shrink-0">
          <SaldoTile state={state}>
            <MaterialCommunityIcons name="bank" size={24} color={SALDO_ICON_COLOR[state]} />
          </SaldoTile>
          <CountBadge count={accounts.length} />
        </View>
      )}
      title="Conta Corrente"
      dimmed={state === 'out'}
      value={showBalance ? <RollingAmount cents={totalCents} active={showBalance} muted={state === 'out'} className="text-base shrink-0" /> : <Text className={`text-base shrink-0 font-bold ${state === 'out' ? 'text-slate-400' : ''}`}>R$ ••••••</Text>}
      onPress={handlePress}
      accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} contas correntes, ${SALDO_STATE_LABEL[state]}`}
    >
      <Collapsible open={open}>
        {/* Print aprovado 2026-12-24 23:41: logo comeca no inicio da
            linha expandida, alinhado abaixo do icone da casinha (16 =
            px-4 da linha principal), nao indentado sob o titulo (76). */}
        <View className="pb-1" style={{ marginLeft: 16, marginRight: 16 }}>
          {accounts.map((acc) => (
            <View key={acc.accountId} className="border-t border-dashed pt-3 pb-3" style={{ borderColor: '#d7e3dc' }}>
              <View className="flex-row justify-between items-center gap-2">
                <View className="flex-1 min-w-0 flex-row items-center gap-2">
                  {accountLogoCode(acc) ? (
                    <View style={{ opacity: acc.includeInGeneral ? 1 : 0.45 }}>
                      <BankLogo code={accountLogoCode(acc)} width={50} soft />
                    </View>
                  ) : (
                    <Text className={`font-bold shrink ${acc.includeInGeneral ? 'text-slate-900' : 'text-slate-600'}`} style={{ fontSize: 14.5 }} numberOfLines={1}>{acc.name}</Text>
                  )}
                </View>
                <Text className={`font-extrabold shrink-0 ${!acc.includeInGeneral ? 'text-slate-400' : acc.balanceCents < 0 ? 'text-rose-600' : 'text-slate-900'}`} style={{ fontSize: 14 }}>
                  {showBalance ? formatBRL(acc.balanceCents) : 'R$ ••••••'}
                </Text>
              </View>
              {reservas[acc.accountId] ? (
                <ReservaChevron
                  accName={acc.name}
                  accBalance={acc.balanceCents}
                  info={reservas[acc.accountId]}
                  hidden={!showBalance}
                  open={!!accountOpen[acc.accountId]}
                  toggleKey={acc.accountId}
                  onToggle={onToggle}
                />
              ) : null}
            </View>
          ))}
        </View>
      </Collapsible>
    </ListRow>
  );
});

/** Poupança aglutinada memoizada; cada poupança é linha própria
 *  memoizada — abrir a reserva de uma não repinta as outras. */
const SavingsAccountsRow = React.memo(function SavingsAccountsRow({
  accounts, totalCents, open, showBalance, reservas, accountOpen, invDetails, onToggleGroup, onToggle,
}: {
  accounts: AccountBalance[];
  totalCents: number;
  open: boolean;
  showBalance: boolean;
  reservas: Record<string, ReservaAccountInfo>;
  accountOpen: Record<string, boolean>;
  invDetails: Record<string, { investedCents: number | null; profitCents: number | null }>;
  onToggleGroup: (key: 'checking' | 'savings') => void;
  onToggle: (key: string) => void;
}) {
  const handlePress = React.useCallback(() => onToggleGroup('savings'), [onToggleGroup]);
  const state = saldoStateOf(accounts);
  return (
    <ListRow
      last
      avatar={(
        <View className="relative shrink-0">
          <SaldoTile state={state}>
            <MaterialCommunityIcons name="piggy-bank-outline" size={26} color={SALDO_ICON_COLOR[state]} />
          </SaldoTile>
          {/* Modelo 2 aprovado (2026-12-24): selo com a quantidade de
              contas vinculadas grudado no porquinho, no lugar da
              flechinha solta e do "1 poupança" do subtítulo. */}
          <CountBadge count={accounts.length} />
        </View>
      )}
      title="Poupança"
      dimmed={state === 'out'}
      value={showBalance ? <RollingAmount cents={totalCents} active={showBalance} muted={state === 'out'} className="text-base shrink-0" /> : <Text className={`text-base shrink-0 font-bold ${state === 'out' ? 'text-slate-400' : ''}`}>R$ ••••••</Text>}
      onPress={handlePress}
      accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} poupanças, ${SALDO_STATE_LABEL[state]}`}
    >
      <Collapsible open={open}>
        {/* Print aprovado 2026-12-24 23:41: logo comeca alinhado abaixo
            do porquinho (16), nao indentado sob o titulo (76). */}
        <View className="pb-1" style={{ marginLeft: 16, marginRight: 16 }}>
          {accounts.map((acc) => {
            const det = invDetails[acc.accountId];
            const investedCents = det?.investedCents ?? null;
            const profitCents = det?.profitCents ?? (investedCents != null ? acc.balanceCents - investedCents : null);
            return (
              <SavingsAccountRow
                key={acc.accountId}
                acc={acc}
                showBalance={showBalance}
                investedCents={investedCents}
                profitCents={profitCents}
                reserva={reservas[acc.accountId]}
                reservaOpen={!!accountOpen[acc.accountId]}
                onToggle={onToggle}
              />
            );
          })}
        </View>
      </Collapsible>
    </ListRow>
  );
});

const SavingsAccountRow = React.memo(function SavingsAccountRow({
  acc, showBalance, investedCents, profitCents, reserva, reservaOpen, onToggle,
}: {
  acc: AccountBalance;
  showBalance: boolean;
  investedCents: number | null;
  profitCents: number | null;
  reserva?: ReservaAccountInfo;
  reservaOpen: boolean;
  onToggle: (key: string) => void;
}) {
  // Modelo 2 aprovado (2026-12-24): expandido sintetizado — nome e saldo
  // da conta, barrinha e meta com % e quanto falta, tudo de uma vez, sem
  // uma segunda flechinha para abrir a meta.
  const targetCents = acc.targetCents != null && acc.targetCents > 0 ? acc.targetCents : null;
  const pct = targetCents != null ? Math.round((acc.balanceCents / targetCents) * 100) : 0;
  const faltaCents = targetCents != null ? targetCents - acc.balanceCents : 0;
  const logoCode = accountLogoCode(acc);
  return (
    <View className="border-t border-dashed pt-3 pb-3" style={{ borderColor: '#d7e3dc' }}>
      <View className="flex-row justify-between items-center gap-2">
        <View className="flex-1 min-w-0 flex-row items-center gap-2">
          {logoCode ? (
            <View style={{ opacity: acc.includeInGeneral ? 1 : 0.45 }}>
              <BankLogo code={logoCode} width={50} soft />
            </View>
          ) : null}
          {/* Print aprovado 2026-12-24 23:41: nome ao lado do logo — na
              poupança ele é a finalidade da conta (ex.: Caução), não o
              banco repetido. Sem logo, o nome fica como sempre. */}
          <Text className={`font-bold shrink ${acc.includeInGeneral ? 'text-slate-900' : 'text-slate-600'}`} style={{ fontSize: 14.5 }} numberOfLines={1}>{acc.name}</Text>
        </View>
        <Text className={`font-extrabold shrink-0 ${!acc.includeInGeneral ? 'text-slate-400' : acc.balanceCents < 0 ? 'text-rose-600' : 'text-slate-900'}`} style={{ fontSize: 14 }}>
          {showBalance ? formatBRL(acc.balanceCents) : 'R$ ••••••'}
        </Text>
      </View>
      {targetCents != null ? (
        <>
          {showBalance ? (
            <ProgressBar pct={pct} className="mt-2" barClass={pct > 100 ? 'bg-rose-500' : 'bg-emerald-800'} />
          ) : null}
          <View className="flex-row justify-between items-center gap-2 mt-1.5">
            <Text className="text-xs text-slate-500 font-semibold">
              Meta {showBalance ? formatBRL(targetCents) : 'R$ ••••••'}
            </Text>
            {showBalance ? (
              <Text className="text-xs text-slate-500 font-semibold shrink-0">
                <Text className="font-extrabold text-slate-900">{pct}%</Text>
                {faltaCents > 0 ? ` · faltam ${formatBRL(faltaCents)}` : ' · meta batida'}
              </Text>
            ) : null}
          </View>
        </>
      ) : null}
      {/* Uma linha só — "Depósito: R$ X • Rendimento: R$ Y";
          só quando vinculada (lucro guardado ou saldo − depósito). */}
      {investedCents != null || profitCents != null ? (
        <Text className="text-xs text-slate-500 mt-1.5">
          {investedCents != null ? `Depósito: ${showBalance ? formatBRL(investedCents) : 'R$ ••••••'}` : null}
          {investedCents != null && profitCents != null ? ' • ' : null}
          {profitCents != null ? (
            <Text className={profitCents < 0 ? 'text-rose-600' : 'text-slate-500'}>
              {profitCents < 0 ? 'Prejuízo' : 'Rendimento'}: {showBalance ? formatBRL(profitCents) : 'R$ ••••••'}
            </Text>
          ) : null}
        </Text>
      ) : null}
      {reserva ? (
        <ReservaChevron
          accName={acc.name}
          accBalance={acc.balanceCents}
          info={reserva}
          hidden={!showBalance}
          open={reservaOpen}
          toggleKey={acc.accountId}
          onToggle={onToggle}
        />
      ) : null}
    </View>
  );
});

/** Atalhos refeitos do zero (2026-12-10) — sem reanimated e sem
 *  gesture-handler, só PanResponder + Animated do próprio React Native.
 *  Tudo roda na thread do JS, junto com o estado do React, então não há
 *  duas fontes de posição brigando (era essa briga que piscava e empilhava
 *  os atalhos). A lista no React fica FIXA na sessão (layoutOrder); só a
 *  animação move os atalhos. Ao soltar, a ordem lógica é salva; a lista só
 *  reordena de fato na próxima abertura (quando lê a ordem salva). Os
 *  deslocamentos NÃO zeram ao soltar — eles SÃO a posição de cada atalho. */

/** Mola dos atalhos (Animated): vizinho desliza liso para abrir espaço. */
const SHORTCUT_SPRING = { stiffness: 500, damping: 32, mass: 0.5 };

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
 *  ícone (250 ms) e arrastar — ao soltar, encaixa na posição mais próxima.
 *  O toque rápido continua abrindo a tela (o Pressable do atalho cuida do
 *  toque; o arrastar só rouba o gesto depois do segurar + mover na
 *  horizontal, e roubar o gesto cancela o toque, então não abre a tela
 *  depois de arrastar). Ao segurar/arrastar, o atalho ganha sensação de
 *  selecionado (cresce um pouco, quadrado verde mais forte com borda e
 *  sombra, rótulo em negrito) e os vizinhos deslizam com mola para abrir
 *  espaço — cedo, quando o arrastado já andou 30% do lugar, para não
 *  empilhar por cima do vizinho. */
const ShortcutsRow = React.memo(function ShortcutsRow({ items, onReorder, onHoldChange }: {
  items: ShortcutItem[];
  onReorder: (nextVisible: ShortcutId[]) => void;
  /** Segurando/arrastando: o pai pausa o recolhimento automatico. */
  onHoldChange?: (held: boolean) => void;
}) {
  // A ordem da LISTA no React fica fixa na sessão (é a ordem salva quando
  // a tela abriu). Só a animação move os atalhos.
  const [layoutOrder, setLayoutOrder] = React.useState<ShortcutId[]>(() => items.map((it) => it.id));
  // Largura da fileira (a fileira tem px-2 e gap-1; os atalhos são flex-1):
  // os centros dos lugares são calculados dela.
  const [rowWidth, setRowWidth] = React.useState(0);
  // Qual atalho está sendo arrastado agora (estado, para o zIndex pintar
  // o arrastado por cima dos vizinhos no cruzamento).
  const [draggingId, setDraggingId] = React.useState<ShortcutId | null>(null);
  // Atalho segurado/arrastado: sensação de selecionado (cor + tamanho).
  // Nasce no segurar (onLongPress), continua no arrastar e sai ao soltar.
  const [selectedId, setSelectedId] = React.useState<ShortcutId | null>(null);
  // Avisa o pai enquanto segura/arrasta, para a grade nao recolher
  // sozinha no meio do gesto; ao soltar, o pai arma o timer de novo.
  React.useEffect(() => {
    onHoldChange?.(selectedId !== null || draggingId !== null);
  }, [onHoldChange, selectedId, draggingId]);
  React.useEffect(() => () => onHoldChange?.(false), [onHoldChange]);

  // Deslocamento (translateX) de cada atalho — um Animated.Value por id,
  // criado uma vez. É a ÚNICA coisa que posiciona o atalho.
  const offsets = React.useMemo<Record<ShortcutId, Animated.Value>>(() => ({
    ofx: new Animated.Value(0),
    despensa: new Animated.Value(0),
    mensagens: new Animated.Value(0),
    relatorios: new Animated.Value(0),
  }), []);
  // "Levantar" do selecionado (0 = normal, 1 = selecionado): só escala,
  // na thread nativa, sem redesenhar a fileira a cada quadro.
  const lifts = React.useMemo<Record<ShortcutId, Animated.Value>>(() => ({
    ofx: new Animated.Value(0),
    despensa: new Animated.Value(0),
    mensagens: new Animated.Value(0),
    relatorios: new Animated.Value(0),
  }), []);
  const selectedClearTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // Escala do selecionado pré-computada: interpolate novo por atalho
  // a cada desenho da fileira era objeto animado jogado fora.
  const liftScales = React.useMemo<Record<ShortcutId, Animated.AnimatedInterpolation<number>>>(() => ({
    ofx: lifts.ofx.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] }),
    despensa: lifts.despensa.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] }),
    mensagens: lifts.mensagens.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] }),
    relatorios: lifts.relatorios.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] }),
  }), [lifts]);

  // Cresce/encolhe suave quando a seleção muda.
  React.useEffect(() => {
    (Object.keys(lifts) as ShortcutId[]).forEach((id) => {
      Animated.timing(lifts[id], {
        toValue: selectedId === id ? 1 : 0,
        duration: 140,
        useNativeDriver: true,
      }).start();
    });
  }, [lifts, selectedId]);

  React.useEffect(() => () => {
    if (selectedClearTimer.current) clearTimeout(selectedClearTimer.current);
  }, []);
  // Estado do arrastar, tudo em refs — os callbacks do PanResponder leem
  // daqui, então não precisam recriar o responder nem re-renderizar.
  const centersRef = React.useRef<number[]>([]);
  const orderRef = React.useRef<ShortcutId[]>(layoutOrder);
  const homeOfRef = React.useRef<Record<ShortcutId, number>>({ ofx: 0, despensa: 1, mensagens: 2, relatorios: 3 });
  const targetsRef = React.useRef<Record<ShortcutId, number>>({ ofx: 0, despensa: 0, mensagens: 0, relatorios: 0 });
  const draggingRef = React.useRef<ShortcutId | null>(null);
  const fromRef = React.useRef(-1);
  const toRef = React.useRef(-1);
  const startOffsetRef = React.useRef(0);
  const grantDxRef = React.useRef(0);
  const longPressedRef = React.useRef(false);
  // O onReorder mais recente (o do pai muda quando a ordem salva muda);
  // os callbacks do responder leem daqui para não fechar sobre um velho.
  const onReorderRef = React.useRef(onReorder);
  React.useEffect(() => { onReorderRef.current = onReorder; });

  // Centros dos lugares, da largura da fileira.
  React.useEffect(() => {
    const n = items.length;
    if (rowWidth <= 0 || n < 2) {
      centersRef.current = [];
      return;
    }
    const inner = rowWidth - 16;
    const tileW = (inner - 4 * (n - 1)) / n;
    const next: number[] = [];
    for (let i = 0; i < n; i++) next.push(8 + i * (tileW + 4) + tileW / 2);
    centersRef.current = next;
  }, [rowWidth, items.length]);

  // Ordem lógica e lugar de casa seguem a lista (na abertura e quando o
  // conjunto muda). A ordem lógica NÃO é reescrita aqui quando o usuário
  // arrasta — quem muda ela é o gesto, ao soltar.
  React.useEffect(() => {
    orderRef.current = layoutOrder;
    const homes = { ofx: 0, despensa: 0, mensagens: 0, relatorios: 0 } as Record<ShortcutId, number>;
    layoutOrder.forEach((id, i) => { homes[id] = i; });
    homeOfRef.current = homes;
  }, [layoutOrder]);

  // Quando o CONJUNTO de atalhos muda (ligar/desligar em Ajustes), a lista
  // é reconstruída na ordem salva e todo mundo volta ao lugar. A ordem
  // sozinha não reconstrói nada: a lista fica fixa na sessão.
  const setKey = React.useMemo(() => items.map((it) => it.id).sort().join(','), [items]);
  React.useEffect(() => {
    const ids = items.map((it) => it.id);
    if (ids.length === layoutOrder.length && ids.every((id) => layoutOrder.includes(id))) return;
    setLayoutOrder(ids);
    setSelectedId(null);
    (Object.keys(offsets) as ShortcutId[]).forEach((id) => offsets[id].setValue(0));
    (Object.keys(lifts) as ShortcutId[]).forEach((id) => lifts[id].setValue(0));
    targetsRef.current = { ofx: 0, despensa: 0, mensagens: 0, relatorios: 0 };
  }, [setKey]); // intencional: só o conjunto dispara

  const clearLongPress = React.useCallback((id?: ShortcutId) => {
    // Desarma a flag (toque rápido / fim do gesto / soltar sem arrastar).
    longPressedRef.current = false;
    if (!id || draggingRef.current === id) return;
    // O Pressable pode avisar "soltou" quando o PanResponder rouba o
    // gesto para arrastar; esperar um instante evita piscar a seleção
    // entre o segurar e o começo do arrastar (o grant cancela isto).
    if (selectedClearTimer.current) clearTimeout(selectedClearTimer.current);
    selectedClearTimer.current = setTimeout(() => {
      selectedClearTimer.current = null;
      setSelectedId((cur) => (cur === id ? null : cur));
    }, 80);
  }, []);

  // Arma o segurar: chamado pelo onLongPress do Pressable do atalho (250 ms
  // segurando). É o que libera o arrastar no onMoveShouldSetPanResponder —
  // e já mostra o atalho selecionado (cor + tamanho) antes de mover.
  const armLongPress = React.useCallback((id: ShortcutId) => {
    if (selectedClearTimer.current) {
      clearTimeout(selectedClearTimer.current);
      selectedClearTimer.current = null;
    }
    longPressedRef.current = true;
    setSelectedId(id);
  }, []);

  // Fim do gesto: só limpa o estado do arrastar. Os deslocamentos NÃO
  // zeram — eles SÃO a posição de cada atalho (a lista não muda de ordem).
  const resetDragState = React.useCallback(() => {
    draggingRef.current = null;
    fromRef.current = -1;
    toRef.current = -1;
    setDraggingId(null);
    setSelectedId(null);
  }, []);

  // Desliza os vizinhos para os lugares lógicos novos (quando o destino do
  // arrastado muda). O alvo do vizinho é o lugar lógico novo dele (centro
  // do lugar novo menos o lugar de casa). Só dispara a mola quando o alvo
  // muda — nunca a cada quadro, para o vizinho não tremer com o dedo.
  const slideNeighbors = React.useCallback((draggedId: ShortcutId, best: number) => {
    const orderIds = orderRef.current;
    const fromIdx = fromRef.current;
    const cs = centersRef.current;
    const homes = homeOfRef.current;
    const cur = targetsRef.current;
    const merged: Record<ShortcutId, number> = { ...cur };
    let changed = false;
    for (let i = 0; i < orderIds.length; i++) {
      const oid = orderIds[i];
      if (oid === draggedId) continue;
      // Novo lugar lógico do vizinho depois deste arrastar.
      let slot = i;
      if (best > fromIdx && i > fromIdx && i <= best) slot = i - 1;
      else if (best < fromIdx && i >= best && i < fromIdx) slot = i + 1;
      const h = cs[homes[oid]];
      const t = Number.isFinite(h) && Number.isFinite(cs[slot]) ? cs[slot] - h : cur[oid];
      if (cur[oid] !== t) {
        merged[oid] = t;
        Animated.spring(offsets[oid], { toValue: t, ...SHORTCUT_SPRING, useNativeDriver: true }).start();
        changed = true;
      }
    }
    if (changed) targetsRef.current = merged;
  }, [offsets]);

  // Um PanResponder por atalho (criado uma vez por conjunto; o id e o
  // lugar de casa são fixos na sessão). O toque rápido continua abrindo a
  // tela (o Pressable do atalho): o responder só rouba o gesto depois de
  // segurar 250 ms e mover na horizontal — roubar o gesto cancela o toque
  // do Pressable, então não abre a tela depois de arrastar. A rolagem
  // vertical da tela continua livre (só rouba na horizontal).
  const responders = React.useMemo(() => {
    const map = {} as Record<ShortcutId, ReturnType<typeof PanResponder.create>>;
    for (const id of layoutOrder) {
      const homeIndex = layoutOrder.indexOf(id);
      map[id] = PanResponder.create({
        onStartShouldSetPanResponder: () => {
          // NÃO arma o segurar aqui: o Pressable do atalho rouba o toque no
          // toque (ele vira o responder primeiro), então este callback nem é
          // chamado e o temporizador de 250 ms nunca disparava — era por isso
          // que o arrastar não começava nunca (atalho "travado"). O segurar
          // é armado pelo onLongPress do Pressable (delayLongPress 250 ms),
          // que dispara porque o Pressable É o responder do toque.
          return false;
        },
        onMoveShouldSetPanResponder: (_evt, gs) => {
          // Já tem um arrastar em andamento (noutro atalho): não rouba o
          // gesto. Sem isso, ao passar por cima do vizinho, o vizinho
          // roubava o toque, o arrastar cancelava (o vizinho voltava ao
          // lugar e depois atualizava) e o sistema perdia qual atalho
          // estava sendo arrastado — era a piscada.
          if (draggingRef.current !== null) return false;
          // Já andou antes do segurar: é rolagem/toque, não é arrastar.
          // O segurar (onLongPress do Pressable, 250 ms) ainda não armou,
          // então não rouba o gesto.
          if (!longPressedRef.current) {
            return false;
          }
          // Depois do segurar, só rouba se for na horizontal.
          return Math.abs(gs.dx) > Math.abs(gs.dy) && Math.abs(gs.dx) > 4;
        },
        onPanResponderGrant: (_evt, gs) => {
          // O lugar de partida é o lugar LÓGICO (onde o atalho está de
          // fato, pela animação) — não o lugar de casa na lista.
          const from = orderRef.current.indexOf(id);
          fromRef.current = from >= 0 ? from : homeIndex;
          toRef.current = fromRef.current;
          draggingRef.current = id;
          // Para qualquer mola que ainda esteja assentando este atalho,
          // para o dedo não brigar com ela.
          offsets[id].stopAnimation();
          // O dedo soma em cima do deslocamento atual (o atalho pode já
          // estar fora do lugar de casa por um arrastar anterior). O dx no
          // momento do roubo é a base, para não pular se o dedo já tinha
          // andado.
          startOffsetRef.current = targetsRef.current[id];
          grantDxRef.current = gs.dx;
          if (selectedClearTimer.current) {
            clearTimeout(selectedClearTimer.current);
            selectedClearTimer.current = null;
          }
          setSelectedId(id);
          setDraggingId(id);
        },
        onPanResponderMove: (_evt, gs) => {
          if (draggingRef.current !== id) return;
          const cs = centersRef.current;
          const n = cs.length;
          if (n < 2) return;
          const home = cs[homeIndex];
          if (!Number.isFinite(home)) return;
          const first = cs[0];
          const last = cs[n - 1];
          if (!Number.isFinite(first) || !Number.isFinite(last)) return;
          // O arrastado segue o dedo, cru (setValue direto, sem mola),
          // somado ao deslocamento que ele já tinha. O limite é a fileira.
          const min = first - home;
          const max = last - home;
          const offset = Math.max(min, Math.min(max, startOffsetRef.current + (gs.dx - grantDxRef.current)));
          offsets[id].setValue(offset);
          // Lugar de destino: o vizinho sai do caminho CEDO — quando o
          // arrastado já andou 30% do lugar — e não só no meio do caminho.
          // Antes, o vizinho só começava a se mexer no meio, e o arrastado
          // ficava por cima dele: era isso que parecia dois, três
          // componentes empilhados na tela. O destino é função do quanto o
          // arrastado andou desde o lugar de origem (30% já troca de
          // lugar), então não fica trocando se o dedo tremer perto do limite.
          const c = home + offset;
          const step = n > 1 && Number.isFinite(cs[1]) && Number.isFinite(cs[0]) ? cs[1] - cs[0] : 0;
          let best = fromRef.current;
          if (step > 0 && Number.isFinite(cs[0])) {
            const pos = (c - cs[0]) / step; // posição em "lugares" (0, 1, 2, com fração)
            const disp = pos - fromRef.current; // quanto andou desde a origem
            const shift = disp >= 0 ? Math.floor(disp + 0.7) : Math.ceil(disp - 0.7);
            best = Math.max(0, Math.min(n - 1, fromRef.current + shift));
          }
          if (best !== toRef.current) {
            toRef.current = best;
            slideNeighbors(id, best);
          }
        },
        onPanResponderRelease: () => {
          if (draggingRef.current !== id) {
            clearLongPress();
            return;
          }
          clearLongPress();
          // Soltou: perde a cor/tamanho de selecionado enquanto assenta
          // no lugar (o zIndex do arrastado fica até a mola terminar).
          setSelectedId(null);
          const from = fromRef.current;
          const to = toRef.current;
          const cs = centersRef.current;
          const home = cs[homeIndex];
          // Soltou no mesmo lugar: volta para onde estava (o deslocamento
          // que tinha quando o gesto começou, não zero — ele pode já estar
          // fora do lugar de casa por um arrastar anterior).
          if (from === to || !Number.isFinite(home)) {
            Animated.spring(offsets[id], { toValue: startOffsetRef.current, ...SHORTCUT_SPRING, useNativeDriver: true }).start(({ finished }) => {
              if (!finished) return;
              resetDragState();
            });
            return;
          }
          // Soltou noutro lugar: desliza até o lugar novo (relativo ao
          // lugar de casa) e só então a ordem lógica muda e é salva — a
          // lista não mexe, porque o atalho já está no lugar novo pela
          // animação, então não pisca.
          const target = cs[to] - home;
          if (!Number.isFinite(target)) {
            Animated.spring(offsets[id], { toValue: startOffsetRef.current, ...SHORTCUT_SPRING, useNativeDriver: true }).start(({ finished }) => {
              if (!finished) return;
              resetDragState();
            });
            return;
          }
          Animated.spring(offsets[id], { toValue: target, ...SHORTCUT_SPRING, useNativeDriver: true }).start(({ finished }) => {
            if (!finished) return;
            const orderIds = orderRef.current;
            const next = [...orderIds];
            const [moved] = next.splice(from, 1);
            next.splice(to, 0, moved);
            orderRef.current = next;
            targetsRef.current = { ...targetsRef.current, [id]: target };
            resetDragState();
            onReorderRef.current(next);
          });
        },
        onPanResponderTerminate: () => {
          // Gesto interrompido (ex.: a rolagem roubou de volta): tudo volta
          // ao lugar lógico de antes, sem trocar a ordem.
          if (draggingRef.current !== id) {
            clearLongPress();
            return;
          }
          clearLongPress();
          setSelectedId(null);
          const orderIds = orderRef.current;
          const cs = centersRef.current;
          const homes = homeOfRef.current;
          const merged: Record<ShortcutId, number> = { ...targetsRef.current };
          for (let i = 0; i < orderIds.length; i++) {
            const oid = orderIds[i];
            if (oid === id) continue;
            const h = cs[homes[oid]];
            const base = Number.isFinite(h) && Number.isFinite(cs[i]) ? cs[i] - h : merged[oid];
            if (merged[oid] !== base) {
              merged[oid] = base;
              Animated.spring(offsets[oid], { toValue: base, ...SHORTCUT_SPRING, useNativeDriver: true }).start();
            }
          }
          targetsRef.current = merged;
          toRef.current = fromRef.current;
          Animated.spring(offsets[id], { toValue: startOffsetRef.current, ...SHORTCUT_SPRING, useNativeDriver: true }).start(({ finished }) => {
            if (!finished) return;
            resetDragState();
          });
        },
      });
    }
    return map;
  }, [layoutOrder, offsets, slideNeighbors, clearLongPress, resetDragState]);

  // Os dados de cada atalho vêm de `items` (busca por id); a ordem da
  // lista é a fixa da sessão (layoutOrder) — a ordem de `items` não move
  // a lista.
  const byId = React.useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  // Com menos de 2 atalhos não há o que reordenar: fileira normal.
  if (layoutOrder.length < 2) {
    return (
      <View className="bg-surface rounded-row px-2 py-3 flex-row gap-1" style={{ minHeight: 104 }}>
        {layoutOrder.map((id) => {
          const it = byId.get(id);
          if (!it) return null;
          return (
            <Animated.View
              key={it.id}
              style={{ flex: 1, transform: [{ scale: liftScales[it.id] }] }}
            >
              <TileShortcut id={it.id} icon={it.icon} label={it.label} onPress={it.onPress} badge={it.badge} selected={selectedId === it.id} onLongPress={armLongPress} onPressOut={clearLongPress} />
            </Animated.View>
          );
        })}
      </View>
    );
  }
  return (
    <View
      className="bg-surface rounded-row px-2 py-3 flex-row gap-1"
      // v201.1 — altura mínima fixa: expandir a poupança abaixo fazia a
      // fileira colapsar (ícones deslocados, rótulos sumidos).
      style={{ minHeight: 104 }}
      onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}
    >
      {layoutOrder.map((id) => {
        const it = byId.get(id);
        if (!it) return null;
        return (
          <Animated.View
            key={it.id}
            style={{
              // flex no style, não no className: Animated.View + className
              // perdia o flex quando a tela redesenhava (poupança expandida).
              flex: 1,
              transform: [
                { translateX: offsets[it.id] },
                // Selecionado cresce 8% (só desenho: não empurra vizinho
                // nem muda o lugar lógico).
                { scale: liftScales[it.id] },
              ],
              // O selecionado/arrastado pinta por cima no cruzamento.
              zIndex: draggingId === it.id || selectedId === it.id ? 1 : 0,
            }}
            {...responders[it.id].panHandlers}
          >
            <TileShortcut id={it.id} icon={it.icon} label={it.label} onPress={it.onPress} badge={it.badge} selected={selectedId === it.id} onLongPress={armLongPress} onPressOut={clearLongPress} />
          </Animated.View>
        );
      })}
    </View>
  );
});

/** v196 — atalho em QUADRADO da Início (esboço): quadrado de cantos
 *  arredondados (52px, fundo verde-claro) com o ícone de linha e o rótulo
 *  embaixo. Os atalhos ficam numa linha só, dentro de um cartão branco
 *  logo abaixo do hero (ver `quickActions`). */
const TileShortcut = React.memo(function TileShortcut({ id, icon, label, onPress, badge, selected, onLongPress, onPressOut }: {
  id: ShortcutId;
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  /** Segurado/arrastando: quadrado verde mais forte com borda e sombra e
   *  rótulo em negrito (o tamanho quem muda é a escala do pai). */
  selected?: boolean;
  /** Bolinha vermelha com a quantidade (ex.: mensagens sem classificar);
   *  só aparece quando > 0, no mesmo estilo da do botão sincronizar. */
  badge?: number;
  /** Segurar 250 ms arma o arrastar (o PanResponder do pai rouba o gesto
   *  depois disso); soltar sem arrastar desarma. O onLongPress do Pressable
   *  é o único lugar confiável para armar — o Pressable é o responder do
   *  toque, então ele dispara; o onStartShouldSetPanResponder do pai não. */
  onLongPress?: (id: ShortcutId) => void;
  onPressOut?: (id: ShortcutId) => void;
}) {
  const handleLongPress = React.useCallback(() => onLongPress?.(id), [onLongPress, id]);
  const handlePressOut = React.useCallback(() => onPressOut?.(id), [onPressOut, id]);
  // Sem feedback de transparência no toque nem no arrastar: o `active:opacity-70`
  // do botão brigava com o gesto de arrastar e fazia o atalho piscar enquanto
  // segurava. O feedback é o de selecionado: cor mais forte + borda + sombra
  // aqui, tamanho pela escala animada do pai — sem sumir nem piscar.
  return (
    <Pressable
      onPress={onPress}
      onLongPress={handleLongPress}
      delayLongPress={250}
      onPressOut={handlePressOut}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Segure e arraste para mudar a posição"
      accessibilityState={{ selected: !!selected }}
      className="flex-1 items-center gap-1.5 py-1"
    >
      <View
        className={`relative w-[52px] h-[52px] rounded-2xl items-center justify-center border-2 ${selected ? 'bg-brand-100 border-brand-200' : 'bg-brand-50 border-transparent'}`}
        style={selected ? { elevation: 3, shadowColor: '#064E3B', shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 3 } } : undefined}
      >
        {icon}
        {badge != null && badge > 0 ? (
          <View className="absolute -top-1.5 -right-1.5 bg-expense rounded-full min-w-[20px] h-5 px-1 items-center justify-center">
            <Text className="text-white text-xs font-bold">{badge > 99 ? '99+' : String(badge)}</Text>
          </View>
        ) : null}
      </View>
      <Text className={`text-xs text-center leading-tight ${selected ? 'font-bold text-brand-800' : 'font-medium text-ink'}`} numberOfLines={2}>{label}</Text>
    </Pressable>
  );
});

/** v69 (5.5) — fechinha da conta com RESERVA da Programação de Compra:
 *  expande para separar "Poupança normal" x "Reserva Programação de Compra" e ver
 *  a barrinha de cada item (total, reservado, falta). */
const ReservaChevron = React.memo(function ReservaChevron({ accName, accBalance, info, hidden, open, toggleKey, onToggle }: {
  accName: string;
  accBalance: number;
  info: ReservaAccountInfo;
  hidden: boolean;
  open: boolean;
  toggleKey: string;
  onToggle: (key: string) => void;
}) {
  const handleToggle = React.useCallback(() => onToggle(toggleKey), [onToggle, toggleKey]);
  const ehCaixinha = accName === RESERVA_ACCOUNT_NAME;
  const normal = Math.max(0, accBalance - info.totalCents);
  return (
    <View className="mt-2 border-t border-dashed border-line pt-2 gap-1">
      <Pressable
        onPress={handleToggle}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} reserva da Programação de Compra em ${accName}`}
        className="flex-row items-center gap-2 self-start"
      >
        <SeloQtd count={info.items.length} open={open} />
        <Text className="text-xs font-semibold text-violet-700">
          {ICONS.reserva} Reserva Programação de Compra: {hidden ? 'R$ ••••••' : formatBRL(info.totalCents)}
        </Text>
      </Pressable>
      <Collapsible open={open} gap={4}>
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
      </Collapsible>
    </View>
  );
});

/** v179 — META da poupança: setinha que abre a barrinha de progresso
 *  (saldo atual de meta, porcentagem) — mesmo padrão da fechinha da
 *  Programação de Compra (v69). O saldo é o da conta (da sincronização
 *  quando vinculada, v168); acima da meta, a barrinha fica vermelha
 *  (o ProgressBar já faz isso). */
const MetaChevron = React.memo(function MetaChevron({ accName, accBalance, targetCents, hidden, open, toggleKey, onToggle }: {
  accName: string;
  accBalance: number;
  targetCents: number;
  hidden: boolean;
  open: boolean;
  toggleKey: string;
  onToggle: (key: string) => void;
}) {
  const handleToggle = React.useCallback(() => onToggle(toggleKey), [onToggle, toggleKey]);
  const pct = targetCents > 0 ? Math.round((accBalance / targetCents) * 100) : 0;
  return (
    <View className="mt-2 border-t border-dashed border-line pt-2 gap-1">
      <Pressable
        onPress={handleToggle}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} meta da poupança ${accName}`}
        className="flex-row items-center gap-2 self-start"
      >
        <Text className="text-xs font-bold text-emerald-700">{open ? ICONS.recolher : ICONS.expandir}</Text>
        <Text className="text-xs font-semibold text-emerald-700">
          {hidden ? `Meta: R$ •••••• de ${formatBRL(targetCents)}` : `Meta: ${formatBRL(accBalance)} de ${formatBRL(targetCents)} (${pct}%)`}
        </Text>
      </Pressable>
      <Collapsible open={open && !hidden} gap={4}>
        <View className="gap-1.5">
          <ProgressBar pct={pct} />
        </View>
      </Collapsible>
    </View>
  );
});
