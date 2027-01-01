/**
 * Adapter op-sqlite (runtime Android) — implementa DbDriver com transações
 * reentrantes (BEGIN IMMEDIATE externo, SAVEPOINT aninhado) — ARQ-004.
 * v192: MESMO arquivo de sempre (caminho herdado). O op-sqlite, sem `location`, abriria
 * `databases/myfinance.db`; o banco do app mora em `files/SQLite/myfinance.db`
 * (caminho herdado do driver anterior — NÃO muda).
 * Por isso `open` recebe o diretório do chamador — sem ele, o app abriria
 * um banco VAZIO e os dados "sumiriam".
 *
 * BANCO EM THREAD SEPARADA (2026-12-17, autorizado por Tiago): toda
 * consulta roda pelo `execute` ASSÍNCRONO do op-sqlite, fora da thread
 * JS — a thread do toque/render nunca executa SQL. Antes era
 * `executeSync` (JSI na thread JS) com respiro cooperativo a cada 12
 * consultas; mesmo assim cada consulta bloqueava o toque pelo seu
 * custo, e a carga do Fluxo empilhava segundos. A ORDEM é garantida
 * por fila própria (uma operação de topo por vez, na ordem de
 * emissão); transação de topo entra na fila como unidade e as
 * consultas de dentro dela executam direto, sem reentrar na fila.
 */

import { open } from '@op-engineering/op-sqlite';
import type { DB } from '@op-engineering/op-sqlite';
import type { DbDriver, RunResult, SqlValue } from './types';

export class OpSQLiteDriver implements DbDriver {
  private db: DB;
  private txDepth = 0;
  /**
   * v87 (BUG MÉDIA): transações de TOPO rodam uma por vez (fila de
   * ordem abaixo); as ANINHADAS continuam usando SAVEPOINT.
   */
  /** Fila de ordem das operações de topo (ver cabeçalho). */
  private fila: Promise<unknown> = Promise.resolve();

  /** Enfileira uma operação de topo preservando a ordem de emissão. */
  private enfileirar<T>(fn: () => Promise<T>): Promise<T> {
    const resultado = this.fila.then(fn, fn);
    this.fila = resultado.then(
      () => undefined,
      () => undefined
    );
    return resultado;
  }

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
    if (this.txDepth > 0) {
      await this.db.execute(sql);
      return;
    }
    await this.enfileirar(() => this.db.execute(sql));
  }

  async runAsync(sql: string, params: SqlValue[] = []): Promise<RunResult> {
    const executar = async (): Promise<RunResult> => {
      const res = await this.db.execute(sql, params);
      return { changes: res.rowsAffected };
    };
    return this.txDepth > 0 ? executar() : this.enfileirar(executar);
  }

  async getAllAsync<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    const executar = async (): Promise<T[]> => {
      const res = await this.db.execute(sql, params);
      return res.rows as unknown as T[];
    };
    return this.txDepth > 0 ? executar() : this.enfileirar(executar);
  }

  async getFirstAsync<T>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    const executar = async (): Promise<T | null> => {
      const res = await this.db.execute(sql, params);
      return (res.rows[0] as unknown as T) ?? null;
    };
    return this.txDepth > 0 ? executar() : this.enfileirar(executar);
  }

  async getAllValuesAsync(sql: string, params: SqlValue[] = []): Promise<SqlValue[][]> {
    const executar = async (): Promise<SqlValue[][]> => {
      const res = await this.db.executeRaw(sql, params);
      return res.rawRows as SqlValue[][];
    };
    return this.txDepth > 0 ? executar() : this.enfileirar(executar);
  }

  async transactionAsync<T>(fn: () => Promise<T>): Promise<T> {
    // NESTADA (depth > 0): SAVEPOINT — como sempre.
    if (this.txDepth > 0) return this.execTransaction(fn);
    // TOPO: entra na fila de ordem como UNIDADE — nenhuma consulta de
    // fora intercala entre BEGIN e COMMIT, e a ordem de emissão é a
    // ordem de execução mesmo com o banco em outra thread.
    return this.enfileirar(() => this.execTransaction(fn));
  }

  /** Execução da transação (BEGIN/SAVEPOINT … COMMIT/ROLLBACK). */
  private async execTransaction<T>(fn: () => Promise<T>): Promise<T> {
    this.txDepth++;
    try {
      if (this.txDepth === 1) {
        await this.db.execute('BEGIN IMMEDIATE');
      } else {
        await this.db.execute(`SAVEPOINT sp_${this.txDepth}`);
      }
      const result = await fn();
      if (this.txDepth === 1) {
        await this.db.execute('COMMIT');
      } else {
        await this.db.execute(`RELEASE SAVEPOINT sp_${this.txDepth}`);
      }
      return result;
    } catch (err) {
      try {
        if (this.txDepth === 1) {
          await this.db.execute('ROLLBACK');
        } else {
          await this.db.execute(`ROLLBACK TO SAVEPOINT sp_${this.txDepth}`);
          await this.db.execute(`RELEASE SAVEPOINT sp_${this.txDepth}`);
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

  /** VACUUM INTO para backup seguro (Fase 6) — na fila, fora da thread JS. */
  async vacuumInto(targetPath: string): Promise<void> {
    await this.enfileirar(() =>
      this.db.execute(`VACUUM INTO '${targetPath.replace(/'/g, "''")}'`)
    );
  }

  /** Segunda conexão só de leitura do arquivo candidato (antes morava na
   *  tela de Ajustes com outro motor; agora é método do driver). */
  async validateDatabaseFile(path: string): Promise<boolean> {
    const raw = path.replace('file://', '');
    const cut = raw.lastIndexOf('/');
    const dir = raw.slice(0, cut);
    const name = raw.slice(cut + 1);
    let probe: DB | null = null;
    try {
      probe = open({ name, location: dir });
      const check = await probe.execute('PRAGMA quick_check');
      const first = check.rows[0] as { quick_check?: string } | undefined;
      if (!first || first.quick_check !== 'ok') return false;
      const tables = await probe.execute("SELECT name FROM sqlite_master WHERE type='table'");
      const names = (tables.rows as Array<{ name: string }>).map((t) => t.name);
      return names.includes('transactions') && names.includes('accounts');
    } catch {
      return false;
    } finally {
      try {
        await probe?.closeAsync();
      } catch {
        // best effort
      }
    }
  }
}
