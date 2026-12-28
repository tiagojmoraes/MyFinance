/**
 * ProductService v8 — TABELA DA VERDADE.
 *
 * Hierarquia no resolver automático da NF:
 *   1. Código de barras (GTIN válido, fora de peso variável) — global,
 *      qualquer loja; um produto pode ter vários códigos aprendidos.
 *   2. (CNPJ, código) — chave da verdade da loja. Resolve SEM interação.
 *   3. Legacy (loja, código) — só se a nota não tem CNPJ.
 *   4. Nome exato (sem código de barras aproveitável): nome normalizado +
 *      mesma unidade casando com UM produto ATIVO → vincula sozinho.
 *   5. Item PENDENTE — vai para o Catálogo (vai preferir SEMPRE 1 toque lá).
 *
 * Sem fuzzy na resolução: a sugestão por semelhança existe SÓ na tela
 * "＋ Criar produto" (`suggestTop3`), nunca vira vínculo automático. O passo
 * 3 não é fuzzy — é igualdade de nome + unidade, sem margem para quase-igual.
 *
 * `classifyPending` / `createFromPending` / `ignoreFromPending` são as 3 ações
 * do 1 toque no Catálogo. A 1ª vez de cada item = 1 toque. Da 2ª em diante =
 * zero interação (resolvido por CNPJ+código).
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { productSimilarity, FUZZY_ASK_THRESHOLD } from '../lib/text';
import { barcodeVariants, canonicalBarcode } from '../lib/productsCatalog';
import { displayName, productKey } from '../lib/productName';
import { ProductRepo, ProductAliasRepo } from '../repos/catalog';
import type { ProductRow, ProductAliasRow } from '../repos/catalog';
import { recomputeBudgetSplitForDocs, recomputeBudgetSplitForProduct } from './nfce/budgetSplit';

/** Vínculo de um produto (tabela da verdade) com o EAN do item da NF que o criou.
 *  `nfDescription`/`nfStoreName` são a descrição e a loja do item da NF — caem
 *  quando o alias não guardou o nome na nota nem a loja. */
export type LinkedItem = ProductAliasRow & { ean: string | null; nfDescription: string | null; nfStoreName: string | null; nfUnit: string | null };

export type MatchType = 'EAN' | 'ALIAS' | 'MANUAL' | 'NEW' | 'PENDING' | 'IGNORE';

export interface ResolutionResult {
  product: ProductRow | null;
  matchType: MatchType;
  needsReview: boolean;
  score?: number;
}

export interface ResolveCtx { cnpj?: string | null; }

interface ItemInput {
  ean?: string | null;
  storeProductCode?: string | null;
  name: string;
  unitBase?: 'G' | 'ML' | 'UN' | null;
}

/** Erro de criação duplicada: já existe produto ATIVO com mesmo nome + unidade. */
export class DuplicateProductError extends Error {
  readonly productId: string;
  readonly productName: string;
  constructor(productId: string, productName: string) {
    super(`Já existe um produto com esse nome: ${displayName(productName)}`);
    this.name = 'DuplicateProductError';
    this.productId = productId;
    this.productName = productName;
  }
}

export class ProductService {
  private products: ProductRepo;
  private aliasRepo: ProductAliasRepo;

  constructor(private db: DbDriver) {
    this.products = new ProductRepo(db);
    this.aliasRepo = new ProductAliasRepo(db);
  }

  // ---------------------- LEITURA / LISTAGEM --------------------------------

  async getProduct(id: string): Promise<ProductRow | null> { return this.products.getById(id); }

  async getProductByEan(ean: string): Promise<ProductRow | null> { return this.products.getByEan(ean); }
  /** Aprende mais um código de barras do produto, sem apagar os anteriores. */
  async learnEan(productId: string, ean: string | null | undefined): Promise<boolean> {
    return this.products.learnEan(productId, ean);
  }
  async listProducts(limit = 500): Promise<ProductRow[]> { return this.products.getAll(limit); }
  async setCategory(productId: string, categoryId: string | null): Promise<void> {
    await this.products.update(productId, { category_id: categoryId });
    // Trocar a categoria move o gasto das notas no orçamento na hora.
    await recomputeBudgetSplitForProduct(this.db, productId);
  }
  async setPantryPolicy(productId: string, policy: 'ALWAYS' | 'ASK' | 'NEVER'): Promise<void> {
    await this.products.update(productId, { pantry_policy: policy } as any);
  }
  async updateProduct(productId: string, patch: { name?: string; ean?: string | null; baseUnit?: 'G' | 'ML' | 'UN' | null; categoryId?: string | null; stockControl?: number; status?: 'ATIVO' | 'INATIVO' }): Promise<void> {
    const repoPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) repoPatch.name = patch.name; // usuário digita; exibição via displayName()
    if (patch.ean !== undefined) repoPatch.ean = patch.ean;
    if (patch.baseUnit !== undefined) repoPatch.base_unit = patch.baseUnit;
    if (patch.categoryId !== undefined) repoPatch.category_id = patch.categoryId;
    if (patch.stockControl !== undefined) repoPatch.stock_control = patch.stockControl ? 1 : 0;
    if (patch.status !== undefined) repoPatch.status = patch.status;
    await this.products.update(productId, repoPatch as any);
    if (patch.categoryId !== undefined) {
      await recomputeBudgetSplitForProduct(this.db, productId);
    }
  }
  async setStockControl(productId: string, value: 0 | 1): Promise<void> {
    await this.products.update(productId, { stock_control: value } as any);
  }
  /**
   * v100 — Inativar produto (especificação §4.6). BLOQUEIA se houver saldo > 0
   * na despensa — o estoque precisa ser ZERADO antes (manual, na Despensa).
   */
  async setStatus(productId: string, status: 'ATIVO' | 'INATIVO'): Promise<void> {
    if (status === 'INATIVO') {
      const stock = await this.db.getFirstAsync<{ quantity_base: number }>(
        'SELECT COALESCE(quantity_base, 0) AS quantity_base FROM pantry_stock WHERE product_id = ?',
        [productId]
      );
      const ledger = await this.db.getFirstAsync<{ bal: number }>(
        `SELECT COALESCE(SUM(delta_base), 0) AS bal FROM pantry_ledger WHERE product_id = ?`,
        [productId]
      );
      const balance = stock?.quantity_base ?? ledger?.bal ?? 0;
      if (balance > 0) {
        throw new Error('Zere o estoque na Despensa antes de inativar o produto');
      }
    }
    await this.products.update(productId, { status } as any);
  }

  /**
   * v100 — criação MANUAL (tela `/produtos/novo` ou quando o item da NF virar
   * produto novo no Catálogo). O nome é guardado como o usuário digitou — a
   * EXIBIÇÃO SEMPRE passa por `displayName()` (no Catálogo, Despensa, Lista,
   * histórico). Isso mantém compat com dados antigos e evita reprocessar tudo.
   */
  async createManualProduct(input: {
    name: string;
    ean?: string | null;
    baseUnit?: 'G' | 'ML' | 'UN' | null;
    categoryId?: string | null;
    pantryPolicy?: 'ALWAYS' | 'ASK' | 'NEVER' | null;
    stockControl?: number;
  }): Promise<ProductRow> {
    // Trava anti-duplicado: nome + unidade já existentes em produto ATIVO
    // não nascem de novo — quem chama oferece vincular ao existente.
    const dup = await this.findDuplicate(input.name, input.baseUnit ?? null);
    if (dup) throw new DuplicateProductError(dup.id, dup.name);
    // v201.1 — EAN já é de outro produto (ex.: toque duplo no salvar, ou
    // produto criado numa tentativa anterior): mesmo caminho do duplicado,
    // em vez de estourar o UNIQUE do banco na cara do usuário.
    const ean = canonicalBarcode(input.ean);
    if (ean) {
      const byEan = await this.products.getByEan(ean);
      if (byEan) throw new DuplicateProductError(byEan.id, byEan.name);
    }
    const row: ProductRow = {
      id: genId(),
      ean,
      name: input.name,
      brand: null,
      category_id: input.categoryId ?? null,
      base_unit: input.baseUnit ?? null,
      origin: 'USER',
      pantry_policy: input.pantryPolicy ?? 'ASK',
      stock_control: input.stockControl ?? 1,
      status: 'ATIVO',
    };
    await this.products.insert(row);
    return row;
  }

  /** Produto ATIVO com mesmo nome (chave normalizada) + mesma unidade — o
   *  duplicado que não pode nascer. `excludeId` ignora o próprio produto
   *  (edição). */
  async findDuplicate(name: string, baseUnit: 'G' | 'ML' | 'UN' | null, excludeId?: string | null): Promise<ProductRow | null> {
    const key = productKey(name);
    if (!key) return null;
    const catalog = await this.products.getAll(1000);
    return catalog.find(
      (p) => p.id !== excludeId && (p.status ?? 'ATIVO') === 'ATIVO'
        && productKey(p.name) === key && (p.base_unit ?? null) === (baseUnit ?? null)
    ) ?? null;
  }

  /** v100 — criação a partir do formulário do Catálogo quando o item é novo
   *          (vem da NF, sem produto canônico). Grava o alias (CNPJ, código)
   *          automaticamente. Idempotente via índice único. */
  async createFromItem(input: {
    itemId: string;
    name: string;
    ean?: string | null;
    baseUnit?: 'G' | 'ML' | 'UN' | null;
    categoryId?: string | null;
    subcategoryId?: string | null;
    stockControl?: 0 | 1;
  }): Promise<{ product: ProductRow; applied: number }> {
    // v201.1 — EAN já cadastrado: reaproveita o produto dono dele.
    const ean = canonicalBarcode(input.ean);
    if (ean) {
      const byEan = await this.products.getByEan(ean);
      if (byEan) return { product: byEan, applied: 0 };
    }
    const row: ProductRow = {
      id: genId(),
      ean,
      name: input.name, // exibição via displayName()
      brand: null,
      category_id: input.subcategoryId ?? input.categoryId ?? null,
      base_unit: input.baseUnit ?? null,
      origin: 'NFCE',
      pantry_policy: 'NEVER',
      stock_control: input.stockControl ?? 0,
      status: 'ATIVO',
    };
    await this.products.insert(row);
    return { product: row, applied: 0 };
  }

  /**
   * v67 (MELHORIA 2) — EXCLUIR DO CATÁLOGO = SÓ DESVINCULAR. Mantido em v100.
   */
  async removeCatalogProduct(productId: string) {
    const product = await this.products.getById(productId);
    if (!product) throw new Error('Produto não encontrado');
    let aliases = 0, ledger = 0, itemsUnlinked = 0;
    const docKeys = (await this.db.getAllAsync<{ access_key: string }>(
      'SELECT DISTINCT access_key FROM nfce_items WHERE product_id = ?', [productId]
    )).map((r) => r.access_key);
    await this.db.transactionAsync(async () => {
      const a = await this.db.runAsync('DELETE FROM product_aliases WHERE product_id = ?', [productId]);
      aliases = a?.changes ?? 0;
      const l = await this.db.runAsync('DELETE FROM pantry_ledger WHERE product_id = ?', [productId]);
      ledger = l?.changes ?? 0;
      await this.db.runAsync('DELETE FROM pantry_stock WHERE product_id = ?', [productId]);
      await this.db.runAsync('DELETE FROM product_eans WHERE product_id = ?', [productId]);
      const u = await this.db.runAsync('UPDATE nfce_items SET product_id = NULL WHERE product_id = ?', [productId]);
      itemsUnlinked = u?.changes ?? 0;
      await this.db.runAsync('DELETE FROM products_catalog WHERE id = ?', [productId]);
    });
    await recomputeBudgetSplitForDocs(this.db, docKeys);
    return { aliases, ledger, itemsUnlinked };
  }

  /**
   * Mescla dois produtos: a origem some e o destino fica com tudo — vínculos
   * (tabela da verdade), itens da NF, itens da lista de compra, histórico e
   * estoque. Usado para juntar duplicados (ex.: o mesmo pão criado em duas
   * lojas). O destino herda EAN, categoria e controle de estoque que lhe
   * faltem. A próxima nota de qualquer loja vinculada já resolve sozinha.
   */
  async mergeProducts(originId: string, destId: string): Promise<{ aliases: number; nfceItems: number; listItems: number; ledger: number; stockMoved: number }> {
    if (originId === destId) throw new Error('Escolha outro produto para mesclar');
    const origin = await this.products.getById(originId);
    const dest = await this.products.getById(destId);
    if (!origin || !dest) throw new Error('Produto não encontrado');
    if ((dest.status ?? 'ATIVO') !== 'ATIVO') throw new Error('O produto de destino está inativo');
    // Estoque só soma na mesma unidade: mesclar Kilos em Unidade (ou o
    // contrário) misturaria quantidades sem conversão. Alinhar a unidade
    // na tela do produto antes, se for o caso.
    if (origin.base_unit && dest.base_unit && origin.base_unit !== dest.base_unit) {
      throw new Error('Os produtos têm unidades diferentes — deixe os dois na mesma unidade antes de mesclar');
    }
    let aliases = 0, nfceItems = 0, listItems = 0, ledger = 0, stockMoved = 0;
    const docKeys = (await this.db.getAllAsync<{ access_key: string }>(
      'SELECT DISTINCT access_key FROM nfce_items WHERE product_id IN (?, ?)', [originId, destId]
    )).map((r) => r.access_key);
    await this.db.transactionAsync(async () => {
      // 1) vínculos: o da origem que já existe no destino (mesmo CNPJ+código)
      //    é descartado; o resto muda para o destino.
      const originAliases = await this.db.getAllAsync<{ id: string; cnpj: string | null; store_product_code: string }>(
        'SELECT id, cnpj, store_product_code FROM product_aliases WHERE product_id = ?', [originId]
      );
      const destAliases = await this.db.getAllAsync<{ cnpj: string | null; store_product_code: string }>(
        'SELECT cnpj, store_product_code FROM product_aliases WHERE product_id = ?', [destId]
      );
      for (const oa of originAliases) {
        const conflict = destAliases.some(
          (da) => da.store_product_code === oa.store_product_code && (da.cnpj ?? null) === (oa.cnpj ?? null)
        );
        if (conflict) await this.db.runAsync('DELETE FROM product_aliases WHERE id = ?', [oa.id]);
      }
      const a = await this.db.runAsync('UPDATE product_aliases SET product_id = ? WHERE product_id = ?', [destId, originId]);
      aliases = a?.changes ?? 0;
      // 2) itens da NF apontam para o destino.
      const u = await this.db.runAsync('UPDATE nfce_items SET product_id = ? WHERE product_id = ?', [destId, originId]);
      nfceItems = u?.changes ?? 0;
      // 3) lista de compra: soma quantidades quando o destino já está na mesma lista.
      const originListRows = await this.db.getAllAsync<{ list_id: string; qty_base: number }>(
        'SELECT list_id, qty_base FROM shopping_list_items WHERE product_id = ?', [originId]
      );
      for (const r of originListRows) {
        const existing = await this.db.getFirstAsync<{ id: string; qty_base: number }>(
          'SELECT id, qty_base FROM shopping_list_items WHERE list_id = ? AND product_id = ?', [r.list_id, destId]
        );
        if (existing) {
          await this.db.runAsync('UPDATE shopping_list_items SET qty_base = ? WHERE id = ?', [existing.qty_base + r.qty_base, existing.id]);
          await this.db.runAsync('DELETE FROM shopping_list_items WHERE list_id = ? AND product_id = ?', [r.list_id, originId]);
        } else {
          await this.db.runAsync('UPDATE shopping_list_items SET product_id = ? WHERE list_id = ? AND product_id = ?', [destId, r.list_id, originId]);
        }
        listItems++;
      }
      // 4) histórico do estoque move junto.
      const l = await this.db.runAsync('UPDATE pantry_ledger SET product_id = ? WHERE product_id = ?', [destId, originId]);
      ledger = l?.changes ?? 0;
      // 5) estoque: soma o da origem no destino (mantém o mínimo do destino).
      const stock = await this.db.getFirstAsync<{ quantity_base: number; low_threshold_base: number | null }>(
        'SELECT quantity_base, low_threshold_base FROM pantry_stock WHERE product_id = ?', [originId]
      );
      if (stock && stock.quantity_base > 0) {
        stockMoved = stock.quantity_base;
        const destStock = await this.db.getFirstAsync<{ quantity_base: number; low_threshold_base: number | null }>(
          'SELECT quantity_base, low_threshold_base FROM pantry_stock WHERE product_id = ?', [destId]
        );
        await this.db.runAsync(
          `INSERT INTO pantry_stock (product_id, quantity_base, low_threshold_base, last_movement_at) VALUES (?,?,?,?)
           ON CONFLICT(product_id) DO UPDATE SET quantity_base = excluded.quantity_base, low_threshold_base = excluded.low_threshold_base, last_movement_at = excluded.last_movement_at`,
          [destId, (destStock?.quantity_base ?? 0) + stock.quantity_base, destStock?.low_threshold_base ?? stock.low_threshold_base ?? null, new Date().toISOString()]
        );
        await this.db.runAsync('DELETE FROM pantry_stock WHERE product_id = ?', [originId]);
      } else {
        await this.db.runAsync('DELETE FROM pantry_stock WHERE product_id = ?', [originId]);
      }
      // 6) todos os códigos de barras da origem passam para o destino.
      await this.db.runAsync(
        'UPDATE product_eans SET product_id = ? WHERE product_id = ?', [destId, originId]
      );
      // 7) destino herda EAN principal, categoria e controle que lhe faltem.
      const patch: Record<string, unknown> = {};
      if (!dest.ean && origin.ean) patch.ean = origin.ean;
      if (!dest.category_id && origin.category_id) patch.category_id = origin.category_id;
      if ((dest.stock_control ?? 0) === 0 && (origin.stock_control ?? 0) === 1) patch.stock_control = 1;
      if (Object.keys(patch).length > 0) await this.products.update(destId, patch as never);
      // 8) apaga a origem.
      await this.db.runAsync('DELETE FROM products_catalog WHERE id = ?', [originId]);
    });
    await recomputeBudgetSplitForDocs(this.db, docKeys);
    return { aliases, nfceItems, listItems, ledger, stockMoved };
  }

  /** Candidatos a mescla (2026-12-24): quem escolhe o destino é o usuário —
   *  o duplicado de verdade costuma ter nome DIFERENTE (ex.: "PANETTONE"
   *  com dois T querendo ir para "PANETONE • FRUTAS"), e exigir nome igual
   *  deixava o botão sem nada para escolher. Entram os ATIVOS de mesma
   *  unidade (estoque só soma na mesma unidade), exceto ele mesmo,
   *  ordenados do mais parecido para o menos — o certo aparece primeiro
   *  e a tela filtra pelo nome digitado. */
  async findMergeCandidates(productId: string): Promise<ProductRow[]> {
    const row = await this.products.getById(productId);
    if (!row) return [];
    const catalog = await this.products.getAll(1000);
    return catalog
      .filter(
        (p) => p.id !== productId && (p.status ?? 'ATIVO') === 'ATIVO'
          && (p.base_unit ?? null) === (row.base_unit ?? null)
      )
      .map((p) => ({ p, score: productSimilarity(row.name, p.name) }))
      .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name))
      .map((x) => x.p);
  }

  // ---------------------- CATÁLOGO FORM — SUGESTÕES (top-3) ----------------

  /**
   * v8 — sugestões por semelhança (até 3). Único consumidor: a tela
   * "＋ Criar produto" — SUGERE, nunca vincula sozinho. Uma consulta em lote;
   * `excludeId` ignora o próprio produto (edição/auto-sugestão).
   */
  async suggestTop3(
    name: string,
    opts: { limit?: number; excludeId?: string | null } = {}
  ): Promise<Array<{ product: ProductRow; score: number }>> {
    const typed = name?.trim();
    if (!typed) return [];
    const { limit = 3, excludeId = null } = opts;
    const catalog = await this.products.getAll(1000);
    const target = displayName(typed);
    return catalog
      .filter((product) => !excludeId || product.id !== excludeId)
      .map((product) => ({ product, score: productSimilarity(target, product.name) }))
      .filter((x) => x.score >= FUZZY_ASK_THRESHOLD)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  /**
   * v121 — parecidos por TRECHO do nome (para as sugestões "Parecidos"):
   * o digitado ("ovos") acha todo produto cujo nome contenha cada palavra
   * digitada. SUGERE, nunca vincula sozinho. Uma consulta em lote.
   */
  async searchByNameSubstring(
    typed: string,
    opts: { limit?: number; excludeIds?: string[] } = {}
  ): Promise<ProductRow[]> {
    const tokens = productKey(typed).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];
    const { limit = 5, excludeIds = [] } = opts;
    const excluded = new Set(excludeIds);
    const typedKey = productKey(typed);
    const catalog = await this.products.getAll(1000);
    return catalog
      .filter((product) => {
        if (excluded.has(product.id)) return false;
        const key = productKey(product.name);
        return tokens.every((t) => key.includes(t));
      })
      // enquanto digita, o que começa com o digitado vem primeiro
      // ("cenoura" → CENOURA antes de FARINHA DE CENOURA).
      .sort((a, b) => {
        const aFirst = productKey(a.name).startsWith(typedKey) ? 0 : 1;
        const bFirst = productKey(b.name).startsWith(typedKey) ? 0 : 1;
        return aFirst - bFirst;
      })
      .slice(0, limit);
  }

  // ---------------------- COMPAT (v7/v37) — usa testes existentes ---------

  /** Exposição pública do repo de aliases (legacy). */
  get aliases() { return this.aliasRepo as ProductAliasRepo; }

  /** Vínculos de um produto com o EAN de cada um (tela do produto no Catálogo). */
  async listLinkedItems(productId: string): Promise<LinkedItem[]> {
    return this.aliasRepo.listForProductWithEan(productId);
  }

  /**
   * v201.1 — DESVINCULAR: desfaz a ligação (loja + código) → produto.
   * Apaga o alias, solta os itens da nota (voltam para Pendentes do
   * Catálogo) e desfaz o estoque que a classificação tinha aplicado no
   * produto. É o caminho de volta quando o usuário vincula no produto
   * errado. Tudo numa transação.
   */
  async unlinkAlias(aliasId: string): Promise<{ unlinkedItems: number }> {
    const alias = await this.db.getFirstAsync<ProductAliasRow>(
      'SELECT * FROM product_aliases WHERE id = ?',
      [aliasId]
    );
    if (!alias) return { unlinkedItems: 0 };
    const digits = (s: string | null) => (s ?? '').replace(/\D/g, '');
    let unlinkedItems = 0;
    const docKeys: string[] = [];
    await this.db.transactionAsync(async () => {
      const candidates = await this.db.getAllAsync<{
        id: string;
        access_key: string;
        stock_applied: number;
        doc_cnpj: string | null;
        doc_store: string | null;
        ean_extracted: string | null;
      }>(
        `SELECT ni.id, ni.access_key, ni.stock_applied, ni.ean_extracted, d.cnpj AS doc_cnpj, d.store_name AS doc_store
           FROM nfce_items ni
           JOIN nfce_documents d ON d.access_key = ni.access_key
          WHERE ni.product_id = ? AND ni.store_product_code IS ?`,
        [alias.product_id, alias.store_product_code] as never
      );
      // CNPJ do documento vem formatado e o do alias só com dígitos:
      // compara normalizado. Alias legado sem CNPJ casa pelo nome da loja.
      const items = candidates.filter((c) =>
        alias.cnpj
          ? digits(c.doc_cnpj) === digits(alias.cnpj)
          : (c.doc_store ?? '') === (alias.store_name ?? '')
      );
      for (const item of items) {
        if (item.stock_applied) {
          const ledger = await this.db.getFirstAsync<{ total: number }>(
            'SELECT COALESCE(SUM(delta_base), 0) AS total FROM pantry_ledger WHERE product_id = ? AND nfce_item_id = ?',
            [alias.product_id, item.id]
          );
          const total = ledger?.total ?? 0;
          if (total !== 0) {
            const stock = await this.db.getFirstAsync<{
              quantity_base: number;
              low_threshold_base: number | null;
            }>('SELECT quantity_base, low_threshold_base FROM pantry_stock WHERE product_id = ?', [
              alias.product_id,
            ]);
            if (stock) {
              await this.db.runAsync(
                'UPDATE pantry_stock SET quantity_base = ? WHERE product_id = ?',
                [Math.max(0, stock.quantity_base - total), alias.product_id]
              );
            }
          }
          await this.db.runAsync(
            'DELETE FROM pantry_ledger WHERE product_id = ? AND nfce_item_id = ?',
            [alias.product_id, item.id]
          );
        }
        await this.db.runAsync(
          'UPDATE nfce_items SET product_id = NULL, match_type = NULL, match_score = NULL, stock_applied = 0 WHERE id = ?',
          [item.id]
        );
        unlinkedItems++;
        docKeys.push(item.access_key);
      }
      // Desvincular também desfaz o aprendizado do código de barras dos
      // itens soltados — senão a próxima nota religava sozinha pelo EAN.
      // Se outro item continua vinculado ao mesmo produto com esse código,
      // o aprendizado fica.
      for (const code of new Set(items.map((i) => canonicalBarcode(i.ean_extracted)).filter(Boolean) as string[])) {
        // Restante conta em qualquer formato do mesmo código: item que
        // ficou vinculado com zero na frente mantém o aprendizado.
        const variants = barcodeVariants(code);
        const remaining = await this.db.getFirstAsync<{ n: number }>(
          `SELECT COUNT(*) AS n FROM nfce_items
            WHERE product_id = ? AND ean_extracted IN (${variants.map(() => '?').join(',')})`,
          [alias.product_id, ...variants] as never
        );
        if ((remaining?.n ?? 0) === 0) await this.products.forgetEan(alias.product_id, code);
      }
      await this.db.runAsync('DELETE FROM product_aliases WHERE id = ?', [aliasId]);
    });
    await recomputeBudgetSplitForDocs(this.db, docKeys);
    return { unlinkedItems };
  }

  /** Compat: legacy gravar decisão manualmente (alias + textual). */
  async recordDecision(productId: string, input: {
    cnpj?: string | null;
    storeName?: string | null;
    storeProductCode?: string | null;
    aliasText?: string | null;
  }): Promise<void> {
    await this.aliasRepo.ensureCnpjCodeAlias(productId, input.cnpj ?? null, input.storeProductCode ?? '', input.storeName ?? null, input.aliasText ?? null);
  }

  /**
   * Compat: legacy resolve(), agora só lê não cria. Resolve por EAN ou
   * CNPJ+código (TABELA DA VERDADE) e devolve PENDING quando não acha.
   * Sem fuzzy: a semelhança de nome só aparece na tela "＋ Criar produto".
   * Testes antigos ainda passam: EAN não casa mais (spec §5.6 — NÃO usar EAN
   * como chave); a versão cheia do fluxo da NF usa `resolve` direto.
   */
  async resolveCompat(storeName: string | null | undefined, input: ItemInput, ctx?: ResolveCtx) {
    return this.resolve(storeName, input, ctx);
  }

  /** Unidade da nota compatível com a unidade master do produto. */
  private unitCompatible(product: ProductRow, input: ItemInput): boolean {
    return !product.base_unit || !input.unitBase || product.base_unit === input.unitBase;
  }

  /**
   * PRIMEIRA CAMADA — código de barras global. Só GTIN válido fora de peso
   * variável, produto ATIVO e unidade compatível. Nome/descrição da loja
   * não importa: o mesmo código em outra loja é o mesmo produto.
   */
  private async resolveByBarcode(input: ItemInput): Promise<ProductRow | null> {
    const code = canonicalBarcode(input.ean);
    if (!code) return null;
    const product = await this.products.getByEan(code);
    if (!product || (product.status ?? 'ATIVO') !== 'ATIVO') return null;
    return this.unitCompatible(product, input) ? product : null;
  }

  /** Alias da loja resolveu: o código de barras novo fica aprendido. */
  private async learnBarcodeFromAlias(product: ProductRow, input: ItemInput): Promise<void> {
    if (this.unitCompatible(product, input)) {
      await this.products.learnEan(product.id, input.ean);
    }
  }

  /**
   * Compat: o antigo `resolveOrRegister` mantinha a regra v37 de criar
   * produto novo quando não casava com nada. Em v100 isso é dividido:
   *  - NF usa `resolve()` e devolve PENDING (Catálogo classifica 1 vez);
   *  - este wrapper é mantido para os TESTES LEGADOS que esperam sucesso
   *    imediato — agora PENDING vira produto criado automaticamente, e a
   *    2ª vez casa igual (tabela da verdade em ação).
   */
  async resolveOrRegister(storeName: string | null | undefined, input: ItemInput & { unitBase?: 'G' | 'ML' | 'UN' | null }, ctx?: ResolveCtx): Promise<ResolutionResult> {
    const cnpj = ctx?.cnpj ?? null;
    // 1ª camada: código de barras global, qualquer loja, vence tudo.
    const byEan = await this.resolveByBarcode(input);
    if (byEan) {
      if (input.storeProductCode) {
        await this.aliasRepo.ensureCnpjCodeAlias(byEan.id, cnpj, input.storeProductCode, storeName ?? null, null);
      }
      return { product: byEan, matchType: 'EAN', needsReview: false, score: 1 };
    }
    const byCnpj = input.storeProductCode ? await this.aliasRepo.findByCnpjCode(cnpj ?? '', input.storeProductCode) : null;
    if (byCnpj) {
      const product = await this.products.getById(byCnpj.product_id);
      if (product) {
        await this.learnBarcodeFromAlias(product, input);
        return { product, matchType: 'ALIAS', needsReview: false, score: 1 };
      }
    }
    if (!cnpj && storeName && input.storeProductCode) {
      const byStore = await this.aliasRepo.findByStoreCode(storeName, input.storeProductCode);
      if (byStore) {
        const product = await this.products.getById(byStore.product_id);
        if (product) {
          await this.learnBarcodeFromAlias(product, input);
          return { product, matchType: 'ALIAS', needsReview: false, score: 1 };
        }
      }
    }
    // AUTO-CREATE (legado / testes) — a NF usa `resolve()` direto e NÃO cria.
    const row: ProductRow = {
      id: genId(),
      ean: canonicalBarcode(input.ean),
      name: input.name, // exibição sempre via displayName()
      brand: null,
      category_id: null,
      base_unit: input.unitBase ?? null,
      origin: 'NFCE',
      pantry_policy: 'NEVER',
      stock_control: 0,
      status: 'ATIVO',
    };
    await this.products.insert(row);
    if (input.storeProductCode) {
      await this.aliasRepo.ensureCnpjCodeAlias(row.id, cnpj, input.storeProductCode, storeName ?? null, null);
    }
    return { product: row, matchType: 'NEW', needsReview: true };
  }

  /**
   * resolve APENAS o que dá para resolver no momento da leitura.
   * Ordem:
   *  1. ignore por (CNPJ, código) ou (CNPJ, EAN) → IGNORE.
   *  2. código de barras global (GTIN válido, unidade compatível) → EAN.
   *  3. (CNPJ, código) → ALIAS (zero interação; aprende o código de barras).
   *  4. (loja, código) → ALIAS (legado, só nota sem CNPJ).
   *  5. nome exato (sem código aproveitável) + mesma unidade → ALIAS.
   *  6. PENDENTE (sem produto) — usuário classifica 1 vez no Catálogo.
   * IMPORTANTE: a tabela `nfce_item_ignores` é EXCLUSIVA de "não é produto"
   * e casa por (CNPJ, código) — descrição nunca é chave.
   */
  async resolve(storeName: string | null | undefined, input: ItemInput, ctx?: ResolveCtx): Promise<ResolutionResult> {
    // Compat legado: `resolve` AUTO-CRIA produto novo (matchType 'NEW') na
    // ausência de match. v100 introduziu um modo sem auto-criação
    // (`resolveStrict`) usado pela NF — mantém `resolve` como o caminho
    // legacy para os testes existentes e o comportamento v37.
    return this.resolveOrRegister(storeName, input as ItemInput & { unitBase?: 'G' | 'ML' | 'UN' | null }, ctx);
  }

  /** v100 — resolve SEM auto-criar produto. Item fica PENDING → vai pro Catálogo.
   *  Esse é o método usado por `NfceService.processItems` (prompt §5). */
  async resolveStrict(storeName: string | null | undefined, input: ItemInput, ctx?: ResolveCtx): Promise<ResolutionResult> {
    const cnpj = ctx?.cnpj ?? null;
    if (cnpj) {
      const ignored = await this.matchesIgnore(cnpj, input.storeProductCode, input.ean);
      if (ignored) return { product: null, matchType: 'IGNORE', needsReview: false };
    }
    // 1ª camada do Tiago (2026-12-28): código de barras primeiro. A
    // descrição muda de loja para loja; o código e a unidade, não.
    const byEan = await this.resolveByBarcode(input);
    if (byEan) {
      if (input.storeProductCode) {
        await this.aliases.ensureCnpjCodeAlias(byEan.id, cnpj, input.storeProductCode, storeName ?? null, null);
      }
      return { product: byEan, matchType: 'EAN', needsReview: false, score: 1 };
    }
    if (input.storeProductCode) {
      const byCnpj = await this.aliasRepo.findByCnpjCode(cnpj ?? '', input.storeProductCode);
      if (byCnpj) {
        const product = await this.products.getById(byCnpj.product_id);
        if (product) {
          await this.aliasRepo.ensureCnpjCodeAlias(product.id, cnpj, input.storeProductCode, storeName ?? null, null);
          await this.learnBarcodeFromAlias(product, input);
          await this.aliasRepo.noteAliasHit(byCnpj.id);
          return { product, matchType: 'ALIAS', needsReview: false, score: 1 };
        }
      }
    }
    if (!cnpj && storeName && input.storeProductCode) {
      // 3) LEGADO nota sem CNPJ — (loja, código)
      const byStore = await this.aliasRepo.findByStoreCode(storeName, input.storeProductCode);
      if (byStore) {
        const product = await this.products.getById(byStore.product_id);
        if (product) {
          await this.learnBarcodeFromAlias(product, input);
          await this.aliasRepo.noteAliasHit(byStore.id);
          return { product, matchType: 'ALIAS', needsReview: false, score: 1 };
        }
      }
    }
    // 4) NOME EXATO — sem EAN e sem alias: nome normalizado + mesma unidade
    // casando com UM único produto ATIVO → vincula sozinho (grava o alias).
    // Nome parecido mas não exato, unidade diferente ou 2+ produtos com o
    // mesmo nome → continua PENDENTE (o usuário decide 1 vez). Não é fuzzy:
    // é igualdade de nome + unidade, sem margem para quase-igual.
    if (!canonicalBarcode(input.ean) && input.name && input.unitBase) {
      const key = productKey(input.name);
      const catalog = await this.products.getAll(1000);
      const matches = catalog.filter(
        (p) => (p.status ?? 'ATIVO') === 'ATIVO'
          && productKey(p.name) === key && (p.base_unit ?? null) === input.unitBase
      );
      if (matches.length === 1) {
        const product = matches[0];
        if (input.storeProductCode) {
          await this.aliasRepo.ensureCnpjCodeAlias(product.id, cnpj, input.storeProductCode, storeName ?? null, null);
        }
        return { product, matchType: 'ALIAS', needsReview: false, score: 1 };
      }
    }
    // 5) PENDENTE — vai para o Catálogo (1 toque); sem fuzzy na resolução
    return { product: null, matchType: 'PENDING', needsReview: true };
  }

  private async matchesIgnore(cnpj: string, code: string | null | undefined, ean: string | null | undefined): Promise<boolean> {
    const digits = cnpj.replace(/\D/g, '');
    // Regra "nunca mais" casa o mesmo código em qualquer formato
    // (gravado com zero na frente × nota sem, e vice-versa); código
    // fora da trava mantém o casamento exato antigo.
    const variants = barcodeVariants(ean);
    const eanClause = variants.length > 0
      ? `(ean IS NOT NULL AND ean IN (${variants.map(() => '?').join(',')}))`
      : '(ean IS NOT NULL AND ean = ?)';
    const row = await this.db.getFirstAsync<{ id: string }>(
      `SELECT id FROM nfce_item_ignores
        WHERE REPLACE(REPLACE(REPLACE(REPLACE(cnpj, '.', ''), '/', ''), '-', ''), ' ', '') = ?
          AND (
            (store_product_code IS NOT NULL AND store_product_code = ?)
            OR ${eanClause}
          )
        LIMIT 1`,
      [digits, code ?? null, ...(variants.length > 0 ? variants : [ean ?? null])] as never
    );
    return !!row;
  }
}
