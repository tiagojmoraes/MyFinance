/** Cabeçalho da NFC-e (loja, CNPJ, totais) e detecção do tipo de página. */

import { axureDivText, decodeEntities, textAfterLabel, tokenMoneyAfter, parseMoneyToCents, normalizeCnpj, parseBrDateTime } from './nfceText';

export interface NfceHeader {
  accessKey: string;
  storeName: string | null;
  cnpj: string | null;
  issuedAt: string | null; // ISO
  /** Soma dos produtos (bruto, antes do desconto da nota). */
  grossTotalCents: number | null;
  /** Valor REALMENTE PAGO (ou o total, quando a página não traz "Valor Pago"). */
  amountPaidCents: number | null;
  discountCents: number;
  /** v33 — "Valor a pagar R$:" da nota (líquido). É o número que o lançamento usa. */
  payableCents: number | null;
}

export function isFirewallRejectionPage(html: string): boolean {
  if (/Valor\s+(?:Total|a\s+Pagar)|Nome\s+Empresarial/i.test(html)) return false; // é a nota
  return /requested\s+URL\s+was\s+rejected|Your\s+support\s+ID|Request\s+Rejected|Access\s+Denied/i.test(html);
}

/**
 * v30: LAYOUT AXURE — a página de consulta por QR da SEFAZ-SP é gerada pelo
 * Axure RP e os dados ficam em <div id='uNN'> com ids numéricos
 * (u20_div = estabelecimento, u25 = CNPJ, u40 = número/série/emissão,
 * u45 = valor a pagar, u60 = forma de pagamento) e os ITENS numa
 * <table id='grdItens'> com 2 células por linha. Detectado por qualquer
 * marcador desses (aspas simples ou duplas, com ou sem sufixo _div).
 */

export function isAxureNfcePage(html: string): boolean {
  return /id=["']u(?:20|25|40|45|50|60)(?:_div)?["']|id=["']grdItens["']/i.test(html);
}

/**
 * v30: texto de um <div id='uNN(_div)'> do layout Axure (aspas tolerantes).
 * Devolve o texto puro (tags removidas, entidades decodificadas) ou null.
 */

export function looksLikeNfcePage(html: string): boolean {
  // Página do desafio do F5 — ainda NÃO é a nota
  if (/TSPD|APM_DO_NOT_TOUCH|Request Rejected/i.test(html) &&
      !/Valor\s+(Total|a\s+Pagar)|Nome\s+Empresarial/i.test(html)) {
    return false;
  }
  // Página da nota: contém rótulos conhecidos do portal da SEFAZ-SP
  // v22: marcador "NFCe" sem hífen também conta (o portal varia o layout)
  // v30: o layout Axure (QR) não usa os rótulos clássicos — os ids uNN/grdItens
  // também provam que é a nota.
  const isNfce = /NFC-?e|Nota\s+Fiscal\s+(?:do|de)\s+Consumidor/i.test(html);
  const hasData =
    /Nome\s+Empresarial|Raz[aã]o\s+Social|Valor\s+Total|Valor\s+a\s+Pagar|CNPJ|Dados\s+da\s+NFC-?e|Informa[çc][õo]es?\s+da\s+Nota|Protocolo\s+de\s+Autoriza/i.test(html);
  if (isNfce && hasData) return true;
  // v30: página Axure com dados da nota (u20/u25/u45 ou grdItens)
  return /NFC-?e/i.test(html) && isAxureNfcePage(html);
}

/** É uma URL do portal da SEFAZ (QR Code ou consulta pública)? */

export function parseNfceHeader(html: string, accessKey: string): NfceHeader {
  // Estabelecimento — rótulos usados pelos portais da SEFAZ-SP
  // v30: layout Axure usa <div id='u20_div'> (aspas simples, sufixo _div)
  const storeName =
    (html.match(/<div[^>]*(?:id="u20"|class="[^"]*\btxtTopo\b[^"]*")[^>]*>([^<]{2,160})</i)?.[1]
      ? decodeEntities(html.match(/<div[^>]*(?:id="u20"|class="[^"]*\btxtTopo\b[^"]*")[^>]*>([^<]{2,160})</i)![1])
      : null) ??
    axureDivText(html, 'u20') ??
    textAfterLabel(html, /Nome\s+Empresarial/i) ??
    textAfterLabel(html, /Raz[aã]o\s+Social/i) ??
    textAfterLabel(html, /Nome\s+(?:de\s+)?Fantasia/i) ??
    textAfterLabel(html, /Emitente\s*:?/i);

  // CNPJ — formatado primeiro; senão 14 dígitos junto ao rótulo
  let cnpj: string | null = null;
  const formatted = html.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
  if (formatted) {
    cnpj = normalizeCnpj(formatted[0]);
  } else {
    const re = new RegExp('CNPJ[^0-9]{0,40}(\\d{14})', 'i');
    const m = html.match(re);
    cnpj = m ? normalizeCnpj(m[1]) : null;
  }

  const issuedRaw =
    textAfterLabel(html, /Data\s+e\s+Hora\s+(?:da\s+)?(?:Emiss[aã]o|de\s+Emiss[aã]o)/i) ??
    textAfterLabel(html, /Data\s+de\s+Emiss[aã]o/i) ??
    textAfterLabel(html, /Emiss[aã]o\s*:?/i);
  // Fallback: qualquer data/hora dd/mm/aaaa hh:mm na página
  const issuedAt = (issuedRaw ? parseBrDateTime(issuedRaw) : null) ??
    (() => {
      const m = html.match(/(\d{2}\/\d{2}\/\d{4}[ ,]+\d{2}:\d{2}(?::\d{2})?)/);
      return m ? parseBrDateTime(m[1]) : null;
    })();

  // v33: "Valor a pagar R$:" é o LÍQUIDO da nota e ganha campo próprio. Antes
  // ele era gravado em grossTotalCents, e a conferência de soma comparava os
  // itens BRUTOS com o total LÍQUIDO (diferença falsa quando havia desconto).
  const payableRaw =
    html.match(/Valor\s+a\s+pagar\s*(?:R\$)?\s*:?\s*([\d.]+,\d{2,10}|\d+,\d{2,10})/i)?.[1] ??
    textAfterLabel(html, /Valor\s+a\s+Pagar/i);
  const payableCents = payableRaw ? parseMoneyToCents(payableRaw) : null;

  const grossRaw =
    textAfterLabel(html, /Valor\s+Total\s+dos?\s+Produtos/i) ??
    textAfterLabel(html, /Valor\s+Total\s+(?:da|de)\s+(?:Nota|Compra)/i) ??
    textAfterLabel(html, /Valor\s+Total\b(?!\s+(?:do|da|dos|das)\s+(?:Frete|Seguro|Tributos|Item|ICMS))/i);
  const grossTotalCents = grossRaw ? parseMoneyToCents(grossRaw) : payableCents;

  const paidRaw = textAfterLabel(html, /Valor\s+(?:Pago|Recebido)\b/i);
  const amountPaidCents =
    (paidRaw ? parseMoneyToCents(paidRaw) : null) ?? payableCents ?? grossTotalCents;

  // v33: o desconto da NOTA é só o nó "Desconto" — "Valor do Desconto" é do
  // ITEM (bloco de detalhes) e não pode virar desconto da nota.
  const discountRaw = tokenMoneyAfter(html, /^Desconto(?:\s+Total)?$/i);
  const discountCents = (discountRaw ? parseMoneyToCents(discountRaw) : null) ?? 0;

  return {
    accessKey,
    storeName,
    cnpj,
    issuedAt,
    grossTotalCents,
    amountPaidCents,
    discountCents,
    payableCents,
  };
}

/** Converte unidade da nota para unidade base do catálogo (G|ML|UN). */
