/** Ingestão da NFC-e — buscar o HTML (motor, fetch direto, QR) e gravar o cabeçalho. */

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


  /**
   * v99 — LEITURA PURA DO MOTOR: percorre os mesmos canais (QR assinado →
   * portal público), com o mesmo timeout, e devolve só o HTML renderizado.
   * Não grava nada no banco, não cria transação — usado pelas rotas de
   * PREPARE (tela NFC-e + Novo Lançamento), que persistem por outras vias.
   * Devolve null quando o motor não conseguiu (sem componente montado em
   * teste, firewall rejeitando agora, página não reconhecida).
   */
  /**
   * v100 — LEITURA PURA DO MOTOR, agora com fila completa + portão anti-ban.
   * Cada canal roda numa sessão nova (incognito): rejeição de um canal não
   * contamina o seguinte. A rejeição repetida entra no backoff do portão
   * (camada de IP), não a isolada (camada de sessão — resolve sozinha).
   */
export async function readHtmlViaEngine(ctx: NfceContext, input: string): Promise<{ accessKey: string; html: string; url: string } | null> {
    const accessKey = extractAccessKey(input);
    if (!accessKey) return null;
    if (!nfceWebEngine.hasDriver()) {
      nfceLog('serviço: motor do aparelho NÃO montado (WebView ausente) — pulando leitura');
      return null;
    }

    const restante = nfcePortao.waitRemaining();
    if (restante > 0) {
      nfceLog(`serviço: portão anti-ban — ${nfcePortao.blockedReason()}`);
      await new Promise((r) => setTimeout(r, restante));
    }
    nfcePortao.registerStart();

    const canais = listConsultUrls(input, accessKey);
    for (let i = 0; i < canais.length; i++) {
      const url = canais[i];
      nfceLog(`serviço: MOTOR DO APARELHO (leitura PURE) — canal ${i + 1}/${canais.length}: ${url}`);
      const res = await nfceWebEngine.read(url, WEBENGINE_TIMEOUT_MS);
      if (!res) {
        nfceLog('serviço: canal sem página (erro/tempo) — próximo canal');
        continue;
      }
      if (isFirewallRejectionPage(res.html)) {
        const cooldown = nfcePortao.registerRejection();
        nfceLog(
          `serviço: canal ${i + 1} → REJEIÇÃO do firewall (${nfceHtmlSummary(res.html)})` +
            (cooldown > 0 ? ` — rejeição repetida: backoff de ${cooldown / 1000}s` : ' — próximo canal em sessão nova'),
        );
        if (i < canais.length - 1) await new Promise((r) => setTimeout(r, 1_500));
        continue;
      }
      if (!looksLikeNfcePage(res.html)) {
        nfceLog(`serviço: canal ${i + 1} → página não reconhecida (${nfceHtmlSummary(res.html)}) — próximo canal`);
        continue;
      }
      nfcePortao.registerSuccess();
      nfceLog(`serviço: motor do aparelho CONSEGUIU a página via ${res.url}`);
      return { accessKey, html: res.html, url: res.url };
    }
    nfceLog('serviço: todos os canais falharam — FIM da leitura');
    return null;
  }


  /**
   * v35/v72 — MOTOR DO APARELHO + persistência automática (NFCE legacy):
   * a mesma leitura do motor, mas em SEGUIDA grava header + cria transação
   * CONSOLIDATED (CAMINHO ANTIGO das NFC-e lidas pela tela /nfce). Mantido
   * para os testes e qualquer chamada externa que ainda dependa do
   * ARQ-008 Header First automático. A v99 prefere `readHtmlViaEngine` →
   * `prepareFromHtml` para que o usuário FINALIZE o lançamento no formulário.
   */
export async function ingestViaWebEngine(ctx: NfceContext, input: string): Promise<({
    accessKey: string;
    created: boolean;
    transactionId: string | null;
    needsAmount?: boolean;
    html: string;
  }) | null> {
    const accessKey = extractAccessKey(input);
    if (!accessKey) return null;
    const registeredId = await findRegisteredTransactionId(ctx, accessKey);
    if (registeredId) {
      nfceLog('serviço: motor do aparelho — nota já registrada com transação real');
      return { accessKey, created: false, transactionId: registeredId, html: '' };
    }
    const read = await readHtmlViaEngine(ctx, input);
    if (!read) return null;
    const out = await ingestFromHtml(ctx, read.accessKey, read.html, read.url);
    return { ...out, html: read.html };
  }


  /**
   * v24: "nota já registrada" de verdade — existe documento COM transação e
   * sem status podre (PENDING/FAILED). Documento velho quebrado NÃO trava o
   * reescaneamento: a nota volta a ser processada normalmente.
   */
  /** v26: HTML da última captura desta nota (para diagnóstico/compartilhar). */
export async function getCapturedHtml(ctx: NfceContext, accessKey: string): Promise<string | null> {
    const row = await ctx.db.getFirstAsync<{ value: string }>(
      'SELECT value FROM app_settings WHERE key = ?',
      [`nfce_html_${accessKey}`]
    );
    return row?.value ?? null;
  }


export async function findRegisteredTransactionId(ctx: NfceContext, accessKey: string): Promise<string | null> {
    const doc = await ctx.documents.getById(accessKey);
    if (!doc || !doc.transaction_id) return null;
    if (doc.parse_status === 'PENDING' || doc.parse_status === 'FAILED') return null;
    return doc.transaction_id;
  }


  /**
   * v72 — LEITURA ÚNICA pelo MOTOR DO APARELHO (WebView oculta 1×1). O que
   * era cadeia (serviço de leitura → fetch Dalvik → navegador interno visível)
   * foi REMOVIDO: o teste real do usuário provou que só o motor funciona
   * (1ª nota leu, 2ª foi recusada pelo firewall) — tentativas extras só
   * queimam o IP e abrem navegador na cara do usuário. Devolve o resultado
   * JÁ REGISTRADO e o HTML usado; null quando o motor não conseguiu — a tela
   * mostra a falha no rodapé e nada abre.
   */
export async function ingestByDirectFetch(ctx: NfceContext, input: string): Promise<({
    accessKey: string;
    created: boolean;
    transactionId: string | null;
    needsAmount?: boolean;
    html: string;
  }) | null> {
    const accessKey = extractAccessKey(input);
    if (!accessKey) {
      throw new Error(
        'Não foi possível extrair a chave de 44 dígitos — escaneie o QR Code da nota ou cole a URL completa da SEFAZ'
      );
    }
    const registeredId = await findRegisteredTransactionId(ctx, accessKey);
    if (registeredId) {
      nfceLog('serviço: leitura — nota já registrada com transação real');
      return { accessKey, created: false, transactionId: registeredId, html: '' };
    }
    const viaEngine = await ingestViaWebEngine(ctx, input);
    if (viaEngine) return viaEngine;
    nfceLog('serviço: motor do aparelho não conseguiu a página — FIM (sem fallback na v72)');
    return null;
  }


  /**
   * v19 — CAMINHO 3: leitura pelo NAVEGADOR INTERNO (plano B): o
   * HTML vem do NfceWebFetch (react-native-webview), que abre a página oficial
   * da SEFAZ-SP, resolve a verificação do navegador (desafio JS do F5) e devolve
   * o DOM renderizado. Mesmo contrato de retorno do ingestFromQrOrKey.
   * v24 (solução definitiva — parte 1): documento existente porém SEM
   * transação (PENDING/FAILED de tentativas antigas) é ATUALIZADO com o HTML
   * novo — nunca mais resposta "já estava registrada" para uma nota que o
   * app nunca conseguiu ler de verdade.
   */
export async function ingestFromHtml(ctx: NfceContext, 
    accessKey: string,
    html: string,
    sourceUrl: string | null
  ): Promise<{ accessKey: string; created: boolean; transactionId: string | null; needsAmount?: boolean }> {
    // v31: o que chegou do navegador e o que o parser leu — tudo no terminal
    nfceLog(`serviço: HTML recebido do navegador (${nfceHtmlSummary(html)})`);
    const header = reconciledHeader(parseNfceHeader(html, accessKey), parseNfceItems(html));
    // v40: ETAPA 6 — CABEÇALHO campo a campo (o que veio e o que faltou)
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
    if (missing.length === 0) {
      nfceStep(NFCE_STEP.CABECALHO, 'ok', headerVals);
    } else if (missing.length < 4) {
      nfceStep(NFCE_STEP.CABECALHO, 'warn', `${headerVals} · FALTOU: ${missing.join(', ')}`);
    } else {
      nfceStep(NFCE_STEP.CABECALHO, 'fail', `nada extraído do HTML (${nfceHtmlSummary(html)}) — a página provavelmente não é a nota`);
    }
    const registeredId = await findRegisteredTransactionId(ctx, accessKey);
    if (registeredId) {
      nfceLog('serviço: nota JÁ registrada com transação real — nada a fazer');
      return { accessKey, created: false, transactionId: registeredId };
    }
    return persistHeader(ctx, accessKey, header, sourceUrl);
  }


  /**
   * Persiste header + transação CONSOLIDATED (usado pelos dois caminhos de ingestão).
   * v24: UPSERT — documento que já existe (mesmo PENDING/FAILED de tentativa
   * antiga) é ATUALIZADO com o header novo; inexistente é inserido. Nenhuma
   * rota deste método trava o reescaneamento de nota sem transação real.
   */
export async function persistHeader(ctx: NfceContext, 
    accessKey: string,
    header: NfceHeader,
    sourceUrl: string | null
  ): Promise<{ accessKey: string; created: boolean; transactionId: string | null; needsAmount?: boolean }> {
    // v87 (BUG BAIXA): o valor pago podia ser o TOTAL DOS PRODUTOS (quando o
    // layout não traz "Valor Pago"), ignorando o DESCONTO da nota — o
    // lançamento saía maior do que o que o usuário pagou.
    // v33: "Valor a pagar R$:" é o número explícito da nota (já líquido) e vem
    // primeiro; sem ele, "Valor Pago"; sem nenhum, bruto − desconto.
    const amountCents =
      header.payableCents ??
      header.amountPaidCents ??
      (header.grossTotalCents != null
        ? Math.max(0, header.grossTotalCents - (header.discountCents ?? 0))
        : null);
    const existing = await ctx.documents.getById(accessKey);
    const headerFields = {
      store_name: header.storeName,
      cnpj: header.cnpj,
      issued_at: header.issuedAt,
      // v87: guarda o valor REALMENTE PAGO (bruto − desconto quando não há
      // "Valor Pago" no layout) — a tela de revisão mostra este número.
      amount_paid_cents: amountCents,
      gross_total_cents: header.grossTotalCents,
      discount_cents: header.discountCents,
      source_url: sourceUrl,
    };

    // Sem valor legível NÃO há transação (CHECK amount_cents > 0 no schema).
    if (!amountCents || amountCents <= 0) {
      // v40: valor não lido é a causa nº 1 de "não criou lançamento" — ETAPA 8 ATENÇÃO
      nfceStep(NFCE_STEP.RESULTADO, 'warn', 'cabeçalho SEM valor legível → nenhum lançamento criado (documento HEADER_ONLY, revisão manual)');
      if (existing) {
        await ctx.documents.updateHeader(accessKey, {
          ...headerFields,
          parse_status: 'HEADER_ONLY',
          needs_review: 1,
        });
      } else {
        await ctx.documents.insert({
          access_key: accessKey,
          ...headerFields,
          parse_status: 'HEADER_ONLY',
          needs_review: 1,
          transaction_id: null,
        });
      }
      return { accessKey, created: false, transactionId: existing?.transaction_id ?? null, needsAmount: true };
    }

    // Transação CONSOLIDATED CONFIRMED imediatamente (mesmo sem itens — ARQ-008)
    const occurredOn = header.issuedAt ? spDateOfIso(header.issuedAt) : nowIso().slice(0, 10);
    // Idempotência UNIQUE(source_system, external_ref_id): a mesma chave nunca
    // gera duas transações — mesmo com documento podre/ausente (v24).
    const again = await ctx.transactions.findByExternalRef('NFCE', accessKey);
    if (again) {
      // v40: idempotência — transação já existia por outra tentativa
      nfceStep(NFCE_STEP.RESULTADO, 'ok', `transação já existia para esta chave (id=${again.id.slice(0, 8)}…), nada duplicado`);
      if (existing) {
        await ctx.documents.updateHeader(accessKey, {
          ...headerFields,
          parse_status: 'HEADER_ONLY',
          needs_review: 0,
          transaction_id: again.id,
        });
      } else {
        await ctx.documents.insert({
          access_key: accessKey,
          ...headerFields,
          parse_status: 'HEADER_ONLY',
          needs_review: 0,
          transaction_id: again.id,
        });
      }
      return { accessKey, created: false, transactionId: again.id };
    }

    const txId = genId();
    const tx: TransactionRow = {
      id: txId,
      kind: 'CONSOLIDATED',
      type: 'EXPENSE',
      amount_cents: amountCents ?? 0,
      occurred_on: occurredOn,
      occurred_at: header.issuedAt ?? noonUtcIsoOf(occurredOn),
      description: `NFC-e ${header.storeName ?? 'loja desconhecida'}`,
      category_id: null,
      account_id: null,
      transfer_account_id: null,
      card_id: null,
      source_system: 'NFCE',
      external_ref_id: accessKey, // idempotência UNIQUE(source_system, external_ref_id)
      recurrence_rule_id: null,
      status: 'CONFIRMED',
    };
    const dupHolder: { id: string | null } = { id: null };
    await ctx.db.transactionAsync(async () => {
      // v87 (BUG MÉDIA): o teste de idempotência era FEITO FORA da transação —
      // duas leituras do MESMO QR (o leitor repete a leitura) passavam as duas
      // pelo teste e a segunda estourava o UNIQUE(source_system, external_ref_id)
      // com erro cru na tela. Agora o teste é refeito DENTRO da transação.
      const dup = await ctx.transactions.findByExternalRef('NFCE', accessKey);
      if (dup) {
        dupHolder.id = dup.id;
        return;
      }
      await ctx.transactions.insert(tx);
      if (existing) {
        await ctx.documents.updateHeader(accessKey, {
          ...headerFields,
          parse_status: 'HEADER_ONLY',
          needs_review: 0,
          transaction_id: txId,
        });
      } else {
        await ctx.documents.insert({
          access_key: accessKey,
          ...headerFields,
          parse_status: 'HEADER_ONLY',
          needs_review: 0,
          transaction_id: txId,
        });
      }
    });
    if (dupHolder.id) {
      // já existia (corrida) — nada duplicado, sem erro na tela
      nfceStep(NFCE_STEP.RESULTADO, 'ok', `nota já registrada para esta chave (id=${dupHolder.id.slice(0, 8)}…)`);
      return { accessKey, created: false, transactionId: dupHolder.id };
    }

    // v40: resultado final da ingestão do cabeçalho — ETAPA 8 OK
    nfceStep(NFCE_STEP.RESULTADO, 'ok', `LANÇAMENTO CRIADO de ${nfceBRL(amountCents)} em ${occurredOn} (${header.storeName ? nfceClip(header.storeName, 50) : 'loja desconhecida'})`);
    return { accessKey, created: true, transactionId: txId };
  }
