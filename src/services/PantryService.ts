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
import { convertToBaseUnit, normalizeUnitToken } from '../parsers/nfce';
import { PantryStockRepo, PantryLedgerRepo } from '../repos/misc';
import type { PantryLedgerRow } from '../repos/misc';

export type MovementReason = PantryLedgerRow['reason_code'];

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
        const conv = convertToBaseUnit(item.qty ?? 0, item.unit_original);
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

  /** v104 — LISTA DE COMPRA com quantidade por item.
   *  Recebe uma lista de itens (`items`) com `productId` e `qtyBase`
   *  (quantidade na UNIDADE BASE — gramas para KG, ml para L, unidades para
   *  UN). O retorno inclui o preço unitário por BASE para cada loja, com a
   *  MELHOR oferta destacada (menor preço entre lojas).
   *
   *  v32 — preço por base = `total_cents / deltaBase` (preço EFETIVO pago).
   *  Antes usava `nfce_items.unit_price_cents` cru com /1000 fixo para peso/
   *  volume, o que errava por DZ (12×), por nota com unidade em gramas
   *  (1000×) e quando o "Vl. Unit." vinha arredondado/inconsistente. O total
   *  é o campo conferido contra o total da nota na leitura. KG nunca mistura
   *  com UN. */
  async getListaCompraData(items: ListaCompraItemInput[]): Promise<ListaCompraProduct[]> {
    if (items.length === 0) return [];
    const ids = items.map((i) => i.productId);
    const marks = ids.map(() => '?').join(',');
    const prods = await this.db.getAllAsync<{
      id: string; name: string; base_unit: 'G' | 'ML' | 'UN' | null; category_id: string | null;
      category_name: string | null; parent_name: string | null;
      quantity_base: number | null; low_threshold_base: number | null;
    }>(
      `SELECT pc.id, pc.name, pc.base_unit, pc.category_id,
              c.name AS category_name, p.name AS parent_name,
              ps.quantity_base AS quantity_base,
              ps.low_threshold_base AS low_threshold_base
         FROM products_catalog pc
         LEFT JOIN categories c ON c.id = pc.category_id
         LEFT JOIN categories p ON p.id = c.parent_id
         LEFT JOIN pantry_stock ps ON ps.product_id = pc.id
        WHERE pc.id IN (${marks})`,
      [...ids] as never
    );
    const qtyByProduct = new Map<string, number>();
    for (const it of items) qtyByProduct.set(it.productId, Math.max(0, it.qtyBase || 0));

    const byProduct = new Map<string, ListaCompraProduct>();
    for (const it of items) {
      const cat = prods.find((p) => p.id === it.productId);
      byProduct.set(it.productId, {
        productId: it.productId,
        name: cat?.name ?? 'Produto',
        baseUnit: cat?.base_unit ?? null,
        categoryId: cat?.category_id ?? null,
        categoryName: cat?.category_name ?? null,
        parentCategoryName: cat?.parent_name ?? null,
        dim: null,
        offers: [],
        currentBase: cat?.quantity_base ?? 0,
        minBase: cat?.low_threshold_base ?? null,
        qtyBase: qtyByProduct.get(it.productId) ?? 0,
        aggregate: null,
      });
    }

    const rows = await this.db.getAllAsync<{
      product_id: string; qty: number | null; unit_original: string | null;
      total_cents: number | null; unit_price_cents: number | null;
      discount_cents: number | null;
      store_name: string | null; issued_at: string | null; access_key: string;
      doc_cnpj: string | null;
    }>(
      `SELECT ni.product_id, ni.qty, ni.unit_original, ni.total_cents, ni.unit_price_cents,
              ni.discount_cents,
              d.store_name, d.issued_at, d.access_key, d.cnpj AS doc_cnpj
         FROM nfce_items ni
         JOIN nfce_documents d ON d.access_key = ni.access_key
        WHERE ni.product_id IN (${marks})
          AND ni.status = 'PARSED' AND ni.qty > 0 AND ni.total_cents > 0
          AND d.issued_at IS NOT NULL
        ORDER BY ni.product_id, d.issued_at DESC, ni.line_number ASC`,
      [...ids] as never
    );

    const seenStore = new Map<string, Set<string>>();
    for (const r of rows) {
      const entry = byProduct.get(r.product_id);
      if (!entry) continue;
      const conv = convertToBaseUnit(r.qty ?? 0, r.unit_original);
      if (!conv || conv.deltaBase <= 0) continue;
      const dim = entry.baseUnit ?? entry.dim;
      if (dim && conv.baseUnit !== dim) continue;
      if (!entry.dim) entry.dim = conv.baseUnit;
      const loja = r.store_name ?? 'Loja não identificada';
      const storeKey = `${r.doc_cnpj ?? '_'}::${loja}`;
      const lojas = seenStore.get(r.product_id) ?? new Set<string>();
      if (lojas.has(storeKey)) continue;
      lojas.add(storeKey);
      seenStore.set(r.product_id, lojas);
      // v32 (BUG): o preço unitário vinha do "Vl. Unit." cru, com /1000 fixo
      // para peso/volume. Isso errava por DZ (12×), por nota com unidade em
      // gramas (1000×) e quando o "Vl. Unit." vinha arredondado/inconsistente.
      // Agora o preço efetivo por unidade BASE é o valor PAGO pelo item dividido
      // pela quantidade convertida — o total é o campo conferido contra o total
      // da nota na leitura. v33: desconta o desconto do ITEM (o total_cents é
      // bruto), então 2 BDJ de 23,80 com 2,80 de desconto = 21,00 ÷ 2 = 10,50/un.
      // O preço por embalagem da nota (R$/BDJ, R$/DZ) fica separado para a tela.
      const qtyNota = r.qty ?? 0;
      const itemPaidCents = r.total_cents != null && r.total_cents > 0
        ? Math.max(0, r.total_cents - (r.discount_cents ?? 0))
        : null;
      const priceBase = itemPaidCents != null
        ? itemPaidCents / conv.deltaBase
        : ((r.unit_price_cents ?? 0) * qtyNota) / conv.deltaBase;
      const notePriceCents = itemPaidCents != null && qtyNota > 0
        ? itemPaidCents / qtyNota
        : (r.unit_price_cents ?? 0);
      entry.offers.push({
        storeName: loja,
        cnpj: r.doc_cnpj,
        // issued_at é ISO-UTC; a data da oferta é a de São Paulo.
        date: r.issued_at ? spDateOfIso(r.issued_at) : '',
        accessKey: r.access_key,
        unitPriceBaseCents: priceBase,
        notePriceCents,
        unitOriginal: normalizeUnitToken(r.unit_original),
        unitFactor: qtyNota > 0 ? conv.deltaBase / qtyNota : 1,
        dim: conv.baseUnit,
      });
    }
    for (const entry of byProduct.values()) {
      if (entry.offers.length === 0) continue;
      const prices = entry.offers.map((o) => o.unitPriceBaseCents);
      const minB = Math.min(...prices);
      const maxB = Math.max(...prices);
      const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
      const last = entry.offers.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0];
      entry.aggregate = {
        last, averageBaseCents: avg, minBaseCents: minB, maxBaseCents: maxB,
        storeCount: new Set(entry.offers.map((o) => o.cnpj ?? o.storeName)).size,
      };
    }
    return items.map((it) => byProduct.get(it.productId)!);
  }

  /** Histórico do produto. */
  async history(productId: string) {
    return this.ledger.listByProduct(productId);
  }
}

export interface ListaCompraOffer {
  storeName: string;
  cnpj: string | null;
  date: string;
  accessKey: string;
  /** Preço na UNIDADE BASE (R$/g · R$/ml · R$/un). */
  unitPriceBaseCents: number;
  /** Preço por unidade da NOTA (R$/BDJ, R$/DZ, R$/KG). */
  notePriceCents: number;
  /** Unidade da nota (BDJ, DZ, KG...) — null quando veio sem unidade. */
  unitOriginal: string | null;
  /** Quantas unidades base há em 1 unidade da nota (BDJ=1, DZ=12, KG=1000). */
  unitFactor: number;
  dim: 'G' | 'ML' | 'UN';
}

export interface OfferAggregate {
  last: ListaCompraOffer;
  averageBaseCents: number;
  minBaseCents: number;
  maxBaseCents: number;
  storeCount: number;
}

/** v104 — entrada da lista de compra (produto + quantidade na unidade base). */
export interface ListaCompraItemInput {
  productId: string;
  /** Quantidade na UNIDADE BASE: g (Kilos) · ml (Litros/ML) · un (Unidade). */
  qtyBase: number;
}

export interface ListaCompraProduct {
  productId: string;
  name: string;
  baseUnit: 'G' | 'ML' | 'UN' | null;
  categoryId: string | null;
  categoryName: string | null;
  parentCategoryName: string | null;
  dim: 'G' | 'ML' | 'UN' | null;
  currentBase: number;
  minBase: number | null;
  /** Quantidade da LISTA na unidade base (originada em shopping_list_items.qty_base). */
  qtyBase: number;
  aggregate: OfferAggregate | null;
  offers: ListaCompraOffer[];
}
