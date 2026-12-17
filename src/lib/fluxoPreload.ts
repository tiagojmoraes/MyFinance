/**
 * Pré-carga do Fluxo na abertura (Tiago, 2026-12-17): esperar na tela
 * inicial, colocar as páginas dos meses em cache NA MEMÓRIA e navegar
 * só pela memória — nada de renderizar/carga pesada a cada clique na
 * seta. Fechar o app limpa (cache é só em memória, nunca persiste).
 * Qualquer gravação chama bump() -> dataVersion muda -> a chave do
 * cache muda e a foto velha nunca volta.
 *
 * A carga de um mês mora aqui (não na tela) para a abertura e o Fluxo
 * usarem O MESMO caminho: número da página pré-carregada é idêntico ao
 * da página carregada ao navegar.
 */

import type { Services } from '../services';
import { AccountRepo } from '../repos/accounts';
import { SETTING_KEYS } from '../services/SettingsService';
import type { BudgetMonthSummary } from '../services/BudgetService';
import type { SavingsMonthOverview } from '../services/SavingsService';
import type { WishlistClassView, WishlistMethodology, WishlistProjection } from '../services/WishlistService';
import type { MonthLedgerRow } from '../services/MonthLedgerService';
import { buildGroupMonths, type FlowTx, type GroupMonth, type InstAgg } from './flowModel';
import { monthAdd, monthOf, todaySP } from './dates';
import { diffExtrato } from './extrato';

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

export type DailyBalState = {
  efetivado: Record<string, number>;
  previsto: Record<string, number>;
  openingPrevisto?: number;
  openingEfetivado?: number;
};
export type DayAdjustState = { previsto: Record<string, number>; efetivado: Record<string, number> };

/** Foto completa de um mês (lista + derivados): pintar é só trocar estado. */
export interface FluxoSnapshot {
  txs: FlowTx[];
  invoicesDue: InvoiceAgg[];
  accountInst: InstAgg[];
  groupMonths: Record<string, GroupMonth>;
  childrenMap: Record<string, FlowTx[]>;
  dailyBal: DailyBalState;
  monthLedgerRow: MonthLedgerRow | null;
  budgetSum: BudgetMonthSummary | null;
  savingsSum: SavingsMonthOverview | null;
  budAdj: DayAdjustState | null;
  savAdj: DayAdjustState | null;
  wishMethod: WishlistMethodology | null;
  wishProjection: WishlistProjection | null;
  wishClasses: WishlistClassView[];
  showDaily: boolean;
  budgetsOn: boolean;
  savingsOn: boolean;
  wishlistOn: boolean;
  lastActivityDate: string | null;
  swipeHintSeen: boolean;
  focusTick: number;
}

/** Parte da foto que chega primeiro (lista), para a tela pintar sem
 *  esperar os derivados quando o mês não estava em cache. */
export type FluxoListPart = Pick<
  FluxoSnapshot,
  'txs' | 'invoicesDue' | 'accountInst' | 'groupMonths' | 'childrenMap' |
  'showDaily' | 'budgetsOn' | 'savingsOn' | 'wishlistOn' | 'lastActivityDate' | 'swipeHintSeen'
>;

const cache = new Map<string, FluxoSnapshot>();
/** Histórico inteiro (2016->) + 12 meses futuros cabe folgado; o teto
 *  só protege contra navegação infinita para o futuro na sessão. */
const CACHE_MAX = 300;

/** Manutenção (previsão/parcela) uma vez por mês na sessão — conjunto
 *  compartilhado entre pré-carga e tela. */
export const fluxoMaintenanceDone = new Set<string>();

export function getFluxoSnapshot(month: string, dataVersion: number): FluxoSnapshot | undefined {
  const key = `${month}|${dataVersion}`;
  const snap = cache.get(key);
  if (snap) {
    // LRU: página usada volta para o fim da fila.
    cache.delete(key);
    cache.set(key, snap);
  }
  return snap;
}

export function putFluxoSnapshot(month: string, dataVersion: number, snap: FluxoSnapshot): void {
  const key = `${month}|${dataVersion}`;
  cache.delete(key);
  cache.set(key, snap);
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Gravação (dataVersion novo): fotos da versão anterior saem da memória. */
export function pruneFluxoCache(dataVersion: number): void {
  for (const key of [...cache.keys()]) {
    if (!key.endsWith(`|${dataVersion}`)) cache.delete(key);
  }
}

export function fluxoCacheSize(): number {
  return cache.size;
}

interface Prefs {
  showDaily: boolean;
  budgetsOn: boolean;
  savingsOn: boolean;
  wishlistOn: boolean;
  swipeHintSeen: boolean;
}

async function readPrefs(svc: Services): Promise<Prefs> {
  const [show, bFlag, sFlag, wFlag, swipeFlag, swipeMes] = await Promise.all([
    svc.settings.getBool(SETTING_KEYS.fluxoSaldoPorDia, false),
    svc.settings.getBool(SETTING_KEYS.budgetsAtivado, false),
    svc.settings.getBool(SETTING_KEYS.poupancaAtivado, false),
    svc.settings.getBool(SETTING_KEYS.wishlistNaHome, false),
    svc.settings.getBool(SETTING_KEYS.fluxoSwipeDicaVista, false),
    svc.settings.get(SETTING_KEYS.fluxoSwipeDicaVistaEm),
  ]);
  return {
    showDaily: show,
    budgetsOn: bFlag,
    savingsOn: sFlag,
    wishlistOn: wFlag,
    swipeHintSeen: swipeFlag && swipeMes === monthOf(todaySP()),
  };
}

export interface LoadFluxoOpts {
  isCurrent?: () => boolean;
  onListPainted?: (part: FluxoListPart) => void;
  /** Espera a navegação assentar antes dos derivados (só na tela). */
  waitDerivedUntil?: () => Promise<boolean>;
  prefs?: Prefs;
  /** Manutenção já feita em lote pela pré-carga. */
  skipMaintenance?: boolean;
}

/**
 * Carga completa de um mês do Fluxo. Devolve a foto pronta (e já a
 * guarda no cache) ou null se a carga foi substituída no caminho.
 * Mesmos estágios e mesmos números da carga que vivia na tela.
 */
export async function loadFluxoSnapshot(
  svc: Services,
  month: string,
  dataVersion: number,
  focusTick: number,
  opts: LoadFluxoOpts = {}
): Promise<FluxoSnapshot | null> {
  const isCurrent = opts.isCurrent ?? (() => true);
  if (!isCurrent()) return null;

  if (!opts.skipMaintenance && !fluxoMaintenanceDone.has(month)) {
    fluxoMaintenanceDone.add(month);
    // Sequencial: uma rotina por vez na mesma conexão.
    await svc.transactions.promoteDuePendings().catch(() => undefined);
    if (!isCurrent()) return null;
    await svc.recurrences.ensureForecastThrough(month).catch(() => undefined);
    if (!isCurrent()) return null;
    await svc.savings.generateForecast().catch(() => undefined);
    if (!isCurrent()) return null;
    await svc.installments.ensureYearlyCycles(month).then(() => svc.installments.ensureThrough(month)).catch(() => undefined);
  }
  if (!isCurrent()) return null;

  const prefs = opts.prefs ?? (await readPrefs(svc).catch(() => ({
    showDaily: false, budgetsOn: false, savingsOn: false, wishlistOn: false, swipeHintSeen: true,
  })));
  const lastActivityDate = await svc.balance.getLastActivityDate(month).catch(() => null);
  if (!isCurrent()) return null;

  const [rows, invRows, instRows] = await Promise.all([
    svc.transactions.listFlow(month),
    svc.invoices.listInvoicesDueInMonth(month),
    svc.installments.listAccountInstallmentsDueInMonth(month),
  ]);
  const allRows = rows as unknown as FlowTx[];
  const built = await buildGroupMonths(svc.db, month, allRows);
  if (!isCurrent()) return null;
  const { gm, occIds, instIds, childrenByGroup } = built;
  const isGroupHeader = (t: FlowTx) => t.kind === 'CONSOLIDATED' && t.source_system !== 'INSTALLMENT';
  const listPart: FluxoListPart = {
    txs: allRows.filter((t) => !t.card_id && t.source_system !== 'INSTALLMENT' && !occIds.has(t.id) && !isGroupHeader(t)),
    invoicesDue: (invRows as Array<{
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
    })),
    accountInst: (instRows as unknown as InstAgg[]).filter((i) => !instIds.has(i.installmentId)),
    groupMonths: gm,
    childrenMap: childrenByGroup,
    showDaily: prefs.showDaily,
    budgetsOn: prefs.budgetsOn,
    savingsOn: prefs.savingsOn,
    wishlistOn: prefs.wishlistOn,
    lastActivityDate,
    swipeHintSeen: prefs.swipeHintSeen,
  };
  opts.onListPainted?.(listPart);

  // Transitória antes de qualquer leitura de saldo (link compra no
  // crédito -> fechamento do mês).
  if (prefs.budgetsOn) {
    await svc.budgets.syncTransitoryEntries().catch((err) => {
      console.error('[Fluxo] sincronização da transitória falhou:', err);
    });
    if (!isCurrent()) return null;
  }

  if (opts.waitDerivedUntil && !(await opts.waitDerivedUntil())) return null;
  if (!isCurrent()) return null;

  const snap: FluxoSnapshot = {
    ...listPart,
    dailyBal: { efetivado: {}, previsto: {} },
    monthLedgerRow: null,
    budgetSum: null,
    savingsSum: null,
    budAdj: null,
    savAdj: null,
    wishMethod: null,
    wishProjection: null,
    wishClasses: [],
    focusTick,
  };

  // Saldo do dia (só quando exibido ou quando a Programação depende).
  if (prefs.showDaily || prefs.wishlistOn) {
    try {
      let dd = (await svc.statement.getDailyBalancesDual(month, dataVersion)) ?? null;
      if (__DEV__ && dd) {
        try {
          const legacy = await svc.balance.getDailyBalancesDual(month, dataVersion);
          if (diffExtrato(dd, legacy).length > 0) dd = legacy;
        } catch {
          // diagnóstico best-effort
        }
      }
      snap.dailyBal = dd ?? { efetivado: {}, previsto: {} };
    } catch (err) {
      console.warn('[Fluxo] saldo do dia falhou:', err);
    }
  }
  if (!isCurrent()) return null;

  // Livro-razão do mês.
  if (prefs.showDaily || prefs.wishlistOn || prefs.budgetsOn || prefs.savingsOn) {
    let ultimoErro: unknown = null;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      if (!isCurrent()) return null;
      try {
        const row = await svc.monthLedger.getMonthLedgerSummary(month, {
          skipEnsureMaterialized: fluxoMaintenanceDone.has(month),
          shouldContinue: isCurrent,
        });
        if (!isCurrent()) return null;
        const dirtyFrom = await svc.monthLedger.getSetting('dirtyFrom');
        if (!dirtyFrom || dirtyFrom > month || tentativa === 2) {
          snap.monthLedgerRow = row?.month === month ? row : null;
          ultimoErro = null;
          break;
        }
      } catch (err) {
        if (!isCurrent()) return null;
        ultimoErro = err;
        console.error('[Fluxo] livro-razão falhou, tentando de novo:', err);
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (ultimoErro) console.error('[Fluxo] livro-razão sem recálculo:', ultimoErro);
  }
  if (!isCurrent()) return null;

  // Cards Orçamento/Poupança.
  try {
    const [bSum, sSum] = await Promise.all([
      prefs.budgetsOn ? svc.budgets.getMonthSummary(month, dataVersion) : Promise.resolve(null),
      prefs.savingsOn ? svc.savings.getMonthOverview(month, dataVersion) : Promise.resolve(null),
    ]);
    snap.budgetSum = bSum;
    snap.savingsSum = sSum;
  } catch (err) {
    console.warn('[Fluxo] orçamentos/poupança falharam:', err);
  }
  if (!isCurrent()) return null;

  // Ajustes diários do saldo.
  if (prefs.budgetsOn || prefs.savingsOn) {
    try {
      const scopeIds = await new AccountRepo(svc.db).listScopeIds();
      const [ba, sa] = await Promise.all([
        prefs.budgetsOn ? svc.budgets.getMonthFluxAdjust(month, scopeIds, dataVersion) : Promise.resolve(null),
        prefs.savingsOn ? svc.savings.getMonthFluxAdjust(month, scopeIds, dataVersion) : Promise.resolve(null),
      ]);
      snap.budAdj = ba;
      snap.savAdj = sa;
    } catch (err) {
      console.warn('[Fluxo] ajustes do saldo falharam:', err);
    }
  }
  if (!isCurrent()) return null;

  // Programação de Compra.
  if (prefs.wishlistOn) {
    try {
      snap.wishClasses = await svc.wishlist.listOpen(dataVersion);
    } catch {
      snap.wishClasses = [];
    }
    if (!isCurrent()) return null;
    try {
      snap.wishMethod = await svc.wishlist.getMethodology(month, { dataVersion });
    } catch {
      snap.wishMethod = null;
    }
    if (!isCurrent()) return null;
    try {
      snap.wishProjection = await svc.wishlist.getProjection(month, { dataVersion });
    } catch {
      snap.wishProjection = null;
    }
  }
  if (!isCurrent()) return null;

  putFluxoSnapshot(month, dataVersion, snap);
  return snap;
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  while (cur <= to) {
    out.push(cur);
    cur = monthAdd(cur, 1);
  }
  return out;
}

export interface PreloadResult {
  months: number;
  loaded: number;
  ms: number;
}

/**
 * Pré-carga da abertura: manutenção e livro em lote uma vez, depois a
 * foto de cada mês do primeiro lançamento até +12 meses, em ordem de
 * uso (mês atual, futuro, passado). `deadlineMs` é trava de segurança:
 * estourou, para e o resto carrega ao navegar, como antes.
 */
export async function preloadFluxoPages(
  svc: Services,
  dataVersion: number,
  onProgress?: (done: number, total: number) => void,
  deadlineMs = 20000
): Promise<PreloadResult> {
  const t0 = Date.now();
  const current = monthOf(todaySP());
  const first = await svc.monthLedger.firstFlowMonth().catch(() => current);
  const last = monthAdd(current, 12);
  const all = monthsBetween(first <= current ? first : current, last);
  const ordered = [
    ...all.filter((m) => m >= current),
    ...all.filter((m) => m < current).reverse(),
  ];
  let done = 0;
  onProgress?.(0, ordered.length);

  // Manutenção em lote até o mês mais longe: previsão/parcela de todos
  // os meses nascem de uma vez, não mês a mês.
  await svc.transactions.promoteDuePendings().catch(() => undefined);
  await svc.recurrences.ensureForecastThrough(last).catch(() => undefined);
  await svc.savings.generateForecast().catch(() => undefined);
  await svc.installments.ensureYearlyCycles(last).then(() => svc.installments.ensureThrough(last)).catch(() => undefined);
  for (const m of all) fluxoMaintenanceDone.add(m);

  const prefs = await readPrefs(svc).catch(() => ({
    showDaily: false, budgetsOn: false, savingsOn: false, wishlistOn: false, swipeHintSeen: true,
  }));
  if (prefs.budgetsOn) {
    await svc.budgets.syncTransitoryEntries().catch(() => undefined);
  }
  // Livro da cadeia inteira de uma vez: cada mês depois só lê a linha.
  if (prefs.showDaily || prefs.wishlistOn || prefs.budgetsOn || prefs.savingsOn) {
    await svc.monthLedger.getMonthLedgerSummary(last, { skipEnsureMaterialized: true }).catch(() => undefined);
  }

  for (const month of ordered) {
    if (Date.now() - t0 > deadlineMs) break;
    if (!getFluxoSnapshot(month, dataVersion)) {
      await loadFluxoSnapshot(svc, month, dataVersion, 0, { prefs, skipMaintenance: true }).catch(() => null);
    }
    done++;
    onProgress?.(done, ordered.length);
  }
  return { months: ordered.length, loaded: done, ms: Date.now() - t0 };
}
