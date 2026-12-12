/** Leituras pequenas da NFC-e (consultas por chave, item, documento, pendências). */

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


  /**
   * v100 — VINCULA A NOTA AO LANÇAMENTO CRIADO NO FORMULÁRIO:
   *  · grava transaction_id no documento (UNIQUE bloqueia 1 NF em 2 lançamentos);
   *  · aplica estoque dos itens VINCULADOS + Com controle + dimensão ok
   *    (sem toggle na tela — o "Com controle" do Catálogo é quem decide);
   *  · calcula o SPLIT DE ORÇAMENTO por categoria do produto: cada item
   *    PARSED com produto+category_id conta para ESSA categoria (o
   *    BudgetService já soma a subárvore no pai, com ou sem orçamento
   *    próprio). Itens sem produto ou sem categoria vão para a
   *    categoria do lançamento; se nula, ficam fora.
   *    O split é REESCRITO a cada classificação tardia (link/confirm/
   *    classifyPendingBatch) — spec §8.3.
   *  · marca o lançamento-âncora: é a 1ª categoria por CNPJ (que entra em
   *    nfce_store_categories) e serve para a tela Lançamento mostrar/lembrar.
   *  · Idempotente: reaplicar não duplica movimento no ledger.
   */
  /** Categoria lembrada por CNPJ (tela Lançamento sugere a última usada). */
export async function getRememberedCategoryByCnpj(ctx: NfceContext, cnpj: string): Promise<string | null> {
    const row = await ctx.db.getFirstAsync<{ category_id: string | null }>(
      'SELECT category_id FROM nfce_store_categories WHERE cnpj = ?',
      [cnpj]
    );
    return row?.category_id ?? null;
  }


  /** EAN de um item da NF-e (edição do produto — checagem de duplicado). */
export async function getItemEan(ctx: NfceContext, itemId: string): Promise<string | null> {
    const item = await ctx.items.getById(itemId);
    return item?.ean_extracted ?? null;
  }


  /** Categoria do lançamento de uma nota, pelo item (herança na edição do produto). */
export async function getCategoryByNfceItem(ctx: NfceContext, itemId: string): Promise<string | null> {
    const row = await ctx.db.getFirstAsync<{ category_id: string | null }>(
      `SELECT t.category_id
         FROM nfce_items ni
         JOIN nfce_documents d ON d.access_key = ni.access_key
         LEFT JOIN transactions t ON t.id = d.transaction_id
        WHERE ni.id = ?`,
      [itemId]
    );
    return row?.category_id ?? null;
  }


  /**
   * v37 — HÁ PENDÊNCIA DE REVISÃO? (estável entre reprocessamentos)
   * Pendência real = item PARSED sem produto OU marcado para perguntar
   * (NEW sempre; FUZZY só como LEGADO de versões antigas, tratado como
   * PENDING). Decisões MANUAIS e matches automáticos (EAN/ALIAS) NÃO
   * penduram o documento.
   */
export async function hasPendingReview(ctx: NfceContext, accessKey: string): Promise<0 | 1> {
    const row = await ctx.db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM nfce_items
        WHERE access_key = ? AND status = 'PARSED'
          AND ( product_id IS NULL
             OR match_type = 'NEW'
             OR match_type = 'FUZZY' )`,
      [accessKey]
    );
    return (row?.n ?? 0) > 0 ? 1 : 0;
  }


  /**
   * v98 — ITENS JÁ IGNORADOS NESTA LOJA: devolve a contagem de regras
   * `nfce_item_ignores` casadas com (cnpj + ean) OU (cnpj + store_product_code)
   * OU (cnpj + description_norm). Útil para o badge da tela "nunca mais".
   */
export async function countIgnoredMatching(ctx: NfceContext, accessKey: string): Promise<number> {
    const doc = await ctx.documents.getById(accessKey);
    if (!doc || !doc.cnpj) return 0;
    const row = await ctx.db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n
         FROM nfce_item_ignores
        WHERE cnpj = ?
          OR (ean IS NOT NULL AND ? IS NOT NULL)`,
      [doc.cnpj, doc.cnpj] as never
    );
    return row?.n ?? 0;
  }


export async function getDocument(ctx: NfceContext, accessKey: string) {
    const doc = await ctx.documents.getById(accessKey);
    if (!doc) return null;
    const items = await ctx.items.getByDocument(accessKey);
    return { document: doc, items };
  }


export async function listDocuments(ctx: NfceContext): Promise<(NfceDocumentRow & { tx_description: string | null })[]> {
    return ctx.documents.getAll();
  }


  /**
   * v100 — LISTA PENDENTE PARA O CATÁLOGO. Agrupa os nfce_items PENDING
   * (product_id IS NULL, status PARSED) por (cnpj, store_product_code).
   * Cada grupo representa UM item a classificar — 1 toque resolve. A tela
   * `/produtos` exibe "Novos da NF (N)". Sem sugestões: semelhança de nome
   * só existe na tela "＋ Criar produto".
   */
export async function listPendingItems(ctx: NfceContext): Promise<Array<{
    groupKey: string;
    cnpj: string | null;
    storeName: string | null;
    storeProductCode: string | null;
    sampleDescription: string;
    n: number;
    sampleItemId: string;
    /** v201.1 — tudo que foi capturado do item, para o detalhe do pendente
     *  (conferir o EAN antes de classificar). */
    ean: string | null;
    qty: number | null;
    unitOriginal: string | null;
    unitPriceCents: number | null;
    totalCents: number | null;
    discountCents: number | null;
    issuedAt: string | null;
  }>> {
    const rows = await ctx.db.getAllAsync<{
      id: string; access_key: string; description: string | null;
      store_product_code: string | null;
      cnpj: string | null; store_name: string | null;
      ean_extracted: string | null; qty: number | null;
      unit_original: string | null; unit_price_cents: number | null;
      total_cents: number | null; discount_cents: number | null;
      issued_at: string | null;
    }>(
      `SELECT ni.id, ni.access_key, ni.description, ni.store_product_code,
              ni.ean_extracted, ni.qty, ni.unit_original,
              ni.unit_price_cents, ni.total_cents, ni.discount_cents,
              d.cnpj, d.store_name, d.issued_at
         FROM nfce_items ni
         JOIN nfce_documents d ON d.access_key = ni.access_key
        WHERE ni.status = 'PARSED' AND ni.product_id IS NULL
        ORDER BY d.issued_at DESC, ni.line_number ASC`
    );
    const groups = new Map<string, typeof rows[number] & { count: number }>();
    for (const r of rows) {
      const key = `${r.cnpj ?? '_'}::${r.store_product_code ?? '_'}`;
      const prev = groups.get(key);
      if (prev) { prev.count += 1; }
      else groups.set(key, { ...r, count: 1 });
    }
    const out: Array<{
      groupKey: string; cnpj: string | null; storeName: string | null;
      storeProductCode: string | null;
      sampleDescription: string; n: number; sampleItemId: string;
      ean: string | null; qty: number | null; unitOriginal: string | null;
      unitPriceCents: number | null; totalCents: number | null;
      discountCents: number | null; issuedAt: string | null;
    }> = [];
    for (const g of groups.values()) {
      out.push({
        groupKey: g.cnpj ? `${g.cnpj}::${g.store_product_code ?? ''}` : `loja::${g.store_product_code ?? ''}`,
        cnpj: g.cnpj, storeName: g.store_name, storeProductCode: g.store_product_code,
        sampleDescription: g.description ?? '', n: g.count, sampleItemId: g.id,
        ean: g.ean_extracted, qty: g.qty, unitOriginal: g.unit_original,
        unitPriceCents: g.unit_price_cents, totalCents: g.total_cents,
        discountCents: g.discount_cents, issuedAt: g.issued_at,
      });
    }
    return out;
  }
