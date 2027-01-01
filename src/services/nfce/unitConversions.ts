/**
 * Tabela de unidades da nota (Tiago, 2026-12-31): trabalhar uma vez só.
 *
 * A sigla que vem na NFC-e converte pela tabela `nfce_unit_conversions`,
 * semeada do histórico real dele (migration v122). Sigla conhecida já vem
 * setada na classificação, marcada "veio da nota".
 *
 * Exceção (pinta de vermelho e pergunta uma vez):
 *  · sigla que nunca apareceu — a escolha entra na tabela como padrão;
 *  · sigla com histórico conflitante ainda não confirmado (KG já virou
 *    Unidade 3×, UND já virou Kilos 1×) — confirmar o padrão uma vez
 *    libera o caso comum automático para sempre.
 * Escolha divergente do padrão NÃO sobrescreve o padrão: vira exceção
 * daquele produto/origem (`nfce_unit_exceptions`), e só ele converte
 * diferente. Produto já classificado não muda.
 */
import type { DbDriver } from '../../db/types';
import { nowIso } from '../../lib/dates';
import { BASE_UNIT_CONVERSIONS, convertToBaseUnit, normalizeUnitToken } from '../../parsers/nfceText';

export type BaseUnit = 'G' | 'ML' | 'UN';

export interface PendingUnit {
  /** Sigla como veio na nota (ex.: "BDJ"). */
  token: string;
  qty: number | null;
  /** Unidade setada pela tabela/exceção; null = exceção, ele escolhe. */
  baseUnit: BaseUnit | null;
  /** true = pintar de vermelho e pedir a escolha. */
  exception: boolean;
  /** Padrão da tabela quando há conflito (pré-selecionado no alerta). */
  suggested: BaseUnit | null;
}

interface TableRow { base_unit: BaseUnit; factor: number; confirmed: number }
interface ItemRow {
  qty: number | null; unit_original: string | null;
  store_product_code: string | null; ean_extracted: string | null;
  cnpj: string | null;
}

async function itemRow(db: DbDriver, itemId: string): Promise<ItemRow | null> {
  return db.getFirstAsync<ItemRow>(
    `SELECT ni.qty, ni.unit_original, ni.store_product_code, ni.ean_extracted, d.cnpj
       FROM nfce_items ni JOIN nfce_documents d ON d.access_key = ni.access_key
      WHERE ni.id = ?`,
    [itemId]
  );
}

function scopeKey(item: ItemRow): string | null {
  if (item.cnpj && item.store_product_code) return `${item.cnpj}::${item.store_product_code}`;
  if (item.ean_extracted) return `ean::${item.ean_extracted}`;
  return null;
}

async function tableRow(db: DbDriver, token: string): Promise<TableRow | null> {
  return db.getFirstAsync<TableRow>(
    'SELECT base_unit, factor, confirmed FROM nfce_unit_conversions WHERE unit_token = ?',
    [token]
  );
}

async function exceptionRow(
  db: DbDriver, token: string, scope: string | null, productId?: string | null
): Promise<{ base_unit: BaseUnit; factor: number } | null> {
  if (productId) {
    const byProduct = await db.getFirstAsync<{ base_unit: BaseUnit; factor: number }>(
      'SELECT base_unit, factor FROM nfce_unit_exceptions WHERE unit_token = ? AND product_id = ?',
      [token, productId]
    );
    if (byProduct) return byProduct;
  }
  if (!scope) return null;
  return db.getFirstAsync<{ base_unit: BaseUnit; factor: number }>(
    'SELECT base_unit, factor FROM nfce_unit_exceptions WHERE unit_token = ? AND scope_key = ?',
    [token, scope]
  );
}

/** Unidade do pendente para a tela de classificação. */
export async function getPendingUnit(db: DbDriver, itemId: string): Promise<PendingUnit | null> {
  const item = await itemRow(db, itemId);
  if (!item) return null;
  const token = normalizeUnitToken(item.unit_original) ?? 'UN';
  const exc = await exceptionRow(db, token, scopeKey(item));
  if (exc) return { token, qty: item.qty, baseUnit: exc.base_unit, exception: false, suggested: exc.base_unit };
  const row = await tableRow(db, token);
  if (!row) return { token, qty: item.qty, baseUnit: null, exception: true, suggested: null };
  if (!row.confirmed) {
    // Conflito no histórico: pergunta uma vez, padrão pré-selecionado.
    return { token, qty: item.qty, baseUnit: null, exception: true, suggested: row.base_unit };
  }
  return { token, qty: item.qty, baseUnit: row.base_unit, exception: false, suggested: row.base_unit };
}

/** Fator quantidade-da-nota → unidade base para uma escolha dele. */
function factorFor(token: string, baseUnit: BaseUnit, table: TableRow | null): number {
  if (table && table.base_unit === baseUnit) return table.factor;
  const known = BASE_UNIT_CONVERSIONS[token];
  if (known && known.base === baseUnit) return known.factor;
  // Divergente/estranha: Kilos/Litros lê a quantidade como kg/L; Unidade, 1.
  return baseUnit === 'UN' ? 1 : 1000;
}

/**
 * Registra a escolha dele ao salvar a classificação do pendente.
 * Sigla nova entra na tabela; confirmar o padrão libera o comum;
 * divergente vira exceção do produto/origem, padrão intacto.
 */
export async function learnUnitChoice(
  db: DbDriver, itemId: string, productId: string, baseUnit: BaseUnit
): Promise<void> {
  const item = await itemRow(db, itemId);
  if (!item) return;
  const token = normalizeUnitToken(item.unit_original) ?? 'UN';
  const table = await tableRow(db, token);
  const now = nowIso();
  if (!table) {
    await db.runAsync(
      `INSERT INTO nfce_unit_conversions (unit_token, base_unit, factor, confirmed, updated_at)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(unit_token) DO NOTHING`,
      [token, baseUnit, factorFor(token, baseUnit, null), now]
    );
    return;
  }
  if (table.base_unit === baseUnit) {
    if (!table.confirmed) {
      await db.runAsync(
        'UPDATE nfce_unit_conversions SET confirmed = 1, updated_at = ? WHERE unit_token = ?',
        [now, token]
      );
    }
    return;
  }
  const scope = scopeKey(item) ?? `produto::${productId}`;
  await db.runAsync(
    `INSERT INTO nfce_unit_exceptions (unit_token, scope_key, product_id, base_unit, factor, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(unit_token, scope_key) DO UPDATE SET
       product_id = excluded.product_id, base_unit = excluded.base_unit,
       factor = excluded.factor, updated_at = excluded.updated_at`,
    [token, scope, productId, baseUnit, factorFor(token, baseUnit, table), now]
  );
}

/**
 * Conversão do item respeitando exceção do produto/origem e a tabela;
 * sigla fora da tabela cai no mapa físico conhecido (KG, L, UN...).
 */
export async function convertItemUnit(
  db: DbDriver,
  item: { qty: number | null; unit_original: string | null; store_product_code?: string | null; ean_extracted?: string | null; cnpj?: string | null },
  productId?: string | null
): Promise<{ deltaBase: number; baseUnit: BaseUnit } | null> {
  if (item.qty == null) return null;
  const token = normalizeUnitToken(item.unit_original) ?? 'UN';
  const scope = scopeKey({
    qty: item.qty, unit_original: item.unit_original,
    store_product_code: item.store_product_code ?? null,
    ean_extracted: item.ean_extracted ?? null, cnpj: item.cnpj ?? null,
  });
  const exc = await exceptionRow(db, token, scope, productId);
  if (exc) return { deltaBase: Math.round(item.qty * exc.factor), baseUnit: exc.base_unit };
  const row = await tableRow(db, token);
  if (row) return { deltaBase: Math.round(item.qty * row.factor), baseUnit: row.base_unit };
  return convertToBaseUnit(item.qty, item.unit_original);
}
