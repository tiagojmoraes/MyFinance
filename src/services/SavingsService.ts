/**
 * SavingsService (v42) — MODO POUPANÇA (pedido do usuário).
 *
 * Duas formas de criar (confirmadas pelo usuário):
 *  · MONTHLY — valor fixo por mês (se repete até desativar): todo mês nasce
 *    uma PREVISÃO (transferência PENDING origem→destino no dia escolhido),
 *    mesma mecânica das contas fixas. Quando a data chega, o app promove
 *    sozinho (promoteDuePendings) e a transferência passa a ser EFETIVADA.
 *  · CLOSING — no FECHAMENTO do mês, a sobra prevista após Orçamento,
 *    Programação de Compras e Poupança Mensal, se POSITIVA, vira a estimativa;
 *    o usuário CONFIRMA no card do Fluxo (ou na tela Poupança).
 *
 * Card no Fluxo (recolhido → expandir):
 *  · PREVISÃO  = soma do programado do mês visto (mensal + estimativas);
 *  · EFETIVADO = soma das transferências já CONFIRMADAS do mês;
 *  · FALTA     = previsto − efetivado (decisão "Meta soma").
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { nowIso, todaySP, spDateOfIso, monthOf, monthAdd, dayInMonth, lastDayNumberOf, monthRange } from '../lib/dates';
import { BalanceService } from './BalanceService';
import { TransactionService } from './TransactionService';
import { BudgetService } from './BudgetService';
import { WishlistService } from './WishlistService';
import { SettingsService, SqliteSettingsStore, SETTING_KEYS } from './SettingsService';
import { remainderAfterWishlistAtMonthEnd } from '../lib/monthEndBalance';
import { VersionedCache } from '../lib/versionedCache';

export type SavingsMode = 'MONTHLY' | 'CLOSING';

export interface SavingsPlanRow {
  id: string;
  mode: SavingsMode;
  amount_cents: number | null;
  day_of_month: number | null;
  source_account_id: string | null;
  target_account_id: string | null;
  is_active: number;
  created_at: string;
  source_name: string | null;
  target_name: string | null;
}

/** Ocorrência mensal da poupança (previsão ou efetivada). */
export interface SavingsEntryView {
  id: string;
  planId: string | null;
  month: string;
  kind: SavingsMode;
  amountCents: number;
  /** Estado REAL: a transferência CONFIRMED já é efetivada (entrou no saldo). */
  effected: boolean;
  transactionId: string | null;
  date: string | null;
  description: string | null;
}

export interface SavingsMonthOverview {
  entries: SavingsEntryView[];
  /** Programado do mês vindo de PREVISÕES/EFETIVADAS (transferências do plano). */
  plannedCents: number;
  /**
   * v69 (BUG "R$ 0,00 no cabeçalho") — PROGRAMADO p/ poupança do mês:
   * previsões do mês + ESTIMATIVA do fechamento (o saldo que SOBRARIA no fim
   * do mês quando a modalidade "Fechamento do mês" está cadastrada — antes do
   * usuário confirmar, o número já aparece aqui).
   */
  programadoCents: number;
  /** Transferências efetivadas do mês ("Já transferido p/ poupança"). */
  effectedCents: number;
  /** v69 — "Falta transferir" = programado − já transferido (nunca negativo). */
  remainingCents: number;
  /** Estimativa do fechamento do mês (saldo previsto final, se > 0 e ainda não confirmada). */
  closingSuggestion: { amountCents: number } | null;
  /**
   * v70 (BUG 1.3) — primeiro mês regido pela modalidade "Fechamento do Mês"
   * (mês de criação do plano CLOSING mais antigo ativo). Nos meses ANTERIORES
   * o saldo carregado é histórico real; dos meses A PARTIR deste em diante, o
   * saldo carregado foi RETIDO para a poupança e o "Saldo do dia Previsto"
   * não pode começar com ele. null = não há plano CLOSING ativo.
   */
  closingSinceMonth: string | null;
  /** v68 — PLANOS CADASTRADOS (o card do Fluxo mostra cada um):
   *  nome (conta destino), modalidade, valor e guardado/falta NO MÊS. */
  plans: SavingsPlanView[];
}

/** v68 — plano cadastrado com os números do mês visto. */
export interface SavingsPlanView {
  planId: string;
  mode: SavingsMode;
  /** Nome de exibição (a conta de destino dá o nome — plano não tem título). */
  name: string;
  /** "Mensal (todo dia X)" ou "Fechamento do mês". */
  modalityLabel: string;
  /** Valor cadastrado (CLOSING = null — vira o restante do mês). */
  amountCents: number | null;
  dayOfMonth: number | null;
  /** Já guardado no mês visto (transferências CONFIRMADAS do plano). */
  guardadoCents: number;
  /** Falta guardar no mês (programado − guardado). */
  faltaCents: number;
  /** v90 — `YYYY-MM` de criação do plano. O Fluxo ESCONDE o card de Poupança
   *  em meses anteriores a este (era fonte de confusão: o usuário via um card
   *  com "N plano(s) cadastrado(s)" mesmo em meses onde o plano não existia). */
  createdMonth: string;
}

const FORECAST_MONTHS_AHEAD = 24;

export class SavingsService {
  private balance: BalanceService;
  private budgets: BudgetService;
  private wishlist: WishlistService;
  private settings: SettingsService;
  /** v16: livro-razão mensal (injetado opcionalmente pelo grafo principal). */
  private monthLedger: import('./MonthLedgerService').MonthLedgerService | undefined;
  // v98 — DESEMPENHO DO FLUXO: memo por mês + `dataVersion` opcional.
  private overviewCache = new VersionedCache<SavingsMonthOverview>();
  private adjustCache = new VersionedCache<{ previsto: Record<string, number>; efetivado: Record<string, number> }>();
  private remainderCache = new VersionedCache<number>();
  private closingSuggestionCache = new VersionedCache<{ amountCents: number } | null>();

  constructor(
    private db: DbDriver,
    private transactions: TransactionService,
    balance?: BalanceService,
    /** v16: livro-razão — fonte da "sobra antes do fechamento" do mês. */
    monthLedger?: import('./MonthLedgerService').MonthLedgerService
  ) {
    this.balance = balance ?? new BalanceService(db);
    this.budgets = new BudgetService(db);
    this.wishlist = new WishlistService(db, transactions, this.balance);
    this.settings = new SettingsService(new SqliteSettingsStore(db));
    this.monthLedger = monthLedger;
  }

  /**
   * v16: injeta o livro-razão DEPOIS da construção (evita ciclo no grafo
   * de serviços: MonthLedgerService depende de Savings, Savings depende
   * de MonthLedger). Quando ausente, `computeMonthEndRemainderBefore-
   * Closing` cai para o cálculo legado (compat com testes puros).
   */
  hydrateLedger(ml: import('./MonthLedgerService').MonthLedgerService): void {
    this.monthLedger = ml;
  }
  private async markLedgerDirty(): Promise<void> {
    await this.monthLedger?.markDirty(monthOf(todaySP()));
  }

  /**
   * v191: injeta o serviço de preferências do app (MMKV) DEPOIS da
   * construção — os testes, que não injetam, seguem no SQLite.
   */
  hydrateSettings(svc: SettingsService): void {
    this.settings = svc;
  }

  // ------------------------------------------------------------- planos ----

  /** Primeiro mês com plano (mês SP da criação). */
  async firstMonth(): Promise<string | null> {
    const rows = await this.db.getAllAsync<{ created_at: string }>(
      'SELECT created_at FROM savings_plans'
    );
    let m: string | null = null;
    for (const r of rows) {
      const cm = monthOf(spDateOfIso(r.created_at));
      if (!m || cm < m) m = cm;
    }
    return m;
  }

  async listPlans(): Promise<SavingsPlanRow[]> {
    return this.db.getAllAsync<SavingsPlanRow>(
      `SELECT sp.id, sp.mode, sp.amount_cents, sp.day_of_month,
              sp.source_account_id, sp.target_account_id, sp.is_active, sp.created_at,
              a.name AS source_name, b.name AS target_name
         FROM savings_plans sp
         LEFT JOIN accounts a ON a.id = sp.source_account_id
         LEFT JOIN accounts b ON b.id = sp.target_account_id
        ORDER BY sp.created_at DESC`
    );
  }

  /** Plano MENSAL: valor todo mês no dia escolhido (origem → destino). */
  async createMonthlyPlan(input: {
    amountCents: number;
    dayOfMonth: number;
    fromAccountId: string;
    toAccountId: string;
  }): Promise<string> {
    if (input.amountCents <= 0) throw new Error('O valor da poupança deve ser maior que zero');
    if (!input.dayOfMonth || input.dayOfMonth < 1 || input.dayOfMonth > 31)
      throw new Error('Dia do mês deve estar entre 1 e 31');
    if (input.fromAccountId === input.toAccountId)
      throw new Error('A conta de origem e o destino devem ser diferentes');
    const id = await this.db.transactionAsync(async () => {
      const id = genId();
      await this.db.runAsync(
        `INSERT INTO savings_plans (id, mode, amount_cents, day_of_month, source_account_id, target_account_id, is_active, created_at)
         VALUES (?, 'MONTHLY', ?, ?, ?, ?, 1, ?)`,
        [id, input.amountCents, Math.trunc(input.dayOfMonth), input.fromAccountId, input.toAccountId, nowIso()]
      );
      await this.generateForecast(todaySP());
      return id;
    });
    await this.markLedgerDirty();
    return id;
  }

  /** Plano FECHAMENTO DE MÊS: o saldo previsto positivo no último lançamento vira estimativa. */
  async createClosingPlan(input: { fromAccountId: string; toAccountId: string }): Promise<string> {
    if (input.fromAccountId === input.toAccountId)
      throw new Error('A conta de origem e o destino devem ser diferentes');
    const id = await this.db.transactionAsync(async () => {
      const id = genId();
      await this.db.runAsync(
        `INSERT INTO savings_plans (id, mode, amount_cents, day_of_month, source_account_id, target_account_id, is_active, created_at)
         VALUES (?, 'CLOSING', NULL, NULL, ?, ?, 1, ?)`,
        [id, input.fromAccountId, input.toAccountId, nowIso()]
      );
      return id;
    });
    await this.markLedgerDirty();
    return id;
  }

  async setActive(planId: string, active: boolean): Promise<void> {
    await this.db.runAsync('UPDATE savings_plans SET is_active = ? WHERE id = ?', [active ? 1 : 0, planId]);
    if (active) await this.generateForecast(todaySP());
    await this.markLedgerDirty();
  }

  /** Exclui o plano e as ocorrências. Previsões (PENDING) são apagadas de vez;
   *  transferências já CONFIRMADAS ficam no histórico do Fluxo. */
  async removePlan(planId: string): Promise<void> {
    await this.db.transactionAsync(async () => {
      const pend = await this.db.getAllAsync<{ transaction_id: string | null }>(
        `SELECT transaction_id FROM savings_entries
          WHERE plan_id = ? AND transaction_id IS NOT NULL
            AND transaction_id IN (SELECT id FROM transactions WHERE status = 'PENDING')`,
        [planId]
      );
      await this.db.runAsync('DELETE FROM savings_entries WHERE plan_id = ?', [planId]);
      for (const row of pend) {
        if (!row.transaction_id) continue;
        await this.db.runAsync('DELETE FROM financial_moves WHERE transaction_id = ?', [row.transaction_id]);
        await this.db.runAsync('DELETE FROM transactions WHERE id = ?', [row.transaction_id]);
      }
      await this.db.runAsync('DELETE FROM savings_plans WHERE id = ?', [planId]);
    });
    await this.markLedgerDirty();
  }

  // ------------------------------------------------- previsão mensal ----

  /**
   * v35 — Gera as PREVISÕES dos planos MENSAL ativos (idempotente — UNIQUE por
   * plano/mês). Janela: do mês CORRENTE até +24 meses, igual ao padrão das
   * contas fixas. Dias 29/30/31 em mês curto caem no ÚLTIMO dia.
   *
   * v35 (bug do usuário: plano criado em 29/11 com dias 2, 16 e 29 criava TRÊS
   * transferências no mesmo dia — as dos dias 2 e 16 retroativas e já
   * EFETIVADAS, porque `createTransfer` marca data passada como CONFIRMED):
   * a data de inclusão do plano manda. No MÊS CORRENTE só nasce a previsão
   * cujo dia ainda não passou (`date >= today`); os dias anteriores começam a
   * valer no mês SEGUINTE. Antes da v35 o mês corrente sempre recebia as três.
   */
  async generateForecast(today?: string): Promise<number> {
    const todayYmd = today ?? todaySP();
    const curMonth = monthOf(todayYmd);
    // Rodada 3 (2026-12-25): em lote — contas vêm na mesma leitura dos
    // planos e o que já existe na janela inteira vem em UMA consulta.
    // Antes: 1 leitura de contas + 25 de existência POR PLANO, em toda
    // abertura, mesmo sem criar previsão nenhuma. Mesma ordem de
    // criação (plano a plano, mês a mês) e mesmo erro de plano sem
    // conta de origem/destino, no mesmo ponto do laço de antes.
    const plans = await this.db.getAllAsync<{
      id: string; amount_cents: number | null; day_of_month: number | null;
      source_account_id: string | null; target_account_id: string | null;
    }>(
      `SELECT id, amount_cents, day_of_month, source_account_id, target_account_id FROM savings_plans
        WHERE mode = 'MONTHLY' AND is_active = 1
          AND amount_cents IS NOT NULL AND day_of_month IS NOT NULL`
    );
    const existing = new Set<string>();
    if (plans.length > 0) {
      const rows = await this.db.getAllAsync<{ plan_id: string; month: string }>(
        `SELECT plan_id, month FROM savings_entries
          WHERE kind = 'MONTHLY' AND month >= ? AND month <= ?
            AND plan_id IN (${plans.map(() => '?').join(',')})`,
        [curMonth, monthAdd(curMonth, FORECAST_MONTHS_AHEAD), ...plans.map((p) => p.id)] as never
      );
      for (const r of rows) existing.add(`${r.plan_id}|${r.month}`);
    }
    let created = 0;
    for (const plan of plans) {
      if (!plan.source_account_id || !plan.target_account_id)
        throw new Error('Plano de poupança sem conta de origem/destino');
      const day = Math.min(31, Math.max(1, plan.day_of_month ?? 1));
      for (let i = 0; i <= FORECAST_MONTHS_AHEAD; i++) {
        const month = monthAdd(curMonth, i);
        const date = dayInMonth(month, day);
        // v35 — data de inclusão: dia já passado no mês corrente não retroage.
        if (month === curMonth && date < todayYmd) continue;
        if (existing.has(`${plan.id}|${month}`)) continue;
        const tx = await this.transactions.createTransfer({
          fromAccountId: plan.source_account_id!,
          toAccountId: plan.target_account_id!,
          amountCents: plan.amount_cents!,
          date,
          description: 'Poupança mensal',
        });
        await this.db.runAsync(
          `INSERT INTO savings_entries (id, plan_id, month, kind, amount_cents, status, transaction_id, created_at)
           VALUES (?, ?, ?, 'MONTHLY', ?, 'FORECAST', ?, ?)`,
          [genId(), plan.id, month, plan.amount_cents!, tx.id, nowIso()]
        );
        created++;
      }
    }
    return created;
  }

  /**
   * v35 — Poupança MENSAL do mês: soma das entries MONTHLY (plano ativo ou
   * órfã). Sem entry, cai nos planos MONTHLY ativos, mas respeitando a data
   * de inclusão: no mês CORRENTE só conta o plano cujo dia ainda não passou
   * (`dia >= hoje`) — o dia passado não retroage; meses futuros contam inteiro.
   * Planos criados DEPOIS do mês consultado não entram. Fonte única do
   * MonthLedgerService (mata o fallback que descontava plano de dia já passado).
   */
  async monthlyTotalForMonth(month: string): Promise<number> {
    const savingsOn = await this.settings.getBool(SETTING_KEYS.poupancaAtivado, false);
    if (!savingsOn) return 0;
    const row = await this.db.getFirstAsync<{ total: number | null }>(
      `SELECT COALESCE(SUM(se.amount_cents), 0) AS total
         FROM savings_entries se
         LEFT JOIN savings_plans sp ON sp.id = se.plan_id
        WHERE se.month = ? AND se.kind = 'MONTHLY'
          AND (se.plan_id IS NULL OR sp.is_active = 1)`,
      [month]
    );
    if (row?.total && row.total > 0) return row.total;
    const todayYmd = todaySP();
    const curMonth = monthOf(todayYmd);
    const plans = await this.db.getAllAsync<{ amount_cents: number | null; day_of_month: number | null; created_at: string }>(
      `SELECT amount_cents, day_of_month, created_at FROM savings_plans
        WHERE mode = 'MONTHLY' AND is_active = 1 AND amount_cents IS NOT NULL`
    );
    let total = 0;
    for (const pl of plans) {
      const createdYmd = spDateOfIso(pl.created_at);
      if (monthOf(createdYmd) > month) continue;
      // v58 — no MÊS DE CRIAÇÃO do plano só conta o dia a partir da inclusão
      // (plano criado em 30/11 com dias 2 e 16 NÃO existe em novembro, nem depois
      // que novembro virou mês passado).
      if (monthOf(createdYmd) === month) {
        const dayC = Math.min(31, Math.max(1, pl.day_of_month ?? 1));
        if (dayInMonth(month, dayC) < createdYmd) continue;
      }
      if (month === curMonth) {
        const day = Math.min(31, Math.max(1, pl.day_of_month ?? 1));
        if (dayInMonth(month, day) < todayYmd) continue;
      }
      total += pl.amount_cents ?? 0;
    }
    return total;
  }

  /** Poupança mensal de uma faixa em 2 consultas (livro em cadeia):
   *  mesma regra de monthlyTotalForMonth, entries agrupadas por mês. */
  async monthlyTotalsRange(
    fromMonth: string,
    toMonth: string,
    opts?: {
      /** quem chamou já leu a flag (livro): não reler a preferência. */
      savingsOn?: boolean;
      /** planos MONTHLY ativos já lidos (listPlans do livro): não reler. */
      plans?: Array<{ amount_cents: number | null; day_of_month: number | null; created_at: string }>;
    }
  ): Promise<Map<string, number>> {
    const months: string[] = [];
    for (let m = fromMonth; m <= toMonth; m = monthAdd(m, 1)) months.push(m);
    const out = new Map(months.map((m) => [m, 0]));
    const savingsOn = opts?.savingsOn ?? await this.settings.getBool(SETTING_KEYS.poupancaAtivado, false);
    if (!savingsOn) return out;
    const entryRows = await this.db.getAllAsync<{ month: string; total: number | null }>(
      `SELECT se.month AS month, COALESCE(SUM(se.amount_cents), 0) AS total
         FROM savings_entries se
         LEFT JOIN savings_plans sp ON sp.id = se.plan_id
        WHERE se.month >= ? AND se.month <= ? AND se.kind = 'MONTHLY'
          AND (se.plan_id IS NULL OR sp.is_active = 1)
        GROUP BY se.month`, [fromMonth, toMonth]);
    const entryByMonth = new Map(entryRows.map((r) => [r.month, r.total ?? 0]));
    const plans = opts?.plans ?? await this.db.getAllAsync<{ amount_cents: number | null; day_of_month: number | null; created_at: string }>(
      `SELECT amount_cents, day_of_month, created_at FROM savings_plans
        WHERE mode = 'MONTHLY' AND is_active = 1 AND amount_cents IS NOT NULL`);
    const todayYmd = todaySP();
    const curMonth = monthOf(todayYmd);
    for (const month of months) {
      const entryTotal = entryByMonth.get(month) ?? 0;
      if (entryTotal > 0) { out.set(month, entryTotal); continue; }
      let total = 0;
      for (const pl of plans) {
        const createdYmd = spDateOfIso(pl.created_at);
        if (monthOf(createdYmd) > month) continue;
        if (monthOf(createdYmd) === month) {
          const dayC = Math.min(31, Math.max(1, pl.day_of_month ?? 1));
          if (dayInMonth(month, dayC) < createdYmd) continue;
        }
        if (month === curMonth) {
          const day = Math.min(31, Math.max(1, pl.day_of_month ?? 1));
          if (dayInMonth(month, day) < todayYmd) continue;
        }
        total += pl.amount_cents ?? 0;
      }
      out.set(month, total);
    }
    return out;
  }

  // ------------------------------------------------ fechamento do mês ----

  /**
   * v70 (BUG 1.2) — RECALCULO do Fechamento Mensal NA HORA.
   *
   * A transferência confirmada no fechamento é uma ESTIMATIVA congelada no dia
   * em que o usuário tocou no botão. Se depois ele editar qualquer lançamento
   * (data, valor), criar, excluir ou transferir, a estimativa fica ANTIGA —
   * o valor ficava TRAVADO. Esta rotina refaz o cálculo sempre que o mês é
   * lido (Fluxo/Poupança recarregam a cada mudança de dados):
   *  · transferência ainda PENDENTE → o valor é atualizado para o saldo
   *    previsto no último lançamento do mês SEM a própria transferência (o que sobrar de
   *    verdade é o que vira poupança);
   *  · saldo ficou ≤ 0 (não sobra nada para guardar) → a transferência
   *    pendente sai (nada é retido); se depois sobrar de novo, a sugestão
   *    volta a aparecer no card para o usuário confirmar;
   *  · transferência já CONFIRMADA (mês fechado de verdade) → fica como
   *    histórico, ninguém mexe.
   * Roda DENTRO de getMonthOverview — qualquer alteração de data/valor/
   * lançamento/transferência dispara bump() → telas recarregam → recalcula.
   */
  async recalcClosing(month: string, dataVersion?: number): Promise<void> {
    const plan = await this.db.getFirstAsync<{ id: string; source_account_id: string | null; target_account_id: string | null }>(
      `SELECT id, source_account_id, target_account_id FROM savings_plans
        WHERE mode = 'CLOSING' AND is_active = 1 ORDER BY created_at DESC LIMIT 1`
    );
    if (!plan) return;
    const entry = await this.db.getFirstAsync<{ id: string; transaction_id: string | null; amount_cents: number }>(
      `SELECT id, transaction_id, amount_cents FROM savings_entries WHERE month = ? AND kind = 'CLOSING'`,
      [month]
    );
    if (!entry || !entry.transaction_id) return; // nada confirmado ainda — a sugestão já é calculada viva
    const tx = await this.db.getFirstAsync<{ id: string; status: string }>(
      'SELECT id, status FROM transactions WHERE id = ?',
      [entry.transaction_id]
    );
    if (!tx || tx.status !== 'PENDING') return; // executada/mês fechado = histórico

    const estimativa = await this.computeMonthEndRemainderBeforeClosing(month, entry.transaction_id, dataVersion);
    if (estimativa > 0) {
      if (estimativa === entry.amount_cents) return; // nada mudou
      // Atualiza o VALOR nos três lugares (transação, pernas do movimento e entrada)
      await this.db.transactionAsync(async () => {
        await this.db.runAsync('UPDATE transactions SET amount_cents = ? WHERE id = ?', [estimativa, entry.transaction_id!]);
        await this.db.runAsync('UPDATE savings_entries SET amount_cents = ? WHERE id = ?', [estimativa, entry.id]);
        // pernas: a leg DEBIT da origem e o CRÉDITO do destino (sem filtro de
        // status — futura nasce VOIDED, executada fica CONFIRMED)
        await this.db.runAsync(
          `UPDATE financial_moves SET amount_cents = ? WHERE transaction_id = ?`,
          [estimativa, entry.transaction_id!]
        );
      });
    } else {
      // Não sobrou nada para guardar — a transferência pendente sai (nada retido).
      // v70: ORDEM IMPORTA — a entrada referencia a transação (FK): sai antes.
      await this.db.transactionAsync(async () => {
        await this.db.runAsync('DELETE FROM savings_entries WHERE id = ?', [entry.id]);
        await this.db.runAsync('DELETE FROM financial_moves WHERE transaction_id = ?', [entry.transaction_id!]);
        await this.db.runAsync('DELETE FROM transactions WHERE id = ?', [entry.transaction_id!]);
      });
    }
    // v98 — recalcClosing mexe em `financial_moves` sem `bump()`:
    // invalida o cache do saldo por dia para que a próxima leitura (sem
    // mudança de dataVersion) recalcule com os valores novos.
    this.balance.invalidateDaily(month);
    // Idem para os caches desta própria classe: o conjunto de entries mudou.
    this.overviewCache.invalidate(`overview|${month}`);
    this.closingSuggestionCache.invalidate(`closingSuggestion|${month}`);
    this.adjustCache.invalidate(`adjust|${month}`);
  }

  /**
   * Estimativa do FECHAMENTO: sobra após os níveis anteriores da hierarquia;
   * positiva e ainda sem estimativa confirmada no mês → sugerir.
   */
  async getClosingSuggestion(month: string, dataVersion?: number): Promise<{ amountCents: number } | null> {
    return this.closingSuggestionCache.get(
      `closingSuggestion|${month}`,
      dataVersion,
      async () => this.computeClosingSuggestion(month, dataVersion)
    );
  }

  private async computeClosingSuggestion(
    month: string,
    dataVersion?: number,
    // Quem já leu a lista de planos e as entradas do mês (overview)
    // passa o fato pronto: derivar da lista evita 2 consultas por
    // leitura do card. Sem preloaded, consulta como antes.
    preloaded?: { hasClosingPlan: boolean; hasConfirmedEntry: boolean }
  ): Promise<{ amountCents: number } | null> {
    const hasClosingPlan = preloaded
      ? preloaded.hasClosingPlan
      : !!(await this.db.getFirstAsync<{ id: string }>(
          `SELECT id FROM savings_plans WHERE mode = 'CLOSING' AND is_active = 1 LIMIT 1`
        ));
    if (!hasClosingPlan) return null;
    const confirmed = preloaded
      ? preloaded.hasConfirmedEntry
      : !!(await this.db.getFirstAsync<{ id: string }>(
          `SELECT id FROM savings_entries WHERE month = ? AND kind = 'CLOSING'`,
          [month]
        ));
    if (confirmed) return null;
    const finalBalance = await this.monthEndRemainderBeforeClosing(month, undefined, dataVersion);
    if (finalBalance <= 0) return null;
    return { amountCents: finalBalance };
  }

  // v98 — memo com `dataVersion` opcional; o resto da função é o cálculo real.
  // Quando a versão não é passada, sempre recalcula (compat com testes).
  private async monthEndRemainderBeforeClosing(
    month: string,
    closingTransactionId?: string,
    dataVersion?: number
  ): Promise<number> {
    const cacheKey = `remainder|${month}|${closingTransactionId ?? ''}|${dataVersion ?? 'noversion'}`;
    return this.remainderCache.get(cacheKey, dataVersion, async () =>
      this.computeMonthEndRemainderBeforeClosing(month, closingTransactionId, dataVersion)
    );
  }

  private async computeMonthEndRemainderBeforeClosing(
    month: string,
    closingTransactionId?: string,
    dataVersion?: number
  ): Promise<number> {
    // v16: o livro-razão (MonthLedgerService) já computa a hierarquia
    // uma vez por mês e persiste o resultado. Aqui só LEMOS:
    //   balance_before_prev_cents = saldo antes da hierarquia (lado Previsto)
    //   budget_remaining_cents    = orçado − gasto (consumo da capacidade)
    //   wishlist_allocated_cents   = quanto a Programação cobriu no mês
    //   savings_monthly_cents      = poupança mensal debitada
    // → resto = balance_before_prev - budget_remaining - wishlist_allocated - monthly_savings
    const ledgerRow = this.monthLedger
      ? await this.monthLedger.getMonthLedgerSummary(month)
      : null;
    if (ledgerRow) {
      // O `closingTransferRestore` continua sendo calculado fora do ledger:
      // é uma transferência REAL (que ABATEU o saldo_base) e precisa ser
      // somada de volta para que a sugestão reflita o saldo "como se a
      // transferência não tivesse acontecido".
      let closingTransferRestore = 0;
      const savingsOn = await this.settings.getBool(SETTING_KEYS.poupancaAtivado, false);
      if (!savingsOn && closingTransactionId) {
        const impact = await this.db.getFirstAsync<{ net: number }>(
          `SELECT COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END), 0) AS net
             FROM financial_moves fm
            WHERE fm.transaction_id = ? AND fm.account_id IN (
              SELECT id FROM accounts WHERE include_in_general_balance = 1 AND archived_at IS NULL
            )`,
          [closingTransactionId]
        );
        closingTransferRestore = Math.abs(Math.min(0, impact?.net ?? 0));
      }
      // saldo_antes_da_hierarquia + reposição da transferência
      const balanceCents = ledgerRow.balanceBeforePrevCents + closingTransferRestore;
      return remainderAfterWishlistAtMonthEnd({
        balanceCents,
        budgetRemainingCents: ledgerRow.budgetRemainingCents,
        monthlySavingsCents: ledgerRow.savingsMonthlyCents,
        wishlistOutstandingCents: ledgerRow.wishlistAllocatedCents,
      });
    }

    // Fallback (testes ou versões pré-livro): mesma lógica legada.
    const [budgetsOn, savingsOn, wishlistOn, dual] = await Promise.all([
      this.settings.getBool(SETTING_KEYS.budgetsAtivado, false),
      this.settings.getBool(SETTING_KEYS.poupancaAtivado, false),
      this.settings.getBool(SETTING_KEYS.wishlistNaHome, false),
      this.balance.getDailyBalancesDual(month, dataVersion),
    ]);
    const lastActivityDate = await this.balance.getLastActivityDate(month, closingTransactionId);
    const targetDate = lastActivityDate ?? `${month}-${String(lastDayNumberOf(month)).padStart(2, '0')}`;
    const scope = await this.db.getAllAsync<{ id: string }>(
      'SELECT id FROM accounts WHERE include_in_general_balance = 1 AND archived_at IS NULL'
    );
    const scopeIds = scope.map((row) => row.id);
    // Transitória sincronizada uma vez para os dois números lerem o
    // mesmo retrato (antes ajuste e fechamento sincronizavam em paralelo).
    if (budgetsOn) await this.budgets.syncTransitoryEntries(undefined, { dataVersion }).catch(() => undefined);
    const [budgetSummary, budgetAdjust, transitoryClosingAdjust, savingsAdjust, monthlySavings, wishlistClasses] = await Promise.all([
      budgetsOn ? this.budgets.getMonthSummary(month, dataVersion) : Promise.resolve(null),
      budgetsOn ? this.budgets.getMonthFluxAdjust(month, scopeIds, dataVersion, { skipTransitorySync: true }) : Promise.resolve(null),
      // Transitória só no fechamento, junto do saldo do orçamento.
      budgetsOn && month >= monthOf(todaySP())
        ? this.budgets.getTransitoryClosingAdjustCents(month, { skipTransitorySync: true }) : Promise.resolve(0),
      savingsOn ? this.getMonthFluxAdjust(month, scopeIds, dataVersion) : Promise.resolve(null),
      savingsOn
        ? this.db.getFirstAsync<{ total: number }>(
            // v87: só entra a poupança de plano ATIVO (desligar o plano
            // precisa parar de mexer na sobra do fechamento do mês).
            `SELECT COALESCE(SUM(se.amount_cents), 0) AS total
               FROM savings_entries se
               LEFT JOIN savings_plans sp ON sp.id = se.plan_id
              WHERE se.month = ? AND se.kind = 'MONTHLY'
                AND (se.plan_id IS NULL OR sp.is_active = 1)`,
            [month]
          )
        : Promise.resolve(null),
      wishlistOn ? this.wishlist.listOpen(dataVersion) : Promise.resolve([]),
    ]);
    let closingTransferRestore = 0;
    if (!savingsOn && closingTransactionId) {
      const impact = await this.db.getFirstAsync<{ net: number }>(
        `SELECT COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END), 0) AS net
           FROM financial_moves fm
          WHERE fm.transaction_id = ? AND fm.account_id IN (
            SELECT id FROM accounts WHERE include_in_general_balance = 1 AND archived_at IS NULL
          )`,
        [closingTransactionId]
      );
      closingTransferRestore = Math.abs(Math.min(0, impact?.net ?? 0));
    }
    const wishlistOutstandingCents = wishlistClasses.reduce(
      (sum, cls) => sum + cls.items.reduce((itemsSum, item) => itemsSum + item.faltaCents, 0),
      0
    );
    return remainderAfterWishlistAtMonthEnd({
      balanceCents: (dual.previsto[targetDate] ?? 0)
        + (budgetAdjust?.previsto[targetDate] ?? 0)
        + transitoryClosingAdjust
        + (savingsAdjust?.previsto[targetDate] ?? 0)
        + (budgetAdjust?.efetivado[targetDate] ?? 0)
        + (savingsAdjust?.efetivado[targetDate] ?? 0)
        + closingTransferRestore,
      // v58 — mês fechado não carrega o restante do orçamento (ver MonthLedgerService);
      // fechamento chumba saldo do orçamento + transitória (remaining − ajuste).
      budgetRemainingCents: month >= monthOf(todaySP())
        ? (budgetSummary?.remainingCents ?? 0) - transitoryClosingAdjust : 0,
      monthlySavingsCents: monthlySavings?.total ?? 0,
      wishlistOutstandingCents,
    });
  }

  /** Confirma a estimativa do fechamento: cria a transferência (previsão se futura). */
  async confirmClosing(month: string, amountCents: number): Promise<void> {
    const plan = await this.db.getFirstAsync<{ id: string; source_account_id: string | null; target_account_id: string | null }>(
      `SELECT id, source_account_id, target_account_id FROM savings_plans
        WHERE mode = 'CLOSING' AND is_active = 1 ORDER BY created_at DESC LIMIT 1`
    );
    if (!plan || !plan.source_account_id || !plan.target_account_id)
      throw new Error('Nenhum plano de fechamento de mês ativo — cadastre em Ações › Poupança');
    if (amountCents <= 0) throw new Error('Estimativa deve ser maior que zero');
    await this.db.transactionAsync(async () => {
      const already = await this.db.getFirstAsync<{ id: string }>(
        `SELECT id FROM savings_entries WHERE month = ? AND kind = 'CLOSING'`,
        [month]
      );
      if (already) throw new Error('A estimativa deste mês já foi confirmada');
      const date = dayInMonth(month, lastDayNumberOf(month));
      const tx = await this.transactions.createTransfer({
        fromAccountId: plan.source_account_id!,
        toAccountId: plan.target_account_id!,
        amountCents,
        date,
        description: 'Poupança · fechamento do mês',
      });
      await this.db.runAsync(
        `INSERT INTO savings_entries (id, plan_id, month, kind, amount_cents, status, transaction_id, created_at)
         VALUES (?, ?, ?, 'CLOSING', ?, 'FORECAST', ?, ?)`,
        [genId(), plan.id, month, amountCents, tx.id, nowIso()]
      );
    });
  }

  /**
   * v94 — Botão "Efetivar" do card Poupança expandido, confirmando SOMENTE o
   * Fechamento do Mês (recurso pedido pelo usuário). Comportamento:
   *  · se já existe estimativa CONFIRMADA (entrada CLOSING do mês) com transação
   *    PENDING, efetiva a transferência (`setTransferStatus(true)`);
   *  · se NÃO existe ainda e há plano CLOSING ativo + sobra positiva, cria a
   *    transferência do fechamento (via `confirmClosing`) e a efetiva;
   *  · sem plano CLOSING ativo ou sem sobra — `efetivadas` = 0, sem efeito.
   * Devolve o número de transferências CONFIRMADAS pelo usuário (0 ou 1) para
   * que a tela saiba se deve mostrar aviso.
   */
  async efetivarFechamento(month: string): Promise<{ efetivadas: number; amountCents: number }> {
    // 1) já existe entrada CLOSING para o mês? Efetiva o movimento pendente.
    const row = await this.db.getFirstAsync<{
      id: string;
      amount_cents: number;
      transaction_id: string | null;
      tx_status: string | null;
    }>(
      `SELECT se.id, se.amount_cents, se.transaction_id, t.status AS tx_status
         FROM savings_entries se
         LEFT JOIN transactions t ON t.id = se.transaction_id
        WHERE se.month = ? AND se.kind = 'CLOSING'`,
      [month]
    );
    if (row?.transaction_id) {
      if (row.tx_status !== 'CONFIRMED') {
        await this.transactions.setTransferStatus(row.transaction_id, true);
      }
      return { efetivadas: 1, amountCents: row.amount_cents };
    }
    // 2) sem entrada: pega a SUGESTÃO viva (sobra prevista após hierarquia) e
    //    cria+efetiva a transferência de fechamento.
    const suggestion = await this.getClosingSuggestion(month);
    if (!suggestion) return { efetivadas: 0, amountCents: 0 };
    await this.confirmClosing(month, suggestion.amountCents);
    const created = await this.db.getFirstAsync<{ transaction_id: string | null }>(
      `SELECT transaction_id FROM savings_entries
        WHERE month = ? AND kind = 'CLOSING'`,
      [month]
    );
    if (created?.transaction_id) {
      await this.transactions.setTransferStatus(created.transaction_id, true);
    }
    return { efetivadas: 1, amountCents: suggestion.amountCents };
  }

  // ------------------------------------------------------- resumo ----

  /** Resumo do mês para o card no Fluxo (previsão · falta · efetivadas). */
  // v98 — memo por mês + `dataVersion`. O `recalcClosing` interno invalida o
  // cache após escrever (a transferência do fechamento pode mudar de valor).
  async getMonthOverview(month: string, dataVersion?: number): Promise<SavingsMonthOverview> {
    return this.overviewCache.get(`overview|${month}`, dataVersion, async () =>
      this.computeMonthOverview(month, dataVersion)
    );
  }

  private async computeMonthOverview(month: string, dataVersion?: number): Promise<SavingsMonthOverview> {
    // v70 (BUG 1.2) — RECALCULO NA HORA do Fechamento Mensal: com plano CLOSING
    // ativo e estimativa já confirmada (transferência pendente), o valor é
    // refeito A CADA leitura — alterou data/valor/lançamento/transferência →
    // o número acompanha (nada de valor travado/antigo). Antes de ler qualquer
    // coisa: as leituras abaixo já saem atualizadas.
    try {
      await this.recalcClosing(month, dataVersion);
    } catch {
      // recálculo é best-effort — nunca derruba o resumo
    }
    const rows = await this.db.getAllAsync<{
      id: string;
      plan_id: string | null;
      month: string;
      kind: SavingsMode;
      amount_cents: number;
      transaction_id: string | null;
      tx_status: string | null;
      tx_date: string | null;
      tx_description: string | null;
    }>(
      `SELECT se.id, se.plan_id, se.month, se.kind, se.amount_cents,
              se.transaction_id, t.status AS tx_status,
              t.occurred_on AS tx_date, t.description AS tx_description
         FROM savings_entries se
         LEFT JOIN transactions t ON t.id = se.transaction_id
        WHERE se.month = ?
        ORDER BY t.occurred_on`,
      [month]
    );
    const entries: SavingsEntryView[] = rows.map((r) => ({
      id: r.id,
      planId: r.plan_id,
      month: r.month,
      kind: r.kind,
      amountCents: r.amount_cents,
      effected: r.tx_status === 'CONFIRMED',
      transactionId: r.transaction_id,
      date: r.tx_date,
      description: r.tx_description,
    }));
    // v87 (BUG MÉDIA): o "programado" somava as entradas de planos DESATIVADOS
    // — o usuário desligava a poupança e o card do Fluxo continuava mostrando
    // "programado/falta" dela (e a sobra do fechamento do mês ficava
    // subtraída por um plano que nem existe mais).
    const planRows = await this.listPlans();
    const planosAtivos = new Set(planRows.filter((p) => p.is_active === 1).map((p) => p.id));
    const planned = entries
      .filter((e) => e.planId == null || planosAtivos.has(e.planId))
      .reduce((a, b) => a + b.amountCents, 0);
    const effectedEntries = entries.filter((e) => e.effected).reduce((a, b) => a + b.amountCents, 0);
    // v68 — planos cadastrados com os números do mês (nome, modalidade, valor,
    // guardado/falta) — é o que o card do Fluxo passa a mostrar ao expandir.
    const plans: SavingsPlanView[] = planRows
      .filter((p) => p.is_active === 1)
      .map((p) => {
        const own = entries.filter((e) => e.planId === p.id);
        const guardado = own.filter((e) => e.effected).reduce((a, b) => a + b.amountCents, 0);
        const programado = own.reduce((a, b) => a + b.amountCents, 0);
        return {
          planId: p.id,
          mode: p.mode,
          name: p.target_name ? `Poupança · ${p.target_name}` : 'Poupança',
          modalityLabel:
            p.mode === 'MONTHLY'
              ? `Mensal (todo dia ${p.day_of_month ?? 1})`
              : 'Fechamento do mês',
          amountCents: p.mode === 'MONTHLY' ? p.amount_cents : null,
          dayOfMonth: p.day_of_month,
          guardadoCents: guardado,
          faltaCents: Math.max(0, programado - guardado),
          // v90 — mês de criação do plano (esconde o card em meses anteriores).
          createdMonth: (p.created_at ?? '').slice(0, 7),
        };
      });
    // Closing derivado da lista já lida (2026-12-21): plano CLOSING
    // ativo mais antigo dá o closingSinceMonth e a existência do
    // plano; entrada CLOSING do mês já está em `entries`. Antes eram
    // 3 consultas a mais por leitura do card (hasClosingPlan +
    // confirmed + closingSinceMonth) relendo o que já estava na mão.
    const closingPlans = planRows.filter((p) => p.mode === 'CLOSING' && p.is_active === 1);
    const oldestClosing = closingPlans.reduce<typeof closingPlans[number] | null>(
      (oldest, p) => (!oldest || (p.created_at ?? '') < (oldest.created_at ?? '') ? p : oldest),
      null
    );
    // v70 (BUG 1.3) — mês em que o "Fechamento do Mês" passou a reger o saldo
    const closingSince = oldestClosing?.created_at
      ? monthOf(spDateOfIso(oldestClosing.created_at))
      : null;
    let closingSuggestion: { amountCents: number } | null = null;
    try {
      closingSuggestion = await this.closingSuggestionCache.get(
        `closingSuggestion|${month}`,
        dataVersion,
        async () => this.computeClosingSuggestion(month, dataVersion, {
          hasClosingPlan: closingPlans.length > 0,
          hasConfirmedEntry: entries.some((e) => e.kind === 'CLOSING'),
        })
      );
    } catch {
      closingSuggestion = null;
    }
    // v69 (BUG do cabeçalho "R$ 0,00"): PROGRAMADO p/ poupança inclui a
    // ESTIMATIVA do fechamento — o saldo que sobraria no fim do mês quando a
    // modalidade "Fechamento do mês" está cadastrada. Antes da confirmação o
    // número não existia (não há transferência criada) e o card ficava em 0.
    const programado = planned + (closingSuggestion?.amountCents ?? 0);
    // v69 — "Já transferido p/ poupança" também conta as TRANSFERÊNCIAS AVULSAS
    // do usuário (CONFIRMADAS no mês) cujo DESTINO é a conta de poupança de um
    // plano ativo — sem contar duas vezes (entries) e sem misturar com as
    // reservas da Programação de Compra (que ficam separadas).
    let avulsas = 0;
    const avulsasRange = monthRange(month);
    try {
      const row = await this.db.getFirstAsync<{ total: number }>(
        `SELECT COALESCE(SUM(t.amount_cents), 0) AS total
           FROM transactions t
          WHERE t.type = 'TRANSFER' AND t.status = 'CONFIRMED'
            AND t.occurred_on >= ? AND t.occurred_on < ?
            AND t.transfer_account_id IN (
              SELECT target_account_id FROM savings_plans WHERE is_active = 1 AND target_account_id IS NOT NULL
            )
            AND t.id NOT IN (SELECT transaction_id FROM savings_entries WHERE transaction_id IS NOT NULL)
            AND t.id NOT IN (SELECT transaction_id FROM wishlist_reserves WHERE transaction_id IS NOT NULL)`,
        [avulsasRange.start, avulsasRange.end]
      );
      avulsas = row?.total ?? 0;
    } catch {
      avulsas = 0;
    }
    const effected = effectedEntries + avulsas;
    return {
      entries,
      plannedCents: planned,
      programadoCents: programado,
      effectedCents: effected,
      // v69 — "Falta transferir": programado − já transferido (ex.: preciso
      // transferir 10 mil e já transferei 500 → falta 9.500).
      remainingCents: Math.max(0, programado - effected),
      closingSuggestion,
      closingSinceMonth: closingSince,
      plans,
    };
  }

  /**
   * v68 — AJUSTE DIÁRIO do "Saldo do dia" pela POUPANÇA (regra do usuário:
   * "... + previsto na Poupança" — o dinheiro da poupança continua sendo do
   * usuário, então a transferência programada/efetivada NÃO diminui o saldo
   * do dia: ela VOLTA ao número a partir da data em que o saldo base a subtraiu).
   *
   * Na modalidade FECHAMENTO DO MÊS não nasce transferência programada — nada
   * entra no previsto (o restante do saldo é que vira poupança); quando o
   * usuário confirma a estimativa, a transferência criada volta ao número
   * pela mesma regra (o restante é da poupança).
   *
   * Devolve, por dia do mês, o quanto DEVOLVE ao saldo: só compensa o que a
   * transferência tirou das contas do escopo (origem fora = 0; origem no
   * escopo e destino também = 0 — ficou dentro do escopo).
   */
  async getMonthFluxAdjust(
    month: string,
    scopeAccountIds: string[],
    dataVersion?: number
  ): Promise<{
    previsto: Record<string, number>;
    efetivado: Record<string, number>;
  }> {
    const scopeKey = scopeAccountIds.slice().sort().join(',');
    return this.adjustCache.get(
      `adjust|${month}|${scopeKey}`,
      dataVersion,
      async () => this.computeMonthFluxAdjust(month, scopeAccountIds)
    );
  }

  private async computeMonthFluxAdjust(
    month: string,
    scopeAccountIds: string[]
  ): Promise<{
    previsto: Record<string, number>;
    efetivado: Record<string, number>;
  }> {
    const rows = await this.loadFluxAdjustRows(scopeAccountIds, month, month);
    return this.computeFluxAdjustFromRows(month, rows);
  }

  private async loadFluxAdjustRows(scopeAccountIds: string[], fromMonth: string, toMonth: string) {
    return await this.db.getAllAsync<{
      id: string; entry_month: string; tx_status: string | null; tx_date: string | null;
      impact_prev: number | null; impact_efet: number | null;
    }>(
      `SELECT se.id, se.month AS entry_month, t.status AS tx_status, t.occurred_on AS tx_date,
              (SELECT COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END), 0)
                 FROM financial_moves fm
                WHERE fm.transaction_id = t.id
                  AND fm.account_id IN (${scopeAccountIds.length ? scopeAccountIds.map(() => '?').join(',') : "''"})) AS impact_prev,
              (SELECT COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END), 0)
                 FROM financial_moves fm
                WHERE fm.transaction_id = t.id AND fm.status = 'CONFIRMED'
                  AND fm.account_id IN (${scopeAccountIds.length ? scopeAccountIds.map(() => '?').join(',') : "''"})) AS impact_efet
         FROM savings_entries se
         JOIN transactions t ON t.id = se.transaction_id
        WHERE se.month >= ? AND se.month <= ?`,
      [
        ...scopeAccountIds, ...scopeAccountIds, fromMonth, toMonth,
      ] as never
    );
  }

  /** Ajuste diário da poupança de uma faixa: linhas lidas 1 vez. */
  async getMonthFluxAdjustsRange(
    fromMonth: string,
    toMonth: string,
    scopeAccountIds: string[],
    dataVersion?: number
  ): Promise<Map<string, { previsto: Record<string, number>; efetivado: Record<string, number> }>> {
    // Escopo vazio: nada foi tirado de conta do Fluxo, ajuste é zero —
    // sem consulta. Semeia o adjustCache existente na dataVersion da
    // carga: o Fluxo pede o mês visto logo depois do recálculo.
    const rows = scopeAccountIds.length === 0
      ? []
      : await this.loadFluxAdjustRows(scopeAccountIds, fromMonth, toMonth);
    const scopeKey = scopeAccountIds.slice().sort().join(',');
    const out = new Map<string, { previsto: Record<string, number>; efetivado: Record<string, number> }>();
    for (let m = fromMonth; m <= toMonth; m = monthAdd(m, 1)) {
      const value = this.computeFluxAdjustFromRows(m, rows.filter((r) => r.entry_month === m));
      out.set(m, value);
      this.adjustCache.set(`adjust|${m}|${scopeKey}`, dataVersion, value);
    }
    return out;
  }

  private computeFluxAdjustFromRows(
    month: string,
    rows: Awaited<ReturnType<SavingsService['loadFluxAdjustRows']>>
  ): { previsto: Record<string, number>; efetivado: Record<string, number> } {
    const out = { previsto: {} as Record<string, number>, efetivado: {} as Record<string, number> };
    const lastDay = lastDayNumberOf(month);
    for (let day = 1; day <= lastDay; day++) {
      const ymd = `${month}-${String(day).padStart(2, '0')}`;
      out.previsto[ymd] = 0;
      out.efetivado[ymd] = 0;
    }
    // v34 — acumulação por INTERVALO: cada entry contribui do seu dia até o
    // fim do mês. Antes era um laço de 31 dias POR entry; o resultado é o
    // mesmo (soma acumulada) com 31 operações no total.
    const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`;
    const prevDelta = new Array<number>(lastDay + 2).fill(0);
    const efetDelta = new Array<number>(lastDay + 2).fill(0);
    for (const r of rows) {
      if (!r.tx_date) continue;
      // entry anterior ao mês vale desde o dia 1; posterior ao mês não aparece
      const day = r.tx_date < `${month}-01` ? 1 : r.tx_date > monthEnd ? 0 : Number(r.tx_date.slice(8, 10));
      if (day < 1) continue;
      const pendingImpact = r.impact_prev ?? 0;
      const efetImpact = r.impact_efet ?? 0;
      // Compensa só o que a transferência TIROU do escopo (impacto negativo).
      const back = (v: number) => (v < 0 ? -v : 0);
      if (r.tx_status === 'PENDING') prevDelta[day] += back(pendingImpact);
      else if (r.tx_status === 'CONFIRMED') efetDelta[day] += back(efetImpact);
    }
    let accPrev = 0;
    let accEfet = 0;
    for (let day = 1; day <= lastDay; day++) {
      const ymd = `${month}-${String(day).padStart(2, '0')}`;
      accPrev += prevDelta[day];
      accEfet += efetDelta[day];
      out.previsto[ymd] = accPrev;
      out.efetivado[ymd] = accEfet;
    }
    return out;
  }
}
