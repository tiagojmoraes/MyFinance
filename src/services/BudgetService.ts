/**
 * BudgetService (v42) — ORÇAMENTOS MENSAIS por categoria (item ▸ subitem).
 *
 * Regras confirmadas pelo usuário:
 *  · o orçamento aponta para UMA categoria (item ou subitem) com VIGÊNCIA:
 *    alterar vale do mês editado para frente, o passado fica como estava
 *    (budget_versions; regra do Tiago em 2026-12-28);
 *  · "GASTOU" no mês = TUDO daquela categoria:
 *      - despesas SIMPLES do mês (à vista em conta, compras no cartão,
 *        ocorrências de contas fixas, linhas de grupos consolidados) pela
 *        DATA DO LANÇAMENTO (occurred_on) — CONFIRMED e PREVISÃO (PENDING);
 *      - PARCELAS (em conta e no cartão) pelo MÊS DA COMPRA (v72 — regra do
 *        usuário: "o orçamento é dentro do mês mesmo que o pagamento seja no
 *        próximo"): o plano INTEIRO soma no mês da transação-âncora, pela
 *        occurred_on dela — nunca espalhado pelos vencimentos até 2027. A
 *        âncora fica FORA da soma para não contar em dobro;
 *  · v72 — PAI COBRE A SUBÁRVORE INTEIRA: o gasto do item pai inclui TODAS as
 *    subcategorias dele (coletânea recursiva), tenham elas orçamento ou não
 *    — antes, subitens sem orçamento escapavam da composição do pai;
 *  · transitória do cartão orçado segue a lógica do orçamento: NÃO desconta
 *    o Previsto dos dias intermediários (nem dia da compra, nem vencimento
 *    dentro do mês); o saldo aberto abate só o fechamento (último dia),
 *    junto do saldo do orçamento (getTransitoryClosingAdjustCents);
 *  · o card no Fluxo mostra, por orçamento: ORÇADO • PREVISTO • GASTO (v68 —
 *    orçado = limite; previsto = lançamentos ainda não efetivados; gasto = já
 *    efetivados) e a barrinha de conclusão; o total que falta fica no cabeçalho;
 *  · v68: compromissos de contas fora do escopo entram no "Saldo do dia"
 *    do Fluxo (getMonthFluxAdjust); a transitória do cartão, não — só no
 *    fechamento do mês.
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import { nowIso, lastDayNumberOf, monthRange, monthOf, todaySP, addMonths, addDays, monthAdd, dayInMonth } from '../lib/dates';
import { VersionedCache } from '../lib/versionedCache';
import { budgetCoverage, type BudgetCoverage } from '../lib/budgetCoverage';
import { normalizeUnitToken } from '../parsers/nfceText';

/** Rótulo da unidade no histórico (só exibição — qty e valores nunca mudam):
 *  o catálogo é o master e manda no significado; a nota manda na quantidade
 *  daquela compra. Mesma dimensão → rótulo convergido em maiúsculas
 *  (PC/BDJ/PCT + catálogo UN → UN; KG + catálogo G → KG, quantidade legível
 *  como veio). Dimensão divergente (ex.: PERU 4,038 KG com catálogo UN) ou
 *  sigla desconhecida → fica como veio da nota, só maiúscula. */
const UNIT_LABEL: Record<string, string> = {
  UN: 'UN', UND: 'UN', UNID: 'UN', UNIDADE: 'UN', UNIDADES: 'UN',
  KG: 'KG', KGS: 'KG', QUILO: 'KG', QUILOS: 'KG',
  G: 'G', GR: 'G', GRAMAS: 'G',
  L: 'L', LT: 'L', LITRO: 'L', LITROS: 'L',
  ML: 'ML', MILILITRO: 'ML', MILILITROS: 'ML',
};
/** Embalagens contáveis: 1 embalagem = 1 unidade no catálogo master. */
const COUNTABLE_PACKAGING = new Set([
  'PC', 'BDJ', 'PCT', 'CX', 'FD', 'SC', 'GF', 'LA', 'AM', 'FR',
  'PACOTE', 'BANDEJA', 'FARDO',
]);
function unitLabel(raw: string | null | undefined, baseUnit?: string | null): string {
  const token = normalizeUnitToken(raw);
  if (!token) return 'UN';
  const canonical = UNIT_LABEL[token];
  if (baseUnit === 'UN' && COUNTABLE_PACKAGING.has(token)) return 'UN';
  return canonical ?? token;
}

export interface BudgetRow {
  id: string;
  category_id: string;
  amount_cents: number;
  is_active: number;
  /** Mês (YYYY-MM) a partir do qual esta versão vale. */
  effective_month: string;
  is_deleted: number;
  created_at: string;
  category_name: string;
  parent_name: string | null;
  /** Pai da categoria orçada (null = orçamento na categoria toda). */
  parent_id: string | null;
}

export interface BudgetSummaryItem {
  budgetId: string;
  categoryId: string;
  /** Pictograma da categoria (mesma consulta das categorias, sem leitura nova). */
  icon?: string | null;
  label: string;
  amountCents: number;
  spentCents: number;
  remainingCents: number;
  /** 0-100+ (pode passar de 100 quando estoura). */
  pct: number;
  active: boolean;
  /** v68 "Orçado • Previsto • Gasto": soma dos lançamentos PENDENTES
   *  (previsão) da categoria no mês — ainda NÃO efetivados. */
  previstoCents: number;
  /** v68 "Orçado • Previsto • Gasto": soma dos lançamentos JÁ EFETIVADOS
   *  (CONFIRMED) da categoria no mês. spentCents continua sendo o total
   *  comprometido (previsto + efetivado) — compatibilidade com a tela Orçamento. */
  efetivadoCents: number;
  /** v67 (BUG 4): item PAI cujo total vem da SOMA dos orçamentos dos subitens
   *  (pai R$ 100 = 60 + 40) — o valor próprio do pai não soma por cima. */
  composedFromSubs?: boolean;
  /** v67 (BUG 4): subitem que compõe o item pai — aparece com a barrinha dele,
   *  mas fica FORA dos totais para não contar em dobro. */
  partOfParent?: boolean;
  /** v67 (BUG 4): id do orçamento do item pai (quando partOfParent). */
  parentBudgetId?: string | null;
  /** v90 — `YYYY-MM` da criação do orçamento (mês de início do plano).
   *  Usado pelo Fluxo para ESCONDER o card de Orçamento em meses anteriores
   *  à criação (era fonte de confusão: o usuário via o card com "0 ativo(s)"
   *  em meses passados). */
  createdMonth: string;
  /** Gasto por subcategoria dentro da categoria orçada (informação). */
  subBreakdown?: Array<{ categoryId: string; name: string; icon?: string | null; spentCents: number; budgetCents?: number }>;
  /** Teto que sobra para o resto da categoria após subcategorias com teto próprio. */
  restBudgetCents?: number;
}

export interface BudgetMonthSummary {
  items: BudgetSummaryItem[];
  budgetedCents: number;
  spentCents: number;
  /** v68: totais da nova leitura "Orçado • Previsto • Gasto". */
  previstoCents: number;
  efetivadoCents: number;
  /** Total que falta (pode ser negativo se estourou). */
  remainingCents: number;
}

/** Contexto compartilhado do recálculo do livro: orçamentos ativos +
 *  categorias lidos UMA vez e reaproveitados por resumo/ajuste/
 *  compromisso/transitória da faixa (antes cada um relia os dois). */
export interface BudgetRecalcContext {
  budgets: BudgetRow[];
  catRows: Array<{ id: string; parent_id: string | null; name: string; icon: string | null }>;
}

interface BudgetSummaryPrefetch {
  budgets: BudgetRow[];
  catRows: Array<{ id: string; parent_id: string | null; name: string; icon?: string | null }>;
  simpleRows: Array<{ cid: string; pending: number; confirmed: number }>;
  instRows: Array<{ cid: string; pending: number; confirmed: number }>;
  splitRows: Array<{ tx_id: string; cid: string | null; pending: number; confirmed: number; split_json: string | null }>;
}

export class BudgetService {
  // v98 — DESEMPENHO DO FLUXO: memo por mês + `dataVersion` (a tela do Fluxo
  // passa a versão atual do app). Mesmo valor, mesma versão = mesmo cache;
  // qualquer escrita tripudial `bump()` (versão++) → recalcula.
  private summaryCache = new VersionedCache<BudgetMonthSummary>();
  private adjustCache = new VersionedCache<{ previsto: Record<string, number>; efetivado: Record<string, number> }>();
  // Rodada 2 (2026-12-25): orçamentos ativos + categorias lidos UMA vez por
  // versão e compartilhados por resumo/ajuste/transitória/faixa do livro
  // (antes cada um relia os dois na mesma carga do Fluxo).
  private contextCache = new VersionedCache<BudgetRecalcContext>();
  // Linhas do ajuste diário guardadas por versão e compartilhadas entre
  // meses: a consulta é a mesma, sem piso/teto de mês (superconjunto), e
  // cada mês filtra em memória exatamente como a faixa do livro já fazia
  // (d <= fim do mês e fatura vencendo depois do dia 1). Navegar de mês
  // não varre mais o histórico orçado desde 2016 a cada mês frio.
  private adjustRowsCache = new VersionedCache<Awaited<ReturnType<BudgetService['loadFluxAdjustRows']>>>();
  // Transitória já sincronizada nesta versão+dia: sincronizar de novo sem
  // escrita no meio devolve o mesmo resultado varrendo tudo. Quem escreveu
  // sem bump (manutenção do Fluxo, materialização do livro) força.
  private transitorySyncedAt: { version: number; day: string } | null = null;
  private transitorySyncPromise: Promise<number> | null = null;
  private transitoryTableExists = false;

  constructor(private db: DbDriver) {}

  /** v98: chamada após uma escrita (save/setActive/remove). Limpa TUDO: a
   *  lista de orçamentos mudou, e cada mês já cacheado precisa recalcular. */
  private ledgerDirtyHook: ((month: string) => Promise<void>) | null = null;
  setLedgerDirtyHook(fn: (month: string) => Promise<void>): void { this.ledgerDirtyHook = fn; }
  invalidateAll(month: string = monthOf(todaySP())): void {
    this.summaryCache.clear();
    this.adjustCache.clear();
    this.contextCache.clear();
    this.adjustRowsCache.clear();
    this.transitorySyncedAt = null;
    void this.ledgerDirtyHook?.(month);
  }

  /** Manutenção escreveu lançamento sem bump (previsão/promovido/parcela):
   *  as linhas do ajuste guardadas por versão estão velhas — a próxima
   *  leitura varre de novo e guarda o retrato novo. Orçamentos/categorias
   *  a manutenção não escreve, então o contexto fica. */
  invalidateAdjustRows(): void {
    this.adjustRowsCache.clear();
    this.adjustCache.clear();
  }

  private static validMonth(month: string): string {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês do orçamento inválido');
    return month;
  }

  /** Todas as versões, da mais antiga para a mais nova. */
  private async listVersions(): Promise<BudgetRow[]> {
    return this.db.getAllAsync<BudgetRow>(
      `SELECT b.id, b.category_id, v.amount_cents, v.is_active,
              v.effective_month, v.is_deleted, b.created_at,
              c.name AS category_name, p.name AS parent_name, p.id AS parent_id
         FROM budgets b
         JOIN budget_versions v ON v.budget_id = b.id
         JOIN categories c ON c.id = b.category_id
         LEFT JOIN categories p ON p.id = c.parent_id
        ORDER BY v.effective_month, b.id`
    );
  }

  /** Versão vigente de cada orçamento no mês: a última que começou
   *  até ele. Alteração em jan/2027 não reescreve dez/2026. */
  private static atMonth(rows: BudgetRow[], month: string, activeOnly = false): BudgetRow[] {
    const byId = new Map<string, BudgetRow>();
    for (const row of rows) {
      if (row.effective_month > month) continue;
      const cur = byId.get(row.id);
      if (!cur || row.effective_month >= cur.effective_month) byId.set(row.id, row);
    }
    return [...byId.values()].filter((b) =>
      b.is_deleted !== 1 && (!activeOnly || b.is_active === 1));
  }

  /** Primeiro mês de planejamento: menor vigência ativa. Antes
   *  dele o Resumo do mês não existe no Fluxo (Tiago, 2026-12-29). */
  async firstMonth(): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ m: string | null }>(
      'SELECT MIN(effective_month) AS m FROM budget_versions WHERE is_active = 1 AND is_deleted = 0'
    );
    return row?.m ?? null;
  }

  /** Lista vigente no mês visto (ativos primeiro, depois por nome). */
  async list(month: string = monthOf(todaySP())): Promise<BudgetRow[]> {
    const rows = BudgetService.atMonth(await this.listVersions(), BudgetService.validMonth(month));
    return rows.sort((a, b) =>
      b.is_active - a.is_active
      || (a.parent_name ?? a.category_name).localeCompare(b.parent_name ?? b.category_name)
      || a.category_name.localeCompare(b.category_name));
  }

  private async upsertVersion(
    budgetId: string,
    effectiveMonth: string,
    amountCents: number,
    active: boolean,
    deleted = false,
  ): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO budget_versions
         (id, budget_id, effective_month, amount_cents, is_active, is_deleted, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(budget_id, effective_month) DO UPDATE SET
         amount_cents = excluded.amount_cents,
         is_active = excluded.is_active,
         is_deleted = excluded.is_deleted`,
      [genId(), budgetId, effectiveMonth, amountCents, active ? 1 : 0, deleted ? 1 : 0, nowIso()]
    );
    // `budgets` continua sendo a identidade (e espelho da versão mais
    // nova) para uso/contagem; quem manda no mês é budget_versions.
    const newer = await this.db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM budget_versions WHERE budget_id = ? AND effective_month > ?',
      [budgetId, effectiveMonth]
    );
    if (!newer?.n) {
      await this.db.runAsync(
        'UPDATE budgets SET amount_cents = ?, is_active = ? WHERE id = ?',
        [amountCents, active && !deleted ? 1 : 0, budgetId]
      );
    }
  }

  /** Cria ou altera valendo do mês informado para frente. Uma versão
   *  futura já gravada continua valendo quando o mês dela chegar. */
  async save(
    categoryId: string,
    amountCents: number,
    effectiveMonth: string = monthOf(todaySP()),
  ): Promise<string> {
    BudgetService.validMonth(effectiveMonth);
    if (amountCents <= 0) throw new Error('O valor do orçamento deve ser maior que zero');
    const cat = await this.db.getFirstAsync<{ id: string }>(
      'SELECT id FROM categories WHERE id = ?',
      [categoryId]
    );
    if (!cat) throw new Error('Categoria não encontrada');
    const id = await this.db.transactionAsync(async () => {
      const existing = await this.db.getFirstAsync<{ id: string }>(
        'SELECT id FROM budgets WHERE category_id = ?',
        [categoryId]
      );
      const budgetId = existing?.id ?? genId();
      if (!existing) {
        await this.db.runAsync(
          `INSERT INTO budgets (id, category_id, amount_cents, is_active, created_at)
           VALUES (?, ?, ?, 1, ?)`,
          [budgetId, categoryId, amountCents, nowIso()]
        );
      }
      await this.upsertVersion(budgetId, effectiveMonth, amountCents, true);
      return budgetId;
    });
    this.invalidateAll(effectiveMonth);
    return id;
  }

  async setActive(
    budgetId: string,
    active: boolean,
    effectiveMonth: string = monthOf(todaySP()),
  ): Promise<void> {
    BudgetService.validMonth(effectiveMonth);
    const current = BudgetService.atMonth(await this.listVersions(), effectiveMonth)
      .find((b) => b.id === budgetId);
    if (!current) throw new Error('Orçamento não encontrado neste mês');
    await this.db.transactionAsync(async () => {
      await this.upsertVersion(budgetId, effectiveMonth, current.amount_cents, active);
    });
    this.invalidateAll(effectiveMonth);
  }

  async remove(
    budgetId: string,
    effectiveMonth: string = monthOf(todaySP()),
  ): Promise<void> {
    await this.removeWithStrategy(budgetId, 'ONLY_THIS', effectiveMonth);
  }

  /**
   * EXCLUIR valendo do mês informado para frente: o passado continua
   * com o orçamento que tinha; versões futuras são canceladas.
   *  · 'ONLY_THIS'     — só o item; subitens seguem independentes;
   *  · 'WITH_SUBITEMS' — item e subcategorias juntos.
   * Lançamentos nunca são afetados (orçamento é meta, não lançamento).
   */
  async removeWithStrategy(
    budgetId: string,
    strategy: 'ONLY_THIS' | 'WITH_SUBITEMS',
    effectiveMonth: string = monthOf(todaySP()),
  ): Promise<number> {
    BudgetService.validMonth(effectiveMonth);
    const budget = await this.db.getFirstAsync<{ category_id: string }>(
      'SELECT category_id FROM budgets WHERE id = ?',
      [budgetId]
    );
    if (!budget) throw new Error('Orçamento não encontrado');
    const versions = await this.listVersions();
    const current = BudgetService.atMonth(versions, effectiveMonth);
    const targetIds = new Set<string>([budgetId]);
    if (strategy === 'WITH_SUBITEMS') {
      const subs = await this.db.getAllAsync<{ id: string }>(
        'SELECT id FROM categories WHERE parent_id = ?',
        [budget.category_id]
      );
      const subCatIds = new Set(subs.map((s) => s.id));
      for (const b of current) if (subCatIds.has(b.category_id)) targetIds.add(b.id);
    }
    let affected = 0;
    await this.db.transactionAsync(async () => {
      for (const id of targetIds) {
        const row = current.find((b) => b.id === id);
        if (!row) continue;
        await this.db.runAsync(
          'DELETE FROM budget_versions WHERE budget_id = ? AND effective_month > ?',
          [id, effectiveMonth]
        );
        await this.upsertVersion(id, effectiveMonth, row.amount_cents, false, true);
        affected++;
      }
    });
    this.invalidateAll(effectiveMonth);
    return affected;
  }

  /**
   * Resumo do MÊS: por orçamento ativo — orçado, gasto e falta; e o TOTAL
   * (cabeçalho do card no Fluxo). Ver regras no cabeçalho da classe.
   * v67 (BUG 4) — COMPOSIÇÃO item ▸ subitem: quando o item tem orçamentos
   * ativos em SUBCATEGORIAS, o valor dele passa a ser a SOMA dos subitens
   * (pai R$ 100 = 60 + 40) — o valor próprio do pai não soma por cima; o
   * gasto do pai = gasto próprio + SUBÁRVORE inteira (v72 — subitens com ou
   * sem orçamento entram); os subitens aparecem com a barrinha deles mas
   * ficam FORA dos totais (sem dupla contagem).
   */
  // v98 — memo por mês + `dataVersion` opcional. Mesma versão = mesmo resumo.

  /** Itens que compõem o gasto de uma categoria orçada no mês. */
  async listBudgetItems(categoryId: string, month: string): Promise<Array<{ name: string; date: string; cents: number; categoryName: string; qty: number; unit: string }>> {
    // Independentes: em paralelo (auditoria 2026-12-22).
    const [cats, budgets] = await Promise.all([
      this.db.getAllAsync<{ id: string; parent_id: string | null; name: string }>(
        `SELECT id, parent_id, name FROM categories`, [] as never),
      this.list(month),
    ]);
    // Mesma composição do resumo, pela cobertura única: item + subárvore
    // (Restante = ele + resíduo da pai; cabeçalho sintético = pai inteira).
    const coverage = budgetCoverage(budgets.filter((b) => b.is_active === 1), cats);
    const target = coverage.itemCategoryIds(categoryId);
    const ph = target.map(() => '?').join(',');
    const range = monthRange(month);
    // Lançamentos e itens de nota independentes: em paralelo.
    const [tx, items] = await Promise.all([
      this.db.getAllAsync<{ name: string; date: string; cents: number; categoryName: string; qty: number; unit: string | null; baseUnit: string | null }>(
        `SELECT t.description AS name, t.occurred_on AS date, t.amount_cents AS cents, c.name AS categoryName, 1 AS qty, 'UN' AS unit, NULL AS baseUnit
           FROM transactions t JOIN categories c ON c.id=t.category_id
          WHERE t.type='EXPENSE' AND t.kind='SIMPLE' AND t.status!='VOIDED'
            AND t.source_system!='INSTALLMENT' AND t.category_id IN (${ph})
            AND t.occurred_on>=? AND t.occurred_on<?
            AND t.id NOT IN (SELECT transaction_id FROM nfce_documents WHERE transaction_id IS NOT NULL)`,
        [...target, range.start, range.end] as never),
      this.db.getAllAsync<{ name: string; date: string; cents: number; categoryName: string; qty: number; unit: string | null; baseUnit: string | null }>(
        `SELECT COALESCE(p.name, i.description) AS name, t.occurred_on AS date,
                i.total_cents - COALESCE(i.discount_cents,0) AS cents,
                COALESCE(c.name, tc.name) AS categoryName, COALESCE(i.qty,1) AS qty,
                i.unit_original AS unit, p.base_unit AS baseUnit
           FROM nfce_items i
           JOIN nfce_documents d ON d.access_key=i.access_key
           JOIN transactions t ON t.id=d.transaction_id
           LEFT JOIN products_catalog p ON p.id=i.product_id
           LEFT JOIN categories c ON c.id=p.category_id
           LEFT JOIN categories tc ON tc.id=t.category_id
          WHERE t.status!='VOIDED' AND t.occurred_on>=? AND t.occurred_on<?
            AND (p.category_id IN (${ph})
                 OR (p.category_id IS NULL AND t.category_id IN (${ph})))`,
        [range.start, range.end, ...target, ...target] as never),
    ]);
    const merged = new Map<string, { name: string; date: string; cents: number; categoryName: string; qty: number; unit: string }>();
    for (const it of [...tx, ...items]) {
      // Rótulo convergido 1× por linha (não no render) e na chave da
      // junção: mesmo item/dia em KG e em UN nunca soma quantidade junta;
      // PC e UN do mesmo produto, sim — é a mesma unidade do master.
      const unit = unitLabel(it.unit, it.baseUnit);
      const key = `${it.date}|${it.categoryName}|${it.name}|${unit}`;
      const cur = merged.get(key);
      if (cur) { cur.cents += it.cents; cur.qty += it.qty; }
      else merged.set(key, { name: it.name, date: it.date, cents: it.cents, categoryName: it.categoryName, qty: it.qty, unit });
    }
    return Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  /**
   * Quantos itens compõem a lista de cada suborçamento no mês — a
   * bolinha em cima do botão "Lista completa" (aprovado
   * 2026-12-28). Mesma composição e mesma junção de
   * listBudgetItems (mesmo item/dia/unidade consolida), então a
   * bolinha bate com o tamanho da lista que abre. Uma leitura do
   * mês para todos os alvos, nunca uma consulta por suborçamento.
   */
  async countBudgetItems(categoryIds: string[], month: string): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const id of categoryIds) out[id] = 0;
    if (categoryIds.length === 0) return out;
    const [cats, budgets] = await Promise.all([
      this.db.getAllAsync<{ id: string; parent_id: string | null; name: string }>(
        `SELECT id, parent_id, name FROM categories`, [] as never),
      this.list(month),
    ]);
    const coverage = budgetCoverage(budgets.filter((b) => b.is_active === 1), cats);
    const targets = categoryIds.map((id) => ({ id, cats: new Set(coverage.itemCategoryIds(id)) }));
    const union = [...new Set(targets.flatMap((t) => [...t.cats]))];
    const ph = union.map(() => '?').join(',');
    const range = monthRange(month);
    type Row = {
      name: string; date: string; categoryName: string;
      unit: string | null; baseUnit: string | null;
      catId: string | null; txCatId: string | null;
    };
    const [tx, items] = await Promise.all([
      this.db.getAllAsync<Row>(
        `SELECT t.description AS name, t.occurred_on AS date, c.name AS categoryName,
                'UN' AS unit, NULL AS baseUnit, t.category_id AS catId, t.category_id AS txCatId
           FROM transactions t JOIN categories c ON c.id=t.category_id
          WHERE t.type='EXPENSE' AND t.kind='SIMPLE' AND t.status!='VOIDED'
            AND t.source_system!='INSTALLMENT' AND t.category_id IN (${ph})
            AND t.occurred_on>=? AND t.occurred_on<?
            AND t.id NOT IN (SELECT transaction_id FROM nfce_documents WHERE transaction_id IS NOT NULL)`,
        [...union, range.start, range.end] as never),
      this.db.getAllAsync<Row>(
        `SELECT COALESCE(p.name, i.description) AS name, t.occurred_on AS date,
                COALESCE(c.name, tc.name) AS categoryName,
                i.unit_original AS unit, p.base_unit AS baseUnit,
                p.category_id AS catId, t.category_id AS txCatId
           FROM nfce_items i
           JOIN nfce_documents d ON d.access_key=i.access_key
           JOIN transactions t ON t.id=d.transaction_id
           LEFT JOIN products_catalog p ON p.id=i.product_id
           LEFT JOIN categories c ON c.id=p.category_id
           LEFT JOIN categories tc ON tc.id=t.category_id
          WHERE t.status!='VOIDED' AND t.occurred_on>=? AND t.occurred_on<?
            AND (p.category_id IN (${ph})
                 OR (p.category_id IS NULL AND t.category_id IN (${ph})))`,
        [range.start, range.end, ...union, ...union] as never),
    ]);
    // Chave da junção idêntica à da lista: contar chaves distintas
    // por alvo é contar as linhas que a lista completa mostra.
    const keysByTarget = targets.map(() => new Set<string>());
    const addRow = (r: Row, inTarget: (t: (typeof targets)[number]) => boolean) => {
      const key = `${r.date}|${r.categoryName}|${r.name}|${unitLabel(r.unit, r.baseUnit)}`;
      targets.forEach((t, i) => { if (inTarget(t)) keysByTarget[i].add(key); });
    };
    for (const r of tx) addRow(r, (t) => !!r.catId && t.cats.has(r.catId));
    for (const r of items) {
      addRow(r, (t) => (r.catId ? t.cats.has(r.catId) : !!r.txCatId && t.cats.has(r.txCatId)));
    }
    targets.forEach((t, i) => { out[t.id] = keysByTarget[i].size; });
    return out;
  }

  async getMonthSummary(month: string, dataVersion?: number): Promise<BudgetMonthSummary> {
    return this.summaryCache.get(`summary|${month}`, dataVersion, async () => {
      const sum = await this.computeMonthSummary(month, undefined, dataVersion);
      return sum;
    });
  }

  /** Resumo de uma faixa em 5 consultas (livro em cadeia/salto de ano):
   *  mesma conta de computeMonthSummary, linhas agrupadas por mês. */
  /** Orçamentos ativos + categorias para a faixa do livro (1–2 consultas:
   *  sem orçamento ativo nem lê categorias — módulo vazio pula o resto). */
  async loadRecalcContext(dataVersion?: number): Promise<BudgetRecalcContext> {
    return this.contextCache.get('ctx', dataVersion, async () => {
      const budgets = await this.listVersions();
      if (!budgets.some((b) => b.is_active === 1 && b.is_deleted !== 1)) return { budgets, catRows: [] };
      const catRows = await this.db.getAllAsync<{ id: string; parent_id: string | null; name: string; icon: string | null }>(
        'SELECT id, parent_id, name, icon FROM categories');
      return { budgets, catRows };
    });
  }

  async getMonthSummariesRange(fromMonth: string, toMonth: string, dataVersion?: number, ctx?: BudgetRecalcContext): Promise<Map<string, BudgetMonthSummary>> {
    const context = ctx ?? await this.loadRecalcContext(dataVersion);
    const budgets = context.budgets;
    const months: string[] = [];
    for (let m = fromMonth; m <= toMonth; m = monthAdd(m, 1)) months.push(m);
    if (!budgets.some((b) => b.is_active === 1 && b.is_deleted !== 1)) {
      const empty = { items: [], budgetedCents: 0, spentCents: 0, previstoCents: 0, efetivadoCents: 0, remainingCents: 0 };
      return new Map(months.map((m) => [m, empty]));
    }
    const start = monthRange(fromMonth).start;
    const end = monthRange(toMonth).end;
    const catRows = context.catRows;
    const [simpleRows, instRows, splitRows] = await Promise.all([
      this.db.getAllAsync<{ ym: string; cid: string; pending: number; confirmed: number }>(
        `SELECT substr(t.occurred_on,1,7) AS ym, t.category_id AS cid,
                COALESCE(SUM(CASE WHEN t.status = 'PENDING' THEN t.amount_cents ELSE 0 END), 0) AS pending,
                COALESCE(SUM(CASE WHEN t.status != 'PENDING' THEN t.amount_cents ELSE 0 END), 0) AS confirmed
           FROM transactions t
          WHERE t.type = 'EXPENSE' AND t.kind = 'SIMPLE'
            AND t.status != 'VOIDED' AND t.source_system != 'INSTALLMENT'
            AND t.category_id IS NOT NULL
            AND t.id NOT IN (SELECT original_transaction_id FROM installment_plans
                              WHERE original_transaction_id IS NOT NULL)
            AND t.occurred_on >= ? AND t.occurred_on < ?
          GROUP BY ym, t.category_id`, [start, end] as never),
      this.db.getAllAsync<{ ym: string; cid: string; pending: number; confirmed: number }>(
        `SELECT substr(t.occurred_on,1,7) AS ym, t.category_id AS cid,
                COALESCE(SUM(t.amount_cents - COALESCE(paid.cents,0)), 0) AS pending,
                COALESCE(SUM(COALESCE(paid.cents,0)), 0) AS confirmed
           FROM installment_plans p
           JOIN transactions t ON t.id = p.original_transaction_id
           LEFT JOIN (SELECT plan_id, SUM(amount_cents) AS cents FROM installments
                       WHERE status = 'PAID' GROUP BY plan_id) paid ON paid.plan_id = p.id
          WHERE t.category_id IS NOT NULL AND t.occurred_on >= ? AND t.occurred_on < ?
          GROUP BY ym, t.category_id`, [start, end] as never),
      this.db.getAllAsync<{ ym: string; tx_id: string; cid: string | null; pending: number; confirmed: number; split_json: string | null }>(
        `SELECT substr(t.occurred_on,1,7) AS ym, t.id AS tx_id, t.category_id AS cid,
                CASE WHEN t.status = 'PENDING' THEN t.amount_cents ELSE 0 END AS pending,
                CASE WHEN t.status != 'PENDING' THEN t.amount_cents ELSE 0 END AS confirmed,
                d.budget_split_json AS split_json
           FROM transactions t
           JOIN nfce_documents d ON d.transaction_id = t.id
          WHERE t.type = 'EXPENSE' AND t.status != 'VOIDED'
            AND t.occurred_on >= ? AND t.occurred_on < ?`, [start, end] as never),
    ]);
    const out = new Map<string, BudgetMonthSummary>();
    for (const month of months) {
      const summary = await this.computeMonthSummary(month, {
        budgets, catRows,
        simpleRows: simpleRows.filter((r) => r.ym === month),
        instRows: instRows.filter((r) => r.ym === month),
        splitRows: splitRows.filter((r) => r.ym === month),
      });
      this.summaryCache.set(`summary|${month}`, dataVersion, summary);
      out.set(month, summary);
    }
    return out;
  }

  private async computeMonthSummary(month: string, prefetch?: BudgetSummaryPrefetch, dataVersion?: number): Promise<BudgetMonthSummary> {
    const context = prefetch ? null : await this.loadRecalcContext(dataVersion);
    const budgets = BudgetService.atMonth(prefetch?.budgets ?? context!.budgets, month, true);
    if (budgets.length === 0) {
      return { items: [], budgetedCents: 0, spentCents: 0, previstoCents: 0, efetivadoCents: 0, remainingCents: 0 };
    }

    // (1) Despesas SIMPLES do mês (à vista, cartão à vista, fixas, linhas de grupo):
    //     pela data do lançamento. v68: PENDING e CONFIRMED somados SEPARADOS —
    //     "Previsto" (ainda não efetivado) e "Gasto" (já efetivado).
    //     Fora: cabeçalhos CONSOLIDATED (contam pelos filhos) e
    //     âncoras de parcelamento (contam pelas parcelas).
    //     v72: SEM filtro de categoria — a composição do pai (subárvore
    //     inteira) precisa do gasto de TODAS as categorias.
    // v86 (DESEMPENHO): faixa indexável no lugar de substr(occurred_on,1,7).
    const spentRange = monthRange(month);
    const simpleRows = prefetch?.simpleRows ?? await this.db.getAllAsync<{ cid: string; pending: number; confirmed: number }>(
      `SELECT t.category_id AS cid,
              COALESCE(SUM(CASE WHEN t.status = 'PENDING' THEN t.amount_cents ELSE 0 END), 0) AS pending,
              COALESCE(SUM(CASE WHEN t.status != 'PENDING' THEN t.amount_cents ELSE 0 END), 0) AS confirmed
         FROM transactions t
        WHERE t.type = 'EXPENSE' AND t.kind = 'SIMPLE'
          AND t.status != 'VOIDED'
          AND t.source_system != 'INSTALLMENT'
          AND t.category_id IS NOT NULL
          AND t.id NOT IN (
            SELECT original_transaction_id FROM installment_plans
             WHERE original_transaction_id IS NOT NULL
          )
          AND t.occurred_on >= ? AND t.occurred_on < ?
        GROUP BY t.category_id`,
      [spentRange.start, spentRange.end] as never
    );

    // (2) v72 — Parcelas pelo MÊS DA COMPRA (âncora): o plano inteiro soma no
    //     mês da occurred_on da transação-âncora — "o orçamento é dentro do mês
    //     mesmo que o pagamento seja no próximo". Pendente = parcelas em
    //     aberto (Previsto); pago = parcelas quitadas (Gasto).
    // Unificação: total do plano vem da âncora (regra), pago das físicas;
    // pendente = total - pago. Não depende de quantas parcelas estão
    // materializadas na janela.
    const instRows = prefetch?.instRows ?? await this.db.getAllAsync<{ cid: string; pending: number; confirmed: number }>(
      `SELECT t.category_id AS cid,
              COALESCE(SUM(t.amount_cents - COALESCE(paid.cents,0)), 0) AS pending,
              COALESCE(SUM(COALESCE(paid.cents,0)), 0) AS confirmed
         FROM installment_plans p
         JOIN transactions t ON t.id = p.original_transaction_id
         LEFT JOIN (SELECT plan_id, SUM(amount_cents) AS cents FROM installments
                     WHERE status = 'PAID' GROUP BY plan_id) paid ON paid.plan_id = p.id
        WHERE t.category_id IS NOT NULL
          AND t.occurred_on >= ? AND t.occurred_on < ?
        GROUP BY t.category_id`,
      [spentRange.start, spentRange.end] as never
    );

    const spentByCat = new Map<string, number>();
    const prevByCat = new Map<string, number>();
    const efetByCat = new Map<string, number>();
    for (const r of simpleRows) {
      spentByCat.set(r.cid, (spentByCat.get(r.cid) ?? 0) + r.pending + r.confirmed);
      prevByCat.set(r.cid, (prevByCat.get(r.cid) ?? 0) + r.pending);
      efetByCat.set(r.cid, (efetByCat.get(r.cid) ?? 0) + r.confirmed);
    }
    for (const r of instRows) {
      spentByCat.set(r.cid, (spentByCat.get(r.cid) ?? 0) + r.pending + r.confirmed);
      prevByCat.set(r.cid, (prevByCat.get(r.cid) ?? 0) + r.pending);
      efetByCat.set(r.cid, (efetByCat.get(r.cid) ?? 0) + r.confirmed);
    }

    // v100 — SPLIT DE ORÇAMENTO POR NF: quando a NF tem
    // `budget_split_json` (gravado pelo NfceService em cada classificação,
    // incluindo a tardia), os valores alocados às categorias dos produtos
    // SOMAM no orçamento delas — e como o pai cobre a subárvore inteira,
    // NÃO precisa de orçamento próprio lá. O que ficou na categoria do
    // lançamento SUBTRAI do que simple/instRows somaram lá (para não contar
    // em dobro). O snapshot é REESCRITO a cada reclassificação.
    const splitRows = prefetch?.splitRows ?? await this.db.getAllAsync<{
      tx_id: string; cid: string | null; pending: number; confirmed: number; split_json: string | null;
    }>(
      `SELECT t.id AS tx_id, t.category_id AS cid,
              CASE WHEN t.status = 'PENDING' THEN t.amount_cents ELSE 0 END AS pending,
              CASE WHEN t.status != 'PENDING' THEN t.amount_cents ELSE 0 END AS confirmed,
              d.budget_split_json AS split_json
         FROM transactions t
         JOIN nfce_documents d ON d.transaction_id = t.id
        WHERE t.type = 'EXPENSE' AND t.status != 'VOIDED'
          AND t.occurred_on >= ? AND t.occurred_on < ?`,
      [spentRange.start, spentRange.end] as never
    );
    for (const r of splitRows) {
      const parts = parseSplitJson(r.split_json);
      if (!parts.length) continue;
      // remove o que simple teceu da categoria do lançamento
      spentByCat.set(r.cid ?? '', Math.max(0, (spentByCat.get(r.cid ?? '') ?? 0) - (r.pending + r.confirmed)));
      prevByCat.set(r.cid ?? '', Math.max(0, (prevByCat.get(r.cid ?? '') ?? 0) - r.pending));
      efetByCat.set(r.cid ?? '', Math.max(0, (efetByCat.get(r.cid ?? '') ?? 0) - r.confirmed));
      // aplica o split proporcionalmente pelas status disponíveis
      const totalCents = r.pending + r.confirmed;
      if (totalCents <= 0) continue;
      for (const part of parts) {
        const share = part.cents / totalCents;
        const p = Math.round(r.pending * share);
        const c = Math.round(r.confirmed * share);
        spentByCat.set(part.categoryId, (spentByCat.get(part.categoryId) ?? 0) + p + c);
        prevByCat.set(part.categoryId, (prevByCat.get(part.categoryId) ?? 0) + p);
        efetByCat.set(part.categoryId, (efetByCat.get(part.categoryId) ?? 0) + c);
      }
    }

    // Cobertura única do mês (rodada 4): subárvore, subitens por pai,
    // cabeçalho sintético e resíduo do Restante saem da mesma fonte que
    // transitória/ajuste/compromisso futuro/Relatórios consultam.
    const catRows = prefetch?.catRows ?? context!.catRows;
    const iconOf = new Map(catRows.map((c) => [c.id, c.icon ?? null]));
    const coverage = budgetCoverage(budgets, catRows);
    const { parentOf, subBudgetsByParent, budgetByCat, subtreeOf } = coverage;

    let budgeted = 0;
    let spent = 0;
    let previsto = 0;
    let efetivado = 0;
    const items: BudgetSummaryItem[] = budgets.map((b) => {
      const ownSpent = spentByCat.get(b.category_id) ?? 0;
      // v67 (BUG 4): subitem com orçamento no PAI também orçado → parte do pai
      const pid = parentOf.get(b.category_id);
      const parentBudget = coverage.parentBudgetOf(b);
      const partOfParent = !!parentBudget;
      const parentId = partOfParent ? parentBudget!.id : null;
      const subs = subBudgetsByParent.get(b.category_id) ?? [];
      const composed = subs.length > 0;
      // v72 — SUBÁRVORE INTEIRA: o gasto do pai inclui TODAS as subcategorias
      // (recursivo), tenham elas orçamento ou não — nada escapa do pai.
      const subtree = subtreeOf(b.category_id);
      const subSpent = subtree.reduce((a, c) => a + (spentByCat.get(c) ?? 0), 0);
      const subPrev = subtree.reduce((a, c) => a + (prevByCat.get(c) ?? 0), 0);
      const subEfet = subtree.reduce((a, c) => a + (efetByCat.get(c) ?? 0), 0);
      // PAI COMPOSTO: valor = soma dos subitens orçados (pai R$ 100 = 60 + 40)
      const amountCents = b.amount_cents > 0 ? b.amount_cents : subs.reduce((a, s) => a + s.amount_cents, 0);
      // Gasto do pai = próprio + gasto de toda a subárvore (os lançamentos
      // moram nas categorias — com ou sem orçamento próprio)
      let spentCents = ownSpent + subSpent;
      let previstoCents = (prevByCat.get(b.category_id) ?? 0) + subPrev;
      let efetivadoCents = (efetByCat.get(b.category_id) ?? 0) + subEfet;
      // Restante = tudo das subcategorias sem orçamento próprio da categoria
      // + o resíduo que caiu na categoria-pai (item de nota sem
      // classificação/inativo/excluído e lançamento direto no pai). Sem o
      // resíduo, a falta das subcategorias não somava a falta do pai e o
      // valor só "aparecia" no Restante ao classificar — já estava contado
      // no total e na previsão (caso SAC R$ 1,50, 2026-12-17).
      const restanteCats = coverage.residueCategoryIds(b.category_id);
      if (restanteCats.length > 0) {
        spentCents += restanteCats.reduce((a, c) => a + (spentByCat.get(c) ?? 0), 0);
        previstoCents += restanteCats.reduce((a, c) => a + (prevByCat.get(c) ?? 0), 0);
        efetivadoCents += restanteCats.reduce((a, c) => a + (efetByCat.get(c) ?? 0), 0);
      }
      const restanteBreakdown = restanteCats.length > 0
        ? [b.category_id, ...restanteCats]
            .map((cid) => ({ categoryId: cid, name: coverage.nameOf.get(cid) ?? '', spentCents: spentByCat.get(cid) ?? 0 }))
            .filter((x) => x.spentCents > 0)
            .sort((a, b2) => b2.spentCents - a.spentCents)
        : undefined;
      if (!partOfParent) {
        budgeted += amountCents;
        spent += spentCents;
        previsto += previstoCents;
        efetivado += efetivadoCents;
      }
      const subBreakdown = subtree
        .map((cid) => ({
          categoryId: cid,
          name: coverage.nameOf.get(cid) ?? '',
          icon: iconOf.get(cid) ?? null,
          spentCents: spentByCat.get(cid) ?? 0,
          budgetCents: budgetByCat.get(cid)?.amount_cents,
        }))
        .filter((x) => x.spentCents > 0 || x.budgetCents)
        .sort((a, b2) => b2.spentCents - a.spentCents);
      return {
        budgetId: b.id,
        categoryId: b.category_id,
        icon: iconOf.get(pid ?? b.category_id) ?? null,
        label: b.parent_name ? `${b.parent_name} ▸ ${b.category_name}` : b.category_name,
        amountCents,
        spentCents,
        remainingCents: amountCents - spentCents,
        pct: amountCents > 0 ? Math.round((spentCents / amountCents) * 100) : 0,
        active: true,
        previstoCents,
        efetivadoCents,
        composedFromSubs: composed || undefined,
        partOfParent: partOfParent || undefined,
        parentBudgetId: parentId,
        // v90 — mês de criação do orçamento (esconde o card em meses anteriores).
        createdMonth: (b.created_at ?? '').slice(0, 7),
        subBreakdown: restanteBreakdown?.length ? restanteBreakdown : (subBreakdown.length ? subBreakdown : undefined),
        restBudgetCents: composed ? amountCents - subs.reduce((a, s) => a + s.amount_cents, 0) : undefined,
      };
    });
    // Categoria sem orçamento-pai mas com subcategorias orçadas: cabeçalho
    // sintético somando o gasto de TODAS as subcategorias (resto automático).
    for (const { parentId: pid, subs } of coverage.syntheticParents) {
      const subtree = subtreeOf(pid);
      const spentCents = subtree.reduce((a, c) => a + (spentByCat.get(c) ?? 0), 0) + (spentByCat.get(pid) ?? 0);
      const amountCents = subs.reduce((a, x) => a + x.amount_cents, 0);
      items.push({
        budgetId: `cat-${pid}`,
        categoryId: pid,
        icon: iconOf.get(pid) ?? null,
        label: coverage.nameOf.get(pid) ?? '',
        amountCents,
        spentCents,
        remainingCents: amountCents - spentCents,
        pct: amountCents > 0 ? Math.round((spentCents / amountCents) * 100) : 0,
        active: true,
        previstoCents: (prevByCat.get(pid) ?? 0) + subtree.reduce((a, c) => a + (prevByCat.get(c) ?? 0), 0),
        efetivadoCents: (efetByCat.get(pid) ?? 0) + subtree.reduce((a, c) => a + (efetByCat.get(c) ?? 0), 0),
        composedFromSubs: true,
        createdMonth: '',
        subBreakdown: subtree
          .map((cid) => ({ categoryId: cid, name: coverage.nameOf.get(cid) ?? '', icon: iconOf.get(cid) ?? null, spentCents: spentByCat.get(cid) ?? 0, budgetCents: budgetByCat.get(cid)?.amount_cents }))
          .filter((x) => x.spentCents > 0 || x.budgetCents)
          .sort((a, b) => b.spentCents - a.spentCents),
        restBudgetCents: 0,
      });
      // subitens viram parte do cabeçalho sintético
      for (const it of items) {
        if (subs.some((x) => x.id === it.budgetId)) { it.partOfParent = true; it.parentBudgetId = `cat-${pid}`; }
      }
      budgeted += 0; // já contado pelos subitens
      spent += spentCents - subs.reduce((a, x) => a + (spentByCat.get(x.category_id) ?? 0), 0);
    }
    const topItems = items.filter((i) => !i.partOfParent);
    budgeted = topItems.reduce((a, i) => a + i.amountCents, 0);
    spent = topItems.reduce((a, i) => a + i.spentCents, 0);
    return {
      items,
      budgetedCents: budgeted,
      spentCents: spent,
      previstoCents: previsto,
      efetivadoCents: efetivado,
      remainingCents: budgeted - spent,
    };
  }

  /** Cobertura única vigente no mês (budget_versions manda na vigência;
   *  a árvore/cobertura é de `budgetCoverage`). */
  private coverageForMonth(context: BudgetRecalcContext, month: string): BudgetCoverage<BudgetRow> {
    return budgetCoverage(BudgetService.atMonth(context.budgets, month, true), context.catRows);
  }

  /** União de tudo que já foi coberto em algum mês: superconjunto para
   *  as consultas (cada linha é julgada depois pela cobertura do mês
   *  dela). Mesmo conjunto que o antigo coveredBudgetIds expandia. */
  private coveredUnionIds(
    context: BudgetRecalcContext,
    coverageOf: (month: string) => BudgetCoverage<BudgetRow> = (m) => this.coverageForMonth(context, m)
  ): string[] {
    const union = new Set<string>();
    const months = new Set(context.budgets
      .filter((b) => b.is_active === 1 && b.is_deleted !== 1)
      .map((b) => b.effective_month));
    for (const month of months) {
      for (const id of coverageOf(month).coveredIds) union.add(id);
    }
    return [...union];
  }

  /**
   * v18 — COMPROMISSO JÁ PREVISTO do mês nas categorias COM orçamento ativo,
   * pelo VENCIMENTO (não pela âncora): parcelas EM CONTA com débito agendado
   * no mês + faturas de cartão vencendo no mês (só a parte das categorias
   * orçadas, limitada ao valor em aberto da fatura).
   *
   * A fixa SIMPLE pendente NÃO entra aqui — ela já abate o restante pelo
   * `previstoCents` do summary (pela occurred_on). Parcelas de CARTÃO entram
   * pelos invoice_items (via categoria da transação-âncora) — sem dupla
   * contagem com a soma por vencimento de parcelas em conta.
   *
   * Uso: MESSES FUTUROS do livro-razão (MonthLedgerService.computeMonth).
   * No mês futuro isso é o que JÁ SAIRÁ do saldo previsto (pendências do
   * dual) e, sem abater, fica contado DUAS VEZES — dentro do saldo e dentro
   * do restante do orçamento — esmagando a capacidade da Programação de
   * Compras (cabe = 0 mesmo com a falta viajando) e deixando o closing
   * negativo (a dívida fantasma abre o mês seguinte sem zerar o Saldo do
   * dia). O mês corrente mantém a regra v72 da âncora.
   */
  async getFutureDueCommitmentCents(month: string): Promise<number> {
    return (await this.getFutureDueCommitmentsRange(month, month)).get(month) ?? 0;
  }

  /** Compromisso futuro de uma faixa: categoria só conta nos meses em
   *  que ela está COBERTA pelo orçamento vigente naquele mês (mesma
   *  cobertura do resumo — rodada 4: antes casava só a categoria exata
   *  do orçamento e parcela em subcategoria sem teto, ou direto na
   *  pai, escapava e inflava a capacidade da Programação). */
  async getFutureDueCommitmentsRange(fromMonth: string, toMonth: string, ctx?: BudgetRecalcContext): Promise<Map<string, number>> {
    const months: string[] = [];
    for (let m = fromMonth; m <= toMonth; m = monthAdd(m, 1)) months.push(m);
    const out = new Map(months.map((m) => [m, 0]));
    const context = ctx ?? await this.loadRecalcContext();
    const coveredByMonth = new Map(months.map((m) => [m, this.coverageForMonth(context, m).coveredIds]));
    const ids = this.coveredUnionIds(context);
    if (ids.length === 0) return out;
    const marks = ids.map(() => '?').join(',');
    const start = monthRange(fromMonth).start;
    const end = monthRange(toMonth).end;
    const parcelas = await this.db.getAllAsync<{ ym: string; cid: string; total: number | null }>(
      `SELECT substr(fm.effective_date,1,7) AS ym, t.category_id AS cid,
              COALESCE(SUM(CASE WHEN fm.direction = 'CREDIT' THEN -fm.amount_cents ELSE fm.amount_cents END), 0) AS total
         FROM installments i
         JOIN installment_plans p ON p.id = i.plan_id
         JOIN transactions t ON t.id = p.original_transaction_id
         JOIN financial_moves fm ON fm.installment_id = i.id
        WHERE p.card_id IS NULL AND i.status = 'PENDING' AND fm.status = 'CONFIRMED'
          AND fm.effective_date >= ? AND fm.effective_date < ?
          AND t.occurred_on < substr(fm.effective_date,1,7) || '-01'
          AND t.category_id IN (${marks})
        GROUP BY ym, t.category_id`, [start, end, ...ids] as never);
    for (const r of parcelas) {
      if (!coveredByMonth.get(r.ym)?.has(r.cid)) continue;
      out.set(r.ym, (out.get(r.ym) ?? 0) + Math.max(0, r.total ?? 0));
    }
    // Item a item (não agrupado por categoria): com split de NFC-e só a
    // parte coberta conta — igual ao resumo/transitória — mesmo quando a
    // categoria do lançamento está fora e a do produto está dentro.
    const faturas = await this.db.getAllAsync<{
      ym: string; invoice_id: string; open_due: number; cid: string | null;
      amount: number; occurred_on: string | null; split_json: string | null;
      is_installment: number;
    }>(
      `SELECT substr(i.due_date,1,7) AS ym, i.id AS invoice_id,
              MAX(0, i.total_cents - i.credit_from_prev_cents - i.paid_cents) AS open_due,
              COALESCE(t.category_id, t2.category_id) AS cid,
              ii.amount_cents AS amount,
              CASE WHEN ii.transaction_id IS NOT NULL THEN t.occurred_on ELSE t2.occurred_on END AS occurred_on,
              d.budget_split_json AS split_json,
              CASE WHEN ii.installment_id IS NOT NULL THEN 1 ELSE 0 END AS is_installment
         FROM invoices i
         JOIN invoice_items ii ON ii.invoice_id = i.id
         LEFT JOIN transactions t ON t.id = ii.transaction_id
         LEFT JOIN installments ist ON ist.id = ii.installment_id
         LEFT JOIN installment_plans pl ON pl.id = ist.plan_id
         LEFT JOIN transactions t2 ON t2.id = pl.original_transaction_id
         LEFT JOIN nfce_documents d ON d.transaction_id = t.id
        WHERE i.due_date >= ? AND i.due_date < ? AND i.status != 'PAID'`,
      [start, end] as never);
    const byInvoice = new Map<string, { ym: string; open: number; catDue: number }>();
    for (const r of faturas) {
      if (!r.occurred_on || r.occurred_on >= `${r.ym}-01`) continue;
      const covered = coveredByMonth.get(r.ym);
      if (!covered) continue;
      const parts = r.is_installment ? [] : parseSplitJson(r.split_json);
      let catDue: number;
      if (parts.length) {
        const splitTotal = parts.reduce((a, p) => a + p.cents, 0);
        const coveredParts = parts.filter((p) => covered.has(p.categoryId)).reduce((a, p) => a + p.cents, 0);
        if (splitTotal <= 0 || coveredParts <= 0) continue;
        catDue = Math.round((r.amount * coveredParts) / splitTotal);
      } else {
        if (!r.cid || !covered.has(r.cid)) continue;
        catDue = r.amount;
      }
      const cur = byInvoice.get(r.invoice_id) ?? { ym: r.ym, open: r.open_due, catDue: 0 };
      cur.catDue += catDue;
      byInvoice.set(r.invoice_id, cur);
    }
    for (const inv of byInvoice.values()) {
      out.set(inv.ym, (out.get(inv.ym) ?? 0) + Math.min(inv.catDue, inv.open));
    }
    return out;
  }

  /**
   * v68 — AJUSTE DIÁRIO do "Saldo do dia" pelo ORÇAMENTO (regra do usuário:
   * "Saldo do dia Previsto = do jeito que está + previsto no Orçamento").
   *
   * O saldo base (BalanceService) já inclui TODOS os lançamentos PENDENTES e
   * CONFIRMADOS das contas do escopo — o que ele NÃO sente ainda é:
   *  · lançamento de categoria orçada em CONTA FORA do escopo do Fluxo —
   *    o compromisso do orçamento entra no saldo mesmo assim.
   *
   * Devolve, por dia do mês, o impacto ACUMULADO (despesa subtrai):
   *  · previsto  = lançamentos PENDENTES (ainda não efetivados);
   *  · efetivado = lançamentos CONFIRMADOS ainda não sentidos pelo saldo.
   * Lançamentos em conta do escopo NÃO entram (o saldo base já os tem —
   * sem dupla contagem).
   */
  // v98 — memo por mês + lista escopo + `dataVersion` opcional.
  async getMonthFluxAdjust(
    month: string,
    scopeAccountIds: string[],
    dataVersion?: number,
    opts?: { skipTransitorySync?: boolean }
  ): Promise<{
    previsto: Record<string, number>;
    efetivado: Record<string, number>;
  }> {
    // O ajuste depende também do escopo (conjunto de contas do Fluxo); entra
    // na chave do cache para não devolver resultado de escopo errado.
    const scopeKey = scopeAccountIds.slice().sort().join(',');
    return this.adjustCache.get(
      `adjust|${month}|${scopeKey}`,
      dataVersion,
      async () => this.computeMonthFluxAdjust(month, scopeAccountIds, opts?.skipTransitorySync, dataVersion)
    );
  }

  /**
   * Tabela transitória (v88): sincroniza o controle de saldo gravado com os
   * lançamentos. Linha por compra simples no cartão e por parcela de plano
   * no cartão, em categoria orçada (cobertura igual ao resumo, split NFC-e
   * incluído). Pagamento de fatura abate o saldo aberto (parcial abate
   * proporcional; fatura paga/parcela paga fecha zerada, histórico).
   * Lançamento excluído/alterado: a linha some/acompanha — exclusão real,
   * sem crédito/débito. Varredura inicial: fatura já vencida não entra;
   * linha já existente continua até fechar.
   */
  async syncTransitoryEntries(
    ctx?: BudgetRecalcContext,
    opts?: { dataVersion?: number; force?: boolean }
  ): Promise<number> {
    // Rodada 2: já sincronizada nesta versão+dia e ninguém escreveu sem
    // bump no meio (force) — o resultado é o mesmo, sem varrer o histórico
    // orçado de novo a cada mês/tela. Sem versão (testes, fallback do
    // livro) sincroniza sempre, como antes.
    const version = opts?.dataVersion;
    if (!opts?.force && typeof version === 'number'
      && this.transitorySyncedAt?.version === version
      && this.transitorySyncedAt.day === todaySP()) return 0;
    // Uma sincronização por vez: Fluxo, livro e ajuste pedem na mesma
    // carga — quem chega junto espera a mesma, não varre de novo.
    if (this.transitorySyncPromise) return this.transitorySyncPromise;
    const run = (async () => {
      const context = ctx ?? await this.loadRecalcContext(version);
      const changed = await this.syncTransitoryEntriesInner(context);
      if (typeof version === 'number') {
        this.transitorySyncedAt = { version, day: todaySP() };
      }
      return changed;
    })().finally(() => {
      if (this.transitorySyncPromise === run) this.transitorySyncPromise = null;
    });
    this.transitorySyncPromise = run;
    return run;
  }

  private async syncTransitoryEntriesInner(ctx?: BudgetRecalcContext): Promise<number> {
    if (!this.transitoryTableExists) {
      const table = await this.db.getFirstAsync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='budget_transitory_entries'");
      if (!table) return 0;
      this.transitoryTableExists = true;
    }
    const context = ctx ?? await this.loadRecalcContext();
    const coverageCache = new Map<string, BudgetCoverage<BudgetRow>>();
    const coverageOf = (month: string) => {
      let coverage = coverageCache.get(month);
      if (!coverage) {
        coverage = this.coverageForMonth(context, month);
        coverageCache.set(month, coverage);
      }
      return coverage;
    };
    const coveredByMonth = (month: string) => coverageOf(month).coveredBy;
    // União de tudo que já foi coberto em algum mês (a consulta traz o
    // superconjunto; cada compra é julgada pela vigência do mês dela).
    const coveredUnion = new Set(this.coveredUnionIds(context, coverageOf));
    type Desired = {
      origin: string; tx: string | null; plan: string | null; inst: string | null;
      seq: number | null; cat: string | null; budgetCat: string | null;
      amount: number; open: number; purchased: string; due: string | null;
      invoice: string | null; closedOn: string | null; paidOn: string | null;
    };
    const desired = new Map<string, Desired>();
    if (coveredUnion.size) {
      const ids = [...coveredUnion];
      const marks = ids.map(() => '?').join(',');
      const rows = await this.db.getAllAsync<{
        id: string; d: string; type: string; amount: number; category_id: string | null;
        split_json: string | null; invoice_id: string | null; invoice_due: string | null;
        inv_status: string | null; inv_total: number | null; inv_paid: number | null; paid_on: string | null;
      }>(
        `SELECT t.id, t.occurred_on AS d, t.type, t.amount_cents AS amount, t.category_id,
                MAX(d.budget_split_json) AS split_json, MAX(i.id) AS invoice_id,
                MAX(i.due_date) AS invoice_due, MAX(i.status) AS inv_status,
                MAX(i.total_cents) AS inv_total, MAX(pp.paid) AS inv_paid, MIN(pp.first_paid) AS paid_on
           FROM transactions t
           LEFT JOIN invoice_items ii ON ii.transaction_id = t.id
           LEFT JOIN invoices i ON i.id = ii.invoice_id
           LEFT JOIN (SELECT invoice_id, MIN(paid_on) AS first_paid, SUM(amount_cents) AS paid
                        FROM invoice_payments WHERE status='CONFIRMED' AND paid_on IS NOT NULL
                       GROUP BY invoice_id) pp ON pp.invoice_id = i.id
           LEFT JOIN nfce_documents d ON d.transaction_id = t.id
          WHERE t.kind='SIMPLE' AND t.status!='VOIDED' AND t.card_id IS NOT NULL
            AND t.source_system!='INSTALLMENT'
            AND (t.category_id IN (${marks}) OR d.budget_split_json IS NOT NULL)
            AND t.id NOT IN (SELECT original_transaction_id FROM installment_plans
                              WHERE original_transaction_id IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM transactions ch WHERE ch.parent_transaction_id=t.id)
          GROUP BY t.id`, ids as never);
      for (const r of rows) {
        const coveredBy = coveredByMonth(r.d.slice(0, 7));
        const parts = parseSplitJson(r.split_json);
        const budgeted = parts.length
          ? parts.filter((p) => coveredBy.has(p.categoryId)).reduce((a, p) => a + p.cents, 0)
          : (r.category_id && coveredBy.has(r.category_id) ? r.amount : 0);
        if (budgeted <= 0) continue;
        const signed = r.type === 'INCOME' ? -budgeted : budgeted;
        const ratio = r.inv_status === 'PAID' ? 1
          : r.inv_total && r.inv_total > 0 ? Math.min(1, (r.inv_paid ?? 0) / r.inv_total) : 0;
        const open = Math.round(signed * (1 - ratio));
        const cat = parts.find((p) => coveredBy.has(p.categoryId))?.categoryId ?? r.category_id;
        desired.set(`tx:${r.id}`, {
          origin: `tx:${r.id}`, tx: r.id, plan: null, inst: null, seq: null,
          cat, budgetCat: cat ? coveredBy.get(cat) ?? null : null,
          amount: signed, open, purchased: r.d, due: r.invoice_due,
          invoice: r.invoice_id, closedOn: open === 0 ? r.paid_on : null, paidOn: r.paid_on,
        });
      }
      const plans = await this.db.getAllAsync<{
        id: string; tx: string; purchased: string; category_id: string | null; type: string;
        total_installments: number; anchor_sequence: number | null; anchor_due_date: string | null;
        anchor_amount_cents: number | null; last_amount_cents: number | null;
        anchor_invoice_month: string | null; step_months: number; step_days: number | null;
        due_day: number;
      }>(
        `SELECT p.id, t.id AS tx, t.occurred_on AS purchased, t.category_id, t.type,
                p.total_installments, p.anchor_sequence, p.anchor_due_date,
                p.anchor_amount_cents, p.last_amount_cents, p.anchor_invoice_month,
                p.step_months, p.step_days, c.due_day
           FROM installment_plans p
           JOIN transactions t ON t.id=p.original_transaction_id
           JOIN cards c ON c.id=p.card_id
          WHERE p.card_id IS NOT NULL AND t.status!='VOIDED' AND t.category_id IN (${marks})`,
        ids as never);
      // Parcelas físicas de todos os planos em lote (antes 1 consulta
      // por plano orçado no cartão).
      type Physical = {
        id: string; plan_id: string; sequence_number: number; amount_cents: number; due_date: string;
        status: string; invoice_id: string | null; inv_due: string | null;
        inv_status: string | null; inv_total: number | null; inv_paid: number | null; paid_on: string | null;
      };
      const physicalByPlan = new Map<string, Physical[]>();
      const anchoredPlanIds = plans
        .filter((pl) => pl.anchor_sequence != null && pl.anchor_due_date)
        .map((pl) => pl.id);
      for (let i = 0; i < anchoredPlanIds.length; i += 500) {
        const chunk = anchoredPlanIds.slice(i, i + 500);
        const rows = await this.db.getAllAsync<Physical>(
          `SELECT i.id, i.plan_id, i.sequence_number, i.amount_cents, i.due_date, i.status,
                  inv.id AS invoice_id, inv.due_date AS inv_due, inv.status AS inv_status,
                  inv.total_cents AS inv_total, pp.paid AS inv_paid, pp.first_paid AS paid_on
             FROM installments i
             LEFT JOIN invoice_items ii ON ii.installment_id=i.id
             LEFT JOIN invoices inv ON inv.id=COALESCE(i.invoice_id, ii.invoice_id)
             LEFT JOIN (SELECT invoice_id, MIN(paid_on) AS first_paid, SUM(amount_cents) AS paid
                          FROM invoice_payments WHERE status='CONFIRMED' AND paid_on IS NOT NULL
                         GROUP BY invoice_id) pp ON pp.invoice_id=inv.id
            WHERE i.plan_id IN (${chunk.map(() => '?').join(',')})`, chunk as never);
        for (const r of rows) {
          const list = physicalByPlan.get(r.plan_id) ?? [];
          list.push(r);
          physicalByPlan.set(r.plan_id, list);
        }
      }
      for (const p of plans) {
        if (p.anchor_sequence == null || !p.anchor_due_date) continue;
        const coveredBy = coveredByMonth(p.purchased.slice(0, 7));
        if (!p.category_id || !coveredBy.has(p.category_id)) continue;
        const physical = physicalByPlan.get(p.id) ?? [];
        const bySeq = new Map(physical.map((i) => [i.sequence_number, i]));
        for (let seq = p.anchor_sequence; seq <= p.total_installments; seq++) {
          const phys = bySeq.get(seq);
          if (phys?.status === 'CANCELED') continue;
          const baseAmount = phys?.amount_cents
            ?? (seq === p.total_installments && p.last_amount_cents != null
              ? p.last_amount_cents : p.anchor_amount_cents ?? 0);
          if (baseAmount <= 0) continue;
          const signed = p.type === 'INCOME' ? -baseAmount : baseAmount;
          const offset = seq - p.anchor_sequence;
          const due = phys?.inv_due ?? (p.anchor_invoice_month && !p.step_days
            ? dayInMonth(monthAdd(p.anchor_invoice_month, offset * Math.max(1, p.step_months ?? 1)), p.due_day)
            : phys?.due_date ?? (p.step_days
              ? addDays(p.anchor_due_date, offset * p.step_days)
              : addMonths(p.anchor_due_date, offset * Math.max(1, p.step_months ?? 1))));
          const ratio = phys?.status === 'PAID' || phys?.inv_status === 'PAID' ? 1
            : phys?.inv_total && phys.inv_total > 0
              ? Math.min(1, (phys.inv_paid ?? 0) / phys.inv_total) : 0;
          const open = Math.round(signed * (1 - ratio));
          desired.set(`plan:${p.id}:${seq}`, {
            origin: `plan:${p.id}:${seq}`, tx: p.tx, plan: p.id,
            inst: phys?.id ?? null, seq, cat: p.category_id,
            budgetCat: p.category_id ? coveredBy.get(p.category_id) ?? null : null,
            amount: signed, open, purchased: p.purchased, due,
            invoice: phys?.invoice_id ?? null,
            closedOn: open === 0 ? phys?.paid_on ?? null : null, paidOn: phys?.paid_on ?? null,
          });
        }
      }
    }
    const existing = await this.db.getAllAsync<{
      id: string; origin_key: string; transaction_id: string | null;
      plan_id: string | null; installment_id: string | null;
      sequence_number: number | null; category_id: string | null;
      budget_category_id: string | null; amount_cents: number;
      open_cents: number; purchased_on: string; due_date: string | null;
      invoice_id: string | null; status: string; closed_on: string | null;
      paid_on: string | null;
    }>('SELECT * FROM budget_transitory_entries');
    const existingKeys = new Set(existing.map((e) => e.origin_key));
    const existingByKey = new Map(existing.map((e) => [e.origin_key, e]));
    const today = todaySP();
    const now = nowIso();
    // Escrita só se algo mudou: sem mudança não abre BEGIN/COMMIT.
    const deletes = existing.filter((e) => !desired.has(e.origin_key));
    const upserts: Array<{ d: Desired; status: string }> = [];
    for (const d of desired.values()) {
      if (!existingKeys.has(d.origin) && d.due && d.due < today) continue;
      const status = d.open === 0 ? 'CLOSED' : 'OPEN';
      const cur = existingByKey.get(d.origin);
      if (cur && cur.transaction_id === d.tx && cur.plan_id === d.plan
        && cur.installment_id === d.inst && cur.sequence_number === d.seq
        && cur.category_id === d.cat && cur.budget_category_id === d.budgetCat
        && cur.amount_cents === d.amount && cur.open_cents === d.open
        && cur.purchased_on === d.purchased && cur.due_date === d.due
        && cur.invoice_id === d.invoice && cur.status === status
        && cur.closed_on === d.closedOn && cur.paid_on === d.paidOn) continue;
      upserts.push({ d, status });
    }
    let changed = 0;
    if (deletes.length > 0 || upserts.length > 0) {
      await this.db.transactionAsync(async () => {
        for (const e of deletes) {
          await this.db.runAsync('DELETE FROM budget_transitory_entries WHERE id=?', [e.id] as never);
          changed++;
        }
        for (const { d, status } of upserts) {
          const res = await this.db.runAsync(
            `INSERT INTO budget_transitory_entries
               (id, origin_key, transaction_id, plan_id, installment_id, sequence_number,
                category_id, budget_category_id, amount_cents, open_cents, purchased_on,
                due_date, invoice_id, status, closed_on, paid_on, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(origin_key) DO UPDATE SET
               transaction_id=excluded.transaction_id, plan_id=excluded.plan_id,
               installment_id=excluded.installment_id, sequence_number=excluded.sequence_number,
               category_id=excluded.category_id, budget_category_id=excluded.budget_category_id,
               amount_cents=excluded.amount_cents, open_cents=excluded.open_cents,
               purchased_on=excluded.purchased_on, due_date=excluded.due_date,
               invoice_id=excluded.invoice_id, status=excluded.status,
               closed_on=excluded.closed_on, paid_on=excluded.paid_on, updated_at=excluded.updated_at`,
            [genId(), d.origin, d.tx, d.plan, d.inst, d.seq, d.cat, d.budgetCat,
             d.amount, d.open, d.purchased, d.due, d.invoice, status, d.closedOn, d.paidOn, now, now] as never);
          changed += res?.changes ?? 0;
        }
      });
    }
    if (changed > 0) {
      // Transitória mudou: ajuste/resumo cacheados e livro gravado estão
      // velhos — invalida para a tela segurar o valor na mesma carga.
      this.adjustCache.clear();
      this.summaryCache.clear();
      const changedMonths = [
        ...deletes.map((e) => e.purchased_on.slice(0, 7)),
        ...upserts.map(({ d }) => d.purchased.slice(0, 7)),
      ].sort();
      await this.ledgerDirtyHook?.(changedMonths[0] ?? monthOf(todaySP())).catch(() => undefined);
    }
    return changed;
  }

  /**
   * Ajuste da transitória SÓ no fechamento (último dia) do mês da compra,
   * seguindo a lógica do orçamento: dias intermediários não sentem a compra
   * no cartão orçada; no fechamento, o saldo aberto da transitória abate
   * junto do saldo do orçamento (o livro chumba saldo do orçamento +
   * transitória: remaining − este ajuste). Entra o que foi comprado NESTE
   * mês e cuja fatura ainda vence depois dele (vencida dentro do mês já
   * está no saldo base pela fatura). Excluir o lançamento limpa a linha e
   * reverte aqui. Despesa negativa, receita positiva. Efetivado intocado.
   */
  async getTransitoryClosingAdjustCents(month: string, opts?: { skipTransitorySync?: boolean; dataVersion?: number }): Promise<number> {
    // Faixa do livro (salto de ano): sincroniza UMA vez antes da faixa,
    // não 2x por mês dentro dela.
    if (!opts?.skipTransitorySync) await this.syncTransitoryEntries(undefined, { dataVersion: opts?.dataVersion });
    const endDate = `${month}-${String(lastDayNumberOf(month)).padStart(2, '0')}`;
    const row = await this.db.getFirstAsync<{ total: number | null }>(
      `SELECT SUM(open_cents) AS total
         FROM budget_transitory_entries
        WHERE purchased_on >= ? AND purchased_on <= ?
          AND (due_date IS NULL OR due_date > ?)`,
      [`${month}-01`, endDate, endDate] as never
    ).catch(() => null);
    return -(row?.total ?? 0);
  }

  /** Ajuste de fechamento da transitória de uma faixa em 1 consulta. */
  async getTransitoryClosingAdjustsRange(fromMonth: string, toMonth: string): Promise<Map<string, number>> {
    const months: string[] = [];
    for (let m = fromMonth; m <= toMonth; m = monthAdd(m, 1)) months.push(m);
    const out = new Map(months.map((m) => [m, 0]));
    const rows = await this.db.getAllAsync<{ purchased_on: string; due_date: string | null; open_cents: number }>(
      `SELECT purchased_on, due_date, open_cents FROM budget_transitory_entries
        WHERE purchased_on >= ? AND purchased_on < ?`,
      [monthRange(fromMonth).start, monthRange(toMonth).end] as never
    ).catch(() => [] as Array<{ purchased_on: string; due_date: string | null; open_cents: number }>);
    for (const r of rows) {
      const month = r.purchased_on.slice(0, 7);
      const endDate = `${month}-${String(lastDayNumberOf(month)).padStart(2, '0')}`;
      if (r.due_date && r.due_date <= endDate) continue;
      out.set(month, (out.get(month) ?? 0) - r.open_cents);
    }
    return out;
  }

  /** Ajuste diário do orçamento de uma faixa: linhas lidas 1 vez e a
   *  mesma conta de computeMonthFluxAdjust aplicada mês a mês. */
  async getMonthFluxAdjustsRange(
    fromMonth: string,
    toMonth: string,
    scopeAccountIds: string[],
    dataVersion?: number,
    ctx?: BudgetRecalcContext
  ): Promise<Map<string, { previsto: Record<string, number>; efetivado: Record<string, number> }>> {
    const months: string[] = [];
    for (let m = fromMonth; m <= toMonth; m = monthAdd(m, 1)) months.push(m);
    const context = ctx ?? await this.loadRecalcContext(dataVersion);
    const budgets = context.budgets;
    const out = new Map<string, { previsto: Record<string, number>; efetivado: Record<string, number> }>();
    // Semeia o adjustCache existente: o Fluxo pede o ajuste do mês visto
    // logo depois do recálculo, na mesma dataVersion — sem semear,
    // recalculava o mês inteiro que a faixa acabou de calcular.
    const scopeKey = scopeAccountIds.slice().sort().join(',');
    const seed = (month: string, value: { previsto: Record<string, number>; efetivado: Record<string, number> }) => {
      out.set(month, value);
      this.adjustCache.set(`adjust|${month}|${scopeKey}`, dataVersion, value);
    };
    if (!budgets.some((b) => b.is_active === 1 && b.is_deleted !== 1)) {
      for (const m of months) seed(m, { previsto: {}, efetivado: {} });
      return out;
    }
    const ids = this.coveredUnionIds(context);
    const rows = await this.sharedAdjustRows(ids, dataVersion, monthRange(toMonth).end, `${fromMonth}-01`);
    for (const month of months) {
      const endDate = `${month}-${String(lastDayNumberOf(month)).padStart(2, '0')}`;
      const monthRows = rows.filter((r) => r.d <= endDate && (!r.invoice_due || r.invoice_due > `${month}-01`));
      seed(month, this.computeFluxAdjustFromRows(month, scopeAccountIds, monthRows, context));
    }
    return out;
  }

  private async computeMonthFluxAdjust(
    month: string,
    scopeAccountIds: string[],
    skipTransitorySync?: boolean,
    dataVersion?: number
      ): Promise<{ previsto: Record<string, number>; efetivado: Record<string, number> }> {
    if (!skipTransitorySync) await this.syncTransitoryEntries(undefined, { dataVersion });
    const context = await this.loadRecalcContext(dataVersion);
    const out = { previsto: {} as Record<string, number>, efetivado: {} as Record<string, number> };
    if (!context.budgets.some((b) => b.is_active === 1 && b.is_deleted !== 1)) return out;
    // Cobertura IGUAL à do resumo (computeMonthSummary): subárvore de cada
    // orçamento E, quando o orçamento é de subcategoria, a categoria-pai
    // inteira — o cabeçalho sintético/Restante conta o gasto de todas as
    // subcategorias irmãs e da própria pai (ex.: NFC-e em Compra Mensal com
    // split para Padaria cai no Restante). Sem a pai, a falta da meta caía
    // no resumo mas a transitória não segurava nada: disponível não descia.
    const ids = this.coveredUnionIds(context);
    const lastDay = lastDayNumberOf(month);
    const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;
    const monthStart = `${month}-01`;
    // Rodada 2: linhas guardadas por versão e compartilhadas entre meses;
    // o filtro do mês é o mesmo da faixa do livro (v34: começou até o fim
    // do mês e, no cartão, a fatura ainda vence depois do dia 1) — mesmo
    // conjunto que a consulta presa ao mês devolvia, provado linha a linha
    // na cópia do backup e em volume sintético 2016-2028.
    const allRows = await this.sharedAdjustRows(ids, dataVersion, endDate, monthStart);
    const rows = typeof dataVersion === 'number'
      ? allRows.filter((r) => r.d <= endDate && (!r.invoice_due || r.invoice_due > monthStart))
      : allRows;
    return this.computeFluxAdjustFromRows(month, scopeAccountIds, rows, context);
  }

  /** Linhas do ajuste: com versão, UMA varredura superconjunto guardada e
   *  compartilhada entre meses/faixa (ids cobertos são os mesmos na mesma
   *  versão — escrita de orçamento/categoria invalida ou bumpa). Sem
   *  versão (testes/fallback), a consulta presa ao período, como antes. */
  private async sharedAdjustRows(
    ids: string[],
    dataVersion: number | undefined,
    boundedEnd: string,
    boundedStart: string
  ): Promise<Awaited<ReturnType<BudgetService['loadFluxAdjustRows']>>> {
    if (typeof dataVersion !== 'number') {
      return this.loadFluxAdjustRows(ids, boundedEnd, boundedStart);
    }
    return this.adjustRowsCache.get('rows', dataVersion, () =>
      this.loadFluxAdjustRows(ids, '9999-12-31', '0000-01-01'));
  }

  private async loadFluxAdjustRows(ids: string[], endDate: string, monthStart: string) {
    const marks = ids.map(() => '?').join(',');
    // v98 — SEM SUBCONSULTA CORRELATA por linha: trocado por `LEFT JOIN` em
    // `invoice_items + invoices`, agrupado por transaction_id e pegando a MAIOR
    // `due_date` (a regra anterior pegava a da fatura mais recente). Com o
    // índice `idx_inv_item_tx(transaction_id)` a junção resolve sem varredura
    // — antes, cada linha abria um scan em `invoice_items` e somava ~20-50 ms
    // cada, deixando `getMonthFluxAdjust` em ~2 s com histórico cheio.
    return await this.db.getAllAsync<{
      d: string; type: string; status: string; card_id: string | null; account_id: string | null; amount: number; invoice_due: string | null;
      paid_on: string | null; inv_total: number | null; inv_paid: number | null;
      category_id: string | null; split_json: string | null;
    }>(
      `SELECT t.occurred_on AS d,
              t.type, t.status, t.card_id, t.account_id, t.amount_cents AS amount,
              t.category_id, MAX(d.budget_split_json) AS split_json,
              MAX(i.due_date) AS invoice_due,
              MIN(pp.first_paid) AS paid_on,
              MAX(i.total_cents) AS inv_total,
              MAX(pp.paid) AS inv_paid
         FROM transactions t
         LEFT JOIN invoice_items ii ON ii.transaction_id = t.id
         LEFT JOIN invoices i ON i.id = ii.invoice_id
         LEFT JOIN (
           SELECT invoice_id, MIN(paid_on) AS first_paid, SUM(amount_cents) AS paid
             FROM invoice_payments WHERE status = 'CONFIRMED' AND paid_on IS NOT NULL
            GROUP BY invoice_id
         ) pp ON pp.invoice_id = i.id
         LEFT JOIN nfce_documents d ON d.transaction_id = t.id
        WHERE t.kind = 'SIMPLE' AND t.status != 'VOIDED'
          AND t.source_system != 'INSTALLMENT'
          AND (t.category_id IN (${marks}) OR d.budget_split_json IS NOT NULL)
          AND t.occurred_on <= ?
          AND t.id NOT IN (
            SELECT original_transaction_id FROM installment_plans
             WHERE original_transaction_id IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM transactions ch WHERE ch.parent_transaction_id = t.id
          )
        GROUP BY t.id
        HAVING MAX(i.due_date) IS NULL OR MAX(i.due_date) > ?`,
      [...ids, endDate, monthStart] as never
    );

  }

  private computeFluxAdjustFromRows(
    month: string,
    scopeAccountIds: string[],
    rows: Awaited<ReturnType<BudgetService['loadFluxAdjustRows']>>,
    context: BudgetRecalcContext
  ): { previsto: Record<string, number>; efetivado: Record<string, number> } {
    const out = { previsto: {} as Record<string, number>, efetivado: {} as Record<string, number> };
    const lastDay = lastDayNumberOf(month);
    const scopeSet = new Set(scopeAccountIds);
    // v68: contribuição por INTERVALO — no cartão o ajuste vale da COMPRA até
    // a véspera do vencimento da fatura (a partir daí o saldo base já reserva
    // a fatura inteira — sem dupla contagem). Em conta fora do escopo, vale
    // da data do lançamento em diante (o saldo do Fluxo nunca sente).
    const prevIv: Array<{ s: string; e: string | null; v: number }> = [];
    const efetIv: Array<{ s: string; e: string | null; v: number }> = [];
    const coveredCache = new Map<string, Set<string>>();
    for (const r of rows) {
      const rowMonth = r.d.slice(0, 7);
      let covered = coveredCache.get(rowMonth);
      if (!covered) {
        covered = this.coverageForMonth(context, rowMonth).coveredIds;
        coveredCache.set(rowMonth, covered);
      }
      // Valor orçado da linha: com split de NFC-e, só as partes em categoria
      // coberta (igual ao resumo); sem split, o valor inteiro se a categoria
      // é coberta. Parte fora do orçamento não segura transitória.
      const parts = parseSplitJson(r.split_json);
      const budgetedCents = parts.length
        ? parts.filter((p) => covered.has(p.categoryId)).reduce((a, p) => a + p.cents, 0)
        : (r.category_id && covered.has(r.category_id) ? r.amount : 0);
      if (budgetedCents <= 0) continue;
      const net = r.type === 'INCOME' ? budgetedCents : -budgetedCents;
      const isCard = !!r.card_id;
      const inScopeAccount = !isCard && r.account_id != null && scopeSet.has(r.account_id);
      if (isCard) {
        continue; // cartão orçado: transitória só no fechamento, não no dia
      } else if (inScopeAccount) {
        // Conta do escopo: o saldo base já inclui — nada a ajustar.
        continue;
      } else {
        (r.status === 'PENDING' ? prevIv : efetIv).push({ s: r.d, e: null, v: net });
      }
    }
    // Transitória do cartão orçado NÃO entra no ajuste diário: nenhum dia
    // intermediário desconta (nem compra, nem vencimento no mês). Ela abate
    // só o fechamento, via getTransitoryClosingAdjustCents — mesma lógica
    // do saldo do orçamento, que também só reflete no último dia.
    const at = (iv: Array<{ s: string; e: string | null; v: number }>, d: string): number =>
      iv.reduce((a, x) => (x.s <= d && (x.e == null || d < x.e) ? a + x.v : a), 0);

    // PARADIGMA: meta/falta gastar reflete só no fechamento (último dia),
    // nunca como reserva invisível no saldo diário.
    for (let day = 1; day <= lastDay; day++) {
      const ymd = `${month}-${String(day).padStart(2, '0')}`;
      out.previsto[ymd] = at(prevIv, ymd);
      out.efetivado[ymd] = at(efetIv, ymd);
    }
    return out;
  }
}

/** v100 — parse tolerante do split congelado guardado pela NF. */
function parseSplitJson(json: string | null): Array<{ categoryId: string; cents: number }> {
  if (!json) return [];
  try {
    const arr = JSON.parse(json);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && typeof x.categoryId === 'string' && Number.isFinite(x.cents))
      .map((x) => ({ categoryId: x.categoryId, cents: Math.max(0, Math.round(x.cents)) }));
  } catch {
    return [];
  }
}
