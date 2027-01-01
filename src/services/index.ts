/**
 * Agregador de serviços — ARQ-001: classes Singleton centralizando os cálculos.
 * O app usa getServices(); os testes instanciam classes diretamente com o driver de teste.
 */

import type { DbDriver, RunResult, SqlValue } from '../db/types';
import { BalanceService } from './BalanceService';
import { TransactionService } from './TransactionService';
import { CardInvoiceService } from './CardInvoiceService';
import { InstallmentService } from './InstallmentService';
import { RecurrenceService } from './RecurrenceService';
import { ProductService } from './ProductService';
import { PantryService } from './PantryService';
import { NfceService } from './NfceService';
import { BackupService } from './BackupService';
import { CategoryService } from './CategoryService';
import { SettingsService, SqliteSettingsStore, MmkvSettingsStore, syncSettingsFromSqlite, type SettingsStore } from './SettingsService';
import { BudgetService } from './BudgetService';
import { SavingsService } from './SavingsService';
import { DashboardService, PanelQueries } from './DashboardService';
import { AccountRepo, CardRepo } from '../repos/accounts';
import { TransactionRepo } from '../repos/finance';
import { RecurrenceRepo } from '../repos/misc';
import * as formOptions from '../lib/formOptions';
import { buildGroupMonths, getGroupMonthTotalsAndLineValues } from '../lib/flowModel';
import { resetUserData, clearLancamentos } from '../db/seed';
import type { BackupServiceDeps } from './BackupService';
import { SearchService } from './SearchService';
import { BankMessageService } from './BankMessageService';
import { WishlistService } from './WishlistService';
import { ShoppingListService } from './ShoppingListService';
import { MonthLedgerService } from './MonthLedgerService';
import { enqueueLoad } from '../lib/loadQueue';
import {
  runMaintenanceOncePerDay,
  maintenanceCoveredThrough,
  markMaintenanceCovered,
  materializadoAlemDoHorizonte,
} from '../lib/maintenanceGuard';
import { StatementService } from './StatementService';
import { MonthGroupService } from './MonthGroupService';
/** v105: Open Finance gratuito (Meu Pluggy) — sem acesso ao banco local. */
import { PluggyService } from './PluggyService';

/** Driver proxy que delega ao driver real assim que o bootstrap terminar. */
class DeferredDriver implements DbDriver {
  private real: DbDriver | null = null;

  setReal(driver: DbDriver): void {
    this.real = driver;
  }

  private d(): DbDriver {
    if (!this.real) throw new Error('Banco de dados ainda inicializando — aguarde services.ready');
    return this.real;
  }

  execAsync(sql: string): Promise<void> {
    return this.d().execAsync(sql);
  }
  runAsync(sql: string, params?: SqlValue[]): Promise<RunResult> {
    return this.d().runAsync(sql, params);
  }
  getAllAsync<T>(sql: string, params?: SqlValue[]): Promise<T[]> {
    return this.d().getAllAsync<T>(sql, params);
  }
  getFirstAsync<T>(sql: string, params?: SqlValue[]): Promise<T | null> {
    return this.d().getFirstAsync<T>(sql, params);
  }
  getAllValuesAsync(sql: string, params?: SqlValue[]): Promise<SqlValue[][]> {
    return this.d().getAllValuesAsync(sql, params);
  }
  transactionAsync<T>(fn: () => Promise<T>): Promise<T> {
    return this.d().transactionAsync(fn);
  }
  closeAsync(): Promise<void> {
    return this.d().closeAsync();
  }
  /** v30: o backup (Ajustes) fala com ESTE proxy, não com o
   *  driver real — sem repassar o `vacuumInto`, o app dizia "Driver não suporta
   *  VACUUM INTO" mesmo com o driver suportando. */
  vacuumInto(targetPath: string): Promise<void> {
    return this.d().vacuumInto(targetPath);
  }
  validateDatabaseFile(path: string): Promise<boolean> {
    return this.d().validateDatabaseFile(path);
  }
}

export interface Services {
  /** INTERNO (serviços/testes): tela NÃO usa — barreira 2026-12-25.
   *  Tela pede serviço, repos, form, flow, panel ou data. */
  db: DbDriver;
  repos: { accounts: AccountRepo; cards: CardRepo; transactions: TransactionRepo; recurrences: RecurrenceRepo };
  form: {
    loadAccounts: (opts?: Parameters<typeof formOptions.loadAccounts>[1]) => ReturnType<typeof formOptions.loadAccounts>;
    loadCheckingAndTransferAccounts: () => ReturnType<typeof formOptions.loadCheckingAndTransferAccounts>;
    loadCheckingAndSavingsAccounts: () => ReturnType<typeof formOptions.loadCheckingAndSavingsAccounts>;
    loadAllAndSavingsAccounts: () => ReturnType<typeof formOptions.loadAllAndSavingsAccounts>;
    loadCards: () => ReturnType<typeof formOptions.loadCards>;
    loadCategories: () => ReturnType<typeof formOptions.loadCategories>;
  };
  flow: {
    buildGroupMonths: (month: string, rows: Parameters<typeof buildGroupMonths>[2]) => ReturnType<typeof buildGroupMonths>;
    getGroupMonthTotalsAndLineValues: (id: string, month: string) => ReturnType<typeof getGroupMonthTotalsAndLineValues>;
  };
  panel: PanelQueries;
  data: { resetUserData: () => Promise<void>; clearLancamentos: () => Promise<void> };
  makeBackup: (deps: Omit<BackupServiceDeps, 'vacuumInto'> & { vacuumInto?: BackupServiceDeps['vacuumInto'] }) => BackupService;
  balance: BalanceService;
  invoices: CardInvoiceService;
  transactions: TransactionService;
  installments: InstallmentService;
  recurrences: RecurrenceService;
  products: ProductService;
  pantry: PantryService;
  nfce: NfceService;
  backup: BackupService;
  categories: CategoryService;
  settings: SettingsService;
  /** v42: orçamentos mensais por categoria. */
  budgets: BudgetService;
  /** v42: modo poupança (mensal / fechamento de mês). */
  savings: SavingsService;
  /** v46: série Previsto × Efetivado por dia (reusa o cache do BalanceService). */
  dashboard: DashboardService;
  /** v46: busca por descrição com paginação. */
  search: SearchService;
  /** v69: importação por mensagens bancárias (nunca cria lançamento sozinha). */
  bankMessages: BankMessageService;
  /** v69: Programação de Compra (classificações, reservas e metodologia). */
  wishlist: WishlistService;
  /** v104: LISTAS DE COMPRA SALVAS — múltiplas, com quantidade por item. */
  shoppingList: ShoppingListService;
  /** v16: livro-razão mensal encadeado (Saldo do dia, Orçamento, Programação
   *  de Compra, Poupança mensal e Fechamento do Mês passam a ser VIVOS e
   *  ENCADEADOS — o resultado de cada mês persiste e é a abertura do
   *  mês seguinte). */
  monthLedger: MonthLedgerService;
  /** v34: extrato do mês — saldo por dia (Previsto/Efetivado) em 2 idas ao
   *  banco, com escopo de UM mês; abertura vem do livro-razão. */
  statement: StatementService;
  /** v105: Open Finance gratuito para 1 usuário (Meu Pluggy) — config no
   *  SecureStore, segredo da Pluggy só no Worker. */
  pluggy: PluggyService;
  /** v120: conversão unitário→consolidado só naquele mês. */
  monthGroup: MonthGroupService;
  ready: Promise<void>;
}

/** Monta o grafo de serviços sobre um driver (usado também em testes). */
export function buildServices(db: DbDriver, opts?: { settingsStore?: SettingsStore }): Omit<Services, 'ready'> {
  const balance = new BalanceService(db);
  const invoices = new CardInvoiceService(db);
  const transactions = new TransactionService(db, async (cardId, txId, amountCents, occurredAtIso, referenceMonth) => {
    await invoices.registerPurchase(cardId, txId, amountCents, occurredAtIso, referenceMonth);
  });
  const installments = new InstallmentService(db, invoices, transactions);
  transactions.onGroupDateChange = (gid, oldD, newD) => installments.followGroupDate(gid, oldD, newD);
  const recurrences = new RecurrenceService(db, invoices);
  const products = new ProductService(db);
  const pantry = new PantryService(db);
  const nfce = new NfceService(db, products, pantry);
  const backup = new BackupService(db, {
    databasePath: '',
    backupsDir: '',
    vacuumInto: async () => {
      throw new Error('Backup de arquivo não configurado neste contexto');
    },
  });
  const categories = new CategoryService(db);
  // v191: preferências no MMKV quando o app passa o store (leitura
  // instantânea); testes usam o SQLite (sem store = comportamento original).
  const settingsStore = opts?.settingsStore ?? new SqliteSettingsStore(db);
  const settings = new SettingsService(settingsStore, opts?.settingsStore ? db : undefined);
  // v42: poupança usa o TransactionService (transferência atômica) e o BalanceService.
  const savings = new SavingsService(db, transactions, balance);
  const budgets = new BudgetService(db);
  const dashboard = new DashboardService(balance);
  const search = new SearchService(db);
  // v69: mensagens bancárias e Programação de Compra (reserva usa o TransactionService
  // — transferência atômica — e o BalanceService para a sobra do mês).
  const bankMessages = new BankMessageService(db);
  const wishlist = new WishlistService(db, transactions, balance);
  // v104: o serviço da LISTA DE COMPRA não depende de orçamento/transferência
  // (só lê do banco e persiste listas); fica no grafo principal.
  const shoppingList = new ShoppingListService(db, pantry);
  // v17: livro-razão mensal (mantém a hierarquia encadeada em SQLite).
  const monthLedger = new MonthLedgerService(db, settings, balance, budgets, savings, wishlist);
  // v34: extrato escopado ao mês (lê a abertura do livro-razão sem recalcular).
  const statement = new StatementService(db, monthLedger);
  // v105: Open Finance (Meu Pluggy) — não usa o banco local; config no SecureStore.
  // v106: recebe o driver e o TransactionService (revisão + importação).
  // v176: recebe também o InstallmentService (efetivar a parcela em aberto).
  const pluggy = new PluggyService(db, transactions, installments);
  const monthGroup = new MonthGroupService(db, installments);
  // v17: late-binding — o WishlistService consulta o MonthLedgerService para
  // a cascata persistida (getMonthWishlistEntries). Sem o setter, o ciclo
  // de construção quebraria.
  wishlist.setMonthLedger(monthLedger);
  monthLedger.ensureMaterialized = async (month) => {
    await recurrences.ensureForecastThrough(month);
    await installments.ensureYearlyCycles(month);
    await installments.ensureThrough(month);
    await monthGroup.ensureThrough(month);
  };
  budgets.setLedgerDirtyHook((month) => monthLedger.markDirty(month as Parameters<typeof monthLedger.markDirty>[0]));
  // v17: o Savings agora LÊ o livro-razão (computeMonthEndRemainderBefore-
  // Closing usa o ledger em vez de recalcular hierarquia).
  savings.hydrateLedger(monthLedger);
  // v191: a poupança lê as preferências do mesmo serviço do app (MMKV).
  savings.hydrateSettings(settings);
  const repos = { accounts: new AccountRepo(db), cards: new CardRepo(db), transactions: new TransactionRepo(db), recurrences: new RecurrenceRepo(db) };
  const form = {
    loadAccounts: (opts?: Parameters<typeof formOptions.loadAccounts>[1]) => formOptions.loadAccounts(db, opts),
    loadCheckingAndTransferAccounts: () => formOptions.loadCheckingAndTransferAccounts(db),
    loadCheckingAndSavingsAccounts: () => formOptions.loadCheckingAndSavingsAccounts(db),
    loadAllAndSavingsAccounts: () => formOptions.loadAllAndSavingsAccounts(db),
    loadCards: () => formOptions.loadCards(db),
    loadCategories: () => formOptions.loadCategories(db),
  };
  const flow = {
    buildGroupMonths: (month: string, rows: Parameters<typeof buildGroupMonths>[2]) => buildGroupMonths(db, month, rows),
    getGroupMonthTotalsAndLineValues: (id: string, month: string) => getGroupMonthTotalsAndLineValues(db, id, month),
  };
  const panel = new PanelQueries(db);
  const data = { resetUserData: () => resetUserData(db), clearLancamentos: () => clearLancamentos(db) };
  const makeBackup: Services['makeBackup'] = (deps) => new BackupService(db, {
    validateFile: (path: string) => db.validateDatabaseFile(path),
    ...deps,
    vacuumInto: deps.vacuumInto ?? (async (target: string) => {
      // documentDirectory vem como file:// codificado; SQLite quer caminho comum.
      let destino = target;
      try { destino = decodeURIComponent(target); } catch { /* mantém */ }
      try {
        await db.vacuumInto(destino);
      } catch (e) {
        throw new Error(`${e instanceof Error ? e.message : String(e)} [destino: ${destino}]`);
      }
    }),
  });
  return { db, repos, form, flow, panel, data, makeBackup, balance, invoices, transactions, installments, recurrences, products, pantry, nfce, backup, categories, settings, budgets, savings, dashboard, search, bankMessages, wishlist, shoppingList, monthLedger, statement, pluggy, monthGroup };
}

let singleton: Services | null = null;

/**
 * v81 (DESEMPENHO + ROBUSTEZ): as 4 rotinas pesadas do arranque, agora numa
 * função própria — rodam em BACKGROUND, DEPOIS que o `ready` libera a UI.
 * Antes o boot esperava todas terminarem antes de abrir a 1ª tela; a
 * abertura ficava refém delas. Continuam idempotentes (ARQ-003) e o Fluxo as
 * reforça ao abrir (v50). Falha ISOLADA: antes as 4 compartilhavam um único
 * try/catch (a 1ª que falhasse pulava as demais); cada uma tem captura própria.
 *
 * Rodada 3 (2026-12-25): o arranque entra na FILA de cargas (antes rodava
 * fora dela, concorrendo com a carga da tela na mesma conexão) e divide a
 * guarda de manutenção com o Fluxo (maintenanceGuard): rotina que o Fluxo
 * já fez hoje não repete aqui, e vice-versa. Chamar FORA da fila — quem
 * já está numa carga e aguardar isto travaria a fila atrás de si mesmo.
 */
export async function runStartupRoutines(
  svc: Pick<Services, 'recurrences' | 'transactions' | 'savings' | 'installments'>
): Promise<void> {
  return enqueueLoad(() => runStartupRoutinesQueued(svc), 'arranque');
}

async function runStartupRoutinesQueued(
  svc: Pick<Services, 'recurrences' | 'transactions' | 'savings' | 'installments'>
): Promise<void> {
  // Ciclo anual roda UMA vez, dentro da poda (antes rodava de novo no
  // fim — duplicata de abertura). A rotina final só repete se a poda
  // falhou antes de chegar nele: mesma ordem e mesma falha isolada de
  // antes, sem a segunda leitura quando a primeira deu certo.
  let cicloAnualFeito = false;
  // Cobertura do horizonte só é marcada no FIM, se previsão e ciclo
  // deram certo: marcar antes faria o Fluxo pular a nova tentativa
  // quando uma rotina do arranque falhasse no meio.
  let previsaoFeita = false;
  let parcelasFeitas = false;
  const horizon = InstallmentService.horizonMonth();
  const rotinas: Array<[string, () => Promise<unknown>]> = [
    // efetiva pendências vencidas (idempotente; guarda única com o Fluxo)
    ['recorrências vencidas', () => runMaintenanceOncePerDay('recorrencias-vencidas', () => svc.recurrences.runDueRecurrences())],
    // v9: propaga contas fixas (Fixo) para os MESES FUTUROS do Fluxo —
    // nascem como previsão (Não Pago/Não Recebido, status PENDING)
    ['unificação: poda da janela física', async () => {
      // Fluxo já materializou ALÉM do horizonte nesta abertura (usuário
      // navegou para mês futuro antes de o arranque pegar a fila): podar
      // agora apagaria a previsão do mês que está na tela. A poda fica
      // para o próximo arranque — estoque além da janela é regenerável.
      const coberto = maintenanceCoveredThrough();
      if (coberto != null && coberto > horizon) { cicloAnualFeito = true; parcelasFeitas = true; return; }
      // Rodada 5: Fatura que materializou além do horizonte nesta
      // abertura — podar apagaria item da foto dela sem bump. A
      // poda fica para o próximo arranque; ciclo/parcela do
      // horizonte seguem normalmente abaixo.
      if (!materializadoAlemDoHorizonte()) {
        await svc.installments.pruneMaterialized();
        await svc.recurrences.pruneForecast();
      }
      if (coberto == null || coberto < horizon) {
        await svc.installments.ensureYearlyCycles();
        await svc.installments.ensureThrough(horizon);
        parcelasFeitas = true;
      } else {
        parcelasFeitas = true;
      }
      cicloAnualFeito = true;
    }],
    // previsão até o horizonte: se o Fluxo já materializou até lá (ou
    // além), não refaz; senão gera e marca a cobertura para o Fluxo.
    ['previsão das contas fixas', async () => {
      const coberto = maintenanceCoveredThrough();
      if (coberto != null && coberto >= horizon) { previsaoFeita = true; return; }
      await svc.recurrences.runForecast();
      previsaoFeita = true;
    }],
    // v21 (bug 2): previsões à vista (data futura) vencidas viram efetivadas
    ['promoção de pendências', () => runMaintenanceOncePerDay('promocao-pendencias', () => svc.transactions.promoteDuePendings())],
    // v42: gera/atualiza as PREVISÕES da poupança mensal (idempotente por plano/mês)
    ['previsão da poupança', () => runMaintenanceOncePerDay('previsao-poupanca', () => svc.savings.generateForecast())],
    // parcelado anual: só se a poda não chegou nele (falha anterior)
    ['ciclo anual do parcelado', async () => { if (!cicloAnualFeito) { await svc.installments.ensureYearlyCycles(); cicloAnualFeito = true; } }],
  ];
  for (const [nome, rodar] of rotinas) {
    const t0 = Date.now();
    try {
      await rodar();
      // v22 (OBSERVABILIDADE): rotina lenta aparece no log — o sweep das
      // recorrências e o forecast são os primeiros suspeitos quando o nº de
      // fixas/parcelados cresce.
      const ms = Date.now() - t0;
      if (ms > 250) console.info(`[services] arranque: ${nome} levou ${ms}ms`);
    } catch (err) {
      console.warn(`[services] arranque: ${nome} falhou (segue):`, err);
    }
  }
  if (previsaoFeita && cicloAnualFeito && parcelasFeitas) markMaintenanceCovered(horizon);
}

/** Singleton do app (lazy) — seguro de chamar em qualquer screen. */
export function getServices(): Services {
  if (singleton) return singleton;

  const deferred = new DeferredDriver();
  // v191: preferências no MMKV (leitura instantânea) — o SQLite continua
  // espelhado (backup + gatilhos) e a sincronização inicial roda no bootstrap.
  const settingsStore = new MmkvSettingsStore();
  const core = buildServices(deferred, { settingsStore });

  let readyResolve: () => void = () => {};
  let readyReject: (reason?: unknown) => void = () => {};
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });

  singleton = { ...core, db: deferred, ready };

  (async () => {
    // Imports dinâmicos: núcleo de domínio permanece livre de dependências Expo nos testes
    const { openAppDatabase } = require('../db') as typeof import('../db');
    const driver = await openAppDatabase();
    deferred.setReal(driver);
    // v191: sincroniza as preferências do SQLite para o MMKV (primeira
    // abertura após a atualização e após restaurar backup) — uma consulta
    // por abertura; a troca de mês lê só do MMKV.
    await syncSettingsFromSqlite(driver, settingsStore).catch((err) => {
      console.warn('[services] sync de preferências para o MMKV falhou (segue):', err);
    });
    // v86 (MELHORIA): o app NÃO apaga mais os dados a cada abertura.
    //  A limpeza do arranque (v83) existia para "ir testando do zero", mas
    //  custava caro (apagar e recriar tudo em toda abertura) e impedia o app
    //  de guardar qualquer histórico.
    // v88: a preferência "Começar do zero a cada abertura" foi REMOVIDA (o
    //  usuário achou confuso). Os dados NUNCA são apagados sozinhos ao abrir o
    //  app — quem quiser, usa o botão "Começar do zero agora" (Ajustes › Dados).
    //  O schema e a versão das migrações permanecem em qualquer caso.
    // v81 (DESEMPENHO): o `ready` libera a UI JÁ COM O BANCO PRONTO (abertura +
    // migrações + limpeza). As rotinas pesadas passam a rodar em background,
    // DEPOIS da 1ª tela — o app abre sem esperar por elas.
    readyResolve();
    void runStartupRoutines(singleton!);
  })().catch((err) => {
    console.error('[services] bootstrap error', err);
    readyReject(err);
  });

  return singleton;
}
