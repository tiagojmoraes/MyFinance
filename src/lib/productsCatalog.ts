/** v57 — Catálogo de Produtos (Cadastros → Produtos) + Memória da despensa + Vinculação durante a NF.
 *  Regras acordadas com o usuário:
 *  - Produto = o que se vê. Alias (CNPJ+código) = o que o app usa por dentro, NÃO aparece na tela.
 *  - Classificar (categoria/subcategoria) = 1 vez, na tabela. Nunca durante a NF.
 *  - Vincular = durante a NF, 1 item por vez. Sem fuzzy: EAN → alias → pendente.
 *  - Memória: SEMPRE / PERGUNTAR / NUNCA por produto.
 *  - Estoque por unidade da NF: KG e UN separados, sem conversão.
 */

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

