/**
 * Rodada 2 — regra única de preço da lista (Tiago): para cada item,
 * a ÚLTIMA compra em cada mercado/loja e, entre essas últimas, a
 * mais barata. Vale no app (preview + total das listas salvas) e no
 * link/HTML (preço que nasce, catálogo e Por estabelecimento).
 * Preço antigo mais barato da mesma loja NÃO entra.
 */

import { makeCtx } from '../helpers';
import type { DbDriver } from '../../db/types';
import type { ListaCompraOffer, ListaCompraProduct } from '../../services/PantryService';
import { melhorOfertaUltimas, precificarLista, resumoDaLista } from '../../lib/listaPreco';
import { buildListaHtml } from '../../lib/listaHtml';

let seq = 0;
async function seedNota(
  db: DbDriver,
  args: {
    store: string; cnpj?: string | null; issuedAt: string;
    items: Array<{
      qty: number; unit: string; total: number; discount?: number; productId: string;
    }>;
  },
) {
  seq += 1;
  const accessKey = `K${seq}`.padEnd(44, '0');
  await db.runAsync(
    `INSERT INTO nfce_documents (access_key, store_name, cnpj, issued_at, amount_paid_cents, parse_status, needs_review)
     VALUES (?, ?, ?, ?, 0, 'COMPLETE', 0)`,
    [accessKey, args.store, args.cnpj ?? null, args.issuedAt],
  );
  for (let i = 0; i < args.items.length; i++) {
    const it = args.items[i];
    await db.runAsync(
      `INSERT INTO nfce_items (id, access_key, line_number, description, qty, unit_original, total_cents, discount_cents, product_id, status, stock_applied)
       VALUES (?, ?, ?, 'ITEM', ?, ?, ?, ?, ?, 'PARSED', 0)`,
      [`it-${accessKey}-${i}`, accessKey, i + 1, it.qty, it.unit, it.total,
        it.discount ?? null, it.productId],
    );
  }
}

const offer = (patch: Partial<ListaCompraOffer>): ListaCompraOffer => ({
  storeName: 'Loja', cnpj: null, date: '2026-11-01',
  unitPriceBaseCents: 100, notePriceCents: 100,
  unitOriginal: 'UN', unitFactor: 1, dim: 'UN', ...patch,
});

const product = (patch: Partial<ListaCompraProduct>): ListaCompraProduct => ({
  productId: 'p', name: 'Produto', baseUnit: 'UN', categoryName: null,
  dim: 'UN', qtyBase: 1, offers: [], ...patch,
});

describe('melhorOfertaUltimas / precificarLista', () => {
  test('menor entre as últimas; empate vai para a mais recente, depois nome', () => {
    const p = product({
      offers: [
        offer({ storeName: 'Beta', date: '2026-11-10', unitPriceBaseCents: 500 }),
        offer({ storeName: 'Alfa', date: '2026-11-01', unitPriceBaseCents: 500 }),
        offer({ storeName: 'Gama', date: '2026-11-20', unitPriceBaseCents: 600 }),
      ],
    });
    expect(melhorOfertaUltimas(p)?.storeName).toBe('Beta');
    p.offers[0].date = '2026-11-01';
    expect(melhorOfertaUltimas(p)?.storeName).toBe('Alfa');
    expect(melhorOfertaUltimas(product({ offers: [] }))).toBeNull();
  });

  test('subtotal arredonda ao centavo e o total é a soma das linhas', () => {
    const precificada = precificarLista([
      product({
        productId: 'a', qtyBase: 333, baseUnit: 'G', dim: 'G',
        offers: [offer({ unitPriceBaseCents: 0.5, dim: 'G' })],
      }),
      product({
        productId: 'b', qtyBase: 1,
        offers: [offer({ unitPriceBaseCents: 0.4 })],
      }),
      product({ productId: 'c', qtyBase: 2, offers: [] }),
    ]);
    expect(precificada.items.map((i) => i.subtotalCents)).toEqual([167, 0, 0]);
    expect(precificada.totalCents).toBe(167);
    expect(resumoDaLista(precificada)).toEqual({ itens: 3, previstoCents: 167 });
  });
});

describe('última compra por loja (banco)', () => {
  test('antiga barata da mesma loja não entra; mesmo nome com outro CNPJ é outra loja', async () => {
    const { db, services } = await makeCtx();
    const arroz = await services.products.createManualProduct({ name: 'Arroz', baseUnit: 'G' });
    // Assaí (CNPJ 1): antiga R$ 4,00/kg, última R$ 6,00/kg.
    await seedNota(db, {
      store: 'Assaí', cnpj: '11.111.111/0001-11', issuedAt: '2026-10-01T12:00:00.000Z',
      items: [{ qty: 5, unit: 'KG', total: 2000, productId: arroz.id }],
    });
    await seedNota(db, {
      store: 'Assaí', cnpj: '11.111.111/0001-11', issuedAt: '2026-11-10T12:00:00.000Z',
      items: [{ qty: 5, unit: 'KG', total: 3000, productId: arroz.id }],
    });
    // Assaí (CNPJ 2): última R$ 5,50/kg — loja distinta.
    await seedNota(db, {
      store: 'Assaí', cnpj: '22.222.222/0001-22', issuedAt: '2026-11-05T12:00:00.000Z',
      items: [{ qty: 5, unit: 'KG', total: 2750, productId: arroz.id }],
    });
    // Carrefour: última R$ 5,00/kg — a menor entre as últimas.
    await seedNota(db, {
      store: 'Carrefour', issuedAt: '2026-11-01T12:00:00.000Z',
      items: [{ qty: 5, unit: 'KG', total: 2500, productId: arroz.id }],
    });

    const [data] = await services.pantry.getListaCompraData([
      { productId: arroz.id, qtyBase: 5000 },
    ]);
    expect(data.offers).toHaveLength(3);
    const assai1 = data.offers.find((o) => o.cnpj === '11.111.111/0001-11')!;
    expect(assai1.date).toBe('2026-11-10');
    expect(assai1.unitPriceBaseCents).toBeCloseTo(0.6, 6);
    const precificada = precificarLista([data]);
    expect(precificada.items[0].offer?.storeName).toBe('Carrefour');
    expect(precificada.totalCents).toBe(2500);
  });

  test('dimensão e unidade: KG/G, L/ML, DZ, desconto do item e dimensão inferida', async () => {
    const { db, services } = await makeCtx();
    const cafe = await services.products.createManualProduct({ name: 'Café', baseUnit: 'G' });
    const leite = await services.products.createManualProduct({ name: 'Leite', baseUnit: 'ML' });
    const ovos = await services.products.createManualProduct({ name: 'Ovos', baseUnit: 'UN' });
    const semUnidade = await services.products.createManualProduct({ name: 'Banana', baseUnit: null });

    // Café: última da Loja A veio em UN (dimensão errada, ignorada);
    // vale a anterior em KG com desconto: (4000-500)/1000g = 3,5¢/g.
    await seedNota(db, {
      store: 'Loja A', issuedAt: '2026-11-01T12:00:00.000Z',
      items: [{ qty: 1, unit: 'KG', total: 4000, discount: 500, productId: cafe.id }],
    });
    await seedNota(db, {
      store: 'Loja A', issuedAt: '2026-11-10T12:00:00.000Z',
      items: [{ qty: 1, unit: 'UN', total: 999, productId: cafe.id }],
    });
    await seedNota(db, {
      store: 'Loja B', issuedAt: '2026-11-02T12:00:00.000Z',
      items: [{ qty: 500, unit: 'G', total: 2000, productId: cafe.id }],
    });
    // Leite: 2 L por R$ 10,00 (0,5¢/ml) × 900 ml por R$ 5,40 (0,6¢/ml).
    await seedNota(db, {
      store: 'Loja A', issuedAt: '2026-11-01T12:00:00.000Z',
      items: [{ qty: 2, unit: 'L', total: 1000, productId: leite.id }],
    });
    await seedNota(db, {
      store: 'Loja B', issuedAt: '2026-11-02T12:00:00.000Z',
      items: [{ qty: 900, unit: 'ML', total: 540, productId: leite.id }],
    });
    // Ovos: DZ por R$ 12,00 (100¢/un) × UN por R$ 0,90.
    await seedNota(db, {
      store: 'Loja A', issuedAt: '2026-11-01T12:00:00.000Z',
      items: [{ qty: 1, unit: 'DZ', total: 1200, productId: ovos.id }],
    });
    await seedNota(db, {
      store: 'Loja B', issuedAt: '2026-11-02T12:00:00.000Z',
      items: [{ qty: 1, unit: 'UN', total: 90, productId: ovos.id }],
    });
    // Ovos na Loja B: compra mais recente de 0,4 un arredonda para
    // 0 na base — não vira oferta nem bloqueia a anterior da loja.
    await seedNota(db, {
      store: 'Loja B', issuedAt: '2026-11-09T12:00:00.000Z',
      items: [{ qty: 0.4, unit: 'UN', total: 10, productId: ovos.id }],
    });
    // Sem unidade base: a compra válida mais recente (KG) define a
    // dimensão; a anterior em UN de outra loja não mistura.
    await seedNota(db, {
      store: 'Loja B', issuedAt: '2026-11-01T12:00:00.000Z',
      items: [{ qty: 1, unit: 'UN', total: 100, productId: semUnidade.id }],
    });
    await seedNota(db, {
      store: 'Loja A', issuedAt: '2026-11-10T12:00:00.000Z',
      items: [{ qty: 1, unit: 'KG', total: 800, productId: semUnidade.id }],
    });

    const data = await services.pantry.getListaCompraData([
      { productId: cafe.id, qtyBase: 1000 },
      { productId: leite.id, qtyBase: 2000 },
      { productId: ovos.id, qtyBase: 12 },
      { productId: semUnidade.id, qtyBase: 1000 },
    ]);
    const precificada = precificarLista(data);
    expect(precificada.items.map((i) => i.offer?.storeName))
      .toEqual(['Loja A', 'Loja A', 'Loja B', 'Loja A']);
    expect(precificada.items.map((i) => i.subtotalCents))
      .toEqual([3500, 1000, 1080, 800]);
    expect(data[0].offers.find((o) => o.storeName === 'Loja A')?.date).toBe('2026-11-01');
    expect(data[3].dim).toBe('G');
    expect(data[3].offers).toHaveLength(1);
  });
});

describe('exportar: lista + catálogo numa busca, total app = HTML', () => {
  test('mesmo fixture fecha igual no resumo, nas listas salvas e no link', async () => {
    const { db, services } = await makeCtx();
    const arroz = await services.products.createManualProduct({ name: 'Arroz', baseUnit: 'G' });
    const sabonete = await services.products.createManualProduct({ name: 'Sabonete', baseUnit: 'UN' });
    const queijo = await services.products.createManualProduct({ name: 'Queijo', baseUnit: 'UN' });
    const semNota = await services.products.createManualProduct({ name: 'Sem nota', baseUnit: 'UN' });
    const inativo = await services.products.createManualProduct({ name: 'Inativo', baseUnit: 'UN' });
    const automatico = await services.products.createManualProduct({ name: 'Automático', baseUnit: 'UN' });
    await db.runAsync("UPDATE products_catalog SET status = 'INATIVO' WHERE id = ?", [inativo.id]);
    await db.runAsync("UPDATE products_catalog SET origin = 'NFCE' WHERE id = ?", [automatico.id]);

    await seedNota(db, {
      store: 'Assaí', issuedAt: '2026-10-01T12:00:00.000Z',
      items: [
        { qty: 5, unit: 'KG', total: 2000, productId: arroz.id },
        { qty: 1, unit: 'UN', total: 399, productId: sabonete.id },
      ],
    });
    await seedNota(db, {
      store: 'Assaí', issuedAt: '2026-11-10T12:00:00.000Z',
      items: [
        { qty: 5, unit: 'KG', total: 3000, productId: arroz.id },
        { qty: 1, unit: 'UN', total: 499, productId: sabonete.id },
        { qty: 1, unit: 'UN', total: 1000, productId: queijo.id },
      ],
    });
    await seedNota(db, {
      store: 'Carrefour', issuedAt: '2026-11-01T12:00:00.000Z',
      items: [
        { qty: 5, unit: 'KG', total: 2500, productId: arroz.id },
        { qty: 1, unit: 'UN', total: 510, productId: sabonete.id },
      ],
    });
    // Padaria só tem item do catálogo (fora da lista).
    await seedNota(db, {
      store: 'Padaria', issuedAt: '2026-11-03T12:00:00.000Z',
      items: [{ qty: 1, unit: 'UN', total: 800, productId: queijo.id }],
    });

    const listId = await services.shoppingList.create('Feira', [
      { productId: arroz.id, qtyBase: 5000 },
      { productId: sabonete.id, qtyBase: 2 },
      { productId: semNota.id, qtyBase: 1 },
    ]);

    // Total das listas salvas: arroz 2500 + sabonete 2×499 + sem nota 0.
    const summaries = await services.shoppingList.listSummaries();
    expect(summaries[0].estimatedTotalCents).toBe(3498);

    // Exportar inteiro: lista+itens (1 consulta) + lista/catálogo (2).
    const spy = jest.spyOn(db, 'getAllAsync');
    const found = await services.shoppingList.getListWithItems(listId);
    const { items, catalog } = await services.pantry.getListaCompraComCatalogo(
      found!.items.map((it) => ({ productId: it.product_id, qtyBase: it.qty_base })),
    );
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockRestore();
    expect(found!.list.name).toBe('Feira');
    expect(await services.shoppingList.getListWithItems('inexistente')).toBeNull();

    // Catálogo classificado ativo inteiro, sem inativo/automático,
    // reaproveitando as ofertas do item que também está na lista.
    expect(catalog.map((c) => c.productId).sort()).toEqual(
      [arroz.id, sabonete.id, queijo.id, semNota.id].sort(),
    );
    const arrozItem = items.find((i) => i.productId === arroz.id)!;
    const arrozCatalogo = catalog.find((c) => c.productId === arroz.id)!;
    expect(arrozCatalogo.offers).toBe(arrozItem.offers);
    expect(arrozCatalogo.qtyBase).toBe(0);
    expect(arrozItem.qtyBase).toBe(5000);

    const precificada = precificarLista(items);
    const resumo = resumoDaLista(precificada);
    expect(precificada.totalCents).toBe(summaries[0].estimatedTotalCents);
    expect(resumo).toEqual({ itens: 3, previstoCents: 3498 });

    const html = buildListaHtml({
      listId, listName: 'Feira', precificada, resumo, catalog,
    });
    const payload = JSON.parse(html.match(/var DATA=(\{.*\});\nvar KEY=/s)![1]);
    // Preço que nasce: menor última (Carrefour R$ 5,00/kg; Assaí R$ 4,99).
    const arrozHtml = payload.items.find((i: { id: string }) => i.id === arroz.id);
    expect(arrozHtml.price).toBeCloseTo(5, 6);
    expect(arrozHtml.ref).toContain('Carrefour');
    const saboneteHtml = payload.items.find((i: { id: string }) => i.id === sabonete.id);
    expect(saboneteHtml.price).toBeCloseTo(4.99, 6);
    expect(saboneteHtml.ref).toContain('Assaí');
    // Cabeçalho do HTML = total do app.
    const totalLabel = (3498 / 100).toLocaleString('pt-BR', {
      style: 'currency', currency: 'BRL',
    });
    expect(html).toContain(`id="headTotal">${totalLabel}<`);
    // Catálogo inteiro embutido, preço pela mesma regra.
    expect(payload.catalog).toHaveLength(4);
    const queijoHtml = payload.catalog.find((c: { id: string }) => c.id === queijo.id);
    expect(queijoHtml.price).toBeCloseTo(8, 6);
    expect(queijoHtml.ref).toContain('Padaria');
    // Por estabelecimento inclui a loja que só tem item do catálogo.
    const padaria = payload.stores.find(
      (st: { label: string }) => st.label === 'Padaria',
    );
    expect(padaria.prices[queijo.id].price).toBeCloseTo(8, 6);
    expect(padaria.prices[queijo.id].ts).toBe(20261103);
    // Fluxos preservados e campos mortos fora do payload.
    expect(html).toContain('Por estabelecimento');
    expect(html).toContain('Comprados');
    expect(html).toContain('VAI FICANDO');
    expect(html).toContain('no carrinho');
    expect(html).toContain('já está na lista');
    expect(html).toContain('removeRow');
    expect(html).not.toContain('predictedCents');
    expect(html).not.toContain('"chosen"');
    expect(html).not.toContain('"missing"');
    // Script do HTML íntegro (escape errado já gerou página branca).
    const script = html.match(/<script>([\s\S]*)<\/script>/)![1];
    expect(() => new Function(script)).not.toThrow();
  });
});
