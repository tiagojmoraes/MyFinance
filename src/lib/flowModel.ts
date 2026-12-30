/**
 * flowModel — modelo de dados da tela Fluxo (v13).
 *
 * Agregação mensal dos GRUPOS CONSOLIDADOS (função PURA sobre o banco — testável
 * em jest, sem React):
 *  · v13 (bug 1.A): o grupo com linhas Fixo/Parcelado PERPETUA nos meses
 *    seguintes — o cabeçalho é buscado DIRETO do banco quando o mês visto não é
 *    o mês do cabeçalho (antes o grupo sumia porque o cabeçalho não vinha no
 *    listFlow do mês).
 *  · v13 (bug 1.B): a expansão mostra EXATAMENTE os itens reais do mês — as
 *    linhas à vista (mês do cabeçalho), as ocorrências das fixas e as parcelas
 *    em conta daquele mês. Nada de linhas "de origem" duplicando o conteúdo.
 *  · v13 (2.B): os FILHOS já vêm carregados junto (childrenByGroup) — o chip de
 *    status Pago/Não pago funciona com o grupo RECOLHIDO e a ação vale para
 *    todo o agrupamento contido no card.
 */

import type { DbDriver } from '../db/types';
import { monthRange } from './dates';

/** Lançamento na tela Fluxo (linhas de transactions + metadados de exibição). */
export interface FlowTx {
  id: string;
  kind: string;
  type: string;
  amount_cents: number;
  occurred_on: string;
  description: string;
  status: string;
  source_system: string;
  recurrence_rule_id: string | null;
  parent_transaction_id: string | null;
  external_ref_id?: string | null;
  child_count: number;
  group_debits_cents: number;
  group_credits_cents: number;
  category_id: string | null;
  category_name: string | null;
  /** Pictograma da categoria (v70: ícone à esquerda da linha do Fluxo). */
  category_icon: string | null;
  account_name: string | null;
  card_name: string | null;
  account_id: string | null;
  card_id: string | null;
  transfer_account_name: string | null;
  plan_id: string | null;
  plan_total_installments: number | null;
  plan_paid_count: number | null;
  /** Regra da conta fixa (quando a linha é ocorrência de RECURRENCE). */
  rule_day_of_month?: number | null;
  rule_step_months?: number | null;
  rule_step_days?: number | null;
  rule_start_date?: string | null;
}

/** Parcela de plano (em conta) agregada na tela Fluxo. */
export interface InstAgg {
  installmentId: string;
  planId: string;
  description: string;
  sequenceNumber: number;
  totalInstallments: number;
  amountCents: number;
  dueDate: string;
  status: string;
  /** v14 (bug 2): EXPENSE = débito (−) · INCOME = receita parcelada (+). */
  type: string;
  /** v14 (bug 4): nome da conta — o card unificado mostra a conta como os demais. */
  accountName: string | null;
  /** v174 — id da conta do plano (para o casamento da Revisão saber de
   *  qual conta é o total do mês do grupo). */
  accountId?: string | null;
  /** Dados da regra do plano — para saber se o vencimento foi empurrado
   *  para o dia útil (asterisco no Fluxo). */
  firstDueDate?: string | null;
  stepMonths?: number | null;
  stepDays?: number | null;
  startSequence?: number | null;
}

/** v12/v13: o consolidado em um dado MÊS — cabeçalho + conteúdo REAL daquele mês. */
export interface GroupMonth {
  header: FlowTx;
  /** Ocorrências das CONTAS FIXAS do grupo com data NESTE mês. */
  occurrences: FlowTx[];
  /** Parcelas EM CONTA dos parcelamentos do grupo com vencimento NESTE mês. */
  installments: InstAgg[];
  /** O cabeçalho é deste mês? (as linhas à vista só existem nele) */
  isHeaderMonth: boolean;
}

// v50 — FLOW_COLUMNS sem subquery correlacionada por linha (200 linhas = 800 subqueries antes).
// Agora: 2 LEFT JOIN pré-agregados (1 GROUP BY cada) — mesmo resultado, 2 scans, não 800.
const FLOW_COLUMNS = `t.*, c.name AS category_name, c.icon AS category_icon, a.name AS account_name,
        cd.name AS card_name, ta.name AS transfer_account_name,
        ip.id AS plan_id,
        ip.total_installments AS plan_total_installments,
        COALESCE(paid_agg.paid_count, 0) AS plan_paid_count,
        COALESCE(child_agg.child_count, 0) AS child_count,
        COALESCE(child_agg.debits, 0) AS group_debits_cents,
        COALESCE(child_agg.credits, 0) AS group_credits_cents`;

const FLOW_JOINS = `LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN cards cd ON cd.id = t.card_id
         LEFT JOIN accounts ta ON ta.id = t.transfer_account_id
         LEFT JOIN installment_plans ip ON ip.original_transaction_id = t.id
         LEFT JOIN (SELECT plan_id, COUNT(*) AS paid_count FROM installments WHERE status = 'PAID' GROUP BY plan_id) paid_agg ON paid_agg.plan_id = ip.id
         LEFT JOIN (SELECT parent_transaction_id, COUNT(*) AS child_count, SUM(CASE WHEN type='EXPENSE' THEN amount_cents ELSE 0 END) AS debits, SUM(CASE WHEN type='INCOME' THEN amount_cents ELSE 0 END) AS credits FROM transactions WHERE status != 'VOIDED' AND parent_transaction_id IS NOT NULL GROUP BY parent_transaction_id) child_agg ON child_agg.parent_transaction_id = t.id`;

/** Divide uma lista em lotes — limite de parâmetros (`?`) do SQLite. */
function chunk<T>(items: T[], size = 400): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Cabeçalhos de grupos consolidados por ID (mesma forma do listMonth - v13, bug 1.A).
 *  v14 (bug 3): âncoras de parcelamento (source INSTALLMENT) nunca entram -
 *  elas NÃO são grupos consolidados do usuário. */
async function listGroupHeadersByIds(db: DbDriver, ids: string[]): Promise<FlowTx[]> {
  if (ids.length === 0) return [];
  const marks = ids.map(() => '?').join(',');
  const rows = await db.getAllAsync(
    `SELECT ${FLOW_COLUMNS}
       FROM transactions t
       ${FLOW_JOINS}
      WHERE t.id IN (${marks}) AND t.kind = 'CONSOLIDATED' AND t.source_system != 'INSTALLMENT' AND t.parent_transaction_id IS NULL`,
    ids as never
  );
  return rows as unknown as FlowTx[];
}

export interface GroupMonthsResult {
  /** Grupos consolidados deste mês (por id do cabeçalho). */
  gm: Record<string, GroupMonth>;
  /** Ids das ocorrências de fixas do grupo (saem da lista raiz). */
  occIds: Set<string>;
  /** Ids das parcelas em conta do grupo (saem da lista raiz). */
  instIds: Set<string>;
  /** v13 (2.B): filhos à vista por grupo — só no mês do cabeçalho (podem existir). */
  childrenByGroup: Record<string, FlowTx[]>;
}

/** Agrega os grupos consolidados de um mês (a lógica era da tela - agora testável).
 *
 *  v86 (DESEMPENHO): consultas em LOTE. Antes eram 5 consultas POR GRUPO dentro
 *  de um `for` (~100 idas ao SQLite numa tela com 20 grupos); agora são 5
 *  consultas fixas (regras, planos, ocorrências, parcelas e filhos) e a
 *  distribuição por grupo é feita em memória. As regras de negócio são as
 *  mesmas - só muda QUANTAS vezes o banco é consultado. */
export async function buildGroupMonths(
  db: DbDriver,
  month: string,
  allRows: FlowTx[]
): Promise<GroupMonthsResult> {
  const range = monthRange(month);
  const isGroupHeader = (t: FlowTx) => t.kind === 'CONSOLIDATED' && t.source_system !== 'INSTALLMENT';
  const headerRows = allRows.filter(isGroupHeader);

  // v13 (bug 1.A): grupos com linhas Fixo/Parcelado vinculadas podem ter o
  // cabeçalho em OUTRO mês - eles também aparecem neste mês.
  const linkedRows = await db.getAllAsync<{ id: string }>(
    `SELECT DISTINCT g.id AS id
       FROM transactions g
      WHERE g.kind = 'CONSOLIDATED' AND g.source_system != 'INSTALLMENT'
        AND (EXISTS (SELECT 1 FROM recurrence_rules r WHERE r.group_transaction_id = g.id)
          OR EXISTS (SELECT 1 FROM installment_plans p WHERE p.group_transaction_id = g.id))`
  );

  // v13 (bug 1.A): cabeçalhos que NÃO estão no listFlow deste mês vêm direto
  // do banco - é o que faz o grupo PERPETUAR nos meses seguintes.
  const headerIds = new Set(headerRows.map((t) => t.id));
  const missing = linkedRows.map((r) => r.id).filter((gid) => !headerIds.has(gid));
  const extraHeaders = await listGroupHeadersByIds(db, missing);
  const headerPool = [...headerRows, ...extraHeaders];
  const headerById = new Map(headerPool.map((h) => [h.id, h]));

  const groupIds = Array.from(new Set([...headerPool.map((t) => t.id), ...linkedRows.map((r) => r.id)]));
  const gm: Record<string, GroupMonth> = {};
  const occIds = new Set<string>();
  const instIds = new Set<string>();
  const childrenByGroup: Record<string, FlowTx[]> = {};
  if (groupIds.length === 0) return { gm, occIds, instIds, childrenByGroup };

  // ---------- 1) REGRAS e PLANOS de todos os grupos (2 consultas) ----------
  const rulesByGroup = new Map<string, string[]>();
  const ruleToGroup = new Map<string, string>();
  for (const part of chunk(groupIds)) {
    const marks = part.map(() => '?').join(',');
    const rows = await db.getAllAsync<{ id: string; group_transaction_id: string }>(
      `SELECT id, group_transaction_id FROM recurrence_rules WHERE group_transaction_id IN (${marks})`,
      part as never
    );
    for (const r of rows) {
      const list = rulesByGroup.get(r.group_transaction_id);
      if (list) list.push(r.id);
      else rulesByGroup.set(r.group_transaction_id, [r.id]);
      ruleToGroup.set(r.id, r.group_transaction_id);
    }
  }

  const plansByGroup = new Map<string, Array<{ id: string; card_id: string | null; account_id: string | null }>>();
  const planToGroup = new Map<string, string>();
  for (const part of chunk(groupIds)) {
    const marks = part.map(() => '?').join(',');
    const rows = await db.getAllAsync<{ id: string; group_transaction_id: string; card_id: string | null; account_id: string | null }>(
      `SELECT id, group_transaction_id, card_id, account_id
         FROM installment_plans WHERE group_transaction_id IN (${marks})`,
      part as never
    );
    for (const p of rows) {
      const list = plansByGroup.get(p.group_transaction_id);
      if (list) list.push({ id: p.id, card_id: p.card_id, account_id: p.account_id });
      else plansByGroup.set(p.group_transaction_id, [{ id: p.id, card_id: p.card_id, account_id: p.account_id }]);
      planToGroup.set(p.id, p.group_transaction_id);
    }
  }

  // ---------- 2) OCORRÊNCIAS das fixas do grupo NESTE mês (1 consulta em lotes) ----------
  const occByGroup = new Map<string, FlowTx[]>();
  for (const part of chunk(Array.from(ruleToGroup.keys()))) {
    const marks = part.map(() => '?').join(',');
    const rows = (await db.getAllAsync(
      `SELECT t.*, c.name AS category_name, a.name AS account_name,
              cd.name AS card_name, ta.name AS transfer_account_name,
              NULL AS plan_id, NULL AS plan_total_installments, NULL AS plan_paid_count,
              0 AS child_count, 0 AS group_debits_cents, 0 AS group_credits_cents,
              r.day_of_month AS rule_day_of_month, r.step_months AS rule_step_months,
              r.step_days AS rule_step_days, r.start_date AS rule_start_date
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN cards cd ON cd.id = t.card_id
         LEFT JOIN accounts ta ON ta.id = t.transfer_account_id
         LEFT JOIN recurrence_rules r ON r.id = t.recurrence_rule_id
        WHERE t.recurrence_rule_id IN (${marks})
          AND t.occurred_on >= ? AND t.occurred_on < ? AND t.status != 'VOIDED'`,
      [...part, range.start, range.end] as never
    )) as unknown as FlowTx[];
    for (const row of rows) {
      const gid = row.recurrence_rule_id ? ruleToGroup.get(row.recurrence_rule_id) : undefined;
      if (!gid) continue;
      const list = occByGroup.get(gid);
      if (list) list.push(row);
      else occByGroup.set(gid, [row]);
    }
  }

  // ---------- 3) PARCELAS EM CONTA dos planos do grupo (1 consulta em lotes) ----------
  const instByGroup = new Map<string, InstAgg[]>();
  const contaPlanIds: string[] = [];
  for (const plans of plansByGroup.values()) {
    for (const p of plans) if (!p.card_id && p.account_id) contaPlanIds.push(p.id);
  }
  for (const part of chunk(contaPlanIds)) {
    const marks = part.map(() => '?').join(',');
    const rows = (await db.getAllAsync(
      `SELECT ins.id AS installmentId,
              ins.plan_id AS planId,
              COALESCE(t.description, 'Parcelamento') AS description,
              ins.sequence_number AS sequenceNumber,
              p.total_installments AS totalInstallments,
              ins.amount_cents AS amountCents,
              ins.due_date AS dueDate,
              ins.status AS status,
              COALESCE(t.type, 'EXPENSE') AS type,
              a.name AS accountName,
              p.account_id AS accountId,
              p.first_due_date AS firstDueDate,
              p.step_months AS stepMonths,
              p.step_days AS stepDays,
              (SELECT MIN(sequence_number) FROM installments WHERE plan_id = p.id) AS startSequence
         FROM installments ins
         JOIN installment_plans p ON p.id = ins.plan_id
         LEFT JOIN transactions t ON t.id = p.original_transaction_id
         LEFT JOIN accounts a ON a.id = p.account_id
        WHERE ins.plan_id IN (${marks}) AND ins.status != 'CANCELED'
          AND ins.due_date >= ? AND ins.due_date < ?`,
      [...part, range.start, range.end] as never
    )) as unknown as InstAgg[];
    for (const row of rows) {
      const gid = planToGroup.get(row.planId);
      if (!gid) continue;
      const list = instByGroup.get(gid);
      if (list) list.push(row);
      else instByGroup.set(gid, [row]);
    }
  }

  // ---------- 3b) PARCELAS VINCULADAS ao card daquele mês (v120:
  // conversão unitário→consolidado só naquele mês). O plano NÃO aponta
  // para o grupo; só aquela parcela aponta para o cabeçalho do mês.
  for (const part of chunk(groupIds)) {
    const marks = part.map(() => '?').join(',');
    const rows = (await db.getAllAsync(
      `SELECT ins.id AS installmentId,
              ins.plan_id AS planId,
              COALESCE(t.description, 'Parcelamento') AS description,
              ins.sequence_number AS sequenceNumber,
              p.total_installments AS totalInstallments,
              ins.amount_cents AS amountCents,
              ins.due_date AS dueDate,
              ins.status AS status,
              COALESCE(t.type, 'EXPENSE') AS type,
              a.name AS accountName,
              p.account_id AS accountId,
              p.first_due_date AS firstDueDate,
              p.step_months AS stepMonths,
              p.step_days AS stepDays,
              ins.group_header_id AS groupHeaderId,
              (SELECT MIN(sequence_number) FROM installments WHERE plan_id = p.id) AS startSequence
         FROM installments ins
         JOIN installment_plans p ON p.id = ins.plan_id
         LEFT JOIN transactions t ON t.id = p.original_transaction_id
         LEFT JOIN accounts a ON a.id = p.account_id
        WHERE ins.group_header_id IN (${marks}) AND ins.status != 'CANCELED'`,
      part as never
    )) as unknown as Array<InstAgg & { groupHeaderId: string }>;
    for (const row of rows) {
      const list = instByGroup.get(row.groupHeaderId);
      if (list) {
        if (!list.some((i) => i.installmentId === row.installmentId)) list.push(row);
      } else instByGroup.set(row.groupHeaderId, [row]);
    }
  }

  // ---------- 4) FILHOS à vista dos grupos com cabeçalho NESTE mês (1 consulta) ----------
  const headerMonthIds = groupIds.filter((gid) => {
    const header = headerById.get(gid);
    return !!header && header.occurred_on.slice(0, 7) === month;
  });
  const childrenByParent = new Map<string, FlowTx[]>();
  for (const part of chunk(headerMonthIds)) {
    const marks = part.map(() => '?').join(',');
    const rows = (await db.getAllAsync(
      `SELECT t.*, c.name AS category_name, a.name AS account_name,
              cd.name AS card_name, ta.name AS transfer_account_name,
              NULL AS plan_id, NULL AS plan_total_installments, NULL AS plan_paid_count,
              0 AS child_count, 0 AS group_debits_cents, 0 AS group_credits_cents
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN cards cd ON cd.id = t.card_id
         LEFT JOIN accounts ta ON ta.id = t.transfer_account_id
        WHERE t.parent_transaction_id IN (${marks})
        ORDER BY t.type DESC, t.amount_cents DESC`,
      part as never
    )) as unknown as FlowTx[];
    for (const row of rows) {
      const pid = (row as unknown as { parent_transaction_id: string | null }).parent_transaction_id;
      if (!pid) continue;
      const list = childrenByParent.get(pid);
      if (list) list.push(row);
      else childrenByParent.set(pid, [row]);
    }
  }

  // ---------- 5) MONTAGEM (em memória) ----------
  for (const gid of groupIds) {
    const header = headerById.get(gid);
    if (!header) continue;
    const occurrences = occByGroup.get(gid) ?? [];
    const installments = instByGroup.get(gid) ?? [];
    const isHeaderMonth = header.occurred_on.slice(0, 7) === month;
    // Sem conteúdo no mês (cabeçalho em outro mês, sem ocorrência/parcela):
    // o grupo não aparece neste mês (ex.: ocorrência do mês foi excluída).
    if (!isHeaderMonth && occurrences.length === 0 && installments.length === 0) continue;
    gm[gid] = { header, occurrences, installments, isHeaderMonth };
    for (const o of occurrences) occIds.add(o.id);
    for (const i of installments) instIds.add(i.installmentId);
    // v13 (2.B): filhos à vista já carregados - o chip de status do grupo
    // funciona com a setinha RECOLHIDA e a expansão não refaz a busca.
    if (isHeaderMonth) childrenByGroup[gid] = childrenByParent.get(gid) ?? [];
  }
  return { gm, occIds, instIds, childrenByGroup };
}

/**
 * v88 (BUG): a DATA que o card do consolidado mostra é a do MÊS VISTO — não
 *  mais a data do lançamento original (cabeçalho).
 *
 *  Antes: o card imprimia sempre `header.occurred_on`; ao passar os meses, a
 *  data ficava "presa" na data do lançamento e não batia com o mês do filtro.
 *  Agora:
 *   · no mês do CABEÇALHO → a data do cabeçalho (a data real do lançamento);
 *   · nos outros meses → a PRIMEIRA data de conteúdo do mês (ocorrência da
 *     conta fixa ou vencimento da parcela mais antigo) — o card fica sempre
 *     dentro do mês que o usuário está olhando.
 */
export function groupMonthDate(grp: GroupMonth): string {
  if (grp.isHeaderMonth) return grp.header.occurred_on;
  const dates: string[] = [];
  for (const o of grp.occurrences) dates.push(o.occurred_on);
  for (const i of grp.installments) dates.push(i.dueDate);
  dates.sort();
  return dates[0] ?? grp.header.occurred_on;
}

/** Débitos/créditos do consolidado NO MÊS visto (v13: os totais das linhas à
 *  vista contam SÓ no mês do cabeçalho — antes vazavam para todo mês).
 *  v14 (bug 2): parcelas INCOME (receita parcelada) contam como CRÉDITO. */
export function groupMonthTotals(grp: GroupMonth): { debits: number; credits: number } {
  const headerDebits = grp.isHeaderMonth ? (grp.header.group_debits_cents ?? 0) : 0;
  const headerCredits = grp.isHeaderMonth ? (grp.header.group_credits_cents ?? 0) : 0;
  const debits =
    headerDebits +
    grp.occurrences.filter((o) => o.type === 'EXPENSE').reduce((a, b) => a + b.amount_cents, 0) +
    grp.installments.filter((i) => i.type !== 'INCOME').reduce((a, b) => a + b.amountCents, 0);
  const credits =
    headerCredits +
    grp.occurrences.filter((o) => o.type === 'INCOME').reduce((a, b) => a + b.amount_cents, 0) +
    grp.installments.filter((i) => i.type === 'INCOME').reduce((a, b) => a + b.amountCents, 0);
  return { debits, credits };
}

/**
 * v161 — totais de UM grupo no mês visto, para a tela de Alterar: a MESMA
 * conta do Fluxo (buildGroupMonths + groupMonthTotals), carregada direto
 * para um só grupo, sem precisar da lista do mês. As consultas de
 * ocorrências e parcelas são as mesmas dos passos 2–3 de buildGroupMonths
 * (mesma janela do mês, mesmos filtros de status, só planos em conta).
 *
 * Por que a edição precisa disto: ela somava o ESQUEMA das linhas
 * (consolidatedGroupTotals) — fixa 1x o valor da regra; parcelado =
 * total / nº total de parcelas — enquanto o Fluxo soma os ITENS REAIS do
 * mês: ocorrências com o valor gravado (0..n no mês) e parcelas com
 * vencimento no mês, que dividem o total pelas parcelas RESTANTES quando a
 * "parcela atual" > 1 e carregam o resto na última. Por isso os dois
 * divergiam (ex.: R$ 925,93 a mais no Fluxo no grupo do 13º). Agora a
 * edição lê o mesmo número que o Fluxo mostra.
 */
export async function getGroupMonthTotals(
  db: DbDriver,
  groupId: string,
  month: string
): Promise<{ debits: number; credits: number }> {
  const content = await loadGroupMonthContent(db, groupId, month);
  return groupMonthTotalsFromContent(content);
}

function groupMonthTotalsFromContent(
  content: Awaited<ReturnType<typeof loadGroupMonthContent>>
): { debits: number; credits: number } {
  if (!content.header) return { debits: 0, credits: 0 };
  return groupMonthTotals({
    header: content.header,
    occurrences: content.occurrences,
    installments: content.installments,
    isHeaderMonth: content.isHeaderMonth,
  });
}

/** Totais + valores por linha do grupo no mês com UMA carga só do
 *  conteúdo (a edição do grupo pedia os dois e loadGroupMonthContent
 *  rodava 2×). lineValues null = a parte por linha falhou (a tela abre
 *  com o esquema, como antes); os totais vêm mesmo assim. */
export async function getGroupMonthTotalsAndLineValues(
  db: DbDriver,
  groupId: string,
  month: string
): Promise<{ totals: { debits: number; credits: number }; lineValues: GroupMonthLineValues | null }> {
  const content = await loadGroupMonthContent(db, groupId, month);
  const totals = groupMonthTotalsFromContent(content);
  let lineValues: GroupMonthLineValues | null = null;
  try {
    lineValues = await groupMonthLineValuesFromContent(db, groupId, content);
  } catch {
    lineValues = null;
  }
  return { totals, lineValues };
}

/** v174 — total do mês de um grupo consolidado QUITADO, para o casamento
 *  da Revisão com o total do grupo (não com uma linha só). */
export interface PaidGroupMonthTotal {
  groupId: string;
  description: string;
  /** Conta dos itens do grupo no mês (null quando o grupo mistura contas). */
  accountId: string | null;
  /** Cartão dos itens do grupo no mês (null quando mistura ou não tem). */
  cardId: string | null;
  /** Total do mês com sinal: + receita, − despesa (mesmo sinal da linha do banco). */
  signedCents: number;
}

/**
 * v174 — totais do mês dos grupos consolidados QUITADOS (o Fluxo mostra
 * "Pago"): a MESMA conta do Fluxo (buildGroupMonths + groupMonthTotals +
 * groupStatusInfo), sem duplicar a lógica. Só entram grupos com tudo pago
 * no mês — grupo previsto ou com item em aberto nunca casa, para não
 * esconder um lançamento que ainda falta importar. A conta/cartão do
 * grupo é a dos itens do mês (cabeçalho, ocorrências, filhos à vista e
 * parcelas em conta); grupo que mistura contas não casa com nenhuma.
 */
export function paidGroupMonthTotals(built: GroupMonthsResult): PaidGroupMonthTotal[] {
  return groupMonthTotalsByDone(built, true);
}

/** v182 — totais do mês dos grupos consolidados em ABERTO (nem tudo pago
 *  no mês): a MESMA conta do Fluxo que a v174, só muda o filtro — o grupo
 *  em aberto vira "A efetivar" na Revisão em vez de "Já existe". */
export function openGroupMonthTotals(built: GroupMonthsResult): PaidGroupMonthTotal[] {
  return groupMonthTotalsByDone(built, false);
}

function groupMonthTotalsByDone(built: GroupMonthsResult, allDone: boolean): PaidGroupMonthTotal[] {
  const out: PaidGroupMonthTotal[] = [];
  for (const [gid, grp] of Object.entries(built.gm)) {
    const children = built.childrenByGroup[gid] ?? [];
    const info = groupStatusInfo(grp, children);
    if (!info || info.allDone !== allDone) continue;
    const { debits, credits } = groupMonthTotals(grp);
    const signedCents = credits - debits;
    if (signedCents === 0) continue;
    const accountIds = new Set<string>();
    const cardIds = new Set<string>();
    const collect = (t: FlowTx) => {
      if (t.account_id) accountIds.add(t.account_id);
      if (t.card_id) cardIds.add(t.card_id);
    };
    collect(grp.header);
    grp.occurrences.forEach(collect);
    children.forEach(collect);
    for (const inst of grp.installments) {
      if (inst.accountId) accountIds.add(inst.accountId);
    }
    out.push({
      groupId: gid,
      description: grp.header.description,
      accountId: accountIds.size === 1 ? [...accountIds][0] : null,
      cardId: cardIds.size === 1 ? [...cardIds][0] : null,
      signedCents,
    });
  }
  return out;
}

/**
 * v167 — VALOR DO MÊS POR LINHA, para a tela de Alterar o grupo: a MESMA
 * conta do Fluxo (ocorrências + parcelas do mês, mesma janela e filtros de
 * getGroupMonthTotals), mas ABERTA por linha — cada conta fixa soma as
 * ocorrências da SUA regra no mês; cada parcelamento soma as parcelas EM
 * CONTA com vencimento no mês. A tela mostra esse valor em cada linha (o
 * mesmo que soma no Fluxo), em vez do valor do esquema (regra / total).
 *
 * Plano sem parcela no mês (cadência que pula o mês, ou plano de CARTÃO —
 * fora do Fluxo, que só conta conta): vale a 1ª parcela EM ABERTO (o valor
 * da próxima parcela). Sem parcela em aberto, a linha não entra no mapa e
 * a tela usa o esquema (total / valor fixo).
 */
export interface GroupMonthLineValues {
  /** Soma das ocorrências do mês por id da regra (conta fixa). */
  byRuleId: Record<string, number>;
  /** Soma das parcelas do mês por id do plano (em conta; sem parcela no
   *  mês, a 1ª em aberto). */
  byPlanId: Record<string, number>;
  /** Planos com parcela DE VERDADE no mês (sem o fallback da 1ª em aberto). */
  monthPlanIds: string[];
  /** Regras fixas com ocorrência DE VERDADE no mês. */
  monthRuleIds: string[];
  /** Filhos à vista do mês: só existem no mês do cabeçalho (regra do
   *  Fluxo em buildGroupMonths passo 4) — fora dele, lista vazia. */
  monthChildIds: string[];
}

export async function getGroupMonthLineValues(
  db: DbDriver,
  groupId: string,
  month: string
): Promise<GroupMonthLineValues> {
  const content = await loadGroupMonthContent(db, groupId, month);
  return groupMonthLineValuesFromContent(db, groupId, content);
}

async function groupMonthLineValuesFromContent(
  db: DbDriver,
  groupId: string,
  content: Awaited<ReturnType<typeof loadGroupMonthContent>>
): Promise<GroupMonthLineValues> {
  const byRuleId: Record<string, number> = {};
  for (const o of content.occurrences) {
    if (!o.recurrence_rule_id) continue;
    byRuleId[o.recurrence_rule_id] = (byRuleId[o.recurrence_rule_id] ?? 0) + o.amount_cents;
  }
  const byPlanId: Record<string, number> = {};
  for (const i of content.installments) {
    byPlanId[i.planId] = (byPlanId[i.planId] ?? 0) + i.amountCents;
  }
  const monthPlanIds = Object.keys(byPlanId);
  // Planos sem parcela no mês: a 1ª em aberto (próxima parcela), em lote.
  const planRows = await db.getAllAsync<{ id: string }>(
    'SELECT id FROM installment_plans WHERE group_transaction_id = ?',
    [groupId] as never
  );
  const missing = planRows.map((p) => p.id).filter((id) => byPlanId[id] == null);
  for (const part of chunk(missing)) {
    const marks = part.map(() => '?').join(',');
    const rows = await db.getAllAsync<{ plan_id: string; amount_cents: number }>(
      `SELECT plan_id, amount_cents FROM installments
        WHERE plan_id IN (${marks}) AND status = 'PENDING'
        ORDER BY sequence_number`,
      part as never
    );
    const seen = new Set<string>();
    for (const r of rows) {
      if (seen.has(r.plan_id)) continue;
      seen.add(r.plan_id);
      byPlanId[r.plan_id] = r.amount_cents;
    }
  }
  const monthChildIds = content.isHeaderMonth
    ? (await db.getAllAsync<{ id: string }>(
        "SELECT id FROM transactions WHERE parent_transaction_id = ? AND status != 'VOIDED'",
        [groupId] as never
      )).map((r) => r.id)
    : [];
  return { byRuleId, byPlanId, monthPlanIds, monthRuleIds: Object.keys(byRuleId), monthChildIds };
}

/** Conteúdo REAL de um grupo num mês (cabeçalho + ocorrências + parcelas em
 *  conta) — carga compartilhada por getGroupMonthTotals e
 *  getGroupMonthLineValues. As consultas são as dos passos 2–3 de
 *  buildGroupMonths (mesma janela do mês, mesmos filtros de status, só
 *  planos em conta). */
async function loadGroupMonthContent(
  db: DbDriver,
  groupId: string,
  month: string
): Promise<{ header: FlowTx | undefined; occurrences: FlowTx[]; installments: InstAgg[]; isHeaderMonth: boolean }> {
  const [header] = await listGroupHeadersByIds(db, [groupId]);
  if (!header) return { header: undefined, occurrences: [], installments: [], isHeaderMonth: false };
  const range = monthRange(month);

  const ruleRows = await db.getAllAsync<{ id: string }>(
    'SELECT id FROM recurrence_rules WHERE group_transaction_id = ?',
    [groupId] as never
  );
  const occurrences: FlowTx[] = [];
  for (const part of chunk(ruleRows.map((r) => r.id))) {
    const marks = part.map(() => '?').join(',');
    const rows = (await db.getAllAsync(
      `SELECT t.*, c.name AS category_name, a.name AS account_name,
              cd.name AS card_name, ta.name AS transfer_account_name,
              NULL AS plan_id, NULL AS plan_total_installments, NULL AS plan_paid_count,
              0 AS child_count, 0 AS group_debits_cents, 0 AS group_credits_cents,
              r.day_of_month AS rule_day_of_month, r.step_months AS rule_step_months,
              r.step_days AS rule_step_days, r.start_date AS rule_start_date
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN cards cd ON cd.id = t.card_id
         LEFT JOIN accounts ta ON ta.id = t.transfer_account_id
         LEFT JOIN recurrence_rules r ON r.id = t.recurrence_rule_id
        WHERE t.recurrence_rule_id IN (${marks})
          AND t.occurred_on >= ? AND t.occurred_on < ? AND t.status != 'VOIDED'`,
      [...part, range.start, range.end] as never
    )) as unknown as FlowTx[];
    occurrences.push(...rows);
  }

  const planRows = await db.getAllAsync<{ id: string; card_id: string | null; account_id: string | null }>(
    'SELECT id, card_id, account_id FROM installment_plans WHERE group_transaction_id = ?',
    [groupId] as never
  );
  const contaPlanIds = planRows.filter((p) => !p.card_id && p.account_id).map((p) => p.id);
  const installments: InstAgg[] = [];
  for (const part of chunk(contaPlanIds)) {
    const marks = part.map(() => '?').join(',');
    const rows = (await db.getAllAsync(
      `SELECT ins.id AS installmentId,
              ins.plan_id AS planId,
              COALESCE(t.description, 'Parcelamento') AS description,
              ins.sequence_number AS sequenceNumber,
              p.total_installments AS totalInstallments,
              ins.amount_cents AS amountCents,
              ins.due_date AS dueDate,
              ins.status AS status,
              COALESCE(t.type, 'EXPENSE') AS type,
              a.name AS accountName,
              p.account_id AS accountId,
              p.first_due_date AS firstDueDate,
              p.step_months AS stepMonths,
              p.step_days AS stepDays,
              (SELECT MIN(sequence_number) FROM installments WHERE plan_id = p.id) AS startSequence
         FROM installments ins
         JOIN installment_plans p ON p.id = ins.plan_id
         LEFT JOIN transactions t ON t.id = p.original_transaction_id
         LEFT JOIN accounts a ON a.id = p.account_id
        WHERE ins.plan_id IN (${marks}) AND ins.status != 'CANCELED'
          AND ins.due_date >= ? AND ins.due_date < ?`,
      [...part, range.start, range.end] as never
    )) as unknown as InstAgg[];
    installments.push(...rows);
  }

  // v120: parcelas vinculadas ao card daquele mês entram no conteúdo.
  const linked = (await db.getAllAsync(
    `SELECT ins.id AS installmentId, ins.plan_id AS planId,
            COALESCE(t.description, 'Parcelamento') AS description,
            ins.sequence_number AS sequenceNumber,
            p.total_installments AS totalInstallments,
            ins.amount_cents AS amountCents, ins.due_date AS dueDate,
            ins.status AS status, COALESCE(t.type, 'EXPENSE') AS type,
            a.name AS accountName, p.account_id AS accountId,
            p.first_due_date AS firstDueDate, p.step_months AS stepMonths,
            p.step_days AS stepDays,
            (SELECT MIN(sequence_number) FROM installments WHERE plan_id = p.id) AS startSequence
       FROM installments ins
       JOIN installment_plans p ON p.id = ins.plan_id
       LEFT JOIN transactions t ON t.id = p.original_transaction_id
       LEFT JOIN accounts a ON a.id = p.account_id
      WHERE ins.group_header_id = ? AND ins.status != 'CANCELED'`,
    [groupId] as never
  )) as unknown as InstAgg[];
  for (const row of linked) {
    if (!installments.some((i) => i.installmentId === row.installmentId)) {
      installments.push(row);
    }
  }

  return {
    header,
    occurrences,
    installments,
    isHeaderMonth: header.occurred_on.slice(0, 7) === month,
  };
}

/**
 * v13 (2.B): itens do grupo que PARTICIPAM do status Pago/Não pago — linhas à
 * vista + ocorrências de fixas EM CONTA + parcelas em conta. Itens de CARTÃO
 * não entram (são pagos pela fatura, ciclo próprio).
 */
export function groupStatusItems(grp: GroupMonth, children: FlowTx[]): { txs: FlowTx[]; insts: InstAgg[] } {
  const eligible = (t: FlowTx) =>
    t.status !== 'VOIDED' &&
    t.kind === 'SIMPLE' &&
    !t.card_id &&
    !!t.account_id &&
    (t.type === 'INCOME' || t.type === 'EXPENSE');
  return {
    txs: [...children, ...grp.occurrences].filter(eligible),
    insts: grp.installments.filter((i) => i.status !== 'CANCELED'),
  };
}

/** v13 (2.B): estado do status do grupo (null = nada a alternar — sem chip). */
export function groupStatusInfo(
  grp: GroupMonth,
  children: FlowTx[]
): { allDone: boolean; isIncome: boolean; count: number } | null {
  const { txs, insts } = groupStatusItems(grp, children);
  const count = txs.length + insts.length;
  if (count === 0) return null;
  const allDone =
    txs.every((t) => t.status === 'CONFIRMED') && insts.every((i) => i.status === 'PAID');
  return { allDone, isIncome: grp.header.type === 'INCOME', count };
}

/**
 * v17 (melhoria 2): "sabor" do consolidado NO MÊS — o card do grupo segue o
 * MESMO padrão visual dos lançamentos normais na mesma linha:
 *   [Número da Parcela/Total] [Parcelado] [Status]  · ou  ·  [✓ Fixa] [Fixo] [Status]
 *  - fixo: existem ocorrências de conta fixa do grupo neste mês (bolinha ✓).
 *  - parcelado: existem parcelas em conta deste mês (pill X/N da 1ª parcela).
 *  - Um grupo misto (fixa + parcelado) mostra os dois marcadores.
 */
export function groupKindInfo(grp: GroupMonth): {
  fixo: boolean;
  parcelado: boolean;
  /** Pill representativa do parcelamento (1ª parcela à vista no mês). */
  pill: { current: number; total: number } | null;
} {
  const fixo = grp.occurrences.length > 0;
  const first = grp.installments[0];
  return {
    fixo,
    parcelado: grp.installments.length > 0,
    pill: first ? { current: first.sequenceNumber, total: first.totalInstallments } : null,
  };
}

/** v14 — item ordenado da expansão do CONSOLIDADO (receitas primeiro, depois
 *  despesas; cada bloco do MAIOR valor para o MENOR; empate por descrição A→Z). */
export interface GroupSortedItem {
  kind: 'tx' | 'inst';
  isIncome: boolean;
  cents: number;
  description: string;
  node: FlowTx | InstAgg;
}

/** v14 — junta os três conjuntos do mês numa ÚNICA lista ordenada:
 *  1º RECEITAS (tx.type === 'INCOME' OU inst.type === 'INCOME');
 *  2º DESPESAS (qualquer outro tipo);
 *  cada bloco do MAIOR valor (`tx.amount_cents` / `inst.amountCents`) para o
 *  MENOR; empate resolve por descrição A→Z (pt-BR).
 *  O caller (a tela Fluxo) controla se `children` entra ou não — se o grupo
 *  não está no mês do cabeçalho, passe lista vazia. */
export function sortGroupItems(
  children: FlowTx[],
  occurrences: FlowTx[],
  installments: InstAgg[]
): GroupSortedItem[] {
  const out: GroupSortedItem[] = [];
  const pushTx = (n: FlowTx): void => {
    out.push({
      kind: 'tx',
      isIncome: n.type === 'INCOME',
      cents: n.amount_cents,
      description: n.description ?? '',
      node: n,
    });
  };
  for (const ch of children) pushTx(ch);
  for (const o of occurrences) pushTx(o);
  for (const inst of installments) {
    out.push({
      kind: 'inst',
      isIncome: inst.type === 'INCOME',
      cents: inst.amountCents,
      description: inst.description ?? '',
      node: inst,
    });
  }
  out.sort((a, b) => {
    if (a.isIncome !== b.isIncome) return a.isIncome ? -1 : 1; // receitas ANTES
    if (a.cents !== b.cents) return b.cents - a.cents;          // maior → menor
    return a.description.localeCompare(b.description, 'pt-BR');
  });
  return out;
}

// v49 FIX — global cache REMOVIDO (key só headerId, nunca invalidava -> valor/data antigos). Cache correto é o useMemo do Fluxo (depende de gm).
