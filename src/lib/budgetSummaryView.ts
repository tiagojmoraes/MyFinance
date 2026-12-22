/**
 * Visão do Orçamento no Resumo do mês (aprovado 2026-12-21):
 * deriva UMA vez do resumo já calculado — card pequeno só com as
 * categorias principais e folha com os subitens. Nenhuma consulta
 * nova e nenhum número recalculado: os totais são os mesmos que o
 * card expandido antigo mostrava (soma dos itens que não compõem
 * o pai, subitens orçados com o resto dobrado no Restante).
 */

import type { BudgetMonthSummary, BudgetSummaryItem } from '../services/BudgetService';

export interface BudgetSubRow {
  key: string;
  name: string;
  budgetCents: number;
  spentCents: number;
  remainingCents: number;
  pct: number;
}

export interface BudgetCategoryGroup {
  name: string;
  icon: string | null;
  amountCents: number;
  spentCents: number;
  remainingCents: number;
  pct: number;
  subs: BudgetSubRow[];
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
          name: x.name,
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
    name: it.label.includes(' ▸ ') ? it.label.split(' ▸ ')[1] : it.label,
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
    return {
      name,
      icon: own?.icon ?? null,
      amountCents,
      spentCents,
      remainingCents,
      pct: amountCents > 0 ? Math.round(((amountCents - remainingCents) / amountCents) * 100) : 0,
      subs: subRows(items),
    };
  });
}
