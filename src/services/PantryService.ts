/**
 * PantryService — despensa com CACHE ATÔMICO (spec v7):
 * pantry_ledger é append-only (fonte da verdade); pantry_stock é cache
 * atualizado NA MESMA TRANSAÇÃO do ledger (nunca diverge).
 *
 * v100 — Despensa mostra SÓ classificados + Com controle + Ativos.
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { nowIso, spDateOfIso } from '../lib/dates';
import { BASE_UNIT_CONVERSIONS, normalizeUnitToken } from '../parsers/nfce';
import { PantryStockRepo, PantryLedgerRepo } from '../repos/misc';
import { convertItemUnit } from './nfce/unitConversions';
import type { PantryLedgerRow } from '../repos/misc';

export type MovementReason = PantryLedgerRow['reason_code'];

/** CASEs da consulta de ofertas gerados do mapa único de conversão
 *  (parsers/nfceText) — SQL e convertToBaseUnit nunca divergem. */
const UNIT_DIM_CASE = Object.entries(BASE_UNIT_CONVERSIONS)
  .map(([unit, c]) => `WHEN '${unit}' THEN '${c.base}'`).join(' ');
const UNIT_FACTOR_CASE = Object.entries(BASE_UNIT_CONVERSIONS)
  .map(([unit, c]) => `WHEN '${unit}' THEN ${c.factor}`).join(' ');

export class PantryService {
  private stock: PantryStockRepo;
  private ledger: PantryLedgerRepo;

  constructor(private db: DbDriver) {
    this.stock = new PantryStockRepo(db);
    this.ledger = new PantryLedgerRepo(db);
  }

  /** Movimento manual (CONSUMPTION/WASTE/CORRECTION/PURCHASE_MANUAL). */
  async registerManualMovement(input: {
    productId: string;
    deltaBase: number;
    reason: Exclude<MovementReason, 'PURCHASE_NFCE'>;
  }): Promise<void> {
    if (!Number.isInteger(input.deltaBase) || input.deltaBase === 0) {
      throw new Error('Delta deve ser inteiro diferente de zero');
    }
    await this.db.transactionAsync(async () => {
      const current = await this.stock.getByProduct(input.productId);
      const newQty = (current?.quantity_base ?? 0) + input.deltaBase;
      if (newQty < 0) {
        throw new Error('Movimento deixaria o estoque negativo — ajuste com CORRECTION');
      }
      await this.ledger.insert({
        id: genId(),
        product_id: input.productId,
        delta_base: input.deltaBase,
        reason_code: input.reason,
        nfce_item_id: null,
        transaction_id: null,
        created_at: nowIso(),
      });
      await this.stock.upsert(input.productId, newQty, current?.low_threshold_base ?? null, nowIso());
    });
  }

  /** Aplica itens de NFC-e ao estoque (lista específica ou todos os elegíveis).
   *  v100: filtra também por products_catalog.stock_control = 1.
   *  v101: exige também products_catalog.origin = 'USER' — AUTO-criados na
   *  leitura da NF (origin='NFCE') ficam fora até o usuário CLASSIFICAR no
   *  Catálogo ou na Revisão (1 toque / Decidir / Vincular). */
  async applyNfceItems(accessKey: string, itemIds?: string[] | null): Promise<number> {
    return this.db.transactionAsync(async () => {
      const eligible = await this.db.getAllAsync<{
        id: string; product_id: string; qty: number | null; unit_original: string | null; base_unit: 'G' | 'ML' | 'UN' | null;
      }>(
        `SELECT ni.id, ni.product_id, ni.qty, ni.unit_original, pc.base_unit
           FROM nfce_items ni
           JOIN products_catalog pc ON pc.id = ni.product_id
          WHERE ni.access_key = ? AND ni.status = 'PARSED' AND ni.stock_applied = 0
            AND ni.product_id IS NOT NULL
            AND COALESCE(pc.stock_control, 0) = 1
            AND COALESCE(pc.origin, 'USER') = 'USER'`,
        [accessKey]
      );
      const toApply = itemIds ? eligible.filter((i) => itemIds.includes(i.id)) : eligible;
      let applied = 0;
      for (const item of toApply) {
        const conv = await convertItemUnit(this.db, item, item.product_id);
        if (item.qty == null || !conv) continue;
        if (item.base_unit && conv.baseUnit !== item.base_unit) continue;
        const delta = conv.deltaBase;
        const already = await this.ledger.existsByNfceItem(item.id);
        if (already) continue;

        const current = await this.stock.getByProduct(item.product_id);
        const newQty = (current?.quantity_base ?? 0) + delta;
        await this.ledger.insert({
          id: genId(),
          product_id: item.product_id,
          delta_base: delta,
          reason_code: 'PURCHASE_NFCE',
          nfce_item_id: item.id,
          transaction_id: null,
          created_at: nowIso(),
        });
        await this.stock.upsert(item.product_id, newQty, current?.low_threshold_base ?? null, nowIso());
        await this.db.runAsync('UPDATE nfce_items SET stock_applied = 1 WHERE id = ?', [item.id]);
        applied++;
      }
      return applied;
    });
  }

  /** Aplica um único item (confirmação tardia do Catálogo). Idempotente.
   *  v101: exige origin='USER' no produto — AUTO-criados na NF não entram. */
  async applySingleNfceItem(_accessKey: string, itemId: string, productId: string, deltaBase: number): Promise<void> {
    await this.db.transactionAsync(async () => {
      const already = await this.ledger.existsByNfceItem(itemId);
      if (already) return;
      // v101: trava pela ORIGEM (não basta stock_control=1). Os caminhos que
      // chamam aqui (classifyPendingBatch / confirmItemProduct / decideImport)
      // já viraram o produto para USER antes; aqui é o cinto-e-suspensórios.
      const prod = await this.db.getFirstAsync<{ origin: string | null; stock_control: number | null }>(
        'SELECT origin, stock_control FROM products_catalog WHERE id = ?',
        [productId]
      );
      if (!prod || (prod.origin ?? 'NFCE') !== 'USER' || (prod.stock_control ?? 0) !== 1) return;
      const current = await this.stock.getByProduct(productId);
      const newQty = (current?.quantity_base ?? 0) + deltaBase;
      await this.ledger.insert({
        id: genId(),
        product_id: productId,
        delta_base: deltaBase,
        reason_code: 'PURCHASE_NFCE',
        nfce_item_id: itemId,
        transaction_id: null,
        created_at: nowIso(),
      });
      await this.stock.upsert(productId, newQty, current?.low_threshold_base ?? null, nowIso());
      await this.db.runAsync('UPDATE nfce_items SET stock_applied = 1 WHERE id = ?', [itemId]);
    });
  }

  /** Limite baixo (estoque mínimo) de um produto, em unidade base. */
  async getLowThreshold(productId: string): Promise<number | null> {
    const current = await this.stock.getByProduct(productId);
    return current?.low_threshold_base ?? null;
  }

  /** Reparo do cache a partir do ledger. */
  async recomputeProduct(productId: string): Promise<number> {
    return this.stock.recomputeFromLedger(productId, nowIso());
  }

  async setLowThreshold(productId: string, thresholdBase: number | null): Promise<void> {
    const current = await this.stock.getByProduct(productId);
    await this.stock.upsert(productId, current?.quantity_base ?? 0, thresholdBase, nowIso());
  }

  /** Lista da despensa (cache + produto; v100: filtra Com controle + Ativo).
   *  v100 já filtra stock_control=1 + status=ATIVO; v101 mantém — a Despensa
   *  Estoque continua sendo só do que o usuário definiu como controlado. */
  async listPantry() {
    const rows = await this.stock.listWithProduct();
    return rows.map((row) => ({
      ...row,
      quantity_base: row.quantity_base ?? 0,
      isLow: row.low_threshold_base != null && (row.quantity_base ?? 0) <= (row.low_threshold_base ?? 0),
    }));
  }

  /** v101 — LISTA DE COMPRA base: TODOS os produtos classificados pelo usuário
   *  (origin='USER') e ativos — com ou sem controle de estoque. É o motor da
   *  aba "Lista de Compra" da Despensa: o usuário tocado em algum momento
   *  decide o catálogo desse produto. AUTO-NFCE não aparece (regra "só após
   *  a definição do Catálogo"). */
  async listClassifiedActive(): Promise<Array<{
    product_id: string;
    name: string;
    ean: string | null;
    base_unit: 'G' | 'ML' | 'UN' | null;
    stock_control: number | null;
    quantity_base: number;
    low_threshold_base: number | null;
    last_movement_at: string | null;
    isLow: boolean;
  }>> {
    const rows = await this.db.getAllAsync<{
      product_id: string;
      name: string;
      ean: string | null;
      base_unit: 'G' | 'ML' | 'UN' | null;
      stock_control: number | null;
      quantity_base: number | null;
      low_threshold_base: number | null;
      last_movement_at: string | null;
    }>(
      `SELECT pc.id AS product_id, pc.name AS name, pc.ean AS ean, pc.base_unit AS base_unit,
              pc.stock_control AS stock_control,
              COALESCE(ps.quantity_base, 0) AS quantity_base,
              ps.low_threshold_base AS low_threshold_base,
              ps.last_movement_at AS last_movement_at
         FROM products_catalog pc
         LEFT JOIN pantry_stock ps ON ps.product_id = pc.id
        WHERE COALESCE(pc.origin, 'USER') = 'USER'
          AND COALESCE(pc.status, 'ATIVO') = 'ATIVO'
        ORDER BY pc.name`
    );
    return rows.map((row) => ({
      ...row,
      quantity_base: row.quantity_base ?? 0,
      isLow: row.low_threshold_base != null && (row.quantity_base ?? 0) <= (row.low_threshold_base ?? 0),
    }));
  }

  // ------------------------------------------------------ lista de compra ----

  /**
   * LISTA DE COMPRA com quantidade por item (`qtyBase` na UNIDADE
   * BASE — g para Kilos, ml para Litros, un para Unidade).
   *
   * `offers` traz SÓ a última compra de cada produto em cada loja
   * (CNPJ + nome), já filtrada pela dimensão do produto — é o
   * contrato que a regra de preço (lib/listaPreco) consome: entre
   * essas últimas, a mais barata. A última por loja sai da SQL
   * (ROW_NUMBER), sem carregar o histórico inteiro das notas.
   *
   * Preço por base = valor pago do item ÷ quantidade convertida
   * (total bruto menos desconto do item): o total é o campo
   * conferido contra o total da nota na leitura; usar o "Vl. Unit."
   * cru errava por DZ (12×), por nota em gramas (1000×) e quando o
   * unitário vinha arredondado. KG nunca mistura com UN: compra de
   * outra dimensão não vira oferta (e não bloqueia a anterior da
   * mesma loja na dimensão certa). Produto sem unidade base
   * cadastrada assume a dimensão da compra válida mais recente.
   */
  async getListaCompraData(items: ListaCompraItemInput[]): Promise<ListaCompraProduct[]> {
    if (items.length === 0) return [];
    return (await this.buscarListaCompra(items, false)).items;
  }

  /**
   * Exportar: itens da lista + catálogo classificado ativo INTEIRO
   * numa busca só (2 consultas), reaproveitando as ofertas de quem
   * está nos dois — antes eram duas buscas completas, com os itens
   * da lista consultados de novo dentro do catálogo.
   */
  async getListaCompraComCatalogo(
    items: ListaCompraItemInput[],
  ): Promise<{ items: ListaCompraProduct[]; catalog: ListaCompraProduct[] }> {
    return this.buscarListaCompra(items, true);
  }

  private async buscarListaCompra(
    items: ListaCompraItemInput[],
    comCatalogo: boolean,
  ): Promise<{ items: ListaCompraProduct[]; catalog: ListaCompraProduct[] }> {
    const ids = [...new Set(items.map((i) => i.productId))];
    const marks = ids.map(() => '?').join(',');
    const catalogoSql = `(COALESCE(pc.origin, 'USER') = 'USER'
          AND COALESCE(pc.status, 'ATIVO') = 'ATIVO')`;
    const prods = await this.db.getAllAsync<{
      id: string; name: string; base_unit: 'G' | 'ML' | 'UN' | null;
      category_name: string | null; no_catalogo: number;
    }>(
      `SELECT pc.id, pc.name, pc.base_unit,
              c.name AS category_name,
              CASE WHEN ${catalogoSql} THEN 1 ELSE 0 END AS no_catalogo
         FROM products_catalog pc
         LEFT JOIN categories c ON c.id = pc.category_id
        WHERE ${ids.length ? `pc.id IN (${marks})` : '0'}
           ${comCatalogo ? `OR ${catalogoSql}` : ''}
        ORDER BY pc.name`,
      [...ids] as never
    );

    const byProduct = new Map<string, ListaCompraProduct>();
    const catalog: ListaCompraProduct[] = [];
    for (const p of prods) {
      const entry: ListaCompraProduct = {
        productId: p.id,
        name: p.name,
        baseUnit: p.base_unit,
        categoryName: p.category_name,
        dim: null,
        qtyBase: 0,
        offers: [],
      };
      byProduct.set(p.id, entry);
      // Catálogo compartilha o array de ofertas com o item da lista.
      if (comCatalogo && p.no_catalogo === 1) catalog.push(entry);
    }
    // Item cujo produto sumiu do catálogo segue na lista.
    for (const it of items) {
      const entry = byProduct.get(it.productId) ?? {
        productId: it.productId,
        name: 'Produto',
        baseUnit: null,
        categoryName: null,
        dim: null,
        qtyBase: 0,
        offers: [],
      };
      entry.qtyBase = Math.max(0, it.qtyBase || 0);
      byProduct.set(it.productId, entry);
    }
    const offerIds = [...byProduct.keys()];
    if (offerIds.length > 0) {
      const offerMarks = offerIds.map(() => '?').join(',');
      const rows = await this.db.getAllAsync<{
        product_id: string; qty: number; unit_original: string | null;
        total_cents: number; discount_cents: number | null;
        store_name: string | null; issued_at: string; doc_cnpj: string | null;
        dim: 'G' | 'ML' | 'UN'; delta_base: number;
      }>(
        `WITH norm AS (
           SELECT ni.product_id, ni.qty, ni.unit_original, ni.total_cents,
                  ni.discount_cents, ni.line_number,
                  d.store_name, d.issued_at, d.access_key, d.cnpj AS doc_cnpj,
                  COALESCE(NULLIF(rtrim(rtrim(
                    upper(trim(COALESCE(ni.unit_original, ''))), '. '),
                    '0123456789'), ''), 'UN') AS unit_token
             FROM nfce_items ni
             JOIN nfce_documents d ON d.access_key = ni.access_key
            WHERE ni.product_id IN (${offerMarks})
              AND ni.status = 'PARSED' AND ni.qty > 0 AND ni.total_cents > 0
              AND d.issued_at IS NOT NULL
         ),
         conv AS (
           SELECT *,
                  CASE unit_token ${UNIT_DIM_CASE} END AS dim,
                  CAST(ROUND(qty * CASE unit_token ${UNIT_FACTOR_CASE} END)
                    AS INTEGER) AS delta_base
             FROM norm
         ),
         valid AS (
           SELECT * FROM conv WHERE dim IS NOT NULL AND delta_base > 0
         ),
         dim_recente AS (
           SELECT product_id, dim FROM (
             SELECT v.product_id, v.dim,
                    ROW_NUMBER() OVER (
                      PARTITION BY v.product_id
                      ORDER BY v.issued_at DESC, v.line_number ASC, v.access_key ASC
                    ) AS rn
               FROM valid v
               LEFT JOIN products_catalog pc ON pc.id = v.product_id
              WHERE pc.base_unit IS NULL
           ) WHERE rn = 1
         ),
         ranked AS (
           SELECT v.*,
                  ROW_NUMBER() OVER (
                    PARTITION BY v.product_id, v.doc_cnpj,
                                 COALESCE(v.store_name, 'Loja não identificada')
                    ORDER BY v.issued_at DESC, v.line_number ASC, v.access_key ASC
                  ) AS rn
             FROM valid v
             LEFT JOIN products_catalog pc ON pc.id = v.product_id
             LEFT JOIN dim_recente dr ON dr.product_id = v.product_id
            WHERE v.dim = COALESCE(pc.base_unit, dr.dim)
         )
         SELECT product_id, qty, unit_original, total_cents, discount_cents,
                store_name, issued_at, doc_cnpj, dim, delta_base
           FROM ranked
          WHERE rn = 1
          ORDER BY product_id, issued_at DESC, line_number ASC`,
        [...offerIds] as never
      );
      for (const r of rows) {
        const entry = byProduct.get(r.product_id);
        if (!entry) continue;
        entry.dim = r.dim;
        const itemPaidCents = Math.max(0, r.total_cents - (r.discount_cents ?? 0));
        entry.offers.push({
          storeName: r.store_name ?? 'Loja não identificada',
          cnpj: r.doc_cnpj,
          // issued_at é ISO-UTC; a data da oferta é a de São Paulo.
          date: spDateOfIso(r.issued_at),
          unitPriceBaseCents: itemPaidCents / r.delta_base,
          notePriceCents: itemPaidCents / r.qty,
          unitOriginal: normalizeUnitToken(r.unit_original),
          unitFactor: r.delta_base / r.qty,
          dim: r.dim,
        });
      }
    }
    return {
      items: items.map((it) => byProduct.get(it.productId)!),
      // Entrada do catálogo não carrega quantidade da lista, mas
      // compartilha o array de ofertas já preenchido.
      catalog: catalog.map((entry) =>
        entry.qtyBase === 0 ? entry : { ...entry, qtyBase: 0 }),
    };
  }

  /** Histórico do produto. */
  async history(productId: string) {
    return this.ledger.listByProduct(productId);
  }
}

export interface ListaCompraOffer {
  storeName: string;
  cnpj: string | null;
  /** Data (São Paulo) da última compra naquela loja, yyyy-mm-dd. */
  date: string;
  /** Preço na UNIDADE BASE (centavos por g · ml · un). */
  unitPriceBaseCents: number;
  /** Preço por unidade da NOTA (R$/BDJ, R$/DZ, R$/KG), em centavos. */
  notePriceCents: number;
  /** Unidade da nota (BDJ, DZ, KG...) — null quando veio sem unidade. */
  unitOriginal: string | null;
  /** Quantas unidades base há em 1 unidade da nota (BDJ=1, DZ=12, KG=1000). */
  unitFactor: number;
  dim: 'G' | 'ML' | 'UN';
}

/** Entrada da lista de compra (produto + quantidade na unidade base). */
export interface ListaCompraItemInput {
  productId: string;
  /** Quantidade na UNIDADE BASE: g (Kilos) · ml (Litros) · un (Unidade). */
  qtyBase: number;
}

export interface ListaCompraProduct {
  productId: string;
  name: string;
  baseUnit: 'G' | 'ML' | 'UN' | null;
  categoryName: string | null;
  /** Dimensão das ofertas (baseUnit, ou a da compra mais recente). */
  dim: 'G' | 'ML' | 'UN' | null;
  /** Quantidade da LISTA na unidade base (shopping_list_items.qty_base). */
  qtyBase: number;
  /** Última compra em cada loja, na dimensão do produto. */
  offers: ListaCompraOffer[];
}
