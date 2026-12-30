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
      // Mesmos termos e mesma fonte das abas de dentro do Catálogo:
      // "A classificar" são os grupos pendentes da NF (item ainda sem
      // produto, agrupado por loja + código igual a listPendingItems),
      // não produto já criado no catálogo; "Inativos" soma os produtos
      // inativos com os ignorados da NF, igual à aba Inativos.
      this.db.getFirstAsync<{ ativos: number; classificados: number; a_classificar: number; inativos: number }>(
        `WITH counts AS (
           SELECT
             (SELECT COUNT(*) FROM products_catalog
               WHERE COALESCE(status, 'ATIVO') <> 'INATIVO'
                 AND COALESCE(origin, 'NFCE') = 'USER') AS classificados,
             (SELECT COUNT(*) FROM (
                SELECT 1
                  FROM nfce_items ni
                  JOIN nfce_documents d ON d.access_key = ni.access_key
                 WHERE ni.status = 'PARSED' AND ni.product_id IS NULL
                 GROUP BY COALESCE(d.cnpj, '_'), COALESCE(ni.store_product_code, '_')
              )) AS a_classificar,
             (SELECT COUNT(*) FROM products_catalog
               WHERE COALESCE(status, 'ATIVO') = 'INATIVO')
             + (SELECT COUNT(*) FROM nfce_item_ignores) AS inativos
         )
         SELECT classificados + a_classificar AS ativos,
                classificados, a_classificar, inativos
           FROM counts`),
    ]);
    return { contas, cartoes, cats, prods };
  }
  async reportAux(fromMonth: string, toMonth: string) {
    const fromDate = `${fromMonth}-01`;
    const toDate = `${toMonth}-01`;
    const [catRowsDb, planCats, invCats, invDue, invDueRows, invPayments, invPaidItems, cashDates] = await Promise.all([
      this.db.getAllAsync<{ id: string; name: string; parentId: string | null; parent: string | null }>(
        `SELECT c.id AS id, c.name AS name, c.parent_id AS parentId, cp.name AS parent
           FROM categories c LEFT JOIN categories cp ON cp.id = c.parent_id`),
      this.db.getAllAsync<{ planId: string; categoryId: string | null; name: string | null }>(
        `SELECT p.id AS planId, c.id AS categoryId, c.name AS name FROM installment_plans p
           LEFT JOIN transactions a ON a.id = p.original_transaction_id
           LEFT JOIN categories c ON c.id = a.category_id`),
      // Competência do cartão (Tiago, 2026-12-26): mês da COMPRA é uma
      // coisa, mês do pagamento é outra — o cartão não joga a despesa
      // pra frente. Item à vista/estorno entra pela data real da compra
      // (regra da madrugada já aplicada na gravação); parcela entra no
      // mês do ciclo dela (reference_month da fatura em que cai), sem
      // dobrar com o orçamento, que consome o parcelado na compra.
      // A fatura em si vira só síntese/pagamento (invDue, pelo
      // vencimento) — despesa não conta de novo no mês de pagar.
      this.db.getAllAsync<{ month: string; categoryId: string | null; name: string | null; cents: number }>(
        `SELECT substr(COALESCE(t.occurred_on, inv.reference_month || '-01'), 1, 7) AS month,
                c.id AS categoryId, c.name AS name,
                SUM(ii.amount_cents) AS cents
           FROM invoice_items ii
           JOIN invoices inv ON inv.id = ii.invoice_id
           LEFT JOIN transactions t ON t.id = ii.transaction_id
           LEFT JOIN installments i ON i.id = ii.installment_id
           LEFT JOIN installment_plans p ON p.id = i.plan_id
           LEFT JOIN transactions a ON a.id = p.original_transaction_id
           LEFT JOIN categories c ON c.id = COALESCE(t.category_id, a.category_id)
          WHERE COALESCE(t.occurred_on, inv.reference_month || '-01') >= ?
            AND COALESCE(t.occurred_on, inv.reference_month || '-01') < ?
            AND COALESCE(t.status, 'CONFIRMED') <> 'VOIDED'
            AND COALESCE(i.status, 'PENDING') <> 'CANCELED'
          GROUP BY month, c.id, c.name`, [fromDate, toDate]),
      this.db.getAllAsync<{ totalCents: number; creditCents: number; paidCents: number }>(
        `SELECT COALESCE(SUM(total_cents),0) AS totalCents,
                COALESCE(SUM(credit_from_prev_cents),0) AS creditCents,
                COALESCE(SUM(paid_cents),0) AS paidCents
           FROM invoices WHERE due_date >= ? AND due_date < ?`, [fromDate, toDate]),
      // Faturas vencendo no período, uma a uma: a fatia "Fatura do
      // cartão" da pizza do comprometido mostra o vencimento da que
      // ainda falta pagar (modelo aprovado 2026-12-26).
      this.db.getAllAsync<{ dueDate: string; totalCents: number; creditCents: number; paidCents: number }>(
        `SELECT due_date AS dueDate, total_cents AS totalCents,
                credit_from_prev_cents AS creditCents, paid_cents AS paidCents
           FROM invoices WHERE due_date >= ? AND due_date < ?
          ORDER BY due_date`, [fromDate, toDate]),
      // Caixa da fatura: pagamento conta no mês em que foi pago.
      this.db.getAllAsync<{ invoiceId: string; paidCents: number }>(
        `SELECT invoice_id AS invoiceId, SUM(amount_cents) AS paidCents
           FROM invoice_payments
          WHERE status = 'CONFIRMED' AND paid_on >= ? AND paid_on < ?
          GROUP BY invoice_id`, [fromDate, toDate]),
      this.db.getAllAsync<{ invoiceId: string; categoryId: string | null; name: string | null; cents: number; invoiceTotalCents: number; creditCents: number }>(
        `SELECT inv.id AS invoiceId, c.id AS categoryId, c.name AS name,
                SUM(ii.amount_cents) AS cents,
                inv.total_cents AS invoiceTotalCents,
                inv.credit_from_prev_cents AS creditCents
           FROM invoices inv
           JOIN invoice_items ii ON ii.invoice_id = inv.id
           LEFT JOIN transactions t ON t.id = ii.transaction_id
           LEFT JOIN installments i ON i.id = ii.installment_id
           LEFT JOIN installment_plans p ON p.id = i.plan_id
           LEFT JOIN transactions a ON a.id = p.original_transaction_id
           LEFT JOIN categories c ON c.id = COALESCE(t.category_id, a.category_id)
          WHERE inv.id IN (
            SELECT invoice_id FROM invoice_payments
             WHERE status = 'CONFIRMED' AND paid_on >= ? AND paid_on < ?)
          GROUP BY inv.id, c.id, c.name, inv.total_cents, inv.credit_from_prev_cents`,
        [fromDate, toDate]),
      // Caixa dos Relatórios é pela DATA REAL do pagamento/recebimento
      // (effective_date), Competência pela data do lançamento: salário
      // de 01/jan recebido em 30/dez entra no Caixa de dezembro e na
      // Competência de janeiro (Tiago, 2026-12-30). Mapa id -> data
      // real de todo movimento confirmado que toca o período por uma
      // das duas datas, para a tela decidir em qual base cada linha
      // entra e quais meses de competência varrer.
      this.db.getAllAsync<{ txId: string | null; instId: string | null; effectiveDate: string; occurredMonth: string | null }>(
        `SELECT fm.transaction_id AS txId, fm.installment_id AS instId,
                fm.effective_date AS effectiveDate,
                substr(COALESCE(t.occurred_on, i.due_date), 1, 7) AS occurredMonth
           FROM financial_moves fm
           LEFT JOIN transactions t ON t.id = fm.transaction_id
           LEFT JOIN installments i ON i.id = fm.installment_id
          WHERE fm.status = 'CONFIRMED'
            AND (fm.effective_date >= ? AND fm.effective_date < ?
                 OR COALESCE(t.occurred_on, i.due_date) >= ?
                    AND COALESCE(t.occurred_on, i.due_date) < ?)
            AND NOT EXISTS (SELECT 1 FROM installments ip
                             WHERE ip.id = fm.installment_id AND ip.status = 'PENDING')`,
        [fromDate, toDate, fromDate, toDate]),
    ]);
    return { catRowsDb, planCats, invCats, invDue: invDue[0], invDueRows, invPayments, invPaidItems, cashDates };
  }
  async compraMensalDrill(from: string, to: string) {
    // issued_at é ISO-UTC: o mês do drill é o de São Paulo (UTC-3),
    // senão compra da noite do dia 26 cai no dia 27/mês seguinte.
    return this.db.getAllAsync<{ name: string; cents: number }>(
      `SELECT c.name AS name, SUM(i.total_cents) AS cents
         FROM nfce_items i
         JOIN nfce_documents d ON d.access_key = i.access_key
         JOIN products_catalog p ON p.id = i.product_id
         JOIN categories c ON c.id = p.category_id
        WHERE substr(datetime(d.issued_at, '-3 hours'), 1, 10) >= ?
          AND substr(datetime(d.issued_at, '-3 hours'), 1, 10) < ?
        GROUP BY c.name ORDER BY cents DESC`, [from, to]);
  }
  async schemaVersion(): Promise<number | null> {
    const row = await this.db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    return row?.user_version ?? null;
  }
}
