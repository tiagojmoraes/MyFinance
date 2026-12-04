/**
 * NfceService — Ingestão NFC-e SP com ARQ-008 (Desacoplamento Financeiro-Fiscal):
 *
 *  1. Extrair Header (Chave, Estabelecimento, CNPJ, Total, Data)
 *  2. Criar Transação CONFIRMED imediatamente
 *  3. Tentar extrair Itens em background/retry (resolve produtos — hierarquia v7)
 *  4. Se falhar itens, manter transação válida. parse_status = PARTIAL/FAILED
 *
 * v18 (bug 6 — NFC-e ponta a ponta):
 *  - A URL do QR Code ESCANEADO é guardada (source_url) e usada nas tentativas
 *    de itens: a página oficial da SEFAZ-SP abre confiavelmente pelo link do QR
 *    (com assinatura); chave manual cai no portal público (e no legado, se preciso).
 *  - CNPJ do estabelecimento é extraído e guardado.
 *  - Fetch com User-Agent de navegador real, Accept-Language pt-BR, timeout de
 *    20 s e leitura por arrayBuffer com detecção de charset (UTF-8/ISO-8859-1).
 *  - Página rejeitada pelo WAF ("Request Rejected") é tratada como falha clara,
 *    não como HTML válido.
 *
 * v24 (SOLUÇÃO DEFINITIVA NFC-e — parte 1, app-side):
 *  - FIM DO "JÁ REGISTRADA ETERNO": documentos PENDING/FAILED gravados por
 *    tentativas antigas NÃO são mais tratados como "nota já registrada" —
 *    escanear a mesma nota REPROCESSA o documento (persistHeader virou UPSERT);
 *  - findRegisteredTransactionId: "registrada" só existe com transação real;
 *  - nenhuma rota de ingestão estoura UNIQUE(access_key) mais.
 *
 * v35 (PROCESSO DO APP QUE FUNCIONA — pedido explícito do usuário):
 *  - O print do app nativo que CONSEGUE ler a nota mostra o óbvio: quem faz o
 *    pedido é o PRÓPRIO CELULAR (pilha de rede real — TLS, cookies, JS). O
 *    `fetch` do JavaScript copia URL e cabeçalhos, mas "por dentro" é outro
 *    cliente — e é esse por-dentro que o firewall F5 julga (v34 falhou no
 *    teste real). 1º DEGRAU NOVO: MOTOR DO APARELHO (NfceWebEngine +
 *    NfceWebEngineView) — uma WebView OCULTA de 1×1 px, montada no layout
 *    raiz, com IDENTIDADE GENUÍNA (sem UA inventado), que executa o desafio
 *    do F5 nativamente e devolve o HTML renderizado. É a mesma classe de
 *    cliente que abre a nota quando o usuário toca no link. Os degraus
 *    v34 (fetch nativo Dalvik → navegador → serviço de leitura) continuam
 *    como reserva;
 *  - NfceWebFetch visível (plano B) também para de fingir ser Chrome (UA
 *    genuíno — o disfarce v23 nasceu de um diagnóstico viciado, anterior à
 *    correção de detecção da v25).
 *
 * v36 (JEITO QUE FUNCIONA, conferido com o JSON do usuário):
 *  - A análise Reqable do app que funciona provou: ele NÃO faz requisição
 *    nativa (OkHttp/Retrofit) nem abre o Chrome — ele usa a WEBVIEW DO
 *    ANDROID com User-Agent genuíno "Mozilla/5.0 (Linux; Android 13; moto
 *    g52 Build/…; wv) AppleWebKit/537.36 … Chrome/156.0.8078.47 Mobile
 *    Safari/537.36". A marca "; wv" e o motor Chrome real são justamente a
 *    identidade que o motor do aparelho (v35) usa — o 1º degrau está certo;
 *  - ORDEM DA CADEIA AJUSTADA: motor do aparelho → SERVIÇO DE LEITURA (se
 *    configurado) → fetch direto → navegador interno. O serviço subiu para
 *    o 2º lugar porque é o único degrau automático que o teste real nunca
 *    viu falhar; o fetch (recusado em TODAS as versões) não deve custar
 *    30–90 s antes do recurso que funciona;
 *  - FETCH DIRETO COM IDENTIDADE ÚNICA: a reserva de navegador (UA Mozilla)
 *    saiu do fetch — foi recusada em todos os testes reais (v30–v34) e o
 *    papel de "cliente de navegador" agora é do motor do aparelho, que faz
 *    isso DE VERDADE (engine, TLS, cookies e JS reais).
 *
 * v37 (TABELA DA VERDADE — pedido do usuário):
 *  - OBJETIVO: unificar o MESMO produto entre lojas DIFERENTES (mamão no
 *    Assaí código 123 = Carrefour 456 = Empório 789) e aprender com cada
 *    decisão para a PRÓXIMA nota já reconhecer o que foi classificado —
 *    "só pergunta dos novos";
 *  - A CHAVE DA VERDADE é o CNPJ (estável na nota), não o store_name
 *    (que varia: "SENDAS DISTRIBUIDORA" × "Assaí"): alias agora tem cnpj;
 *  - SEM FUZZY NA RESOLUÇÃO (v8): a semelhança de nome existe SÓ na tela
 *    "＋ Criar produto"; item sem EAN/alias fica PENDING (Catálogo);
 *  - LOG DA DECISÃO em nfce_items (match_type/match_score): EAN | ALIAS
 *    (código) | MANUAL (você decidiu) | NEW | PENDING (FUZZY antigo = legado);
 *  - RE-RESOLUÇÃO RETROATIVA: itens antigos sem produto são re-resolvidos
 *    quando a nota é reprocessada — o aprendizado alcança o passado;
 *  - GUARDA DE UNIDADE: item em KG ligado a produto em UN NÃO entra no
 *    estoque (contabilização por unidade separada — nunca mistura g com UN);
 *  - DECISÃO MANUAL VENCE: vincular/criar na revisão grava alias (CNPJ,
 *    código) e REAPONTA alias errado antigo. A verdade é corrigível.
 *
 * v34 (IDENTIDADE NATIVA — insight do Reqable do usuário):
 *  - Com o Reqable (no próprio celular) o usuário capturou um pedido REAL de
 *    um app nativo Android à SEFAZ-SP: User-Agent "Dalvik/2.1.0 (Linux; U;
 *    Android 13; moto g52 ...)". Essa é a assinatura dos apps nativos — a
 *    classe de cliente do próprio celular que o firewall F5 possivelmente
 *    aceita (o navegador embutido e o fetch com UA de navegador já foram
 *    recusados na v32, até no WiFi residencial).
 *  - A leitura direta tenta ANTES a identidade nativa, com cabeçalhos mínimos
 *    estilo Java/HttpURLConnection (enfeite de navegador entregaria o
 *    disfarce); a identidade de navegador fica como reserva. Se o portal
 *    aceitar o app nativo, a nota entra DE GRAÇA — sem serviço de leitura
 *    e sem navegador interno.
 */
import type { DbDriver } from '../db/types';
import type { ProductService } from './ProductService';
import type { PantryService } from './PantryService';
import { createNfceContext, type NfceContext } from './nfce/context';

/** Tira o 1º parâmetro (ctx) da função da etapa — a API pública não recebe ctx. */
type SemCtx<F> = F extends (ctx: NfceContext, ...args: infer P) => infer R ? (...args: P) => R : never;
import { readHtmlViaEngine, ingestViaWebEngine, getCapturedHtml, findRegisteredTransactionId, ingestByDirectFetch, ingestFromHtml, persistHeader } from './nfce/ingest';
import { processItems, storeAndResolveItems, prepareFromHtml, toPreparedItems, prepareByDirectFetch, prepareFromDocument } from './nfce/items';
import { getRememberedCategoryByCnpj, getItemEan, getCategoryByNfceItem, hasPendingReview, countIgnoredMatching, getDocument, listDocuments, listPendingItems } from './nfce/queries';
import { attachToTransaction, computeBudgetSplit, recomputeBudgetSplit, confirmItemProduct, learnEan, linkItemToProduct, ignoreItem, createProductFromItem, setItemProductCategory, decideImport, classifyPendingBatch, ignorePendingBatch, listIgnoredRules, restoreIgnoreRule } from './nfce/linking';

export type { NfcePreparedItem } from './nfce/items';

/**
 * NfceService — orquestrador fino (v104): a API pública não muda; cada etapa
 * vive no seu módulo em ./nfce (ingestão, itens, consultas, vínculo).
 */
export class NfceService {
  private ctx: NfceContext;

  constructor(db: DbDriver, productService: ProductService, pantryService: PantryService) {
    this.ctx = createNfceContext(db, productService, pantryService);
  }

  async ingestViaWebEngine(...args: Parameters<SemCtx<typeof ingestViaWebEngine>>): ReturnType<SemCtx<typeof ingestViaWebEngine>> {
    return ingestViaWebEngine(this.ctx, ...args);
  }

  async getCapturedHtml(...args: Parameters<SemCtx<typeof getCapturedHtml>>): ReturnType<SemCtx<typeof getCapturedHtml>> {
    return getCapturedHtml(this.ctx, ...args);
  }

  async findRegisteredTransactionId(...args: Parameters<SemCtx<typeof findRegisteredTransactionId>>): ReturnType<SemCtx<typeof findRegisteredTransactionId>> {
    return findRegisteredTransactionId(this.ctx, ...args);
  }

  async ingestByDirectFetch(...args: Parameters<SemCtx<typeof ingestByDirectFetch>>): ReturnType<SemCtx<typeof ingestByDirectFetch>> {
    return ingestByDirectFetch(this.ctx, ...args);
  }

  async ingestFromHtml(...args: Parameters<SemCtx<typeof ingestFromHtml>>): ReturnType<SemCtx<typeof ingestFromHtml>> {
    return ingestFromHtml(this.ctx, ...args);
  }

  async processItems(...args: Parameters<SemCtx<typeof processItems>>): ReturnType<SemCtx<typeof processItems>> {
    return processItems(this.ctx, ...args);
  }

  async prepareFromHtml(...args: Parameters<SemCtx<typeof prepareFromHtml>>): ReturnType<SemCtx<typeof prepareFromHtml>> {
    return prepareFromHtml(this.ctx, ...args);
  }

  async prepareByDirectFetch(...args: Parameters<SemCtx<typeof prepareByDirectFetch>>): ReturnType<SemCtx<typeof prepareByDirectFetch>> {
    return prepareByDirectFetch(this.ctx, ...args);
  }

  async prepareFromDocument(...args: Parameters<SemCtx<typeof prepareFromDocument>>): ReturnType<SemCtx<typeof prepareFromDocument>> {
    return prepareFromDocument(this.ctx, ...args);
  }

  async getRememberedCategoryByCnpj(...args: Parameters<SemCtx<typeof getRememberedCategoryByCnpj>>): ReturnType<SemCtx<typeof getRememberedCategoryByCnpj>> {
    return getRememberedCategoryByCnpj(this.ctx, ...args);
  }

  async getItemEan(...args: Parameters<SemCtx<typeof getItemEan>>): ReturnType<SemCtx<typeof getItemEan>> {
    return getItemEan(this.ctx, ...args);
  }

  async getCategoryByNfceItem(...args: Parameters<SemCtx<typeof getCategoryByNfceItem>>): ReturnType<SemCtx<typeof getCategoryByNfceItem>> {
    return getCategoryByNfceItem(this.ctx, ...args);
  }

  async countIgnoredMatching(...args: Parameters<SemCtx<typeof countIgnoredMatching>>): ReturnType<SemCtx<typeof countIgnoredMatching>> {
    return countIgnoredMatching(this.ctx, ...args);
  }

  async getDocument(...args: Parameters<SemCtx<typeof getDocument>>): ReturnType<SemCtx<typeof getDocument>> {
    return getDocument(this.ctx, ...args);
  }

  async listDocuments(...args: Parameters<SemCtx<typeof listDocuments>>): ReturnType<SemCtx<typeof listDocuments>> {
    return listDocuments(this.ctx, ...args);
  }

  async listPendingItems(...args: Parameters<SemCtx<typeof listPendingItems>>): ReturnType<SemCtx<typeof listPendingItems>> {
    return listPendingItems(this.ctx, ...args);
  }

  async attachToTransaction(...args: Parameters<SemCtx<typeof attachToTransaction>>): ReturnType<SemCtx<typeof attachToTransaction>> {
    return attachToTransaction(this.ctx, ...args);
  }

  async confirmItemProduct(...args: Parameters<SemCtx<typeof confirmItemProduct>>): ReturnType<SemCtx<typeof confirmItemProduct>> {
    return confirmItemProduct(this.ctx, ...args);
  }

  async linkItemToProduct(...args: Parameters<SemCtx<typeof linkItemToProduct>>): ReturnType<SemCtx<typeof linkItemToProduct>> {
    return linkItemToProduct(this.ctx, ...args);
  }

  async ignoreItem(...args: Parameters<SemCtx<typeof ignoreItem>>): ReturnType<SemCtx<typeof ignoreItem>> {
    return ignoreItem(this.ctx, ...args);
  }

  async createProductFromItem(...args: Parameters<SemCtx<typeof createProductFromItem>>): ReturnType<SemCtx<typeof createProductFromItem>> {
    return createProductFromItem(this.ctx, ...args);
  }

  async setItemProductCategory(...args: Parameters<SemCtx<typeof setItemProductCategory>>): ReturnType<SemCtx<typeof setItemProductCategory>> {
    return setItemProductCategory(this.ctx, ...args);
  }

  async decideImport(...args: Parameters<SemCtx<typeof decideImport>>): ReturnType<SemCtx<typeof decideImport>> {
    return decideImport(this.ctx, ...args);
  }

  async classifyPendingBatch(...args: Parameters<SemCtx<typeof classifyPendingBatch>>): ReturnType<SemCtx<typeof classifyPendingBatch>> {
    return classifyPendingBatch(this.ctx, ...args);
  }

  async ignorePendingBatch(...args: Parameters<SemCtx<typeof ignorePendingBatch>>): ReturnType<SemCtx<typeof ignorePendingBatch>> {
    return ignorePendingBatch(this.ctx, ...args);
  }

  async listIgnoredRules(...args: Parameters<SemCtx<typeof listIgnoredRules>>): ReturnType<SemCtx<typeof listIgnoredRules>> {
    return listIgnoredRules(this.ctx, ...args);
  }

  async restoreIgnoreRule(...args: Parameters<SemCtx<typeof restoreIgnoreRule>>): ReturnType<SemCtx<typeof restoreIgnoreRule>> {
    return restoreIgnoreRule(this.ctx, ...args);
  }
}
