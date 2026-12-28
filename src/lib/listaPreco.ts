import type { ListaCompraOffer, ListaCompraProduct } from '../services/PantryService';

/**
 * Regra única de preço da lista de compra (Tiago, rodada 2):
 * para cada item, vale a ÚLTIMA compra em cada mercado/loja e,
 * entre essas últimas, a mais barata. Preço antigo mais barato da
 * mesma loja não entra — a oferta de cada loja já é só a última
 * (contrato do PantryService.getListaCompraData).
 *
 * É a fonte única do app (preview e total das listas salvas) e do
 * link/HTML (preço que nasce na linha, catálogo e Por
 * estabelecimento): nenhum outro lugar escolhe preço nem monta
 * chave de loja.
 */

export interface ItemListaPrecificado {
  product: ListaCompraProduct;
  /** Menor entre as últimas compras por loja; null = sem compra conhecida. */
  offer: ListaCompraOffer | null;
  /** Centavos inteiros: total da lista é a soma das linhas exibidas. */
  subtotalCents: number;
}

export interface ListaPrecificada {
  items: ItemListaPrecificado[];
  totalCents: number;
}

/** Identidade da loja: CNPJ + nome (mesmo nome, CNPJ diferente = outra loja). */
export const chaveLoja = (o: ListaCompraOffer): string => `${o.cnpj ?? '_'}::${o.storeName}`;

/**
 * Menor última compra do item. Empate de preço: a última mais
 * recente; persistindo, nome da loja (A→Z) e CNPJ — sempre a mesma
 * loja no app, no preço que nasce e no Por estabelecimento.
 */
export function melhorOfertaUltimas(
  product: Pick<ListaCompraProduct, 'offers'>,
): ListaCompraOffer | null {
  let best: ListaCompraOffer | null = null;
  for (const o of product.offers) {
    if (!best
      || o.unitPriceBaseCents < best.unitPriceBaseCents
      || (o.unitPriceBaseCents === best.unitPriceBaseCents
        && (o.date > best.date
          || (o.date === best.date
            && (o.storeName.localeCompare(best.storeName, 'pt-BR') < 0
              || (o.storeName === best.storeName
                && (o.cnpj ?? '') < (best.cnpj ?? ''))))))) {
      best = o;
    }
  }
  return best;
}

/** Precifica a lista inteira pela regra única, uma vez só. */
export function precificarLista(data: ListaCompraProduct[]): ListaPrecificada {
  const items = data.map((product) => {
    const offer = melhorOfertaUltimas(product);
    return {
      product,
      offer,
      subtotalCents: offer ? Math.round(product.qtyBase * offer.unitPriceBaseCents) : 0,
    };
  });
  return { items, totalCents: items.reduce((a, i) => a + i.subtotalCents, 0) };
}

/** Resumo que acompanha o link: sai da lista já precificada, sem recalcular. */
export function resumoDaLista(
  precificada: ListaPrecificada,
): { itens: number; previstoCents: number } {
  return { itens: precificada.items.length, previstoCents: precificada.totalCents };
}
