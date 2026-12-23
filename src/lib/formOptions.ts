/**
 * v86 — carregamento centralizado das opções de formulário (contas, cartões,
 * categorias). As telas de formulário rodavam o mesmo Promise.all de SELECTs
 * com variações sutis de filtro (umas só conta CORRENTE, outras todas); agora
 * há um só lugar para o SELECT, e a variação vira parâmetro explícito.
 */
import type { DbDriver } from '../db/types';
import type { CategoryOption } from '../components/CategorySelect';

export interface FormOption {
  id: string;
  label: string;
  /** Tipo da conta (CHECKING/SAVINGS/CASH) quando a consulta já o traz —
   *  a escolha separada por tipo agrupa sem consulta nova. */
  type?: string;
}

export interface CardOption extends FormOption {
  closingDay: number;
}

/** Contas ativas (arquivadas fora), já mapeadas para { id, label }. */
export async function loadAccounts(
  db: DbDriver,
  opts: {
    checkingOnly?: boolean;
    includeArchived?: boolean;
    type?: 'CHECKING' | 'SAVINGS' | 'CASH';
    types?: Array<'CHECKING' | 'SAVINGS' | 'CASH'>;
  } = {}
): Promise<FormOption[]> {
  const conds: string[] = [];
  if (!opts.includeArchived) conds.push('archived_at IS NULL');
  if (opts.types?.length) conds.push(`type IN (${opts.types.map((t) => `'${t}'`).join(', ')})`);
  else if (opts.type) conds.push(`type = '${opts.type}'`);
  else if (opts.checkingOnly) conds.push("type = 'CHECKING'");
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = await db.getAllAsync<{ id: string; name: string }>(
    `SELECT id, name FROM accounts ${where} ORDER BY name`
  );
  return rows.map((a) => ({ id: a.id, label: a.name }));
}

/** Corrente e corrente+poupança em UMA consulta (a segunda lista
 *  contém a primeira): a tela de lançamento pedia as duas e o SELECT
 *  rodava 2×. Mesma ordem (ORDER BY name) nas duas listas. */
export async function loadCheckingAndTransferAccounts(
  db: DbDriver
): Promise<{ checking: FormOption[]; transfer: FormOption[] }> {
  const rows = await db.getAllAsync<{ id: string; name: string; type: string }>(
    "SELECT id, name, type FROM accounts WHERE archived_at IS NULL AND type IN ('CHECKING', 'SAVINGS') ORDER BY name"
  );
  return {
    checking: rows.filter((a) => a.type === 'CHECKING').map((a) => ({ id: a.id, label: a.name, type: a.type })),
    transfer: rows.map((a) => ({ id: a.id, label: a.name, type: a.type })),
  };
}

/** Corrente e poupança separadas em UMA consulta: a tela da Poupança
 *  pedia as duas listas e o SELECT rodava 2×. Mesma ordem (ORDER BY
 *  name) nas duas listas. */
export async function loadCheckingAndSavingsAccounts(
  db: DbDriver
): Promise<{ checking: FormOption[]; savings: FormOption[] }> {
  const rows = await db.getAllAsync<{ id: string; name: string; type: string }>(
    "SELECT id, name, type FROM accounts WHERE archived_at IS NULL AND type IN ('CHECKING', 'SAVINGS') ORDER BY name"
  );
  return {
    checking: rows.filter((a) => a.type === 'CHECKING').map((a) => ({ id: a.id, label: a.name })),
    savings: rows.filter((a) => a.type === 'SAVINGS').map((a) => ({ id: a.id, label: a.name })),
  };
}

/** Todas as contas ativas + só as poupanças em UMA consulta (a segunda
 *  lista contém a primeira): a tela de Bancos pedia as duas e o SELECT
 *  rodava 2×. Mesma ordem (ORDER BY name) nas duas listas. */
export async function loadAllAndSavingsAccounts(
  db: DbDriver
): Promise<{ all: FormOption[]; savings: FormOption[] }> {
  const rows = await db.getAllAsync<{ id: string; name: string; type: string }>(
    'SELECT id, name, type FROM accounts WHERE archived_at IS NULL ORDER BY name'
  );
  return {
    all: rows.map((a) => ({ id: a.id, label: a.name })),
    savings: rows.filter((a) => a.type === 'SAVINGS').map((a) => ({ id: a.id, label: a.name })),
  };
}

/** Cartões ativos, já mapeados para { id, label, closingDay }. */
export async function loadCards(db: DbDriver): Promise<CardOption[]> {
  const rows = await db.getAllAsync<{ id: string; name: string; last_four_digits: string | null; closing_day: number }>(
    'SELECT id, name, last_four_digits, closing_day FROM cards WHERE archived_at IS NULL ORDER BY name'
  );
  return rows.map((c) => ({
    id: c.id,
    closingDay: c.closing_day,
    label: c.last_four_digits ? `${c.name} ••${c.last_four_digits}` : c.name,
  }));
}

/** Categorias ativas, na ordem de nome. */
export async function loadCategories(db: DbDriver): Promise<CategoryOption[]> {
  return db.getAllAsync<CategoryOption>(
    'SELECT id, name, parent_id, icon, direction FROM categories WHERE archived_at IS NULL ORDER BY name'
  );
}
