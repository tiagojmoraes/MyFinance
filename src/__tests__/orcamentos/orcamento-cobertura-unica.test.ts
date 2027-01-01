/**
 * Rodada 4 da refatoração (2026-12-28) — COBERTURA ÚNICA do orçamento.
 *
 * Antes: resumo cobria a subárvore (e a pai inteira quando o orçamento
 * era de subcategoria), transitória/ajuste repetiam o BFS, e o
 * compromisso futuro casava só a categoria EXATA do orçamento —
 * parcela/fatura em subcategoria sem teto próprio, ou direto na pai,
 * escapava do abatimento do mês futuro e inflava a capacidade da
 * Programação. Caso real (backup 2026-12-28): fatura de jan/2027 com
 * R$ 1.064,50 em "Compra Mensal" (pai sem orçamento) + R$ 4,92 em
 * Padaria = R$ 1.069,42 — a transitória já segurava, o compromisso
 * era zero. Agora todos consultam `budgetCoverage`.
 */
import { makeCtx, seedAccount, seedCard } from '../helpers';
import { todaySP, monthAdd, monthOf, lastDayNumberOf } from '../../lib/dates';
import { budgetCoverage } from '../../lib/budgetCoverage';

describe('cobertura única — definição (budgetCoverage)', () => {
  const cats = [
    { id: 'pai', parent_id: null, name: 'Compra Mensal' },
    { id: 'fvl', parent_id: 'pai', name: 'FVL' },
    { id: 'padaria', parent_id: 'pai', name: 'Padaria' },
    { id: 'restante', parent_id: 'pai', name: 'Restante' },
    { id: 'outra', parent_id: null, name: 'Lazer' },
  ];

  test('só subcategorias orçadas: pai inteira coberta, cabeçalho sintético, subs somam no total', () => {
    const cov = budgetCoverage([
      { category_id: 'fvl', amount_cents: 60_000 },
      { category_id: 'restante', amount_cents: 60_000 },
    ], cats);
    expect([...cov.coveredIds].sort()).toEqual(['fvl', 'padaria', 'pai', 'restante']);
    expect(cov.syntheticParents.map((s) => s.parentId)).toEqual(['pai']);
    expect(cov.budgetsForTotal.map((b) => b.category_id)).toEqual(['fvl', 'restante']);
    // Restante = ele + pai + irmã sem orçamento (Padaria); FVL fora.
    expect(cov.itemCategoryIds('restante').sort()).toEqual(['padaria', 'pai', 'restante']);
    expect(cov.itemCategoryIds('fvl')).toEqual(['fvl']);
    expect(cov.itemCategoryIds('pai').sort()).toEqual(['fvl', 'padaria', 'pai', 'restante']);
  });

  test('pai orçada com sub orçada: teto da pai manda, sub não soma de novo no total', () => {
    const cov = budgetCoverage([
      { category_id: 'pai', amount_cents: 100_000 },
      { category_id: 'fvl', amount_cents: 60_000 },
    ], cats);
    expect([...cov.coveredIds].sort()).toEqual(['fvl', 'padaria', 'pai', 'restante']);
    expect(cov.syntheticParents).toEqual([]);
    expect(cov.budgetsForTotal.map((b) => b.category_id)).toEqual(['pai']);
    expect(cov.parentBudgetOf(cov.budgets[1])?.category_id).toBe('pai');
  });
});

describe('cobertura única — compromisso futuro (só fatura à vista; parcelado fora)', () => {
  test('parcela em conta não compõe: compromisso futuro zero (regra 2026-12-31)', async () => {
    const { db, services } = await makeCtx();
    const acc = await seedAccount(db, 'Conta', 700_000);
    const pai = await services.categories.create({ name: 'Casa Cobertura', direction: 'DEBIT' });
    const sub = await services.categories.create({ name: 'Lavanderia Cobertura', direction: 'DEBIT', parentId: pai.id });
    await services.budgets.save(pai.id, 230_000);

    const hoje = monthOf(todaySP());
    const futuro = monthAdd(hoje, 1);
    await services.installments.createPlan({
      description: 'Parcelado sub sem teto',
      mode: 'FIXED_PER_MONTH',
      fixedAmountCents: 50_000,
      totalInstallments: 2,
      firstDueDate: `${hoje}-15`,
      accountId: acc,
      categoryId: sub.id,
    });

    // Parcelado é dívida assumida: não abate o orçamento futuro.
    expect(await services.budgets.getFutureDueCommitmentCents(futuro)).toBe(0);
  });

  test('fatura com compra direto na pai (só subs orçadas): abate no vencimento, igual à transitória', async () => {
    const { db, services } = await makeCtx();
    const acc = await seedAccount(db, 'Conta', 700_000);
    const pai = await services.categories.create({ name: 'Compra Cobertura', direction: 'DEBIT' });
    const fvl = await services.categories.create({ name: 'FVL Cobertura', direction: 'DEBIT', parentId: pai.id });
    const restante = await services.categories.create({ name: 'Restante', direction: 'DEBIT', parentId: pai.id });
    await services.budgets.save(fvl.id, 60_000);
    await services.budgets.save(restante.id, 60_000);

    const hoje = monthOf(todaySP());
    const futuro = monthAdd(hoje, 1);
    const card = await seedCard(db, acc, 'Cartão Cobertura', 15, 10);
    await services.transactions.createCardExpense({
      description: 'Mercado na pai',
      amountCents: 106_942,
      cardId: card,
      date: `${hoje}-10`,
      categoryId: pai.id,
    });

    // Resumo já contava no cabeçalho sintético; transitória já segurava;
    // o compromisso do mês do vencimento é o MESMO valor, sem dobrar.
    const sum = await services.budgets.getMonthSummary(hoje);
    expect(sum.spentCents).toBe(106_942);
    expect(await services.budgets.getTransitoryClosingAdjustCents(hoje)).toBe(-106_942);
    expect(await services.budgets.getFutureDueCommitmentCents(futuro)).toBe(106_942);
  });

  test('split NFC-e parcial: compromisso conta só a parte coberta, igual a resumo e transitória', async () => {
    const { db, services } = await makeCtx();
    const acc = await seedAccount(db, 'Conta', 700_000);
    const pai = await services.categories.create({ name: 'Compra Split', direction: 'DEBIT' });
    const fvl = await services.categories.create({ name: 'FVL Split', direction: 'DEBIT', parentId: pai.id });
    const lazer = await services.categories.create({ name: 'Lazer Split', direction: 'DEBIT' });
    await services.budgets.save(fvl.id, 60_000);

    const hoje = monthOf(todaySP());
    const futuro = monthAdd(hoje, 1);
    const card = await seedCard(db, acc, 'Cartão Split', 15, 10);
    const compra = await services.transactions.createCardExpense({
      description: 'Nota mista',
      amountCents: 10_000,
      cardId: card,
      date: `${hoje}-10`,
      categoryId: pai.id,
    });
    await db.runAsync(
      `INSERT INTO nfce_documents (access_key, transaction_id, budget_split_json) VALUES (?, ?, ?)`,
      ['1'.repeat(44), compra.id, JSON.stringify([
        { categoryId: fvl.id, cents: 6_000 },
        { categoryId: lazer.id, cents: 4_000 },
      ])]
    );

    const sum = await services.budgets.getMonthSummary(hoje);
    expect(sum.spentCents).toBe(6_000);
    expect(await services.budgets.getTransitoryClosingAdjustCents(hoje)).toBe(-6_000);
    expect(await services.budgets.getFutureDueCommitmentCents(futuro)).toBe(6_000);
  });

  test('vigência manda: orçamento desligado no mês do vencimento não abate', async () => {
    const { db, services } = await makeCtx();
    const acc = await seedAccount(db, 'Conta', 700_000);
    const pai = await services.categories.create({ name: 'Casa Vigência', direction: 'DEBIT' });
    const sub = await services.categories.create({ name: 'Sub Vigência', direction: 'DEBIT', parentId: pai.id });
    const hoje = monthOf(todaySP());
    const futuro = monthAdd(hoje, 1);
    const budgetId = await services.budgets.save(pai.id, 230_000, hoje);
    const card = await seedCard(db, acc, 'Cartão Vigência', 15, 10);
    await services.transactions.createCardExpense({
      description: 'Compra à vista vigência',
      amountCents: 50_000,
      cardId: card,
      date: `${hoje}-10`,
      categoryId: sub.id,
    });
    expect(await services.budgets.getFutureDueCommitmentCents(futuro)).toBe(50_000);

    await services.budgets.setActive(budgetId, false, futuro);
    expect(await services.budgets.getFutureDueCommitmentCents(futuro)).toBe(0);
    // Mês corrente continua como estava (vigência não reescreve o passado).
    const sumHoje = await services.budgets.getMonthSummary(hoje);
    expect(sumHoje.budgetedCents).toBe(230_000);
  });
});

describe('cobertura única — ajuste do Fluxo na irmã sem teto', () => {
  test('despesa fora do escopo em subcategoria sem orçamento, só irmã orçada: ajuste segura', async () => {
    const { db, services } = await makeCtx();
    const accFora = await seedAccount(db, 'Fora do escopo', 100_000);
    const accEscopo = await seedAccount(db, 'Escopo', 100_000);
    const pai = await services.categories.create({ name: 'Compra Ajuste', direction: 'DEBIT' });
    const fvl = await services.categories.create({ name: 'FVL Ajuste', direction: 'DEBIT', parentId: pai.id });
    const padaria = await services.categories.create({ name: 'Padaria Ajuste', direction: 'DEBIT', parentId: pai.id });
    await services.budgets.save(fvl.id, 60_000);

    const hoje = monthOf(todaySP());
    await services.transactions.createAccountExpense({
      description: 'Pão', amountCents: 4_92, accountId: accFora, categoryId: padaria.id, date: `${hoje}-05`,
    });
    const adj = await services.budgets.getMonthFluxAdjust(hoje, [accEscopo]);
    const fim = `${hoje}-${String(lastDayNumberOf(hoje)).padStart(2, '0')}`;
    expect((adj.previsto[fim] ?? 0) + (adj.efetivado[fim] ?? 0)).toBe(-492);
  });
});
