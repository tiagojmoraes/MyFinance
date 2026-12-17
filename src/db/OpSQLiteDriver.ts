/**
 * Adapter op-sqlite (runtime Android) — implementa DbDriver com transações
 * reentrantes (BEGIN IMMEDIATE externo, SAVEPOINT aninhado) — ARQ-004.
 * v192: MESMO arquivo do expo-sqlite. O op-sqlite, sem `location`, abriria
 * `databases/myfinance.db`; o expo-sqlite guarda em `files/SQLite/myfinance.db`
 * (ver ExpoSQLiteModule.defaultDatabaseDirectory e app/ajustes.tsx:158).
 * Por isso `open` recebe o diretório do chamador — sem ele, o app abriria
 * um banco VAZIO e os dados "sumiriam". As leituras usam `executeSync`
 * (JSI direto, sem ponte) — é o ganho desta versão.
 */

import { open } from '@op-engineering/op-sqlite';
import type { DB } from '@op-engineering/op-sqlite';
import type { DbDriver, RunResult, SqlValue } from './types';
import { cooperativeYield } from './cooperativeYield';

export class OpSQLiteDriver implements DbDriver {
  private db: DB;
  private txDepth = 0;
  /**
   * v87 (BUG MÉDIA): fila das transações de TOPO. Antes, duas transações de
   * topo que começavam juntas se misturavam: a segunda via SAVEPOINT dentro da
   * primeira e, se a primeira falhasse, o ROLLBACK dela levava junto o trabalho
   * da segunda (já "confirmado"). Agora as transações de topo rodam uma por
   * vez; as ANINHADAS (chamadas de dentro do corpo de outra transação)
   * continuam usando SAVEPOINT, como sempre.
   */
  private filaTop: Promise<unknown> = Promise.resolve();

  private constructor(db: DB) {
    this.db = db;
  }

  /**
   * Abre o banco com WAL + FK ON (crítico da Fase 1).
   * @param location diretório do arquivo (sem ele, o op-sqlite usa
   * `databases/` — NÃO é onde o banco do app mora).
   */
  static open(databaseName = 'myfinance.db', location?: string): OpSQLiteDriver {
    const db = location ? open({ name: databaseName, location }) : open({ name: databaseName });
    db.executeSync(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
    `);
    return new OpSQLiteDriver(db);
  }

  /** Caminho físico do arquivo do banco (para backup/restore). */
  get path(): string | null {
    try {
      return this.db.getDbPath() ?? null;
    } catch {
      return null;
    }
  }

  async execAsync(sql: string): Promise<void> {
    await cooperativeYield();
    this.db.executeSync(sql);
  }

  async runAsync(sql: string, params: SqlValue[] = []): Promise<RunResult> {
    await cooperativeYield();
    const res = this.db.executeSync(sql, params);
    return { changes: res.rowsAffected };
  }

  async getAllAsync<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    await cooperativeYield();
    const res = this.db.executeSync(sql, params);
    return res.rows as unknown as T[];
  }

  async getFirstAsync<T>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    await cooperativeYield();
    const res = this.db.executeSync(sql, params);
    return (res.rows[0] as unknown as T) ?? null;
  }

  async transactionAsync<T>(fn: () => Promise<T>): Promise<T> {
    // NESTADA (depth > 0): SAVEPOINT — como sempre.
    if (this.txDepth > 0) return this.execTransaction(fn);
    // TOPO: entra na FILA (uma por vez) — v87.
    const anterior = this.filaTop;
    let liberar!: () => void;
    this.filaTop = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    await anterior;
    try {
      return await this.execTransaction(fn);
    } finally {
      liberar();
    }
  }

  /** Execução da transação (BEGIN/SAVEPOINT … COMMIT/ROLLBACK). */
  private async execTransaction<T>(fn: () => Promise<T>): Promise<T> {
    this.txDepth++;
    try {
      if (this.txDepth === 1) {
        this.db.executeSync('BEGIN IMMEDIATE');
      } else {
        this.db.executeSync(`SAVEPOINT sp_${this.txDepth}`);
      }
      const result = await fn();
      if (this.txDepth === 1) {
        this.db.executeSync('COMMIT');
      } else {
        this.db.executeSync(`RELEASE SAVEPOINT sp_${this.txDepth}`);
      }
      return result;
    } catch (err) {
      try {
        if (this.txDepth === 1) {
          this.db.executeSync('ROLLBACK');
        } else {
          this.db.executeSync(`ROLLBACK TO SAVEPOINT sp_${this.txDepth}`);
          this.db.executeSync(`RELEASE SAVEPOINT sp_${this.txDepth}`);
        }
      } catch {
        // rollback já efetivado ou conexão abortada — segue com erro original
      }
      throw err;
    } finally {
      this.txDepth--;
    }
  }

  async closeAsync(): Promise<void> {
    await this.db.closeAsync();
  }

  /** VACUUM INTO para backup seguro (Fase 6). */
  async vacuumInto(targetPath: string): Promise<void> {
    this.db.executeSync(`VACUUM INTO '${targetPath.replace(/'/g, "''")}'`);
  }
}
