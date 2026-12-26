// v46 — DashboardService (só dados, ZERO layout)
// Fornece Previsto x Efetivado por dia para qualquer gráfico futuro.
// Reusa o cache do BalanceService (v44) — não recalcula.
import type { BalanceService } from './BalanceService';
export interface DashboardDay { date: string; efetivado: number; previsto: number; }
export class DashboardService {
  constructor(private balance: BalanceService) {}
  async getMonthSeries(month: string, dataVersion?: number): Promise<DashboardDay[]> {
    const dual = await this.balance.getDailyBalancesDual(month, dataVersion);
    return Object.keys(dual.efetivado).sort().map((d) => ({ date: d, efetivado: dual.efetivado[d], previsto: dual.previsto[d] }));
  }
  async getMonthTotals(month: string, dataVersion?: number) {
    const s = await this.getMonthSeries(month, dataVersion);
    const last = s[s.length-1];
    return { dias: s.length, efetivadoFinal: last?.efetivado ?? 0, previstoFinal: last?.previsto ?? 0, min: Math.min(...s.map(x=>x.efetivado)), max: Math.max(...s.map(x=>x.efetivado)) };
  }
}

/** Consultas que moravam nas telas (Cadastro/Relatórios), movidas na
 *  rodada da barreira 2026-12-25 com SQL idêntico: tela pede, serviço busca. */
import type { DbDriver } from '../db/types';
export class PanelQueries {
  constructor(private db: DbDriver) {}
  async cadastroCounts() {
    const [contas, cartoes, cats, prods] = await Promise.all([
      this.db.getFirstAsync<{ ativas: number; corrente: number; poupanca: number; dinheiro: number; arquivadas: number }>(
        `SELECT
           SUM(archived_at IS NULL) AS ativas,
           SUM(archived_at IS NULL AND type = 'CHECKING') AS corrente,
           SUM(archived_at IS NULL AND type = 'SAVINGS') AS poupanca,
           SUM(archived_at IS NULL AND type = 'CASH') AS dinheiro,
           SUM(archived_at IS NOT NULL) AS arquivadas
         FROM accounts`),
      this.db.getFirstAsync<{ ativos: number; arquivados: number; com_conta_pagadora: number; com_limite: number }>(
        `SELECT
           SUM(archived_at IS NULL) AS ativos,
           SUM(archived_at IS NOT NULL) AS arquivados,
           SUM(archived_at IS NULL AND linked_account_id IS NOT NULL) AS com_conta_pagadora,
           SUM(archived_at IS NULL AND limit_cents IS NOT NULL) AS com_limite
         FROM cards`),
      this.db.getFirstAsync<{ categorias: number; subcategorias: number; arquivadas: number }>(
        `SELECT
           SUM(archived_at IS NULL AND parent_id IS NULL) AS categorias,
           SUM(archived_at IS NULL AND parent_id IS NOT NULL) AS subcategorias,
           SUM(archived_at IS NOT NULL) AS arquivadas
         FROM categories`),
      this.db.getFirstAsync<{ ativos: number; classificados: number; a_classificar: number; inativos: number }>(
        `SELECT
           SUM(COALESCE(status, 'ATIVO') <> 'INATIVO') AS ativos,
           SUM(COALESCE(status, 'ATIVO') <> 'INATIVO' AND COALESCE(origin, 'NFCE') = 'USER') AS classificados,
           SUM(COALESCE(status, 'ATIVO') <> 'INATIVO' AND COALESCE(origin, 'NFCE') <> 'USER') AS a_classificar,
           SUM(COALESCE(status, 'ATIVO') = 'INATIVO') AS inativos
         FROM products_catalog`),
    ]);
    return { contas, cartoes, cats, prods };
  }
  async reportAux(fromMonth: string, toMonth: string) {
    const [catRowsDb, planCats, invCats] = await Promise.all([
      this.db.getAllAsync<{ name: string; parent: string | null }>(
        `SELECT c.name AS name, cp.name AS parent FROM categories c
           LEFT JOIN categories cp ON cp.id = c.parent_id`),
      this.db.getAllAsync<{ planId: string; name: string | null }>(
        `SELECT p.id AS planId, c.name AS name FROM installment_plans p
           LEFT JOIN transactions a ON a.id = p.original_transaction_id
           LEFT JOIN categories c ON c.id = a.category_id`),
      this.db.getAllAsync<{ month: string; name: string | null; cents: number }>(
        `SELECT substr(inv.due_date, 1, 7) AS month, c.name AS name, SUM(ii.amount_cents) AS cents
           FROM invoice_items ii
           JOIN invoices inv ON inv.id = ii.invoice_id
           LEFT JOIN transactions t ON t.id = ii.transaction_id
           LEFT JOIN installments i ON i.id = ii.installment_id
           LEFT JOIN installment_plans p ON p.id = i.plan_id
           LEFT JOIN transactions a ON a.id = p.original_transaction_id
           LEFT JOIN categories c ON c.id = COALESCE(t.category_id, a.category_id)
          WHERE substr(inv.due_date, 1, 7) >= ? AND substr(inv.due_date, 1, 7) < ?
          GROUP BY month, c.name`, [fromMonth, toMonth]),
    ]);
    return { catRowsDb, planCats, invCats };
  }
  async compraMensalDrill(from: string, to: string) {
    return this.db.getAllAsync<{ name: string; cents: number }>(
      `SELECT c.name AS name, SUM(i.total_cents) AS cents
         FROM nfce_items i
         JOIN nfce_documents d ON d.access_key = i.access_key
         JOIN products_catalog p ON p.id = i.product_id
         JOIN categories c ON c.id = p.category_id
        WHERE substr(d.issued_at, 1, 10) >= ? AND substr(d.issued_at, 1, 10) < ?
        GROUP BY c.name ORDER BY cents DESC`, [from, to]);
  }
  async schemaVersion(): Promise<number | null> {
    const row = await this.db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    return row?.user_version ?? null;
  }
}
