/**
 * RecurrenceService — recorrências mensais (Fase: lançamentos automáticos).
 * Idempotência por external_ref_id = 'REC:{ruleId}:{YYYY-MM}' (ARQ-003).
 * Chamado no boot do app e manualmente em Ajustes.
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { todaySP, monthOf, monthAdd, dayInMonth, lastDayNumberOf, addDays, daysBetween, noonUtcIsoOf, nextBusinessDay } from '../lib/dates';
import { RecurrenceRepo } from '../repos/misc';
import { TransactionRepo, FinancialMoveRepo } from '../repos/finance';
import type { RecurrenceRuleRow } from '../repos/misc';
import type { TransactionRow as TxRow, FinancialMoveRow } from '../repos/finance';
import type { CardInvoiceService } from './CardInvoiceService';

export interface RunRecurrencesResult {
  processedRules: number;
  createdTransactions: number;
  skippedMonths: number;
}

/** v9: resultado da propagação para meses futuros (previsão). */
export interface RunForecastResult {
  processedRules: number;
  createdForecast: number;
}

export class RecurrenceService {
  private rules: RecurrenceRepo;
  private transactions: TransactionRepo;
  private moves: FinancialMoveRepo;

  constructor(
    private db: DbDriver,
    /** v10: serviço de faturas — contas fixas em CARTÃO entram na fatura do mês. */
    private invoices?: CardInvoiceService
  ) {
    this.rules = new RecurrenceRepo(db);
    this.transactions = new TransactionRepo(db);
    this.moves = new FinancialMoveRepo(db);
  }

  /** Regra tem destino válido (conta OU cartão)? */
  private hasTarget(rule: RecurrenceRuleRow): boolean {
    return !!rule.account_id || !!rule.card_id;
  }

  /**
   * v68 "Repetir" — cadência da regra: step_days (7 = semanal) tem precedência;
   * sem step_days vale step_months (1=mensal, 2=bimestral, 3=trimestral,
   * 6=semestral, 12=anual). Regra antiga (coluna ausente/default) = mensal.
   */
  private stepOf(rule: RecurrenceRuleRow): { stepMonths: number; stepDays: number | null } {
    const sd = rule.step_days ?? null;
    if (sd != null && sd > 0) return { stepMonths: 1, stepDays: Math.trunc(sd) };
    return { stepMonths: Math.max(1, Math.trunc(rule.step_months ?? 1)), stepDays: null };
  }

  /** v68: para regra de passo MENSAL, este mês é mês de ocorrência? (cadência a partir do mês inicial) */
  private isCadenceMonth(rule: RecurrenceRuleRow, month: string, stepMonths: number): boolean {
    if (stepMonths <= 1) return true;
    const toIdx = (ym: string) => parseInt(ym.slice(0, 4), 10) * 12 + parseInt(ym.slice(5, 7), 10);
    return (toIdx(month) - toIdx(monthOf(rule.start_date))) % stepMonths === 0;
  }

  /**
   * v10 — conta fixa em CARTÃO: registra a compra do mês na fatura do cartão
   * (regra de corte pelo dia de fechamento). Erros de fatura fechada não
   * derrubam o processamento em lote — a ocorrência fica sem item de fatura
   * e pode ser registrada depois.
   * v12 — RECEITA fixa no cartão: entra como item NEGATIVO (crédito que abate
   * o total da fatura). O registro é idempotente por transação (CardInvoice).
   */
  private async registerCardOccurrence(rule: RecurrenceRuleRow, txId: string, ymd: string): Promise<void> {
    if (!rule.card_id || !this.invoices) return;
    try {
      const itemAmount = rule.type === 'INCOME' ? -rule.amount_cents : rule.amount_cents;
      // v26: "mês da fatura" escolhido na criação da fixa = deslocamento sobre a
      // regra de corte (vale para todas as ocorrências). 0 = regra padrão.
      let reference: string | undefined;
      const offset = rule.invoice_month_offset ?? 0;
      if (offset !== 0) {
        const card = await this.db.getFirstAsync<{ closing_day: number }>('SELECT closing_day FROM cards WHERE id = ?', [rule.card_id]);
        if (card) reference = monthAdd(this.invoices.referenceMonthForDate(card, ymd), offset);
      }
      await this.invoices.registerPurchase(rule.card_id, txId, itemAmount, noonUtcIsoOf(ymd), reference);
    } catch {
      // fatura fechada/limite de meses — o lançamento existe; a fatura pode ser ajustada depois
    }
  }

  /**
   * v22 (DESEMPENHO): candidatos calculados EM MEMÓRIA — o padrão da v86 do
   * forecast, agora no sweep: 2 leituras + 1 transação POR REGRA, em vez de
   * 3 consultas por mês desde o início da regra (uma fixa semanal de 2 anos
   * fazia ~312 consultas por sweep). Idempotente pela chave
   * REC:{ruleId}:{YYYY-MM} e pelo ref por DATA REC:{ruleId}:D:{YYYY-MM-DD}
   * das semanais (uq_tx_source_ref).
   * v68 "Repetir": cadências BIMESTRAL+ geram só nos meses delas; SEMANAL
   * itera de 7 em 7 dias. v87: ocorrência anterior ao início da regra não
   * nasce; o "Não Pago" (payment_hold) do usuário não é promovido.
   * v22 (ROBUSTEZ): falha numa regra não derruba o lote — as demais seguem
   * (antes, a exceção abortava o sweep e as regras seguintes não rodavam).
   */
  async runDueRecurrences(today?: string): Promise<RunRecurrencesResult> {
    const todayYmd = today ?? todaySP();
    const currentMonth = monthOf(todayYmd);
    const result: RunRecurrencesResult = { processedRules: 0, createdTransactions: 0, skippedMonths: 0 };

    const active = await this.rules.getActive();
    // Rodada 3 (2026-12-25): candidatos de TODAS as regras primeiro (só
    // memória, como o runForecast já fazia); o estado existente e as
    // exclusões são lidos depois, SÓ dos candidatos — antes lia TODAS
    // as ocorrências de recorrência e TODAS as exclusões do banco em
    // todo arranque, inclusive previsão futura e regra inativa. Regra
    // em conta grava multi-linha numa transação só; regra em cartão
    // segue o caminho da fatura, com transação própria por regra
    // (falha isolada, como antes).
    type Candidate = { month: string; ymd: string; ref: string; conta: boolean };
    const candidatesByRule: Array<{ rule: RecurrenceRuleRow; candidates: Candidate[] }> = [];
    for (const rule of active) {
      if (!this.hasTarget(rule)) continue;
      result.processedRules++;
      const { stepMonths, stepDays } = this.stepOf(rule);

      // ---------- 1) CANDIDATOS VENCIDOS (só memória) ----------
      // `conta` = candidato SEMANAL, que sempre contou skippedMonths quando
      // não criava nem promovia.
      const candidates: Candidate[] = [];
      if (stepDays) {
        let ymd = rule.start_date;
        let guard = 0;
        while (ymd <= todayYmd && !(rule.end_date && ymd > rule.end_date) && guard < 600) {
          guard++;
          candidates.push({ month: monthOf(ymd), ymd: nextBusinessDay(ymd), ref: `REC:${rule.id}:D:${ymd}`, conta: true });
          ymd = addDays(ymd, stepDays);
        }
      } else {
        const endMonth = rule.end_date ? monthOf(rule.end_date) : currentMonth;
        let month = monthOf(rule.start_date);
        let guard = 0;
        while (month <= currentMonth && month <= endMonth && guard < 120) {
          guard++;
          if (!this.isCadenceMonth(rule, month, stepMonths)) {
            month = monthAdd(month, 1);
            continue;
          }
          const day = Math.min(rule.day_of_month, lastDayNumberOf(month));
          const ymd = dayInMonth(month, day);
          // v87 (BUG MÉDIA): regra criada dia 20/01 com vencimento dia 5 gerava
          // uma ocorrência em 05/01 — ANTES da regra existir. Não nasce.
          if (ymd < rule.start_date) {
            result.skippedMonths++;
            month = monthAdd(month, 1);
            continue;
          }
          if (ymd > todayYmd || (rule.end_date && ymd > rule.end_date)) {
            result.skippedMonths++;
            month = monthAdd(month, 1);
            continue;
          }
          candidates.push({ month, ymd: nextBusinessDay(ymd), ref: `REC:${rule.id}:${month}`, conta: false });
          month = monthAdd(month, 1);
        }
      }
      if (candidates.length > 0) candidatesByRule.push({ rule, candidates });
    }

    // ---------- 2) ESTADO EXISTENTE (só candidatos/janela) ----------
    const existingByRef = new Map<string, { id: string; status: string; payment_hold: number | null }>();
    const excludedByRule = new Map<string, Set<string>>();
    if (candidatesByRule.length > 0) {
      const refs = candidatesByRule.flatMap(({ candidates }) => candidates.map((c) => c.ref));
      for (let i = 0; i < refs.length; i += 400) {
        const chunk = refs.slice(i, i + 400);
        const rows = await this.db.getAllAsync<{ id: string; external_ref_id: string; status: string; payment_hold: number | null }>(
          `SELECT id, external_ref_id, status, payment_hold FROM transactions
            WHERE recurrence_rule_id IS NOT NULL
              AND external_ref_id IN (${chunk.map(() => '?').join(',')})`,
          chunk as never
        );
        for (const r of rows) existingByRef.set(r.external_ref_id, r);
      }
      // Exclusões só das regras com candidato e da janela deles: mês
      // ('YYYY-MM') entre o primeiro e o último candidato, ou data
      // semanal ('D:YYYY-MM-DD') entre a primeira e a última data.
      const allCandidates = candidatesByRule.flatMap(({ candidates }) => candidates);
      const minMonth = allCandidates.reduce((a, c) => (c.month < a ? c.month : a), allCandidates[0].month);
      const maxMonth = allCandidates.reduce((a, c) => (c.month > a ? c.month : a), allCandidates[0].month);
      const minYmd = allCandidates.reduce((a, c) => (c.ymd < a ? c.ymd : a), allCandidates[0].ymd);
      const maxYmd = allCandidates.reduce((a, c) => (c.ymd > a ? c.ymd : a), allCandidates[0].ymd);
      const ruleIds = candidatesByRule.map(({ rule }) => rule.id);
      for (let i = 0; i < ruleIds.length; i += 400) {
        const chunk = ruleIds.slice(i, i + 400);
        const rows = await this.db.getAllAsync<{ rule_id: string; occurred_month: string }>(
          `SELECT rule_id, occurred_month FROM recurrence_exclusions
            WHERE rule_id IN (${chunk.map(() => '?').join(',')})
              AND ((occurred_month >= ? AND occurred_month <= ?)
                OR (occurred_month >= ? AND occurred_month <= ?))`,
          [...chunk, minMonth, maxMonth, `D:${minYmd}`, `D:${maxYmd}`] as never
        );
        for (const r of rows) {
          const set = excludedByRule.get(r.rule_id) ?? new Set<string>();
          set.add(r.occurred_month);
          excludedByRule.set(r.rule_id, set);
        }
      }
    }

    // ---------- 3) GRAVAÇÃO ----------
    const batchRows: Array<{ rule: RecurrenceRuleRow; ymd: string; ref: string }> = [];
    for (const { rule, candidates } of candidatesByRule) {
      const excluded = excludedByRule.get(rule.id) ?? new Set<string>();
      // v61 — NADA em CONTA é efetivado sozinho na data: a ocorrência da fixa
      // nasce como previsão (PENDING, sem movimento) e só vira saldo quando
      // o usuário marca. Fixa em CARTÃO segue entrando na fatura.
      if (!rule.card_id) {
        for (const c of candidates) {
          if (excluded.has(c.month) || excluded.has(`D:${c.ymd}`)) {
            if (c.conta) result.skippedMonths++;
            continue;
          }
          if (!existingByRef.has(c.ref)) batchRows.push({ rule, ymd: c.ymd, ref: c.ref });
          else if (c.conta) result.skippedMonths++;
        }
        continue;
      }
      try {
        await this.db.transactionAsync(async () => {
          for (const c of candidates) {
            // exclusões: mês (mensal) ou data ('D:' — semanal, v87)
            if (excluded.has(c.month) || excluded.has(`D:${c.ymd}`)) {
              if (c.conta) result.skippedMonths++;
              continue;
            }
            const ex = existingByRef.get(c.ref);
            if (!ex) {
              await this.createOccurrence(rule, c.ymd, c.ref, false);
              result.createdTransactions++;
            } else if (ex.status === 'PENDING' && (ex.payment_hold ?? 0) !== 1) {
              await this.promotePending(ex.id, rule, c.ymd);
              result.createdTransactions++;
            } else if (c.conta) {
              result.skippedMonths++;
            }
          }
        });
      } catch (err) {
        console.warn(`[RecurrenceService] sweep: regra ${rule.id} falhou (segue):`, err);
      }
    }
    // Conta: INSERT multi-linha em UMA transação (mesmas colunas e
    // valores do createOccurrence PENDING, sem movimento).
    if (batchRows.length > 0) {
      try {
        await this.db.transactionAsync(async () => {
          for (let i = 0; i < batchRows.length; i += 50) {
            const chunk = batchRows.slice(i, i + 50);
            const values = chunk.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',');
            const params: unknown[] = [];
            for (const { rule, ymd, ref } of chunk) {
              params.push(
                genId(), 'SIMPLE', rule.type, rule.amount_cents, ymd, noonUtcIsoOf(ymd),
                rule.description, rule.category_id ?? null, rule.account_id, null,
                null, 'RECURRENCE', ref, rule.id, 'PENDING', null, null, null
              );
            }
            await this.db.runAsync(
              `INSERT INTO transactions
                (id, kind, type, amount_cents, occurred_on, occurred_at, description, category_id,
                 account_id, transfer_account_id, card_id, source_system, external_ref_id, recurrence_rule_id, status, parent_transaction_id,
                 anticipated_installments, anticipated_discount_cents)
               VALUES ${values}`,
              params as never
            );
          }
        });
        result.createdTransactions += batchRows.length;
      } catch (err) {
        console.warn('[RecurrenceService] sweep: lote em conta falhou (segue):', err);
      }
    }
    return result;
  }

  /**
   * v9 — PROPAGAÇÃO PARA MESES FUTUROS (Fluxo): contas fixas (Fixo) nascem nos
   * próximos meses como PREVISÃO — transação com status PENDING e SEM movimento
   * financeiro (não afetam o saldo até serem marcadas como Pago/Recebido).
   * Idempotente pela mesma chave REC:{ruleId}:{YYYY-MM} (ARQ-003).
   * Roda no boot do app, ao criar uma conta fixa e manualmente via Ajustes.
   * v11: horizonte padrão ampliado para 24 meses (o Fluxo navega ±18 meses).
   * v16 (bugs 1 e 2): a propagação passa a incluir TAMBÉM o MÊS VIGENTE —
   * quando o dia da fixa ainda não chegou (ymd > hoje), a ocorrência do mês
   * atual nasce como PREVISÃO (PENDING) e aparece no Fluxo do mês corrente com
   * o botão Pago/Não pago (Recebido/Não recebido). Antes o mês vigente ficava
   * sem lançamento quando o dia era futuro (runDueRecurrences pulava e a
   * previsão começava só no mês seguinte). Meses ANTERIORES ao início da regra
   * não geram previsão (guarda start_date).
   * v68 "Repetir": cadências BIMESTRAL+ geram só nos meses delas; SEMANAL
   * itera de 7 em 7 dias (ref por DATA — pode haver mais de 1 no mês).
   */
  /**
   * v9 — PROPAGAÇÃO PARA MESES FUTUROS (Fluxo): contas fixas (Fixo) nascem nos
   * próximos meses como PREVISÃO — transação com status PENDING e SEM movimento
   * financeiro (não afetam o saldo até serem marcadas como Pago/Recebido).
   * Idempotente pela mesma chave REC:{ruleId}:{YYYY-MM} (ARQ-003).
   * Roda no boot do app, ao criar uma conta fixa e manualmente via Ajustes.
   * v11: horizonte padrão ampliado para 24 meses (o Fluxo navega ±18 meses).
   * v16 (bugs 1 e 2): a propagação passa a incluir TAMBÉM o MÊS VIGENTE —
   * quando o dia da fixa ainda não chegou (ymd > hoje), a ocorrência do mês
   * atual nasce como PREVISÃO (PENDING) e aparece no Fluxo do mês corrente com
   * o botão Pago/Não pago (Recebido/Não recebido). Antes o mês vigente ficava
   * sem lançamento quando o dia era futuro (runDueRecurrences pulava e a
   * previsão começava só no mês seguinte). Meses ANTERIORES ao início da regra
   * não geram previsão (guarda start_date).
   * v68 "Repetir": cadências BIMESTRAL+ geram só nos meses delas; SEMANAL
   * itera de 7 em 7 dias (ref por DATA — pode haver mais de 1 no mês).
   *
   * v86 (DESEMPENHO): os candidatos são calculados EM MEMÓRIA, o que já existe
   * vem em 2 leituras por regra (antes: 2 por mês) e a gravação inteira roda em
   * UMA transação por regra (antes: 1 BEGIN/COMMIT por mês — 24 por regra).
   *  v22 (ESTOQUE): o horizonte PADRÃO cai de 24 para 3 meses — o estoque de
   *  previsões paradas era o motor de crescimento de transactions (30 fixas =
   *  ~720 linhas PENDING). Meses além disso nascem SOB DEMANDA quando o
   *  usuário navega no Fluxo (ensureForecastThrough — idempotente, até 36).
   */
  async runForecast(monthsAhead = 2, today?: string): Promise<RunForecastResult> {
    const todayYmd = today ?? todaySP();
    const result: RunForecastResult = { processedRules: 0, createdForecast: 0 };
    const active = await this.rules.getActive();
    const horizon = monthAdd(monthOf(todayYmd), monthsAhead);
    // Candidatos de todas as regras primeiro (só memória): o que já
    // existe e as exclusões são lidos depois, SÓ dos candidatos e da
    // janela — antes lia TODOS os refs de recorrência e TODAS as
    // exclusões do banco em toda troca de mês do Fluxo.
    const candidatesByRule: Array<{
      rule: RecurrenceRuleRow;
      candidates: Array<{ month: string; ymd: string; ref: string }>;
    }> = [];
    for (const rule of active) {
      if (!this.hasTarget(rule)) continue;
      result.processedRules++;
      const { stepMonths, stepDays } = this.stepOf(rule);

      // ---------- 1) CANDIDATOS (só memória) ----------
      const candidates: Array<{ month: string; ymd: string; ref: string }> = [];
      const refOf = (ymd: string, month: string) =>
        stepDays ? `REC:${rule.id}:D:${ymd}` : `REC:${rule.id}:${month}`;

      if (stepDays) {
        // ---------- SEMANAL: previsões de 7 em 7 dias até o horizonte ----------
        let ymd = rule.start_date;
        let guard = 0;
        while (ymd <= `${horizon}-31` && !(rule.end_date && ymd > rule.end_date) && guard < 20000) {
          guard++;
          if (ymd > todayYmd) {
            const month = monthOf(ymd);
            candidates.push({ month, ymd: nextBusinessDay(ymd), ref: refOf(ymd, month) });
          }
          ymd = addDays(ymd, stepDays);
        }
      } else {
        const lastMonth = rule.end_date ? monthOf(rule.end_date) : horizon;
        // v16 (bugs 1 e 2): a propagação começa NO MÊS VIGENTE — a ocorrência do
        // mês atual com dia ainda não vencido nasce como previsão (PENDING).
        let month = monthOf(todayYmd);
        let guard = 0;
        while (month <= lastMonth && guard <= monthsAhead + 1) {
          guard++;
          // v68: fora da cadência (bimestral/trimestral/semestral/anual) não nasce
          if (!this.isCadenceMonth(rule, month, stepMonths)) {
            month = monthAdd(month, 1);
            continue;
          }
          const day = Math.min(rule.day_of_month, lastDayNumberOf(month));
          const ymd = dayInMonth(month, day);
          if (rule.end_date && ymd > rule.end_date) {
            month = monthAdd(month, 1);
            continue;
          }
          // v16: antes do início da regra não existe previsão (guarda start_date)
          if (ymd < rule.start_date) {
            month = monthAdd(month, 1);
            continue;
          }
          // v16: no MÊS VIGENTE, ocorrência já vencida (ymd <= hoje) é papel do
          // runDueRecurrences (nasce efetivada) — não vira previsão.
          if (month === monthOf(todayYmd) && ymd <= todayYmd) {
            month = monthAdd(month, 1);
            continue;
          }
          candidates.push({ month, ymd: nextBusinessDay(ymd), ref: refOf(ymd, month) });
          month = monthAdd(month, 1);
        }
      }
      if (candidates.length > 0) candidatesByRule.push({ rule, candidates });
    }

    // ---------- 2) O QUE JÁ EXISTE (só candidatos/janela) ----------
    const allExisting = new Set<string>();
    const excludedByRule = new Map<string, Set<string>>();
    if (candidatesByRule.length > 0) {
      const refs = candidatesByRule.flatMap(({ candidates }) => candidates.map((c) => c.ref));
      for (let i = 0; i < refs.length; i += 400) {
        const chunk = refs.slice(i, i + 400);
        const rows = await this.db.getAllAsync<{ external_ref_id: string }>(
          `SELECT external_ref_id FROM transactions
            WHERE source_system = 'RECURRENCE'
              AND external_ref_id IN (${chunk.map(() => '?').join(',')})`,
          chunk as never
        );
        for (const r of rows) allExisting.add(r.external_ref_id);
      }
      const ruleIds = candidatesByRule.map(({ rule }) => rule.id);
      for (let i = 0; i < ruleIds.length; i += 400) {
        const chunk = ruleIds.slice(i, i + 400);
        const rows = await this.db.getAllAsync<{ rule_id: string; occurred_month: string }>(
          `SELECT rule_id, occurred_month FROM recurrence_exclusions
            WHERE rule_id IN (${chunk.map(() => '?').join(',')})
              AND occurred_month >= ? AND occurred_month <= ?`,
          [...chunk, monthOf(todayYmd), horizon] as never
        );
        for (const r of rows) {
          const set = excludedByRule.get(r.rule_id) ?? new Set<string>();
          set.add(r.occurred_month);
          excludedByRule.set(r.rule_id, set);
        }
      }
    }

    // Salto de ano (2026-12-17): tocar num ano carrega janeiro dele e a
    // manutenção materializa TODOS os meses intermediários de uma vez
    // (jan/2028 = 13 meses x 25 regras = centenas de INSERT um a um,
    // tela travada). Regra em conta grava em LOTE multi-linha numa
    // transação só; regra em cartão segue o caminho da fatura.
    const batchRows: Array<{ rule: RecurrenceRuleRow; ymd: string; ref: string }> = [];
    for (const { rule, candidates } of candidatesByRule) {
      const excluded = excludedByRule.get(rule.id) ?? new Set<string>();
      const pendentes = candidates.filter((c) => !allExisting.has(c.ref) && !excluded.has(c.month));
      if (pendentes.length === 0) continue;

      // ---------- 3) GRAVAÇÃO ----------
      if (rule.card_id) {
        let criadas = 0;
        await this.db.transactionAsync(async () => {
          for (const c of pendentes) {
            await this.insertForecast(rule, c.ymd, c.ref);
            criadas++;
          }
        });
        result.createdForecast += criadas;
      } else {
        for (const c of pendentes) batchRows.push({ rule, ymd: c.ymd, ref: c.ref });
      }
    }
    if (batchRows.length > 0) {
      await this.db.transactionAsync(async () => {
        // 18 colunas x 50 linhas = 900 parâmetros (limite SQLite 999).
        for (let i = 0; i < batchRows.length; i += 50) {
          const chunk = batchRows.slice(i, i + 50);
          const values = chunk.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',');
          const params: unknown[] = [];
          for (const { rule, ymd, ref } of chunk) {
            params.push(
              genId(), 'SIMPLE', rule.type, rule.amount_cents, ymd, noonUtcIsoOf(ymd),
              rule.description, rule.category_id ?? null, rule.account_id, null,
              null, 'RECURRENCE', ref, rule.id, 'PENDING', null, null, null
            );
          }
          await this.db.runAsync(
            `INSERT INTO transactions
              (id, kind, type, amount_cents, occurred_on, occurred_at, description, category_id,
               account_id, transfer_account_id, card_id, source_system, external_ref_id, recurrence_rule_id, status, parent_transaction_id,
               anticipated_installments, anticipated_discount_cents)
             VALUES ${values}`,
            params as never
          );
        }
      });
      result.createdForecast += batchRows.length;
    }
    return result;
  }


  /** v22: criação crua da ocorrência EFETIVADA — CONFIRMED + movimento na
   *  conta (ou item de fatura no cartão). Chamada dentro da transação do
   *  sweep, já filtrada pelo chamador (candidato inexistente e não excluído).
   *  Diferença do forecast (insertForecast): entra no saldo imediatamente. */
  private async createOccurrence(rule: RecurrenceRuleRow, ymd: string, externalRef: string, asPending = false): Promise<void> {
    const tx: TxRow = {
      id: genId(),
      kind: 'SIMPLE',
      type: rule.type,
      amount_cents: rule.amount_cents,
      occurred_on: ymd,
      occurred_at: noonUtcIsoOf(ymd),
      description: rule.description,
      category_id: rule.category_id ?? null,
      account_id: rule.account_id,
      transfer_account_id: null,
      card_id: rule.card_id ?? null,
      source_system: 'RECURRENCE',
      external_ref_id: externalRef,
      recurrence_rule_id: rule.id,
      status: asPending ? 'PENDING' : 'CONFIRMED',
    };
    await this.transactions.insert(tx);
    if (asPending) return; // v60: previsão (receita) — sem movimento até o usuário marcar "Recebido"
    if (rule.card_id) {
      // v10: fixo em CARTÃO não gera move — a compra entra na FATURA do mês
      await this.registerCardOccurrence(rule, tx.id, ymd);
      return;
    }
    const move: FinancialMoveRow = {
      id: genId(),
      transaction_id: tx.id,
      installment_id: null,
      invoice_payment_id: null,
      account_id: rule.account_id!,
      direction: rule.type === 'INCOME' ? 'CREDIT' : 'DEBIT',
      amount_cents: rule.amount_cents,
      effective_date: ymd,
      status: 'CONFIRMED',
    };
    await this.moves.insert(move);
  }

  /** v9: promoção de previsão (PENDING) para efetivado (CONFIRMED + move/fatura).
   *  v22: roda DENTRO da transação do sweep (antes abria a própria — o lote
   *  do runDueRecurrences já está dentro de uma; transactionAsync aninha por
   *  SAVEPOINT, mas dentro do lote o custo é desnecessário). */
  private async promotePending(txId: string, rule: RecurrenceRuleRow, ymd: string): Promise<boolean> {
    const moves = await this.moves.getByTransaction(txId);
    const hasConfirmed = moves.some((m) => m.status === 'CONFIRMED');
    await this.transactions.setStatus(txId, 'CONFIRMED');
    if (rule.card_id) {
      // v10: fixo em CARTÃO — garante o item na fatura (sem movimento)
      await this.registerCardOccurrence(rule, txId, ymd);
      return true;
    }
    if (!hasConfirmed) {
      await this.moves.insert({
        id: genId(),
        transaction_id: txId,
        installment_id: null,
        invoice_payment_id: null,
        account_id: rule.account_id!,
        direction: rule.type === 'INCOME' ? 'CREDIT' : 'DEBIT',
        amount_cents: rule.amount_cents,
        effective_date: ymd,
        status: 'CONFIRMED',
      });
    }
    return true;
  }

  /** v86: gravação crua da previsão (já filtrada pelo chamador - sem checagens
   *  por linha, para caber numa ÚNICA transação por regra). */
  private async insertForecast(rule: RecurrenceRuleRow, ymd: string, externalRef: string): Promise<void> {
    const tx: TxRow = {
      id: genId(),
      kind: 'SIMPLE',
      type: rule.type,
      amount_cents: rule.amount_cents,
      occurred_on: ymd,
      occurred_at: noonUtcIsoOf(ymd),
      description: rule.description,
      category_id: rule.category_id ?? null,
      account_id: rule.account_id,
      transfer_account_id: null,
      card_id: rule.card_id ?? null,
      source_system: 'RECURRENCE',
      external_ref_id: externalRef,
      recurrence_rule_id: rule.id,
      status: 'PENDING', // previsão: não afeta o saldo até ser marcada Pago/Recebido
    };
    await this.transactions.insert(tx);
    // v12 (bug B): fixa no CARTÃO — a previsão JÁ entra na fatura do mês
    // futuro (idempotente; a promoção do mês não duplica o item)
    if (rule.card_id) {
      await this.registerCardOccurrence(rule, tx.id, ymd);
    }
  }


  async createRule(input: {
    description: string;
    type: 'INCOME' | 'EXPENSE';
    amountCents: number;
    dayOfMonth: number;
    startDate?: string;
    endDate?: string | null;
    accountId?: string | null;
    cardId?: string | null;
    categoryId?: string | null; // v7.1
    groupTransactionId?: string | null; // v11: grupo consolidado de origem
    /** v26: cartão — "mês da fatura" da 1ª ocorrência (vira deslocamento sobre o corte). */
    invoiceMonth?: string | null;
    /** v68 "Repetir": cadência — 1=mensal (padrão), 2=bimestral, 3=trimestral,
     *  6=semestral, 12=anual. */
    stepMonths?: number;
    /** v68 "Repetir": cadência em dias (7=semanal) — sobrepõe stepMonths. */
    stepDays?: number | null;
  }): Promise<RecurrenceRuleRow> {
    if (input.dayOfMonth < 1 || input.dayOfMonth > 31) throw new Error('Dia do mês deve estar entre 1 e 31');
    if (input.amountCents <= 0) throw new Error('Valor deve ser maior que zero');
    const row: RecurrenceRuleRow = {
      id: genId(),
      description: input.description,
      type: input.type,
      amount_cents: input.amountCents,
      frequency: 'MONTHLY',
      day_of_month: input.dayOfMonth,
      start_date: input.startDate ?? todaySP(),
      end_date: input.endDate ?? null,
      account_id: input.accountId ?? null,
      card_id: input.cardId ?? null,
      is_active: 1,
      category_id: input.categoryId ?? null,
      group_transaction_id: input.groupTransactionId ?? null,
      step_months: input.stepDays && input.stepDays > 0 ? 1 : Math.max(1, input.stepMonths ?? 1),
      step_days: input.stepDays && input.stepDays > 0 ? Math.trunc(input.stepDays) : null,
    };
    if (input.cardId && input.invoiceMonth) {
      const card = await this.db.getFirstAsync<{ closing_day: number }>('SELECT closing_day FROM cards WHERE id = ?', [input.cardId]);
      if (card && this.invoices) {
        const suggested = this.invoices.referenceMonthForDate(card, row.start_date);
        const [sy, sm] = suggested.split('-').map(Number);
        const [cy, cm] = input.invoiceMonth.split('-').map(Number);
        row.invoice_month_offset = (cy * 12 + cm) - (sy * 12 + sm);
      }
    }
    await this.rules.insert(row);
    return row;
  }

  async setActive(id: string, active: boolean): Promise<void> {
    await this.rules.setActive(id, active);
  }

  /**
   * Exclui as ocorrências da regra A PARTIR de fromYmd, inclusive (v7.0.6):
   *  - v10: as transações da regra com occurred_on >= fromYmd são APAGADAS
   *    fisicamente do banco (movimentos junto) — sem marca "Cancelado".
   *  - Ocorrências anteriores ficam intocadas (histórico preservado).
   *  - A regra recebe end_date = véspera de fromYmd: os próximos meses deixam
   *    de nascer.
   *  v18 (bug 4): ocorrências em CARTÃO tinham item de fatura (invoice_items)
   *  apontando para a transação — apagar a transação estourava
   *  "FOREIGN KEY constraint failed" e NADA era excluído (o erro aparecia no
   *  app ao excluir conta fixa no cartão). Agora o item sai primeiro e o total
   *  da fatura é recalculado, igual na exclusão de uma linha comum.
   */
  async excludeFrom(ruleId: string, fromYmd: string): Promise<{ voided: number }> {
    const rule = await this.rules.getById(ruleId);
    if (!rule) throw new Error('Regra não encontrada');
    return this.db.transactionAsync(async () => {
      const rows = await this.db.getAllAsync<{ id: string; card_id: string | null }>(
        'SELECT id, card_id FROM transactions WHERE recurrence_rule_id = ? AND occurred_on >= ?',
        [ruleId, fromYmd]
      );
      for (const tx of rows) {
        // Libera referências cruzadas antes de apagar (OFX, despensa, NFC-e)
        await this.db.runAsync('UPDATE ofx_statement_lines SET matched_transaction_id = NULL WHERE matched_transaction_id = ?', [tx.id]);
        await this.db.runAsync('UPDATE pantry_ledger SET transaction_id = NULL WHERE transaction_id = ?', [tx.id]);
        await this.db.runAsync('UPDATE nfce_documents SET transaction_id = NULL WHERE transaction_id = ?', [tx.id]);
        // v18 (bug 4): item de fatura da ocorrência em cartão sai ANTES da transação
        if (tx.card_id) {
          const item = await this.db.getFirstAsync<{ invoice_id: string }>(
            'SELECT invoice_id FROM invoice_items WHERE transaction_id = ?',
            [tx.id]
          );
          await this.db.runAsync('DELETE FROM invoice_items WHERE transaction_id = ?', [tx.id]);
          if (item) await this.invoices?.rebuildTotals(item.invoice_id);
        }
        await this.moves.deleteByTransaction(tx.id);
        await this.transactions.delete(tx.id);
      }
      await this.rules.setEndDate(ruleId, addDays(fromYmd, -1));
      return { voided: rows.length };
    });
  }

  /**
   * v177 — exclusão "este e os próximos" da conta fixa no Fluxo: igual ao
   * excludeFrom, mas apaga SÓ as ocorrências PENDING com occurred_on >=
   * fromYmd (a ocorrência tocada, se ainda não foi paga, e as previsões
   * dos próximos meses). Meses já efetivados (CONFIRMED) ficam — mesmo
   * princípio do parcelado (parcelas pagas nunca são excluídas). A regra
   * recebe end_date = véspera de fromYmd: os próximos meses deixam de
   * nascer. O desprendimento de referências é o mesmo do excludeFrom
   * (OFX, despensa, NFC-e, item de fatura em cartão + recálculo do total).
   */
  async excludePendingFrom(ruleId: string, fromYmd: string): Promise<{ voided: number }> {
    const rule = await this.rules.getById(ruleId);
    if (!rule) throw new Error('Regra não encontrada');
    return this.db.transactionAsync(async () => {
      const rows = await this.db.getAllAsync<{ id: string; card_id: string | null }>(
        "SELECT id, card_id FROM transactions WHERE recurrence_rule_id = ? AND occurred_on >= ? AND status = 'PENDING'",
        [ruleId, fromYmd]
      );
      for (const tx of rows) {
        // Libera referências cruzadas antes de apagar (OFX, despensa, NFC-e)
        await this.db.runAsync('UPDATE ofx_statement_lines SET matched_transaction_id = NULL WHERE matched_transaction_id = ?', [tx.id]);
        await this.db.runAsync('UPDATE pantry_ledger SET transaction_id = NULL WHERE transaction_id = ?', [tx.id]);
        await this.db.runAsync('UPDATE nfce_documents SET transaction_id = NULL WHERE transaction_id = ?', [tx.id]);
        // v18 (bug 4): item de fatura da ocorrência em cartão sai ANTES da transação
        if (tx.card_id) {
          const item = await this.db.getFirstAsync<{ invoice_id: string }>(
            'SELECT invoice_id FROM invoice_items WHERE transaction_id = ?',
            [tx.id]
          );
          await this.db.runAsync('DELETE FROM invoice_items WHERE transaction_id = ?', [tx.id]);
          if (item) await this.invoices?.rebuildTotals(item.invoice_id);
        }
        await this.moves.deleteByTransaction(tx.id);
        await this.transactions.delete(tx.id);
      }
      await this.rules.setEndDate(ruleId, addDays(fromYmd, -1));
      return { voided: rows.length };
    });
  }

  /**
   * Edita a regra de conta fixa (v7.0.5) — "da competência atual em diante":
   *  - Lançamentos de meses ANTERIORES nunca são tocados (histórico imutável, ARQ-005).
   *  - A competência do mês corrente, se já existir com o valor antigo e estiver
   *    CONFIRMED, é reposicionada para o novo valor (applyToCurrentMonth, default true).
   *  - As próximas competências passam a nascer com o novo valor automaticamente.
   * v17 (bug 2): o Fluxo reflete a alteração DE IMEDIATO — todas as
   *  ocorrências da competência atual em diante são SINCRONIZADAS na hora:
   *  novo valor, novo dia (data reposicionada em cada mês, com o movimento
   *  financeiro acompanhando) e nova descrição. Antes só o valor da
   *  competência CONFIRMED do mês corrente mudava; as previsões (PENDING) do
   *  mês vigente e dos meses seguintes continuavam com valor/dia antigos e o
   *  Fluxo mostrava o dado velho até a tela ser reaberta.
   */
  async updateRule(id: string, input: {
    amountCents?: number;
    dayOfMonth?: number;
    description?: string;
    /** v54 — categoria nova da regra (e das ocorrências a partir de `fromMonth`). */
    categoryId?: string | null;
    /** v81 — destino novo (conta OU cartão — informar um zera o outro). */
    accountId?: string | null;
    cardId?: string | null;
    /** v54 — "este e os próximos": a alteração vale a partir DESTA competência
     *  (default = mês corrente). Competências anteriores não são tocadas. */
    fromMonth?: string;
    applyToCurrentMonth?: boolean;
    today?: string; // injeção para testes/consistência com runDueRecurrences
  }): Promise<void> {
    const rule = await this.rules.getById(id);
    if (!rule) throw new Error('Regra não encontrada');
    if (input.amountCents != null && input.amountCents <= 0) throw new Error('Valor deve ser maior que zero');
    if (input.dayOfMonth != null && (input.dayOfMonth < 1 || input.dayOfMonth > 31)) {
      throw new Error('Dia do mês deve estar entre 1 e 31');
    }
    // v81 — destino EFETIVO (um lado só: informar a conta zera o cartão e vice-versa).
    const destChanged = input.accountId !== undefined || input.cardId !== undefined;
    const newAccountId = input.accountId !== undefined
      ? input.accountId
      : (input.cardId !== undefined ? null : rule.account_id);
    const newCardId = input.cardId !== undefined
      ? input.cardId
      : (input.accountId !== undefined ? null : rule.card_id);
    if (destChanged && !newAccountId && !newCardId) throw new Error('Escolha uma conta ou um cartão');

    await this.rules.updateRule(id, {
      amount_cents: input.amountCents,
      day_of_month: input.dayOfMonth,
      description: input.description?.trim() || undefined,
      category_id: input.categoryId,
      ...(destChanged ? { account_id: newAccountId, card_id: newCardId } : {}),
    });

    const todayYmd = input.today ?? todaySP();
    const curMonth = input.fromMonth ?? monthOf(todayYmd);
    const newAmount = input.amountCents ?? rule.amount_cents;
    const newDay = input.dayOfMonth ?? rule.day_of_month;
    const newDescription = input.description?.trim() || rule.description;
    const amountChanged = input.amountCents != null && input.amountCents !== rule.amount_cents;
    const dayChanged = input.dayOfMonth != null && input.dayOfMonth !== rule.day_of_month;
    // Regra EFETIVA pós-update (regravada na posição nova) — usada ao re-registrar
    // o item de fatura das ocorrências de cartão.
    const effectiveRule: RecurrenceRuleRow = {
      ...rule,
      amount_cents: newAmount,
      day_of_month: newDay,
      description: newDescription,
      account_id: newAccountId,
      card_id: newCardId,
    };
    /** Nova data da ocorrência do mês: dia novo, limitado ao último dia do mês, no próximo dia útil. */
    const reposiciona = (month: string): string =>
      nextBusinessDay(dayInMonth(month, Math.min(newDay, lastDayNumberOf(month))));

    // --- v17: sincroniza valor/dia/descrição de uma ocorrência (linha do Fluxo).
    const syncOcorrencia = async (txId: string, ymd: string, opts: { confirmed: boolean; currentAmount: number }) => {
      // Valor pontual do mês é exceção do usuário: sem valor novo informado,
      // ele fica (mudar só a data não pode trocar 1.750 por 5.250 da regra).
      const finalAmount = input.amountCents != null && (input.applyToCurrentMonth ?? true)
        ? newAmount
        : opts.currentAmount;
      if (opts.confirmed) {
        if (input.amountCents != null && (input.applyToCurrentMonth ?? true)) {
          await this.transactions.updateAmount(txId, newAmount);
          await this.moves.updateAmountByTransaction(txId, newAmount);
        }
        await this.db.runAsync('UPDATE transactions SET description = ? WHERE id = ?', [newDescription, txId]);
      } else if (input.amountCents != null) {
        await this.db.runAsync(
          'UPDATE transactions SET amount_cents = ?, description = ? WHERE id = ?',
          [newAmount, newDescription, txId]
        );
      } else {
        await this.db.runAsync('UPDATE transactions SET description = ? WHERE id = ?', [newDescription, txId]);
      }
      if (rule.card_id) {
        // Cartão: o item da fatura acompanha valor/data (idempotente; muda de
        // fatura quando o novo dia cruza o fechamento).
        await this.registerCardOccurrence({ ...effectiveRule, amount_cents: finalAmount }, txId, ymd);
      }
    };

    // 1) COMPETÊNCIA DO MÊS CORRENTE — valor/dia/descrição novos na tela Fluxo.
    let cur = await this.transactions.findByExternalRef('RECURRENCE', `REC:${id}:${curMonth}`);
    if (!cur && this.stepOf(rule).stepDays) {
      // v62 — regra SEMANAL: a ocorrência não tem a chave por mês (REC:id:D:ymd);
      // a da competência é a 1ª não anulada do mês.
      const sem = await this.db.getFirstAsync<{ id: string }>(
        `SELECT id FROM transactions
          WHERE recurrence_rule_id = ? AND status != 'VOIDED' AND substr(occurred_on, 1, 7) = ?
          ORDER BY occurred_on LIMIT 1`,
        [id, curMonth]
      );
      if (sem) cur = await this.transactions.getById(sem.id);
    }
    if (cur && cur.status !== 'VOIDED') {
      const novoYmd = dayChanged ? reposiciona(curMonth) : cur.occurred_on;
      const confirmed = cur.status === 'CONFIRMED';
      await syncOcorrencia(cur.id, novoYmd, { confirmed, currentAmount: cur.amount_cents });
      if (novoYmd !== cur.occurred_on) {
        // Reposiciona a DATA — a transação e o movimento financeiro junto.
        await this.db.runAsync(
          'UPDATE transactions SET occurred_on = ?, occurred_at = ? WHERE id = ?',
          [novoYmd, noonUtcIsoOf(novoYmd), cur.id]
        );
        // Movimento acompanha sempre (inclusive VOIDED de previsão
        // desmarcada): era o reparo global do promoteDuePendings que
        // realinhava depois, varrendo todos os movimentos (rodada 3).
        await this.db.runAsync(
          'UPDATE financial_moves SET effective_date = ? WHERE transaction_id = ?',
          [novoYmd, cur.id]
        );
      }
    }

    // 1b) v54 — categoria nova: ocorrência da competência + previsões seguintes.
    if (input.categoryId !== undefined) {
      await this.db.runAsync(
        `UPDATE transactions SET category_id = ?
          WHERE recurrence_rule_id = ? AND status != 'VOIDED'
            AND (occurred_on >= ?)`,
        [input.categoryId, id, dayInMonth(curMonth, 1)]
      );
    }

    // 2) PREVISÕES DOS MESES SEGUINTES (PENDING) — novo valor/dia/descrição.
    //    v22 (DESEMPENHO): valor e descrição são IGUAIS para todas as
    //    previsões — um único UPDATE em lote; o loop por linha fica só para
    //    o reposicionamento de data e a regravação do item de fatura (cartão).
    const pendentes = await this.db.getAllAsync<{ id: string; occurred_on: string; amount_cents: number }>(
      `SELECT id, occurred_on, amount_cents FROM transactions
        WHERE recurrence_rule_id = ? AND status = 'PENDING' AND occurred_on >= ?`,
      [id, dayInMonth(monthAdd(curMonth, 1), 1)]
    );
    // v87 (BUG ALTA): em regra SEMANAL (step_days), reposicionar TODAS as
    // previsões para o mesmo dia colapsava as ocorrências (duplicatas na mesma
    // data) e destruía a cadência de 7 em 7 dias — e o forecast só recriaria
    // as novas, nunca as erradas. Agora o deslocamento do dia é aplicado a
    // partir da ocorrência de referência: a cadência é preservada.
    const stepDays = this.stepOf(rule).stepDays;
    let deltaDias = 0;
    if (dayChanged && stepDays && cur && cur.status !== 'VOIDED') {
      const novoAncora = reposiciona(curMonth);
      deltaDias = daysBetween(cur.occurred_on, novoAncora);
    }
    if (pendentes.length > 0) {
      if (amountChanged) {
        await this.db.runAsync(
          `UPDATE transactions SET amount_cents = ?
            WHERE recurrence_rule_id = ? AND status = 'PENDING' AND occurred_on >= ?`,
          [newAmount, id, dayInMonth(monthAdd(curMonth, 1), 1)]
        );
      }
      if (newDescription !== rule.description) {
        await this.db.runAsync(
          `UPDATE transactions SET description = ?
            WHERE recurrence_rule_id = ? AND status = 'PENDING' AND occurred_on >= ?`,
          [newDescription, id, dayInMonth(monthAdd(curMonth, 1), 1)]
        );
      }
      for (const row of pendentes) {
        const month = row.occurred_on.slice(0, 7);
        const novoYmd = !dayChanged ? row.occurred_on : stepDays ? addDays(row.occurred_on, deltaDias) : reposiciona(month);
        if (rule.card_id) {
          // Cartão: o item da fatura acompanha valor/data (idempotente; muda
          // de fatura quando o novo dia cruza o fechamento).
          await this.registerCardOccurrence(
            { ...effectiveRule, amount_cents: amountChanged ? newAmount : row.amount_cents }, row.id, novoYmd);
        }
        if (novoYmd !== row.occurred_on) {
          await this.db.runAsync(
            'UPDATE transactions SET occurred_on = ?, occurred_at = ? WHERE id = ?',
            [novoYmd, noonUtcIsoOf(novoYmd), row.id]
          );
          // Movimento (se houver, ex.: VOIDED) acompanha a data nova.
          await this.db.runAsync(
            'UPDATE financial_moves SET effective_date = ? WHERE transaction_id = ?',
            [novoYmd, row.id]
          );
        }
      }
    }

    // 3) v81 — DESTINO novo: as PREVISÕES (PENDING) da competência em diante
    // passam para o destino novo (a ocorrência CONFIRMADA do mês corrente
    // fica onde está — o movimento/fatura já aconteceu). Cartão antigo: o
    // item da fatura é removido; cartão novo: o item é registrado com a data
    // FINAL (por isso este bloco roda DEPOIS do reposicionamento acima).
    // runDueRecurrences/runForecast não mudam: criam as próximas ocorrências
    // lendo account_id/card_id da regra — já o destino novo.
    if (destChanged && (newAccountId !== rule.account_id || newCardId !== rule.card_id)) {
      const futuras = await this.db.getAllAsync<{ id: string; occurred_on: string; card_id: string | null }>(
        `SELECT id, occurred_on, card_id FROM transactions
          WHERE recurrence_rule_id = ? AND status = 'PENDING' AND occurred_on >= ?`,
        [id, dayInMonth(curMonth, 1)]
      );
      for (const row of futuras) {
        if (row.card_id) {
          const item = await this.db.getFirstAsync<{ invoice_id: string }>('SELECT invoice_id FROM invoice_items WHERE transaction_id = ?', [row.id]);
          await this.db.runAsync('DELETE FROM invoice_items WHERE transaction_id = ?', [row.id]);
          if (item) await this.invoices?.rebuildTotals(item.invoice_id);
        }
      }
      await this.db.runAsync(
        `UPDATE transactions SET account_id = ?, card_id = ?
          WHERE recurrence_rule_id = ? AND status = 'PENDING' AND occurred_on >= ?`,
        [newAccountId, newCardId, id, dayInMonth(curMonth, 1)]
      );
      if (newCardId) {
        for (const row of futuras) {
          await this.registerCardOccurrence(effectiveRule, row.id, row.occurred_on);
        }
      }
    }
  }

  /**
   * v66 — REANCORA a cadência em meses (mensal, anual, bimestral, trimestral, semestral) quando uma
   * ocorrência é MOVIDA para outro mês com "este e os próximos": o mês/dia novo vira o da
   * cadência dali em diante (ex.: anual em dez → 15/06 passa a cair em 15/06 nos anos
   * seguintes). A ocorrência movida passa a usar a chave do mês novo (evita duplicata) e as
   * previsões seguintes nos meses antigos são regeradas.
   * v66.1 — vale também para a MENSAL: a previsão do mês de destino (recriada pelo
   * updateRule no dia novo) nasce na MESMA data da ocorrência movida — o filtro
   * `occurred_on > ?` não a pegava e ela ficava empilhada com a ocorrência movida
   * (duplicata no Fluxo). Semanal: nada a fazer (a chave é por data, não por mês).
   */
  async reanchorToOccurrence(ruleId: string, transactionId: string): Promise<void> {
    const rule = await this.rules.getById(ruleId);
    if (!rule) return;
    const { stepMonths, stepDays } = this.stepOf(rule);
    if (stepDays || stepMonths < 1) return;
    const tx = await this.transactions.getById(transactionId);
    if (!tx || tx.recurrence_rule_id !== ruleId || !tx.external_ref_id) return;
    const m = /^REC:[^:]+:(\d{4}-\d{2})$/.exec(tx.external_ref_id);
    if (!m) return;
    const competence = m[1];
    const novoMes = monthOf(tx.occurred_on);
    if (novoMes === competence) return; // só o dia mudou — o updateRule já cuidou
    await this.db.transactionAsync(async () => {
      // v66.1: a previsão do mês de destino morre ANTES da reatribuição da chave —
      // (source_system, external_ref_id) é UNIQUE no banco.
      const rows = await this.db.getAllAsync<{ id: string; card_id: string | null }>(
        `SELECT id, card_id FROM transactions
          WHERE recurrence_rule_id = ? AND status = 'PENDING' AND id != ?
            AND (occurred_on > ? OR external_ref_id = ?)`,
        [ruleId, transactionId, tx.occurred_on, `REC:${ruleId}:${novoMes}`]
      );
      for (const r of rows) {
        await this.db.runAsync('UPDATE ofx_statement_lines SET matched_transaction_id = NULL WHERE matched_transaction_id = ?', [r.id]);
        if (r.card_id) {
          const item = await this.db.getFirstAsync<{ invoice_id: string }>('SELECT invoice_id FROM invoice_items WHERE transaction_id = ?', [r.id]);
          await this.db.runAsync('DELETE FROM invoice_items WHERE transaction_id = ?', [r.id]);
          if (item) await this.invoices?.rebuildTotals(item.invoice_id);
        }
        await this.moves.deleteByTransaction(r.id);
        await this.transactions.delete(r.id);
      }
      await this.db.runAsync('UPDATE transactions SET external_ref_id = ? WHERE id = ?', [`REC:${ruleId}:${novoMes}`, transactionId]);
      await this.db.runAsync(
        'UPDATE recurrence_rules SET start_date = ?, day_of_month = ? WHERE id = ?',
        [tx.occurred_on, parseInt(tx.occurred_on.slice(8, 10), 10), ruleId]
      );
    });
    await this.runForecast();
  }

  /**
   * v63 — MUDA A FREQUÊNCIA de uma conta fixa já salva (ex.: mensal → anual, mensal →
   * semanal), "deste mês em diante": a ocorrência da competência `fromMonth` fica
   * (é a âncora), as PREVISÕES seguintes (PENDING) são apagadas e a regra passa a
   * gerar na cadência nova a partir da âncora. Efetivadas e meses anteriores não
   * são tocados.
   */
  async updateCadence(
    ruleId: string,
    cadence: { stepMonths: number; stepDays: number | null },
    fromMonth: string
  ): Promise<void> {
    const rule = await this.rules.getById(ruleId);
    if (!rule) throw new Error('Regra não encontrada');
    const newDays = cadence.stepDays && cadence.stepDays > 0 ? Math.trunc(cadence.stepDays) : null;
    const newMonths = newDays ? 1 : Math.max(1, Math.trunc(cadence.stepMonths || 1));
    const old = this.stepOf(rule);
    if (old.stepDays === newDays && (newDays != null || old.stepMonths === newMonths)) return; // nada mudou
    await this.db.transactionAsync(async () => {
      const anchorRow = await this.db.getFirstAsync<{ occurred_on: string }>(
        `SELECT occurred_on FROM transactions
          WHERE recurrence_rule_id = ? AND status != 'VOIDED' AND substr(occurred_on, 1, 7) = ?
          ORDER BY occurred_on LIMIT 1`,
        [ruleId, fromMonth]
      );
      const day = Math.min(rule.day_of_month, lastDayNumberOf(fromMonth));
      const anchorYmd = anchorRow?.occurred_on ?? dayInMonth(fromMonth, day);
      // previsões seguintes saem (com item de fatura, quando for cartão)
      const rows = await this.db.getAllAsync<{ id: string; card_id: string | null }>(
        `SELECT id, card_id FROM transactions
          WHERE recurrence_rule_id = ? AND status = 'PENDING' AND occurred_on > ?`,
        [ruleId, anchorYmd]
      );
      for (const tx of rows) {
        await this.db.runAsync('UPDATE ofx_statement_lines SET matched_transaction_id = NULL WHERE matched_transaction_id = ?', [tx.id]);
        if (tx.card_id) {
          const item = await this.db.getFirstAsync<{ invoice_id: string }>(
            'SELECT invoice_id FROM invoice_items WHERE transaction_id = ?',
            [tx.id]
          );
          await this.db.runAsync('DELETE FROM invoice_items WHERE transaction_id = ?', [tx.id]);
          if (item) await this.invoices?.rebuildTotals(item.invoice_id);
        }
        await this.moves.deleteByTransaction(tx.id);
        await this.transactions.delete(tx.id);
      }
      // nova âncora de geração: nunca recria a ocorrência-âncora (refs diferem
      // entre semanal "REC:id:D:ymd" e mensal "REC:id:YYYY-MM")
      let start = anchorYmd;
      if (newDays) start = addDays(anchorYmd, newDays);
      else if (old.stepDays) start = dayInMonth(monthAdd(monthOf(anchorYmd), newMonths), day);
      await this.db.runAsync(
        'UPDATE recurrence_rules SET step_months = ?, step_days = ?, start_date = ? WHERE id = ?',
        [newMonths, newDays, start, ruleId]
      );
    });
    await this.runForecast();
  }

  /**
   * v62 — ALTERA SÓ A OCORRÊNCIA de uma competência ("só este mês"): valor,
   * descrição e/ou categoria mudam apenas nas ocorrências da regra daquele mês;
   * a regra e os outros meses NÃO são tocados. Efetivada: o movimento acompanha;
   * cartão: o item da fatura acompanha.
   */
  async updateOccurrence(
    ruleId: string,
    month: string,
    patch: { amountCents?: number; description?: string; categoryId?: string | null; date?: string }
  ): Promise<number> {
    const rule = await this.rules.getById(ruleId);
    if (!rule) throw new Error('Regra não encontrada');
    if (patch.amountCents != null && patch.amountCents <= 0) throw new Error('Valor deve ser maior que zero');
    const rows = await this.db.getAllAsync<{ id: string; status: string; occurred_on: string; amount_cents: number }>(
      `SELECT id, status, occurred_on, amount_cents FROM transactions
        WHERE recurrence_rule_id = ? AND status != 'VOIDED' AND substr(occurred_on, 1, 7) = ?`,
      [ruleId, month]
    );
    for (const row of rows) {
      if (patch.amountCents != null) {
        if (row.status === 'CONFIRMED') {
          await this.transactions.updateAmount(row.id, patch.amountCents);
          await this.moves.updateAmountByTransaction(row.id, patch.amountCents);
        } else {
          await this.db.runAsync('UPDATE transactions SET amount_cents = ? WHERE id = ?', [patch.amountCents, row.id]);
        }
      }
      if (patch.description != null && patch.description.trim()) {
        await this.db.runAsync('UPDATE transactions SET description = ? WHERE id = ?', [patch.description.trim(), row.id]);
      }
      if (patch.categoryId !== undefined) {
        await this.db.runAsync('UPDATE transactions SET category_id = ? WHERE id = ?', [patch.categoryId, row.id]);
      }
      if (patch.date && patch.date !== row.occurred_on) {
        await this.db.runAsync('UPDATE transactions SET occurred_on = ?, occurred_at = ? WHERE id = ?', [patch.date, noonUtcIsoOf(patch.date), row.id]);
        // Movimento acompanha sempre (inclusive VOIDED — rodada 3).
        await this.db.runAsync('UPDATE financial_moves SET effective_date = ? WHERE transaction_id = ?', [patch.date, row.id]);
      }
      if (rule.card_id && (patch.amountCents != null || patch.date)) {
        await this.registerCardOccurrence(
          { ...rule, amount_cents: patch.amountCents ?? row.amount_cents }, row.id, patch.date ?? row.occurred_on);
      }
    }
    return rows.length;
  }

  async listRules(): Promise<RecurrenceRuleRow[]> {
    return this.rules.getAll();
  }

  /**
   * v11 (bug “Fixo/Parcelado somem nos meses seguintes”): garante que a
   * PREVISÃO das contas fixas cubra o mês que o usuário está vendo no Fluxo.
   * Idempotente (mesma chave REC:{ruleId}:{YYYY-MM}) — criar de novo não duplica.
   */

  /** Unificação: poda previsão canônica além da janela (atual+2). Exceção
   * do usuário (valor/data/descrição fora da regra, vínculo, hold) fica. */
  async pruneForecast(today = todaySP()): Promise<number> {
    const horizon = monthAdd(monthOf(today), 2);
    const rows = await this.db.getAllAsync<any>(
      `SELECT t.*, r.amount_cents AS r_amount, r.description AS r_desc, r.type AS r_type,
              r.category_id AS r_cat, r.account_id AS r_account, r.card_id AS r_card,
              r.day_of_month, r.start_date, r.end_date, r.is_active
         FROM transactions t JOIN recurrence_rules r ON r.id = t.recurrence_rule_id
        WHERE t.source_system = 'RECURRENCE' AND t.status = 'PENDING'
          AND substr(t.occurred_on,1,7) > ?`, [horizon]);
    // Em lote (2026-12-21): mesmos critérios, decididos em memória;
    // vínculos de TODOS os candidatos em 3 consultas e DELETE por
    // IN em blocos. Antes: 1 consulta de vínculos + 1 DELETE por
    // linha (poda de 413 previsões = ~830 idas ao banco no backup).
    const candidates: string[] = [];
    for (const t of rows) {
      const refMonth = /REC:[^:]+:(\d{4}-\d{2})$/.exec(t.external_ref_id ?? '')?.[1];
      if (!refMonth || refMonth <= horizon) continue;
      if (!t.is_active || t.card_id || t.parent_transaction_id || t.transfer_account_id) continue;
      if (t.amount_cents !== t.r_amount || t.description !== t.r_desc || t.type !== t.r_type) continue;
      if ((t.category_id ?? null) !== (t.r_cat ?? null) || (t.account_id ?? null) !== (t.r_account ?? null)) continue;
      if (t.payment_hold) continue;
      const day = Math.min(t.day_of_month, lastDayNumberOf(refMonth));
      const nominal = dayInMonth(refMonth, day);
      if (t.occurred_on !== nextBusinessDay(nominal)) continue;
      if (nominal < t.start_date || (t.end_date && nominal > t.end_date)) continue;
      candidates.push(t.id);
    }
    if (candidates.length === 0) return 0;
    const linked = new Set<string>();
    for (let i = 0; i < candidates.length; i += 400) {
      const chunk = candidates.slice(i, i + 400);
      const marks = chunk.map(() => '?').join(',');
      const linkRows = await this.db.getAllAsync<{ id: string }>(
        `SELECT transaction_id AS id FROM financial_moves WHERE transaction_id IN (${marks})
         UNION SELECT transaction_id FROM invoice_items WHERE transaction_id IN (${marks})
         UNION SELECT parent_transaction_id FROM transactions WHERE parent_transaction_id IN (${marks})`,
        [...chunk, ...chunk, ...chunk] as never
      );
      for (const r of linkRows) linked.add(r.id);
    }
    const ids = candidates.filter((id) => !linked.has(id));
    if (ids.length === 0) return 0;
    await this.db.transactionAsync(async () => {
      for (let i = 0; i < ids.length; i += 400) {
        const chunk = ids.slice(i, i + 400);
        await this.db.runAsync(
          `DELETE FROM transactions WHERE id IN (${chunk.map(() => '?').join(',')})`,
          chunk as never
        );
      }
    });
    return ids.length;
  }

  async ensureForecastThrough(targetMonth: string, today?: string): Promise<RunForecastResult> {
    const current = monthOf(today ?? todaySP());
    // v16 (bugs 1 e 2): targetMonth == current TAMBÉM propaga — a previsão do
    // mês vigente (dia ainda não vencido) passa a existir desde a abertura do
    // Fluxo, não só a dos meses seguintes.
    if (targetMonth < current) return { processedRules: 0, createdForecast: 0 };
    const toIdx = (ym: string) => parseInt(ym.slice(0, 4), 10) * 12 + parseInt(ym.slice(5, 7), 10);
    const diff = Math.max(toIdx(targetMonth) - toIdx(current), 1); // sem teto histórico
    return this.runForecast(diff, today);
  }
}
