/**
 * InstallmentService — parcelamentos com VISÃO DUAL (spec v7):
 *   - cash_flow: parcela vencida na data (installments.due_date).
 *   - cost_report: total da compra na data original (transactions.occurred_on).
 *   REGRA DE OURO: nunca somar ambos no mesmo relatório — retornamos estruturas separadas.
 *
 * installment_plans: card_id XOR account_id (CHECK).
 *  - Cartão: cada parcela vira item de fatura no mês do seu vencimento.
 *  - Conta: cada parcela gera financial_move future-dated (saldo só conta a partir da data).
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { addMonths, addDays, monthAdd, nowIso, noonUtcIsoOf, todaySP, monthRange, nextBusinessDay } from '../lib/dates';
import { divideCents } from '../lib/money';
import { InstallmentPlanRepo, InstallmentRepo, TransactionRepo, FinancialMoveRepo } from '../repos/finance';
import { InvoiceItemRepo } from '../repos/invoices';
import type { InstallmentRow, InstallmentPlanRow, TransactionRow } from '../repos/finance';
import { CardInvoiceService } from './CardInvoiceService';
import { TransactionService } from './TransactionService';

export interface CreatePlanInput {
  description: string;
  mode: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH';
  totalCents?: number;      // obrigatório em DIVIDE_TOTAL
  fixedAmountCents?: number; // obrigatório em FIXED_PER_MONTH
  totalInstallments: number;
  firstDueDate: string;
  purchaseDate?: string;    // data da compra (cost_report)
  cardId?: string | null;
  accountId?: string | null;
  categoryId?: string | null;
  groupTransactionId?: string | null; // v11: grupo consolidado de origem
  /** v14 (bug 2): direção do plano — EXPENSE (padrão) ou INCOME (receita
   *  parcelada, ex.: aluguel em 36 meses no consolidado). Em CONTA as parcelas
   *  geram movimentos de CRÉDITO; no CARTÃO os itens entram NEGATIVOS na
   *  fatura (abatem o total a pagar). */
  type?: 'EXPENSE' | 'INCOME';
  /** v26: no CARTÃO, "mês da fatura" da 1ª parcela (as demais seguem mês a mês).
   *  Sem isso vale a regra de corte pela data de vencimento. */
  firstInvoiceMonth?: string | null;
  /** v68 "Repetir": cadência das parcelas — meses entre parcelas (1=mensal,
   *  2=bimestral, 3=trimestral, 6=semestral, 12=anual). */
  stepMonths?: number;
  /** v68 "Repetir": cadência em dias (7=semanal) — sobrepõe stepMonths. */
  stepDays?: number | null;
  /** v29 "Parcela atual": o parcelamento já está andando (ex.: 125/360). Só são
   *  criadas as parcelas de `startSequence` até `totalInstallments`; o total do
   *  plano continua o informado (125/360) e `firstDueDate` é o vencimento da
   *  parcela atual. Em DIVIDE_TOTAL, `totalCents` é o valor RESTANTE, dividido
   *  entre as parcelas que faltam. Padrão: 1. */
  startSequence?: number;
  /** Parcelado que se repete todo ano: ciclo novo nasce sozinho. */
  repeatYearly?: boolean;
  repeatRootId?: string | null;
}

/** Campos editáveis de um plano de parcelamento (tela "Alterar parcelamento"). */
export interface PlanFieldsPatch {
  description?: string;
  categoryId?: string | null;
  purchaseDate?: string;
  mode?: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH';
  divideTotalCents?: number;
  fixedAmountCents?: number;
  totalInstallments?: number;
  firstPendingDueDate?: string;
  accountId?: string | null;
  cardId?: string | null;
}

/** Linha Parcelada de um grupo (plano + âncora + contadores) — edição do consolidado. */
export interface GroupPlanRow {
  plan_id: string;
  anchor_id: string | null;
  type: string;
  amount_cents: number;
  description: string;
  category_id: string | null;
  account_id: string | null;
  card_id: string | null;
  total_installments: number;
  mode: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH';
  total_cents: number | null;
  fixed_amount_cents: number | null;
  step_months: number | null;
  step_days: number | null;
  pending_count: number;
  paid_cents: number;
  repeat_yearly: number;
}

export class InstallmentService {
  private plans: InstallmentPlanRepo;
  private installments: InstallmentRepo;
  private transactions: TransactionRepo;
  private moves: FinancialMoveRepo;
  private invoiceItems: InvoiceItemRepo;

  constructor(private db: DbDriver, private invoiceService: CardInvoiceService, private txService: TransactionService) {
    this.plans = new InstallmentPlanRepo(db);
    this.installments = new InstallmentRepo(db);
    this.transactions = new TransactionRepo(db);
    this.moves = new FinancialMoveRepo(db);
    this.invoiceItems = new InvoiceItemRepo(db);
  }


  /** Janela física da unificação: mês atual + 2. Fora dela só a regra. */
  static horizonMonth(today = todaySP()): string { return monthAdd(today.slice(0, 7), 2); }

  private dueForSequence(
    plan: Pick<InstallmentPlanRow, 'anchor_sequence' | 'anchor_due_date' | 'first_due_date' | 'step_days' | 'step_months'>,
    sequence: number
  ): string {
    const anchorSeq = plan.anchor_sequence ?? sequence;
    const anchorDate = plan.anchor_due_date ?? plan.first_due_date;
    const offset = sequence - anchorSeq;
    const stepDays = plan.step_days && plan.step_days > 0 ? Math.trunc(plan.step_days) : null;
    return nextBusinessDay(stepDays
      ? addDays(anchorDate, offset * stepDays)
      : addMonths(anchorDate, offset * Math.max(1, plan.step_months ?? 1)));
  }

  private amountForSequence(
    plan: Pick<InstallmentPlanRow, 'total_installments' | 'last_amount_cents' | 'anchor_amount_cents' | 'fixed_amount_cents'>,
    sequence: number
  ): number {
    if (sequence === plan.total_installments && plan.last_amount_cents != null) return plan.last_amount_cents;
    return plan.anchor_amount_cents ?? plan.fixed_amount_cents ?? 0;
  }

  /** Materializa as parcelas da regra até o mês pedido (inclusive). Idempotente,
   * sem teto histórico: navegar para 2050 nasce lá; voltar poda na rotina. */
  async ensureThrough(throughMonth: string): Promise<number> {
    // Em lote: planos com o tipo da âncora no JOIN (1 consulta) +
    // contagem/min/max das sequências por plano (1 consulta) — antes
    // eram 3, com TODAS as parcelas físicas lidas linha a linha.
    // Sequência contígua da âncora em diante dispensa a lista: existe
    // quem está entre min e max. Buraco (contagem menor que o vão) ou
    // duplicata cai no fallback: lê as sequências só desses planos.
    const plans = await this.db.getAllAsync<InstallmentPlanRow & { anchor_type: string | null }>(
      `SELECT p.*, t.type AS anchor_type
         FROM installment_plans p
         LEFT JOIN transactions t ON t.id = p.original_transaction_id`
    );
    if (plans.length === 0) return 0;
    const anchored = plans.filter((p) => p.anchor_sequence != null && p.anchor_due_date);
    const aggRows = anchored.length === 0 ? [] : await this.db.getAllAsync<{
      plan_id: string; cnt: number; mn: number; mx: number;
    }>(
      `SELECT i.plan_id, COUNT(*) AS cnt, MIN(i.sequence_number) AS mn,
              MAX(i.sequence_number) AS mx
         FROM installments i
         JOIN installment_plans p ON p.id = i.plan_id
        WHERE p.anchor_sequence IS NOT NULL
          AND i.sequence_number >= p.anchor_sequence
        GROUP BY i.plan_id`
    );
    const aggByPlan = new Map(aggRows.map((r) => [r.plan_id, r]));
    const holePlanIds = aggRows
      .filter((r) => r.cnt !== r.mx - r.mn + 1)
      .map((r) => r.plan_id);
    const holeSeqs = new Map<string, Set<number>>();
    if (holePlanIds.length > 0) {
      for (let i = 0; i < holePlanIds.length; i += 400) {
        const chunk = holePlanIds.slice(i, i + 400);
        const rows = await this.db.getAllAsync<{ plan_id: string; sequence_number: number }>(
          `SELECT plan_id, sequence_number FROM installments
            WHERE plan_id IN (${chunk.map(() => '?').join(',')})`,
          chunk as never
        );
        for (const r of rows) {
          const set = holeSeqs.get(r.plan_id) ?? new Set<number>();
          set.add(r.sequence_number);
          holeSeqs.set(r.plan_id, set);
        }
      }
    }
    const existsOf = (plan: InstallmentPlanRow): ((seq: number) => boolean) => {
      const hole = holeSeqs.get(plan.id);
      if (hole) return (seq) => hole.has(seq);
      const agg = aggByPlan.get(plan.id);
      if (!agg) return () => false;
      return (seq) => seq >= agg.mn && seq <= agg.mx;
    };
    let created = 0;
    // Em lote ENTRE planos (2026-12-21): parcelas de conta de todos os
    // planos numa transação só (antes 1 BEGIN/COMMIT por plano no
    // salto de ano). Cartão segue por plano (item de fatura por parcela).
    const accountRows: Array<{ plan: InstallmentPlanRow; income: boolean; seq: number; dueDate: string; amount: number }> = [];
    for (const plan of plans) {
      const exists = existsOf(plan);
      const income = plan.anchor_type === 'INCOME';
      if (!plan.card_id && plan.account_id) {
        for (const m of this.missingForPlan(plan, throughMonth, exists)) {
          accountRows.push({ plan, income, ...m });
        }
      } else {
        created += await this.materializePlanThrough(plan, throughMonth, { exists, income });
      }
    }
    if (accountRows.length > 0) {
      await this.db.transactionAsync(async () => {
        await this.insertAccountInstallments(accountRows);
      });
      created += accountRows.length;
    }
    // Controle da janela avança em UMA escrita (nunca regride ao voltar
    // de mês); o gatilho do livro ignora esta coluna (migração v92).
    // Só escreve se algum plano está atrás: repetir ensureThrough do
    // mesmo mês (toda troca de mês do Fluxo) não paga o UPDATE à toa.
    if (plans.some((plan) => !plan.materialized_through || plan.materialized_through < throughMonth)) {
      await this.db.runAsync(
        `UPDATE installment_plans SET materialized_through = ?
          WHERE materialized_through IS NULL OR materialized_through < ?`,
        [throughMonth, throughMonth]
      );
    }
    return created;
  }

  async ensurePlanAll(planId: string): Promise<number> {
    const plan = await this.plans.getById(planId);
    if (!plan) return 0;
    return this.materializePlanThrough(plan, '9999-12');
  }

  /** Parcelas que faltam nascer até o mês (só memória, sem transação:
   *  plano sem parcela nova não abre BEGIN/COMMIT nem reescreve o plano). */
  private missingForPlan(
    plan: InstallmentPlanRow,
    throughMonth: string,
    exists: (seq: number) => boolean
  ): Array<{ seq: number; dueDate: string; amount: number }> {
    if (plan.anchor_sequence == null || !plan.anchor_due_date) return [];
    const missing: Array<{ seq: number; dueDate: string; amount: number }> = [];
    for (let seq = plan.anchor_sequence; seq <= plan.total_installments; seq++) {
      const dueDate = this.dueForSequence(plan, seq);
      if (dueDate.slice(0, 7) > throughMonth) break;
      if (exists(seq)) continue;
      const amount = this.amountForSequence(plan, seq);
      if (amount <= 0) continue;
      missing.push({ seq, dueDate, amount });
    }
    return missing;
  }

  /** INSERT multi-linha de parcelas em conta + movimentos, de um ou
   *  de vários planos (chamador abre a transação). */
  private async insertAccountInstallments(
    rows: Array<{ plan: InstallmentPlanRow; income: boolean; seq: number; dueDate: string; amount: number }>
  ): Promise<void> {
    const withIds = rows.map((r) => ({ ...r, instId: genId() }));
    for (let i = 0; i < withIds.length; i += 100) {
      const chunk = withIds.slice(i, i + 100);
      await this.db.runAsync(
        `INSERT INTO installments (id, plan_id, sequence_number, amount_cents, due_date, invoice_id, status)
         VALUES ${chunk.map(() => '(?,?,?,?,?,?,?)').join(',')}`,
        chunk.flatMap((r) => [r.instId, r.plan.id, r.seq, r.amount, r.dueDate, null, 'PENDING']) as never
      );
      await this.db.runAsync(
        `INSERT INTO financial_moves
          (id, transaction_id, installment_id, invoice_payment_id, account_id, direction, amount_cents, effective_date, status)
         VALUES ${chunk.map(() => '(?,?,?,?,?,?,?,?,?)').join(',')}`,
        chunk.flatMap((r) => [
          genId(), null, r.instId, null, r.plan.account_id,
          r.income ? 'CREDIT' : 'DEBIT', r.amount, r.dueDate, 'CONFIRMED',
        ]) as never
      );
    }
  }

  private async materializePlanThrough(
    plan: InstallmentPlanRow,
    throughMonth: string,
    preloaded?: { exists: (seq: number) => boolean; income: boolean }
  ): Promise<number> {
    if (plan.anchor_sequence == null || !plan.anchor_due_date) return 0;
    const existing = preloaded?.exists
      ?? ((seqs: Set<number>) => (seq: number) => seqs.has(seq))(
        new Set((await this.installments.getByPlan(plan.id)).map((i) => i.sequence_number))
      );
    const income = preloaded ? preloaded.income : (await this.planTypeOf(plan)) === 'INCOME';
    const missing = this.missingForPlan(plan, throughMonth, existing);
    if (missing.length === 0) return 0;
    // Salto de ano (2026-12-17): janeiro do ano tocado materializa os
    // meses intermediários de uma vez — plano em conta grava parcelas
    // e movimentos em LOTE multi-linha, não 2 INSERT por parcela.
    if (!plan.card_id && plan.account_id) {
      await this.db.transactionAsync(async () => {
        await this.insertAccountInstallments(missing.map((m) => ({ plan, income, ...m })));
      });
      return missing.length;
    }
    let created = 0;
    await this.db.transactionAsync(async () => {
      for (const { seq, dueDate, amount } of missing) {
        const instId = genId();
        await this.installments.insert({
          id: instId, plan_id: plan.id, sequence_number: seq,
          amount_cents: amount, due_date: dueDate, invoice_id: null, status: 'PENDING',
        });
        if (plan.card_id) {
          const refMonth = plan.anchor_invoice_month && !(plan.step_days && plan.step_days > 0)
            ? monthAdd(plan.anchor_invoice_month, (seq - plan.anchor_sequence!) * Math.max(1, plan.step_months ?? 1))
            : undefined;
          await this.invoiceService.registerInstallment(plan.card_id, instId, income ? -amount : amount, dueDate, refMonth);
        } else if (plan.account_id) {
          await this.moves.insert({
            id: genId(), transaction_id: null, installment_id: instId, invoice_payment_id: null,
            account_id: plan.account_id, direction: income ? 'CREDIT' : 'DEBIT',
            amount_cents: amount, effective_date: dueDate, status: 'CONFIRMED',
          });
        }
        created++;
      }
    });
    return created;
  }

  /** Reancora a regra na primeira pendência após edição/baixa.
   *  anchorSequence explícita: cadência nova vale da parcela-alvo em diante. */
  private async syncRuleAnchor(planId: string, anchorSequence?: number): Promise<void> {
    const plan = await this.plans.getById(planId);
    if (!plan) return;
    const all = await this.installments.getByPlan(planId);
    const anchor = (anchorSequence != null
      ? all.find((i) => i.sequence_number === anchorSequence && i.status === 'PENDING')
      : undefined)
      ?? all.find((i) => i.status === 'PENDING') ?? [...all].reverse().find((i) => i.status === 'PAID');
    if (!anchor) return;
    const last = all.find((i) => i.sequence_number === plan.total_installments);
    let invoiceMonth: string | null = plan.anchor_invoice_month ?? null;
    if (anchor.invoice_id) {
      const inv = await this.db.getFirstAsync<{ reference_month: string }>(
        'SELECT reference_month FROM invoices WHERE id = ?', [anchor.invoice_id]);
      invoiceMonth = inv?.reference_month ?? invoiceMonth;
    }
    const lastAmount = last?.amount_cents ?? anchor.amount_cents;
    if (
      plan.anchor_sequence === anchor.sequence_number &&
      plan.anchor_due_date === anchor.due_date &&
      plan.anchor_amount_cents === anchor.amount_cents &&
      plan.last_amount_cents === lastAmount &&
      (plan.anchor_invoice_month ?? null) === invoiceMonth
    ) return;
    await this.db.runAsync(
      `UPDATE installment_plans SET anchor_sequence = ?, anchor_due_date = ?,
              anchor_amount_cents = ?, last_amount_cents = ?, anchor_invoice_month = ? WHERE id = ?`,
      [anchor.sequence_number, anchor.due_date, anchor.amount_cents,
       lastAmount, invoiceMonth, planId]);
  }

  /** Poda a janela física: pendência regenerável além do horizonte sai;
   * exceção personalizada (valor/data fora da regra), paga e fatura paga ficam. */
  async pruneMaterialized(today = todaySP()): Promise<number> {
    const horizon = InstallmentService.horizonMonth(today);
    // Em lote (2026-12-21): DELETE por IN em blocos numa transação só.
    // Filtrado no SQL: só pendência além do horizonte vem do banco (com
    // os campos do plano que a regra usa) — antes lia TODOS os planos e
    // TODAS as parcelas para podar meia dúzia. Os critérios abaixo são
    // os mesmos de antes, conferidos linha a linha.
    type Candidate = Pick<InstallmentPlanRow,
      'total_installments' | 'fixed_amount_cents' | 'first_due_date' | 'card_id'
      | 'step_months' | 'step_days' | 'anchor_sequence' | 'anchor_due_date'
      | 'anchor_amount_cents' | 'last_amount_cents'> & {
      inst_id: string; sequence_number: number; amount_cents: number; due_date: string;
    };
    const candidates = await this.db.getAllAsync<Candidate>(
      `SELECT i.id AS inst_id, i.sequence_number, i.amount_cents, i.due_date,
              p.total_installments, p.fixed_amount_cents, p.first_due_date,
              p.card_id, p.step_months, p.step_days, p.anchor_sequence,
              p.anchor_due_date, p.anchor_amount_cents, p.last_amount_cents
         FROM installments i
         JOIN installment_plans p ON p.id = i.plan_id
        WHERE i.status = 'PENDING' AND substr(i.due_date, 1, 7) > ?`,
      [horizon]);
    const deleteIn = async (sql: string, ids: string[]) => {
      for (let i = 0; i < ids.length; i += 400) {
        const chunk = ids.slice(i, i + 400);
        await this.db.runAsync(
          `${sql} IN (${chunk.map(() => '?').join(',')})`,
          chunk as never
        );
      }
    };
    const targetIds: string[] = [];
    const cardTargetIds: string[] = [];
    for (const inst of candidates) {
      if (inst.amount_cents === this.amountForSequence(inst, inst.sequence_number)
        && inst.due_date === this.dueForSequence(inst, inst.sequence_number)) {
        targetIds.push(inst.inst_id);
        if (inst.card_id) cardTargetIds.push(inst.inst_id);
      }
    }
    if (targetIds.length > 0) {
      await this.db.transactionAsync(async () => {
        if (cardTargetIds.length > 0) {
          const affected = new Set<string>();
          for (let i = 0; i < cardTargetIds.length; i += 400) {
            const chunk = cardTargetIds.slice(i, i + 400);
            const rows = await this.db.getAllAsync<{ invoice_id: string }>(
              `SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id IN (${chunk.map(() => '?').join(',')})`,
              chunk as never
            );
            for (const r of rows) affected.add(r.invoice_id);
          }
          await deleteIn('DELETE FROM invoice_items WHERE installment_id', cardTargetIds);
          await this.invoiceService.rebuildTotalsMany(Array.from(affected));
        }
        await deleteIn('DELETE FROM financial_moves WHERE installment_id', targetIds);
        await deleteIn('DELETE FROM installments WHERE id', targetIds);
      });
    }
    // Ciclos anuais futuros sem nenhuma paga são só projeção da regra-mãe:
    // saem e renascem quando o mês deles chegar (ensureYearlyCycles).
    const futureCycles = await this.db.getAllAsync<InstallmentPlanRow>(
      `SELECT * FROM installment_plans WHERE repeat_yearly = 1 AND substr(first_due_date,1,7) > ?
         AND id != COALESCE(repeat_root_id, id)
         AND NOT EXISTS (SELECT 1 FROM installments i WHERE i.plan_id = installment_plans.id AND i.status = 'PAID')`,
      [horizon]);
    if (futureCycles.length > 0) {
      const cycleInstIds: string[] = [];
      for (let i = 0; i < futureCycles.length; i += 400) {
        const chunk = futureCycles.slice(i, i + 400).map((plan) => plan.id);
        const rows = await this.db.getAllAsync<{ id: string }>(
          `SELECT id FROM installments WHERE plan_id IN (${chunk.map(() => '?').join(',')})`,
          chunk as never);
        for (const r of rows) cycleInstIds.push(r.id);
      }
      const cycleTxIds = futureCycles
        .map((plan) => plan.original_transaction_id)
        .filter((id): id is string => !!id);
      await this.db.transactionAsync(async () => {
        await deleteIn('DELETE FROM financial_moves WHERE installment_id', cycleInstIds);
        await deleteIn('DELETE FROM invoice_items WHERE installment_id', cycleInstIds);
        await deleteIn('DELETE FROM installments WHERE id', cycleInstIds);
        await deleteIn('DELETE FROM installment_plans WHERE id', futureCycles.map((plan) => plan.id));
        await deleteIn('DELETE FROM transactions WHERE id', cycleTxIds);
      });
    }
    // O WHERE já filtra quem muda: sem ler todos os planos só para
    // decidir. UPDATE sem linha correspondente não escreve nada.
    await this.db.runAsync(
      'UPDATE installment_plans SET materialized_through = ? WHERE materialized_through IS NULL OR materialized_through <> ?',
      [horizon, horizon]
    );
    return targetIds.length;
  }

  /** Cria plano + transação consolidada + parcelas (tudo em uma transação — ARQ-004).
   *  v14 (bug 2): planos do tipo INCOME (receita parcelada) — em CONTA as
   *  parcelas geram movimentos de CRÉDITO; no CARTÃO os itens entram NEGATIVOS
   *  na fatura (abatem o total a pagar, igual à receita fixa no cartão). */
  async createPlan(input: CreatePlanInput): Promise<{ planId: string; transactionId: string }> {
    const n = input.totalInstallments;
    if (n < 1) throw new Error('Número de parcelas inválido');
    if (input.mode === 'DIVIDE_TOTAL') {
      if (!input.totalCents || input.totalCents <= 0) throw new Error('Informe o valor total');
    } else {
      if (!input.fixedAmountCents || input.fixedAmountCents <= 0) throw new Error('Informe o valor da parcela');
    }
    if (!input.cardId && !input.accountId) throw new Error('Escolha um cartão ou uma conta');
    if (input.cardId && input.accountId) throw new Error('Escolha apenas cartão OU conta');
    const planType = input.type ?? 'EXPENSE';

    const start = input.startSequence ?? 1;
    if (!Number.isInteger(start) || start < 1 || start > n) throw new Error('Parcela atual inválida');
    const count = n - start + 1; // parcelas a gerar (da atual até a última)
    const amounts =
      input.mode === 'DIVIDE_TOTAL'
        ? divideCents(input.totalCents!, count)
        : new Array(count).fill(input.fixedAmountCents!);
    const planTotal =
      input.mode === 'DIVIDE_TOTAL' ? input.totalCents! : amounts.reduce((a, b) => a + b, 0);

    const purchaseDate = input.purchaseDate ?? input.firstDueDate;

    return this.db.transactionAsync(async () => {
      // Transação original CONSOLIDATED (evento; sem move imediato)
      const txId = genId();
      await this.transactions.insert({
        id: txId,
        kind: 'CONSOLIDATED',
        type: planType,
        amount_cents: planTotal,
        occurred_on: purchaseDate,
        occurred_at: noonUtcIsoOf(purchaseDate),
        description: input.description,
        category_id: input.categoryId ?? null,
        account_id: null,
        transfer_account_id: null,
        card_id: input.cardId ?? null,
        source_system: 'INSTALLMENT',
        external_ref_id: `PLAN:${txId}`,
        recurrence_rule_id: null,
        status: 'CONFIRMED',
      });

      const planId = genId();
      // v68 "Repetir": cadência das parcelas — semanal (7 em 7 dias) ou a cada
      // N meses (bimestral/trimestral/semestral/anual). Padrão: mensal.
      const stepMonths = input.repeatYearly ? 1 : input.stepDays && input.stepDays > 0 ? 1 : Math.max(1, input.stepMonths ?? 1);
      const stepDays = !input.repeatYearly && input.stepDays && input.stepDays > 0 ? Math.trunc(input.stepDays) : null;
      const dueOf = (i: number): string =>
        nextBusinessDay(stepDays ? addDays(input.firstDueDate, i * stepDays) : addMonths(input.firstDueDate, i * stepMonths));
      await this.plans.insert({
        id: planId,
        original_transaction_id: txId,
        total_installments: n,
        mode: input.mode,
        total_cents: input.mode === 'DIVIDE_TOTAL' ? input.totalCents! : null,
        fixed_amount_cents: input.mode === 'FIXED_PER_MONTH' ? input.fixedAmountCents! : null,
        first_due_date: input.firstDueDate,
        card_id: input.cardId ?? null,
        account_id: input.accountId ?? null,
        group_transaction_id: input.groupTransactionId ?? null,
        step_months: stepMonths,
        step_days: stepDays,
        repeat_yearly: input.repeatYearly ? 1 : 0,
        repeat_root_id: input.repeatYearly ? (input.repeatRootId ?? planId) : null,
        anchor_sequence: start,
        anchor_due_date: dueOf(0),
        anchor_amount_cents: amounts[0],
        last_amount_cents: amounts[amounts.length - 1],
        anchor_invoice_month: input.firstInvoiceMonth ?? null,
        materialized_through: InstallmentService.horizonMonth(),
      });

      const horizon = InstallmentService.horizonMonth();
      for (let i = 0; i < count; i++) {
        const dueDate = dueOf(i);
        if (dueDate.slice(0, 7) > horizon) break; // unificação: futuro é só regra
        const instId = genId();
        await this.installments.insert({
          id: instId,
          plan_id: planId,
          sequence_number: start + i,
          amount_cents: amounts[i],
          due_date: dueDate,
          invoice_id: null,
          status: 'PENDING',
        });
        if (input.cardId) {
          // Cartão: item na fatura do mês do vencimento (receita = item NEGATIVO)
          const signed = planType === 'INCOME' ? -amounts[i] : amounts[i];
          // v68: com cadência mensal múltipla o "mês da fatura" salta N por N;
          // semanal segue a regra de corte pela própria data de vencimento.
          const refMonth =
            input.firstInvoiceMonth
              ? stepDays
                ? undefined
                : monthAdd(input.firstInvoiceMonth, i * stepMonths)
              : undefined;
          await this.invoiceService.registerInstallment(
            input.cardId, instId, signed, dueDate, refMonth
          );
        } else if (input.accountId) {
          // Conta: move future-dated vinculada à parcela (receita = CRÉDITO)
          await this.moves.insert({
            id: genId(),
            transaction_id: null,
            installment_id: instId,
            invoice_payment_id: null,
            account_id: input.accountId,
            direction: planType === 'INCOME' ? 'CREDIT' : 'DEBIT',
            amount_cents: amounts[i],
            effective_date: dueDate,
            status: 'CONFIRMED',
          });
        }
      }
      return { planId, transactionId: txId };
    });
  }

  /** Liga/desliga a repetição anual do plano (e dos ciclos dele). */
  async setRepeatYearly(planId: string, on: boolean): Promise<void> {
    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Parcelamento não encontrado');
    const root = plan.repeat_root_id ?? plan.id;
    await this.db.runAsync(
      'UPDATE installment_plans SET repeat_yearly = ?, repeat_root_id = ? WHERE id = ? OR repeat_root_id = ?',
      [on ? 1 : 0, on ? root : null, planId, root]
    );
    if (on) await this.ensureYearlyCycles();
  }

  /**
   * Ciclo novo do parcelado anual: quando o ciclo mais recente terminou
   * (nenhuma parcela em aberto e pelo menos uma paga), nasce o ciclo do
   * ano seguinte com os mesmos valores do ciclo anterior — alterar o
   * ciclo atual antes de ele acabar já reflete no próximo. Idempotente:
   * só gera se ainda não existe ciclo começando 12 meses depois.
   */
  async ensureYearlyCycles(throughMonth?: string): Promise<number> {
    // Todos os ciclos anuais numa consulta só, agrupados pela raiz em
    // memória (antes: raízes + 1 consulta por raiz + 1 releitura por
    // ciclo criado, em toda troca de mês do Fluxo). Ciclo criado entra
    // na lista em memória com os mesmos campos que o createPlan grava
    // para os fins da próxima volta; a âncora (descrição/categoria/
    // tipo) é a mesma do ciclo que o gerou, lida uma vez por raiz.
    const rows = await this.db.getAllAsync<InstallmentPlanRow & { root: string }>(
      `SELECT p.*, COALESCE(p.repeat_root_id, p.id) AS root
         FROM installment_plans p
        WHERE p.repeat_yearly = 1
        ORDER BY COALESCE(p.repeat_root_id, p.id), p.first_due_date`
    );
    const byRoot = new Map<string, InstallmentPlanRow[]>();
    for (const r of rows) {
      const list = byRoot.get(r.root) ?? [];
      list.push(r);
      byRoot.set(r.root, list);
    }
    let created = 0;
    for (const [root, cycles] of byRoot) {
      // Projeção: ciclos futuros nascem adiantados até o mês navegado
      // (ou 3 anos à frente), para o Fluxo futuro mostrar a repetição —
      // não só depois que o ciclo atual termina (Tiago, 2026-12-13).
      const horizon = throughMonth ?? InstallmentService.horizonMonth();
      let last = cycles[cycles.length - 1];
      let anchor: TransactionRow | null | undefined;
      for (let guard = 0; guard < 120 && last; guard++) {
      const nextFirst = addMonths(last.first_due_date, 12);
      if (nextFirst.slice(0, 7) > horizon) break;
      if (cycles.some((c) => c.first_due_date.slice(0, 7) === nextFirst.slice(0, 7))) continue;
      if (anchor === undefined) {
        anchor = last.original_transaction_id
          ? await this.transactions.getById(last.original_transaction_id)
          : null;
      }
      const novo = await this.createPlan({
        description: anchor?.description ?? 'Parcelamento',
        mode: last.mode,
        totalCents: last.total_cents ?? undefined,
        fixedAmountCents: last.fixed_amount_cents ?? undefined,
        totalInstallments: last.total_installments,
        firstDueDate: nextFirst,
        purchaseDate: nextFirst,
        cardId: last.card_id,
        accountId: last.account_id,
        categoryId: anchor?.category_id ?? null,
        groupTransactionId: last.group_transaction_id ?? null,
        type: anchor?.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
        stepMonths: last.step_months ?? 1,
        stepDays: last.step_days ?? null,
        repeatYearly: true,
        repeatRootId: root,
      });
      created++;
      last = {
        ...last,
        id: novo.planId,
        original_transaction_id: novo.transactionId,
        first_due_date: nextFirst,
        repeat_root_id: root,
      };
      cycles.push(last);
      }
    }
    return created;
  }

  /** v14: tipo do plano (EXPENSE/INCOME) — derivado do lançamento de origem
   *  (âncora). Planos desvinculados (só com parcelas pagas) tratam como EXPENSE
   *  — eles nunca chegam às edições de parcelas em aberto. */
  private async planTypeOf(plan: InstallmentPlanRow): Promise<'EXPENSE' | 'INCOME'> {
    if (!plan.original_transaction_id) return 'EXPENSE';
    const tx = await this.transactions.getById(plan.original_transaction_id);
    return tx?.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
  }

  /**
   * Edita os valores do plano A PARTIR DA PARCELA ATUAL (v7.0.5):
   *  - Plano de parcela fixa: `fixedAmountCents` vira o valor de todas as pendentes.
   *  - Plano de dividir total: `remainingTotalCents` é distribuído entre as pendentes
   *    (resto na última, sem perder centavos).
   *  - Parcelas PAID/CANCELED, seus itens de fatura e moves NÃO são alterados (ARQ-005).
   *  - O lançamento consolidado é recalculado para pagas + novo restante,
   *    mantendo o relatório de custo verdadeiro.
   *  v14 (bug 2): itens de fatura de planos INCOME permanecem NEGATIVOS.
   *  v17 (bug 3): a EDIÇÃO aceita os DOIS modos de cálculo (igual ao Novo
   *    Lançamento) — o usuário escolhe "Dividir total" OU "Parcela fixa" na
   *    hora de alterar, independentemente do modo de origem do plano; o modo
   *    escolhido passa a valer para o plano (total_cents/fixed_amount_cents
   *    são regravados na métrica nova).
   */
  async updateFromCurrent(planId: string, input: {
    mode?: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'; // v17: modo escolhido na edição
    fixedAmountCents?: number;    // modo FIXED_PER_MONTH
    remainingTotalCents?: number; // modo DIVIDE_TOTAL
    fromSequence?: number;        // default: primeira parcela em aberto
  }): Promise<{ fromSequence: number; updatedCount: number; newTotalCents: number; mode: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH' }> {
    await this.ensurePlanAll(planId);
    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Plano não encontrado');
    const all = await this.installments.getByPlan(planId);

    const firstPending = all.find((i) => i.status === 'PENDING');
    if (!firstPending) throw new Error('Não há parcelas em aberto para alterar');

    const from = input.fromSequence ?? firstPending.sequence_number;
    if (from < 1 || from > plan.total_installments) throw new Error('Parcela inicial inválida');

    const pending = all.filter((i) => i.status === 'PENDING' && i.sequence_number >= from);
    if (pending.length === 0) throw new Error('Não há parcelas em aberto a partir dessa parcela');

    const paidSum = all.filter((i) => i.status === 'PAID').reduce((a, b) => a + b.amount_cents, 0);

    // v17 (bug 3): o modo pode ser TROCADO na edição — default é o modo do plano.
    const mode = input.mode ?? plan.mode;
    let newAmounts: number[];
    if (mode === 'FIXED_PER_MONTH') {
      const fixed = input.fixedAmountCents ?? 0;
      if (fixed <= 0) throw new Error('Informe o novo valor da parcela');
      newAmounts = pending.map(() => fixed);
    } else {
      const remaining = input.remainingTotalCents ?? 0;
      if (remaining <= 0) throw new Error('Informe o novo total restante');
      newAmounts = divideCents(remaining, pending.length);
    }
    const newGrandTotal = paidSum + newAmounts.reduce((a, b) => a + b, 0);

    await this.db.transactionAsync(async () => {
      const income = (await this.planTypeOf(plan)) === 'INCOME';
      for (let k = 0; k < pending.length; k++) {
        const inst = pending[k];
        await this.installments.updateAmount(inst.id, newAmounts[k]);
        if (plan.card_id) {
          await this.invoiceService.updateInstallmentAmount(inst.id, income ? -newAmounts[k] : newAmounts[k]);
        } else if (plan.account_id) {
          await this.moves.updateAmountByInstallment(inst.id, newAmounts[k]);
        }
      }
      await this.plans.updateAmounts(
        planId,
        mode === 'DIVIDE_TOTAL' ? newGrandTotal : null,
        mode === 'FIXED_PER_MONTH' ? (input.fixedAmountCents ?? null) : null
      );
      // v17: o modo escolhido passa a valer para o plano (o quadro "divide
      // total / valor fixo" da lista passa a refletir a última edição).
      if (mode !== plan.mode) {
        await this.plans.setMode(planId, mode);
      }
      if (plan.original_transaction_id) {
        await this.transactions.updateAmount(plan.original_transaction_id, newGrandTotal);
      }
    });

    await this.syncRuleAnchor(planId);
    return { fromSequence: from, updatedCount: pending.length, newTotalCents: newGrandTotal, mode };
  }

  /**
   * v54 — ALTERA UMA PARCELA (valor e/ou vencimento) com ESCOPO:
   *  · scope 'ONE'       → só esta parcela (alteração pontual; as demais ficam);
   *  · scope 'FROM_HERE' → esta e as próximas EM ABERTO: o valor vale para todas
   *    e os vencimentos são RECALIBRADOS em sequência a partir da nova data
   *    (parcela n = nova data, n+1 = +1 período da cadência do plano, ...).
   *  Pagas nunca são tocadas. Tudo numa transação.
   */
  async updateParcel(
    planId: string,
    sequence: number,
    input: { amountCents?: number; dueDate?: string; scope: 'ONE' | 'FROM_HERE'; /** v63: recalcula as datas mesmo sem mudar a da parcela-alvo (mudança de frequência) */ recalibrate?: boolean }
  ): Promise<{ updatedCount: number }> {
    await this.ensurePlanAll(planId);
    const r = await this.db.transactionAsync(async () => {
      const plan = await this.plans.getById(planId);
      if (!plan) throw new Error('Plano não encontrado');
      const income = (await this.planTypeOf(plan)) === 'INCOME';
      let all = await this.installments.getByPlan(planId);
      const target = all.find((i) => i.sequence_number === sequence && i.status !== 'CANCELED');
      if (!target) throw new Error('Esta parcela não está em aberto');
      if (input.amountCents != null && target.status !== 'PENDING') {
        throw new Error('Esta parcela não está em aberto');
      }
      const pickGroup = () =>
        all
          .filter((i) => i.status === 'PENDING' && (input.scope === 'ONE' ? i.id === target.id : i.sequence_number >= sequence))
          .sort((a, b) => a.sequence_number - b.sequence_number);
      // Data: a parcela-alvo move mesmo paga; as seguintes só em aberto.
      const pickDateGroup = () =>
        all
          .filter((i) => i.id === target.id || (input.scope === 'FROM_HERE' && i.status === 'PENDING' && i.sequence_number > sequence))
          .sort((a, b) => a.sequence_number - b.sequence_number);

      // ---- 1) VALOR (primeiro: a data abaixo regrava o item com o valor novo) ----
      if (input.amountCents != null) {
        const amt = input.amountCents;
        if (!Number.isInteger(amt) || amt <= 0) throw new Error('Informe o valor da parcela');
        for (const inst of pickGroup()) {
          await this.installments.updateAmount(inst.id, amt);
          if (plan.card_id) {
            await this.invoiceService.updateInstallmentAmount(inst.id, income ? -amt : amt);
          } else if (plan.account_id) {
            await this.moves.updateAmountByInstallment(inst.id, amt);
          }
        }
        all = await this.installments.getByPlan(planId);
        const paidSum = all.filter((i) => i.status === 'PAID').reduce((a, b) => a + b.amount_cents, 0);
        const pendSum = all.filter((i) => i.status === 'PENDING').reduce((a, b) => a + b.amount_cents, 0);
        const grand = paidSum + pendSum;
        if (plan.mode === 'DIVIDE_TOTAL') {
          await this.plans.updateAmounts(planId, grand, null);
        } else {
          await this.plans.updateAmounts(planId, null, input.scope === 'FROM_HERE' ? amt : plan.fixed_amount_cents ?? null);
        }
        if (plan.original_transaction_id) {
          await this.transactions.updateAmount(plan.original_transaction_id, grand);
        }
      }

      // ---- 2) VENCIMENTO (recalibra as seguintes na cadência do plano) ----
      const stepDays = plan.step_days && plan.step_days > 0 ? Math.trunc(plan.step_days) : null;
      const stepMonths = Math.max(1, plan.step_months ?? 1);
      const dueOf = (base: string, k: number): string =>
        nextBusinessDay(stepDays ? addDays(base, k * stepDays) : addMonths(base, k * stepMonths));
      let moved = 0;
      if (input.dueDate && (input.dueDate !== target.due_date || input.recalibrate)) {
        const group = pickDateGroup();
        for (const inst of group) {
          const novoVenc = input.scope === 'ONE' ? input.dueDate : dueOf(input.dueDate, inst.sequence_number - sequence);
          if (novoVenc === inst.due_date) continue;
          if (plan.card_id) {
            const affected = await this.db.getAllAsync<{ invoice_id: string }>(
              'SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id = ?',
              [inst.id]
            );
            await this.invoiceItems.deleteByInstallments([inst.id]);
            await this.invoiceService.rebuildTotalsMany(affected.map((inv) => inv.invoice_id));
            await this.installments.setInvoiceId(inst.id, null);
            const signed = income ? -inst.amount_cents : inst.amount_cents;
            await this.invoiceService.registerInstallment(plan.card_id, inst.id, signed, novoVenc);
          } else {
            await this.moves.updateDateByInstallment(inst.id, novoVenc);
          }
          await this.installments.updateDueDate(inst.id, novoVenc);
          moved++;
        }
      }
      return { updatedCount: Math.max(moved, input.amountCents != null ? pickGroup().length : 0) };
    });
    // ONE é exceção pontual: a âncora da regra não pode virar a exceção,
    // senão os meses futuros não materializados nascem na data/valor dela.
    if (input.scope === 'FROM_HERE') await this.syncRuleAnchor(planId, sequence);
    return r;
  }

  /**
   * v63 — MUDA A FREQUÊNCIA do parcelamento já salvo (ex.: mensal → anual): grava a
   * cadência nova no plano e recalibra os vencimentos das parcelas EM ABERTO em
   * sequência, a partir do vencimento da primeira delas (fatura e conta acompanham).
   */
  async updateCadence(planId: string, cadence: { stepMonths: number; stepDays: number | null }): Promise<void> {
    await this.ensurePlanAll(planId);
    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Plano não encontrado');
    const newDays = cadence.stepDays && cadence.stepDays > 0 ? Math.trunc(cadence.stepDays) : null;
    const newMonths = newDays ? 1 : Math.max(1, Math.trunc(cadence.stepMonths || 1));
    const oldDays = plan.step_days && plan.step_days > 0 ? Math.trunc(plan.step_days) : null;
    if (oldDays === newDays && (newDays != null || Math.max(1, plan.step_months ?? 1) === newMonths)) return;
    const all = await this.installments.getByPlan(planId);
    const first = all.filter((i) => i.status === 'PENDING').sort((a, b) => a.sequence_number - b.sequence_number)[0];
    await this.db.runAsync('UPDATE installment_plans SET step_months = ?, step_days = ? WHERE id = ?', [newMonths, newDays, planId]);
    if (first) {
      await this.updateParcel(planId, first.sequence_number, { dueDate: first.due_date, scope: 'FROM_HERE', recalibrate: true });
    }
  }

  /**
   * v21 (bug 1) — EDIÇÃO COMPLETA DO PLANO (tela específica do parcelamento):
   *  o "Alterar" de um lançamento parcelado abre a tela do PRÓPRIO plano e cada
   *  campo alterado reflete estritamente nele, SEM tocar no que não mudou:
   *   · descrição/categoria/data da compra → transação-âncora;
   *   · modo (Dividir total / Parcela fixa) e valor → apenas parcelas EM ABERTO
   *     (pagas ficam intocadas — ARQ-005);
   *   · número de parcelas → cria novas continuando os vencimentos, ou cancela
   *     as em aberto que sobrarem além do novo total (pagas nunca são tocadas);
   *   · data da 1ª parcela em aberto → desloca os vencimentos das em aberto
   *     (itens de fatura e movimentos da conta acompanham);
   *   · destino (conta ↔ cartão) → movimentos/itens das em aberto migram.
   *  O total da âncora é regravado = pagas + restante (relatório de custo real).
   */
  /**
   * v26: o consolidado mudou de data — o parcelamento do grupo acompanha. Para
   * cada plano do grupo cuja 1ª parcela EM ABERTO vence no mês da data antiga,
   * a nova data vira a âncora da cadência (mesma regra do "Alterar" da parcela).
   */
  async followGroupDate(groupId: string, oldDate: string, newDate: string): Promise<void> {
    const plans = await this.db.getAllAsync<{ id: string }>(
      'SELECT id FROM installment_plans WHERE group_transaction_id = ?',
      [groupId]
    );
    for (const p of plans) {
      const first = await this.db.getFirstAsync<{ due_date: string }>(
        "SELECT due_date FROM installments WHERE plan_id = ? AND status = 'PENDING' ORDER BY sequence_number LIMIT 1",
        [p.id]
      );
      if (first && first.due_date.slice(0, 7) === oldDate.slice(0, 7)) {
        await this.updatePlanFields(p.id, { firstPendingDueDate: newDate });
      }
    }
  }

  /** Plano e sequência de uma parcela (tela da fatura — Alterar/Excluir). */
  async getPlanRefByInstallment(installmentId: string): Promise<{ plan_id: string; sequence_number: number } | null> {
    return this.db.getFirstAsync<{ plan_id: string; sequence_number: number }>(
      'SELECT plan_id, sequence_number FROM installments WHERE id = ?',
      [installmentId]
    );
  }

  /** Planos (linhas Parceladas) de um grupo consolidado — com a âncora e os contadores. */
  async listPlansByGroup(groupId: string): Promise<GroupPlanRow[]> {
    return this.db.getAllAsync<GroupPlanRow>(
      `SELECT p.id AS plan_id, t.id AS anchor_id, t.type, t.amount_cents, t.description,
              t.category_id, p.account_id, p.card_id, p.total_installments, p.mode,
              p.total_cents, p.fixed_amount_cents, p.step_months, p.step_days, p.repeat_yearly,
              MAX(0, p.total_installments - (COALESCE(p.anchor_sequence,1)-1)
                - (SELECT COUNT(*) FROM installments i WHERE i.plan_id = p.id AND i.status IN ('PAID','CANCELED') AND i.sequence_number >= COALESCE(p.anchor_sequence,1))) AS pending_count,
              COALESCE((SELECT SUM(i.amount_cents) FROM installments i WHERE i.plan_id = p.id AND i.status = 'PAID'), 0) AS paid_cents
         FROM installment_plans p
         LEFT JOIN transactions t ON t.id = p.original_transaction_id
        WHERE p.group_transaction_id = ?
        ORDER BY p.first_due_date`,
      [groupId]
    );
  }

  /**
   * v87 (BUG ALTA): a edição do plano inteiro (âncora, vencimentos, contagem,
   * destino e valores) passa a rodar DENTRO de UMA transação. Antes, um erro
   * no meio (ex.: reduzir o nº de parcelas até não sobrar nenhuma em aberto)
   * deixava o banco PELA METADE — itens de fatura apagados, parcelas
   * canceladas, valores novos — e o erro chegava ao usuário como se nada
   * tivesse sido salvo. Agora ou entra tudo, ou nada muda.
   */
  async updatePlanFields(planId: string, patch: PlanFieldsPatch): Promise<{ updatedCount: number; newTotalCents: number }> {
    await this.ensurePlanAll(planId);
    const r = await this.db.transactionAsync(() => this.updatePlanFieldsTx(planId, patch));
    await this.syncRuleAnchor(planId);
    return r;
  }

  /** Corpo da edição do plano — roda dentro da transação aberta por updatePlanFields. */
  private async updatePlanFieldsTx(planId: string, patch: PlanFieldsPatch): Promise<{ updatedCount: number; newTotalCents: number }> {
    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Plano não encontrado');
    const anchor = plan.original_transaction_id
      ? await this.transactions.getById(plan.original_transaction_id)
      : null;
    const planType = await this.planTypeOf(plan);
    const income = planType === 'INCOME';

    let all = await this.installments.getByPlan(planId);
    let pendings = all.filter((i) => i.status === 'PENDING');
    /** v21: total restante ANTES da mudança de contagem — redistribuir por mais
     *  parcelas NÃO pode mudar o total restante do usuário. */
    let restanteAntesDeContagem: number | null = null;
    /** v69: contagem mudou de fato, e quais parcelas nasceram nesta edição. */
    let countChanged = false;
    let countIncreased = false;
    const newParcelIds: string[] = [];

    // v87 (BUG MÉDIA): a CADÊNCIA do plano (v68 "Repetir") era perdida na
    // edição — semanal/bimestral/trimestral voltava a ser MENSAL quando o
    // usuário mudava a data da 1ª parcela ou aumentava o nº de parcelas.
    const stepDays = plan.step_days && plan.step_days > 0 ? Math.trunc(plan.step_days) : null;
    const stepMonths = Math.max(1, plan.step_months ?? 1);
    /** Vencimento da kª parcela a partir de uma base, respeitando a cadência. */
    const dueOf = (base: string, k: number): string =>
      nextBusinessDay(stepDays ? addDays(base, k * stepDays) : addMonths(base, k * stepMonths));

    // ---------- 1) Âncora: descrição, categoria e data da compra ----------
    if (anchor) {
      const newDesc = patch.description?.trim();
      const newDate = patch.purchaseDate && patch.purchaseDate !== anchor.occurred_on ? patch.purchaseDate : null;
      if (newDesc || patch.categoryId !== undefined || newDate) {
        await this.db.runAsync(
          `UPDATE transactions SET
             description = COALESCE(?, description),
             category_id = COALESCE(?, category_id),
             occurred_on = COALESCE(?, occurred_on),
             occurred_at = COALESCE(?, occurred_at)
           WHERE id = ?`,
          [newDesc ?? null, patch.categoryId !== undefined ? patch.categoryId : null, newDate, newDate ? noonUtcIsoOf(newDate) : null, anchor.id]
        );
      }
    }

    // ---------- 2) Data da 1ª parcela EM ABERTO: reposiciona os vencimentos ----------
    // v22 (bug 2): a nova data é a ÂNCORA da cadência das em aberto — vale para
    // mudança de MÊS e também de DIA dentro do mesmo mês (antes o delta era
    // calculado só em meses: mudar o dia não fazia NADA na tela). Os vencimentos
    // seguem mensais a partir da nova data; em CARTÃO o item da fatura acompanha
    // (sai da fatura antiga e nasce na fatura do mês do novo vencimento) e em
    // CONTA o movimento acompanha. Parcelas pagas nunca são tocadas.
    if (patch.firstPendingDueDate && pendings.length > 0) {
      const firstP = pendings[0];
      const newDue = patch.firstPendingDueDate;
      if (newDue !== firstP.due_date) {
        for (let k = 0; k < pendings.length; k++) {
          const inst = pendings[k];
          const novoVenc = dueOf(newDue, k);
          if (novoVenc === inst.due_date) continue;
          if (plan.card_id) {
            // CARTÃO: move o item para a fatura do mês do novo vencimento
            const affected = await this.db.getAllAsync<{ invoice_id: string }>(
              'SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id = ?',
              [inst.id]
            );
            await this.invoiceItems.deleteByInstallments([inst.id]);
            await this.invoiceService.rebuildTotalsMany(affected.map((inv) => inv.invoice_id));
            await this.installments.setInvoiceId(inst.id, null);
            const signed = income ? -inst.amount_cents : inst.amount_cents;
            await this.invoiceService.registerInstallment(plan.card_id, inst.id, signed, novoVenc);
          } else {
            await this.moves.updateDateByInstallment(inst.id, novoVenc);
          }
          await this.installments.updateDueDate(inst.id, novoVenc);
        }
        all = await this.installments.getByPlan(planId);
        pendings = all.filter((i) => i.status === 'PENDING');
      }
    }

    // ---------- 3) Número de parcelas: cria/cancela (em aberto apenas) ----------
    if (patch.totalInstallments != null) {
      const novoTotal = patch.totalInstallments;
      if (!Number.isInteger(novoTotal) || novoTotal < 1) throw new Error('Número de parcelas inválido');
      const existentes = all.filter((i) => i.status !== 'CANCELED');
      // v29: maior sequência (== quantidade nos planos de sempre; nos que começam
      // na "parcela atual" há menos linhas que o total do plano).
      const atual = existentes.reduce((m, i) => Math.max(m, i.sequence_number), 0);
      restanteAntesDeContagem = pendings.reduce((a, b) => a + b.amount_cents, 0);
      const lastDue = existentes.reduce((acc, i) => (i.due_date > acc ? i.due_date : acc), plan.first_due_date);
      if (novoTotal > atual) {
        // Novas parcelas continuam a sequência e os vencimentos mensais
        countChanged = true;
        countIncreased = true;
        for (let k = 0; k < novoTotal - atual; k++) {
          const dueDate = dueOf(lastDue, k + 1);
          const instId = genId();
          newParcelIds.push(instId);
          await this.installments.insert({
            id: instId,
            plan_id: planId,
            sequence_number: atual + k + 1,
            amount_cents: 1, // regravado na redistribuição abaixo
            due_date: dueDate,
            invoice_id: null,
            status: 'PENDING',
          });
        }
        all = await this.installments.getByPlan(planId);
        pendings = all.filter((i) => i.status === 'PENDING');
      } else if (novoTotal < atual) {
        // Cancela (fisicamente) as em aberto além do novo total — pagas ficam
        const cancelaveis = pendings.filter((i) => i.sequence_number > novoTotal);
        if (cancelaveis.length > 0) {
          countChanged = true;
          const targetIds = cancelaveis.map((i) => i.id);
          if (plan.card_id) {
            const affected = await this.db.getAllAsync<{ invoice_id: string }>(
              `SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id IN (${targetIds.map(() => '?').join(',')})`,
              targetIds as never
            );
            await this.invoiceItems.deleteByInstallments(targetIds);
            await this.invoiceService.rebuildTotalsMany(affected.map((inv) => inv.invoice_id));
          }
          for (const inst of cancelaveis) {
            await this.moves.deleteByInstallment(inst.id);
            await this.installments.delete(inst.id);
          }
          all = await this.installments.getByPlan(planId);
          pendings = all.filter((i) => i.status === 'PENDING');
        }
      }
    }

    if (pendings.length === 0) {
      throw new Error('Não há parcelas em aberto neste plano — o que pode mudar agora é só descrição/categoria/data da compra');
    }

    // ---------- 4) Destino (conta ↔ cartão): migra as EM ABERTO ----------
    const newAccountId = patch.accountId !== undefined ? patch.accountId : null;
    const newCardId = patch.cardId !== undefined ? patch.cardId : null;
    const destinoMudou =
      (newCardId != null && newCardId !== (plan.card_id ?? null)) ||
      (newAccountId != null && newAccountId !== (plan.account_id ?? null)) ||
      (newCardId != null && !!plan.account_id) ||
      (newAccountId != null && !!plan.card_id);
    if (destinoMudou && (newCardId || newAccountId)) {
      // limpa os efeitos atuais das em aberto (moves + itens de fatura)
      const targetIds = pendings.map((i) => i.id);
      if (plan.card_id) {
        const affected = await this.db.getAllAsync<{ invoice_id: string }>(
          `SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id IN (${targetIds.map(() => '?').join(',')})`,
          targetIds as never
        );
        await this.invoiceItems.deleteByInstallments(targetIds);
        await this.invoiceService.rebuildTotalsMany(affected.map((inv) => inv.invoice_id));
      }
      for (const inst of pendings) {
        await this.moves.deleteByInstallment(inst.id);
        await this.installments.setInvoiceId(inst.id, null);
      }
      // regrava o destino do plano (XOR garantido pelo CHECK do schema)
      await this.plans.updateTarget(planId, newAccountId ?? null, newCardId ?? null);
      plan.account_id = newAccountId ?? null;
      plan.card_id = newCardId ?? null;
      // recria os efeitos no destino novo
      for (const inst of pendings) {
        if (plan.card_id) {
          await this.installments.setInvoiceId(inst.id, null);
          const signed = income ? -inst.amount_cents : inst.amount_cents;
          await this.invoiceService.registerInstallment(plan.card_id, inst.id, signed, inst.due_date);
        } else if (plan.account_id) {
          await this.moves.insert({
            id: genId(),
            transaction_id: null,
            installment_id: inst.id,
            invoice_payment_id: null,
            account_id: plan.account_id,
            direction: income ? 'CREDIT' : 'DEBIT',
            amount_cents: inst.amount_cents,
            effective_date: inst.due_date,
            status: 'CONFIRMED',
          });
        }
      }
    }

    // ---------- 5) Modo e valor: regrava as EM ABERTO ----------
    const mode = patch.mode ?? plan.mode;
    const modeChanged = patch.mode !== undefined && patch.mode !== plan.mode;
    const valueChanged = patch.divideTotalCents !== undefined || patch.fixedAmountCents !== undefined;
    let newAmounts: number[] | null = null;
    // v69: a redistribuição só roda quando modo, valor ou contagem mudar de
    // fato. Edição só de data, descrição, categoria ou destino NÃO regrava
    // valores — preserva valores pontuais (ex.: uma parcela alterada para
    // 112 enquanto o fixo do plano é 115). Antes, `patch.mode` sempre
    // presente bastava para redistribuir tudo para o fixo antigo.
    const precisaRedistribuir = modeChanged || valueChanged || countChanged;
    if (precisaRedistribuir) {
      if (modeChanged || valueChanged || (mode === 'DIVIDE_TOTAL' && countIncreased)) {
        if (mode === 'FIXED_PER_MONTH') {
          const fixed = patch.fixedAmountCents ?? plan.fixed_amount_cents ?? 0;
          if (fixed <= 0) throw new Error('Informe o valor da parcela');
          newAmounts = pendings.map(() => fixed);
        } else {
          // v21: sem total explícito, mantém o restante de antes da mudança de
          // contagem (o mesmo valor, espalhado pelo novo número de parcelas)
          const totalRestante =
            patch.divideTotalCents
            ?? (restanteAntesDeContagem != null && restanteAntesDeContagem > 0
              ? restanteAntesDeContagem
              : pendings.reduce((a, b) => a + b.amount_cents, 0));
          if (totalRestante <= 0) throw new Error('Informe o total restante');
          newAmounts = divideCents(totalRestante, pendings.length);
        }
        for (let k = 0; k < pendings.length; k++) {
          await this.installments.updateAmount(pendings[k].id, newAmounts[k]);
          if (plan.card_id) {
            await this.invoiceService.updateInstallmentAmount(pendings[k].id, income ? -newAmounts[k] : newAmounts[k]);
          } else if (plan.account_id) {
            await this.moves.updateAmountByInstallment(pendings[k].id, newAmounts[k]);
          }
        }
        if (mode !== plan.mode) await this.plans.setMode(planId, mode);
      } else if (countIncreased) {
        // FIXED + mais parcelas: só as novas recebem o valor fixo; as
        // existentes mantêm o valor que têm (inclusive pontual).
        const fixed = patch.fixedAmountCents ?? plan.fixed_amount_cents ?? 0;
        if (fixed <= 0) throw new Error('Informe o valor da parcela');
        for (const inst of pendings.filter((i) => newParcelIds.includes(i.id))) {
          await this.installments.updateAmount(inst.id, fixed);
          if (plan.card_id) {
            await this.invoiceService.updateInstallmentAmount(inst.id, income ? -fixed : fixed);
          } else if (plan.account_id) {
            await this.moves.updateAmountByInstallment(inst.id, fixed);
          }
        }
      }
      // Contagem reduzida sem mudança de modo/valor: as restantes mantêm o valor.
    }

    // ---------- 5b) Parcelas SEM item de fatura (plano de CARTÃO) ----------
    // v87 (BUG ALTA): ao AUMENTAR o nº de parcelas, as novas nasceram com
    // `invoice_id = NULL` e NUNCA recebiam item de fatura — apareciam na tela
    // do plano, mas nunca entravam na fatura, não contavam no total e o
    // usuário nunca era cobrado por elas (o parcelamento "some" do cartão).
    // Aqui toda parcela em aberto de plano de cartão ganha o item, com o
    // valor e o vencimento já ajustados.
    if (plan.card_id) {
      all = await this.installments.getByPlan(planId);
      pendings = all.filter((i) => i.status === 'PENDING');
      for (const inst of pendings) {
        const item = await this.db.getFirstAsync<{ id: string }>(
          'SELECT id FROM invoice_items WHERE installment_id = ? LIMIT 1',
          [inst.id]
        );
        if (item) continue;
        const signed = income ? -inst.amount_cents : inst.amount_cents;
        await this.invoiceService.registerInstallment(plan.card_id, inst.id, signed, inst.due_date);
      }
    }

    // ---------- 6) Totais regravados: pagas + restante ----------
    all = await this.installments.getByPlan(planId);
    const paidSum = all.filter((i) => i.status === 'PAID').reduce((a, b) => a + b.amount_cents, 0);
    const restante = all.filter((i) => i.status === 'PENDING').reduce((a, b) => a + b.amount_cents, 0);
    const newGrandTotal = paidSum + restante;
    // v65: o TOTAL do plano acompanha a maior sequência viva. Reduzir 360 → 330
    // passa a mostrar 330 (antes o campo cancelava as parcelas mas deixava o
    // plano em 360) e aumentar de volta restaura o total.
    const maiorSeq = all
      .filter((i) => i.status !== 'CANCELED')
      .reduce((m, i) => Math.max(m, i.sequence_number), 0);
    if (maiorSeq > 0) {
      await this.db.runAsync('UPDATE installment_plans SET total_installments = ? WHERE id = ?', [maiorSeq, planId]);
    }
    await this.plans.updateAmounts(
      planId,
      mode === 'DIVIDE_TOTAL' ? newGrandTotal : null,
      mode === 'FIXED_PER_MONTH' ? (newAmounts ? newAmounts[0] : (plan.fixed_amount_cents ?? null)) : null
    );
    if (anchor) {
      await this.transactions.updateAmount(anchor.id, newGrandTotal);
    }

    return { updatedCount: pendings.length, newTotalCents: newGrandTotal };
  }

  /**
   * Exclui parcelas EM ABERTO (v7.0.6) — pagas NUNCA são tocadas (ARQ-005):
   *  - onlyCurrent: cancela apenas a 1ª parcela PENDING (a "atual").
   *  - Caso contrário: cancela a 1ª PENDING e todas as seguintes.
   *  - Cartão: itens derivados saem das faturas (totais recalculados).
   *  - Conta: débitos future-dated das parcelas canceladas são APAGADOS
   *    (v18 (bug 2): exclusão física — igual à regra v10; antes ficava um
   *    movimento VOIDED, o que mantinha a parcela "viva" em alguns pontos).
   *  - Lançamento consolidado é recalculado = pagas + restante em aberto.
   */
  async cancelFromCurrent(planId: string, opts: { onlyCurrent: boolean }): Promise<{
    canceledCount: number;
    firstSequence: number;
    paidCount: number;
    remainingCount: number;
    newTotalCents: number;
  }> {
    await this.ensurePlanAll(planId);
    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Plano não encontrado');
    const all = await this.installments.getByPlan(planId);

    const firstPending = all.find((i) => i.status === 'PENDING');
    if (!firstPending) throw new Error('Não há parcelas em aberto para excluir');

    const targets = opts.onlyCurrent
      ? [firstPending]
      : all.filter((i) => i.status === 'PENDING' && i.sequence_number >= firstPending.sequence_number);
    const targetIds = targets.map((i) => i.id);

    const paidSum = all.filter((i) => i.status === 'PAID').reduce((a, b) => a + b.amount_cents, 0);
    const remainingAfter = all.filter((i) => i.status === 'PENDING' && !targetIds.includes(i.id));
    const newTotal = paidSum + remainingAfter.reduce((a, b) => a + b.amount_cents, 0);

    await this.db.transactionAsync(async () => {
      for (const inst of targets) {
        await this.installments.setStatus(inst.id, 'CANCELED');
        await this.moves.deleteByInstallment(inst.id); // v18 (bug 2): exclusão física — o débito some de vez
      }
      // Fatura: remove itens derivados e recalcula os totais afetados
      if (plan.card_id && targetIds.length) {
        const affected = await this.db.getAllAsync<{ invoice_id: string }>(
          `SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id IN (${targetIds.map(() => '?').join(',')})`,
          targetIds as never
        );
        await this.invoiceItems.deleteByInstallments(targetIds);
        await this.invoiceService.rebuildTotalsMany(affected.map((inv) => inv.invoice_id));
      }
      // v18 (bug 4): se não sobrou NENHUMA parcela (nenhuma paga), o plano e o
      // cabeçalho da compra são apagados — antes o total virava 0 e estourava
      // "CHECK constraint failed: amount_cents > 0" ao excluir TODAS as parcelas
      // em aberto de um parcelamento sem nenhuma paga. (countByPlan conta
      // também as CANCELADAS — por isso o critério é o NOVO TOTAL zerado.)
      if (newTotal <= 0) {
        // Nenhuma paga e nada restante: parcelas, plano e cabeçalho da compra
        // são apagados FISICAMENTE (as linhas CANCELED precisam sair antes do
        // plano — FK installments.plan_id → installment_plans).
        for (const inst of await this.installments.getByPlan(planId)) {
          if (inst.status !== 'PAID') await this.installments.delete(inst.id);
        }
        await this.plans.deletePlan(planId);
        if (plan.original_transaction_id) {
          await this.transactions.delete(plan.original_transaction_id);
        }
      } else {
        // Consolidado = pagas + restante (relatório de custo verdadeiro)
        await this.plans.updateAmounts(
          planId,
          plan.mode === 'DIVIDE_TOTAL' ? newTotal : null,
          plan.mode === 'FIXED_PER_MONTH' ? plan.fixed_amount_cents : null
        );
        if (plan.original_transaction_id) {
          await this.transactions.updateAmount(plan.original_transaction_id, newTotal);
        }
      }
    });

    return {
      canceledCount: targets.length,
      firstSequence: firstPending.sequence_number,
      paidCount: all.filter((i) => i.status === 'PAID').length,
      remainingCount: remainingAfter.length,
      newTotalCents: newTotal,
    };
  }

  /**
   * Visão dual — sempre separadas (regra de ouro).
   * v18 (bug 2): o "Fluxo mensal (caixa)" NÃO lista mais parcelas CANCELADAS —
   * a exclusão feita no Fluxo (ou aqui) se reflete NOS DOIS LUGARES na hora:
   * parcela excluída sai do Fluxo principal E desta lista simultaneamente.
   * O total do relatório de custo continua verdadeiro (pagas + restantes).
   */
  async getDualView(planId: string) {
    await this.ensurePlanAll(planId);
    const plan = await this.plans.getById(planId);
    if (!plan) return null;
    const all = await this.installments.getByPlan(planId);
    const installments = all.filter((inst: InstallmentRow) => inst.status !== 'CANCELED');
    const original = plan.original_transaction_id
      ? await this.transactions.getById(plan.original_transaction_id)
      : null;

    const cashFlow = installments.map((inst: InstallmentRow) => ({
      sequence: inst.sequence_number,
      dueDate: inst.due_date,
      amountCents: inst.amount_cents,
      status: inst.status,
    }));

    const costReport = {
      occurredOn: original?.occurred_on ?? plan.first_due_date,
      totalCents: original?.amount_cents ?? cashFlow.reduce((a, b) => a + b.amountCents, 0),
      description: original?.description ?? '',
    };

    return {
      plan,
      cashFlow,          // visão 1: fluxo por vencimento
      costReport,        // visão 2: custo total na data da compra
      remainingCents: cashFlow.filter((c) => c.status === 'PENDING').reduce((a, b) => a + b.amountCents, 0),
      createdAt: nowIso(),
    };
  }

  async listPlans() {
    return this.plans.listWithSummary();
  }

  /**
   * v10 — STATUS DA PARCELA NO FLUXO (toggle Pago/Não pago, igual aos
   * lançamentos comuns):
   *  - paid = true  -> parcela PAID; o débito da conta passa a valer A PARTIR
   *    DE HOJE (o pagamento aconteceu agora — entra no saldo atual).
   *  - paid = false -> parcela PENDING (Não pago); o débito volta para a DATA
   *    DE VENCIMENTO (previsão).
   *  Aplica-se a parcelas de planos em CONTA. Parcelas de cartão são pagas
   *  pela fatura e não passam por aqui.
   */
  async setPaymentStatus(installmentId: string, paid: boolean, effectiveDate?: string): Promise<void> {
    const inst = await this.installments.getById(installmentId);
    if (!inst) throw new Error('Parcela não encontrada');
    if (inst.status === 'CANCELED') throw new Error('Parcela excluída — status indisponível');
    await this.db.transactionAsync(async () => {
      await this.installments.setStatus(installmentId, paid ? 'PAID' : 'PENDING');
      const moves = await this.moves.getByInstallment(installmentId);
      for (const m of moves) {
        if (m.status !== 'CONFIRMED') continue;
        await this.moves.updateMove(m.id, { effective_date: paid ? (effectiveDate ?? todaySP()) : inst.due_date });
      }
    });
  }

  /**
   * v10 — EXCLUSÃO "DA PARCELA EM DIANTE" (tela de fatura): cancela as
   * parcelas PENDING com sequência >= fromSequence. Pagas ficam intocadas.
   * v21 (bug 4): opção onlyOne — cancela APENAS a parcela indicada (usada
   *  pelo diálogo de confirmação "Excluir apenas esta").
   */
  async cancelFromSequence(planId: string, fromSequence: number, opts?: { onlyOne?: boolean }): Promise<{
    canceledCount: number;
    firstSequence: number;
    paidCount: number;
    remainingCount: number;
    newTotalCents: number;
  }> {
    await this.ensurePlanAll(planId);
    const all = await this.installments.getByPlan(planId);
    const firstPending = all.find((i) => i.status === 'PENDING');
    if (!firstPending) throw new Error('Não há parcelas em aberto para excluir');
    const from = Math.max(fromSequence, firstPending.sequence_number);
    const targets = opts?.onlyOne
      ? all.filter((i) => i.status === 'PENDING' && i.sequence_number === from)
      : all.filter((i) => i.status === 'PENDING' && i.sequence_number >= from);
    if (targets.length === 0) throw new Error('Não há parcelas em aberto a partir dessa parcela');
    const targetIds = targets.map((i) => i.id);

    const paidSum = all.filter((i) => i.status === 'PAID').reduce((a, b) => a + b.amount_cents, 0);
    const remainingAfter = all.filter((i) => i.status === 'PENDING' && !targetIds.includes(i.id));
    const newTotal = paidSum + remainingAfter.reduce((a, b) => a + b.amount_cents, 0);

    await this.db.transactionAsync(async () => {
      for (const inst of targets) {
        await this.installments.setStatus(inst.id, 'CANCELED');
        await this.moves.deleteByInstallment(inst.id); // v10: exclusão física
      }
      const plan = await this.plans.getById(planId);
      if (plan?.card_id && targetIds.length) {
        const affected = await this.db.getAllAsync<{ invoice_id: string }>(
          `SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id IN (${targetIds.map(() => '?').join(',')})`,
          targetIds as never
        );
        await this.invoiceItems.deleteByInstallments(targetIds);
        await this.invoiceService.rebuildTotalsMany(affected.map((inv) => inv.invoice_id));
      }
      // v18 (bug 4): plano sem nenhuma parcela restante sai de vez (com o
      // cabeçalho da compra) — sem total 0 no banco (mesma correção do acima)
      if (newTotal <= 0) {
        for (const inst of await this.installments.getByPlan(planId)) {
          if (inst.status !== 'PAID') await this.installments.delete(inst.id);
        }
        await this.plans.deletePlan(planId);
        if (plan?.original_transaction_id) {
          await this.transactions.delete(plan.original_transaction_id);
        }
      } else {
        await this.plans.updateAmounts(
          planId,
          plan?.mode === 'DIVIDE_TOTAL' ? newTotal : null,
          plan?.mode === 'FIXED_PER_MONTH' ? (plan.fixed_amount_cents ?? null) : null
        );
        if (plan?.original_transaction_id) {
          await this.transactions.updateAmount(plan.original_transaction_id, newTotal);
        }
      }
    });

    return {
      canceledCount: targets.length,
      firstSequence: from,
      paidCount: all.filter((i) => i.status === 'PAID').length,
      remainingCount: remainingAfter.length,
      newTotalCents: newTotal,
    };
  }

  /**
   * v65 — ANTECIPAR PARCELAS (sempre as ÚLTIMAS do plano para cá):
   *  · remove as N últimas parcelas EM ABERTO — itens de fatura e movimentos
   *    saem junto (mesma mecânica da exclusão v10/v18); as que ficam não
   *    mudam valor nem data, em qualquer modo;
   *  · o total do plano CAI (360 → 330) — o Fluxo passa a contar 113/330;
   *  · o custo total regravado = âncora − nominal das que saem + valor pago
   *    (o desconto não é custo; o valor pago não pode sumir do relatório);
   *  · cria UMA despesa pelo valor pago, com a quantidade antecipada e o
   *    desconto gravados no PRÓPRIO lançamento (negativo = acréscimo).
   *  Antecipou tudo? Vira quitação: o plano sai do Fluxo (e, sem nenhuma
   *  paga, plano e cabeçalho da compra são apagados — regra da v18 bug 4).
   *  Excluir o lançamento depois NÃO devolve as parcelas (a tela avisa);
   *  para voltar atrás, aumente o nº de parcelas na edição do plano.
   */
  /** Antecipação: quita as ÚLTIMAS parcelas em aberto (do final para cá). */
  async anticipateFromEnd(planId: string, input: {
    quantity: number;
    paidCents: number;
    date: string;
    accountId: string;
  }): Promise<{ nominalCents: number; discountCents: number; remainingCount: number; newTotalInstallments: number }> {
    return this.settleInstallments(planId, input, 'END');
  }

  /** Vincendas: quita as PRÓXIMAS parcelas em aberto (da atual para frente). */
  async amortizeFromStart(planId: string, input: {
    quantity: number;
    paidCents: number;
    date: string;
    accountId: string;
  }): Promise<{ nominalCents: number; discountCents: number; remainingCount: number; newTotalInstallments: number }> {
    return this.settleInstallments(planId, input, 'START');
  }

  /** Baixa comum: quita N parcelas em aberto (as últimas ou as próximas) e cria o pagamento. */
  private async settleInstallments(planId: string, input: {
    quantity: number;
    paidCents: number;
    date: string;
    accountId: string;
  }, direction: 'START' | 'END'): Promise<{ nominalCents: number; discountCents: number; remainingCount: number; newTotalInstallments: number }> {
    const label = direction === 'START' ? 'Vincendas' : 'Antecipação';
    if (!Number.isInteger(input.quantity) || input.quantity < 1) throw new Error('Informe a quantidade de parcelas');
    // Valor zero é válido: movimento feito antes (ex.: amortização antiga)
    // que o usuário só quer refletir nas parcelas, sem lançar pagamento.
    if (input.paidCents < 0) throw new Error('Informe o valor que você está pagando');
    if (input.paidCents > 0 && !input.accountId) throw new Error('Escolha a conta do pagamento');
    await this.ensurePlanAll(planId);
    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Plano não encontrado');
    if ((await this.planTypeOf(plan)) === 'INCOME') throw new Error(`${label} vale para plano de despesa`);
    const all = await this.installments.getByPlan(planId);
    const pendings = all.filter((i) => i.status === 'PENDING').sort((a, b) => a.sequence_number - b.sequence_number);
    if (pendings.length === 0) throw new Error(`Não há parcelas em aberto para ${direction === 'START' ? 'pagar' : 'antecipar'}`);
    if (input.quantity > pendings.length) throw new Error(`Só há ${pendings.length} parcela(s) em aberto`);

    const targets = direction === 'START' ? pendings.slice(0, input.quantity) : pendings.slice(-input.quantity);
    // nominal = soma dos valores REAIS das parcelas que saem (com reajuste, entra o valor real)
    const nominal = targets.reduce((a, b) => a + b.amount_cents, 0);
    const discount = nominal - input.paidCents; // negativo = acréscimo (juros/multa)
    const targetIds = targets.map((i) => i.id);

    return this.db.transactionAsync(async () => {
      // despesa do pagamento (data futura segue a regra geral: nasce previsão)
      const anchor = plan.original_transaction_id ? await this.transactions.getById(plan.original_transaction_id) : null;
      if (input.paidCents > 0) {
        await this.txService.createAccountExpense({
          description: `Antecipação de ${targets.length} parcela(s)`,
          amountCents: input.paidCents,
          date: input.date,
          categoryId: anchor?.category_id ?? null,
          accountId: input.accountId,
          // MANUAL (e não INSTALLMENT): este é um pagamento real em conta e
          // precisa aparecer no Fluxo/orçamento — o app esconde da raiz tudo
          // com source INSTALLMENT (é a âncora interna do plano).
          source: 'MANUAL',
          anticipatedInstallments: targets.length,
          anticipatedDiscountCents: discount,
        });
      }
      const r = await this.settleTargetsTx(plan, all, targets, direction, input.paidCents);
      return { nominalCents: nominal, discountCents: discount, ...r };
    });
  }

  /**
   * v201.1 — PARCELAMENTO PURO: baixa em lote nos componentes do grupo
   * (ex.: Financiamento = Juros + Amortização + Seguro). A mesma
   * quantidade sai de cada plano de despesa, numa transação só, com UM
   * lançamento de antecipação pelo valor total. O valor pago é rateado
   * entre os componentes na proporção do nominal de cada um.
   */
  async settleGroupPlans(planIds: string[], input: {
    quantity: number;
    paidCents: number;
    date: string;
    accountId: string;
  }, direction: 'START' | 'END' | 'ALL'): Promise<{ nominalCents: number; discountCents: number }> {
    if (direction !== 'ALL' && (!Number.isInteger(input.quantity) || input.quantity < 1)) {
      throw new Error('Informe a quantidade de parcelas');
    }
    if (input.paidCents < 0) throw new Error('Informe o valor que você está pagando');
    if (input.paidCents > 0 && !input.accountId) throw new Error('Escolha a conta do pagamento');
    if (planIds.length === 0) throw new Error('Nenhum parcelamento no grupo');

    type Prepared = {
      plan: InstallmentPlanRow;
      all: Awaited<ReturnType<InstallmentRepo['getByPlan']>>;
      targets: Awaited<ReturnType<InstallmentRepo['getByPlan']>>;
      nominal: number;
    };
    const prepared: Prepared[] = [];
    for (const planId of planIds) {
      await this.ensurePlanAll(planId);
      const plan = await this.plans.getById(planId);
      if (!plan) throw new Error('Plano não encontrado');
      if ((await this.planTypeOf(plan)) === 'INCOME') continue; // receita fica fora
      const all = await this.installments.getByPlan(planId);
      const pendings = all.filter((i) => i.status === 'PENDING').sort((a, b) => a.sequence_number - b.sequence_number);
      if (pendings.length === 0) continue;
      if (direction !== 'ALL' && input.quantity > pendings.length) {
        const anchor = plan.original_transaction_id ? await this.transactions.getById(plan.original_transaction_id) : null;
        throw new Error(`"${anchor?.description ?? 'Componente'}" só tem ${pendings.length} parcela(s) em aberto`);
      }
      const targets = direction === 'ALL'
        ? pendings
        : direction === 'START'
          ? pendings.slice(0, input.quantity)
          : pendings.slice(-input.quantity);
      prepared.push({ plan, all, targets, nominal: targets.reduce((a, b) => a + b.amount_cents, 0) });
    }
    if (prepared.length === 0) throw new Error('Não há parcelas em aberto para baixar');
    const nominalTotal = prepared.reduce((a, b) => a + b.nominal, 0);
    const discount = nominalTotal - input.paidCents;
    const labelQty = direction === 'ALL'
      ? Math.max(...prepared.map((p) => p.targets.length))
      : input.quantity;

    return this.db.transactionAsync(async () => {
      const first = prepared[0].plan;
      const anchor = first.original_transaction_id ? await this.transactions.getById(first.original_transaction_id) : null;
      if (input.paidCents > 0) {
        await this.txService.createAccountExpense({
          description: `Antecipação de ${labelQty} parcela(s)`,
          amountCents: input.paidCents,
          date: input.date,
          categoryId: anchor?.category_id ?? null,
          accountId: input.accountId,
          source: 'MANUAL',
          anticipatedInstallments: labelQty,
          anticipatedDiscountCents: discount,
        });
      }
      let allocated = 0;
      for (let idx = 0; idx < prepared.length; idx++) {
        const p = prepared[idx];
        const share = idx === prepared.length - 1
          ? input.paidCents - allocated
          : nominalTotal > 0
            ? Math.round((input.paidCents * p.nominal) / nominalTotal)
            : 0;
        allocated += share;
        await this.settleTargetsTx(
          p.plan, p.all, p.targets,
          direction === 'START' ? 'START' : 'END',
          share
        );
      }
      return { nominalCents: nominalTotal, discountCents: discount };
    });
  }

  /** Baixa as parcelas alvo de UM plano (dentro da transação aberta):
   *  cancela, tira de fatura, renumera nas vincendas e atualiza total/âncora. */
  private async settleTargetsTx(
    plan: InstallmentPlanRow,
    all: Awaited<ReturnType<InstallmentRepo['getByPlan']>>,
    targets: Awaited<ReturnType<InstallmentRepo['getByPlan']>>,
    direction: 'START' | 'END',
    paidShareCents: number
  ): Promise<{ remainingCount: number; newTotalInstallments: number }> {
      const planId = plan.id;
      const nominal = targets.reduce((a, b) => a + b.amount_cents, 0);
      const targetIds = targets.map((i) => i.id);
      const anchor = plan.original_transaction_id ? await this.transactions.getById(plan.original_transaction_id) : null;

      // parcelas saem de vez — moves apagados e itens de fatura removidos
      for (const inst of targets) {
        await this.installments.setStatus(inst.id, 'CANCELED');
        await this.moves.deleteByInstallment(inst.id);
      }
      if (plan.card_id && targetIds.length) {
        const affected = await this.db.getAllAsync<{ invoice_id: string }>(
          `SELECT DISTINCT invoice_id FROM invoice_items WHERE installment_id IN (${targetIds.map(() => '?').join(',')})`,
          targetIds as never
        );
        await this.invoiceItems.deleteByInstallments(targetIds);
        await this.invoiceService.rebuildTotalsMany(affected.map((inv) => inv.invoice_id));
      }

      if (direction === 'START') {
        const maxTargetSeq = targets[targets.length - 1].sequence_number;
        await this.db.runAsync(
          "UPDATE installments SET sequence_number = sequence_number - ? WHERE plan_id = ? AND status = 'PENDING' AND sequence_number > ?",
          [targets.length, planId, maxTargetSeq]
        );
      }

      const restantes = all.filter((i) => i.status !== 'CANCELED' && !targetIds.includes(i.id));
      const novoTotal = direction === 'START'
        ? Math.max(0, plan.total_installments - targets.length)
        : restantes.reduce((m, i) => Math.max(m, i.sequence_number), 0);
      await this.db.runAsync('UPDATE installment_plans SET total_installments = ? WHERE id = ?', [novoTotal, planId]);

      const paidSum = restantes.filter((i) => i.status === 'PAID').reduce((a, b) => a + b.amount_cents, 0);
      const pendingSum = restantes.filter((i) => i.status === 'PENDING').reduce((a, b) => a + b.amount_cents, 0);
      if (restantes.length === 0) {
        for (const inst of await this.installments.getByPlan(planId)) {
          if (inst.status !== 'PAID') await this.installments.delete(inst.id);
        }
        await this.plans.deletePlan(planId);
        if (plan.original_transaction_id) {
          await this.transactions.delete(plan.original_transaction_id);
        }
      } else {
        const grand = (anchor?.amount_cents ?? paidSum + pendingSum + nominal) - nominal + paidShareCents;
        await this.plans.updateAmounts(
          planId,
          plan.mode === 'DIVIDE_TOTAL' ? grand : null,
          plan.mode === 'FIXED_PER_MONTH' ? plan.fixed_amount_cents : null
        );
        if (plan.original_transaction_id) {
          await this.transactions.updateAmount(plan.original_transaction_id, grand);
        }
      }
      await this.syncRuleAnchor(planId);
      return {
        remainingCount: restantes.filter((i) => i.status === 'PENDING').length,
        newTotalInstallments: novoTotal,
      };
  }

  /** Quitação (amortização): quita TODAS as parcelas em aberto de uma vez. */
  async settlePlan(planId: string, input: {
    paidCents: number;
    date: string;
    accountId: string;
  }): Promise<{ nominalCents: number; discountCents: number; remainingCount: number; newTotalInstallments: number }> {
    await this.ensurePlanAll(planId);
    const all = await this.installments.getByPlan(planId);
    const pendingCount = all.filter((i) => i.status === 'PENDING').length;
    if (pendingCount === 0) throw new Error('Não há parcelas em aberto para quitar');
    return this.anticipateFromEnd(planId, {
      quantity: pendingCount,
      paidCents: input.paidCents,
      date: input.date,
      accountId: input.accountId,
    });
  }

  /**
   * v21 (bug 1): dados do plano para a tela de edição específica — âncora
   *  (descrição, categoria, data da compra) + parcelas + destino.
   */
  async getPlanEditData(planId: string) {
    // Leitura NÃO materializa: abrir a tela de edição/ajuste gravava o
    // plano inteiro (parcelas + movimentos/itens) só para mostrar. As
    // que faltam nascer são sintetizadas em memória pela mesma regra
    // do ensurePlanAll (missingForPlan até 9999-12) e mescladas às
    // físicas vivas, ordenadas por sequência — lista, contadores e
    // firstPending idênticos aos de antes. Exceção física (valor/data
    // fora da regra) fica como está e seq cancelada não ressuscita:
    // virtual só nasce onde não há física alguma, igual ao ensure
    // (que pula seq existente, cancelada incluída) + o filtro live
    // abaixo. Id virtual leva prefixo 'virtual:' para nunca ser
    // confundido com linha do banco; a escrita continua
    // materializando (ensurePlanAll nos métodos de edição/ajuste).
    const plan = await this.plans.getById(planId);
    if (!plan) return null;
    const anchor = plan.original_transaction_id
      ? await this.transactions.getById(plan.original_transaction_id)
      : null;
    const all = await this.installments.getByPlan(planId);
    const existentes = new Set(all.map((i) => i.sequence_number));
    const virtuais: InstallmentRow[] = this.missingForPlan(plan, '9999-12', (seq) => existentes.has(seq)).map((m) => ({
      id: `virtual:${planId}:${m.seq}`,
      plan_id: planId,
      sequence_number: m.seq,
      amount_cents: m.amount,
      due_date: m.dueDate,
      invoice_id: null,
      status: 'PENDING',
    }));
    const live = [...all.filter((i) => i.status !== 'CANCELED'), ...virtuais]
      .sort((a, b) => a.sequence_number - b.sequence_number);
    return {
      plan,
      anchor: anchor
        ? { id: anchor.id, description: anchor.description, categoryId: anchor.category_id, occurredOn: anchor.occurred_on, type: anchor.type }
        : null,
      installments: live.map((i) => ({
        id: i.id,
        sequence: i.sequence_number,
        dueDate: i.due_date,
        amountCents: i.amount_cents,
        status: i.status,
      })),
      firstPending: live.find((i) => i.status === 'PENDING') ?? null,
      pendingCount: live.filter((i) => i.status === 'PENDING').length,
      paidCount: live.filter((i) => i.status === 'PAID').length,
    };
  }

  /**
   * v9 — PROPAGAÇÃO DO PARCELADO NO FLUXO (planos em CONTA): as parcelas
   * com vencimento no mês aparecem no Fluxo com status Pago/Não pago
   * (toggle dinâmico — v10). Planos no CARTÃO aparecem aglutinados na fatura.
   * v14 (bug 2): traz o TIPO do plano (EXPENSE/INCOME — receita parcelada
   * recebe +/verde no Fluxo) e o nome da CONTA (layout unificado do card).
   */
  async listAccountInstallmentsDueInMonth(month: string): Promise<Array<{
    installmentId: string;
    planId: string;
    description: string;
    sequenceNumber: number;
    totalInstallments: number;
    amountCents: number;
    dueDate: string;
    status: 'PENDING' | 'PAID' | 'CANCELED';
    type: 'EXPENSE' | 'INCOME';
    accountName: string | null;
    firstDueDate: string | null;
    stepMonths: number | null;
    stepDays: number | null;
    startSequence: number | null;
  }>> {
    // v86 (DESEMPENHO): faixa indexável no lugar de LIKE 'YYYY-MM%'.
    const dueRange = monthRange(month);
    return this.db.getAllAsync(
      `SELECT ins.id AS installmentId,
              ins.plan_id AS planId,
              COALESCE(t.description, 'Parcelamento') AS description,
              ins.sequence_number AS sequenceNumber,
              p.total_installments AS totalInstallments,
              ins.amount_cents AS amountCents,
              ins.due_date AS dueDate,
              ins.status AS status,
              COALESCE(t.type, 'EXPENSE') AS type,
              a.name AS accountName,
              p.first_due_date AS firstDueDate,
              p.step_months AS stepMonths,
              p.step_days AS stepDays,
              COALESCE(p.anchor_sequence, (SELECT MIN(sequence_number) FROM installments WHERE plan_id = p.id)) AS startSequence
         FROM installments ins
         JOIN installment_plans p ON p.id = ins.plan_id
         LEFT JOIN transactions t ON t.id = p.original_transaction_id
         LEFT JOIN accounts a ON a.id = p.account_id
        WHERE p.account_id IS NOT NULL AND p.card_id IS NULL
          AND ins.status != 'CANCELED' AND ins.due_date >= ? AND ins.due_date < ?
        ORDER BY ins.due_date`,
      [monthRange(month).start, monthRange(month).end]
    );
  }
}
