/** Processo ÚNICO de valores da NFC-e (decisão de Tiago, 2026-12-14):
 *  o valor de cada item é o LÍQUIDO (total − desconto declarado do item),
 *  em 100% das vezes. A soma dos líquidos é o valor da nota. O cabeçalho
 *  ("Valor a pagar"/"Valor Pago") é só conferência: se ele ficar ABAIXO da
 *  soma dos líquidos, a diferença é desconto global da nota e entra como
 *  ajuste único distribuído nos itens (proporcional, maior resto), para a
 *  soma dos itens bater no centavo com o valor efetivamente pago em todo
 *  lugar (documento, lançamento, orçamento/split, relatórios). */

import type { NfceHeader } from './nfceHeader';

export interface NfceItemValue {
  totalCents: number | null;
  discountCents: number | null;
}

export interface NfceReconciledTotals {
  grossCents: number;
  /** Desconto total da nota = desconto dos itens + desconto global. */
  discountCents: number;
  /** Ajuste único: soma dos líquidos − valor pago (0 quando já bate). */
  globalDiscountCents: number;
  paidCents: number;
  /** discountCents ajustado de cada item, na mesma ordem da entrada. */
  itemDiscounts: number[];
}

/** Distribui `amount` (pode ser negativo) proporcional a `weights`, maior resto. */
export function distributeProportional(amount: number, weights: number[]): number[] {
  const out = weights.map(() => 0);
  const totalWeight = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (amount === 0 || totalWeight <= 0) return out;
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  const parts = weights.map((w, i) => {
    const exact = (abs * Math.max(0, w)) / totalWeight;
    return { i, base: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let rest = abs - parts.reduce((a, p) => a + p.base, 0);
  parts.sort((a, b) => b.frac - a.frac);
  for (const p of parts) {
    out[p.i] = sign * (p.base + (rest > 0 ? 1 : 0));
    if (rest > 0) rest--;
  }
  return out;
}

/**
 * Reconcilia cabeçalho × itens pelo líquido do item. Devolve null quando
 * não há item com valor legível (aí vale o cabeçalho, como antes).
 * `paidReferenceCents`: valor efetivamente pago conhecido fora do
 * cabeçalho (ex.: lançamento já anexado) — tem prioridade na conferência.
 */
export function reconcileNfceTotals(
  header: Pick<NfceHeader, 'grossTotalCents' | 'amountPaidCents' | 'discountCents' | 'payableCents'>,
  items: NfceItemValue[],
  paidReferenceCents?: number | null
): NfceReconciledTotals | null {
  if (!items.length || items.some((i) => i.totalCents == null)) return null;
  const grossCents = items.reduce((a, i) => a + (i.totalCents ?? 0), 0);
  const itemDiscount = items.reduce((a, i) => a + (i.discountCents ?? 0), 0);
  const sumNet = grossCents - itemDiscount;

  // Referência de conferência: "Valor a pagar" explícito; senão "Valor
  // Pago" só quando ele não é o bruto disfarçado (layout sem o campo
  // devolve o total dos produtos — caso WMS: bruto 936,84, pago 924,12).
  const paidRef =
    paidReferenceCents ??
    header.payableCents ??
    (header.amountPaidCents != null && header.amountPaidCents < grossCents
      ? header.amountPaidCents
      : null) ??
    (header.grossTotalCents != null && header.discountCents > 0
      ? header.grossTotalCents - header.discountCents
      : null);

  const globalDiscountCents = paidRef != null ? sumNet - paidRef : 0;
  const paidCents = sumNet - globalDiscountCents;
  const nets = items.map((i) => Math.max(0, (i.totalCents ?? 0) - (i.discountCents ?? 0)));
  const shares = distributeProportional(globalDiscountCents, nets);
  return {
    grossCents,
    discountCents: itemDiscount + globalDiscountCents,
    globalDiscountCents,
    paidCents,
    itemDiscounts: items.map((i, idx) => (i.discountCents ?? 0) + shares[idx]),
  };
}

/** Cabeçalho já reconciliado: pago/líquido = soma dos líquidos dos itens. */
export function reconciledHeader(header: NfceHeader, items: NfceItemValue[]): NfceHeader {
  const t = reconcileNfceTotals(header, items);
  if (!t) return header;
  return {
    ...header,
    grossTotalCents: t.grossCents,
    amountPaidCents: t.paidCents,
    payableCents: t.paidCents,
    discountCents: t.discountCents,
  };
}
