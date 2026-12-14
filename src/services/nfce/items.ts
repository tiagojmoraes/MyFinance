/** Extração e resolução dos itens da nota (prepare/process) — o que a tela de revisão usa. */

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
  reconcileNfceTotals,
  reconciledHeader,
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
import { getCapturedHtml, findRegisteredTransactionId, readHtmlViaEngine } from './ingest';
import { hasPendingReview } from './queries';


/**
 * v41 — ITEM PRONTO PARA O FORMULÁRIO (QR no Novo Lançamento):
 * o que o prepareFromHtml devolve para a tela montar o card "Itens da nota".
 * canApplyStock = produto vinculado + conversão de unidade possível + guarda de
 * dimensão ok (mesma regra do estoque automático). needsReview segue a regra
 * "só pergunta dos novos" (item sem produto ou NEW).
 */
export interface NfcePreparedItem {
  id: string;
  lineNumber: number;
  description: string | null;
  qty: number | null;
  unitOriginal: string | null;
  totalCents: number | null;
  unitPriceCents: number | null;
  productId: string | null;
  productName: string | null;
  matchType: string | null;
  matchScore: number | null;
  status: string;
  stockApplied: number;
  canApplyStock: boolean;
  needsReview: boolean;
  unitClash: boolean;
}


  /**
   * Passo 3 do ARQ-008 (roda em background): extrai itens, resolve produtos
   * (hierarquia v7) e aplica estoque nos matches confiáveis (EAN/ALIAS).
   * v18: usa a URL guardada do documento (QR escaneado) e os fallbacks.
   * v19: aceita o HTML PRONTO do navegador interno (htmlOverride) — nesse caso
   * não há fetch nenhum; sem override, mantém o fetch de fallback.
   */
export async function processItems(ctx: NfceContext, accessKey: string, htmlOverride?: string): Promise<{ items: number; appliedToStock: number; needsReview: number }> {
    const doc = await ctx.documents.getById(accessKey);
    if (!doc) {
      // v40: documento ausente é causa raiz — aparece como FALHA antes de lançar exceção
      nfceStep(NFCE_STEP.ITENS, 'fail', `documento NFC-e não encontrado para a chave ${accessKey.slice(0, 8)}…`);
      throw new Error('Documento NFC-e não encontrado');
    }

    let html: string | null = htmlOverride ?? null;
    let url: string | null = doc.source_url ?? null;
    if (!html && nfceWebEngine.hasDriver()) {
      // v35/v72: reprocessamento de itens também vai pelo MOTOR DO APARELHO
      // (o único caminho de rede da v72 — o HTML volta renderizado e com itens).
      const engineCandidates = listConsultUrls(doc.source_url ?? accessKey, accessKey);
      nfceLog(`serviço: ITENS — motor do aparelho disponível, tentando ${engineCandidates.length} canal(is)`);
      for (const candidate of engineCandidates) {
        const res = await nfceWebEngine.read(candidate, WEBENGINE_TIMEOUT_MS);
        if (res && !isFirewallRejectionPage(res.html) && looksLikeNfcePage(res.html)) {
          html = res.html;
          url = res.url;
          break;
        }
      }
      if (html) nfceLog(`serviço: ITENS — motor do aparelho conseguiu a página via ${url}`);
    }
    if (!html) {
      // v72: última reserva LOCAL — a página capturada da última leitura bem
      // sucedida (app_settings nfce_html_<chave>). A nota fiscal é imutável:
      // reler o HTML guardado extrai os itens sem tocar na rede.
      const captured = await getCapturedHtml(ctx, accessKey);
      if (captured) {
        html = captured;
        nfceLog('serviço: ITENS — usando a página CAPTURADA da leitura anterior (reserva local, sem rede)');
      }
    }
    if (!html) {
      // v31: sem página → sem itens (visível no terminal)
      nfceLog(`serviço: ITENS — nenhuma página disponível para extrair itens da nota ${accessKey.slice(0, 8)}…`);
      await ctx.documents.updateHeader(accessKey, {
        parse_status: doc.parse_status === 'PENDING' ? 'FAILED' : doc.parse_status,
        needs_review: 1,
        ...(url ? { source_url: url } : {}),
      });
      return { items: 0, appliedToStock: 0, needsReview: 0 };
    }
    if (url && url !== doc.source_url) {
      await ctx.documents.updateHeader(accessKey, { source_url: url });
    }
    // v41: núcleo comum de ITENS — gravação + resolução de produtos. O estoque
    // automático segue no processItems (tela NFC-e); no Novo Lançamento o
    // usuário escolhe item a item (prepareFromHtml → autoStock: false).
    return storeAndResolveItems(ctx, accessKey, html, doc, { autoStock: true, storeHtml: !!htmlOverride });
  }


  /**
   * v41 — NÚCLEO COMUM de itens: grava os itens do HTML, resolve produtos
   * (tabela da verdade v37) e — SÓ quando autoStock — aplica o estoque nos
   * confiáveis. Recebe o HTML JÁ capturado; quem busca a página é o chamador.
   */
export async function storeAndResolveItems(ctx: NfceContext, 
    accessKey: string,
    html: string,
    doc: NfceDocumentRow,
    opts: { autoStock: boolean; storeHtml: boolean }
  ): Promise<{ items: number; appliedToStock: number; needsReview: number }> {
    // v26: guarda a ÚLTIMA página capturada (diagnóstico — "Compartilhar página capturada")
    if (opts.storeHtml) {
      try {
        await ctx.db.runAsync(
          `INSERT INTO app_settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [`nfce_html_${accessKey}`, html.slice(0, 600_000)]
        );
      } catch {
        // diagnóstico é best-effort
      }
    }
    const rawItems = parseNfceItems(html);
    // Processo único: líquido do item manda; desconto global da nota entra
    // como ajuste distribuído nos itens e o documento fecha no valor pago.
    const txRef = doc.transaction_id
      ? await ctx.db.getFirstAsync<{ amount_cents: number }>(
          'SELECT amount_cents FROM transactions WHERE id = ?', [doc.transaction_id] as never)
      : null;
    const totals = reconcileNfceTotals(
      { grossTotalCents: doc.gross_total_cents, amountPaidCents: doc.amount_paid_cents,
        discountCents: doc.discount_cents, payableCents: null },
      rawItems, txRef?.amount_cents ?? null);
    if (totals) {
      rawItems.forEach((r, i) => { r.discountCents = totals.itemDiscounts[i]; });
      await ctx.documents.updateHeader(accessKey, {
        amount_paid_cents: totals.paidCents,
        gross_total_cents: totals.grossCents,
        discount_cents: totals.discountCents,
      });
      doc.amount_paid_cents = totals.paidCents;
      doc.gross_total_cents = totals.grossCents;
      doc.discount_cents = totals.discountCents;
    }
    if (!rawItems.length) {
      // v40: parser não achou NENHUM item — layout inesperado (o resumo mostra qual)
      nfceStep(NFCE_STEP.ITENS, 'fail', `parser NÃO encontrou itens no HTML (${nfceHtmlSummary(html)}) — layout novo ou página incompleta`);
      await ctx.documents.updateHeader(accessKey, { parse_status: 'FAILED', needs_review: 1 });
      return { items: 0, appliedToStock: 0, needsReview: 0 };
    }
    // v40: CONFERÊNCIA DE SOMA — a soma dos itens tem que bater com o total da
    // nota (centavo exato). Diferença = item faltando/duplicado/valor podre.
    // v33: há DOIS totais legítimos — "Valor Total dos Produtos" (bruto, é a
    // soma de total_cents) e "Valor a pagar" (líquido, é a soma de total −
    // desconto do item). Confere se bater com QUALQUER um deles.
    const sumGross = rawItems.reduce((acc, r) => acc + (r.totalCents ?? 0), 0);
    const sumNet = rawItems.reduce(
      (acc, r) => acc + Math.max(0, (r.totalCents ?? 0) - (r.discountCents ?? 0)),
      0
    );
    const itemsWithoutTotal = rawItems.filter((r) => r.totalCents == null).length;
    const itemsWithoutCode = rawItems.filter((r) => !r.eanExtracted && !r.storeProductCode).length;
    const noteGross = doc.gross_total_cents;
    const notePayable = doc.amount_paid_cents;
    const okGross = noteGross != null && Math.abs(sumGross - noteGross) <= 1;
    const okNet = notePayable != null && Math.abs(sumNet - notePayable) <= 1;
    let somaStatus: 'ok' | 'warn' = 'ok';
    let somaMsg: string;
    if (noteGross == null && notePayable == null) {
      somaMsg = 'total da nota indisponível — conferência de soma pulada';
      somaStatus = 'warn';
    } else {
      const refCents = okGross ? noteGross! : (notePayable ?? noteGross ?? 0);
      const diff = okGross ? sumGross - noteGross! : sumNet - refCents;
      somaMsg = `soma dos itens ${nfceBRL(sumGross)} vs total da nota ${nfceBRL(refCents)} — diferença ${nfceBRL(diff)}`;
      if (!okGross && !okNet) {
        somaStatus = 'warn';
        somaMsg += itemsWithoutTotal > 0 ? ` · ${itemsWithoutTotal} item(ns) sem valor legível` : ' · itens faltando/duplicados na página?';
      } else if (itemsWithoutTotal > 0) {
        somaStatus = 'warn';
        somaMsg += ` · ${itemsWithoutTotal} item(ns) sem valor legível`;
      } else {
        somaMsg += ' · CONFERE no centavo';
      }
    }
    nfceStep(
      NFCE_STEP.ITENS,
      somaStatus,
      `${rawItems.length} item(ns) extraído(s) · ${itemsWithoutCode} sem código · ${somaMsg}`
    );
    // v31: itens encontrados — lista resumida linha a linha no terminal
    nfceLog(`serviço: ITENS — ${rawItems.length} item(ns) extraído(s):`);
    for (const raw of rawItems) {
      nfceLog(
        `serviço:   #${raw.lineNumber} ${raw.description ?? '(sem descrição)'} · ` +
        `código=${raw.eanExtracted ?? raw.storeProductCode ?? '?'} · qtd=${raw.qty ?? '?'} ${raw.unitOriginal ?? ''} · ` +
        `total=${raw.totalCents != null ? (raw.totalCents / 100).toFixed(2) : '?'}`
      );
    }

    let needsReview = 0;
    const trustedItemIds: string[] = [];

    /**
     * v100 — resolve UM item contra a TABELA DA VERDADE sem auto-criar produto.
     * (a) CNPJ+código bate → ALIAS (zero interação).
     * (b) Nada bate → product_id NULL (PENDING — vai para o Catálogo).
     * Sem fuzzy: a sugestão por nome só existe na tela "＋ Criar produto".
     */
    const resolveAndLink = async (args: {
      itemId: string;
      description: string;
      ean: string | null;
      code: string | null;
      qty: number | null;
      unitOriginal: string | null;
      line: number;
    }): Promise<void> => {
      const conversion = args.qty != null ? convertToBaseUnit(args.qty, args.unitOriginal) : null;
      const resolution = await ctx.productService.resolveStrict(
        doc.store_name,
        {
          ean: args.ean,
          storeProductCode: args.code,
          name: args.description,
          // a unidade vai junto: o passo de nome exato só vincula com a mesma unidade
          unitBase: conversion?.baseUnit ?? null,
        },
        { cnpj: doc.cnpj }
      );
      if (resolution.product) {
        await ctx.items.setProductId(args.itemId, resolution.product.id);
      }
      await ctx.items.setMatch(args.itemId, resolution.matchType, resolution.score ?? null);
      nfceLog(
        `serviço:   #${args.line} ${args.description.slice(0, 40)} → ${resolution.matchType}` +
        `${resolution.score != null ? ` (${Math.round(resolution.score * 100)}%)` : ''}` +
        `${resolution.product ? ` · ${resolution.product.name.slice(0, 40)}` : ''}` +
        (resolution.matchType === 'PENDING' ? ' · PENDENTE (Catálogo)' :
         resolution.matchType === 'IGNORE' ? ' · NUNCA MAIS' :
         resolution.needsReview ? ' · REVISÃO' : '')
      );
      // PENDING pende revisão — o usuário classifica 1 vez no Catálogo
      // (decisão possível: É esse / outro novo / não é produto).
      if (resolution.needsReview || resolution.matchType === 'PENDING') needsReview++;
      // v101 — AUTO-CRIADO pela NF não entra automaticamente na Despensa/Lista:
      // fica com stock_control=0 e origin='NFCE' até o usuário CLASSIFICAR no
      // Catálogo (ou na Revisão pelo decideImport/classifyPendingBatch). A
      // decisão do usuário vira origin='USER' na hora do classificar (1 toque
      // ou "Decidir item"). Sem isso, o sistema atropela a regra de "só
      // seguir as regras após a definição do Catálogo".
      // Confiáveis para estoque: ALIAS direto + Com controle + origem USER + dimensão ok
      const prodBase = resolution.product?.base_unit ?? null;
      const itemDim = conversion?.baseUnit ?? null;
      const unitOk = !prodBase || !itemDim || prodBase === itemDim;
      const userOriginOk = !resolution.product || (resolution.product.origin ?? 'NFCE') === 'USER';
      const stockControlOk = !resolution.product || (resolution.product.stock_control ?? 0) === 1;
      if ((resolution.matchType === 'ALIAS' || resolution.matchType === 'EAN') && resolution.product && !resolution.needsReview && conversion && unitOk && stockControlOk && userOriginOk) {
        trustedItemIds.push(args.itemId);
      }
    };

    for (const raw of rawItems) {
      // Upsert tolerante: UNIQUE(access_key, line_number)
      const existing = await ctx.db.getFirstAsync<{ id: string }>(
        'SELECT id FROM nfce_items WHERE access_key = ? AND line_number = ?',
        [accessKey, raw.lineNumber]
      );
      if (existing) {
        // v26: reprocesso completa campos que a leitura antiga deixou vazios
        // (valor, quantidade, unidade, código da loja) — sem duplicar itens.
        await ctx.db.runAsync(
          `UPDATE nfce_items
              SET total_cents = COALESCE(?, total_cents),
                  qty = COALESCE(qty, ?),
                  unit_original = COALESCE(unit_original, ?),
                  store_product_code = COALESCE(store_product_code, ?),
                  ean_extracted = COALESCE(ean_extracted, ?),
                  unit_price_cents = COALESCE(unit_price_cents, ?),
                  discount_cents = COALESCE(?, discount_cents)
            WHERE id = ?`,
          [
            raw.totalCents, raw.qty, raw.unitOriginal,
            raw.storeProductCode, raw.eanExtracted, raw.unitPriceCents,
            raw.discountCents,
            existing.id,
          ] as never
        );
        // v37 — RE-RESOLUÇÃO RETROATIVA: item que ficou SEM PRODUTO em leitura
        // antiga tenta de novo com a tabela da verdade de HOJE (com os aliases
        // aprendidos desde então). Item já resolvido NÃO é tocado.
        const row = await ctx.items.getById(existing.id);
        if (row && !row.product_id && row.status === 'PARSED' && raw.description) {
          await resolveAndLink({
            itemId: row.id,
            description: raw.description,
            ean: raw.eanExtracted,
            code: raw.storeProductCode,
            qty: raw.qty,
            unitOriginal: raw.unitOriginal,
            line: raw.lineNumber,
          });
        }
        continue;
      }

      const itemId = genId();
      await ctx.items.insert({
        id: itemId,
        access_key: accessKey,
        line_number: raw.lineNumber,
        description: raw.description,
        ean_extracted: raw.eanExtracted,
        store_product_code: raw.storeProductCode,
        qty: raw.qty,
        unit_original: raw.unitOriginal,
        total_cents: raw.totalCents,
        unit_price_cents: raw.unitPriceCents,
        discount_cents: raw.discountCents,
        product_id: null,
        status: 'PARSED',
        stock_applied: 0,
      });

      // v98 — "nunca mais": se já existe regra de ignorar para (cnpj + EAN)
      // OU (cnpj + código) OU (cnpj + descrição), o item vai AUTOMATICAMENTE
      // como IGNORED sem voltar a perguntar na próxima nota desta loja.
      if (doc.cnpj && (raw.description || raw.eanExtracted || raw.storeProductCode)) {
        const descNorm = (raw.description ?? '').toLowerCase().trim();
        const ignore = await ctx.db.getFirstAsync<{ id: string }>(
          `SELECT id FROM nfce_item_ignores
            WHERE cnpj = ?
              AND (
                (ean IS NOT NULL AND ? IS NOT NULL AND ean = ?)
                OR (store_product_code IS NOT NULL AND ? IS NOT NULL AND store_product_code = ?)
                OR (description_norm <> '' AND ? <> '' AND description_norm = ?)
              )
            LIMIT 1`,
          [
            doc.cnpj,
            raw.eanExtracted ?? null, raw.eanExtracted ?? null,
            raw.storeProductCode ?? null, raw.storeProductCode ?? null,
            descNorm, descNorm,
          ] as never
        );
        if (ignore) {
          await ctx.items.setStatus(itemId, 'IGNORED');
          continue;
        }
      }

      if (raw.description) {
        await resolveAndLink({
          itemId,
          description: raw.description,
          ean: raw.eanExtracted,
          code: raw.storeProductCode,
          qty: raw.qty,
          unitOriginal: raw.unitOriginal,
          line: raw.lineNumber,
        });
      }
    }

    // Aplica estoque nos confiáveis (idempotente por item) — v41: SÓ no fluxo
    // automático; no formulário do Novo Lançamento o usuário decide por item.
    const appliedToStock = opts.autoStock
      ? await ctx.pantryService.applyNfceItems(accessKey, trustedItemIds)
      : 0;

    const counts = await ctx.items.countByStatus(accessKey);
    const parseStatus =
      counts.error > 0 || counts.ignored > 0 ? 'PARTIAL' : 'COMPLETE';
    await ctx.documents.updateHeader(accessKey, {
      parse_status: parseStatus,
      needs_review: await hasPendingReview(ctx, accessKey),
    });

    // v31: fechamento do processamento de itens
    nfceLog(`serviço: ITENS — conclusão: ${rawItems.length} extraído(s), ${appliedToStock} no estoque, ${needsReview} em revisão (status ${parseStatus})`);
    return { items: rawItems.length, appliedToStock, needsReview };
  }


  /**
   * v41 — PREPARAR A NOTA PARA O FORMULÁRIO (QR no Novo Lançamento):
   * grava o cabeçalho e os ITENS (com resolução de produtos/aprendizado v37)
   * mas NÃO cria lançamento e NÃO aplica estoque. O formulário do Novo
   * Lançamento é preenchido com o total da nota e o usuário escolhe TUDO
   * antes de salvar: categoria (item ▸ subitem), pagamento (conta/cartão),
   * data e, item a item, o que entra no estoque. O vínculo com o lançamento
   * nasce em attachToTransaction(), no momento do Salvar.
   */
export async function prepareFromHtml(ctx: NfceContext, 
    accessKey: string,
    html: string,
    sourceUrl: string | null
  ): Promise<{ accessKey: string; header: NfceHeader; items: NfcePreparedItem[]; alreadyRegistered: boolean }> {
    nfceLog(`serviço: HTML recebido do navegador (${nfceHtmlSummary(html)})`);
    const header = reconciledHeader(parseNfceHeader(html, accessKey), parseNfceItems(html));
    // Mesma conferência campo a campo da ingestão automática (trilha no terminal)
    const missing: string[] = [];
    if (!header.storeName) missing.push('loja');
    if (!header.cnpj) missing.push('CNPJ');
    if (!header.issuedAt) missing.push('emissão');
    if (header.amountPaidCents == null && header.grossTotalCents == null) missing.push('valor');
    const headerVals =
      `loja=${header.storeName ? nfceClip(header.storeName, 50) : 'NÃO ACHOU'} · CNPJ=${header.cnpj ?? 'NÃO ACHOU'} · ` +
      `emissão=${header.issuedAt ?? 'NÃO ACHOU'} · ` +
      `total=${nfceBRL(header.amountPaidCents)}` +
      `${header.grossTotalCents != null ? ` (produtos ${nfceBRL(header.grossTotalCents)})` : ''}`;
    if (missing.length < 4) {
      nfceStep(NFCE_STEP.CABECALHO, missing.length === 0 ? 'ok' : 'warn', missing.length === 0 ? headerVals : `${headerVals} · FALTOU: ${missing.join(', ')}`);
    } else {
      nfceStep(NFCE_STEP.CABECALHO, 'fail', `nada extraído do HTML (${nfceHtmlSummary(html)}) — a página provavelmente não é a nota`);
    }
    const registeredId = await findRegisteredTransactionId(ctx, accessKey);
    if (registeredId) {
      nfceLog('serviço: v41 — nota JÁ registrada com transação real → nada a preparar');
      return { accessKey, header, items: [], alreadyRegistered: true };
    }
    // UPSERT do cabeçalho SEM transação: o documento fica pronto enquanto o
    // usuário escolhe as opções do formulário (o lançamento nasce no Salvar).
    const existing = await ctx.documents.getById(accessKey);
    // v87: mesmo cálculo do fluxo automático — sem "Valor Pago", o total é o
    // bruto MENOS o desconto da nota.
    // v33: "Valor a pagar R$:" (líquido, explícito) vem antes de "Valor Pago".
    const valorPago =
      header.payableCents ??
      header.amountPaidCents ??
      (header.grossTotalCents != null
        ? Math.max(0, header.grossTotalCents - (header.discountCents ?? 0))
        : null);
    const headerFields = {
      store_name: header.storeName,
      cnpj: header.cnpj,
      issued_at: header.issuedAt,
      amount_paid_cents: valorPago,
      gross_total_cents: header.grossTotalCents,
      discount_cents: header.discountCents,
      source_url: sourceUrl,
    };
    if (existing) {
      await ctx.documents.updateHeader(accessKey, {
        ...headerFields,
        parse_status: 'HEADER_ONLY',
        needs_review: 0,
      });
    } else {
      await ctx.documents.insert({
        access_key: accessKey,
        ...headerFields,
        parse_status: 'HEADER_ONLY',
        needs_review: 0,
        transaction_id: null,
      });
    }
    nfceStep(NFCE_STEP.RESULTADO, 'ok', `NOTA NO FORMULÁRIO — total ${nfceBRL(header.amountPaidCents ?? header.grossTotalCents)} · aguardando o usuário salvar (SEM lançamento automático)`);
    const doc = await ctx.documents.getById(accessKey);
    if (!doc) throw new Error('Documento NFC-e não encontrado');
    await storeAndResolveItems(ctx, accessKey, html, doc, { autoStock: false, storeHtml: true });
    const rows = await ctx.items.getByDocument(accessKey);
    const items = toPreparedItems(ctx, rows);
    nfceLog(
      `serviço: v41 — itens prontos para o formulário: ${items.length} · ` +
      `${items.filter((i) => i.canApplyStock && !i.needsReview).length} elegível(is) p/ estoque · ` +
      `${items.filter((i) => i.needsReview).length} p/ revisão`
    );
    return { accessKey, header, items, alreadyRegistered: false };
  }


  /**
   * v99 — MAPA NFC-e → formulário (DRY): reaproveitado por `prepareFromHtml`
   * (escrita) e por `prepareFromDocument` (leitura do banco sem escrever).
   * Mesma convenção de NfcePreparedItem (v41) + guarda de unidade (v37).
   */
export function toPreparedItems(ctx: NfceContext, rows: Awaited<ReturnType<NfceItemRepo['getByDocument']>>): NfcePreparedItem[] {
    return rows.map((r) => {
      const conversion = r.qty != null ? convertToBaseUnit(r.qty, r.unit_original) : null;
      const unitOk =
        !r.product_base_unit || !conversion?.baseUnit || r.product_base_unit === conversion.baseUnit;
      const canApplyStock =
        r.status === 'PARSED' && r.stock_applied === 0 && !!r.product_id && !!conversion && unitOk;
      // LEGADO: itens gravados como FUZZY por versões antigas continuam em
      // revisão (tratados como PENDING); EAN/ALIAS continuam automáticos.
      const needsReview =
        r.status === 'PARSED' &&
        (!r.product_id ||
          r.match_type === 'NEW' ||
          r.match_type === 'FUZZY');
      return {
        id: r.id,
        lineNumber: r.line_number,
        description: r.description,
        qty: r.qty,
        unitOriginal: r.unit_original,
        totalCents: r.total_cents,
        unitPriceCents: r.unit_price_cents ?? null,
        productId: r.product_id,
        productName: r.product_name ?? null,
        matchType: r.match_type ?? null,
        matchScore: r.match_score ?? null,
        status: r.status,
        stockApplied: r.stock_applied,
        canApplyStock,
        needsReview,
        unitClash: !!r.product_id && !!conversion?.baseUnit && !!r.product_base_unit && r.product_base_unit !== conversion.baseUnit,
      };
    });
  }


  /**
   * v99 — ROTINA NFC-e sem criar lançamento: o MOTOR DO APARELHO lê a página
   * (mesmo canal e timeout da v72) e o serviço guarda o cabeçalho e os itens
   * (prepareFromHtml grava o doc e resolve produtos/vitrine, sem transação).
   * A transação só nasce quando o usuário confirmar a nota no formulário de
   * "Novo Lançamento" (`attachToTransaction` no botão Salvar) — fim do
   * "criou transação fantasma que o usuário nunca finalizou".
   * Devolve null quando o motor não conseguiu (mesma semântica do v72).
   */
export async function prepareByDirectFetch(ctx: NfceContext, 
    input: string
  ): Promise<{ accessKey: string; header: NfceHeader; items: NfcePreparedItem[]; alreadyRegistered: boolean } | null> {
    const read = await readHtmlViaEngine(ctx, input);
    if (!read) return null;
    return prepareFromHtml(ctx, read.accessKey, read.html, read.url);
  }


  /**
   * v99 — RECUPERA a nota do BANCO para o formulário (`/lancamento?nfce=…`
   * vindo da tela NFC-e, depois de o usuário revisar os itens e confirmar).
   * Não grava nada; só lê header + itens já persistidos e devolve no mesmo
   * contrato de `prepareFromHtml`. Se a chave já tem transação anexada,
   * devolve `alreadyRegistered: true` para a tela abortar o prefill.
   */
export async function prepareFromDocument(ctx: NfceContext, 
    accessKey: string
  ): Promise<{ accessKey: string; header: NfceHeader; items: NfcePreparedItem[]; alreadyRegistered: boolean }> {
    const doc = await ctx.documents.getById(accessKey);
    if (!doc) throw new Error('Documento NFC-e não encontrado');
    const header: NfceHeader = {
      accessKey,
      storeName: doc.store_name,
      cnpj: doc.cnpj,
      issuedAt: doc.issued_at,
      grossTotalCents: doc.gross_total_cents,
      amountPaidCents: doc.amount_paid_cents,
      discountCents: doc.discount_cents,
      // v33: no banco, amount_paid_cents já é o valor líquido da nota
      payableCents: doc.amount_paid_cents,
    };
    const registered = await findRegisteredTransactionId(ctx, accessKey);
    if (registered) {
      nfceLog(`serviço: v99 — prepareFromDocument(${accessKey.slice(0, 8)}…) já registrada (${registered.slice(0, 8)}…) → nada a preparar`);
      return { accessKey, header, items: [], alreadyRegistered: true };
    }
    const rows = await ctx.items.getByDocument(accessKey);
    const items = toPreparedItems(ctx, rows);
    nfceLog(`serviço: v99 — prepareFromDocument: ${items.length} item(ns) prontos para o formulário (sem rede)`);
    return { accessKey, header, items, alreadyRegistered: false };
  }
