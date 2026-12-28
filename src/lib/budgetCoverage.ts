/**
 * Cobertura única do orçamento (rodada 4 da refatoração, 2026-12-28):
 * categoria -> orçamento vigente no mês, numa fonte só.
 *
 * Antes cada consumidor montava a sua: o resumo cobria a subárvore
 * inteira (e a categoria-pai inteira quando o orçamento era de
 * subcategoria, via cabeçalho sintético/Restante), a transitória e o
 * ajuste do Fluxo repetiam o mesmo BFS em `coveredByForMonth`/
 * `coveredBudgetIds`, e o compromisso futuro casava só a categoria
 * EXATA do orçamento — parcela/fatura em subcategoria sem teto
 * próprio (ou direto na pai) escapava do abatimento e inflava a
 * capacidade da Programação. Caso real do backup de 2026-12-28:
 * fatura vencendo em jan/2027 com R$ 1.064,50 em "Compra Mensal"
 * (pai, sem orçamento) + R$ 4,92 em Padaria = R$ 1.069,42, que a
 * transitória já segurava em dez/2026, mas o compromisso de
 * jan/2027 era zero.
 *
 * Regra única, igual à que o resumo já aplicava:
 *  · orçamento numa categoria cobre ela e TODOS os descendentes;
 *  · orçamento numa subcategoria cobre a categoria-pai INTEIRA
 *    (pai + todas as irmãs): o total do resumo é o cabeçalho
 *    sintético da pai somando tudo, e o Restante é o resíduo dela;
 *  · teto da pai com subcategorias orçadas: as subs compõem a pai
 *    (partOfParent) e não somam de novo no total — quem soma no
 *    total é `budgetsForTotal` (Relatórios) e os itens de topo do
 *    resumo, pela mesma definição daqui;
 *  · "Restante" compõe o resíduo: ele mesmo + a pai + as
 *    subcategorias sem orçamento próprio.
 *
 * Quem chama passa os orçamentos ATIVOS vigentes no mês (vigência
 * por `budget_versions` continua no BudgetService) e as categorias;
 * aqui não há banco nem data — só a árvore.
 */

export interface BudgetCoverageCat {
  id: string;
  /** BudgetService usa `parent_id`; Relatórios, `parentId`. */
  parent_id?: string | null;
  parentId?: string | null;
  name?: string | null;
}

export interface BudgetCoverageBudget {
  category_id: string;
  category_name?: string;
  amount_cents: number;
}

export interface BudgetCoverage<B extends BudgetCoverageBudget> {
  /** Orçamentos ativos do mês, na ordem recebida. */
  budgets: B[];
  budgetByCat: Map<string, B>;
  parentOf: Map<string, string | null>;
  nameOf: Map<string, string>;
  /** Categoria coberta -> categoria do orçamento que a cobre
   *  (primeiro orçamento que alcança, ordem recebida — mesma
   *  atribuição que a transitória já gravava). */
  coveredBy: Map<string, string>;
  /** Conjunto coberto: é ele que resumo/transitória/ajuste/
   *  compromisso futuro consultam. */
  coveredIds: Set<string>;
  /** Pai -> orçamentos ativos das subcategorias dele. */
  subBudgetsByParent: Map<string, B[]>;
  /** Pais sem orçamento próprio mas com subcategorias orçadas
   *  (cabeçalho sintético do resumo), na ordem em que aparecem. */
  syntheticParents: Array<{ parentId: string; subs: B[] }>;
  /** Orçamentos que somam no total do mês: subcategoria de pai
   *  também orçada fica fora (o teto da pai já a contém); sem pai
   *  orçada, as subs somam (cabeçalho sintético = soma delas). */
  budgetsForTotal: B[];
  /** Descendentes (sem a própria), BFS na ordem das categorias. */
  subtreeOf: (categoryId: string) => string[];
  /** Categorias cujo gasto compõe o item: ele + subárvore; no
   *  Restante, ele + resíduo da pai. */
  itemCategoryIds: (categoryId: string) => string[];
  /** Resíduo do Restante sem ele mesmo: pai + subcategorias sem
   *  orçamento próprio (vazio fora do Restante). */
  residueCategoryIds: (categoryId: string) => string[];
  /** Orçamento da categoria-pai, quando ela também é orçada. */
  parentBudgetOf: (budget: B) => B | undefined;
}

export function budgetCoverage<B extends BudgetCoverageBudget>(
  budgets: B[],
  catRows: BudgetCoverageCat[]
): BudgetCoverage<B> {
  const parentOf = new Map<string, string | null>();
  const nameOf = new Map<string, string>();
  const childrenOf = new Map<string, string[]>();
  for (const c of catRows) {
    const pid = c.parent_id ?? c.parentId ?? null;
    parentOf.set(c.id, pid);
    nameOf.set(c.id, c.name ?? '');
    if (!pid) continue;
    const arr = childrenOf.get(pid) ?? [];
    arr.push(c.id);
    childrenOf.set(pid, arr);
  }
  const subtreeOf = (categoryId: string): string[] => {
    const out: string[] = [];
    const queue = [...(childrenOf.get(categoryId) ?? [])];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      out.push(cur);
      queue.push(...(childrenOf.get(cur) ?? []));
    }
    return out;
  };

  const budgetByCat = new Map(budgets.map((b) => [b.category_id, b]));
  const subBudgetsByParent = new Map<string, B[]>();
  for (const b of budgets) {
    const pid = parentOf.get(b.category_id);
    if (!pid) continue;
    const arr = subBudgetsByParent.get(pid) ?? [];
    arr.push(b);
    subBudgetsByParent.set(pid, arr);
  }
  const syntheticParents = [...subBudgetsByParent.entries()]
    .filter(([pid]) => !budgetByCat.has(pid))
    .map(([parentId, subs]) => ({ parentId, subs }));
  const budgetsForTotal = budgets.filter((b) => {
    const pid = parentOf.get(b.category_id);
    return !(pid && budgetByCat.has(pid));
  });

  // Cobertura: raízes de cada orçamento (a categoria dele e, se for
  // subcategoria, a pai inteira) expandidas pela subárvore. BFS e
  // "primeiro que alcança" idênticos ao coveredByForMonth anterior,
  // para a atribuição gravada na transitória não mudar à toa.
  const coveredBy = new Map<string, string>();
  for (const b of budgets) {
    const roots = [b.category_id];
    const pid = parentOf.get(b.category_id);
    if (pid) roots.push(pid);
    const queue = [...roots];
    const seen = new Set<string>();
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      if (!coveredBy.has(id)) coveredBy.set(id, b.category_id);
      queue.push(...(childrenOf.get(id) ?? []));
    }
  }

  const residueCategoryIds = (categoryId: string): string[] => {
    const pid = parentOf.get(categoryId);
    if (!pid || nameOf.get(categoryId) !== 'Restante') return [];
    return [pid, ...subtreeOf(pid).filter((cid) => cid !== categoryId && !budgetByCat.has(cid))];
  };
  const itemCategoryIds = (categoryId: string): string[] => {
    const residue = residueCategoryIds(categoryId);
    return residue.length > 0
      ? [categoryId, ...residue]
      : [categoryId, ...subtreeOf(categoryId)];
  };

  return {
    budgets,
    budgetByCat,
    parentOf,
    nameOf,
    coveredBy,
    coveredIds: new Set(coveredBy.keys()),
    subBudgetsByParent,
    syntheticParents,
    budgetsForTotal,
    subtreeOf,
    itemCategoryIds,
    residueCategoryIds,
    parentBudgetOf: (budget) => {
      const pid = parentOf.get(budget.category_id);
      return pid ? budgetByCat.get(pid) : undefined;
    },
  };
}
