/** Ajudantes puros de texto/HTML do parser da NFC-e (sem estado). */

export function axureDivText(html: string, id: string): string | null {
  const re = new RegExp(`<div[^>]*id=["']${id}(?:_div)?["'][^>]*>([\\s\\S]*?)</div>`, 'i');
  const m = html.match(re);
  if (!m) return null;
  const text = decodeEntities(m[1].replace(/<[^>]*>/g, ' '));
  return text || null;
}

/**
 * v22/v23 (movida do NfceWebFetch p/ cá — lógica pura, testável sem RN):
 * o HTML capturado JÁ é a página da nota?
 */

export function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&ccedil;/gi, 'ç')
    .replace(/&atilde;/gi, 'ã')
    .replace(/&oacute;/gi, 'ó')
    .replace(/&eacute;/gi, 'é')
    .replace(/&iacute;/gi, 'í')
    .replace(/&aacute;/gi, 'á')
    .replace(/&acirc;/gi, 'â')
    .replace(/&ecirc;/gi, 'ê')
    .replace(/&ocirc;/gi, 'ô')
    .replace(/&uacute;/gi, 'ú')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ════════════════════════════════════════════════════════════════════
 * v33 — LEITURA EM ORDEM DE DOCUMENTO (aba "Produto/Serviços").
 *
 * O layout "Visualizar em Abas" (site 1.2.7.1-P21) não usa as classes do
 * portal público nem a tabela Axure: a aba mostra Num./Descrição/Qtd./
 * Unidade Comercial/Valor(R$) e cada item tem um bloco de detalhes com
 * "Código EAN Tributável" e "Unidade Tributável" — os campos confiáveis,
 * porque o código da loja raramente é EAN. Lendo o TEXTO na ordem em que
 * aparece, o parser independe da marcação (tabela, divs, accordion).
 * ════════════════════════════════════════════════════════════════════ */

/** Texto visível, um item por nó, na ordem do documento. */

export function htmlTextTokens(html: string): string[] {
  const out: string[] = [];
  const re = />([^<>]+)</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const t = decodeEntities(m[1]);
    if (t) out.push(t);
  }
  return out;
}

/** Valor monetário tolerante ("23,800", "11,9000000000", "R$ 1.234,56"). */
const MONEY_ANY_RE = /^(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2,10}$/;
/** Quantidade da nota ("2,0000", "0.456", "3"). */
const QTY_ANY_RE = /^\d{1,5}(?:[.,]\d{1,4})?$/;
/** Unidade com o dígito de nota de rodapé colado ("BDJ9", "UND7", "PCT9"). */
const UNIT_ANY_RE = /^[A-Za-zÇÃÉÊÓÚ]{1,8}\d{0,2}$/;
/** EAN/GTIN válido. */
const EAN_ONLY_RE = /^(?:\d{8}|\d{12,14})$/;

/** Normaliza a unidade da nota: "BDJ9" → "BDJ", "UND7" → "UND", "un." → "UN". */

export function normalizeUnitToken(unit: string | null | undefined): string | null {
  if (!unit) return null;
  const clean = unit.trim().toUpperCase().replace(/[.\s]+$/, '').replace(/\d+$/, '');
  return clean || null;
}

/** Rótulos do bloco de detalhes — nunca são descrição de produto. */
const DETAIL_LABEL_RE =
  /^(?:c[oó]digo|unidade|quantidade|valor|indicador|origem|tributa|cfop|ncm|cest|cst|cclass|al[ií]quota|percentual|cnpj|n[úu]mero|item\s+do\s+pedido|chave|opera|ibs|cbs|pis|cofins|referenciamento|icms|outras|data)\b/i;

/** v33 — itens do layout "Visualizar em Abas" › aba "Produto/Serviços". */

export function textAfterLabel(html: string, labelPattern: RegExp): string | null {
  // v20 (correção): valor na MESMA linha do rótulo — "<div>Valor Pago: R$ 20,00</div>"
  // (layout comum da SEFAZ-SP). Antes a captura caía no `[^>]*` do ramo (1) e
  // devolvia só whitespace → Valor Total/Pago viravam null.
  // Exige ":" logo após o rótulo — sem isso "Valor total do item: R$ 15,98"
  // prefixava o rótulo do cabeçalho e roubava o valor.
  const reSameNode = new RegExp(
    `${labelPattern.source}\\s*:\\s*([^<>·]{2,160})<`,
    'i'
  );
  const m0 = html.match(reSameNode);
  if (m0) {
    // v25: corta o valor no início de um PRÓXIMO rótulo engolido pela captura
    // ("R$ 10,00 Valor a Pagar: R$ 10,00" → "R$ 10,00") — sem isso o
    // parseMoneyToCents juntava os dois valores e arredondava o centavo.
    let v = decodeEntities(m0[m0.length - 1]);
    const cutAt = v.search(/\bValor\s+(?:a\s+Pagar|Pago|Total|dos?\s+Produtos)\b/i);
    if (cutAt > 0) v = v.slice(0, cutAt);
    v = v.trim();
    if (v && !/^(sim|não|nao|-|—)$/i.test(v)) return v;
  }
  // (1) e (2): rótulo, quaisquer tags, e um nó de texto
  const re = new RegExp(
    `${labelPattern.source}\\s*:?[^>]*>(?:\\s*<[^>]+>)*\\s*([^<>]{2,160})<`,
    'i'
  );
  const m = html.match(re);
  if (m) {
    const v = decodeEntities(m[m.length - 1]).trim();
    if (v && !/^(sim|não|nao|-|—)$/i.test(v)) return v;
  }
  // (2b) rótulo dentro de tag, valor no próximo <span class="text|value|...">
  const reSpan = new RegExp(
    `${labelPattern.source}[^<]*<[^>]*>\\s*<span[^>]*class="(?:text|value)"[^>]*>([^<]+)`,
    'i'
  );
  const m2 = html.match(reSpan);
  if (m2) return decodeEntities(m2[m2.length - 1]).trim() || null;
  return null;
}

/**
 * v33 — valor monetário que vem logo depois de um rótulo EXATO (o texto do nó
 * é só o rótulo), em ordem de documento. Serve para distinguir o "Desconto" da
 * NOTA do "Valor do Desconto" do ITEM — `textAfterLabel` não distingue.
 */

export function tokenMoneyAfter(html: string, label: RegExp): string | null {
  const tokens = htmlTextTokens(html);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    // valor no MESMO nó: "Desconto: R$ 5,00" / "Desconto 5,00"
    const inline = t.match(/^(.+?)\s*:?\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2,10})\s*$/);
    if (inline && label.test(inline[1].replace(/:\s*$/, '').trim())) return inline[2];
    if (!label.test(t.replace(/:\s*$/, '').trim())) continue;
    const next = tokens[i + 1];
    if (next && MONEY_ANY_RE.test(next)) return next;
  }
  return null;
}

export function parseMoneyToCents(raw: string): number | null {
  const m = raw.replace(/[^\d,.-]/g, '');
  if (!m) return null;
  // v33: aceita 3+ decimais ("23,800" / "11,9000000000" — a aba
  // "Produto/Serviços" imprime o valor com 3 casas e o unitário com 10).
  // Antes, "23,800" caía no parseFloat("23,800") = 23 → R$ 23,00 (errado).
  const br = /^\d{1,3}(\.\d{3})+(,\d{1,10})?$/.test(m) || /,\d{1,10}$/.test(m);
  const normalized = br ? m.replace(/\./g, '').replace(',', '.') : m;
  const v = Number.parseFloat(normalized);
  if (!Number.isFinite(v)) return null;
  return Math.round(v * 100);
}

/** v18: normaliza o CNPJ para 00.000.000/0000-00 (retorna null se inválido). */

export function normalizeCnpj(raw: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 14) return null;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

/** dd/mm/aaaa hh:mm:ss -> ISO local (tratado como hora de São Paulo ~UTC-3). */

export function parseBrDateTime(raw: string): string | null {
  const m = raw.match(/(\d{2})\/(\d{2})\/(\d{4})[ ,]+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [, d, mo, y, h, mi, s] = m;
  // São Paulo = UTC-3 (fixo desde 2019)
  const iso = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0)));
  iso.setUTCHours(iso.getUTCHours() + 3);
  return iso.toISOString();
}

/** Extrai o Header da página da NFC-e (Passo 1 do ARQ-008). */

export function convertToBaseUnit(qty: number, unitOriginal: string | null): { deltaBase: number; baseUnit: 'G' | 'ML' | 'UN' } | null {
  // v31: ignora ponto/espaços no fim ("UN.", "PCT.") e normaliza maiúsculas
  // v33: ignora também o dígito de nota de rodapé ("BDJ9" → "BDJ")
  const unit = normalizeUnitToken(unitOriginal) ?? 'UN';
  const factorMap: Record<string, { factor: number; base: 'G' | 'ML' | 'UN' }> = {
    G: { factor: 1, base: 'G' },
    GR: { factor: 1, base: 'G' },
    GRAMAS: { factor: 1, base: 'G' },
    KG: { factor: 1000, base: 'G' },
    KGS: { factor: 1000, base: 'G' },
    QUILO: { factor: 1000, base: 'G' },
    QUILOS: { factor: 1000, base: 'G' },
    ML: { factor: 1, base: 'ML' },
    MILILITRO: { factor: 1, base: 'ML' },
    MILILITROS: { factor: 1, base: 'ML' },
    L: { factor: 1000, base: 'ML' },
    LT: { factor: 1000, base: 'ML' },
    LITRO: { factor: 1000, base: 'ML' },
    LITROS: { factor: 1000, base: 'ML' },
    UN: { factor: 1, base: 'UN' },
    UND: { factor: 1, base: 'UN' },
    UNIDADE: { factor: 1, base: 'UN' },
    UNIDADES: { factor: 1, base: 'UN' },
    CX: { factor: 1, base: 'UN' },
    PC: { factor: 1, base: 'UN' },
    // v31: embalagens comuns em NFC-e — contam como 1 unidade (embalagem), não o conteúdo
    UNID: { factor: 1, base: 'UN' },
    PCT: { factor: 1, base: 'UN' },
    PACOTE: { factor: 1, base: 'UN' },
    BDJ: { factor: 1, base: 'UN' },
    BANDEJA: { factor: 1, base: 'UN' },
    FD: { factor: 1, base: 'UN' },
    FARDO: { factor: 1, base: 'UN' },
    SC: { factor: 1, base: 'UN' },
    DZ: { factor: 12, base: 'UN' }, // dúzia
  };
  const entry = factorMap[unit];
  if (!entry) return null;
  return { deltaBase: Math.round(qty * entry.factor), baseUnit: entry.base };
}

/** Rótulos de metadados (nunca são descrição de produto). */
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
