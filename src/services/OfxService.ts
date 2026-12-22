/**
 * OfxService — CONCILIAÇÃO OFX BATCH PROCESSING (v7).
 *
 * Algoritmo da spec (evita bloqueio de UI e N+1 queries):
 *  1. Parsear arquivo OFX inteiro em memória.
 *  2. Hash SHA-256 -> verificar uniqueness em ofx_imports (abortar se duplicado).
 *  3. Query SQL agregada (CTE com VALUES do lote) buscando TODOS os candidatos.
 *  4. Processar resultados em JS/TS: agrupar por FITID, heurística de desempate
 *     (só proximidade de DATA+VALOR), classificar MATCHED_AUTO / AMBIGUOUS / NEW_TX.
 *  5. Abrir UMA transação SQLite e gravar todos os inserts/updates do lote.
 *  6. Commit e refresh.
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { sha256Hex } from '../lib/hash';
import { nowIso, addDays } from '../lib/dates';
import { matchOfxLine, type ExistingTx } from '../lib/ofxMatch';
import { parseOfx, dedupeByFitid } from '../parsers/ofx';
import { OfxImportRepo, OfxLineRepo } from '../repos/misc';
import { TransactionRepo, FinancialMoveRepo } from '../repos/finance';
import type { OfxStatementLineRow } from '../repos/misc';
import type { TransactionRow } from '../repos/finance';

export interface OfxImportSummary {
  importId: string;
  totalLines: number;
  matchedAuto: number;
  ambiguous: number;
  newTransactions: number;
  duplicatesInFile: number;
  errors: string[];
}

interface Candidate {
  fitid: string;
  ofxAmount: number;
  ofxDate: string;
  ofxMemo: string;
  txId: string;
  txAmount: number;
  txDate: string;
  txType: string;
  txDescription: string | null;
}

const CHUNK_LINES = 200; // ~800 parâmetros por query (dentro do limite de variáveis do SQLite)

export class OfxService {
  private imports: OfxImportRepo;
  private lines: OfxLineRepo;
  private transactions: TransactionRepo;
  private moves: FinancialMoveRepo;

  constructor(private db: DbDriver) {
    this.imports = new OfxImportRepo(db);
    this.lines = new OfxLineRepo(db);
    this.transactions = new TransactionRepo(db);
    this.moves = new FinancialMoveRepo(db);
  }

  /** Fluxo principal — executa todo o algoritmo batch da spec v7. */
  async importOfx(accountId: string, fileContent: string): Promise<OfxImportSummary> {
    // (1) Parse em memória
    const parsed = parseOfx(fileContent);
    const { unique, duplicates } = dedupeByFitid(parsed.lines);
    if (!unique.length) {
      throw new Error(`Arquivo OFX sem linhas válidas. Erros: ${parsed.errors.slice(0, 3).join(' | ') || 'desconhecidos'}`);
    }

    // (2) Hash + uniqueness
    const hash = await sha256Hex(fileContent);
    const existing = await this.imports.findByHash(hash);
    if (existing) {
      throw new Error(`Arquivo já importado em ${existing.imported_at}`);
    }

    const importId = genId();
    await this.imports.insert({
      id: importId,
      content_hash_sha256: hash,
      account_id: accountId,
      imported_at: nowIso(),
      lines_processed: unique.length,
      errors_json: parsed.errors.length ? JSON.stringify(parsed.errors) : null,
    });

    // Persistir linhas UNPROCESSED
    for (const line of unique) {
      await this.lines.insert({
        id: genId(),
        import_id: importId,
        fitid: line.fitid,
        posted_on: line.postedOn,
        amount_cents: line.amountCents,
        memo: line.memo,
        matched_transaction_id: null,
        match_status: 'UNPROCESSED',
      });
    }

    // (3) Query agregada por chunks — TODOS os candidatos para TODO o lote.
     // Janela da spec = min/max do arquivo, com folga de ±10 dias para capturar
     // lançamentos manuais cuja data de compra difere da data bancária (clearing).
    const dates = unique.map((l) => l.postedOn).filter((d): d is string => d != null).sort();
    const minDate = dates[0] ? addDays(dates[0], -10) : null;
    const maxDate = dates[dates.length - 1] ? addDays(dates[dates.length - 1], 10) : null;

    const allCandidates: Candidate[] = [];
    for (let i = 0; i < unique.length; i += CHUNK_LINES) {
      const chunk = unique.slice(i, i + CHUNK_LINES).filter((l) => l.amountCents != null && l.postedOn);
      if (!chunk.length) continue;
      const valuesSql = chunk.map(() => '(?,?,?,?)').join(', ');
      const params: unknown[] = [];
      for (const line of chunk) {
        params.push(line.fitid, line.amountCents, line.postedOn, line.memo ?? '');
      }
      params.push(accountId, minDate, maxDate);
      const rows = await this.db.getAllAsync<Candidate>(
        `WITH batch(fitid, amount_cents, posted_on, memo) AS (VALUES ${valuesSql})
         SELECT b.fitid, b.amount_cents AS "ofxAmount", b.posted_on AS "ofxDate", b.memo AS "ofxMemo",
                t.id AS "txId", t.amount_cents AS "txAmount", t.occurred_on AS "txDate", t.type AS "txType", t.description AS "txDescription"
           FROM batch b
           JOIN transactions t
             ON t.account_id = ?
            AND t.amount_cents = ABS(b.amount_cents)
            AND t.status = 'CONFIRMED'
            AND ((b.amount_cents > 0 AND t.type = 'INCOME') OR (b.amount_cents < 0 AND t.type IN ('EXPENSE','TRANSFER')))
            AND julianday(t.occurred_on) BETWEEN julianday(?) AND julianday(?)`,
        params as never
      );
      allCandidates.push(...rows);
    }
    if (process.env.DEBUG_OFX) {
      console.error('DEBUG_OFX candidates:', allCandidates.length, 'min:', minDate, 'max:', maxDate);
    }

    // (4) Classificação em JS (agrupando por FITID + heurística de desempate)
    const byFitid = new Map<string, Candidate[]>();
    for (const c of allCandidates) {
      const list = byFitid.get(c.fitid) ?? [];
      list.push(c);
      byFitid.set(c.fitid, list);
    }

    const decisions = new Map<string, { status: OfxStatementLineRow['match_status']; txId: string | null; candidates: Candidate[] }>();
    const consumedTx = new Set<string>();

    for (const line of unique) {
      const candidates = byFitid.get(line.fitid) ?? [];
      const usable = candidates.filter((c) => !consumedTx.has(c.txId));
      if (!usable.length || line.amountCents == null || !line.postedOn) {
        decisions.set(line.fitid, { status: 'NEW_TX', txId: null, candidates: [] });
        continue;
      }
      // v88 — a regra de amarração mora em src/lib/ofxMatch.ts (DATA+VALOR,
      // janela ±10d na conta; o memo não desempata — texto do extrato é sujo).
      // Candidatos empatados na data viram AMBIGUOUS e o usuário decide na tela.
      const result = matchOfxLine(
        { fitid: line.fitid, postedOn: line.postedOn, amountCents: line.amountCents, memo: line.memo ?? '' },
        usable.map((c) => ({
          id: c.txId,
          amountCents: c.txAmount,
          occurredOn: c.txDate,
          type: c.txType as ExistingTx['type'],
          description: c.txDescription,
          accountId,
        })),
        10
      );
      if (result.status === 'MATCHED_AUTO' && result.txId) {
        decisions.set(line.fitid, { status: 'MATCHED_AUTO', txId: result.txId, candidates: usable });
        consumedTx.add(result.txId);
      } else if (result.status === 'AMBIGUOUS') {
        decisions.set(line.fitid, { status: 'AMBIGUOUS', txId: null, candidates: usable });
      } else {
        decisions.set(line.fitid, { status: 'NEW_TX', txId: null, candidates: [] });
      }
    }

    // (5) UMA transação SQLite para gravar o lote inteiro
    let matchedAuto = 0;
    let ambiguous = 0;
    let newTransactions = 0;

    await this.db.transactionAsync(async () => {
      for (const line of unique) {
        const decision = decisions.get(line.fitid);
        if (!decision) continue;
        const lineRow = await this.db.getFirstAsync<{ id: string }>(
          'SELECT id FROM ofx_statement_lines WHERE import_id = ? AND fitid = ?',
          [importId, line.fitid]
        );
        if (!lineRow) continue;

        if (decision.status === 'MATCHED_AUTO' && decision.txId) {
          await this.lines.setMatch(lineRow.id, 'MATCHED_AUTO', decision.txId);
          matchedAuto++;
          continue;
        }
        if (decision.status === 'AMBIGUOUS') {
          await this.lines.setMatch(lineRow.id, 'AMBIGUOUS', null);
          ambiguous++;
          continue;
        }

        // NEW_TX — idempotência por (conta + fitid)
        // v87 (BUG BAIXA): o FITID é único por EXTRATO, não globalmente —
        // dois arquivos de contas diferentes podem trazer o mesmo FITID. A
        // amarração procurava pelo FITID sozinho (amarrando a linha de uma
        // conta à transação de OUTRA) e o UNIQUE(source_system, external_ref_id)
        // barrava a segunda conta. Agora o ref carrega a conta.
        const refId = `${accountId}:${line.fitid}`;
        const refTx = await this.transactions.findByExternalRef('OFX_BANK', refId);
        if (refTx) {
          await this.lines.setMatch(lineRow.id, 'MATCHED_AUTO', refTx.id);
          matchedAuto++;
          continue;
        }
        // legado (importado antes da v87): FITID puro — só vale se for da MESMA conta
        const legado = await this.db.getFirstAsync<{ id: string }>(
          "SELECT id FROM transactions WHERE source_system = 'OFX_BANK' AND external_ref_id = ? AND account_id = ? LIMIT 1",
          [line.fitid, accountId]
        );
        if (legado) {
          await this.lines.setMatch(lineRow.id, 'MATCHED_AUTO', legado.id);
          matchedAuto++;
          continue;
        }

        const amount = line.amountCents!;
        const txId = genId();
        const tx: TransactionRow = {
          id: txId,
          kind: 'SIMPLE',
          type: amount > 0 ? 'INCOME' : 'EXPENSE',
          amount_cents: Math.abs(amount),
          occurred_on: line.postedOn!,
          occurred_at: nowIso(),
          description: line.memo || `OFX ${line.fitid}`,
          category_id: null,
          account_id: accountId,
          transfer_account_id: null,
          card_id: null,
          source_system: 'OFX_BANK',
          external_ref_id: refId,
          recurrence_rule_id: null,
          status: 'CONFIRMED',
        };
        await this.transactions.insert(tx);
        await this.moves.insert({
          id: genId(),
          transaction_id: txId,
          installment_id: null,
          invoice_payment_id: null,
          account_id: accountId,
          direction: amount > 0 ? 'CREDIT' : 'DEBIT',
          amount_cents: Math.abs(amount),
          effective_date: line.postedOn!,
          status: 'CONFIRMED',
        });
        await this.lines.setMatch(lineRow.id, 'NEW_TX', txId);
        newTransactions++;
      }
    });

    return {
      importId,
      totalLines: unique.length,
      matchedAuto,
      ambiguous,
      newTransactions,
      duplicatesInFile: duplicates,
      errors: parsed.errors,
    };
  }

  /** Vinculação manual de linha ambígua a uma transação. */
  async linkLine(lineId: string, transactionId: string): Promise<void> {
    const line = await this.lines.getById(lineId);
    if (!line) throw new Error('Linha não encontrada');
    const tx = await this.transactions.getById(transactionId);
    if (!tx) throw new Error('Transação não encontrada');
    await this.lines.setMatch(lineId, 'MATCHED_AUTO', transactionId);
  }

  /** Cria transação a partir de linha NEW_TX (revisão manual). */
  async createTransactionForLine(lineId: string): Promise<string> {
    const line = await this.lines.getById(lineId);
    if (!line || line.amount_cents == null || !line.posted_on) throw new Error('Linha inválida');
    const importRow = await this.imports.getById(line.import_id);
    if (!importRow) throw new Error('Importação não encontrada');
    const accountId = importRow.account_id;

    const refTx = await this.transactions.findByExternalRef('OFX_BANK', line.fitid);
    if (refTx) {
      await this.lines.setMatch(lineId, 'MATCHED_AUTO', refTx.id);
      return refTx.id;
    }

    const amount = line.amount_cents;
    return this.db.transactionAsync(async () => {
      const txId = genId();
      await this.transactions.insert({
        id: txId,
        kind: 'SIMPLE',
        type: amount > 0 ? 'INCOME' : 'EXPENSE',
        amount_cents: Math.abs(amount),
        occurred_on: line.posted_on!,
        occurred_at: nowIso(),
        description: line.memo || `OFX ${line.fitid}`,
        category_id: null,
        account_id: accountId,
        transfer_account_id: null,
        card_id: null,
        source_system: 'OFX_BANK',
        external_ref_id: line.fitid,
        recurrence_rule_id: null,
        status: 'CONFIRMED',
      });
      await this.moves.insert({
        id: genId(),
        transaction_id: txId,
        installment_id: null,
        invoice_payment_id: null,
        account_id: accountId,
        direction: amount > 0 ? 'CREDIT' : 'DEBIT',
        amount_cents: Math.abs(amount),
        effective_date: line.posted_on!,
        status: 'CONFIRMED',
      });
      await this.lines.setMatch(lineId, 'NEW_TX', txId);
      return txId;
    });
  }

  /** Candidatos recomputados para uma linha (tela de revisão de ambíguas). */
  async getLineCandidates(lineId: string): Promise<Array<{ id: string; description: string; occurred_on: string; amount_cents: number; category_name: string | null }>> {
    const line = await this.lines.getById(lineId);
    if (!line || line.amount_cents == null || !line.posted_on) return [];
    const importRow = await this.imports.getById(line.import_id);
    if (!importRow) return [];
    return this.db.getAllAsync(
      `SELECT t.*, c.name AS category_name
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.account_id = ?
          AND t.amount_cents = ?
          AND t.status = 'CONFIRMED'
          AND julianday(t.occurred_on) BETWEEN julianday(?) AND julianday(?)
        ORDER BY t.occurred_on`,
      [importRow.account_id, Math.abs(line.amount_cents), addDays(line.posted_on, -10), addDays(line.posted_on, 10)]
    );
  }

  /**
   * v42 — SUGESTÃO DE NFC-e (pedido do usuário): quando o casamento automático
   * não achou a NFC-e já lançada, a revisão do OFX mostra as notas recentes com
   * MESMO VALOR (±5 dias) para vincular com 1 toque — evita duplicidade.
   * A busca ignora a CONTA da nota (o erro comum é lançar a NF na conta errada,
   * ex.: Dinheiro, e pagar no débito da conta do extrato) e descarta notas
   * já vinculadas a outra linha OFX.
   */
  async findNfceSuggestions(lineId: string): Promise<Array<{
    id: string;
    description: string;
    occurred_on: string;
    amount_cents: number;
    account_id: string | null;
    account_name: string | null;
    store_name: string | null;
  }>> {
    const line = await this.lines.getById(lineId);
    if (!line || line.amount_cents == null || !line.posted_on) return [];
    return this.db.getAllAsync(
      `SELECT t.id, t.description, t.occurred_on, t.amount_cents, t.account_id,
              a.name AS account_name, d.store_name
         FROM transactions t
         LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN nfce_documents d ON d.access_key = t.external_ref_id
        WHERE t.source_system = 'NFCE'
          AND t.status = 'CONFIRMED' AND t.type = 'EXPENSE'
          AND t.amount_cents = ?
          AND julianday(t.occurred_on) BETWEEN julianday(?) AND julianday(?)
          AND NOT EXISTS (
            SELECT 1 FROM ofx_statement_lines o
             WHERE o.matched_transaction_id = t.id AND o.id != ?
          )
        ORDER BY ABS(julianday(t.occurred_on) - julianday(?))
        LIMIT 3`,
      [Math.abs(line.amount_cents), addDays(line.posted_on, -5), addDays(line.posted_on, 5), lineId, line.posted_on] as never
    );
  }

  /**
   * v42 — vincula a linha do OFX à NFC-e sugerida (1 toque). Se a nota foi
   * lançada em OUTRA conta, o lançamento MOVE para a conta do extrato (foi lá
   * que o dinheiro saiu de verdade) — transação + movimento financeiro.
   */
  async linkNfceSuggestion(lineId: string, transactionId: string): Promise<{ movedAccount: boolean }> {
    const line = await this.lines.getById(lineId);
    if (!line) throw new Error('Linha não encontrada');
    const tx = await this.transactions.getById(transactionId);
    if (!tx) throw new Error('Transação não encontrada');
    const importRow = await this.imports.getById(line.import_id);
    if (!importRow) throw new Error('Importação não encontrada');

    await this.db.transactionAsync(async () => {
      let movedAccount = false;
      if (tx.account_id && tx.account_id !== importRow.account_id) {
        await this.db.runAsync('UPDATE transactions SET account_id = ? WHERE id = ?', [
          importRow.account_id,
          transactionId,
        ]);
        await this.db.runAsync('UPDATE financial_moves SET account_id = ? WHERE transaction_id = ?', [
          importRow.account_id,
          transactionId,
        ]);
        movedAccount = true;
      }
      await this.lines.setMatch(lineId, 'MATCHED_AUTO', transactionId);
      return movedAccount;
    });
    return { movedAccount: tx.account_id != null && tx.account_id !== importRow.account_id };
  }

  /**
   * Candidatos + sugestões NFC-e de TODAS as linhas da revisão em lote:
   * 2 consultas no total (antes: 1–2 por cartão, N+1 na abertura).
   * Mesmas regras de getLineCandidates/findNfceSuggestions — valor exato,
   * candidatos ±10 dias na conta do extrato, sugestão ±5 dias, no máximo 3
   * da mais perto para a mais longe, nota já vinculada a OUTRA linha fora.
   */
  async getReviewExtras(importId: string): Promise<{
    candidatesByLine: Record<string, Array<{ id: string; description: string; occurred_on: string; amount_cents: number; category_name: string | null }>>;
    suggestionsByLine: Record<string, Array<{
      id: string; description: string; occurred_on: string; amount_cents: number;
      account_id: string | null; account_name: string | null; store_name: string | null;
    }>>;
  }> {
    const candidatesByLine: Record<string, Array<{ id: string; description: string; occurred_on: string; amount_cents: number; category_name: string | null }>> = {};
    const suggestionsByLine: Record<string, Array<{
      id: string; description: string; occurred_on: string; amount_cents: number;
      account_id: string | null; account_name: string | null; store_name: string | null;
    }>> = {};
    const [importRow, lines] = await Promise.all([
      this.imports.getById(importId),
      this.lines.getByImport(importId),
    ]);
    const relevant = lines.filter(
      (l) => (l.match_status === 'AMBIGUOUS' || l.match_status === 'NEW_TX') &&
        l.amount_cents != null && l.posted_on
    );
    if (!importRow || relevant.length === 0) return { candidatesByLine, suggestionsByLine };
    const dates = relevant.map((l) => l.posted_on!).sort();
    const minDate = dates[0];
    const maxDate = dates[dates.length - 1];
    const ambiguous = relevant.filter((l) => l.match_status === 'AMBIGUOUS');
    const [candidateRows, suggestionRows] = await Promise.all([
      ambiguous.length === 0
        ? Promise.resolve([] as Array<{ id: string; description: string; occurred_on: string; amount_cents: number; category_name: string | null }>)
        : this.db.getAllAsync<{ id: string; description: string; occurred_on: string; amount_cents: number; category_name: string | null }>(
            `SELECT t.id, t.description, t.occurred_on, t.amount_cents, c.name AS category_name
               FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
              WHERE t.account_id = ?
                AND t.status = 'CONFIRMED'
                AND t.occurred_on BETWEEN ? AND ?
              ORDER BY t.occurred_on`,
            [importRow.account_id, addDays(minDate, -10), addDays(maxDate, 10)]
          ),
      this.db.getAllAsync<{
        id: string; description: string; occurred_on: string; amount_cents: number;
        account_id: string | null; account_name: string | null; store_name: string | null;
        matched_line_id: string | null;
      }>(
        `SELECT t.id, t.description, t.occurred_on, t.amount_cents, t.account_id,
                a.name AS account_name, d.store_name, o.id AS matched_line_id
           FROM transactions t
           LEFT JOIN accounts a ON a.id = t.account_id
           LEFT JOIN nfce_documents d ON d.access_key = t.external_ref_id
           LEFT JOIN ofx_statement_lines o ON o.matched_transaction_id = t.id
          WHERE t.source_system = 'NFCE'
            AND t.status = 'CONFIRMED' AND t.type = 'EXPENSE'
            AND t.occurred_on BETWEEN ? AND ?
          ORDER BY t.occurred_on`,
        [addDays(minDate, -5), addDays(maxDate, 5)] as never
      ),
    ]);
    // Nota pode vir repetida (uma por linha OFX vinculada a ela): junta os
    // vínculos para aplicar o "não existe outra linha" por linha da revisão.
    const suggById = new Map<string, (typeof suggestionRows)[number] & { matchedLineIds: Set<string> }>();
    for (const row of suggestionRows) {
      const prev = suggById.get(row.id);
      if (prev) {
        if (row.matched_line_id) prev.matchedLineIds.add(row.matched_line_id);
      } else {
        suggById.set(row.id, {
          ...row,
          matchedLineIds: new Set(row.matched_line_id ? [row.matched_line_id] : []),
        });
      }
    }
    const suggestions = [...suggById.values()];
    for (const line of relevant) {
      const amount = Math.abs(line.amount_cents!);
      const posted = line.posted_on!;
      if (line.match_status === 'AMBIGUOUS') {
        const from = addDays(posted, -10);
        const to = addDays(posted, 10);
        candidatesByLine[line.id] = candidateRows.filter(
          (c) => c.amount_cents === amount && c.occurred_on >= from && c.occurred_on <= to
        );
      }
      const from5 = addDays(posted, -5);
      const to5 = addDays(posted, 5);
      const postedMs = Date.parse(`${posted}T00:00:00Z`);
      suggestionsByLine[line.id] = suggestions
        .filter((t) => t.amount_cents === amount && t.occurred_on >= from5 && t.occurred_on <= to5)
        .filter((t) => ![...t.matchedLineIds].some((id) => id !== line.id))
        .sort((a, b) =>
          Math.abs(Date.parse(`${a.occurred_on}T00:00:00Z`) - postedMs) -
          Math.abs(Date.parse(`${b.occurred_on}T00:00:00Z`) - postedMs))
        .slice(0, 3)
        .map(({ matched_line_id: _m, matchedLineIds: _ids, ...t }) => t);
    }
    return { candidatesByLine, suggestionsByLine };
  }

  async getImportDetail(importId: string) {
    const imp = await this.imports.getById(importId);
    if (!imp) return null;
    const lines = await this.lines.getByImport(importId);
    return { import: imp, lines };
  }

  async listImports() {
    return this.imports.getAll();
  }
}
