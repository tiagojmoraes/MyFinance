/** Vínculo e aplicação — ligar itens a produtos, estoque, orçamento e importação. */

import type { DbDriver } from '../../db/types';
import { genId } from '../../lib/id';
import { spDateOfIso, nowIso, noonUtcIsoOf } from '../../lib/dates';
import { nfceLog, nfceHtmlSummary, nfceStep, nfceMs, nfceBRL, nfceClip, NFCE_STEP } from '../../lib/nfcelog';
import { normalizeEan } from '../../lib/productsCatalog';
import {
  extractAccessKey,
  listConsultUrls,
  parseNfceHeader,
  parseNfceItems,
  convertToBaseUnit,
  isFirewallRejectionPage,
  looksLikeNfcePage,
  isValidEan,
  type NfceHeader,
} from '../../parsers/nfce';
import { nfceWebEngine, WEBENGINE_TIMEOUT_MS } from '../NfceWebEngine';
import { nfcePortao } from '../NfcePortao';
import { NfceDocumentRepo, NfceItemRepo } from '../../repos/misc';
import type { NfceDocumentRow, NfceItemRow } from '../../repos/misc';
import { TransactionRepo } from '../../repos/finance';
import type { TransactionRow } from '../../repos/finance';
import { ProductService } from '../ProductService';
import { PantryService } from '../PantryService';
import type { NfceContext } from './context';
import { hasPendingReview } from './queries';


export async function attachToTransaction(ctx: NfceContext, 
    accessKey: string,
    txId: string,
    options?: { storeCategoryId?: string | null; includeItemIds?: string[] | null } | string[] | null
  ): Promise<{ applied: number; split: Array<{ categoryId: string; cents: number }> }> {
    // Compat: callers antigos passam um array de IDs (3º arg) — normaliza aqui.
    const opts: { storeCategoryId?: string | null; includeItemIds?: string[] | null } | null =
      Array.isArray(options) ? { includeItemIds: options } : (options ?? null);
    const doc = await ctx.documents.getById(accessKey);
    if (!doc) throw new Error('Documento NFC-e não encontrado');
    if (doc.transaction_id && doc.transaction_id !== txId) {
      throw new Error('Esta nota já está anexada a outro lançamento — confira na tela NFC-e');
    }
    const applied = await ctx.pantryService.applyNfceItems(accessKey, opts?.includeItemIds ?? null);
    // Computa o split de orçamento do lançamento (snapshot).
    const split = await computeBudgetSplit(ctx, accessKey, txId, opts?.storeCategoryId ?? null);
    // Guarda a categoria por CNPJ (próxima NF do mesmo CNPJ já vem com ela).
    if (doc.cnpj && opts?.storeCategoryId) {
      await ctx.db.runAsync(
        `INSERT INTO nfce_store_categories (cnpj, category_id, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cnpj) DO UPDATE SET category_id = excluded.category_id, updated_at = excluded.updated_at`,
        [doc.cnpj, opts.storeCategoryId, nowIso()]
      );
    }
    // Grava o snapshot congelado na própria nota (BudgetService lê daqui).
    await ctx.db.runAsync(
      `UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?`,
      [JSON.stringify(split), accessKey]
    );
    const counts = await ctx.items.countByStatus(accessKey);
    const parseStatus =
      counts.error > 0 || counts.ignored > 0
        ? 'PARTIAL'
        : doc.parse_status === 'PENDING'
          ? 'HEADER_ONLY'
          : doc.parse_status;
    await ctx.documents.updateHeader(accessKey, {
      transaction_id: txId,
      parse_status: parseStatus,
      needs_review: await hasPendingReview(ctx, accessKey),
    });
    nfceStep(NFCE_STEP.RESULTADO, 'ok', `lançamento (${txId.slice(0, 8)}…) vinculado à nota · ${applied} item(ns) ao estoque · ${split.length} fatia(s) de orçamento`);
    return { applied, split };
    return { applied, split };
  }


  /** v100 — split por categoria do produto (com ou sem orçamento próprio —
   *  BudgetService já cobre a subárvore no pai). Sem query em loop: agrupa
   *  em memória. Itens sem produto ou sem categoria viram resíduo (categoria
   *  do lançamento; se nula, fora). Reescrito em cada classificação tardia. */
export async function computeBudgetSplit(ctx: NfceContext, accessKey: string, _txId: string, defaultCategoryId: string | null): Promise<Array<{ categoryId: string; cents: number }>> {
    const items = await ctx.db.getAllAsync<{ total_cents: number | null; product_id: string | null; category_id: string | null }>(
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
    // Líquido do item já fecha com o pago (ajuste global distribuído na
    // leitura); resíduo sem categoria vai para a categoria do lançamento.
    if (residual > 0 && defaultCategoryId) {
      split.set(defaultCategoryId, (split.get(defaultCategoryId) ?? 0) + residual);
    }
    return Array.from(split.entries()).map(([categoryId, cents]) => ({ categoryId, cents }));
  }


  /** Recalcula e grava budget_split_json após classificação tardia.
   *  Sem transaction_id a nota ainda não foi anexada - nada a fazer. */
export async function recomputeBudgetSplit(ctx: NfceContext, accessKey: string): Promise<void> {
    const doc = await ctx.documents.getById(accessKey);
    if (!doc?.transaction_id) return;
    const tx = await ctx.db.getFirstAsync<{ category_id: string | null }>(
      'SELECT category_id FROM transactions WHERE id = ?',
      [doc.transaction_id]
    );
    const split = await computeBudgetSplit(ctx, accessKey, doc.transaction_id, tx?.category_id ?? null);
    await ctx.db.runAsync(
      `UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?`,
      [JSON.stringify(split), accessKey]
    );
  }


  /** Confirmar o produto do item (É esse) e aplicar ao estoque. */
export async function confirmItemProduct(ctx: NfceContext, itemId: string): Promise<void> {
    const item = await ctx.items.getById(itemId);
    if (!item || !item.product_id) throw new Error('Item sem produto vinculado');
    const conversion = item.qty != null ? convertToBaseUnit(item.qty, item.unit_original) : null;
    if (!conversion) throw new Error('Unidade não conversível — ajuste manualmente na despensa');
    // v37: guarda de unidade — KG em produto UN não entra (dimensões diferentes)
    const product = await ctx.productService.getProduct(item.product_id);
    if (product?.base_unit && product.base_unit !== conversion.baseUnit) {
      throw new Error(
        `Unidade do item (${conversion.baseUnit}) difere da unidade do produto (${product.base_unit}) — registre manualmente na despensa`
      );
    }
    // v100: confirmar É ligar o controle do produto (se ainda não estiver)
    if (product && (product.stock_control ?? 0) !== 1) {
      await ctx.productService.setStockControl(item.product_id, 1);
    }
    // v101: confirmar pela revisão = decisão do usuário → vira USER (sai do AUTO-NFCE).
    // Sem isso o filtro de origem do PantryService bloqueia a aplicação de estoque
    // (regra "só após a definição do Catálogo").
    if (product && (product.origin ?? 'NFCE') !== 'USER') {
      await ctx.db.runAsync("UPDATE products_catalog SET origin = 'USER' WHERE id = ?", [item.product_id]);
    }
    // v37: confirmar É decidir — grava o código na tabela da verdade
    const doc = await ctx.documents.getById(item.access_key);
    if (item.store_product_code) {
      await ctx.productService.recordDecision(item.product_id, {
        cnpj: doc?.cnpj ?? null,
        storeName: doc?.store_name ?? null,
        storeProductCode: item.store_product_code,
      });
    }
    await learnEan(ctx, item.product_id, item.ean_extracted);
    await ctx.items.setMatch(itemId, 'MANUAL', item.match_score ?? null);
    await ctx.pantryService.applySingleNfceItem(item.access_key, itemId, item.product_id, conversion.deltaBase);
    await ctx.documents.updateHeader(item.access_key, { needs_review: await hasPendingReview(ctx, item.access_key) });
    // v101: classificação tardia - reescreve split de orçamento na categoria do produto
    await recomputeBudgetSplit(ctx, item.access_key);
  }


  /**
   * v89 — metade do learnAlias (productsCatalog) que faltava: ao confirmar um
   * vínculo, se o item trouxe EAN e o produto ainda não tem, grava o EAN no
   * produto — a próxima nota (de qualquer loja) casa por EAN sozinha.
   */
export async function learnEan(ctx: NfceContext, productId: string, eanRaw: string | null): Promise<void> {
    const ean = normalizeEan(eanRaw);
    // v124: só grava EAN de verdade (dígito verificador válido) — número que
    // é código da loja preso em item antigo não vira "código de barras".
    if (!ean || !isValidEan(ean)) return;
    // v201.1 — o EAN segue o item na decisão final: se ficou preso em outro
    // produto (vínculo provisório ao tocar num parecido), move para cá.
    // Produto alvo que já tem OUTRO EAN não é sobrescrito nem rouba o dele.
    const target = await ctx.db.getFirstAsync<{ ean: string | null }>(
      'SELECT ean FROM products_catalog WHERE id = ?', [productId]
    );
    if (target?.ean && target.ean !== ean) return;
    await ctx.db.runAsync(
      'UPDATE products_catalog SET ean = NULL WHERE ean = ? AND id <> ?',
      [ean, productId]
    );
    await ctx.db.runAsync(
      "UPDATE products_catalog SET ean = ? WHERE id = ? AND (ean IS NULL OR ean = '')",
      [ean, productId]
    );
  }


  /**
   * v37 — vincula manualmente um item a um produto (seletor da revisão) e
   * GRAVA A DECISÃO: alias (CNPJ, código) + textual — a próxima nota daquela
   * loja resolve sozinha no passo 2. Alias antigo errado é REAPONTADO.
   */
export async function linkItemToProduct(ctx: NfceContext, itemId: string, productId: string): Promise<void> {
    const item = await ctx.items.getById(itemId);
    if (!item) throw new Error('Item não encontrado');
    const doc = await ctx.documents.getById(item.access_key);
    // v101: vincular pela revisão = decisão do usuário → se o produto era AUTO-NFCE,
    // vira USER (a partir daí entra no estoque / Lista de Compra como qualquer MANUAL).
    const target = await ctx.productService.getProduct(productId);
    if (target && (target.origin ?? 'NFCE') !== 'USER') {
      await ctx.db.runAsync("UPDATE products_catalog SET origin = 'USER' WHERE id = ?", [productId]);
    }
    await ctx.productService.recordDecision(productId, {
      cnpj: doc?.cnpj ?? null,
      storeName: doc?.store_name ?? null,
      storeProductCode: item.store_product_code,
      aliasText: item.description,
    });
    await learnEan(ctx, productId, item.ean_extracted);
    await ctx.items.setProductId(itemId, productId);
    await ctx.items.setMatch(itemId, 'MANUAL', 1);
    await ctx.items.setStatus(itemId, 'PARSED');
    await ctx.documents.updateHeader(item.access_key, { needs_review: await hasPendingReview(ctx, item.access_key) });
    // v101: classificação tardia - reescreve split de orçamento na categoria do produto
    await recomputeBudgetSplit(ctx, item.access_key);
  }


  /** Ignora item (não entra em estoque). */
export async function ignoreItem(ctx: NfceContext, itemId: string): Promise<void> {
    await ctx.items.setStatus(itemId, 'IGNORED');
  }


  /**
   * v37 — cria produto a partir de um item não resolvido e vincula.
   * Aceita categoria/subitem (classificação da revisão) e GRAVA A DECISÃO
   * (alias CNPJ+código) — a próxima nota daquela loja resolve sozinha.
   */
export async function createProductFromItem(ctx: NfceContext, itemId: string, categoryId?: string | null, stockControl: 0 | 1 = 0): Promise<string> {
    const item = await ctx.items.getById(itemId);
    if (!item?.description) throw new Error('Item sem descrição');
    const conversion = item.qty != null ? convertToBaseUnit(item.qty, item.unit_original) : null;
    const product = await ctx.productService.createManualProduct({
      name: item.description,
      ean: item.ean_extracted,
      baseUnit: conversion?.baseUnit ?? 'UN',
      categoryId: categoryId ?? null,
      // v101: o decideImport passa o stockControl decidido pelo usuário;
      // origem SEMPRE 'USER' (a função createManualProduct grava USER).
      stockControl,
    });
    const doc = await ctx.documents.getById(item.access_key);
    await ctx.productService.recordDecision(product.id, {
      cnpj: doc?.cnpj ?? null,
      storeName: doc?.store_name ?? null,
      storeProductCode: item.store_product_code,
      aliasText: null, // o nome do produto JÁ é a descrição do item
    });
    await ctx.items.setProductId(itemId, product.id);
    await ctx.items.setMatch(itemId, 'MANUAL', 1);
    await ctx.documents.updateHeader(item.access_key, { needs_review: await hasPendingReview(ctx, item.access_key) });
    return product.id;
  }


  /** v37: classificar o produto do item em categoria/subitem (persistido). */
export async function setItemProductCategory(ctx: NfceContext, productId: string, categoryId: string | null): Promise<void> {
    await ctx.productService.setCategory(productId, categoryId);
  }


  /**
   * v98 — DECISÃO DO ITEM pelo assistente de 3 perguntas da tela de revisão:
   *  1. Vai para o catálogo de produtos? Sim → cria o produto do item
   *     (resolve a categoria na hora via `categoryId` opcional) e define a
   *     política de estoque conforme a resposta 2.
   *  2. Quer controle de estoque por este item? Sim → policy ALWAYS +
   *     aplica o estoque para este item. Não → policy NEVER + não aplica.
   *  1'. Não vai para o catálogo? → cai para a 3ª pergunta.
   *  3. Não entrar só nesta nota OU nunca mais? `onlyThisNote` = true sai
   *     em IGNORED só desta vez; `forever` (com `cnpj` + `descriptionNorm`
   *     aprendidos do item/doc) grava em `nfce_item_ignores` para as
   *     próximas notas desta loja pularem o item de cara.
   * Devolve o `status` final do item ('PARSED' | 'IGNORED') e, no caso
   * "nunca mais", a descrição normalizada usada como trava (para a
   * próxima nota a tela poder mostrar "X itens ignorados por você em
   * outras notas").
   */
export async function decideImport(ctx: NfceContext, 
    itemId: string,
    decision: {
      // caso 1 (catálogo + estoque)
      catalog: boolean;
      stockControl: boolean; // ignorado se catalog === false
      categoryId?: string | null;
      // caso 2 (só lembrar / nunca)
      neverAgain: boolean; // exige catalog === false
    }
  ): Promise<{ status: 'PARSED' | 'IGNORED'; descriptionNorm?: string }> {
    const item = await ctx.items.getById(itemId);
    if (!item) throw new Error('Item não encontrado');

    if (decision.catalog) {
      // 1) cria o produto a partir do item (já grava o alias cnpj+código).
      // v101: o stockControl vem do usuário — se ele ligou "Com controle" na
      // revisão, o produto nasce COM controle (1) e o estoque entra na hora;
      // se ele disse "Sem controle", nasce SEM (0) e vai só pra Lista de Compra.
      const productId = await createProductFromItem(ctx, itemId, decision.categoryId ?? null, decision.stockControl ? 1 : 0);
      // 2) define a política de estoque (sempre — para futuras NF da mesma loja).
      const policy = decision.stockControl ? 'ALWAYS' : 'NEVER';
      await ctx.productService.setPantryPolicy(productId, policy);
      if (policy === 'ALWAYS') {
        // Aplica o estoque deste item (já vinculado ao produto recém-criado).
        // `createProductFromItem` acima já grava nfce_items.product_id; o
        // `pantryService.applyNfceItems` lê essa coluna e faz a conversão de
        // unidade/dimensão como em qualquer item confiável.
        try {
          await ctx.pantryService.applyNfceItems(item.access_key, [itemId]);
        } catch {
          // best-effort — a coluna stock_applied marca o que entrou
        }
      }
      return { status: 'PARSED' };
    }

    // catalog === false
    if (decision.neverAgain) {
      const descNorm = (item.description ?? '').toLowerCase().trim();
      const doc = await ctx.documents.getById(item.access_key);
      await ctx.db.runAsync(
        `INSERT INTO nfce_item_ignores (id, cnpj, ean, store_product_code, description_norm, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          genId(),
          doc?.cnpj ?? null,
          item.ean_extracted,
          item.store_product_code,
          descNorm,
          nowIso(),
        ]
      );
      await ctx.items.setStatus(itemId, 'IGNORED');
      await ctx.documents.updateHeader(item.access_key, {
        needs_review: await hasPendingReview(ctx, item.access_key),
      });
      return { status: 'IGNORED', descriptionNorm: descNorm };
    }

    // "Só nesta nota" — ignora sem persistir
    await ctx.items.setStatus(itemId, 'IGNORED');
    await ctx.documents.updateHeader(item.access_key, {
      needs_review: await hasPendingReview(ctx, item.access_key),
    });
    return { status: 'IGNORED' };
  }


/** Soma (ou subtrai) uma quantidade no estoque de um produto, mantendo o
 *  mínimo e a data do último movimento. Sem linha de estoque e delta
 *  negativo, não há nada para tirar — não cria linha zerada. */
async function adjustPantryStock(ctx: NfceContext, productId: string, delta: number): Promise<void> {
  if (delta === 0) return;
  const row = await ctx.db.getFirstAsync<{ quantity_base: number; low_threshold_base: number | null }>(
    'SELECT quantity_base, low_threshold_base FROM pantry_stock WHERE product_id = ?', [productId]
  );
  if (!row && delta < 0) return;
  const next = Math.max(0, (row?.quantity_base ?? 0) + delta);
  await ctx.db.runAsync(
    `INSERT INTO pantry_stock (product_id, quantity_base, low_threshold_base, last_movement_at) VALUES (?,?,?,?)
     ON CONFLICT(product_id) DO UPDATE SET quantity_base = excluded.quantity_base, low_threshold_base = excluded.low_threshold_base, last_movement_at = excluded.last_movement_at`,
    [productId, next, row?.low_threshold_base ?? null, nowIso()]
  );
}

  /**
   * v100 — CLASSIFICAÇÃO EM LOTE (1 toque no Catálogo): pega TODOS os itens
   * pendentes com (cnpj, código) e vincula ao `productId`. Grava o alias
   * (chave da verdade), aplica estoque nos itens Com controle + dimensão ok,
   * e atualiza `needs_review` em cada nota afetada.
   */
export async function classifyPendingBatch(ctx: NfceContext, input: { cnpj: string | null; storeProductCode: string | null; productId: string; fromProductId?: string | null; learnEan?: boolean }): Promise<{ linked: number; applied: number }> {
    const product = await ctx.productService.getProduct(input.productId);
    if (!product) throw new Error('Produto não encontrado');
    // v101: 1 toque no Catálogo = DECISÃO do usuário. Se o produto alvo era
    // AUTO-NFCE (criado na leitura de uma NF anterior), vira USER antes de
    // aplicar estoque — alinhado com a regra "só após a definição do Catálogo".
    if ((product.origin ?? 'NFCE') !== 'USER') {
      await ctx.db.runAsync("UPDATE products_catalog SET origin = 'USER' WHERE id = ?", [input.productId]);
    }
    let linked = 0;
    let applied = 0;
    const affectedDocs = new Set<string>();
    await ctx.db.transactionAsync(async () => {
      // v7: casa EXATAMENTE o grupo tocado (CNPJ + código da loja). Antes o
      // `OR` pegava a loja inteira e 1 toque classificava TODOS os pendentes.
      // v122: `fromProductId` reaponta o lote que já estava vinculado a outro
      // produto (o usuário tocou num segundo parecido ou mudou o nome ao
      // salvar) — sem ele, só itens ainda sem produto entram no lote.
      const matched = await ctx.db.getAllAsync<{ id: string; access_key: string; qty: number | null; unit_original: string | null; ean_extracted: string | null }>(
        `SELECT ni.id, ni.access_key, ni.qty, ni.unit_original, ni.ean_extracted
           FROM nfce_items ni
           JOIN nfce_documents d ON d.access_key = ni.access_key
          WHERE ni.status = 'PARSED'
            AND (ni.product_id IS NULL OR ni.product_id IS ?)
            AND d.cnpj IS ? AND ni.store_product_code IS ?`,
        [input.fromProductId ?? null, input.cnpj, input.storeProductCode] as never
      );
      // Atualiza items
      for (const r of matched) {
        await ctx.items.setProductId(r.id, input.productId);
        await ctx.items.setMatch(r.id, 'MANUAL', 1);
        // v201.1 — vínculo provisório (tocar num parecido para preencher o
        // formulário) não carimba o EAN: ele só entra na decisão final.
        if (input.learnEan !== false) await learnEan(ctx, input.productId, r.ean_extracted);
        linked++;
        affectedDocs.add(r.access_key);
      }
      // Grava o alias (cnpj, código) → produto
      await ctx.productService.aliases.ensureCnpjCodeAlias(
        input.productId, input.cnpj, input.storeProductCode ?? '', null, null
      );
      // v122: reapontamento — o estoque dos itens que já estavam no produto
      // antigo move junto (histórico + quantidade), senão a despensa fica
      // com o saldo no produto errado. Itens sem estoque aplicado não têm
      // linha no histórico e caem no laço de aplicação abaixo, no produto novo.
      if (input.fromProductId && input.fromProductId !== input.productId && matched.length > 0) {
        const placeholders = matched.map(() => '?').join(',');
        const moved = await ctx.db.getAllAsync<{ delta_base: number }>(
          `SELECT delta_base FROM pantry_ledger WHERE product_id = ? AND nfce_item_id IN (${placeholders})`,
          [input.fromProductId, ...matched.map((r) => r.id)] as never
        );
        const total = moved.reduce((s, r) => s + (r.delta_base ?? 0), 0);
        if (total !== 0) {
          await ctx.db.runAsync(
            `UPDATE pantry_ledger SET product_id = ? WHERE product_id = ? AND nfce_item_id IN (${placeholders})`,
            [input.productId, input.fromProductId, ...matched.map((r) => r.id)] as never
          );
          await adjustPantryStock(ctx, input.fromProductId, -total);
          await adjustPantryStock(ctx, input.productId, total);
        }
      }
    });
    // Aplica estoque (idempotente; só Com controle + dimensão ok)
    for (const docKey of affectedDocs) {
      const items = await ctx.db.getAllAsync<{ id: string; qty: number | null; unit_original: string | null; stock_control: number | null; base_unit: 'G' | 'ML' | 'UN' | null }>(
        `SELECT ni.id, ni.qty, ni.unit_original, pc.stock_control, pc.base_unit
           FROM nfce_items ni JOIN products_catalog pc ON pc.id = ni.product_id
          WHERE ni.access_key = ? AND ni.product_id = ?
            AND ni.status = 'PARSED' AND ni.stock_applied = 0`,
        [docKey, input.productId]
      );
      for (const r of items) {
        if ((r.stock_control ?? 0) !== 1) continue;
        const conv = r.qty != null ? convertToBaseUnit(r.qty, r.unit_original) : null;
        if (!conv) continue;
        if (r.base_unit && conv.baseUnit !== r.base_unit) continue;
        await ctx.pantryService.applySingleNfceItem(docKey, r.id, input.productId, conv.deltaBase);
        applied++;
      }
      await ctx.documents.updateHeader(docKey, {
        needs_review: await hasPendingReview(ctx, docKey),
      });
    }
    nfceLog(`serviço: classifyPendingBatch → ${linked} item(ns) vinculados, ${applied} ao estoque`);
    // v101: classificação tardia - reescreve split de orçamento para cada nota afetada
    // (sem transaction_id a função sai sem fazer nada, como esperado)
    for (const docKey of affectedDocs) {
      await recomputeBudgetSplit(ctx, docKey);
    }
    return { linked, applied };
  }


  /** v100 — IGNORAR EM LOTE: marca TODOS os itens com (cnpj, código) como
   *  IGNORED e grava a regra em `nfce_item_ignores` (não polui catálogo). */
export async function ignorePendingBatch(ctx: NfceContext, input: { cnpj: string | null; storeProductCode: string | null }): Promise<{ ignored: number }> {
    let ignored = 0;
    const affectedDocs = new Set<string>();
    await ctx.db.transactionAsync(async () => {
      // v7: só o grupo (CNPJ + código) tocado — antes `!!input.cnpj` marcava
      // como IGNORED todos os pendentes da loja.
      const matched = await ctx.db.getAllAsync<{ id: string; access_key: string; description: string | null; ean_extracted: string | null; store_product_code: string | null }>(
        `SELECT ni.id, ni.access_key, ni.description, ni.ean_extracted, ni.store_product_code
           FROM nfce_items ni JOIN nfce_documents d ON d.access_key = ni.access_key
          WHERE ni.status = 'PARSED' AND ni.product_id IS NULL
            AND d.cnpj IS ? AND ni.store_product_code IS ?`,
        [input.cnpj, input.storeProductCode] as never
      );
      for (const r of matched) {
        await ctx.items.setStatus(r.id, 'IGNORED');
        ignored++;
        affectedDocs.add(r.access_key);
      }
      if (input.cnpj && matched.length > 0) {
        await ctx.db.runAsync(
          `INSERT OR IGNORE INTO nfce_item_ignores (id, cnpj, ean, store_product_code, description_norm, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            genId(),
            input.cnpj,
            matched[0]?.ean_extracted ?? null,
            input.storeProductCode ?? matched[0]?.store_product_code ?? null,
            (matched[0]?.description ?? '').toLowerCase().trim(),
            nowIso(),
          ]
        );
      }
    });
    for (const docKey of affectedDocs) {
      await ctx.documents.updateHeader(docKey, {
        needs_review: await hasPendingReview(ctx, docKey),
      });
    }
    return { ignored };
  }


  /**
   * v102 — LISTA REGRAS DE "NÃO É PRODUTO" para a aba Inativo|Excluído do
   * Catálogo. Cada linha é uma regra persistida em `nfce_item_ignores`; o
   * nome da loja vem do documento mais recente com aquele CNPJ (subselect).
   */
export async function listIgnoredRules(ctx: NfceContext): Promise<Array<{
    id: string;
    cnpj: string | null;
    ean: string | null;
    store_product_code: string | null;
    description_norm: string;
    created_at: string | null;
    store_name: string | null;
  }>> {
    return ctx.db.getAllAsync<{
      id: string; cnpj: string | null; ean: string | null;
      store_product_code: string | null; description_norm: string;
      created_at: string | null; store_name: string | null;
    }>(
      `SELECT i.id, i.cnpj, i.ean, i.store_product_code,
              i.description_norm, i.created_at,
              (SELECT d.store_name FROM nfce_documents d
                WHERE d.cnpj IS NOT NULL AND i.cnpj IS NOT NULL AND d.cnpj = i.cnpj
                ORDER BY d.issued_at DESC LIMIT 1) AS store_name
         FROM nfce_item_ignores i
         ORDER BY i.created_at DESC`
    );
  }


  /** v102 — RESTAURAR REGRA "NÃO É PRODUTO": os itens IGNORED do mesmo CNPJ
   *  que casam por (ean) OU (store_product_code) OU (lower(trim(description))
   *  = description_norm) voltam a PARSED; a regra some. Em transação, com
   *  UPDATE em lote (1 query) + DELETE da regra. needs_review é recalculado
   *  nos documentos afetados, como ignorePendingBatch já faz. */
export async function restoreIgnoreRule(ctx: NfceContext, ruleId: string): Promise<{ restored: number }> {
    const rule = await ctx.db.getFirstAsync<{
      cnpj: string | null; ean: string | null;
      store_product_code: string | null; description_norm: string;
    }>(
      `SELECT cnpj, ean, store_product_code, description_norm
         FROM nfce_item_ignores WHERE id = ?`,
      [ruleId]
    );
    if (!rule) throw new Error('Regra não encontrada');
    const affectedDocs = new Set<string>();
    await ctx.db.transactionAsync(async () => {
      const ids = await ctx.db.getAllAsync<{ id: string; access_key: string }>(
        `SELECT ni.id, ni.access_key
           FROM nfce_items ni
           JOIN nfce_documents d ON d.access_key = ni.access_key
          WHERE ni.status = 'IGNORED' AND ni.product_id IS NULL
            AND d.cnpj IS ?
            AND (
              (CAST(? AS TEXT) IS NOT NULL AND ni.ean_extracted IS NOT NULL AND ni.ean_extracted = CAST(? AS TEXT))
              OR (CAST(? AS TEXT) IS NOT NULL AND ni.store_product_code IS NOT NULL AND ni.store_product_code = CAST(? AS TEXT))
              OR (TRIM(LOWER(IFNULL(ni.description, ''))) = ?)
            )`,
        [
          rule.cnpj,
          rule.ean ?? null, rule.ean ?? null,
          rule.store_product_code ?? null, rule.store_product_code ?? null,
          rule.description_norm,
        ] as never
      );
      const idList: string[] = [];
      for (const r of ids) { idList.push(r.id); affectedDocs.add(r.access_key); }
      if (idList.length > 0) {
        const placeholders = idList.map(() => '?').join(',');
        await ctx.db.runAsync(
          `UPDATE nfce_items SET status = 'PARSED' WHERE id IN (${placeholders})`,
          idList
        );
      }
      await ctx.db.runAsync(
        `DELETE FROM nfce_item_ignores WHERE id = ?`,
        [ruleId]
      );
    });
    for (const docKey of affectedDocs) {
      await ctx.documents.updateHeader(docKey, {
        needs_review: await hasPendingReview(ctx, docKey),
      });
    }
    return { restored: affectedDocs.size };
  }
