/** v66.1 — Regressão: conta fixa MENSAL com a data movida para outro mês ("este e os próximos").
 *
 *  Caminho exato da tela Lancamento (v66): updateRule → updateSimple → reanchorToOccurrence.
 *  Bug: reanchorToOccurrence ignorava regras mensais (stepMonths <= 1 → return), e a
 *  previsão do mês de destino (recriada pelo updateRule no dia novo) ficava na MESMA
 *  data da ocorrência movida — duplicata no Fluxo.
 */

import { makeCtx, seedAccount } from '../helpers';

const TODAY = '2026-12-03';

async function seedMensal(services: Awaited<ReturnType<typeof makeCtx>>['services'], acc: string) {
  const rule = await services.recurrences.createRule({
    description: 'Aluguel',
    type: 'EXPENSE',
    amountCents: 150000,
    dayOfMonth: 15,
    startDate: '2026-12-15',
    accountId: acc,
  });
  await services.recurrences.runForecast(3, TODAY);
  return rule.id;
}

const ruleTx = (services: Awaited<ReturnType<typeof makeCtx>>['services'], ruleId: string) =>
  services.db.getAllAsync<{ id: string; occurred_on: string; status: string }>(
    'SELECT id, occurred_on, status FROM transactions WHERE recurrence_rule_id = ? AND status != ? ORDER BY occurred_on',
    [ruleId, 'VOIDED']
  );

describe('reanchorToOccurrence — regra mensal com data movida para outro mês', () => {
  test('não duplica a ocorrência no mês de destino e reancora a cadência', async () => {
    const { services } = await makeCtx();
    const acc = await seedAccount(services.db, 'Banco', 0);
    const ruleId = await seedMensal(services, acc);

    const dez = (await ruleTx(services, ruleId)).find((t) => t.occurred_on === '2026-12-15');
    expect(dez).toBeDefined();

    // Mesma sequência de lancamento.tsx (escopo "este e os próximos", 15/12 → 05/01/2027)
    await services.recurrences.updateRule(ruleId, {
      amountCents: 150000,
      description: 'Aluguel',
      dayOfMonth: 5,
      fromMonth: '2026-12',
    });
    await services.transactions.updateSimple(dez!.id, {
      description: 'Aluguel',
      amountCents: 150000,
      date: '2027-01-05',
      type: 'EXPENSE',
      accountId: acc,
    });
    await services.recurrences.reanchorToOccurrence(ruleId, dez!.id);

    await services.recurrences.ensureForecastThrough('2027-03', TODAY);
    const rows = await ruleTx(services, ruleId);
    const dates = rows.map((r) => r.occurred_on);

    // 05/01/2027 aparece UMA vez (a ocorrência movida)
    expect(dates.filter((d) => d === '2027-01-05')).toHaveLength(1);
    // nada volta para dezembro/2026
    expect(dates.filter((d) => d.startsWith('2026-12'))).toHaveLength(0);
    // cadência segue mensal no dia 5 a partir da ocorrência movida
    expect(dates).toEqual(['2027-01-05', '2027-02-05', '2027-03-05']);

    const rule = await services.db.getFirstAsync<{ start_date: string; day_of_month: number }>(
      'SELECT start_date, day_of_month FROM recurrence_rules WHERE id = ?',
      [ruleId]
    );
    expect(rule!.start_date).toBe('2027-01-05');
    expect(rule!.day_of_month).toBe(5);
  });

  test('mudança de dia DENTRO do mesmo mês segue como antes (sem reancorar)', async () => {
    const { services } = await makeCtx();
    const acc = await seedAccount(services.db, 'Banco', 0);
    const ruleId = await seedMensal(services, acc);

    const dez = (await ruleTx(services, ruleId)).find((t) => t.occurred_on === '2026-12-15');
    expect(dez).toBeDefined();

    await services.recurrences.updateRule(ruleId, {
      amountCents: 150000,
      description: 'Aluguel',
      dayOfMonth: 20,
      fromMonth: '2026-12',
    });
    await services.transactions.updateSimple(dez!.id, {
      description: 'Aluguel',
      amountCents: 150000,
      date: '2026-12-20',
      type: 'EXPENSE',
      accountId: acc,
    });
    await services.recurrences.reanchorToOccurrence(ruleId, dez!.id);

    const dates = (await ruleTx(services, ruleId)).map((r) => r.occurred_on);
    expect(dates).toEqual(['2026-12-20', '2027-01-20', '2027-02-22', '2027-03-22']); // 20/02 e 20/03 sáb → segunda
  });
});
