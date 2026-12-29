/**
 * Visão do Orçamento no Resumo do mês (aprovado 2026-12-21) e na
 * tela cheia (repaginada aprovada 2026-12-28): deriva UMA vez do
 * resumo já calculado — pilha de cards no Fluxo e composição por
 * suborçamento na tela cheia. Nenhuma consulta nova e nenhum
 * número recalculado: os totais são os mesmos do resumo (soma dos
 * itens que não compõem o pai, subitens orçados com o resto
 * dobrado no Restante).
 *
 * Selos aprovados 2026-12-28, duas coisas separadas:
 *  · Aberto/Fechado é do MÊS, uma vez só — aberto recebe valor;
 *    virando o mês passa a régua, libera o saldo que não gastou
 *    (não arrasta reserva fantasma) e vira Fechado. A liberação
 *    já é o comportamento do livro (mês fechado não carrega
 *    reserva); aqui só o selo, derivado do mês visto × mês de
 *    hoje — sem estado gravado para dessincronizar.
 *  · Dentro/Fora é de cada orçamento — gastou até a meta ou
 *    estourou; continua valendo depois de fechado, lançamento
 *    retroativo recalcula e o selo acompanha sozinho.
 * Cor pela faixa de uso (2026-12-28): 0–60% verde, 61–95%
 * amarelo, acima de 95% vermelho — passou de 95 já vai estourar,
 * não fica só nos 5% que faltam. Entre 96% e 100% o card já é
 * vermelho, mas o selo continua Dentro até passar de 100%.
 * Percentual de quem estourou é só o quanto passou: +8%, +52% —
 * nunca 108%/152% (ele não gastou 152%, gastou 52% a mais).
 */

import type { BudgetMonthSummary, BudgetSummaryItem } from '../services/BudgetService';

export interface BudgetSubRow {
  key: string;
  categoryId: string;
  name: string;
  icon: string | null;
  budgetCents: number;
  spentCents: number;
  remainingCents: number;
  pct: number;
}

export interface BudgetCategoryGroup {
  name: string;
  categoryId: string;
  icon: string | null;
  amountCents: number;
  spentCents: number;
  remainingCents: number;
  pct: number;
  subs: BudgetSubRow[];
}

/** Aberto/Fechado do mês: mês passado já passou a régua. */
export function budgetMonthClosed(month: string, currentMonth: string): boolean {
  return month < currentMonth;
}

/** Dentro/Fora: estourou é gastar acima da meta (pct > 100). */
export function budgetOver(pct: number): boolean {
  return pct > 100;
}

export type BudgetTone = 'verde' | 'amarelo' | 'vermelho';

/** Faixa de uso que pinta card, barrinha e pílula da lista. */
export function budgetTone(pct: number): BudgetTone {
  if (pct > 95) return 'vermelho';
  if (pct > 60) return 'amarelo';
  return 'verde';
}

/** Percentual como ele lê: estourou mostra só o quanto passou. */
export function budgetPctLabel(pct: number): string {
  return pct > 100 ? `+${pct - 100}%` : `${pct}%`;
}

function subRows(items: BudgetSummaryItem[]): BudgetSubRow[] {
  const withBreakdown = items.filter((i) => i.subBreakdown?.length);
  if (withBreakdown.length > 0) {
    return withBreakdown.flatMap((it) => {
      const subs = it.subBreakdown ?? [];
      const budgeted = subs.filter((x) => x.budgetCents);
      const resto = subs
        .filter((x) => !x.budgetCents)
        .reduce((a, x) => a + x.spentCents, 0);
      return budgeted.map((x) => {
        const spentCents = x.name === 'Restante' ? x.spentCents + resto : x.spentCents;
        const budgetCents = x.budgetCents ?? 0;
        return {
          key: `${it.budgetId}-${x.categoryId}`,
          categoryId: x.categoryId,
          name: x.name,
          icon: x.icon ?? null,
          budgetCents,
          spentCents,
          remainingCents: budgetCents - spentCents,
          pct: budgetCents > 0 ? Math.round((spentCents / budgetCents) * 100) : 0,
        };
      });
    });
  }
  return items.map((it) => ({
    key: it.budgetId,
    categoryId: it.categoryId,
    name: it.label.includes(' ▸ ') ? it.label.split(' ▸ ')[1] : it.label,
    icon: it.icon ?? null,
    budgetCents: it.amountCents,
    spentCents: it.spentCents,
    remainingCents: it.remainingCents,
    pct: it.pct,
  }));
}

export function budgetCategoryGroups(
  summary: BudgetMonthSummary | null
): BudgetCategoryGroup[] {
  if (!summary || summary.items.length === 0) return [];
  const groups = new Map<string, BudgetSummaryItem[]>();
  for (const it of summary.items) {
    const cat = it.label.includes(' ▸ ') ? it.label.split(' ▸ ')[0] : it.label;
    const arr = groups.get(cat);
    if (arr) arr.push(it);
    else groups.set(cat, [it]);
  }
  return Array.from(groups.entries()).map(([name, items]) => {
    let amountCents = 0;
    let spentCents = 0;
    let remainingCents = 0;
    for (const i of items) {
      if (i.partOfParent) continue;
      amountCents += i.amountCents;
      spentCents += i.spentCents;
      remainingCents += i.remainingCents;
    }
    const own = items.find((i) => i.label === name) ?? items[0];
    // Restante por último na composição (é o resíduo, não um item
    // como os outros); os demais na ordem em que o resumo traz.
    const subs = subRows(items).sort((a, b) =>
      (a.name === 'Restante' ? 1 : 0) - (b.name === 'Restante' ? 1 : 0)
    );
    return {
      name,
      categoryId: own?.categoryId ?? '',
      icon: own?.icon ?? null,
      amountCents,
      spentCents,
      remainingCents,
      pct: amountCents > 0 ? Math.round(((amountCents - remainingCents) / amountCents) * 100) : 0,
      subs,
    };
  });
}
