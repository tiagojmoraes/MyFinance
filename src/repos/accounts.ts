/** Repositórios de accounts e cards. */

import type { DbDriver } from '../db/types';

export interface AccountRow {
  id: string;
  name: string;
  type: 'CHECKING' | 'SAVINGS' | 'CASH';
  initial_balance_cents: number;
  /** v20: data âncora do saldo inicial (NULL = vale "desde sempre"). */
  initial_balance_date: string | null;
  include_in_general_balance: number;
  /** v179: meta da poupança em centavos (NULL = sem meta, sem barrinha). */
  target_cents: number | null;
  /** v99: banco da conta (FEBRABAN) — carteira de bancos no cadastro. */
  bank_code?: string | null;
}

export interface CardRow {
  id: string;
  name: string;
  last_four_digits: string | null;
  closing_day: number;
  due_day: number;
  linked_account_id: string | null;
  limit_cents: number | null;
  /** v99: banco emissor do cartão (FEBRABAN). */
  bank_code?: string | null;
}

export class AccountRepo {
  constructor(private db: DbDriver) {}

  getAll(): Promise<AccountRow[]> {
    return this.db.getAllAsync<AccountRow>('SELECT * FROM accounts ORDER BY name');
  }

  /** Lista da tela Contas — inclui arquivadas (vão para o fim, por nome). */
  listWithArchived(): Promise<Array<AccountRow & { archived_at: string | null }>> {
    return this.db.getAllAsync<AccountRow & { archived_at: string | null }>(
      'SELECT * FROM accounts ORDER BY archived_at IS NOT NULL, name'
    );
  }

  /**
   * v91 — estatísticas da tela Contas EM LOTE (antes: 3 consultas por conta
   * dentro do loop). Mesmas regras das consultas antigas: movimentos contam
   * tudo (qualquer status); o somatório só CONFIRMED até `limite`, a partir
   * da data âncora, sem parcela em aberto.
   */
  async getScreenStats(
    accountIds: string[],
    limite: string
  ): Promise<Map<string, { moves: number; linkedCard: number; credits: number; debits: number }>> {
    const stats = new Map<string, { moves: number; linkedCard: number; credits: number; debits: number }>();
    const zero = () => ({ moves: 0, linkedCard: 0, credits: 0, debits: 0 });
    for (const id of accountIds) stats.set(id, zero());
    if (!accountIds.length) return stats;
    const placeholders = accountIds.map(() => '?').join(', ');
    const moves = await this.db.getAllAsync<{ account_id: string; n: number }>(
      `SELECT account_id, COUNT(*) AS n FROM financial_moves WHERE account_id IN (${placeholders}) GROUP BY account_id`,
      accountIds as never
    );
    for (const r of moves) stats.get(r.account_id)!.moves = r.n;
    const linked = await this.db.getAllAsync<{ account_id: string; n: number }>(
      `SELECT linked_account_id AS account_id, COUNT(*) AS n FROM cards WHERE linked_account_id IN (${placeholders}) GROUP BY linked_account_id`,
      accountIds as never
    );
    for (const r of linked) stats.get(r.account_id)!.linkedCard = r.n;
    const sums = await this.db.getAllAsync<{ account_id: string; credits: number; debits: number }>(
      `SELECT fm.account_id,
              COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE 0 END), 0) AS credits,
              COALESCE(SUM(CASE WHEN fm.direction = 'DEBIT' THEN fm.amount_cents ELSE 0 END), 0) AS debits
         FROM financial_moves fm
         JOIN accounts a ON a.id = fm.account_id
        WHERE fm.account_id IN (${placeholders})
          AND fm.status = 'CONFIRMED' AND fm.effective_date <= ?
          AND fm.effective_date >= COALESCE(a.initial_balance_date, '0000-01-01')
          AND NOT EXISTS (
            SELECT 1 FROM installments i
             WHERE i.id = fm.installment_id AND i.status = 'PENDING'
          )
        GROUP BY fm.account_id`,
      [...accountIds, limite] as never
    );
    for (const r of sums) {
      const s = stats.get(r.account_id)!;
      s.credits = r.credits;
      s.debits = r.debits;
    }
    return stats;
  }

  /** Contas que entram no saldo do Fluxo, com saldo inicial — lidas UMA
   *  vez por carga e compartilhadas por extrato, livro e ajustes
   *  (rodada 2: antes cada estágio relia o escopo). */
  listScope(): Promise<Array<{ id: string; initial_balance_cents: number; initial_balance_date: string | null }>> {
    return this.db.getAllAsync(
      `SELECT id, initial_balance_cents, initial_balance_date FROM accounts
        WHERE include_in_general_balance = 1 AND archived_at IS NULL`
    );
  }

  /** Contas que entram no saldo do Fluxo (só ids) — ajustes do saldo do dia. */
  listScopeIds(): Promise<string[]> {
    return this.listScope().then((rows) => rows.map((r) => r.id));
  }

  /** Contas da Programação de Compras — com o flag de saldo geral, incluindo primeiro. */
  listWithInclude(): Promise<Array<{ id: string; name: string; type: string; include: number }>> {
    return this.db.getAllAsync<{ id: string; name: string; type: string; include: number }>(
      `SELECT id, name, type, include_in_general_balance AS include
         FROM accounts WHERE archived_at IS NULL ORDER BY include_in_general_balance DESC, name`
    );
  }

  getByName(name: string): Promise<AccountRow | null> {
    return this.db.getFirstAsync<AccountRow>(
      'SELECT * FROM accounts WHERE name = ? AND archived_at IS NULL LIMIT 1',
      [name]
    );
  }

  getById(id: string): Promise<AccountRow | null> {
    return this.db.getFirstAsync<AccountRow>('SELECT * FROM accounts WHERE id = ?', [id]);
  }

  insert(row: AccountRow): Promise<unknown> {
    return this.db.runAsync(
      'INSERT INTO accounts (id, name, type, initial_balance_cents, initial_balance_date, include_in_general_balance, target_cents, bank_code) VALUES (?,?,?,?,?,?,?,?)',
      [row.id, row.name, row.type, row.initial_balance_cents, row.initial_balance_date, row.include_in_general_balance, row.target_cents, row.bank_code ?? null]
    );
  }

  update(id: string, patch: Partial<Omit<AccountRow, 'id'>>): Promise<unknown> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.name !== undefined) { sets.push('name = ?'); params.push(patch.name); }
    if (patch.type !== undefined) { sets.push('type = ?'); params.push(patch.type); }
    if (patch.initial_balance_cents !== undefined) { sets.push('initial_balance_cents = ?'); params.push(patch.initial_balance_cents); }
    if (patch.initial_balance_date !== undefined) { sets.push('initial_balance_date = ?'); params.push(patch.initial_balance_date); }
    if (patch.include_in_general_balance !== undefined) { sets.push('include_in_general_balance = ?'); params.push(patch.include_in_general_balance); }
    if (patch.target_cents !== undefined) { sets.push('target_cents = ?'); params.push(patch.target_cents); }
    if (patch.bank_code !== undefined) { sets.push('bank_code = ?'); params.push(patch.bank_code); }
    if (!sets.length) return Promise.resolve({ changes: 0 });
    params.push(id);
    return this.db.runAsync(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`, params as never);
  }

  deleteById(id: string): Promise<unknown> {
    return this.db.runAsync('DELETE FROM accounts WHERE id = ?', [id]);
  }

  setArchivedAt(id: string, archivedAt: string | null): Promise<unknown> {
    return this.db.runAsync('UPDATE accounts SET archived_at = ? WHERE id = ?', [archivedAt, id]);
  }
}

export class CardRepo {
  constructor(private db: DbDriver) {}

  getAll(): Promise<CardRow[]> {
    return this.db.getAllAsync<CardRow>('SELECT * FROM cards ORDER BY name');
  }

  /** Lista da tela Cartões — inclui arquivados (vão para o fim, por nome). */
  listWithArchived(): Promise<Array<CardRow & { limit_cents: number | null; archived_at: string | null }>> {
    return this.db.getAllAsync<CardRow & { limit_cents: number | null; archived_at: string | null }>(
      'SELECT * FROM cards ORDER BY archived_at IS NOT NULL, name'
    );
  }

  getById(id: string): Promise<CardRow | null> {
    return this.db.getFirstAsync<CardRow>('SELECT * FROM cards WHERE id = ?', [id]);
  }

  /** Cartão pelo final (últimos 4 dígitos) — notificação bancária "Lançar". */
  getByLastFour(lastFour: string): Promise<CardRow | null> {
    return this.db.getFirstAsync<CardRow>(
      'SELECT * FROM cards WHERE last_four_digits = ? AND archived_at IS NULL LIMIT 1',
      [lastFour]
    );
  }

  /** Detalhe da tela do cartão — inclui limite e arquivamento. */
  getDetailById(id: string): Promise<(CardRow & { limit_cents: number | null; archived_at: string | null }) | null> {
    return this.db.getFirstAsync<CardRow & { limit_cents: number | null; archived_at: string | null }>(
      'SELECT * FROM cards WHERE id = ?',
      [id]
    );
  }

  setArchivedAt(id: string, archivedAt: string | null): Promise<unknown> {
    return this.db.runAsync('UPDATE cards SET archived_at = ? WHERE id = ?', [archivedAt, id]);
  }

  deleteById(id: string): Promise<unknown> {
    return this.db.runAsync('DELETE FROM cards WHERE id = ?', [id]);
  }

  /** Guardas da exclusão: parcelamentos e faturas em aberto do cartão. */
  async getDeleteBlockers(cardId: string): Promise<{ plans: number; openInvoices: number }> {
    const row = await this.db.getFirstAsync<{ plans: number; open_invoices: number }>(
      `SELECT (SELECT COUNT(*) FROM installment_plans WHERE card_id = ?) AS plans,
              (SELECT COUNT(*) FROM invoices WHERE card_id = ? AND status != 'PAID') AS open_invoices`,
      [cardId, cardId]
    );
    return { plans: row?.plans ?? 0, openInvoices: row?.open_invoices ?? 0 };
  }

  /** O cartão tem movimentações (compras/parcelas/pagamentos)? */
  async hasMovements(cardId: string): Promise<boolean> {
    const row = await this.db.getFirstAsync<{ tx: number; pay: number }>(
      `SELECT (SELECT COUNT(*) FROM transactions WHERE card_id = ? AND status != 'VOIDED') AS tx,
              (SELECT COUNT(*) FROM invoice_payments ip JOIN invoices i ON i.id = ip.invoice_id
                WHERE i.card_id = ? AND ip.status = 'CONFIRMED') AS pay`,
      [cardId, cardId]
    );
    return (row?.tx ?? 0) > 0 || (row?.pay ?? 0) > 0;
  }

  insert(row: CardRow): Promise<unknown> {
    return this.db.runAsync(
      'INSERT INTO cards (id, name, last_four_digits, closing_day, due_day, linked_account_id, limit_cents, bank_code) VALUES (?,?,?,?,?,?,?,?)',
      [row.id, row.name, row.last_four_digits, row.closing_day, row.due_day, row.linked_account_id, row.limit_cents, row.bank_code ?? null]
    );
  }

  update(id: string, patch: Partial<Omit<CardRow, 'id'>>): Promise<unknown> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.name !== undefined) { sets.push('name = ?'); params.push(patch.name); }
    if (patch.last_four_digits !== undefined) { sets.push('last_four_digits = ?'); params.push(patch.last_four_digits); }
    if (patch.closing_day !== undefined) { sets.push('closing_day = ?'); params.push(patch.closing_day); }
    if (patch.due_day !== undefined) { sets.push('due_day = ?'); params.push(patch.due_day); }
    if (patch.linked_account_id !== undefined) { sets.push('linked_account_id = ?'); params.push(patch.linked_account_id); }
    if (patch.limit_cents !== undefined) { sets.push('limit_cents = ?'); params.push(patch.limit_cents); }
    if (patch.bank_code !== undefined) { sets.push('bank_code = ?'); params.push(patch.bank_code); }
    if (!sets.length) return Promise.resolve({ changes: 0 });
    params.push(id);
    return this.db.runAsync(`UPDATE cards SET ${sets.join(', ')} WHERE id = ?`, params as never);
  }
}
