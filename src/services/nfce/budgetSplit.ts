/** Split de orçamento da NFC-e — processo único.
 *
 *  O líquido de cada item (total − desconto do item) entra na categoria
 *  do produto vinculado; item sem produto/categoria vira resíduo na
 *  categoria do lançamento. O resultado fica gravado em
 *  `nfce_documents.budget_split_json` e é REESCRITO a cada mudança que
 *  pode mover o gasto de categoria: anexar a nota, classificar/vincular
 *  item (Catálogo ou tela da nota), trocar a categoria do produto,
 *  mesclar, desvincular ou remover produto. Sem isso o orçamento fica
 *  congelado na classificação antiga.
 *
 *  Recalcular também baixa a marca do livro (`ledger_dirty_from`) para o
 *  mês do lançamento: nfce_documents/products_catalog não têm trigger do
 *  livro, e a falta da meta no fechamento precisa acompanhar na hora. */

import type { DbDriver } from '../../db/types';

export type BudgetSplitPart = { categoryId: string; cents: number };

export async function computeBudgetSplitDb(
  db: DbDriver,
  accessKey: string,
  defaultCategoryId: string | null
): Promise<BudgetSplitPart[]> {
  const items = await db.getAllAsync<{ total_cents: number | null; product_id: string | null; category_id: string | null }>(
    `SELECT ni.total_cents - COALESCE(ni.discount_cents, 0) AS total_cents, ni.product_id, pc.category_id
       FROM nfce_items ni
       LEFT JOIN products_catalog pc ON pc.id = ni.product_id
      WHERE ni.access_key = ? AND ni.total_cents IS NOT NULL`,
    [accessKey]
  );
  const split = new Map<string, number>();
  let residual = 0;
  for (const it of items) {
    const cents = it.total_cents ?? 0;
    if (cents <= 0) continue;
    const subId = it.category_id ?? null;
    if (subId) {
      split.set(subId, (split.get(subId) ?? 0) + cents);
      continue;
    }
    residual += cents;
  }
  // Líquido do item já fecha com o pago; resíduo sem categoria vai para a
  // categoria do lançamento.
  if (residual > 0 && defaultCategoryId) {
    split.set(defaultCategoryId, (split.get(defaultCategoryId) ?? 0) + residual);
  }
  return Array.from(split.entries()).map(([categoryId, cents]) => ({ categoryId, cents }));
}

/** Baixa a marca d'água do livro até o mês dado (nunca sobe). */
export async function markLedgerDirtyFrom(db: DbDriver, month: string): Promise<void> {
  await db.runAsync(
    `UPDATE app_settings
        SET value = CASE
          WHEN value = '0000-00' THEN value
          WHEN ? < value THEN ?
          ELSE value
        END
      WHERE key = 'ledger_dirty_from'`,
    [month, month]
  );
}

/** Recalcula e grava o split de uma nota já anexada a um lançamento. */
export async function recomputeBudgetSplitDb(db: DbDriver, accessKey: string): Promise<void> {
  const doc = await db.getFirstAsync<{ transaction_id: string | null }>(
    'SELECT transaction_id FROM nfce_documents WHERE access_key = ?',
    [accessKey]
  );
  if (!doc?.transaction_id) return;
  const tx = await db.getFirstAsync<{ category_id: string | null; occurred_on: string }>(
    'SELECT category_id, occurred_on FROM transactions WHERE id = ?',
    [doc.transaction_id]
  );
  const split = await computeBudgetSplitDb(db, accessKey, tx?.category_id ?? null);
  await db.runAsync(
    `UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?`,
    [JSON.stringify(split), accessKey]
  );
  if (tx?.occurred_on) await markLedgerDirtyFrom(db, tx.occurred_on.slice(0, 7));
}

/** Recalcula o split de todas as notas que contêm o produto. */
export async function recomputeBudgetSplitForProduct(db: DbDriver, productId: string): Promise<void> {
  const docs = await db.getAllAsync<{ access_key: string }>(
    'SELECT DISTINCT access_key FROM nfce_items WHERE product_id = ?',
    [productId]
  );
  for (const d of docs) await recomputeBudgetSplitDb(db, d.access_key);
}

/** Recalcula o split das notas dadas (capturadas antes de soltar os itens). */
export async function recomputeBudgetSplitForDocs(db: DbDriver, accessKeys: string[]): Promise<void> {
  for (const key of new Set(accessKeys)) await recomputeBudgetSplitDb(db, key);
}
