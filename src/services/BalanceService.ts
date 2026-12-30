/**
 * BalanceService — ARQ-001: fonte única da verdade para saldos.
 * Fórmula da spec:
 *   saldo = initial_balance + SUM(CREDIT) - SUM(DEBIT)
 *           WHERE effective_date <= today AND status != 'VOIDED'
 *
 * v20 — DATA ÂNCORA DO SALDO INICIAL (bug do usuário: o "Saldo do dia
 * Previsto/Efetivado" nunca batia com o extrato real):
 *   O initial_balance_cents ganhou a coluna initial_balance_date (data âncora).
 *   Quando a âncora está preenchida, o valor vale NO INÍCIO daquele dia:
 *     saldo(d) = [d >= âncora] · initial
 *                + Σ movimentos CONFIRMED com âncora <= effective_date <= d
 *   · Lançamentos ANTERIORES à âncora já estão DENTRO do saldo inicial
 *     (não somam de novo — era a contagem em dobro que descarrilava o total);
 *   · Dias ANTERIORES à âncora mostram saldo 0,00 (desconhecido);
 *   · NULL = regra antiga, "vale desde sempre" (compatibilidade: contas
 *     existentes e testes não mudam de valor até a data ser informada).
 */

import type { DbDriver } from '../db/types';
import { todaySP, lastDayOfMonth, monthRange } from '../lib/dates';

/** Subfiltro SQL reutilizável: movimento só conta DA ÂNCORA da própria conta em diante. */
/** Livro do Fluxo (Prev./Efet. por dia) anda pela DATA DO LANÇAMENTO
 *  (occurred_on / vencimento da parcela), nunca pela data real da
 *  efetivação: salário de 01/jan recebido em 30/dez não volta no
 *  movimento diário de dezembro (Tiago, 2026-12-30). A data real
 *  (effective_date) manda só no saldo da conta/Visão Geral e no
 *  Caixa dos Relatórios. Pagamento de fatura não tem lançamento:
 *  fica na data da quitação, como o card da fatura. */
const LIVRO_DATE = `COALESCE(tx.occurred_on, inst_all.due_date, fm.effective_date)`;
const ANCHOR_FILTER_LIVRO = `AND ${LIVRO_DATE} >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')`;

/** v22: filtro compartilhado das agregações de saldo — parcela EM ABERTO
 *  (status PENDING) é previsão: o dinheiro ainda não saiu/entrou na conta, o
 *  movimento dela não conta no efetivado (v87 alinhou o saldo da conta com o
 *  Fluxo). Constante única no lugar de 3 cópias que podiam divergir. */
const SQL_PARCELA_ABERTA_FORA =
  " AND NOT EXISTS (SELECT 1 FROM installments i WHERE i.id = fm.installment_id AND i.status = 'PENDING')";

export interface AccountBalance {
  accountId: string;
  name: string;
  type: string;
  includeInGeneral: boolean;
  balanceCents: number;
  /** v179: meta da poupança em centavos (NULL = sem meta, sem barrinha). */
  targetCents: number | null;
  /** Banco da conta (FEBRABAN) para o logo na Visão Geral; NULL = sem banco. */
  bankCode: string | null;
}

/** Conta do escopo do dual (quem já leu o escopo passa adiante e o
 *  dual não relê accounts — livro e dual compartilham a leitura). */
export interface DualScopeAccount {
  id: string;
  initial_balance_cents: number;
  initial_balance_date: string | null;
}

/** v70 — resultado DUPLO com a ABERTURA do mês (saldo acumulado antes do dia 1).
 *  A abertura alimenta a regra da POUPANÇA "Fechamento do Mês": nos meses
 *  subsequentes ao fechamento o saldo carregado foi RETIDO para a poupança, então
 *  o "Saldo do dia Previsto" não pode começar com ele (v70 BUG 1.3). */
export interface DailyBalancesDual {
  efetivado: Record<string, number>;
  previsto: Record<string, number>;
  /** Saldo acumulado (efetivado) até o ÚLTIMO dia do mês anterior. */
  openingEfetivado: number;
  /** Saldo acumulado + pendências anteriores até o ÚLTIMO dia do mês anterior. */
  openingPrevisto: number;
}

export class BalanceService {
  constructor(private db: DbDriver) {}
  /** v49 GARANTIA — cache com dataVersion. Mesma versão = mesmos dados = cache OK. Qualquer alteração -> bump() -> versão++ -> cache ignorado e recalcula. Sem bump, sem cache. */
  private dailyCache = new Map<string, { version: number; dual: DailyBalancesDual }>();
  private dailyInFlight = new Map<string, Promise<DailyBalancesDual>>();
  private cloneDual(v: DailyBalancesDual): DailyBalancesDual { return { efetivado: { ...v.efetivado }, previsto: { ...v.previsto }, openingEfetivado: v.openingEfetivado, openingPrevisto: v.openingPrevisto }; }

  /** v98: invalida o cache do salário por dia de UM mês (chamado por escritas internas
   *  que mexem em financial_moves / installments sem bump — ex.: recalcClosing da
   *  poupança que ajusta o valor da transferência do fechamento). */
  invalidateDaily(month: string): void {
    this.dailyCache.delete(month);
    for (const k of Array.from(this.dailyInFlight.keys())) {
      if (k.startsWith(`${month}|`)) this.dailyInFlight.delete(k);
    }
  }

  /** Saldo de uma conta até a data (inclusive), no fuso America/Sao_Paulo.
   *  v20: respeita a data âncora do saldo inicial (ver cabeçalho da classe). */
  async getAccountBalance(accountId: string, asOf?: string): Promise<number> {
    const date = asOf ?? todaySP();
    const account = await this.db.getFirstAsync<{ initial_balance_cents: number; initial_balance_date: string | null }>(
      'SELECT initial_balance_cents, initial_balance_date FROM accounts WHERE id = ?',
      [accountId]
    );
    if (!account) return 0;
    // v20: antes da âncora o saldo é desconhecido (0,00).
    if (account.initial_balance_date && date < account.initial_balance_date) return 0;
    const moves = await this.db.getFirstAsync<{ credits: number; debits: number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount_cents ELSE 0 END), 0) AS credits,
         COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount_cents ELSE 0 END), 0) AS debits
       FROM financial_moves AS fm
       WHERE account_id = ? AND effective_date <= ? AND status = 'CONFIRMED'
         AND effective_date >= COALESCE(?, '0000-01-01')${SQL_PARCELA_ABERTA_FORA}`,
      [accountId, date, account.initial_balance_date]
    );
    return (
      account.initial_balance_cents + (moves?.credits ?? 0) - (moves?.debits ?? 0)
    );
  }

  /** Saldo geral: apenas contas marcadas com include_in_general_balance (liquidez atual).
   *  v8: contas ARQUIVADAS não entram no saldo. v20: âncora por conta. */
  async getGeneralBalance(asOf?: string): Promise<number> {
    const date = asOf ?? todaySP();
    const row = await this.db.getFirstAsync<{ total: number }>(
      `SELECT COALESCE(SUM(balance_cents), 0) AS total
         FROM (
           SELECT CASE
                    WHEN a.initial_balance_date IS NOT NULL AND ? < a.initial_balance_date THEN 0
                    ELSE a.initial_balance_cents + COALESCE(SUM(
                      CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END
                    ), 0)
                  END AS balance_cents
             FROM accounts a
             LEFT JOIN financial_moves fm
               ON fm.account_id = a.id
              AND fm.effective_date <= ?
              AND fm.effective_date >= COALESCE(a.initial_balance_date, '0000-01-01')
              AND fm.status = 'CONFIRMED'${SQL_PARCELA_ABERTA_FORA}
            WHERE a.include_in_general_balance = 1 AND a.archived_at IS NULL
            GROUP BY a.id
         )`,
      [date, date]
    );
    return row?.total ?? 0;
  }

  /** Saldos por conta (tela Início). v8: arquivadas ficam fora. v20: âncora. */
  async listAccountBalances(asOf?: string): Promise<AccountBalance[]> {
    const date = asOf ?? todaySP();
    const rows = await this.db.getAllAsync<{
      id: string;
      name: string;
      type: string;
      include: number;
      balance: number;
      target: number | null;
      bank_code: string | null;
    }>(
      `SELECT a.id, a.name, a.type, a.include_in_general_balance AS include,
              a.target_cents AS target, a.bank_code,
              CASE
                WHEN a.initial_balance_date IS NOT NULL AND ? < a.initial_balance_date THEN 0
                ELSE a.initial_balance_cents + COALESCE(SUM(
                  CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END
                ), 0)
              END AS balance
         FROM accounts a
         LEFT JOIN financial_moves fm
           ON fm.account_id = a.id
          AND fm.effective_date <= ?
          AND fm.effective_date >= COALESCE(a.initial_balance_date, '0000-01-01')
          AND fm.status = 'CONFIRMED'${SQL_PARCELA_ABERTA_FORA}
        WHERE a.archived_at IS NULL
        GROUP BY a.id
        ORDER BY a.name`,
      [date, date]
    );
    return rows.map((row) => ({
      accountId: row.id,
      name: row.name,
      type: row.type,
      includeInGeneral: row.include === 1,
      balanceCents: row.balance,
      targetCents: row.target ?? null,
      bankCode: row.bank_code ?? null,
    }));
  }

  async getLastActivityDate(month: string, excludedTransactionId?: string): Promise<string | null> {
    // v86 (DESEMPENHO): faixas indexáveis no lugar de substr() nas três fontes.
    const r = monthRange(month);
    const row = await this.db.getFirstAsync<{ date: string | null }>(
      `SELECT MAX(activity_date) AS date
         FROM (
           SELECT occurred_on AS activity_date
             FROM transactions
            WHERE occurred_on >= ? AND occurred_on < ? AND status != 'VOIDED' AND card_id IS NULL
              AND (? IS NULL OR id != ?)
           UNION ALL
           SELECT CASE
                    WHEN MAX(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) = 0
                         AND inv.paid_cents > 0 AND pay.last_paid_on IS NOT NULL
                    THEN pay.last_paid_on ELSE inv.due_date END AS activity_date
             FROM invoices inv
             LEFT JOIN (
               SELECT invoice_id, MAX(paid_on) AS last_paid_on
                 FROM invoice_payments WHERE status = 'CONFIRMED' GROUP BY invoice_id
             ) pay ON pay.invoice_id = inv.id
            WHERE (CASE
                    WHEN MAX(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) = 0
                         AND inv.paid_cents > 0 AND pay.last_paid_on IS NOT NULL
                    THEN pay.last_paid_on ELSE inv.due_date END) >= ?
              AND (CASE
                    WHEN MAX(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) = 0
                         AND inv.paid_cents > 0 AND pay.last_paid_on IS NOT NULL
                    THEN pay.last_paid_on ELSE inv.due_date END) < ?
           UNION ALL
           SELECT effective_date AS activity_date
             FROM financial_moves
            WHERE effective_date >= ? AND effective_date < ? AND status != 'VOIDED'
              AND (? IS NULL OR transaction_id != ?)
         )`,
      [r.start, r.end, excludedTransactionId ?? null, excludedTransactionId ?? null,
        r.start, r.end,
        r.start, r.end, excludedTransactionId ?? null, excludedTransactionId ?? null]
    );
    return row?.date ?? null;
  }

  /**
   * v9 — SALDO POR DIA (contas incluídas no saldo geral): saldo acumulado REAL
   * ao fim de cada dia do mês (inicial + movimentos CONFIRMED até a data).
   * Usado no agrupamento de datas do Fluxo quando "Exibir saldo por dia" está
   * ativo em Ajustes > Preferências.
   */
  async getDailyBalances(month: string, dataVersion?: number): Promise<Record<string, number>> {
    return (await this.getDailyBalancesDual(month, dataVersion)).efetivado;
  }

  /**
   * v18 — SALDO POR DIA em DUAS VISÕES (rotina reescrita, robusta e garantida):
   *
   *  ESCOPO (regra do usuário): SOMENTE contas ativadas para o Fluxo —
   *  "Aparecer no saldo do Fluxo" = SIM e não arquivadas. Nada fora do escopo
   *  entra em nenhum dos dois saldos, em nenhuma hipótese.
   *
   *  · EFETIVADO_d = S0(d) + Σ movimentos CONFIRMED com data ≤ d
   *    (v20: S0(d) = soma dos saldos iniciais das contas cuja ÂNCORA já chegou;
   *    movimentos ANTERIORES à âncora da própria conta não somam — já estão
   *    dentro do saldo inicial. Antes da âncora a conta contribui com 0).
   *    Movimento de PARCELA ainda PENDING não entra (é previsão, não realizado).
   *
   *  · PREVISTO_d = EFETIVADO_d + RPA_d, onde RPA_d = tudo que está pendente
   *    com data até o dia d (v20: pendência ANTERIOR à âncora da conta já está
   *    dentro do saldo inicial e não entra):
   *      a) lançamentos PENDING em conta do escopo (créditos e débitos);
   *      b) parcelas EM ABERTO de planos em conta do escopo (pelo vencimento);
   *      c) faturas de cartão não quitadas (pelo vencimento) — ficam SEM filtro
   *         de âncora: dívida de cartão vencida e em aberto NÃO está refletida
   *         no saldo que o usuário digitou (o banco não desconta futura).
   *
   *  GARANTIA DE RECALCULO: a rotina é PURA e SEM CACHE — cada chamada relê o
   *  banco do zero, portanto qualquer inclusão/alteração/exclusão de
   *  lançamento (de qualquer tipo) se reflete no resultado imediatamente, na
   *  próxima leitura da tela. As telas recarregam em cada mudança de dados
   *  (bump global) e ao voltar o foco para o Fluxo (useFocusEffect).
   */
  async getDailyBalancesDual(month: string, dataVersion?: number): Promise<DailyBalancesDual> {
    if (typeof dataVersion === 'number') {
      const hit = this.dailyCache.get(month);
      if (hit && hit.version === dataVersion) return this.cloneDual(hit.dual);
      // Em voo SÓ dedupica na MESMA versão: juntar-se ao cálculo anterior
      // ao bump devolvia o saldo velho para a carga nova (e a foto do
      // Fluxo guardava o velho como se fosse da versão nova — Previsto
      // congelado após editar o valor, 2026-12-18).
      const inflightKey = `${month}|${dataVersion}`;
      const inflight = this.dailyInFlight.get(inflightKey);
      if (inflight) return inflight.then((v) => this.cloneDual(v));
      const promise = this.computeDailyBalancesDual(month).then((v) => { this.dailyCache.set(month, { version: dataVersion, dual: this.cloneDual(v) }); this.dailyInFlight.delete(inflightKey); return v; }).catch((e) => { this.dailyInFlight.delete(inflightKey); throw e; });
      this.dailyInFlight.set(inflightKey, promise);
      return promise.then((v) => this.cloneDual(v));
    }
    return this.computeDailyBalancesDual(month);
  }
  private async computeDailyBalancesDual(month: string): Promise<DailyBalancesDual> {
    const [ys, ms] = month.split('-');
    const endDate = `${month}-${String(lastDayOfMonth(parseInt(ys, 10), parseInt(ms, 10))).padStart(2, '0')}`;
    const data = await this.fetchDualRows(endDate);
    return this.buildDual(month, data);
  }

  /** Faixa inteira numa leitura só (salto de ano no Fluxo): as 6
   *  consultas rodam UMA vez até o fim da faixa e cada mês acumula
   *  em memória — antes eram 6 consultas por mês da cadeia do livro
   *  (jan/2028 = 13 meses = 78 idas ao banco só do dual). */
  async getDailyBalancesDualRange(fromMonth: string, toMonth: string, contas?: DualScopeAccount[]): Promise<Map<string, DailyBalancesDual>> {
    const [ys, ms] = toMonth.split('-');
    const endDate = `${toMonth}-${String(lastDayOfMonth(parseInt(ys, 10), parseInt(ms, 10))).padStart(2, '0')}`;
    const data = await this.fetchDualRows(endDate, contas);
    const out = new Map<string, DailyBalancesDual>();
    let m = fromMonth;
    for (let guard = 0; guard < 1200 && m <= toMonth; guard++) {
      out.set(m, this.buildDual(m, data));
      const [y, mm] = m.split('-').map(Number);
      m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`;
    }
    return out;
  }

  /** Última atividade de cada mês da faixa numa consulta só. */
  async getLastActivityDateRange(fromMonth: string, toMonth: string): Promise<Map<string, string | null>> {
    const start = `${fromMonth}-01`;
    const [ty, tm] = toMonth.split('-').map(Number);
    const end = tm === 12 ? `${ty + 1}-01-01` : `${ty}-${String(tm + 1).padStart(2, '0')}-01`;
    const rows = await this.db.getAllAsync<{ month: string; date: string | null }>(
      `SELECT substr(activity_date, 1, 7) AS month, MAX(activity_date) AS date
         FROM (
           SELECT occurred_on AS activity_date FROM transactions
            WHERE occurred_on >= ? AND occurred_on < ? AND status != 'VOIDED' AND card_id IS NULL
           UNION ALL
           SELECT CASE
                    WHEN MAX(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) = 0
                         AND inv.paid_cents > 0 AND pay.last_paid_on IS NOT NULL
                    THEN pay.last_paid_on ELSE inv.due_date END AS activity_date
             FROM invoices inv
             LEFT JOIN (
               SELECT invoice_id, MAX(paid_on) AS last_paid_on
                 FROM invoice_payments WHERE status = 'CONFIRMED' GROUP BY invoice_id
             ) pay ON pay.invoice_id = inv.id
           UNION ALL
           SELECT effective_date AS activity_date FROM financial_moves
            WHERE effective_date >= ? AND effective_date < ? AND status != 'VOIDED'
         )
        WHERE activity_date >= ? AND activity_date < ?
        GROUP BY month`,
      [start, end, start, end, start, end]
    );
    const out = new Map<string, string | null>();
    for (const r of rows) out.set(r.month, r.date);
    return out;
  }

  private async fetchDualRows(endDate: string, contasPre?: DualScopeAccount[]) {
    // ---------- ESCOPO: contas ativadas para o saldo do Fluxo ----------
    const contas = contasPre ?? await this.db.getAllAsync<DualScopeAccount>(
      `SELECT id, initial_balance_cents, initial_balance_date FROM accounts
        WHERE include_in_general_balance = 1 AND archived_at IS NULL`
    );
    if (contas.length === 0) {
      return { contas, movesRows: [], pendTxRows: [], pendTransfRows: [], pendInstRows: [], pendInvRows: [] };
    }
    const marks = contas.map(() => '?').join(',');
    // v98 — DESEMPENHO DO FLUXO: as 5 consultas rodam EM PARALELO
    // (antes: sequencial; expo-sqlite serializa internamente mas a economia
    // é o tempo de JS entre as chamadas + latência da ponte JS↔nativo).
    // O NOT EXISTS por linha foi trocado por LEFT JOIN — varrida uma vez só
    // na tabela `installments` em vez de subconsulta por linha de `fm`.
    const [
      movesRows,
      pendTxRows,
      pendTransfRows,
      pendInstRows,
      pendInvRows,
    ] = await Promise.all([
      // 1) REALIZADO — movimentos CONFIRMED por dia (exceto parcela PENDING)
      this.db.getAllAsync<{ d: string; net: number }>(
        `SELECT ${LIVRO_DATE} AS d,
                SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END) AS net
           FROM financial_moves fm
           LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
           LEFT JOIN transactions tx ON tx.id = fm.transaction_id
           LEFT JOIN installments inst_all ON inst_all.id = fm.installment_id
           LEFT JOIN installments inst_excl
                  ON inst_excl.id = fm.installment_id AND inst_excl.status = 'PENDING'
          WHERE fm.account_id IN (${marks})
            AND fm.status = 'CONFIRMED' AND ${LIVRO_DATE} <= ?
            ${ANCHOR_FILTER_LIVRO}
            AND inst_excl.id IS NULL
          GROUP BY ${LIVRO_DATE}`,
        [...contas.map((c) => c.id), endDate] as never
      ),
      // 2a) Lançamentos PENDING em conta do escopo (cartão entra pela fatura).
      //     v20: pendência anterior à âncora da conta já está dentro do saldo inicial.
      this.db.getAllAsync<{ d: string; net: number }>(
        `SELECT t.occurred_on AS d,
                SUM(CASE WHEN t.type = 'INCOME' THEN t.amount_cents ELSE -t.amount_cents END) AS net
           FROM transactions t
           LEFT JOIN accounts a_anchor ON a_anchor.id = t.account_id
          WHERE t.status = 'PENDING' AND t.card_id IS NULL AND t.type IN ('INCOME','EXPENSE')
            AND t.account_id IN (${marks})
            AND t.occurred_on <= ?
            AND t.occurred_on >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
          GROUP BY t.occurred_on`,
        [...contas.map((c) => c.id), endDate] as never
      ),
      // 2a') v25 — TRANSFERÊNCIAS FUTURAS (PENDING) entram no previsto pelas DUAS
      //      pernas (VOIDED): débito na origem e crédito no destino. O filtro
      //      é pela CONTA DO MOVIMENTO (perna): a perna na conta do escopo
      //      conta; a perna na conta de fora não.
      this.db.getAllAsync<{ d: string; net: number }>(
        `SELECT t.occurred_on AS d,
                SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END) AS net
           FROM transactions t
           JOIN financial_moves fm ON fm.transaction_id = t.id
           LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
          WHERE t.status = 'PENDING' AND t.type = 'TRANSFER'
            AND fm.account_id IN (${marks})
            AND t.occurred_on <= ?
            AND t.occurred_on >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
          GROUP BY t.occurred_on`,
        [...contas.map((c) => c.id), endDate] as never
      ),

      // 2b) Parcelas EM ABERTO de planos em CONTA do escopo (pelo vencimento).
      //     O sinal vem da DIREÇÃO do movimento (receita parcelada soma no previsto).
      //     v20: parcela anterior à âncora da conta já está dentro do saldo inicial.
      this.db.getAllAsync<{ d: string; net: number }>(
        `SELECT i.due_date AS d,
                SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END) AS net
           FROM installments i
           JOIN installment_plans p ON p.id = i.plan_id
           JOIN financial_moves fm ON fm.installment_id = i.id
           LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
          WHERE p.account_id IN (${marks}) AND p.card_id IS NULL
            AND i.status = 'PENDING' AND fm.status = 'CONFIRMED' AND i.due_date <= ?
            AND i.due_date >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
          GROUP BY i.due_date`,
        [...contas.map((c) => c.id), endDate] as never
      ),
      // 2c) Faturas de cartão não quitadas (devido na data de vencimento)
      // v87 (BUG MÉDIA): era MAX(0, ...) — no SQLite, max com DOIS argumentos é a
      // função ESCALAR (não a agregada): com GROUP BY due_date o valor saía de uma
      // linha ARBITRÁRIA do grupo. Duas faturas de cartões diferentes vencendo no
      // MESMO dia (comum) faziam o previsto descontar só uma delas. Agora SOMA.
      this.db.getAllAsync<{ d: string; due: number }>(
        `SELECT due_date AS d,
                SUM(MAX(0, total_cents - credit_from_prev_cents - paid_cents)) AS due
           FROM invoices
          WHERE due_date <= ? AND status != 'PAID'
            AND MAX(0, total_cents - credit_from_prev_cents - paid_cents) > 0
          GROUP BY due_date`,
        [endDate]
      ),
    ]);

    return { contas, movesRows, pendTxRows, pendTransfRows, pendInstRows, pendInvRows };
  }

  private buildDual(month: string, data: Awaited<ReturnType<BalanceService['fetchDualRows']>>): DailyBalancesDual {
    const { contas, movesRows, pendTxRows, pendTransfRows, pendInstRows, pendInvRows } = data;
    const [ys, ms] = month.split('-');
    const lastDay = lastDayOfMonth(parseInt(ys, 10), parseInt(ms, 10));
    const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;
    // v20: o saldo inicial entra na CONTAGEM só a partir da âncora da conta.
    //  · s0Pre: âncoras nulas ("desde sempre") ou anteriores ao mês visto;
    //  · s0ByDay: âncoras DENTRO do mês — entram no dia delas;
    //  · âncora depois do fim do mês: a conta não compõe este mês.
    const monthStart = `${month}-01`;
    let s0Pre = 0;
    const s0ByDay = new Map<string, number>();
    for (const c of contas) {
      if (!c.initial_balance_date || c.initial_balance_date < monthStart) {
        s0Pre += c.initial_balance_cents;
      } else if (c.initial_balance_date <= endDate) {
        s0ByDay.set(c.initial_balance_date, (s0ByDay.get(c.initial_balance_date) ?? 0) + c.initial_balance_cents);
      }
    }
    const outEfetivado: Record<string, number> = {};
    const outPrevisto: Record<string, number> = {};
    if (contas.length === 0) {
      // Sem conta no escopo: os dois saldos ficam em 0,00 em todos os dias
      for (let d = 1; d <= lastDay; d++) {
        const ymd = `${month}-${String(d).padStart(2, '0')}`;
        outEfetivado[ymd] = 0;
        outPrevisto[ymd] = 0;
      }
      return { efetivado: outEfetivado, previsto: outPrevisto, openingEfetivado: 0, openingPrevisto: 0 };
    }
    // ---------- 1) REALIZADO → mapa por dia ----------
    const netByDate = new Map<string, number>();
    for (const r of movesRows) netByDate.set(r.d, r.net);

    // ---------- 2) PENDÊNCIAS (RPA) → mapa por dia ----------
    const pend = new Map<string, number>();
    const addPend = (d: string, net: number) => pend.set(d, (pend.get(d) ?? 0) + net);
    for (const r of pendTxRows) addPend(r.d, r.net);
    for (const r of pendTransfRows) addPend(r.d, r.net);
    for (const r of pendInstRows) addPend(r.d, r.net);
    for (const r of pendInvRows) addPend(r.d, -r.due);

    // ---------- 3) ACUMULA dia a dia ----------
    // Pendências anteriores ao mês entram como carry inicial (valem para o mês todo).
    let carry = 0;
    for (const [d, net] of pend) if (d < `${month}-01`) carry += net;

    // v25 (BUG "saldo do dia instável / não comporta alteração de datas"):
    // os movimentos CONFIRMED ENTRE a âncora e o mês visto (histórico real dos
    // meses anteriores) precisam entrar no acumulador — antes o running começava
    // só no s0Pre e somava movimentos DENTRO do mês: ao ver um mês futuro
    // (ex.: dezembro com histórico real em novembro) o saldo do dia "esquecia"
    // todo o efetivado anterior ao mês e nunca batia. O filtro de âncora já
    // veio da query (ANCHOR_FILTER_FM) — aqui entra exatamente o que falta.
    let running = s0Pre;
    for (const [d, net] of netByDate) if (d < `${month}-01`) running += net;
    // v70 (BUG 1.3) — ABERTURA do mês: o que JÁ estava acumulado antes do dia 1
    // (saldo inicial + histórico + pendências anteriores). Com a Poupança
    // "Fechamento do Mês", esse valor é RETIDO para a poupança no fim de cada
    // mês — os meses subsequentes NÃO podem começar o "Saldo do dia Previsto"
    // com ele. O Fluxo usa estes números para zerar o carregado (o mês passa a
    // contar só com os movimentos DE DENTRO do mês visto).
    const openingEfetivado = running;
    const openingPrevisto = running + carry;
    for (let day = 1; day <= lastDay; day++) {
      const ymd = `${month}-${String(day).padStart(2, '0')}`;
      running += s0ByDay.get(ymd) ?? 0;
      running += netByDate.get(ymd) ?? 0;
      carry += pend.get(ymd) ?? 0;
      outEfetivado[ymd] = running;
      outPrevisto[ymd] = running + carry;
    }
    return { efetivado: outEfetivado, previsto: outPrevisto, openingEfetivado, openingPrevisto };
  }
}
