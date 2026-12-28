/**
 * Refatoração rodada 1 — EAN com zero na frente fechando o ciclo:
 * GTIN-14 com zero inicial e GTIN-12 são o mesmo código do GTIN-13
 * em aprender, buscar, classificar pendentes em lote, desvincular e
 * na regra "nunca mais". Travas mantidas: GTIN inválido/peso
 * variável não aprende, unidade diferente não entra no lote nem na
 * primeira camada, GTIN-14 de embalagem não é o GTIN-13.
 */
import { makeCtx } from '../helpers';
import { barcodeVariants, canonicalBarcode, findByEan, learnAlias } from '../../lib/productsCatalog';
import type { DbDriver } from '../../db/types';

const DORI13 = '7896058599473';
const DORI14 = '07896058599473'; // mesmo código, zero na frente
const UPC12 = '036000291452';
const UPC13 = '0036000291452'; // canônico do GTIN-12
const UPC14 = '00036000291452';
const EMBALAGEM14 = '17896058599470'; // GTIN-14 de caixa: outro código
const PESO_VARIAVEL = '2001234567893'; // prefixo 2, dígito válido

let seq = 0;
async function seedDoc(db: DbDriver, cnpj: string): Promise<string> {
  const key = String(++seq).padStart(44, '0');
  await db.runAsync(
    `INSERT INTO nfce_documents (access_key, cnpj, store_name, issued_at, parse_status)
     VALUES (?, ?, 'Loja', '2026-12-28T12:00:00.000Z', 'COMPLETE')`,
    [key, cnpj]
  );
  return key;
}

async function seedItem(
  db: DbDriver,
  accessKey: string,
  opts: {
    ean?: string | null;
    code?: string | null;
    productId?: string | null;
    unit?: string;
    status?: string;
    description?: string;
  } = {}
): Promise<string> {
  const id = `item-${++seq}`;
  await db.runAsync(
    `INSERT INTO nfce_items
       (id, access_key, line_number, description, ean_extracted,
        store_product_code, qty, unit_original, total_cents, product_id, status)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1000, ?, ?)`,
    [
      id, accessKey, seq, opts.description ?? 'ITEM', opts.ean ?? null,
      opts.code ?? null, opts.unit ?? 'UN', opts.productId ?? null,
      opts.status ?? 'PARSED',
    ] as never
  );
  return id;
}

const productOf = async (db: DbDriver, itemId: string) =>
  (await db.getFirstAsync<{ product_id: string | null }>(
    'SELECT product_id FROM nfce_items WHERE id = ?', [itemId]))?.product_id ?? null;

describe('barcodeVariants — fonte única da equivalência', () => {
  test('GTIN-13, GTIN-14 com zero e GTIN-12 geram os formatos do mesmo código', () => {
    expect(barcodeVariants(DORI13)).toEqual([DORI13, DORI14]);
    expect(barcodeVariants(DORI14)).toEqual([DORI13, DORI14]);
    expect(barcodeVariants(UPC12)).toEqual([UPC13, UPC14, UPC12]);
    expect(barcodeVariants(UPC14)).toEqual([UPC13, UPC14, UPC12]);
    expect(canonicalBarcode(UPC12)).toBe(UPC13);
  });
  test('embalagem, peso variável e inválido não equivalem a nada', () => {
    expect(barcodeVariants(EMBALAGEM14)).toEqual([EMBALAGEM14]);
    expect(barcodeVariants(PESO_VARIAVEL)).toEqual([]);
    expect(barcodeVariants('7896058599474')).toEqual([]); // dígito errado
    expect(barcodeVariants('SEM GTIN')).toEqual([]);
  });
  test('findByEan/learnAlias em memória casam o outro formato', () => {
    const prods = [{ id: '1', name: 'Granulado', ean: DORI14, categoryId: null, subcategoryId: null, pantryPolicy: 'NEVER' as const, lowThresholdBase: null, baseUnit: 'UN' as const }];
    expect(findByEan(prods, DORI13)?.id).toBe('1');
    expect(findByEan(prods, EMBALAGEM14)).toBeNull();
    const { products } = learnAlias([], [{ ...prods[0], ean: null }],
      { cnpj: '1', storeCode: '9', eanRaw: DORI14, aliasText: 'X' }, '1');
    expect(products[0].ean).toBe(DORI13);
  });
});

describe('aprender / buscar / esquecer com formatos equivalentes', () => {
  test('principal legado com zero na frente é achado pelo GTIN-13 e vice-versa', async () => {
    const { db, services } = await makeCtx();
    await db.runAsync(
      `INSERT INTO products_catalog (id, ean, name, base_unit, origin, stock_control, status)
       VALUES ('p-legado', ?, 'GRANULADO', 'UN', 'USER', 0, 'ATIVO')`, [DORI14]);
    expect((await services.products.getProductByEan(DORI13))?.id).toBe('p-legado');
    expect((await services.products.getProductByEan(DORI14))?.id).toBe('p-legado');
    expect(await services.products.getProductByEan(EMBALAGEM14)).toBeNull();
  });

  test('aprendido legado com zero na frente é achado; aprender move e limpa o formato velho', async () => {
    const { db, services } = await makeCtx();
    const a = await services.products.createManualProduct({ name: 'Produto A', baseUnit: 'UN', stockControl: 0 });
    const b = await services.products.createManualProduct({ name: 'Produto B', baseUnit: 'UN', stockControl: 0 });
    await db.runAsync('INSERT INTO product_eans (ean, product_id) VALUES (?, ?)', [DORI14, a.id]);
    await db.runAsync('UPDATE products_catalog SET ean = ? WHERE id = ?', [DORI14, a.id]);
    expect((await services.products.getProductByEan(DORI13))?.id).toBe(a.id);

    // Decisão final para B, aprendendo pelo formato com zero:
    expect(await services.products.learnEan(b.id, DORI14)).toBe(true);
    expect((await services.products.getProductByEan(DORI13))?.id).toBe(b.id);
    expect((await services.products.getProductByEan(DORI14))?.id).toBe(b.id);
    const learned = await db.getAllAsync<{ ean: string; product_id: string }>('SELECT ean, product_id FROM product_eans');
    expect(learned).toEqual([{ ean: DORI13, product_id: b.id }]);
    expect((await services.products.getProduct(a.id))?.ean).toBeNull();
    expect((await services.products.getProduct(b.id))?.ean).toBe(DORI13);

    // Esquecer pelo outro formato remove aprendizado e principal.
    const repo = (services.products as any).products;
    await repo.forgetEan(b.id, DORI14);
    expect(await services.products.getProductByEan(DORI13)).toBeNull();
    expect((await services.products.getProduct(b.id))?.ean).toBeNull();
  });

  test('criar/editar com GTIN-12 ou zero na frente grava principal canônico', async () => {
    const { services } = await makeCtx();
    const criado = await services.products.createManualProduct({
      name: 'Produto UPC', ean: UPC12, baseUnit: 'UN', stockControl: 0,
    });
    expect((await services.products.getProduct(criado.id))?.ean).toBe(UPC13);
    expect((await services.products.getProductByEan(UPC14))?.id).toBe(criado.id);
    expect((await services.products.getProductByEan(UPC12))?.id).toBe(criado.id);

    const outro = await services.products.createManualProduct({ name: 'Produto Dori', baseUnit: 'UN', stockControl: 0 });
    await services.products.updateProduct(outro.id, { ean: DORI14 });
    expect((await services.products.getProduct(outro.id))?.ean).toBe(DORI13);
  });

  test('trava: peso variável e GTIN inválido não aprendem', async () => {
    const { db, services } = await makeCtx();
    const p = await services.products.createManualProduct({ name: 'Pão', baseUnit: 'UN', stockControl: 0 });
    expect(await services.products.learnEan(p.id, PESO_VARIAVEL)).toBe(false);
    expect(await services.products.learnEan(p.id, '7896058599474')).toBe(false);
    const n = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM product_eans');
    expect(n?.n).toBe(0);
  });

  test('primeira camada: nota com zero na frente casa; unidade diferente não casa', async () => {
    const { services } = await makeCtx();
    const p = await services.products.createManualProduct({
      name: 'Granulado', ean: DORI13, baseUnit: 'UN', stockControl: 0,
    });
    const ok = await services.products.resolveStrict('Loja', {
      name: 'OUTRA DESCRICAO', ean: DORI14, storeProductCode: 'x1', unitBase: 'UN',
    } as never, { cnpj: '11111111000111' } as never);
    expect(ok.matchType).toBe('EAN');
    expect(ok.product?.id).toBe(p.id);
    const unidadeErrada = await services.products.resolveStrict('Outra', {
      name: 'OUTRA DESCRICAO', ean: DORI14, storeProductCode: 'x2', unitBase: 'G',
    } as never, { cnpj: '22222222000122' } as never);
    expect(unidadeErrada.product).toBeNull();
    expect(unidadeErrada.matchType).toBe('PENDING');
  });
});

describe('classificar pendentes em lote pelo mesmo código', () => {
  test('pendente em outra loja com zero na frente entra; outro código e outra unidade ficam', async () => {
    const { db, services } = await makeCtx();
    const p = await services.products.createManualProduct({ name: 'Granulado', baseUnit: 'UN', stockControl: 0 });
    const docA = await seedDoc(db, '11111111000111');
    const docB = await seedDoc(db, '22222222000122');
    const tocado = await seedItem(db, docA, { ean: DORI13, code: 'loja-a' });
    const mesmoCodigo = await seedItem(db, docB, { ean: DORI14, code: 'loja-b' });
    const outroCodigo = await seedItem(db, docB, { ean: UPC12, code: 'loja-c' });
    const outraUnidade = await seedItem(db, docB, { ean: DORI14, code: 'loja-d', unit: 'KG' });

    const r = await services.nfce.classifyPendingBatch({
      cnpj: '11111111000111', storeProductCode: 'loja-a', productId: p.id,
    });
    expect(r.linked).toBe(2);
    expect(await productOf(db, tocado)).toBe(p.id);
    expect(await productOf(db, mesmoCodigo)).toBe(p.id);
    expect(await productOf(db, outroCodigo)).toBeNull();
    expect(await productOf(db, outraUnidade)).toBeNull();
    // Aprendeu canônico: próxima nota em qualquer formato casa sozinha.
    expect((await services.products.getProductByEan(DORI14))?.id).toBe(p.id);
  });
});

describe('desvincular removendo o aprendizado', () => {
  test('restante vinculado com zero na frente mantém; soltando ele também, esquece', async () => {
    const { db, services } = await makeCtx();
    const p = await services.products.createManualProduct({
      name: 'Granulado', ean: DORI13, baseUnit: 'UN', stockControl: 0,
    });
    const docA = await seedDoc(db, '11111111000111');
    const docB = await seedDoc(db, '22222222000122');
    const itemA = await seedItem(db, docA, { ean: DORI13, code: 'a', productId: p.id });
    const itemB = await seedItem(db, docB, { ean: DORI14, code: 'b', productId: p.id });
    await db.runAsync(
      `INSERT INTO product_aliases (id, product_id, store_product_code, cnpj) VALUES ('alias-a', ?, 'a', '11111111000111')`, [p.id]);
    await db.runAsync(
      `INSERT INTO product_aliases (id, product_id, store_product_code, cnpj) VALUES ('alias-b', ?, 'b', '22222222000122')`, [p.id]);

    await services.products.unlinkAlias('alias-a');
    expect(await productOf(db, itemA)).toBeNull();
    expect(await productOf(db, itemB)).toBe(p.id);
    // Ainda há item vinculado com o mesmo código (formato com zero):
    expect((await services.products.getProductByEan(DORI13))?.id).toBe(p.id);

    await services.products.unlinkAlias('alias-b');
    expect(await productOf(db, itemB)).toBeNull();
    expect(await services.products.getProductByEan(DORI13)).toBeNull();
    expect((await services.products.getProduct(p.id))?.ean).toBeNull();
  });
});

describe('regra "nunca mais" com formatos equivalentes', () => {
  test('ignorar em lote grava canônico e restaurar volta item gravado com zero na frente', async () => {
    const { db, services } = await makeCtx();
    const doc = await seedDoc(db, '11111111000111');
    const tocado = await seedItem(db, doc, { ean: DORI14, code: 'a', description: 'GRANULADO' });
    const ignorado = await seedItem(db, doc, {
      ean: DORI13, code: 'b', description: 'OUTRA COISA', status: 'IGNORED',
    });
    await services.nfce.ignorePendingBatch({ cnpj: '11111111000111', storeProductCode: 'a' });
    const rule = await db.getFirstAsync<{ id: string; ean: string }>('SELECT id, ean FROM nfce_item_ignores');
    expect(rule?.ean).toBe(DORI13);
    expect(await productOf(db, tocado)).toBeNull();

    await services.nfce.restoreIgnoreRule(rule!.id);
    const status = await db.getFirstAsync<{ status: string }>(
      'SELECT status FROM nfce_items WHERE id = ?', [ignorado]);
    expect(status?.status).toBe('PARSED');
  });

  test('resolveStrict respeita regra gravada com zero na frente para nota sem zero', async () => {
    const { db, services } = await makeCtx();
    await db.runAsync(
      `INSERT INTO nfce_item_ignores (id, cnpj, ean, store_product_code, description_norm)
       VALUES ('regra', '11111111000111', ?, 'zzz', 'nada a ver')`, [DORI14]);
    const r = await services.products.resolveStrict('Loja', {
      name: 'GRANULADO', ean: DORI13, storeProductCode: 'outro', unitBase: 'UN',
    } as never, { cnpj: '11111111000111' } as never);
    expect(r.matchType).toBe('IGNORE');
  });
});
