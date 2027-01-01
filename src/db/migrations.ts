/**
 * Banco: baseline v122 + migrations futuras (faxina 2026-12-31).
 *
 * - Banco novo: nasce direto no schema v122 (src/db/schema.ts),
 *   com a tabela de unidades da nota semeada. Sem dado pessoal.
 * - Banco em v122: abre igual, nada roda.
 * - Banco atrás de v122 (ex.: backup antigo restaurado): reconcilia
 *   só a ESTRUTURA — cria tabela/coluna/índice/trigger que falta e
 *   marca v122. Nunca apaga dado. As migrations de dado antigas
 *   (classificações pessoais etc.) não são reexecutadas: pendente
 *   antigo continua pendente para classificar na tela.
 * - Migration nova: entra em MIGRATIONS com versão > 122, uma por
 *   vez, dentro de transação (como sempre foi).
 */

import type { DbDriver } from './types';
import {
  BASELINE_VERSION,
  BASELINE_TABLES_SQL,
  BASELINE_INDEXES_SQL,
  BASELINE_COLUMNS,
  LEDGER_DIRTY_MODULE_TRIGGERS_SQL,
} from './schema';
import { NFCE_UNIT_TABLE_SEED } from '../parsers/nfceText';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  fn?: (driver: DbDriver) => Promise<void>;
}


/**
 * v10 — LIMPEZA DE DADOS (regra pedida pelo usuário):
 * ZERA todos os lançamentos e movimentações (transações, movimentos, faturas,
 * pagamentos, parcelas, planos, recorrências, importações bancárias) e MANTÉM
 * INTOCADOS os cadastros base: CARTÕES, CONTAS e CATEGORIAS.
 * NFC-e reais, despensa e catálogo de produtos também são preservados.
 */
export const CLEAR_MOVEMENTS_SQL = /* sql */ `
-- 1. Libera referências cruzadas (FKs) antes de apagar
UPDATE nfce_documents SET transaction_id = NULL;
UPDATE pantry_ledger SET transaction_id = NULL;
UPDATE installment_plans SET original_transaction_id = NULL;
-- v42: as ocorrências da POUPANÇA saem junto com os lançamentos (ver
-- CLEAR_SAVINGS_SQL — roda SÓ quando a tabela já existe, porque este SQL
-- também roda em banco NOVO pela migração v7, antes da v42 criar as tabelas).

-- 1.5 v14 (bug 1): referências que apontam PARA recurrence_rules têm de sair
--  ANTES do DELETE das regras (transactions.recurrence_rule_id → rules) e a
--  AUTORREFERÊNCIA parent_transaction_id (linhas do consolidado) antes do
--  DELETE das transações — sem isso a limpeza falhava com
--  FOREIGN KEY constraint failed quando existia grupo consolidado/conta fixa.
UPDATE transactions SET recurrence_rule_id = NULL;
UPDATE transactions SET parent_transaction_id = NULL;

-- 2. Movimentações (ordem respeita as FKs — foreign_keys = ON)
DELETE FROM financial_moves;
DELETE FROM invoice_items;
DELETE FROM invoice_payments;
DELETE FROM installments;
DELETE FROM installment_plans;
DELETE FROM invoices;
DELETE FROM recurrence_exclusions;
DELETE FROM recurrence_rules;
DELETE FROM transactions;
-- v19 (pedido do usuário): NFC-e SALVAS também saem — documentos, itens e o
-- vínculo de estoque (ledger) que veio delas. pantry_ledger aponta para
-- nfce_items (FK), então sai ANTES; a despensa (pantry_stock) fica intacta.
DELETE FROM pantry_ledger WHERE nfce_item_id IS NOT NULL;
DELETE FROM nfce_items;
DELETE FROM nfce_documents;
-- CARTÕES (cards), CONTAS (accounts) e CATEGORIAS (categories) permanecem.
`;

/**
 * v14 (bug 1): complemento da limpeza para bancos que JÁ passaram pela
 * migração v11 (colunas group_transaction_id — vínculo do fixo/parcelado com
 * o grupo consolidado). Executado condicionalmente pelo clearLancamentos
 * (a migração v7 usa o SQL base, onde essas colunas ainda não existem).
 */
export const CLEAR_GROUP_LINKS_SQL = /* sql */ `
UPDATE recurrence_rules SET group_transaction_id = NULL;
UPDATE installment_plans SET group_transaction_id = NULL;
`;

/**
 * v42 — complemento da limpeza para as tabelas da POUPANÇA: as ocorrências
 * (previsões/estimativas e suas transferências) saem junto com os
 * lançamentos; os PLANOS de poupança são cadastro e permanecem (a previsão
 * dos meses futuros é regenerada sozinha pelo SavingsService). Executado
 * condicionalmente pelo clearLancamentos — este SQL NÃO pode entrar no
 * CLEAR_MOVEMENTS_SQL, que também roda em banco NOVO (migração v7) antes da
 * v42 criar as tabelas.
 */
export const CLEAR_SAVINGS_SQL = /* sql */ `
DELETE FROM savings_entries;
`;

/** Migrations futuras (> 122). */
export const MIGRATIONS: Migration[] = [
  {
    version: 123,
    name: 'remove tabelas OFX mortas',
    sql: `DROP TABLE IF EXISTS ofx_statement_lines;
DROP TABLE IF EXISTS ofx_imports;`,
  },
  {
    // Desempenho: salvar item da Programação (ou plano de poupança)
    // sujava o livro desde 0000-00 e recalculava 25–36 meses. Os
    // gatilhos novos sujam só do primeiro mês afetável (mês corrente
    // ou start_month futuro; mês de criação do plano) — impacto
    // continua visível na hora, passado fechado intocado.
    version: 124,
    name: 'gatilhos Programacao/Poupanca sujam so do mes afetavel',
    sql: `DROP TRIGGER IF EXISTS trg_ledger_dirty_savings_plans_delete;
DROP TRIGGER IF EXISTS trg_ledger_dirty_savings_plans_insert;
DROP TRIGGER IF EXISTS trg_ledger_dirty_savings_plans_update;
DROP TRIGGER IF EXISTS trg_ledger_dirty_wishlist_items_delete;
DROP TRIGGER IF EXISTS trg_ledger_dirty_wishlist_items_insert;
DROP TRIGGER IF EXISTS trg_ledger_dirty_wishlist_items_update;
${LEDGER_DIRTY_MODULE_TRIGGERS_SQL}`,
  },
];

/** Semeia a tabela de unidades da nota (estrutural, sem dado pessoal). */
async function seedUnitConversions(driver: DbDriver): Promise<void> {
  for (const seed of NFCE_UNIT_TABLE_SEED) {
    await driver.runAsync(
      `INSERT INTO nfce_unit_conversions (unit_token, base_unit, factor, confirmed, updated_at)
       VALUES (?, ?, ?, ?, NULL)
       ON CONFLICT(unit_token) DO NOTHING`,
      [seed.token, seed.base, seed.factor, seed.confirmed] as never
    );
  }
}

/**
 * Traz qualquer banco (novo ou atrás de v122) para o baseline,
 * só estrutura: cria o que falta, nunca apaga nem altera dado.
 */
async function applyBaseline(driver: DbDriver): Promise<void> {
  await driver.transactionAsync(async () => {
    await driver.execAsync(BASELINE_TABLES_SQL);
    // Coluna que falta em tabela antiga entra sem tocar nas linhas.
    for (const [table, columns] of Object.entries(BASELINE_COLUMNS)) {
      const existing = await driver.getAllAsync<{ name: string }>(
        `PRAGMA table_info('${table}')`
      );
      const have = new Set(existing.map((c) => c.name));
      for (const col of columns) {
        if (have.has(col.name)) continue;
        const dflt =
          col.dflt != null ? ` DEFAULT ${col.dflt}` : col.notnull ? " DEFAULT ''" : '';
        await driver.execAsync(
          `ALTER TABLE "${table}" ADD COLUMN "${col.name}" ${col.type}${col.notnull ? ' NOT NULL' : ''}${dflt}`
        );
      }
    }
    await driver.execAsync(BASELINE_INDEXES_SQL);
    await seedUnitConversions(driver);
    await driver.execAsync(`PRAGMA user_version = ${BASELINE_VERSION}`);
  });
}

/**
 * ANALYZE uma vez por versão do app: sem estatística o SQLite
 * escolhia índice errado nas consultas do mês. idx_tx_parent fica
 * fora (estatística dele envenena o planejador do consolidado).
 * Falha aqui nunca trava a abertura: estatística é só dica.
 */
async function analyzeOncePerVersion(driver: DbDriver, appVersion: string | undefined, schema: number): Promise<void> {
  try {
    const marker = `${appVersion ?? 'sem-versao'}|schema${schema}`;
    const saved = await driver.getFirstAsync<{ value: string | null }>(
      "SELECT value FROM app_settings WHERE key = 'analyze_app_version'"
    );
    const stat = await driver.getFirstAsync<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_stat1'"
    );
    if (saved?.value === marker && (stat?.n ?? 0) > 0) return;
    const indexes = await driver.getAllAsync<{ name: string }>(
      `SELECT name FROM sqlite_master
        WHERE type = 'index' AND name NOT LIKE 'sqlite_%' AND name != 'idx_tx_parent'`
    );
    for (const { name } of indexes) {
      await driver.execAsync(`ANALYZE "${name.replace(/"/g, '""')}"`);
    }
    await driver.execAsync("DELETE FROM sqlite_stat1 WHERE idx = 'idx_tx_parent'");
    await driver.runAsync(
      `INSERT INTO app_settings (key, value) VALUES ('analyze_app_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [marker]
    );
  } catch (e: any) {
    console.warn(`[migrations] ANALYZE pulado: ${String(e?.message ?? e)}`);
  }
}

/**
 * Abre o banco no schema atual. Idempotente.
 * `migrations` injetável só para teste da sequência futura.
 */
export async function runMigrations(
  driver: DbDriver,
  appVersion?: string,
  migrations: Migration[] = MIGRATIONS
): Promise<{
  applied: number[];
  current: number;
  failed?: { version: number; name: string; error: string };
}> {
  const row = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row ? Number(row.user_version) : 0;
  const applied: number[] = [];
  let lastApplied = current;
  let failed: { version: number; name: string; error: string } | undefined;

  if (current < BASELINE_VERSION) {
    await applyBaseline(driver);
    applied.push(BASELINE_VERSION);
    lastApplied = BASELINE_VERSION;
  }

  for (const migration of migrations) {
    if (migration.version <= lastApplied) continue;
    try {
      await driver.transactionAsync(async () => {
        if (migration.fn) await migration.fn(driver);
        else await driver.execAsync(migration.sql);
        await driver.execAsync(`PRAGMA user_version = ${migration.version}`);
      });
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      if (!/duplicate column|already exists|no such column/i.test(msg)) throw e;
      console.warn(`[migrations] v${migration.version} (${migration.name}) falhou; tentando de novo: ${msg}`);
      try {
        await driver.transactionAsync(async () => {
          if (migration.fn) await migration.fn(driver);
          else await driver.execAsync(migration.sql);
          await driver.execAsync(`PRAGMA user_version = ${migration.version}`);
        });
      } catch (e2: any) {
        const msg2 = String(e2?.message ?? e2);
        if (/duplicate column|already exists/i.test(msg2)) {
          await driver.execAsync(`PRAGMA user_version = ${migration.version}`);
        } else {
          console.warn(
            `[migrations] v${migration.version} (${migration.name}) segue PENDENTE (não foi aplicada); ` +
            `migrações posteriores NÃO rodam e o user_version fica em ${lastApplied}: ${msg2}`
          );
          failed = { version: migration.version, name: migration.name, error: msg2 };
          break;
        }
      }
    }
    applied.push(migration.version);
    lastApplied = migration.version;
  }
  await analyzeOncePerVersion(driver, appVersion, lastApplied);
  return { applied, current: lastApplied, ...(failed ? { failed } : {}) };
}
