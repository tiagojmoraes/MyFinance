/**
 * Mover a data do consolidado arrasta fixa e parcela do grupo junto
 * (antes era só diagnóstico com console.log, sem asserção — rodada 3).
 * Regras travadas aqui:
 *  · a ocorrência da fixa cai no dia novo do grupo;
 *  · a parcela cai no dia novo, empurrada para segunda se cair em
 *    sábado/domingo (regra aprovada de vencimento);
 *  · o Previsto do fim do mês é o mesmo nos dois sentidos:
 *    100.000 − 10.000 (linha do grupo) − 5.000 (fixa) − 10.000 (parcela).
 */
import { makeCtx, seedAccount } from '../helpers';
import { todaySP } from '../../lib/dates';

const empurraFimDeSemana = (ymd: string): string => {
  const d = new Date(`${ymd}T12:00:00Z`);
  const dow = d.getUTCDay();
  if (dow === 6) d.setUTCDate(d.getUTCDate() + 2);
  else if (dow === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

const run = async (startDay: number, toDay: number) => {
  const { db, services } = await makeCtx();
  const month = todaySP().slice(0, 7);
  const d = (n: number) => `${month}-${String(n).padStart(2, '0')}`;
  const acc = await seedAccount(db, 'A', 100000);
  await db.runAsync('UPDATE accounts SET initial_balance_date = NULL');
  const g = await services.transactions.createConsolidatedGroup({ description: 'G', date: d(startDay), accountId: acc,
    lines: [{ direction: 'DEBIT', amountCents: 10000, description: 'l1' }] } as never);
  await services.recurrences.createRule({ description: 'fixa', type: 'EXPENSE', amountCents: 5000, dayOfMonth: startDay, startDate: d(startDay), accountId: acc, groupTransactionId: g!.id } as never);
  await services.installments.createPlan({ description: 'parc', mode: 'DIVIDE_TOTAL', totalCents: 30000, totalInstallments: 3, firstDueDate: d(startDay), purchaseDate: d(startDay), accountId: acc, groupTransactionId: g!.id } as never);
  await services.recurrences.runDueRecurrences(); await services.recurrences.runForecast(); await services.recurrences.ensureForecastThrough(month);
  await services.transactions.updateGroupHeader(g!.id, { date: d(toDay) });
  await services.transactions.promoteDuePendings();
  const out = await services.balance.getDailyBalancesDual(month);
  const occ = await db.getAllAsync<any>("SELECT occurred_on o,status s FROM transactions WHERE recurrence_rule_id IS NOT NULL AND substr(occurred_on,1,7)=?", [month]);
  const ins = await db.getAllAsync<any>("SELECT due_date o,status s FROM installments WHERE substr(due_date,1,7)=?", [month]);

  expect(occ.map((r: any) => r.o)).toEqual([d(toDay)]);
  expect(ins.map((r: any) => r.o)).toEqual([empurraFimDeSemana(d(toDay))]);
  const dias = Object.keys(out.previsto).sort();
  expect(out.previsto[dias[dias.length - 1]]).toBe(75000);
};

test('mover o grupo 10→20 e 20→10 arrasta fixa/parcela e o Previsto fecha igual', async () => {
  await run(10, 20);
  await run(20, 10);
});
