/** Itens da NFC-e — os 3 layouts de página da SEFAZ (Produtos e Serviços, por classe, Axure). */

import { decodeEntities, htmlTextTokens, normalizeUnitToken, parseMoneyToCents } from './nfceText';

const MONEY_ANY_RE = /^(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2,10}$/;
/** Quantidade da nota ("2,0000", "0.456", "3"). */
const QTY_ANY_RE = /^\d{1,5}(?:[.,]\d{1,4})?$/;
/** Unidade com o dígito de nota de rodapé colado ("BDJ9", "UND7", "PCT9"). */
const UNIT_ANY_RE = /^[A-Za-zÇÃÉÊÓÚ]{1,8}\d{0,2}$/;
/** EAN/GTIN válido. */
const EAN_ONLY_RE = /^(?:\d{8}|\d{12,14})$/;

/** Rótulos do bloco de detalhes — nunca são descrição de produto. */
const DETAIL_LABEL_RE =
  /^(?:c[oó]digo|unidade|quantidade|valor|indicador|origem|tributa|cfop|ncm|cest|cst|cclass|al[ií]quota|percentual|cnpj|n[úu]mero|item\s+do\s+pedido|chave|opera|ibs|cbs|pis|cofins|referenciamento|icms|outras|data)\b/i;

const LABEL_RE =
  /^(c[oó]digo|c[oó]digo\s*(\(\s*gtin\/ean\s*\))?|c[oó]digo\s+do\s+produto\s*(\(\s*gtin\/ean\s*\))?|qtde|qtde\.\s*total|quantidade|qtde\s+total\s+de\s+itens|unidade|unidade\s+comercial|un\.?\s*medida|valor|valor\s+total|valor\s+total\s+do\s+item|r\$|ncm|cfop|csosn|cst|item\s*\d*|descri[çc][aã]o|descri[çc][aã]o\s+do\s+(produto|item)|gtin\/ean|eaut|eann)\s*$/i;

/** Rótulos do CABEÇALHO da nota (nunca são itens). */
const HEADER_LABEL_RE =
  /^(nome|nome\s+de\s+fantasia|raz[aã]o\s+social|endere[çc]o|bairro|município|cep|tele?fone|data|data\s+e\s+hora|emiss[aã]o|cnpj|ie|inscri[çc][aã]o|n[úu]mero|s[ée]rie|protocolo|ambiente|chave(\s+de\s+acesso)?|conting[êe]ncia|consumidor|total\s+de\s+itens|valor\s+total|valor\s+pago|valor\s+a\s+pagar|forma\s+de\s+pagamento|dinheiro|cart[aã]o|desconto|troco|tributos\s+totais)/i;

/** Número de quantidade no formato da SEFAZ (ex.: "2,0000 UN"). */
const QTY_TOKEN_RE = /^(\d{1,6}(?:[.,]\d{1,4})?)\s*([A-Za-zÇÇÃÊÓ]{1,6})?$/;
/** Valor monetário "R$ 1.234,56". */
const MONEY_TOKEN_RE = /^(?:r\$|rs)?\s*\d{1,3}(?:\.\d{3})*,\d{2}$/i;

/**
 * v25: linha de CABEÇALHO da nota (nome do estabelecimento, CNPJ, emissão,
 * protocolo, chave, valor TOTAL da nota) — nunca é um item. Antes, no layout
 * em que o cabeçalho vinha numa <tr> (legado), a linha virava um ITEM FANTASMA
 * com a descrição da loja e o VALOR TOTAL da nota como preço (o usuário via um
 * "produto" com o valor da compra inteira na revisão).
 */
const HEADER_ROW_RE =
  /(Nome\s+Empresarial|Nome\s+de\s+Fantasia|Raz[aã]o\s+Social|CNPJ|Data\s+e\s+Hora\s+da\s+Emiss[aã]o|Data\s+de\s+Emiss[aã]o|Protocolo\s+de\s+Autoriza|Chave\s+de\s+Acesso|Dados\s+da\s+NFC-?e|Informa[çc][õo]es?\s+da\s+Nota|Valor\s+Total\s+da\s+Nota)/i;

/**
 * v26: a página JÁ traz a lista de itens renderizada? Usado pelo navegador
 * interno para NÃO entregar a nota só com o cabeçalho (os itens da SEFAZ-SP
 * podem aparecer alguns instantes depois do cabeçalho).
 */

export interface NfceRawItem {
  lineNumber: number;
  description: string | null;
  eanExtracted: string | null;
  storeProductCode: string | null;
  qty: number | null;
  unitOriginal: string | null;
  totalCents: number | null;
  /** v98: valor unitário (R$) lido da nota — null quando a página não traz
   *  "Vl. Unitário" / "Vl. Unit." (a tela da revisão já calcula qty × unit
   *  como fallback). */
  unitPriceCents: number | null;
  /** v33: desconto do ITEM ("Valor do Desconto" do bloco de detalhes). O total
   *  do item continua BRUTO (bate com o total de produtos da nota); o preço
   *  efetivo é `(total - desconto) / quantidade`. */
  discountCents: number | null;
}

/** v124 — dígito verificador EAN/GTIN (módulo 10, alternando ×3 e ×1 da direita). */
export function isValidEan(code: string): boolean {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < code.length - 1; i++) {
    const d = code.charCodeAt(i) - 48;
    const fromRight = code.length - 1 - i;
    sum += d * (fromRight % 2 === 1 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === code.charCodeAt(code.length - 1) - 48;
}

const CHAVE_RE = /\d{44}/;

export function parseNfceItemsProdutosServicos(html: string): NfceRawItem[] {
  const tokens = htmlTextTokens(html);
  const start = tokens.findIndex((t) => /^Dados dos Produtos e Servi/i.test(t));
  if (start < 0) return [];

  const items: NfceRawItem[] = [];
  let cur: NfceRawItem | null = null;
  // Detalhes do item aberto — aplicados no flush (o bloco vem depois da linha)
  let eanComercial: string | null = null;
  let eanTributavel: string | null = null;
  let unitComercial: string | null = null;
  let unitTributavel: string | null = null;
  let storeCode: string | null = null;

  const flush = () => {
    if (!cur) return;
    // v33: EAN TRIBUTÁVEL é a fonte primária; comercial e código da loja são reserva
    cur.eanExtracted = eanTributavel ?? eanComercial ?? cur.eanExtracted;
    cur.storeProductCode = storeCode ?? cur.storeProductCode;
    if (unitComercial) cur.unitOriginal = normalizeUnitToken(unitComercial);
    else if (unitTributavel) cur.unitOriginal = normalizeUnitToken(unitTributavel);
    cur.lineNumber = items.length + 1;
    items.push(cur);
    cur = null;
    eanComercial = eanTributavel = unitComercial = unitTributavel = storeCode = null;
  };

  const qtyOf = (raw: string): number | null => {
    const n = Number.parseFloat(raw.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  for (let i = start + 1; i < tokens.length; i++) {
    const t = tokens[i];
    // Fim da aba de produtos (rodapé da página)
    if (/^(?:Data\/?Hora|Vers[ãa]o do Site|Secretaria da Fazenda)\b/i.test(t)) break;

    // ---- Bloco de detalhes do item aberto (só enriquece item já lido)
    if (cur) {
      const label = t.replace(/:\s*$/, '').trim();
      const value = tokens[i + 1];
      const hasValue = !!value && MONEY_ANY_RE.test(value);
      if (/^C[oó]digo EAN Comercial$/i.test(label)) {
        if (value && EAN_ONLY_RE.test(value)) { eanComercial = value; i++; }
        continue;
      }
      if (/^C[oó]digo EAN Tribut[áa]vel$/i.test(label)) {
        if (value && EAN_ONLY_RE.test(value)) { eanTributavel = value; i++; }
        continue;
      }
      if (/^Unidade Comercial$/i.test(label)) {
        if (value && UNIT_ANY_RE.test(value)) { unitComercial = value; i++; }
        continue;
      }
      if (/^Unidade Tribut[áa]vel$/i.test(label)) {
        if (value && UNIT_ANY_RE.test(value)) { unitTributavel = value; i++; }
        continue;
      }
      if (/^Quantidade Comercial$/i.test(label)) {
        if (value && QTY_ANY_RE.test(value)) {
          const q = qtyOf(value);
          if (q != null) cur.qty = q;
          i++;
        }
        continue;
      }
      if (/^Quantidade Tribut[áa]vel$/i.test(label)) {
        if (value && QTY_ANY_RE.test(value)) i++;
        continue;
      }
      if (/^Valor do Desconto$/i.test(label)) {
        if (hasValue) { cur.discountCents = parseMoneyToCents(value!); i++; }
        continue;
      }
      if (/^Valor unit[áa]rio de comercializa/i.test(label)) {
        if (hasValue) { cur.unitPriceCents = parseMoneyToCents(value!); i++; }
        continue;
      }
      if (/^C[oó]digo do Produto$/i.test(label)) {
        if (value && /^[A-Za-z0-9][A-Za-z0-9.-]{0,24}$/.test(value)) { storeCode = value; i++; }
        continue;
      }
    }

    // ---- Linha de item: Num. · Descrição · Qtd. · Unidade · Valor(R$)
    if (!/^\d{1,3}$/.test(t)) continue;
    const description = tokens[i + 1];
    const qtyRaw = tokens[i + 2];
    const unitRaw = tokens[i + 3];
    const totalRaw = tokens[i + 4];
    if (!description || description.length < 2 || !/[A-Za-zÀ-ÿ]/.test(description)) continue;
    if (DETAIL_LABEL_RE.test(description)) continue;
    if (!qtyRaw || !QTY_ANY_RE.test(qtyRaw)) continue;
    if (!unitRaw || !UNIT_ANY_RE.test(unitRaw)) continue;
    if (!totalRaw || !MONEY_ANY_RE.test(totalRaw)) continue;
    const qty = qtyOf(qtyRaw);
    const totalCents = parseMoneyToCents(totalRaw);
    if (qty == null || totalCents == null) continue;
    flush();
    cur = {
      lineNumber: 0,
      description,
      eanExtracted: null,
      storeProductCode: null,
      qty,
      unitOriginal: normalizeUnitToken(unitRaw),
      totalCents,
      unitPriceCents: null,
      discountCents: null,
    };
    i += 4; // consome qtd/unidade/valor da linha
  }
  flush();
  return items;
}

/**
 * v18: extrai o VALOR que vem logo depois de um rótulo na página SEFAZ.
 * Suporta os três formatos conhecidos:
 *  1. <span class="label">RÓTULO</span> <span class="text">VALOR</span>  (legado)
 *  2. <label>RÓTULO:</label> ... <span class="value">VALOR</span>        (novo)
 *  3. RÓTULO: VALOR (texto corrido, células de tabela etc.)
 */

export function pageHasItems(html: string): boolean {
  // v30: a tabela grdItens do layout Axure também é lista de itens
  // v33: a aba "Produto/Serviços" ("Visualizar em Abas") também é
  return /id="tabResult"|class="txtTit"|class="Rqtd"|class="RvlUnit"|Qtde\.?\s*total\s*de\s*itens|C[oó]digo\s+do\s+produto|id=["']grdItens["']|Dados\s+dos\s+Produtos\s+e\s+Servi|C[oó]digo\s+EAN\s+Tribut/i.test(html);
}

/**
 * v26 (bug "a NFC-e não retorna os itens"): leitura por CLASSES do layout
 * público atual da SEFAZ-SP (NFCeConsultaPublica / ConsultaQRCode), em que
 * cada item é UMA linha:
 *   <tr id="Item + 1"><td><span class="txtTit">DESCRIÇÃO</span>
 *     <span class="RCod">(Código: 123 )</span><br/>
 *     <span class="Rqtd"><strong>Qtde.:</strong>2,0000</span>
 *     <span class="RUN"><strong>UN: </strong>UN</span>
 *     <span class="RvlUnit"><strong>Vl. Unit.:</strong> 4,99</span></td>
 *   <td class="txtTit noWrap">Vl. Total<br/><span class="valor">9,98</span></td></tr>
 * O leitor genérico (por rótulos) achava descrição e quantidade, mas perdia
 * valor do item ("Vl. Total" sem "R$"), unidade ("UN:") e código da loja.
 */

export function parseNfceItemsByClass(html: string): NfceRawItem[] {
  const items: NfceRawItem[] = [];
  const rows = html.split(/<tr/i).slice(1);
  const textOf = (frag: string): string => decodeEntities(frag.replace(/<[^>]*>/g, ' '));
  for (const row of rows) {
    const desc = row.match(/<span[^>]*class="[^"]*\btxtTit\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (!desc) continue;
    const hasItemMarkers = /class="[^"]*\b(?:Rqtd|RUN|RvlUnit|valor)\b/i.test(row);
    if (!hasItemMarkers) continue;
    const description = textOf(desc[1]);
    if (!description || description.length < 2) continue;

    let ean: string | null = null;
    let storeCode: string | null = null;
    const cod = row.match(/<span[^>]*class="[^"]*\b(?:RCod|txtCod)\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (cod) {
      const m = textOf(cod[1]).match(/C[oó]digo[^:]{0,40}:\s*([A-Za-z0-9][A-Za-z0-9-]{0,24})/i);
      // v124: "(Código:)" da resumida é o código DA LOJA (cProd) — SALVO
      // quando o número é um EAN/GTIN de verdade (dígito verificador válido).
      // O código do Jau Serve (20166370, 8 dígitos) NÃO passa no dígito
      // verificador de EAN-8 — é código interno, e o EAN de verdade
      // (07894900701517) só vem no detalhamento da consulta completa.
      if (m) {
        if (isValidEan(m[1])) ean = m[1];
        else storeCode = m[1];
      }
    }
    const spanText = (cls: string): string | null => {
      const m = row.match(new RegExp(`<span[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>([\\s\\S]*?)<\\/span>`, 'i'));
      if (!m) return null;
      // descarta o rótulo (<strong>Qtde.:</strong>) e fica com o valor
      let t = decodeEntities(m[1].replace(/<strong[^>]*>[\s\S]*?<\/strong>/gi, ' ').replace(/<[^>]*>/g, ' '));
      // layout com o rótulo DENTRO do span ("Qtde. total de itens: 2,0000"): fica só o valor
      const colon = t.lastIndexOf(':');
      if (colon >= 0 && t.slice(colon + 1).trim()) t = t.slice(colon + 1).trim();
      return t;
    };
    const qtyRaw = spanText('Rqtd');
    const unitRaw = spanText('RUN');
    const unitPriceRaw = spanText('RvlUnit');
    const totalRaw = spanText('valor');

    let qty: number | null = null;
    if (qtyRaw) {
      const n = Number.parseFloat(qtyRaw.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
      if (Number.isFinite(n)) qty = n;
    }
    const unit = unitRaw ? (unitRaw.match(/[A-Za-zÇ]{1,6}/)?.[0] ?? null) : null;
    let totalCents = totalRaw ? parseMoneyToCents(totalRaw) : null;
    if (totalCents == null && qty != null && unitPriceRaw) {
      const u = parseMoneyToCents(unitPriceRaw);
      if (u != null) totalCents = Math.round(qty * u);
    }
    const unitPriceCents = unitPriceRaw ? parseMoneyToCents(unitPriceRaw) : null;
    items.push({
      lineNumber: items.length + 1,
      description,
      eanExtracted: ean,
      storeProductCode: storeCode,
      qty,
      unitOriginal: unit ? unit.toUpperCase() : null,
      totalCents,
      unitPriceCents,
      discountCents: null,
    });
  }
  return items;
}

/**
 * v30: ITENS do LAYOUT AXURE (página de consulta por QR da SEFAZ-SP).
 * A tabela <table id='grdItens'> tem UMA linha por item com DUAS células:
 *   1ª: "MAMAO PAPAYA kg<br>(Código: 8142)<br><b>Qtde.:</b> 2,616 <b>UN:</b> Kg
 *       <b>Vl. Unit.:</b> 5,89"
 *   2ª: "Vl. Total<br>15,40"
 * A linha de cabeçalho da tabela ("Descrição | Vl. Total") é descartada.
 * Código de 8/12–14 dígitos = EAN/GTIN; qualquer outro = código da loja.
 */

export function parseNfceItemsAxure(html: string): NfceRawItem[] {
  const tableMatch = html.match(/<table[^>]*id=["']grdItens["'][^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return [];
  const rows = tableMatch[1].split(/<tr/i).slice(1);
  const items: NfceRawItem[] = [];
  const cellText = (frag: string): string => decodeEntities(frag.replace(/<[^>]*>/g, ' '));
  for (const row of rows) {
    // cada fragmento pós-split começa em "<td ...>CONTEÚDO</td>..." — recorta o
    // conteúdo até o </td> correspondente
    const cells = row
      .split(/<td/i)
      .slice(1)
      .map((frag) => {
        const open = frag.indexOf('>');
        if (open < 0) return '';
        const rest = frag.slice(open + 1);
        const close = rest.search(/<\/td>/i);
        return close >= 0 ? rest.slice(0, close) : rest;
      });
    if (cells.length < 1) continue;
    const first = cellText(cells[0]);
    if (!first || first.length < 2) continue;

    // Descrição: texto antes de "(Código:"
    const descM = first.match(/^(.*?)\s*\(C[oó]digo\s*:/i);
    const description = (descM ? descM[1] : first.split(/\(C[oó]digo\s*:/i)[0]).trim();
    if (!description || description.length < 2) continue;
    // Linha de cabeçalho da tabela ("Descrição", "Produto", "Item") — não é item
    if (/^(Descri[çc][aã]o|Produto|Itens?)$/i.test(description)) continue;

    // Código do produto (EAN/GTIN de 8/12–14 dígitos OU código interno da loja)
    let ean: string | null = null;
    let storeCode: string | null = null;
    const codM = first.match(/C[oó]digo\s*:\s*([A-Za-z0-9][A-Za-z0-9-]{0,24})/i);
    // v124: "(Código:)" é o código DA LOJA — salvo quando é um EAN/GTIN de
    // verdade (dígito verificador válido, idem resumida).
    if (codM) {
      if (isValidEan(codM[1])) ean = codM[1];
      else storeCode = codM[1];
    }

    // Quantidade ("Qtde.: 2,616"), unidade ("UN: Kg") e valor unitário
    let qty: number | null = null;
    const qtyM = first.match(/Qtde\.?\s*:?\s*([\d.,]+)/i);
    if (qtyM) {
      const n = Number.parseFloat(qtyM[1].replace(/\./g, '').replace(',', '.'));
      if (Number.isFinite(n)) qty = n;
    }
    const unit = first.match(/\bUN\s*:\s*([A-Za-z]{1,6})/i)?.[1]?.toUpperCase() ?? null;
    const unitPriceRaw = first.match(/Vl\.?\s*Unit\.?\s*:?\s*([\d.,]+)/i)?.[1] ?? null;

    // Valor total: 2ª célula ("Vl. Total 15,40"); fallback = qtde × vl. unit.
    let totalCents: number | null = null;
    if (cells.length > 1) {
      const second = cellText(cells[1]);
      const totalRaw =
        second.match(/Vl\.?\s*Total\s*:?\s*([\d.,]+)/i)?.[1] ??
        second.match(/([\d]+\.\d{3},\d{2}|[\d]+,\d{2})\s*$/)?.[1] ??
        null;
      if (totalRaw) totalCents = parseMoneyToCents(totalRaw);
    }
    if (totalCents == null && qty != null && unitPriceRaw) {
      const u = parseMoneyToCents(unitPriceRaw);
      if (u != null) totalCents = Math.round(qty * u);
    }

    // v98: valor unitário (Vl. Unit.) — devolvido na própria NfceRawItem para
    // a tela da revisão mostrar a coluna "Valor unitário" ao ler a nota.
    const unitPriceCents = unitPriceRaw ? parseMoneyToCents(unitPriceRaw) : null;

    // Linha precisa parecer item: código OU quantidade OU total
    if (!codM && qty == null && totalCents == null) continue;

    items.push({
      lineNumber: items.length + 1,
      description,
      eanExtracted: ean,
      storeProductCode: storeCode,
      qty,
      unitOriginal: unit,
      totalCents,
      unitPriceCents,
      discountCents: null,
    });
  }
  return items;
}

/**
 * Extrai os itens da página (Passo 3 do ARQ-008 — roda em background).
 * v18: parser com MERGE de linhas — a página da SEFAZ-SP mostra cada item em
 * DUAS linhas de tabela (a visível com descrição/valores compactos e a de
 * detalhes com rótulos "Código do produto (GTIN/EAN)", "Qtde total de itens",
 * "Unidade comercial", "Valor total do item"). Os campos das duas linhas são
 * MESCLADOS no mesmo item; nunca há itens duplicados nem rótulos como descrição.
 */

export function parseNfceItems(html: string): NfceRawItem[] {
  // v33: layout "Visualizar em Abas" › aba "Produto/Serviços" (site 1.2.7.1) —
  // tabela Num./Descrição/Qtd./Unidade Comercial/Valor(R$) + bloco de detalhes
  // com EAN/Unidade TRIBUTÁVEIS. Primeiro porque nenhum outro leitor conhece
  // esse layout (o genérico inventaria itens a partir dos rótulos).
  const produtosServicos = parseNfceItemsProdutosServicos(html);
  if (produtosServicos.length > 0) return produtosServicos;
  // v30: layout Axure da página de consulta por QR (tabela grdItens) —
  // o leitor genérico não conhece esse layout e sujaria a extração.
  const axure = parseNfceItemsAxure(html);
  if (axure.length > 0) return axure;
  // v26: layout público atual (classes txtTit/Rqtd/RUN/valor) — leitura exata.
  const byClass = parseNfceItemsByClass(html);
  if (byClass.length > 0) return byClass;
  const rows = html.split(/<tr/i).slice(1);

  const items: NfceRawItem[] = [];
  let current: NfceRawItem | null = null;

  const flush = () => {
    if (current && current.description) {
      current.lineNumber = items.length + 1;
      items.push(current);
    }
    current = null;
  };

  for (const row of rows) {
    const texts = Array.from(row.matchAll(/>([^<>]+)</g))
      .map((m) => decodeEntities(m[1]))
      .filter((t) => t.length > 0);
    if (!texts.length) continue;
    const joined = texts.join(' § ');

    // v25: linha de CABEÇALHO da nota — pula inteira (nunca vira item; a linha
    // legada do cabeçalho carregava a LOJA e o VALOR TOTAL da nota).
    if (HEADER_ROW_RE.test(joined)) {
      flush();
      continue;
    }

    // ---- Classifica a linha ----
    // Linhas de DETALHES (layout novo): vêm DEPOIS da linha visível do item e
    // trazem só rótulos ("Código do produto (GTIN/EAN):", "Qtde total de itens:",
    // "Unidade comercial:", "Valor total do item:", "Descrição:").
    // Linhas de item ANTIGAS (layout compacto) também têm esses rótulos — mas
    // COMEÇAM com a descrição do produto, o que as diferencia.
    const hasDetailLabels =
      /C[oó]digo\s+do\s+produto|GTIN\/EAN|Qtde\.?\s*total\s*de\s*itens|Unidade\s+comercial|Valor\s+total\s+do\s+item|Descri[çc][aã]o\s*:/i.test(joined);
    const descOverride = joined.match(/Descri[çc][aã]o[^§]{0,12}§\s*([^§]{3,})/i);
    const startsWithDescription = (() => {
      for (const t of texts) {
        if (/^\d{1,3}$/.test(t)) continue; // numeração da linha
        const clean = t.replace(/:\s*$/, '').trim();
        if (LABEL_RE.test(clean)) return false; // rótulo antes da descrição
        if (MONEY_TOKEN_RE.test(t) || QTY_TOKEN_RE.test(t)) return false;
        if (t.length >= 3) return true; // primeiro conteúdo é a descrição
      }
      return false;
    })();
    const isDetailsRow = hasDetailLabels && !(startsWithDescription && !descOverride);

    // ---- Descrição do item ----
    // Prioridade 1: o valor do rótulo "Descrição: X" da linha de detalhes.
    let description: string | null = descOverride ? descOverride[1].trim() : null;
    // Prioridade 2: primeiro texto que não é rótulo/valor monetário/quantidade/código
    if (!description) {
      for (const t of texts) {
        const clean = t.replace(/:\s*$/, '').trim();
        if (LABEL_RE.test(clean)) continue;
        if (HEADER_LABEL_RE.test(clean)) continue; // dados do cabeçalho da nota
        if (MONEY_TOKEN_RE.test(t)) continue;
        if (QTY_TOKEN_RE.test(t)) continue;
        if (/^item\s*\d+$/i.test(t)) continue;
        if (/^\d{1,3}$/.test(t)) continue; // numeração da linha na tabela
        if (/^\d{5,}$/.test(t)) continue; // códigos numéricos (GTIN/EAN, código da loja)
        if (t.length < 3) continue;
        description = t;
        break;
      }
    }
    if (!description) {
      const descMatch = joined.match(/(?:Item\s*\d+|Descri[çc][aã]o)[^§]{0,12}§\s*([^§]{3,})/i);
      description = descMatch ? descMatch[1].trim() : null;
    }

    // Linha VISÍVEL de item (não é linha de detalhes) → começa um NOVO item
    if (!isDetailsRow) {
      flush();
      current = {
        lineNumber: 0,
        description,
        eanExtracted: null,
        storeProductCode: null,
        qty: null,
        unitOriginal: null,
        totalCents: null,
        unitPriceCents: null,
        discountCents: null,
      };
    } else if (current) {
      // Detalhes enriquecem o item aberto — a descrição só é substituída pelo
      // rótulo "Descrição:" legítimo (nunca por um código ou rótulo solto)
      if (descOverride) current.description = descOverride[1].trim();
    } else {
      // Detalhes sem item visível antes (layout só com detalhes) — abre item
      current = {
        lineNumber: 0,
        description,
        eanExtracted: null,
        storeProductCode: null,
        qty: null,
        unitOriginal: null,
        totalCents: null,
        unitPriceCents: null,
        discountCents: null,
      };
    }
    if (!current) continue;

    // v98: valor unitário — rótulo "Valor unitário:" / "Vl. Unit.:" (portal
    // público) OU o "R$" do formato compacto já capturado acima.
    if (current.unitPriceCents == null) {
      const unitPriceLabel =
        joined.match(/Valor\s+unit[áa]rio[^§:]{0,40}:?\s*§?\s*R\$\s*([\d.,]+)/i) ??
        joined.match(/Vl\.?\s*Unit\.?\s*:?\s*([\d.,]+)/i);
      if (unitPriceLabel) {
        current.unitPriceCents = parseMoneyToCents(unitPriceLabel[1]);
      } else if (!isDetailsRow) {
        // formato compacto "2 UN × R$ 4,99" → 4,99 é o unitário
        const compactUnit = joined.match(/[x×]\s*R\$\s*([\d.,]+)/i);
        if (compactUnit) current.unitPriceCents = parseMoneyToCents(compactUnit[1]);
      }
    }

    // ---- Código do produto (GTIN/EAN com 8/12–14 dígitos OU código da loja)
    // v124: EAN só de campo ROTULADO ("Código EAN" ou "GTIN/EAN"). O "Código
    // do produto" sem rótulo é o código DA LOJA — salvo quando é um EAN/GTIN
    // de verdade (dígito verificador válido, idem resumida/Axure).
    const eanMatch =
      joined.match(/C[oó]digo\s+EAN[^§:]{0,40}:?\s*§?\s*(\d{8}|\d{12,14})\b/i) ??
      joined.match(/GTIN\/EAN[^§:]{0,40}:?\s*§?\s*(\d{8}|\d{12,14})\b/i);
    if (eanMatch) {
      current.eanExtracted = eanMatch[1];
    } else {
      const codeMatch = joined.match(/C[oó]digo\s+do\s+produto[^§:]{0,40}:?\s*§?\s*([A-Z0-9][A-Z0-9-]{1,19})/i);
      if (codeMatch) {
        if (isValidEan(codeMatch[1])) current.eanExtracted = codeMatch[1];
        else current.storeProductCode = codeMatch[1];
      }
    }

    // ---- Quantidade e unidade (rótulos da linha de detalhes)
    const qtyLabel =
      joined.match(/Qtde\.?\s*total\s*de\s*itens[^§:]{0,40}:?\s*§?\s*([\d.,]+)\s*([A-Za-zÇÇ]{1,6})?/i) ??
      joined.match(/Quantidade\s*(?:comercial)?[^§:]{0,40}:?\s*§?\s*([\d.,]+)\s*([A-Za-zÇÇ]{1,6})?/i) ??
      joined.match(/Qtde\.?[^§:]{0,40}:?\s*§?\s*([\d.,]+)\s*([A-Za-zÇÇ]{1,6})?/i);
    if (qtyLabel) {
      const n = Number.parseFloat(qtyLabel[1].replace(/\./g, '').replace(',', '.'));
      if (Number.isFinite(n)) current.qty = n;
      current.unitOriginal = qtyLabel[2] ?? current.unitOriginal;
    }
    const unitMatch = joined.match(/Unidade\s+(?:comercial\s*)?[^§:]{0,40}:?\s*§?\s*([A-Za-zÇÇ]{1,6})/i);
    if (unitMatch) current.unitOriginal = unitMatch[1];

    // ---- v25: CÉLULAS NUAS (layout de tabela com colunas separadas, sem
    // rótulos — portal público): depois da descrição, uma célula numérica
    // ("2,0000") seguida de uma célula de UNIDADE conhecida = quantidade/un.
    // O número da linha ("1", "2"...) fica ANTES da descrição — nunca pega.
    if (current.qty == null && !isDetailsRow && description) {
      const UNIT_SET = new Set([
        'G', 'GR', 'GRAMAS', 'KG', 'KGS', 'QUILO', 'QUILOS', 'ML', 'MILILITRO', 'MILILITROS',
        'L', 'LT', 'LITRO', 'LITROS', 'UN', 'UND', 'UNIDADE', 'UNIDADES', 'CX', 'PC',
      ]);
      const descIdx = texts.findIndex((t) => t === description);
      if (descIdx >= 0) {
        for (let j = descIdx + 1; j < texts.length - 1; j++) {
          if (/^\d{1,6}(?:,\d{1,4})?$/.test(texts[j]) && UNIT_SET.has(texts[j + 1].toUpperCase())) {
            const n = Number.parseFloat(texts[j].replace(',', '.'));
            if (Number.isFinite(n)) {
              current.qty = n;
              current.unitOriginal = texts[j + 1].toUpperCase();
            }
            break;
          }
        }
      }
    }

    // ---- Valor total do item (rótulo) OU formato compacto "2 UN × R$ 4,99" + "R$ 9,98"
    const totalLabel =
      joined.match(/Valor\s+total\s+do\s+item[^§:]{0,40}:?\s*§?\s*R\$\s*([\d.,]+)/i) ??
      joined.match(/Valor\s+total[^§:]{0,40}:?\s*§?\s*R\$\s*([\d.,]+)/i);
    if (totalLabel) {
      current.totalCents = parseMoneyToCents(totalLabel[1]);
    } else if (!isDetailsRow) {
      const compact = joined.match(/([\d.,]+)\s*([A-Za-z]{1,6})\s*[x×]\s*R\$\s*([\d.,]+)/i);
      if (compact) {
        const q = Number.parseFloat(compact[1].replace(/\./g, '').replace(',', '.'));
        const unitPriceCents = parseMoneyToCents(compact[3]);
        if (Number.isFinite(q) && unitPriceCents != null) {
          current.qty = current.qty ?? q;
          current.unitOriginal = current.unitOriginal ?? compact[2];
          current.totalCents = current.totalCents ?? Math.round(q * unitPriceCents);
        }
      }
      if (current.totalCents == null && !/\bValor\s+(?:Pago|Total)\b|\bTroco\b|\bDesconto\b/i.test(joined)) {
        // \u00faltimo "R$ X" solto da linha vis\u00edvel = total do item (a linha de
        // totais da NOTA \u00e9 ignorada — "Valor Total/Pago" \u00e9 do cabe\u00e7alho)
        const moneys = Array.from(joined.matchAll(/R\$\s*([\d.,]+)/gi));
        if (moneys.length > 0) current.totalCents = parseMoneyToCents(moneys[moneys.length - 1][1]);
      }
    }

    // Heurística de linha inválida (cabeçalho da tabela, totais da nota etc.)
    if (current.description) {
      if (/^Valor total/i.test(current.description) || /^Informações? (?:da )?Nota/i.test(current.description)) {
        current.description = null;
      }
    }
  }
  flush();
  return items;
}
