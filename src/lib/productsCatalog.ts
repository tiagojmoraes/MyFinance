/** v57 — Catálogo de Produtos (Cadastros → Produtos) + Memória da despensa + Vinculação durante a NF.
 *  Regras acordadas com o usuário:
 *  - Produto = o que se vê. Alias (CNPJ+código) = o que o app usa por dentro, NÃO aparece na tela.
 *  - Classificar (categoria/subcategoria) = 1 vez, na tabela. Nunca durante a NF.
 *  - Vincular = durante a NF, 1 item por vez. Sem fuzzy: EAN → alias → pendente.
 *  - Memória: SEMPRE / PERGUNTAR / NUNCA por produto.
 *  - Estoque por unidade da NF: KG e UN separados, sem conversão.
 */

export type PantryPolicy = 'ALWAYS' | 'ASK' | 'NEVER';
export type StockUnit = 'G' | 'ML' | 'UN' | 'KG' | 'L';

export interface CatalogProduct {
  id: string;
  name: string;
  ean: string | null; // null = nunca veio EAN (maioria)
  categoryId: string | null; // ex: 'Alimentos'
  subcategoryId: string | null; // ex: 'Verduras' / 'Frutas'
  pantryPolicy: PantryPolicy; // SEMPRE / PERGUNTAR / NUNCA
  lowThresholdBase: number | null;
  baseUnit: StockUnit;
}
export interface ProductAlias {
  cnpj: string | null; // lugar
  storeCode: string; // código da loja (cProd) — sempre tem
  ean: string | null; // cEAN — às vezes vem, às vezes SEM GTIN
  productId: string;
  aliasText: string; // texto original na nota, ex: BANANA PRATA KG
}
/** Normaliza EAN: 'SEM GTIN', vazio, '0' = sem EAN. */
export function normalizeEan(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toUpperCase();
  if (!s || s === 'SEM GTIN' || s === 'SEMGTIN' || s === '0' || s === '0000000000000') return null;
  return s;
}

/**
 * Código de barras que pode mandar sozinho na primeira camada:
 * GTIN válido (dígito verificador) e fora da faixa de circulação
 * restrita/peso variável (prefixo 2 — ex.: etiqueta interna do pão,
 * cujo código muda com peso/preço e não identifica o produto).
 * Código da loja disfarçado de EAN também fica fora.
 */
export function canonicalBarcode(raw: string | null | undefined): string | null {
  const code = normalizeEan(raw);
  if (!code || !/^(?:\d{8}|\d{12,14})$/.test(code)) return null;
  let sum = 0;
  for (let i = 0; i < code.length - 1; i++) {
    const fromRight = code.length - 1 - i;
    sum += (code.charCodeAt(i) - 48) * (fromRight % 2 === 1 ? 3 : 1);
  }
  if ((10 - (sum % 10)) % 10 !== code.charCodeAt(code.length - 1) - 48) return null;
  const gtin13 = code.length === 14 ? code.slice(1) : code.padStart(13, '0');
  if (gtin13.startsWith('2')) return null;
  // GTIN-14 com zero na frente e GTIN-12 são o mesmo código do GTIN-13:
  // a nota do Dori veio 07896058599473 e o catálogo tinha 7896058599473,
  // e o item caiu para classificar por causa do zero. GTIN-14 começando
  // com outro dígito é nível de embalagem diferente e fica como veio.
  if (code.length === 12) return gtin13;
  if (code.length === 14 && code.startsWith('0')) return gtin13;
  return code;
}

/**
 * Todos os formatos gravados que representam o MESMO código: o canônico
 * mais o GTIN-14 com zero na frente e, quando o canônico é GTIN-13
 * começando com zero, o GTIN-12 original. É a lista para casar em SQL
 * (`ean IN (...)`) contra linhas gravadas antes da normalização —
 * item da nota guarda o formato que veio, e o casamento exato com o
 * canônico perdia o mesmo código no outro formato. Código inválido ou
 * de peso variável devolve lista vazia (a trava do canonicalBarcode).
 * GTIN-8 e GTIN-14 de embalagem (primeiro dígito ≠ 0) só têm eles mesmos.
 */
export function barcodeVariants(raw: string | null | undefined): string[] {
  const code = canonicalBarcode(raw);
  if (!code) return [];
  if (code.length !== 13) return [code];
  const variants = [code, `0${code}`];
  if (code.startsWith('0')) variants.push(code.slice(1));
  return variants;
}

/** 1º passo: EAN (global), casando formatos equivalentes do mesmo
 *  código (GTIN-14 com zero na frente / GTIN-12 = GTIN-13). Código
 *  fora da trava (inválido/peso variável) mantém o casamento exato
 *  antigo nesta camada em memória. */
export function findByEan(products: CatalogProduct[], eanRaw: string | null | undefined): CatalogProduct | null {
  const ean = normalizeEan(eanRaw);
  if (!ean) return null;
  const code = canonicalBarcode(eanRaw);
  return products.find(p => {
    if (!p.ean) return false;
    if (code) return canonicalBarcode(p.ean) === code;
    return normalizeEan(p.ean) === ean;
  }) ?? null;
}
/** 2º passo: Alias (CNPJ + código da loja) — a chave da verdade local. */
export function findByAlias(aliases: ProductAlias[], cnpj: string | null | undefined, storeCode: string | null | undefined, products: CatalogProduct[]): CatalogProduct | null {
  if (!storeCode) return null;
  const a = aliases.find(x => x.storeCode === storeCode && (x.cnpj ?? null) === (cnpj ?? null));
  if (!a) return null;
  return products.find(p => p.id === a.productId) ?? null;
}
/** Resolve um item da NF: EAN → Alias → Pergunta (sem fuzzy). */
export type NfItemResolution =
  | { kind: 'AUTO_EAN'; product: CatalogProduct }
  | { kind: 'AUTO_ALIAS'; product: CatalogProduct }
  | { kind: 'ASK_NEW' };
export function resolveNfItem(input: { name: string; eanRaw: string | null; cnpj: string | null; storeCode: string | null }, products: CatalogProduct[], aliases: ProductAlias[]): NfItemResolution {
  const byEan = findByEan(products, input.eanRaw);
  if (byEan) return { kind: 'AUTO_EAN', product: byEan };
  const byAlias = findByAlias(aliases, input.cnpj, input.storeCode, products);
  if (byAlias) return { kind: 'AUTO_ALIAS', product: byAlias };
  return { kind: 'ASK_NEW' };
}
/** Ao confirmar um vínculo, grava/ensina o alias (CNPJ+código → produto) e, se veio EAN, grava EAN no produto. */
export function learnAlias(aliases: ProductAlias[], products: CatalogProduct[], input: { cnpj: string | null; storeCode: string; eanRaw: string | null; aliasText: string }, productId: string): { aliases: ProductAlias[]; products: CatalogProduct[] } {
  // Aprende no formato canônico: o mesmo código no outro formato casa
  // depois. Fora da trava, guarda como veio (comportamento antigo).
  const ean = canonicalBarcode(input.eanRaw) ?? normalizeEan(input.eanRaw);
  const exists = aliases.some(a => a.storeCode === input.storeCode && (a.cnpj ?? null) === (input.cnpj ?? null) && a.productId === productId);
  const nextAliases = exists ? aliases : [...aliases, { cnpj: input.cnpj, storeCode: input.storeCode, ean, productId, aliasText: input.aliasText }];
  const nextProducts = products.map(p => p.id === productId && ean && !p.ean ? { ...p, ean } : p);
  return { aliases: nextAliases, products: nextProducts };
}
/** Decisão de despensa na hora do item: respeita a memória. */
export function pantryDecisionFor(product: CatalogProduct): 'IN' | 'OUT' | 'ASK' {
  if (product.pantryPolicy === 'ALWAYS') return 'IN';
  if (product.pantryPolicy === 'NEVER') return 'OUT';
  return 'ASK';
}
/** Estoque por unidade da NF: nunca converte KG ↔ UN. */
export interface StockLine { productId: string; unit: StockUnit; qty: number }
export function addStock(lines: StockLine[], productId: string, unit: StockUnit, qty: number): StockLine[] {
  const i = lines.findIndex(l => l.productId === productId && l.unit === unit);
  if (i === -1) return [...lines, { productId, unit, qty }];
  const next = [...lines]; next[i] = { ...next[i], qty: next[i].qty + qty }; return next;
}
export function stockFor(lines: StockLine[], productId: string): StockLine[] { return lines.filter(l => l.productId === productId); }
/** Gasto por categoria (R$) + estoque por categoria (quantidades por unidade). */
export function spendByCategory(items: { product: CatalogProduct; amountCents: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const it of items) {
    const key = `${it.product.categoryId ?? 'Sem categoria'} / ${it.product.subcategoryId ?? '—'}`;
    m.set(key, (m.get(key) ?? 0) + it.amountCents);
  }
  return m;
}
