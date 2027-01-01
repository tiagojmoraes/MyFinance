/**
 * Drizzle sobre o DbDriver do app (Grupo 5, 2027-01-01) — incremental:
 * consulta tipada nova convive com o SQL atual, sem migration e sem
 * tocar em dado. Só JS: nenhum módulo nativo novo, nenhuma APK nova.
 *
 * Por que `sqlite-proxy` e não `drizzle-orm/op-sqlite`:
 * o driver op-sqlite do drizzle-orm 0.45.4 (e do beta 1.0) fala a API
 * antiga do op-sqlite — importa o tipo `OPSQLiteConnection` (removido
 * na v19), lê `client.execute(...).rows._array` de forma síncrona (na
 * v19 `execute` é assíncrono e `rows` é array) e espera de
 * `executeRawAsync` um array de arrays (na v19 ele devolve
 * `{ rawRows, columnNames }`). Ligar direto quebraria em runtime.
 *
 * O `sqlite-proxy` é o driver oficial do Drizzle para execução
 * customizada: ele gera o SQL tipado e quem executa é o nosso
 * DbDriver — ou seja, a consulta passa pela MESMA fila de ordem e
 * pelas MESMAS transações (BEGIN IMMEDIATE/SAVEPOINT) de todo o app,
 * no op-sqlite do aparelho e no better-sqlite3 dos testes. Quando o
 * driver op-sqlite do Drizzle acompanhar a v19, trocar é só aqui.
 *
 * Transação do Drizzle (`db.transaction`) NÃO usar por enquanto: ela
 * emite BEGIN/COMMIT por fora do DbDriver e brigaria com a fila.
 * Transação continua sendo `driver.transactionAsync`, com as
 * consultas tipadas dentro dela (elas entram na transação aberta).
 */

import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import type { DbDriver, SqlValue } from '../types';
import * as schema from './schema';

export type DrizzleDb = SqliteRemoteDatabase<typeof schema>;

export function createDrizzle(db: DbDriver): DrizzleDb {
  return drizzle(
    async (sql, params, method) => {
      const valores = params as SqlValue[];
      if (method === 'run') {
        await db.runAsync(sql, valores);
        return { rows: [] };
      }
      const rows = await db.getAllValuesAsync(sql, valores);
      // 'get': o proxy espera a linha única (array de valores) em rows;
      // sem linha, rows undefined vira resultado undefined no Drizzle.
      return { rows: method === 'get' ? (rows[0] as SqlValue[]) : rows };
    },
    { schema }
  );
}

export { schema };
