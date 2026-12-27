import type { ListaCompraOffer, ListaCompraProduct } from '../services/PantryService';

export interface CestaItem {
  product: ListaCompraProduct;
  offer: ListaCompraOffer | null;
  /** Referência mais recente fora da loja escolhida, quando falta preço nela. */
  reference: ListaCompraOffer | null;
  subtotalCents: number;
}

export interface CestaLoja {
  key: string;
  storeName: string;
  covered: number;
  totalItems: number;
  totalCents: number;
  items: CestaItem[];
}

export interface CestaEscolhida {
  chosen: CestaLoja | null;
  ranking: CestaLoja[];
  /** Sem nenhuma oferta em lugar nenhum (ou todos, se não há loja). */
  missing: CestaItem[];
  totalCents: number;
}

const storeKey = (o: ListaCompraOffer) => `${o.cnpj ?? '_'}::${o.storeName}`;

/**
 * Regra da cesta inteira: um estabelecimento só para a lista toda.
 * Para cada loja soma quantidade × última compra DAQUELA loja, item uma
 * vez só. Ganha quem cobre mais itens; empatou cobertura, menor total.
 * Loja faltando item nunca vence só por somar menos coisa.
 */
export function escolherCesta(data: ListaCompraProduct[]): CestaEscolhida {
  const stores = new Map<string, { storeName: string; byProduct: Map<string, ListaCompraOffer> }>();
  for (const p of data) {
    for (const o of p.offers) {
      const key = storeKey(o);
      const store = stores.get(key) ?? { storeName: o.storeName, byProduct: new Map() };
      if (!store.byProduct.has(p.productId)) store.byProduct.set(p.productId, o);
      stores.set(key, store);
    }
  }

  const ranking: CestaLoja[] = [...stores.entries()].map(([key, store]) => {
    const items: CestaItem[] = data.map((p) => {
      const offer = store.byProduct.get(p.productId) ?? null;
      const reference = offer ? null
        : p.offers.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null;
      return {
        product: p,
        offer,
        reference,
        subtotalCents: offer ? p.qtyBase * offer.unitPriceBaseCents : 0,
      };
    });
    return {
      key,
      storeName: store.storeName,
      covered: items.filter((i) => i.offer).length,
      totalItems: data.length,
      totalCents: items.reduce((a, i) => a + i.subtotalCents, 0),
      items,
    };
  }).sort((a, b) => b.covered - a.covered || a.totalCents - b.totalCents || a.storeName.localeCompare(b.storeName));

  const chosen = ranking[0] ?? null;
  return {
    chosen,
    ranking,
    missing: chosen ? chosen.items.filter((i) => !i.offer)
      : data.map((p) => ({ product: p, offer: null, reference: null, subtotalCents: 0 })),
    totalCents: chosen?.totalCents ?? 0,
  };
}
