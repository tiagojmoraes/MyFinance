/**
 * MonthGroupService — conversão unitário→consolidado SÓ naquele mês
 * (Tiago, 2026-12-29, referencial aprovado).
 *
 * O grupo permanente do app liga o PLANO/REGRA inteiro ao cabeçalho
 * (group_transaction_id) e perpetua todo mês. Aqui é o contrário:
 * cabeçalho daquele mês + vínculo só daquela parcela
 * (installments.group_header_id) ou daquela ocorrência
 * (parent_transaction_id). Mês vizinho continua unitário, nada é
 * relançado: valor/data/conta/pílula da parcela não mudam.
 *
 * Linha nova dentro do card:
 *  · À vista (juros/multa/reembolso): filho SIMPLE daquele mês;
 *  · Parcelado (acordo): plano novo ligado à origem em
 *    month_group_agreements — enquanto durar, cada mês dele nasce
 *    consolidado (ensureThrough); acabou, volta a unitário sozinho.
 * Desfazer: parcela/ocorrência volta a unitário, linhas extras saem
 * do card (viram unitárias, dinheiro não some) e o mês entra em
 * month_group_optouts para o acordo não recriar o card.
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { noonUtcIsoOf, todaySP } from '../lib/dates';
import type { InstallmentService } from './InstallmentService';

export const MONTH_GROUP_REF = 'MONTH_GROUP';

interface HeaderRow {
  header_id: string;
  month: string;
  origin_plan_id: string | null;
  origin_rule_id: string | null;
  origin_tx_id: string | null;
}

export interface MonthGroupLine {
  id: string;
  kind: 'installment' | 'child';
  description: string;
  amountCents: number;
  type: string;
  status: string;
  sequenceNumber: number | null;
  totalInstallments: number | null;
  date: string;
}

export interface MonthGroupDetail {
  headerId: string;
  description: string;
  date: string;
  month: string;
  accountId: string | null;
  lines: MonthGroupLine[];
  netCents: number;
}

export class MonthGroupService {
  constructor(private db: DbDriver, private installments: InstallmentService) {}

  private async createHeader(input: {
    description: string;
    date: string;
    type: 'EXPENSE' | 'INCOME';
    amountCents: number;
    categoryId: string | null;
    originPlanId?: string | null;
    originRuleId?: string | null;
    originTxId?: string | null;
  }): Promise<string> {
    const id = genId();
    await this.db.runAsync(
      `INSERT INTO transactions
         (id, kind, type, amount_cents, occurred_on, occurred_at, description,
          category_id, account_id, transfer_account_id, card_id, source_system,
          external_ref_id, recurrence_rule_id, status, parent_transaction_id)
       VALUES (?, 'CONSOLIDATED', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 'MANUAL',
               ?, NULL, 'CONFIRMED', NULL)`,
      [id, input.type, Math.abs(input.amountCents), input.date,
       noonUtcIsoOf(input.date), input.description, input.categoryId,
       `${MONTH_GROUP_REF}:${id}`] as never
    );
    await this.db.runAsync(
      `INSERT INTO month_group_headers
         (header_id, month, origin_plan_id, origin_rule_id, origin_tx_id)
       VALUES (?, ?, ?, ?, ?)`,
      [id, input.date.slice(0, 7), input.originPlanId ?? null,
       input.originRuleId ?? null, input.originTxId ?? null] as never
    );
    return id;
  }

  private async headerRow(headerId: string): Promise<HeaderRow | null> {
    return this.db.getFirstAsync<HeaderRow>(
      'SELECT * FROM month_group_headers WHERE header_id = ?', [headerId] as never);
  }

  /** Cabeçalho do mês recalculado do conteúdo (líquido das linhas). */
  private async refreshHeader(headerId: string): Promise<void> {
    const row = await this.db.getFirstAsync<{ net: number }>(
      `SELECT
         (SELECT COALESCE(SUM(CASE WHEN type = 'INCOME' THEN amount_cents
                                  ELSE -amount_cents END), 0)
            FROM transactions
           WHERE parent_transaction_id = ? AND status != 'VOIDED')
         +
         (SELECT COALESCE(SUM(CASE WHEN COALESCE(t.type, 'EXPENSE') = 'INCOME'
                                  THEN i.amount_cents ELSE -i.amount_cents END), 0)
            FROM installments i
            JOIN installment_plans p ON p.id = i.plan_id
            LEFT JOIN transactions t ON t.id = p.original_transaction_id
           WHERE i.group_header_id = ? AND i.status != 'CANCELED') AS net`,
      [headerId, headerId] as never);
    const net = row?.net ?? 0;
    await this.db.runAsync(
      'UPDATE transactions SET amount_cents = ?, type = ? WHERE id = ?',
      [Math.abs(net), net > 0 ? 'INCOME' : 'EXPENSE', headerId] as never);
  }

  /** Transforma a parcela daquele mês em card consolidado. */
  async transformInstallment(planId: string, sequence: number): Promise<string> {
    const plan = await this.db.getFirstAsync<{
      account_id: string | null; card_id: string | null;
      group_transaction_id: string | null; original_transaction_id: string | null;
    }>('SELECT account_id, card_id, group_transaction_id, original_transaction_id FROM installment_plans WHERE id = ?',
      [planId] as never);
    if (!plan) throw new Error('Parcelamento não encontrado');
    if (plan.card_id || !plan.account_id) {
      throw new Error('Só parcelamento em conta vira consolidado do mês');
    }
    if (plan.group_transaction_id) {
      throw new Error('Este parcelamento já faz parte de um consolidado');
    }
    // Materializa só até o mês da parcela (regra continua regra).
    const edit = await this.installments.getPlanEditData(planId);
    const alvo = edit?.installments.find((i) => i.sequence === sequence);
    if (!alvo) throw new Error('Parcela não encontrada');
    await this.installments.ensureThrough(alvo.dueDate.slice(0, 7));
    const inst = await this.db.getFirstAsync<{
      id: string; amount_cents: number; due_date: string; group_header_id: string | null;
    }>(
      `SELECT id, amount_cents, due_date, group_header_id FROM installments
        WHERE plan_id = ? AND sequence_number = ? AND status != 'CANCELED'`,
      [planId, sequence] as never);
    if (!inst) throw new Error('Parcela não encontrada');
    if (inst.group_header_id) return inst.group_header_id;
    const anchor = plan.original_transaction_id
      ? await this.db.getFirstAsync<{ description: string; type: string; category_id: string | null }>(
          'SELECT description, type, category_id FROM transactions WHERE id = ?',
          [plan.original_transaction_id] as never)
      : null;
    return this.db.transactionAsync(async () => {
      const headerId = await this.createHeader({
        description: anchor?.description ?? 'Consolidado',
        date: inst.due_date,
        type: anchor?.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
        amountCents: inst.amount_cents,
        categoryId: anchor?.category_id ?? null,
        originPlanId: planId,
      });
      await this.db.runAsync(
        'UPDATE installments SET group_header_id = ? WHERE id = ?',
        [headerId, inst.id] as never);
      await this.refreshHeader(headerId);
      return headerId;
    });
  }

  /** Transforma a ocorrência da fixa daquele mês em card consolidado. */
  async transformOccurrence(txId: string): Promise<string> {
    const tx = await this.db.getFirstAsync<{
      description: string; type: string; amount_cents: number; occurred_on: string;
      category_id: string | null; account_id: string | null; card_id: string | null;
      recurrence_rule_id: string | null; parent_transaction_id: string | null; kind: string;
    }>(
      `SELECT description, type, amount_cents, occurred_on, category_id,
              account_id, card_id, recurrence_rule_id, parent_transaction_id, kind
         FROM transactions WHERE id = ?`, [txId] as never);
    if (!tx || tx.kind !== 'SIMPLE') throw new Error('Lançamento não encontrado');
    if (tx.parent_transaction_id) return tx.parent_transaction_id;
    if (tx.card_id || !tx.account_id) {
      throw new Error('Só lançamento em conta vira consolidado do mês');
    }
    if (tx.recurrence_rule_id) {
      const rule = await this.db.getFirstAsync<{ group_transaction_id: string | null }>(
        'SELECT group_transaction_id FROM recurrence_rules WHERE id = ?',
        [tx.recurrence_rule_id] as never);
      if (rule?.group_transaction_id) {
        throw new Error('Esta conta fixa já faz parte de um consolidado');
      }
    }
    return this.db.transactionAsync(async () => {
      const headerId = await this.createHeader({
        description: tx.description,
        date: tx.occurred_on,
        type: tx.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
        amountCents: tx.amount_cents,
        categoryId: tx.category_id,
        originRuleId: tx.recurrence_rule_id,
        originTxId: txId,
      });
      await this.db.runAsync(
        'UPDATE transactions SET parent_transaction_id = ? WHERE id = ?',
        [headerId, txId] as never);
      await this.refreshHeader(headerId);
      return headerId;
    });
  }

  private async originAccountId(header: HeaderRow): Promise<string | null> {
    if (header.origin_plan_id) {
      const p = await this.db.getFirstAsync<{ account_id: string | null }>(
        'SELECT account_id FROM installment_plans WHERE id = ?',
        [header.origin_plan_id] as never);
      if (p?.account_id) return p.account_id;
    }
    const child = await this.db.getFirstAsync<{ account_id: string | null }>(
      `SELECT account_id FROM transactions
        WHERE parent_transaction_id = ? AND account_id IS NOT NULL LIMIT 1`,
      [header.header_id] as never);
    if (child?.account_id) return child.account_id;
    const inst = await this.db.getFirstAsync<{ account_id: string | null }>(
      `SELECT p.account_id AS account_id FROM installments i
         JOIN installment_plans p ON p.id = i.plan_id
        WHERE i.group_header_id = ? AND p.account_id IS NOT NULL LIMIT 1`,
      [header.header_id] as never);
    return inst?.account_id ?? null;
  }

  /** Linha À vista dentro do card (juros/multa/reembolso daquele mês). */
  async addAvistaLine(headerId: string, input: {
    description: string; amountCents: number; type: 'EXPENSE' | 'INCOME';
  }): Promise<void> {
    const header = await this.headerRow(headerId);
    if (!header) throw new Error('Card consolidado do mês não encontrado');
    if (!input.description.trim()) throw new Error('Informe o nome da linha');
    if (!(input.amountCents > 0)) throw new Error('Informe o valor da linha');
    const head = await this.db.getFirstAsync<{ occurred_on: string; category_id: string | null }>(
      'SELECT occurred_on, category_id FROM transactions WHERE id = ?', [headerId] as never);
    if (!head) throw new Error('Card consolidado do mês não encontrado');
    const accountId = await this.originAccountId(header);
    if (!accountId) throw new Error('Selecione a conta');
    const futuro = head.occurred_on > todaySP();
    await this.db.transactionAsync(async () => {
      const childId = genId();
      await this.db.runAsync(
        `INSERT INTO transactions
           (id, kind, type, amount_cents, occurred_on, occurred_at, description,
            category_id, account_id, transfer_account_id, card_id, source_system,
            external_ref_id, recurrence_rule_id, status, parent_transaction_id)
         VALUES (?, 'SIMPLE', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'MANUAL',
                 NULL, NULL, ?, ?)`,
        [childId, input.type, input.amountCents, head.occurred_on,
         noonUtcIsoOf(head.occurred_on), input.description.trim(),
         head.category_id, accountId, futuro ? 'PENDING' : 'CONFIRMED',
         headerId] as never);
      await this.db.runAsync(
        `INSERT INTO financial_moves
           (id, transaction_id, installment_id, invoice_payment_id, account_id,
            direction, amount_cents, effective_date, status)
         VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
        [genId(), childId, accountId,
         input.type === 'INCOME' ? 'CREDIT' : 'DEBIT', input.amountCents,
         head.occurred_on, futuro ? 'VOIDED' : 'CONFIRMED'] as never);
      await this.refreshHeader(headerId);
    });
  }

  /** Acordo parcelado dentro do card: cada mês dele nasce consolidado. */
  async addAgreementLine(headerId: string, input: {
    description: string; amountCents: number; count: number;
    type: 'EXPENSE' | 'INCOME';
  }): Promise<string> {
    const header = await this.headerRow(headerId);
    if (!header) throw new Error('Card consolidado do mês não encontrado');
    if (!input.description.trim()) throw new Error('Informe o nome da linha');
    if (!(input.amountCents > 0)) throw new Error('Informe o valor da parcela');
    if (!Number.isInteger(input.count) || input.count < 1) {
      throw new Error('Informe a quantidade de parcelas');
    }
    const head = await this.db.getFirstAsync<{ occurred_on: string; category_id: string | null }>(
      'SELECT occurred_on, category_id FROM transactions WHERE id = ?', [headerId] as never);
    if (!head) throw new Error('Card consolidado do mês não encontrado');
    const accountId = await this.originAccountId(header);
    if (!accountId) throw new Error('Selecione a conta');
    const { planId } = await this.installments.createPlan({
      description: input.description.trim(),
      mode: 'FIXED_PER_MONTH',
      fixedAmountCents: input.amountCents,
      totalInstallments: input.count,
      firstDueDate: head.occurred_on,
      purchaseDate: head.occurred_on,
      accountId,
      categoryId: head.category_id,
      type: input.type,
    });
    await this.db.runAsync(
      `INSERT INTO month_group_agreements
         (plan_id, origin_plan_id, origin_rule_id, origin_tx_id)
       VALUES (?, ?, ?, ?)`,
      [planId, header.origin_plan_id, header.origin_rule_id,
       header.origin_tx_id] as never);
    // Liga já os meses físicos; os futuros nascem no ensureThrough.
    await this.ensureThrough('9999-12');
    return planId;
  }

  /**
   * Garante o card de cada mês de acordo materializado até o mês pedido:
   * cabeçalho do mês + parcela do acordo + parcela/ocorrência da origem
   * daquele mês dentro. Idempotente; mês desfeito (optout) não renasce.
   */
  async ensureThrough(throughMonth: string): Promise<number> {
    const rows = await this.db.getAllAsync<{
      inst_id: string; due_date: string; amount_cents: number;
      plan_id: string; origin_plan_id: string | null;
      origin_rule_id: string | null; origin_tx_id: string | null;
      anchor_description: string | null; anchor_type: string | null;
      anchor_category: string | null;
    }>(
      `SELECT i.id AS inst_id, i.due_date, i.amount_cents, i.plan_id,
              a.origin_plan_id, a.origin_rule_id, a.origin_tx_id,
              t.description AS anchor_description, t.type AS anchor_type,
              t.category_id AS anchor_category
         FROM month_group_agreements a
         JOIN installments i ON i.plan_id = a.plan_id
         LEFT JOIN installment_plans op ON op.id = a.origin_plan_id
         LEFT JOIN transactions t ON t.id = op.original_transaction_id
        WHERE i.group_header_id IS NULL AND i.status != 'CANCELED'
          AND substr(i.due_date, 1, 7) <= ?
        ORDER BY i.due_date`,
      [throughMonth] as never);
    let created = 0;
    for (const row of rows) {
      const month = row.due_date.slice(0, 7);
      const originKey = row.origin_plan_id ?? row.origin_rule_id ?? row.origin_tx_id;
      if (!originKey) continue;
      const optout = await this.db.getFirstAsync<{ n: number }>(
        'SELECT COUNT(*) AS n FROM month_group_optouts WHERE origin_key = ? AND month = ?',
        [originKey, month] as never);
      if (optout && optout.n > 0) continue;
      await this.db.transactionAsync(async () => {
        let header = await this.db.getFirstAsync<HeaderRow>(
          `SELECT * FROM month_group_headers
            WHERE month = ? AND COALESCE(origin_plan_id, origin_rule_id, origin_tx_id) = ?`,
          [month, originKey] as never);
        if (!header) {
          let description = row.anchor_description ?? 'Consolidado';
          let type: 'EXPENSE' | 'INCOME' = row.anchor_type === 'INCOME' ? 'INCOME' : 'EXPENSE';
          let categoryId = row.anchor_category;
          if (!row.origin_plan_id && row.origin_tx_id) {
            const originTx = await this.db.getFirstAsync<{
              description: string; type: string; category_id: string | null;
            }>('SELECT description, type, category_id FROM transactions WHERE id = ?',
              [row.origin_tx_id] as never);
            if (originTx) {
              description = originTx.description;
              type = originTx.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
              categoryId = originTx.category_id;
            }
          }
          const headerId = await this.createHeader({
            description, date: row.due_date, type,
            amountCents: row.amount_cents, categoryId,
            originPlanId: row.origin_plan_id,
            originRuleId: row.origin_rule_id,
            originTxId: row.origin_tx_id,
          });
          header = await this.headerRow(headerId);
          created++;
        }
        if (!header) return;
        await this.db.runAsync(
          'UPDATE installments SET group_header_id = ? WHERE id = ?',
          [header.header_id, row.inst_id] as never);
        // Origem daquele mês entra junto (parcela ou ocorrência da fixa).
        if (row.origin_plan_id) {
          await this.db.runAsync(
            `UPDATE installments SET group_header_id = ?
              WHERE plan_id = ? AND substr(due_date, 1, 7) = ?
                AND group_header_id IS NULL AND status != 'CANCELED'`,
            [header.header_id, row.origin_plan_id, month] as never);
        }
        if (row.origin_rule_id) {
          await this.db.runAsync(
            `UPDATE transactions SET parent_transaction_id = ?
              WHERE recurrence_rule_id = ? AND substr(occurred_on, 1, 7) = ?
                AND parent_transaction_id IS NULL AND status != 'VOIDED'`,
            [header.header_id, row.origin_rule_id, month] as never);
        }
        await this.refreshHeader(header.header_id);
      });
    }
    return created;
  }

  /** Desfazer: volta a unitário; linhas extras saem do card sem sumir. */
  async undo(headerId: string): Promise<void> {
    const header = await this.headerRow(headerId);
    if (!header) throw new Error('Card consolidado do mês não encontrado');
    await this.db.transactionAsync(async () => {
      const originKey = header.origin_plan_id ?? header.origin_rule_id ?? header.origin_tx_id;
      if (originKey) {
        await this.db.runAsync(
          'INSERT OR IGNORE INTO month_group_optouts (origin_key, month) VALUES (?, ?)',
          [originKey, header.month] as never);
      }
      await this.db.runAsync(
        'UPDATE installments SET group_header_id = NULL WHERE group_header_id = ?',
        [headerId] as never);
      await this.db.runAsync(
        'UPDATE transactions SET parent_transaction_id = NULL WHERE parent_transaction_id = ?',
        [headerId] as never);
      await this.db.runAsync(
        'DELETE FROM month_group_headers WHERE header_id = ?', [headerId] as never);
      await this.db.runAsync('DELETE FROM transactions WHERE id = ?', [headerId] as never);
    });
  }

  async getDetail(headerId: string): Promise<MonthGroupDetail | null> {
    const header = await this.headerRow(headerId);
    if (!header) return null;
    const head = await this.db.getFirstAsync<{ description: string; occurred_on: string }>(
      'SELECT description, occurred_on FROM transactions WHERE id = ?', [headerId] as never);
    if (!head) return null;
    const children = await this.db.getAllAsync<{
      id: string; description: string; amount_cents: number; type: string;
      status: string; occurred_on: string;
    }>(
      `SELECT id, description, amount_cents, type, status, occurred_on
         FROM transactions
        WHERE parent_transaction_id = ? AND status != 'VOIDED'
        ORDER BY occurred_on`, [headerId] as never);
    const insts = await this.db.getAllAsync<{
      id: string; description: string; amount_cents: number; type: string;
      status: string; sequence_number: number; total_installments: number;
      due_date: string;
    }>(
      `SELECT i.id, COALESCE(t.description, 'Parcelamento') AS description,
              i.amount_cents, COALESCE(t.type, 'EXPENSE') AS type, i.status,
              i.sequence_number, p.total_installments, i.due_date
         FROM installments i
         JOIN installment_plans p ON p.id = i.plan_id
         LEFT JOIN transactions t ON t.id = p.original_transaction_id
        WHERE i.group_header_id = ? AND i.status != 'CANCELED'
        ORDER BY i.due_date`, [headerId] as never);
    const lines: MonthGroupLine[] = [
      ...insts.map((i) => ({
        id: i.id, kind: 'installment' as const, description: i.description,
        amountCents: i.amount_cents, type: i.type, status: i.status,
        sequenceNumber: i.sequence_number,
        totalInstallments: i.total_installments, date: i.due_date,
      })),
      ...children.map((c) => ({
        id: c.id, kind: 'child' as const, description: c.description,
        amountCents: c.amount_cents, type: c.type, status: c.status,
        sequenceNumber: null, totalInstallments: null, date: c.occurred_on,
      })),
    ];
    const netCents = lines.reduce(
      (s, l) => s + (l.type === 'INCOME' ? l.amountCents : -l.amountCents), 0);
    return {
      headerId,
      description: head.description,
      date: head.occurred_on,
      month: header.month,
      accountId: await this.originAccountId(header),
      lines,
      netCents,
    };
  }
}
