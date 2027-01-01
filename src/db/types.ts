/**
 * Interface de driver de banco — permite o mesmo SQL rodar em op-sqlite (device)
 * e better-sqlite3 (testes Jest), mantendo os services 100% testáveis.
 */

export type SqlValue = string | number | null | Uint8Array;

export interface RunResult {
  changes: number;
}

export interface DbDriver {
  /** Executa SQL bruto multi-statement (DDL, PRAGMA, BEGIN/COMMIT). */
  execAsync(sql: string): Promise<void>;
  /** Executa statement parametrizado. */
  runAsync(sql: string, params?: SqlValue[]): Promise<RunResult>;
  /** Retorna todas as linhas. */
  getAllAsync<T = unknown>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Retorna a primeira linha ou null. */
  getFirstAsync<T = unknown>(sql: string, params?: SqlValue[]): Promise<T | null>;
  /**
   * Linhas como arrays de valores, na ordem das colunas do SELECT
   * (sem nomes). É o formato que o Drizzle (sqlite-proxy) consome —
   * ver src/db/drizzle/index.ts. Mesma fila/transação das demais.
   */
  getAllValuesAsync(sql: string, params?: SqlValue[]): Promise<SqlValue[][]>;
  /**
   * Transação reentrante: no nível externo usa BEGIN IMMEDIATE (ARQ-004);
   * níveis internos usam SAVEPOINTs. All-or-nothing.
   */
  transactionAsync<T>(fn: () => Promise<T>): Promise<T>;
  /** Fecha a conexão (usado antes do restore de backup). */
  closeAsync(): Promise<void>;
  /** Cópia consistente do banco para arquivo (backup). Contrato completo
   *  2026-12-25: antes era método fora da interface, acessado por cast. */
  vacuumInto(targetPath: string): Promise<void>;
  /** Valida arquivo candidato à restauração SEM tocar no banco atual:
   *  SQLite íntegro (quick_check) com as tabelas do MyFinance. */
  validateDatabaseFile(path: string): Promise<boolean>;
}
