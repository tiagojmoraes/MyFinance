/** Repositórios de categories, products_catalog e product_aliases (v100). */

import type { DbDriver } from '../db/types';
import { barcodeVariants, canonicalBarcode } from '../lib/productsCatalog';

/** Placeholders `?,?,?` para casar os formatos equivalentes do código. */
const inMarks = (values: string[]): string => values.map(() => '?').join(',');

export interface ProductRow {
  id: string;
  ean: string | null;
  name: string;
  brand: string | null;
  category_id: string | null;
  base_unit: 'G' | 'ML' | 'UN' | null;
  origin: 'USER' | 'NFCE';
  pantry_policy?: 'ALWAYS' | 'ASK' | 'NEVER' | null;
  /** v100: 1 = produto entra na Despensa e na Lista de Compra; 0 = só Catálogo. */
  stock_control?: number | null;
  /** v100: ATIVO | INATIVO. Inativo só vale para produto já cadastrado. */
  status?: 'ATIVO' | 'INATIVO' | null;
}

/**
 * v100 — TABELA DA VERDADE: alias é a LINHA que liga CNPJ+código a um
 * produto canônico. Só essa chave importa (UNIQUE(cnpj, store_product_code)
 * criada na migração v60). Loja fica como reserva para notas sem CNPJ.
 */
export interface ProductAliasRow {
  id: string;
  product_id: string;
  alias_text: string | null;
  store_name: string | null;
  store_product_code: string | null;
  cnpj: string | null;
  match_count: number;
  last_matched_at: string | null;
}

export class ProductRepo {
  constructor(private db: DbDriver) {}
  getById(id: string): Promise<ProductRow | null> {
    return this.db.getFirstAsync<ProductRow>('SELECT * FROM products_catalog WHERE id = ?', [id]);
  }
  async getByEan(ean: string): Promise<ProductRow | null> {
    const code = canonicalBarcode(ean);
    if (!code) return null;
    // Formatos equivalentes do mesmo código (GTIN-14 com zero na
    // frente / GTIN-12) casam também contra linha gravada antes da
    // normalização — principal ou aprendida. Aprendizado manda
    // primeiro (é a decisão final); o principal é a reserva de banco
    // restaurado de antes da tabela product_eans (v112 preenche).
    const variants = barcodeVariants(code);
    const marks = inMarks(variants);
    const learned = await this.db.getFirstAsync<ProductRow>(
      `SELECT pc.* FROM product_eans pe
         JOIN products_catalog pc ON pc.id = pe.product_id
        WHERE pe.ean IN (${marks})
        ORDER BY CASE WHEN pe.ean = ? THEN 0 ELSE 1 END
        LIMIT 1`,
      [...variants, code] as never
    );
    if (learned) return learned;
    return this.db.getFirstAsync<ProductRow>(
      `SELECT * FROM products_catalog
        WHERE ean IN (${marks})
        ORDER BY CASE WHEN ean = ? THEN 0 ELSE 1 END
        LIMIT 1`,
      [...variants, code] as never
    );
  }
  /**
   * Aprende um código de barras para o produto sem apagar os outros que ele
   * já tem. Decisão final move o código se estava preso em outro produto;
   * o principal exibido só nasce se o produto ainda não tiver um.
   */
  async learnEan(productId: string, eanRaw: string | null | undefined): Promise<boolean> {
    const code = canonicalBarcode(eanRaw);
    if (!code) return false;
    const variants = barcodeVariants(code);
    const marks = inMarks(variants);
    // Linha aprendida no formato equivalente (antes da normalização)
    // sai: fica só a canônica, senão o formato velho continuava
    // apontando para o produto anterior no getByEan.
    await this.db.runAsync(
      `DELETE FROM product_eans WHERE ean IN (${marks}) AND ean <> ?`,
      [...variants, code] as never
    );
    await this.db.runAsync(
      `INSERT INTO product_eans (ean, product_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT(ean) DO UPDATE SET product_id = excluded.product_id`,
      [code, productId, new Date().toISOString()]
    );
    // Se o código era o principal de outro produto (em qualquer
    // formato), ele não pode continuar apontando para lá na reserva
    // do getByEan. E o principal deste produto, se estava no formato
    // equivalente, normaliza para o canônico.
    await this.db.runAsync(
      `UPDATE products_catalog SET ean = NULL WHERE ean IN (${marks}) AND id <> ?`,
      [...variants, productId] as never
    );
    await this.db.runAsync(
      `UPDATE products_catalog SET ean = ?
        WHERE id = ? AND (ean IS NULL OR ean = '' OR ean IN (${marks}))`,
      [code, productId, ...variants] as never
    );
    return true;
  }
  async forgetEan(productId: string, eanRaw: string | null | undefined): Promise<void> {
    const code = canonicalBarcode(eanRaw);
    if (!code) return;
    // Esquece em qualquer formato: linha aprendida ou principal
    // gravados com zero na frente também saem.
    const variants = barcodeVariants(code);
    const marks = inMarks(variants);
    await this.db.runAsync(
      `DELETE FROM product_eans WHERE ean IN (${marks}) AND product_id = ?`,
      [...variants, productId] as never
    );
    await this.db.runAsync(
      `UPDATE products_catalog SET ean = NULL WHERE id = ? AND ean IN (${marks})`,
      [productId, ...variants] as never
    );
  }
  getAll(limit = 500): Promise<ProductRow[]> {
    return this.db.getAllAsync<ProductRow>(
      `SELECT * FROM products_catalog ORDER BY status ASC, name LIMIT ?`,
      [limit]
    );
  }
  async insert(row: ProductRow): Promise<unknown> {
    // Principal nasce canônico (o learnEan logo abaixo grava): inserir
    // já com o código colidiria no UNIQUE se outro produto tivesse o
    // mesmo código como principal — quem move é o learnEan. Código
    // fora da trava entra como veio, como antes.
    const code = canonicalBarcode(row.ean);
    const result = await this.db.runAsync(
      `INSERT INTO products_catalog
         (id, ean, name, brand, category_id, base_unit, origin, pantry_policy, stock_control, status)
       VALUES (?,?,?,?,?,?,?,?,COALESCE(?,0),COALESCE(?,'ATIVO'))`,
      [
        row.id, code ? null : row.ean, row.name, row.brand, row.category_id, row.base_unit,
        row.origin, row.pantry_policy ?? 'ASK',
        row.stock_control ?? null, row.status ?? null,
      ] as never
    );
    if (row.ean) await this.learnEan(row.id, row.ean);
    return result;
  }
  async update(id: string, patch: Partial<Omit<ProductRow, 'id'>>): Promise<unknown> {
    // Principal editado grava canônico. Aprender ANTES do UPDATE limpa
    // o principal equivalente de outro produto, senão o UPDATE
    // colidiria no UNIQUE(ean) antes de o aprendizado mover o código.
    const code = patch.ean ? canonicalBarcode(patch.ean) : null;
    if (code) await this.learnEan(id, code);
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.ean !== undefined) { sets.push('ean = ?'); params.push(code ?? patch.ean); }
    if (patch.name !== undefined) { sets.push('name = ?'); params.push(patch.name); }
    if (patch.brand !== undefined) { sets.push('brand = ?'); params.push(patch.brand); }
    if (patch.category_id !== undefined) { sets.push('category_id = ?'); params.push(patch.category_id); }
    if (patch.base_unit !== undefined) { sets.push('base_unit = ?'); params.push(patch.base_unit); }
    if ((patch as any).pantry_policy !== undefined) { sets.push('pantry_policy = ?'); params.push((patch as any).pantry_policy); }
    if ((patch as any).stock_control !== undefined) { sets.push('stock_control = ?'); params.push(((patch as any).stock_control ? 1 : 0)); }
    if ((patch as any).status !== undefined) { sets.push('status = ?'); params.push((patch as any).status); }
    if (!sets.length) return { changes: 0 };
    params.push(id);
    const result = await this.db.runAsync(`UPDATE products_catalog SET ${sets.join(', ')} WHERE id = ?`, params as never);
    if (patch.ean) await this.learnEan(id, patch.ean);
    return result;
  }
}

export class ProductAliasRepo {
  constructor(private db: DbDriver) {}
  /** v37: legado — match por loja+código (só quando o doc NÃO tem CNPJ). */
  async ensureStoreCodeAlias(product_id: string, storeName: string, storeProductCode: string): Promise<void> {
    // v31: código vazio NÃO vira alias (ligaria todo item sem código da loja ao mesmo produto)
    if (!storeProductCode || !storeProductCode.trim()) return;
    const existing = await this.findByStoreCode(storeName, storeProductCode);
    if (existing) {
      if (existing.product_id !== product_id) {
        await this.db.runAsync('UPDATE product_aliases SET product_id = ? WHERE id = ?', [product_id, existing.id]);
      }
      return;
    }
    const { genId } = require('../lib/id') as typeof import('../lib/id');
    await this.insert({ id: genId(), product_id, alias_text: null, store_name: storeName, store_product_code: storeProductCode, cnpj: null });
  }
  /** v37: legado — match por loja+código (só quando o doc NÃO tem CNPJ). */
  findByStoreCode(storeName: string, storeProductCode: string): Promise<{ id: string; product_id: string } | null> {
    if (!storeProductCode || !storeProductCode.trim()) return Promise.resolve(null);
    return this.db.getFirstAsync(
      `SELECT pa.id, pa.product_id
         FROM product_aliases pa
         JOIN products_catalog pc ON pa.product_id = pc.id
        WHERE pa.store_name = ? AND pa.store_product_code = ?
        LIMIT 1`,
      [storeName, storeProductCode]
    );
  }
  /** v100 — CAMINHO OURO da TABELA DA VERDADE: CNPJ (digits) + código. */
  findByCnpjCode(cnpj: string, storeProductCode: string): Promise<{ id: string; product_id: string } | null> {
    if (!storeProductCode || !storeProductCode.trim()) return Promise.resolve(null);
    const digits = cnpj.replace(/\D/g, '');
    return this.db.getFirstAsync(
      `SELECT pa.id, pa.product_id
         FROM product_aliases pa
         JOIN products_catalog pc ON pa.product_id = pc.id
        WHERE REPLACE(REPLACE(REPLACE(REPLACE(pa.cnpj, '.', ''), '/', ''), '-', ''), ' ', '') = ?
          AND pa.store_product_code = ?
        LIMIT 1`,
      [digits, storeProductCode]
    );
  }
  async noteAliasHit(aliasId: string): Promise<void> {
    await this.db.runAsync(
      'UPDATE product_aliases SET match_count = COALESCE(match_count, 0) + 1, last_matched_at = ? WHERE id = ?',
      [new Date().toISOString(), aliasId]
    );
  }
  getAllWithProduct(): Promise<(ProductAliasRow & { product_name: string })[]> {
    return this.db.getAllAsync(
      `SELECT pa.*, pc.name AS product_name
         FROM product_aliases pa
         JOIN products_catalog pc ON pa.product_id = pc.id`
    );
  }
  insert(row: Omit<ProductAliasRow, 'match_count' | 'last_matched_at'> & Partial<Pick<ProductAliasRow, 'match_count' | 'last_matched_at'>>): Promise<unknown> {
    const r = row as ProductAliasRow;
    return this.db.runAsync(
      `INSERT INTO product_aliases
         (id, product_id, alias_text, store_name, store_product_code, cnpj, match_count, last_matched_at)
       VALUES (?,?,?,?,?,?,COALESCE(?, 0),?)`,
      [r.id, r.product_id, r.alias_text, r.store_name, r.store_product_code,
       r.cnpj ?? null, r.match_count ?? 0, r.last_matched_at ?? null]
    );
  }

  /**
   * v100 — TABELA DA VERDADE: garante o alias (CNPJ, código) apontando para o
   * produto canônico. NÃO cria mais do que 1 linha por (cnpj, código) — índice
   * único (idempotente após v60), reaponta se a decisão manual pedir.
   * Mesmo (loja, código) legado é mantido para notas SEM CNPJ.
   */
  async ensureCnpjCodeAlias(product_id: string, cnpj: string | null | undefined, storeProductCode: string, storeName?: string | null, aliasText?: string | null): Promise<void> {
    // v31: código vazio NÃO vira alias
    if (!storeProductCode || !storeProductCode.trim()) return;
    const { genId } = require('../lib/id') as typeof import('../lib/id');
    const cnpjDigits = cnpj ? cnpj.replace(/\D/g, '') || null : null;
    if (cnpjDigits) {
      const existing = await this.findByCnpjCode(cnpjDigits, storeProductCode);
      if (!existing) {
        await this.insert({
          id: genId(), product_id,
          alias_text: aliasText ?? null,
          store_name: storeName ?? null,
          store_product_code: storeProductCode,
          cnpj: cnpjDigits,
        });
      } else if (existing.product_id !== product_id) {
        // decisão manual CORRIGE a tabela da verdade
        await this.db.runAsync('UPDATE product_aliases SET product_id = ? WHERE id = ?', [product_id, existing.id]);
      }
    } else if (storeName) {
      // nota SEM cnpj → cai no legado
      const existing = await this.findByStoreCode(storeName, storeProductCode);
      if (!existing) {
        await this.insert({
          id: genId(), product_id,
          alias_text: aliasText ?? null,
          store_name: storeName, store_product_code: storeProductCode, cnpj: null,
        });
      } else if (existing.product_id !== product_id) {
        await this.db.runAsync('UPDATE product_aliases SET product_id = ? WHERE id = ?', [product_id, existing.id]);
      }
    }
  }

  /** Lista todos os códigos amarrados em um produto (para a tela do Catálogo). */
  async listForProduct(productId: string): Promise<ProductAliasRow[]> {
    return this.db.getAllAsync<ProductAliasRow>(
      `SELECT * FROM product_aliases WHERE product_id = ? ORDER BY match_count DESC, cnpj, store_name`,
      [productId]
    );
  }

  /** Lista os vínculos de um produto com o EAN de cada um (para a tela do
   *  produto no Catálogo). O EAN vem do item da NF que criou o vínculo —
   *  o alias em si não guarda EAN, só loja, código e nome na nota. E nem
   *  sempre o alias tem o nome e a loja: alguns caminhos de vínculo gravam
   *  alias_text e store_name como nulo (ex.: criar produto a partir do item,
   *  vincular em lote) — por isso a descrição e a loja vêm também do item
   *  da NF e do documento, que são a fonte da verdade. */
  async listForProductWithEan(productId: string): Promise<(ProductAliasRow & { ean: string | null; nfDescription: string | null; nfStoreName: string | null; nfUnit: string | null })[]> {
    const aliases = await this.listForProduct(productId);
    if (aliases.length === 0) return [];
    // Itens da NF ligados ao produto, numa só consulta (sem filtrar por EAN,
    // para trazer também a descrição e a loja dos itens sem EAN).
    const rows = await this.db.getAllAsync<{ store_product_code: string | null; cnpj: string | null; store_name: string | null; ean_extracted: string | null; description: string | null; unit_original: string | null }>(
      `SELECT ni.store_product_code, nd.cnpj, nd.store_name, ni.ean_extracted, ni.description, ni.unit_original
         FROM nfce_items ni
         JOIN nfce_documents nd ON ni.access_key = nd.access_key
        WHERE ni.product_id = ?
        ORDER BY nd.issued_at DESC`,
      [productId]
    );
    const digits = (v: string | null | undefined): string | null => {
      const d = (v ?? '').replace(/\D/g, '');
      return d || null;
    };
    return aliases.map((a) => {
      const hit = rows.find((r) => {
        if (r.store_product_code !== a.store_product_code) return false;
        if (a.cnpj) return digits(r.cnpj) === digits(a.cnpj);
        if (a.store_name) return (r.store_name ?? null) === (a.store_name ?? null);
        return true; // sem cnpj e sem loja: o código basta (a consulta já é só deste produto)
      });
      return {
        ...a,
        ean: hit?.ean_extracted ?? null,
        nfDescription: hit?.description ?? null,
        nfStoreName: hit?.store_name ?? null,
        nfUnit: hit?.unit_original ?? null,
      };
    });
  }
}
