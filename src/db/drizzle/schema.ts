/**
 * Schema tipado do Drizzle — RECORTE incremental (Grupo 5, 2027-01-01).
 *
 * Espelho fiel das colunas atuais de `categories` e `accounts`
 * (src/db/schema.ts, baseline v122). NÃO cria nem altera tabela:
 * quem manda no banco continua sendo schema.ts + migrations.ts.
 * Este arquivo só dá nome/tipo às colunas para consulta tipada.
 * Tabela nova entra aqui copiando a definição do baseline, coluna
 * a coluna — nunca inventando coluna que o banco não tem.
 */

import { integer, sqliteTable, text, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey().notNull(),
  name: text('name').notNull(),
  parentId: text('parent_id').references((): AnySQLiteColumn => categories.id),
  colorHex: text('color_hex'),
  icon: text('icon'),
  direction: text('direction', { enum: ['DEBIT', 'CREDIT', 'BOTH'] }).notNull().default('BOTH'),
  archivedAt: text('archived_at'),
});

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey().notNull(),
  name: text('name').notNull(),
  type: text('type', { enum: ['CHECKING', 'SAVINGS', 'CASH'] }).notNull(),
  initialBalanceCents: integer('initial_balance_cents').notNull().default(0),
  initialBalanceDate: text('initial_balance_date'),
  includeInGeneralBalance: integer('include_in_general_balance').notNull().default(1),
  bankCode: text('bank_code'),
  bankAcctLast4: text('bank_acct_last4'),
  archivedAt: text('archived_at'),
  targetCents: integer('target_cents'),
});
