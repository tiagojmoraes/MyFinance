/**
 * v34 — StatementService: o extrato do mês em DUAS idas ao banco.
 *
 * ANTES (BalanceService.getDailyBalancesDual): 5 consultas agrupadas sobre o
 * HISTÓRICO INTEIRO a cada carga do Fluxo (`effective_date <= fim do mês`),
 * somadas em JS por dia. O custo cresce com o tamanho do histórico mesmo para
 * ver um mês.
 *
 * AGORA:
 *   1) ABERTURA — 1 leitura do livro-razão (`month_ledger.opening_prev/efet`,
 *      já encadeado e persistido, com a marca de sujeira junto). Só com o
 *      livro sujo para o mês ou sem linha (antes do limite do livro) cai
 *      no cálculo bruto, e aí é 1 consulta de agregação, não 5.
 *   2) DELTAS DO MÊS — 1 UNION ALL com as mesmas fontes de sempre, todas
 *      escopadas a [dia 1 .. último dia]: CONFIRMED em conta, PENDING em
 *      conta, transferência PENDING, parcela em aberto e fatura não quitada.
 *      A acumulação (≤ 31 dias) é JS puro em `src/lib/extrato.ts`.
 *
 * REGRAS PRESERVADAS (idênticas ao BalanceService — não reescritas):
 *   · âncora do saldo inicial por conta (`initial_balance_date`): movimento
 *     anterior à âncora já está DENTRO do saldo inicial;
 *   · parcela EM ABERTO não conta no efetivado (o dinheiro ainda não saiu);
 *   · fatura de cartão entra no previsto pelo VENCIMENTO e só o que falta
 *     (`total − crédito anterior − pago`);
 *   · mês sem conta no escopo = 0,00 em todos os dias.
 *
 * A abertura devolvida pode ser a LÍQUIDA (livro) em vez da BRUTA: a tela
 * re-baseia os dias pelo delta da abertura (`app/fluxo.tsx`), então a série
 * exibida é a mesma. Ver `diffExtrato` (paridade em __DEV__).
 */

import type { DbDriver } from '../db/types';
import { lastDayOfMonth } from '../lib/dates';
import { buildExtrato, type ExtratoDual } from '../lib/extrato';
import type { MonthLedgerService } from './MonthLedgerService';

/** Mesmo filtro do BalanceService: só conta da âncora da própria conta em diante. */
/** Livro do Fluxo pela DATA DO LANÇAMENTO (occurred_on/vencimento da
 *  parcela), nunca pela data real da efetivação — salário de 01/jan
 *  recebido em 30/dez não mexe no Prev./Efet. de dezembro (Tiago,
 *  2026-12-30). effective_date manda no saldo da conta/Visão Geral e
 *  no Caixa dos Relatórios. Pagamento de fatura: data da quitação. */
const LIVRO_DATE = `COALESCE(tx.occurred_on, inst_all.due_date, fm.effective_date)`;
const ANCHOR_LIVRO = `AND ${LIVRO_DATE} >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')`;
/** v22: parcela EM ABERTO é previsão — o movimento dela não entra no efetivado. */
const PARCELA_ABERTA_FORA =
  " AND NOT EXISTS (SELECT 1 FROM installments i WHERE i.id = fm.installment_id AND i.status = 'PENDING')";

interface ScopeAccount {
  id: string;
  initial_balance_cents: number;
  initial_balance_date: string | null;
}

interface DeltaRow {
  kind: 'efet' | 'prev';
  d: string;
  net: number;
}

export class StatementService {
  constructor(
    private db: DbDriver,
    private monthLedger: MonthLedgerService | null
  ) {}

  /** v49 — mesmo contrato de cache do BalanceService (dataVersion). */
  private cache = new Map<string, { version: number; dual: ExtratoDual }>();
  private inFlight = new Map<string, Promise<ExtratoDual>>();

  invalidate(month: string): void {
    this.cache.delete(month);
    for (const k of Array.from(this.inFlight.keys())) {
      if (k.startsWith(`${month}|`)) this.inFlight.delete(k);
    }
  }

  /** Saldo por dia do mês (Previsto/Efetivado) + abertura. */
  async getDailyBalancesDual(month: string, dataVersion?: number, contas?: ScopeAccount[]): Promise<ExtratoDual> {
    if (typeof dataVersion === 'number') {
      const hit = this.cache.get(month);
      if (hit && hit.version === dataVersion) return this.clone(hit.dual);
      // Em voo SÓ dedupica na MESMA versão (mesma regra do BalanceService):
      // juntar-se ao cálculo anterior ao bump devolvia o saldo velho para
      // a carga nova e congelava o Previsto após editar o valor.
      const inflightKey = `${month}|${dataVersion}`;
      const inflight = this.inFlight.get(inflightKey);
      if (inflight) return inflight.then((v) => this.clone(v));
      const promise = this.compute(month, contas)
        .then((v) => {
          this.cache.set(month, { version: dataVersion, dual: this.clone(v) });
          this.inFlight.delete(inflightKey);
          return v;
        })
        .catch((e) => {
          this.inFlight.delete(inflightKey);
          throw e;
        });
      this.inFlight.set(inflightKey, promise);
      return promise.then((v) => this.clone(v));
    }
    return this.compute(month, contas);
  }

  private clone(v: ExtratoDual): ExtratoDual {
    return {
      efetivado: { ...v.efetivado },
      previsto: { ...v.previsto },
      openingEfetivado: v.openingEfetivado,
      openingPrevisto: v.openingPrevisto,
    };
  }

  /** Abertura BRUTA sempre (sem livro): mesmo número do dual histórico
   *  do BalanceService, provado idêntico mês a mês no backup real.
   *  É o caminho de quem precisa da abertura bruta (poupança/livro). */
  async getDailyBalancesDualGross(month: string, contas?: ScopeAccount[]): Promise<ExtratoDual> {
    return this.compute(month, contas, true);
  }

  private async compute(month: string, contasPre?: ScopeAccount[], gross = false): Promise<ExtratoDual> {
    const [ys, ms] = month.split('-');
    const lastDay = lastDayOfMonth(parseInt(ys, 10), parseInt(ms, 10));
    const monthStart = `${month}-01`;
    const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;

    // Escopo lido uma vez pela carga do Fluxo (rodada 2); sem ele, lê aqui.
    const contas = contasPre ?? await this.db.getAllAsync<ScopeAccount>(
      `SELECT id, initial_balance_cents, initial_balance_date FROM accounts
        WHERE include_in_general_balance = 1 AND archived_at IS NULL`
    );

    // ---------- ESCOPO VAZIO: 0,00 em todos os dias (igual ao BalanceService) ----------
    if (contas.length === 0) {
      const zeros: Record<string, number> = {};
      for (let d = 1; d <= lastDay; d++) {
        zeros[`${month}-${String(d).padStart(2, '0')}`] = 0;
      }
      return {
        efetivado: { ...zeros },
        previsto: { ...zeros },
        openingEfetivado: 0,
        openingPrevisto: 0,
      };
    }

    // ---------- ÂNCORA DO SALDO INICIAL (mesma divisão do BalanceService) ----------
    let s0Pre = 0;
    const initialByDay: Record<string, number> = {};
    for (const c of contas) {
      if (!c.initial_balance_date || c.initial_balance_date < monthStart) {
        s0Pre += c.initial_balance_cents;
      } else if (c.initial_balance_date <= endDate) {
        initialByDay[c.initial_balance_date] =
          (initialByDay[c.initial_balance_date] ?? 0) + c.initial_balance_cents;
      }
    }

    // ---------- 1) ABERTURA: livro-razão (O(1)) ou agregação bruta ----------
    const ledgerOpening = gross ? null : await this.monthLedger?.getMonthOpening(month).catch(() => null);
    // PARADIGMA: abertura Efetivada é base pura (confirmados) — livro
    // VELHO contaminava jan/27 com 443,65, por isso ela vinha sempre da
    // agregação bruta sobre o histórico inteiro. Rodada 4 (2026-12-25):
    // com o livro LIMPO para o mês (marca dirtyFrom acima do mês), a
    // abertura Efetivada do livro É a base pura — provado mês a mês no
    // backup, extrato idêntico — e a agregação histórica sai do caminho.
    // Livro sujo ou ausente: bruta como antes, Efetivada dela e só a
    // Prevista vindo do fechamento do livro.
    let openingEfetivado: number;
    let openingPrevisto: number;
    if (ledgerOpening && ledgerOpening.dirtyFrom > month) {
      openingEfetivado = ledgerOpening.efetCents;
      openingPrevisto = ledgerOpening.prevCents;
    } else {
      const raw = await this.rawOpening(monthStart, contas, s0Pre);
      openingEfetivado = raw.efet;
      openingPrevisto = ledgerOpening ? ledgerOpening.prevCents : raw.prev;
    }

    // ---------- 2) DELTAS DO MÊS (1 ida ao banco) ----------
    const rows = await this.monthDeltas(monthStart, endDate, contas);
    const efetivado: Record<string, number> = {};
    const previsto: Record<string, number> = {};
    for (const r of rows) {
      if (r.kind === 'efet') efetivado[r.d] = (efetivado[r.d] ?? 0) + r.net;
      else previsto[r.d] = (previsto[r.d] ?? 0) + r.net;
    }

    return buildExtrato({
      month,
      lastDay,
      openingEfetivado,
      openingPrevisto,
      initialByDay,
      deltas: { efetivado, previsto },
    });
  }

  /**
   * Deltas por dia DENTRO do mês. As cinco fontes do BalanceService, com
   * `effective_date/occurred_on` presos a [dia 1 .. último dia].
   */
  private async monthDeltas(
    monthStart: string,
    endDate: string,
    contas: ScopeAccount[]
  ): Promise<DeltaRow[]> {
    const ids = contas.map((c) => c.id);
    const marks = ids.map(() => '?').join(',');
    const p = [...ids, monthStart, endDate];
    return this.db.getAllAsync<DeltaRow>(
      `SELECT 'efet' AS kind, ${LIVRO_DATE} AS d,
              SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END) AS net
         FROM financial_moves fm
         LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
         LEFT JOIN transactions tx ON tx.id = fm.transaction_id
         LEFT JOIN installments inst_all ON inst_all.id = fm.installment_id
         LEFT JOIN installments inst_excl
                ON inst_excl.id = fm.installment_id AND inst_excl.status = 'PENDING'
        WHERE fm.account_id IN (${marks})
          AND fm.status = 'CONFIRMED'
          AND ${LIVRO_DATE} >= ? AND ${LIVRO_DATE} <= ?
          ${ANCHOR_LIVRO}
          AND inst_excl.id IS NULL
        GROUP BY ${LIVRO_DATE}
       UNION ALL
       SELECT 'prev', t.occurred_on,
              SUM(CASE WHEN t.type = 'INCOME' THEN t.amount_cents ELSE -t.amount_cents END)
         FROM transactions t
         LEFT JOIN accounts a_anchor ON a_anchor.id = t.account_id
        WHERE t.status = 'PENDING' AND t.card_id IS NULL AND t.type IN ('INCOME','EXPENSE')
          AND t.account_id IN (${marks})
          AND t.occurred_on >= ? AND t.occurred_on <= ?
          AND t.occurred_on >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
        GROUP BY t.occurred_on
       UNION ALL
       SELECT 'prev', t.occurred_on,
              SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END)
         FROM transactions t
         JOIN financial_moves fm ON fm.transaction_id = t.id
         LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
        WHERE t.status = 'PENDING' AND t.type = 'TRANSFER'
          AND fm.account_id IN (${marks})
          AND t.occurred_on >= ? AND t.occurred_on <= ?
          AND t.occurred_on >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
        GROUP BY t.occurred_on
       UNION ALL
       SELECT 'prev', i.due_date,
              SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END)
         FROM installments i
         JOIN installment_plans p ON p.id = i.plan_id
         JOIN financial_moves fm ON fm.installment_id = i.id
         LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
        WHERE p.account_id IN (${marks}) AND p.card_id IS NULL
          AND i.status = 'PENDING' AND fm.status = 'CONFIRMED'
          AND i.due_date >= ? AND i.due_date <= ?
          AND i.due_date >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
        GROUP BY i.due_date
       UNION ALL
       SELECT 'prev', due_date,
              -SUM(MAX(0, total_cents - credit_from_prev_cents - paid_cents))
         FROM invoices
        WHERE due_date >= ? AND due_date <= ? AND status != 'PAID'
          AND MAX(0, total_cents - credit_from_prev_cents - paid_cents) > 0
        GROUP BY due_date`,
      [...p, ...p, ...p, ...p, monthStart, endDate] as never
    );
  }

  /**
   * Abertura BRUTA (só com o livro sujo para o mês ou sem linha dele):
   * 1 consulta com as mesmas cinco fontes, tudo ANTES do dia 1.
   */
  private async rawOpening(
    monthStart: string,
    contas: ScopeAccount[],
    s0Pre: number
  ): Promise<{ efet: number; prev: number }> {
    const ids = contas.map((c) => c.id);
    const marks = ids.map(() => '?').join(',');
    const p = [...ids, monthStart];
    const rows = await this.db.getAllAsync<{ kind: string; v: number }>(
      `SELECT 'efet' AS kind,
              COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END), 0) AS v
         FROM financial_moves fm
         LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
         LEFT JOIN transactions tx ON tx.id = fm.transaction_id
         LEFT JOIN installments inst_all ON inst_all.id = fm.installment_id
        WHERE fm.account_id IN (${marks})
          AND fm.status = 'CONFIRMED' AND ${LIVRO_DATE} < ?
          ${ANCHOR_LIVRO}${PARCELA_ABERTA_FORA}
       UNION ALL
       SELECT 'prev',
              COALESCE(SUM(CASE WHEN t.type = 'INCOME' THEN t.amount_cents ELSE -t.amount_cents END), 0)
         FROM transactions t
         LEFT JOIN accounts a_anchor ON a_anchor.id = t.account_id
        WHERE t.status = 'PENDING' AND t.card_id IS NULL AND t.type IN ('INCOME','EXPENSE')
          AND t.account_id IN (${marks})
          AND t.occurred_on < ?
          AND t.occurred_on >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
       UNION ALL
       SELECT 'prev',
              COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END), 0)
         FROM transactions t
         JOIN financial_moves fm ON fm.transaction_id = t.id
         LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
        WHERE t.status = 'PENDING' AND t.type = 'TRANSFER'
          AND fm.account_id IN (${marks})
          AND t.occurred_on < ?
          AND t.occurred_on >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
       UNION ALL
       SELECT 'prev',
              COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN fm.amount_cents ELSE -fm.amount_cents END), 0)
         FROM installments i
         JOIN installment_plans p ON p.id = i.plan_id
         JOIN financial_moves fm ON fm.installment_id = i.id
         LEFT JOIN accounts a_anchor ON a_anchor.id = fm.account_id
        WHERE p.account_id IN (${marks}) AND p.card_id IS NULL
          AND i.status = 'PENDING' AND fm.status = 'CONFIRMED'
          AND i.due_date < ?
          AND i.due_date >= COALESCE(a_anchor.initial_balance_date, '0000-01-01')
       UNION ALL
       SELECT 'prev',
              -COALESCE(SUM(MAX(0, total_cents - credit_from_prev_cents - paid_cents)), 0)
         FROM invoices
        WHERE due_date < ? AND status != 'PAID'
          AND MAX(0, total_cents - credit_from_prev_cents - paid_cents) > 0`,
      [...p, ...p, ...p, ...p, monthStart] as never
    );
    let efet = s0Pre;
    let prev = s0Pre;
    for (const r of rows) {
      if (r.kind === 'efet') {
        efet += r.v;
        prev += r.v;
      } else {
        prev += r.v;
      }
    }
    return { efet, prev };
  }
}
