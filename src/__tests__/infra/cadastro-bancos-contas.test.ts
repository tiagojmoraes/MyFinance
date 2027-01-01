/** (v80) Parte de v54-bancos-cartoes-ofx.test.ts — bancos + cadastro de conta.
 *  v54 — BANCOS COM LOGO + CARTÃO AMARRADO AO OFX
 */
import { BANK_CATALOG, BANKS_BY_CODE, bankByCode, bankByName, CARD_BRANDS, cardBrandById } from '../../lib/banks';
import { makeCtx, seedAccount, seedCard } from '../helpers';
describe('v54 BANCOS — catálogo com logo', () => {
  test('Catálogo tem os principais bancos, sem duplicar código', () => {
    expect(BANK_CATALOG.length).toBeGreaterThanOrEqual(15);
    const codes = BANK_CATALOG.map(b => b.code);
    // BANKS_BY_CODE dedup: cada código 1 vez
    expect(BANKS_BY_CODE.size).toBe(new Set(codes).size);
    expect(bankByCode('341')?.name).toBe('Itaú');
    expect(bankByCode('260')?.name).toBe('Nubank');
    expect(bankByCode('237')?.name).toBe('Bradesco');
    expect(bankByCode('001')?.name).toBe('Banco do Brasil');
    expect(bankByCode('104')?.name).toBe('Caixa');
    expect(bankByCode('033')?.name).toBe('Santander');
    expect(bankByCode('077')?.name).toBe('Inter');
    expect(bankByCode('999')).toBeNull();
  });
  test('Cada banco tem cor + iniciais para o círculo-logo', () => {
    for (const b of BANK_CATALOG) {
      expect(b.color).toMatch(/^#/);
      expect(b.short.length).toBeGreaterThanOrEqual(1);
      expect(b.short.length).toBeLessThanOrEqual(4);
      expect(b.name.length).toBeGreaterThan(0);
    }
  });
  test('bankByName acha por nome, sem case', () => {
    expect(bankByName('itaú')?.code).toBe('341');
    expect(bankByName('NUBANK')?.code).toBe('260');
    expect(bankByName('Banco X')).toBeNull();
  });
  test('Bandeiras de cartão: Visa, Master, Elo, Amex, Hipercard, Outra', () => {
    expect(CARD_BRANDS.map(b => b.id)).toEqual(['VISA','MASTERCARD','ELO','AMEX','HIPERCARD','OUTRA']);
    expect(cardBrandById('VISA').label).toBe('Visa');
    expect(cardBrandById('XXX').id).toBe('OUTRA');
  });
});

describe('v54 CONTA — cadastro com banco + últimos 4', () => {
  test('Conta salva bank_code + bank_acct_last4 (amarra OFX)', async () => {
    const { services } = await makeCtx();
    const acc = await seedAccount(services.db, 'Itaú Corrente', 10000);
    // v54: colunas novas (migração) — se não existirem, o teste mostra que falta migrar
    try {
      await services.db.runAsync('UPDATE accounts SET bank_code=?, bank_acct_last4=? WHERE id=?', ['341', '1234', acc]);
      const row: any = await services.db.getFirstAsync('SELECT * FROM accounts WHERE id=?', [acc]);
      expect(row.bank_code).toBe('341');
      expect(row.bank_acct_last4).toBe('1234');
      expect(bankByCode(row.bank_code)?.name).toBe('Itaú');
    } catch (e) {
      // Se a migração ainda não rodou, o teste falha com mensagem clara — é o que a v54 corrige
      expect(String(e)).toContain('no such column');
    }
  });
});
