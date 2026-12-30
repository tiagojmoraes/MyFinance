/**
 * v18 — MonthLedgerService.
 *
 * v18: em MESSES FUTUROS o restante do orçamento abate TAMBÉM o compromisso
 * já previsto daquele mês nas categorias orçadas (parcelas em conta com
 * débito no mês + faturas com vencimento no mês —
 * `BudgetService.getFutureDueCommitmentCents`). Antes só a fixa SIMPLE
 * abatia: o orçamento futuro ficava praticamente inteiro por cima de um
 * saldo que já descontou as pendências — a capacidade da Programação de
 * Compras zerava (cabe = 0 mesmo com a falta viajando) e o closing ficava
 * negativo, abrindo o mês seguinte com dívida fantasma no Saldo do dia.
 * `LEDGER_RULES_VERSION` → 2 (livro recalcula do zero).
 *
 * Carrega e mantém o livro-razão mensal em SQLite (`month_ledger`,
 * `month_ledger_wishlist`). A fonte da verdade continuam sendo os
 * lançamentos: o livro é um RETRATO DERIVADO e reconstruível. Quando o
 * livro é válido, o Fluxo lê dele e ignora o cálculo em memória do
 * `applyMonthEndBalanceHierarchy` legado (que vai virar fallback).
 *
 * Regras:
 * 1. marca d'água `ledger_dirty_from` em app_settings: lines abaixo da
 *    marca são potencialmente sujas. Tudo válido por padrão mesmo.
 * 2. TRIGGERS (criados pelas migrations 62 e 63) baixam a marca
 *    automaticamente quando alguma tabela muda. A v17 também dispara
 *    quando uma das chaves de módulo (orcamentos/poupanca/programação)
 *    é gravada em app_settings.
 * 3. Ao abrir o livro em m, se `dirty_from > m`: devolve cache.
 *    Senão: recalcula de `max(dirty_from, m0)` até m em uma transação.
 * 4. Virada de mês: `ledger_today_month` muda → marca = mês anterior.
 * 5. `LEDGER_RULES_VERSION` mudado → marca = '0000-00'.
 * 6. Backup restore → marca = '0000-00' (no BackupService).
 * 7. v17 — após `recalcRange` a marca SOBE para `target + 1` mesmo
 *    quando estava em '0000-00' (antes ficava presa e recalculava tudo
 *    a cada leitura enquanto o usuário não tocasse em outra coisa).
 *    A regra do livro é: tudo abaixo da marca é válido.
 * 8. v17 — `computeMonth` é ENCADEADO: o saldo de Previsto/Efetivado
 *    no dia-alvo é `opening + (dual − opening)` + budAdj + savAdj, e a
 *    capacidade da Programação vem DEPOIS do orçamento. Sem corrente
 *    de abertura duplicada.
 */

import type { DbDriver } from '../db/types';
import type { Ym, Ymd } from '../lib/dates';
import {
  LEDGER_RULES_VERSION,
  DIRTY_ALL,
  applyClosingHierarchy,
  cascadeWishlist,
  minDirty,
  safeMonthOf,
  horizonOf,
  type ClosingHierarchyOutput,
  type WishItemRef,
  type WishItemResult,
} from '../lib/monthLedger';
import { monthAdd, monthOf, todaySP, spDateOfIso } from '../lib/dates';
import type { BalanceService } from './BalanceService';
import type { BudgetService } from './BudgetService';
import type { SavingsService } from './SavingsService';
import type { SettingsService } from './SettingsService';
import type { WishlistService } from './WishlistService';

/** Chaves em app_settings usadas pelo ledger. */
export const LEDGER_KEYS = {
  dirtyFrom: 'ledger_dirty_from',
  todayMonth: 'ledger_today_month',
  rulesVersion: 'ledger_rules_version',
  /** Contador de escrita das tabelas-fonte (gatilhos da migração
   *  v104): a foto do recálculo lê ele em vez de varrer 17 tabelas. */
  writeCounter: 'ledger_write_counter',
} as const;

/** Linha persistida em `month_ledger`. */
export interface MonthLedgerRow {
  month: Ym;
  openingPrevCents: number;
  openingEfetCents: number;
  targetDate: Ymd;
  balanceBeforePrevCents: number;
  balanceBeforeEfetCents: number;
  budgetRemainingCents: number;
  wishlistAllocatedCents: number;
  savingsMonthlyCents: number;
  savingsClosingCents: number;
  closingPrevCents: number;
  closingEfetCents: number;
  rulesVersion: number;
  computedAt: string;
}

/** Linha persistida em `month_ledger_wishlist`. */
export interface MonthLedgerWishRow {
  month: Ym;
  itemId: string;
  classificacao: 'PRIORIDADE' | 'NECESSARIO' | 'DESEJO';
  shortageStartCents: number;
  coveredCents: number;
  shortageEndCents: number;
}

/** Opções para `getMonthLedgerSummary`. */
export interface GetMonthOpts {
  /** pula cache em memória; sempre relê do banco. */
  bypassMemCache?: boolean;
  /** quem chamou já materializou regra até o mês (manutenção do Fluxo):
   *  não repetir forecast/parcelas dentro da leitura do livro. */
  skipEnsureMaterialized?: boolean;
  /** meses passados que recebem registro "na ordem" — ignora m0 quando true. */
  includePriorMonths?: boolean;
  /** Navegação já foi para outro mês: abandona o recálculo entre meses
   *  (transação aborta, marca continua suja, próxima leitura recalcula).
   *  Sem isto, o salto de ano segurava a fila de cargas até o fim da
   *  cadeia mesmo com o usuário já clicando para outro destino. */
  shouldContinue?: () => boolean;
  /** Versão da carga da tela: semeia caches dos derivados reaproveitados. */
  dataVersion?: number;
  /** Transitória já sincronizada nesta carga, depois da manutenção. */
  skipTransitorySync?: boolean;
  /** Escopo lido uma vez pela carga do Fluxo (rodada 2): o recálculo não
   *  relê accounts. Sem ele, lê aqui como antes. */
  scopeContas?: Array<{ id: string; initial_balance_cents: number; initial_balance_date: string | null }>;
}

/** Recálculo abandonado por navegação — não é erro, não tenta de novo. */
export class LedgerRecalcAborted extends Error {
  constructor() {
    super('[livro] recálculo abandonado: navegação mudou');
    this.name = 'LedgerRecalcAborted';
  }
}

interface BalanceScope {
  scopeIds: string[];
  /** Mesmas contas com saldo inicial: o dual da faixa reaproveita a
   *  leitura do escopo em vez de reler accounts. */
  contas: Array<{ id: string; initial_balance_cents: number; initial_balance_date: string | null }>;
}

interface ComputeMonthCtx {
  todayMonth: Ym;
  scope: BalanceScope;
  openingPrev: number;
  openingEfet: number;
  closingActive: boolean;
  closingSinceMonth: Ym | null;
  /** Faixa pré-carregada (salto de ano): flags, dual e última
   *  atividade lidos UMA vez para a cadeia inteira, não por mês. */
  budgetsOn?: boolean;
  /** Orçamentos ligados mas nenhum ativo: módulo vazio pula resumo/
   *  ajuste/transitória/compromisso (sem cair no cálculo mês a mês). */
  budgetsEmpty?: boolean;
  savingsOn?: boolean;
  wishOn?: boolean;
  dualByMonth?: Map<string, Awaited<ReturnType<BalanceService['getDailyBalancesDual']>>>;
  lastActivityByMonth?: Map<string, string | null>;
  budgetSummaryByMonth?: Map<string, Awaited<ReturnType<BudgetService['getMonthSummary']>>>;
  budgetAdjustByMonth?: Map<string, Awaited<ReturnType<BudgetService['getMonthFluxAdjust']>>>;
  savingsAdjustByMonth?: Map<string, Awaited<ReturnType<SavingsService['getMonthFluxAdjust']>>>;
  transitoryAdjustByMonth?: Map<string, number>;
  futureCommitmentByMonth?: Map<string, number>;
  monthlySavingsByMonth?: Map<string, number>;
  wishClasses?: Awaited<ReturnType<WishlistService['listOpen']>>;
  futureReserves?: Map<string, Map<string, number>>;
  prevWishlistAlloc?: Map<string, number>;
  dataVersion?: number;
}

export class MonthLedgerService {
  /** cache em memória: chave 'YYYY-MM' → linha do ledger já carregada. */
  private memCache = new Map<Ym, MonthLedgerRow>();
  /**
   * v19.1 — GUARDA DE REENTRÂNCIA (bug "Fluxo preso no Carregando..."):
   * com plano CLOSING ativo, `getMonthLedgerSummary` voltava a ser chamado
   * DE DENTRO do próprio `recalcRange` (computeMonth → savings.getMonth-
   * Overview → getClosingSuggestion → computeMonthEndRemainderBeforeClosing
   * → este método). A marca `dirtyFrom` só sobe NO FIM do recálculo e o
   * overview só se memoiza QUANDO termina (VersionedCache ignora versão
   * undefined) — sem a guarda, cada re-entrada abria outro recalcRange
   * (SAVEPOINT novo + dual novo): espiral infinita até o heap estourar.
   * No aparelho o JS trava e o Fluxo fica no "Carregando..." para sempre,
   * com os cards vazios ("Nenhum plano de poupança", R$ 0,00).
   * Re-entrada devolve a melhor leitura disponível SEM recalcular: a linha
   * já persistida do mês (null na primeira computação) — o Savings tem o
   * fallback legado exatamente para esse null.
   */
  /** Recálculo em voo: leitura concorrente ESPERA ele terminar em vez de
   *  receber a linha velha (estágios paralelos do Fluxo disputavam o
   *  recálculo e a tela congelava no livro anterior à compra). */
  private recalcPromise: Promise<void> | null = null;
  /** Unificação: materializa regra até o mês antes de recalcular futuro. */
  ensureMaterialized: ((month: Ym) => Promise<void>) | null = null;

  constructor(
    private db: DbDriver,
    private settings: SettingsService,
    private balance: BalanceService,
    private budgets: BudgetService,
    private savings: SavingsService,
    private wishlist: WishlistService
  ) {}

  // -------------------------------------------------------- helpers -------

  /**
   * Chaves do livro são SÓ do SQLite, direto no banco — nunca pelo
   * SettingsService. No aparelho ele lê do MMKV (preferências, v191) e
   * os gatilhos que baixam `ledger_dirty_from` ao editar um lançamento
   * escrevem só no SQLite: eram DUAS fontes para a mesma marca. O
   * recálculo subia a marca no MMKV, a edição baixava só no SQLite, a
   * leitura via a marca limpa do MMKV e devolvia o livro velho —
   * editar o valor não mexia na previsão (vídeo 2026-12-18, Reajuste
   * 715 -> 0,12 com Previsto congelado; reproduzido no backup dele
   * simulando o MMKV do aparelho). Fonte única: `app_settings`.
   */
  async getSetting(key: keyof typeof LEDGER_KEYS): Promise<string> {
    const row = await this.db.getFirstAsync<{ value: string | null }>(
      'SELECT value FROM app_settings WHERE key = ?',
      [LEDGER_KEYS[key]]
    );
    return row?.value ?? '';
  }

  /** Grava a chave do livro no SQLite (mesma fonte dos gatilhos). */
  async setSetting(key: keyof typeof LEDGER_KEYS, value: string): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [LEDGER_KEYS[key], value]
    );
  }

  

  /** Reseta o livro inteiro (limpa tabelas + marca = '0000-00'). */
  async invalidateAll(): Promise<void> {
    await this.setSetting('dirtyFrom', DIRTY_ALL);
    await this.db.runAsync('DELETE FROM month_ledger_wishlist;', []);
    await this.db.runAsync('DELETE FROM month_ledger;', []);
    this.memCache.clear();
  }

  /** Marca um mês específico como sujo (anterior a ele pode precisar refazer). */
  async markDirty(month: Ym | '0000-00'): Promise<void> {
    const cur = await this.getSetting('dirtyFrom');
    const next = minDirty(cur || DIRTY_ALL, month);
    await this.setSetting('dirtyFrom', next);
    // Memória invalida do mês marcado em diante (em cascata imperfeita,
    // mas segura — o cache é só memo e o banco é a fonte).
    if (month === DIRTY_ALL) {
      this.memCache.clear();
    } else {
      for (const k of Array.from(this.memCache.keys())) {
        if (k >= month) this.memCache.delete(k);
      }
    }
  }

  /**
   * Sincroniza a marca d'água antes de uma leitura:
   *  - bumpa rules_version quando o código mudou,
   *  - detecta virada de mês (ledger_today_month) e baixa a marca.
   * NÃO chama IO pesado — só app_settings.
   */
  async syncDirty(today: string = todaySP()): Promise<{ dirtyFrom: Ym | '0000-00'; todayMonth: Ym | null }> {
    // As 3 chaves do livro numa consulta só, e o retorno sai da conta
    // em memória — sem reler dirtyFrom no fim (antes: até 4 leituras
    // de app_settings em TODA leitura do livro).
    const rows = await this.db.getAllAsync<{ key: string; value: string | null }>(
      'SELECT key, value FROM app_settings WHERE key IN (?, ?, ?)',
      [LEDGER_KEYS.dirtyFrom, LEDGER_KEYS.todayMonth, LEDGER_KEYS.rulesVersion]
    );
    const byKey = new Map(rows.map((r) => [r.key, r.value ?? '']));
    let dirtyFrom = byKey.get(LEDGER_KEYS.dirtyFrom) || DIRTY_ALL;
    const storedRv = Number(byKey.get(LEDGER_KEYS.rulesVersion)) || 0;
    if (storedRv !== LEDGER_RULES_VERSION) {
      await this.setSetting('rulesVersion', String(LEDGER_RULES_VERSION));
      await this.setSetting('dirtyFrom', DIRTY_ALL);
      dirtyFrom = DIRTY_ALL;
      this.memCache.clear();
    }
    const todayMonth = monthOf(today);
    const prevTodayMonth = byKey.get(LEDGER_KEYS.todayMonth) || '';
    if (prevTodayMonth && prevTodayMonth !== todayMonth) {
      // Virada de mês: a programação começa do mês novo, basta baixar
      // a marca para o MÊS ANTERIOR (qualquer coisa acima do que mudou
      // vai ser revisada).
      const prev = monthAdd(prevTodayMonth, -1);
      // Nunca PIORA a marca: um '0000-00' pendente (migração/reparo) não
      // pode virar só o mês anterior na virada, senão o recálculo total
      // se perde e o livro velho fica valendo.
      const next = minDirty(dirtyFrom, prev);
      if (next !== dirtyFrom) await this.setSetting('dirtyFrom', next);
      dirtyFrom = next;
      this.memCache.clear();
    }
    // Só grava quando muda: syncDirty roda em toda leitura do livro e
    // escrever o mesmo valor toda vez era uma escrita por leitura.
    if (prevTodayMonth !== todayMonth) await this.setSetting('todayMonth', todayMonth);
    return { dirtyFrom: dirtyFrom as Ym | '0000-00', todayMonth };
  }

  // ---------------------------------------------------- leitura ----------

  /**
   * Garante que o livro está atualizado para `target` e devolve a linha do
   * mês. Se houver cache válido (linha existe em SQLite e está acima da
   * marca), devolve direto.
   */
  async getMonthLedgerSummary(
    target: Ym,
    opts: GetMonthOpts = {}
  ): Promise<MonthLedgerRow | null> {
    // Leitura concorrente durante o recálculo ESPERA ele terminar: devolver
    // a linha persistida congelava a tela no livro velho (compra bipada não
    // mexia no Previsto). O caminho interno do recálculo (computeMonth) não
    // chama este método, então esperar não trava.
    while (this.recalcPromise) {
      await this.recalcPromise.catch(() => undefined);
    }
    let dirtyFrom = (await this.syncDirty()).dirtyFrom;
    // ON DEMAND (Tiago, 2026-12-29): calcula só até o mês que o
    // usuário chamou — nada de pré-calcular até 2070. O que não
    // pode é sobrar linha velha gravada além do mês chamado:
    // mês sujo além do alvo é APAGADO, não recalculado. Quando o
    // usuário demandar aquele mês, calcula na hora, certo.
    if (dirtyFrom !== DIRTY_ALL) {
      await this.db.runAsync(
        'DELETE FROM month_ledger WHERE month > ? AND month >= ?',
        [target, dirtyFrom]
      );
      for (const m of [...this.memCache.keys()]) {
        if (m > target) this.memCache.delete(m);
      }
    }
    const horizon = target;
    if (this.ensureMaterialized && !opts.skipEnsureMaterialized && dirtyFrom <= target) {
      await this.ensureMaterialized(target).catch((err) => {
        console.error('[livro] materialização antes do recálculo falhou:', err);
      });
      dirtyFrom = (await this.getSetting('dirtyFrom')) || DIRTY_ALL;
    }
    // Livro limpo com linha válida: devolve SEM computeM0 (4 consultas
    // MIN(...) que não entravam no resultado — auditoria 2026-12-21).
    // m0 só é calculado quando vai recalcular ou decidir mês sem linha.
    if (dirtyFrom > horizon) {
      if (!opts.bypassMemCache) {
        const cached = this.memCache.get(target);
        if (cached) return cached;
      }
      const row = await this.readRow(target);
      if (row) {
        this.memCache.set(target, row);
        return row;
      }
    }
    const todayMonth = monthOf(todaySP());
    const m0 = await this.computeM0(todayMonth);
    if (!m0) return null;
    const ledgerM0Limit = horizonOf(todayMonth, m0);

    if (target < ledgerM0Limit) {
      // target anterior ao limite histórico — não escrevemos linha (regra:
      // meses anteriores a m0 não têm linha no livro, mostram saldo bruto).
      return null;
    }

    // NUNCA informação errada: se algo foi gravado DURANTE o recálculo
    // (ex.: salvou a NFC-e no cartão enquanto outra carga recalculava), a
    // marca continua suja ao fim — recalcula de novo NA MESMA leitura, em
    // vez de devolver a linha velha e só acertar ao sair e voltar da tela.
    let lastRow: MonthLedgerRow | null = null;
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      // Sem reler a marca no topo: a 1ª volta usa o valor do syncDirty
      // (relido só depois da materialização, que pode baixar a marca);
      // a 2ª usa o dirty devolvido pelo recálculo anterior.
      if (dirtyFrom > horizon) {
        const row = await this.readRow(target);
        if (row) {
          this.memCache.set(target, row);
          return row;
        }
      }
      // Recalcular de max(dirtyFrom, m0) até target. A abertura do
      // fromMonth sai do dual da faixa dentro do recalcRange (antes um
      // getDailyBalancesDual inteiro só para a abertura quando
      // fromMonth era o m0, e a faixa relia as mesmas linhas).
      const fromMonth = dirtyFrom === DIRTY_ALL
        ? m0
        : (dirtyFrom < m0 ? m0 : dirtyFrom);
      let liberarRecalc!: () => void;
      this.recalcPromise = new Promise<void>((resolve) => { liberarRecalc = resolve; });
      let recalc: { row: MonthLedgerRow; dirtyFrom: string };
      try {
        // Uma segunda tentativa em falha transitória; erro NÃO é engolido —
        // sobe para quem chamou e a marca continua suja (só limpa dentro do
        // recalcRange, depois da transação gravada), então a próxima leitura
        // recalcula de novo em vez de valer o livro velho.
        try {
          recalc = await this.recalcRange(fromMonth, horizon, { ...opts, shouldContinue: undefined }, dirtyFrom, fromMonth === m0, target);
        } catch (err) {
          if (err instanceof LedgerRecalcAborted) throw err;
          console.error('[livro] recálculo falhou, tentando de novo:', err);
          recalc = await this.recalcRange(fromMonth, horizon, { ...opts, shouldContinue: undefined }, dirtyFrom, fromMonth === m0, target);
        }
      } finally {
        // v19.1: a guarda NUNCA fica presa em true (recalcRange pode lançar —
        // leitura/escrita falha, transação abortada — e a próxima leitura
        // precisa poder recalcular de novo).
        this.recalcPromise = null;
        liberarRecalc();
      }
      // O recálculo devolve linha + marca: sem reler os dois do banco.
      lastRow = recalc.row;
      dirtyFrom = recalc.dirtyFrom as Ym | '0000-00';
      if (recalc.dirtyFrom > horizon) {
        this.memCache.set(target, recalc.row);
        return recalc.row;
      }
      // Mudou durante o recálculo: a linha gravada já nasceu velha — não
      // cacheia, não devolve; a próxima volta do laço recalcula com o dado
      // novo (a transitória sincroniza dentro do computeMonth).
      this.memCache.delete(target);
    }
    // Escritas sem parar durante 2 recálculos: devolve a melhor linha e a
    // marca segue suja — a próxima leitura (foco/bump) recalcula.
    console.error('[livro] escrita contínua durante o recálculo; marca segue suja');
    return lastRow;
  }

  /**
   * Impressão digital das tabelas que alimentam o livro. Comparada antes e
   * depois do recálculo: se mudou, houve gravação no meio do caminho e a
   * marca NÃO pode subir (era assim que salvar a NFC-e ficava enterrado
   * pelo recálculo concorrente e o último dia mostrava o valor velho).
   * Fora da impressão: `budget_transitory_entries` (o sync dela roda
   * dentro do computeMonth e já está refletido na linha), `month_ledger*`
   * e `app_settings` (escritas do próprio recálculo).
   *
   * Rodada 4 (2026-12-25): a foto é o contador de escrita mantido pelos
   * gatilhos da migração v104 nas mesmas tabelas-fonte — antes eram 17
   * agregações COUNT/SUM/MAX varrendo o histórico, 2× por recálculo. O
   * contador é mais forte que a foto antiga: edição só de data (mesmo
   * COUNT, mesmo SUM) passava invisível e a marca subia enterrando a
   * edição; agora qualquer escrita nas fontes move o contador.
   * Contador ausente (backup antigo restaurado sem a chave) vira o
   * marcador 'ausente': a primeira escrita cria a chave pelo gatilho e
   * a foto muda, denunciando a gravação do mesmo jeito.
   */
  private async ledgerFingerprint(): Promise<{ fp: string; dirtyFrom: string }> {
    const row = await this.db.getFirstAsync<{ fp: string | null; dirty: string | null }>(
      `SELECT
        (SELECT value FROM app_settings WHERE key = ?) AS fp,
        (SELECT value FROM app_settings WHERE key = ?) AS dirty`,
      [LEDGER_KEYS.writeCounter, LEDGER_KEYS.dirtyFrom]
    );
    // A marca vem na mesma consulta: o fim do recálculo não relê
    // app_settings só para saber onde a marca está.
    return { fp: row?.fp ?? 'ausente', dirtyFrom: row?.dirty || DIRTY_ALL };
  }

  /**
   * v34 — ABERTURA já PERSISTIDA do mês, sem disparar recálculo.
   *
   * O extrato (`StatementService`) precisa da abertura do mês para acumular
   * os dias, mas NÃO pode pagar a cascata do livro (que abre o dual do mês
   * `fromMonth` e varre o histórico). A linha do mês, ou o `closing` do mês
   * anterior, é a mesma abertura que a tela já usa em `dailyShown`
   * (`app/fluxo.tsx`) — e a tela re-baseia os dias pelo delta da abertura,
   * então uma linha levemente desatualizada não muda o número exibido.
   *
   * Devolve `null` quando não há linha (mês antes do limite do livro): aí o
   * extrato cai na agregação bruta.
   *
   * Rodada 4 (2026-12-25): devolve junto a marca `dirtyFrom` na MESMA
   * consulta. Livro limpo para o mês (`dirtyFrom > month`) tem a abertura
   * Efetivada igual à base pura bruta (provado mês a mês no backup), e o
   * extrato pula a agregação histórica. Regra do livro trocada ou virada
   * de mês ainda não sincronizadas contam como sujo aqui (sem escrever):
   * o `syncDirty` da próxima leitura do livro é quem baixa a marca.
   */
  async getMonthOpening(
    month: Ym
  ): Promise<{ prevCents: number; efetCents: number; dirtyFrom: string } | null> {
    // Integral: abertura suja recalcula antes de responder (fora de
    // um recálculo em andamento, onde a linha em memória manda).
    if (!this.recalcPromise) {
      const dirty = (await this.syncDirty()).dirtyFrom;
      if (dirty <= month) {
        await this.getMonthLedgerSummary(month).catch(() => null);
      }
    }
    const prevMonth = monthAdd(month, -1);
    const row = await this.db.getFirstAsync<{
      op: number | null; oe: number | null;
      cp: number | null; ce: number | null;
      dirty: string | null; rv: string | null; tm: string | null;
    }>(
      `SELECT
        (SELECT opening_prev_cents FROM month_ledger WHERE month = ?) AS op,
        (SELECT opening_efet_cents FROM month_ledger WHERE month = ?) AS oe,
        (SELECT closing_prev_cents FROM month_ledger WHERE month = ?) AS cp,
        (SELECT closing_efet_cents FROM month_ledger WHERE month = ?) AS ce,
        (SELECT value FROM app_settings WHERE key = ?) AS dirty,
        (SELECT value FROM app_settings WHERE key = ?) AS rv,
        (SELECT value FROM app_settings WHERE key = ?) AS tm`,
      [month, month, prevMonth, prevMonth,
        LEDGER_KEYS.dirtyFrom, LEDGER_KEYS.rulesVersion, LEDGER_KEYS.todayMonth]
    );
    if (!row || (row.op == null && row.cp == null)) return null;
    let dirtyFrom = row.dirty || DIRTY_ALL;
    if (Number(row.rv) !== LEDGER_RULES_VERSION) dirtyFrom = DIRTY_ALL;
    if (row.tm && row.tm !== monthOf(todaySP())) dirtyFrom = DIRTY_ALL;
    if (row.op != null) {
      return { prevCents: row.op, efetCents: row.oe ?? 0, dirtyFrom };
    }
    return { prevCents: row.cp ?? 0, efetCents: row.ce ?? 0, dirtyFrom };
  }

  /** Lê a linha do banco, ou null se não existir. */
  private async readRow(month: Ym): Promise<MonthLedgerRow | null> {
    const row = await this.db.getFirstAsync<{
      month: string;
      opening_prev_cents: number;
      opening_efet_cents: number;
      target_date: string;
      balance_before_prev_cents: number;
      balance_before_efet_cents: number;
      budget_remaining_cents: number;
      wishlist_allocated_cents: number;
      savings_monthly_cents: number;
      savings_closing_cents: number;
      closing_prev_cents: number;
      closing_efet_cents: number;
      rules_version: number;
      computed_at: string;
    }>(
      `SELECT * FROM month_ledger WHERE month = ?`,
      [month]
    );
    if (!row) return null;
    return {
      month: row.month,
      openingPrevCents: row.opening_prev_cents,
      openingEfetCents: row.opening_efet_cents,
      targetDate: row.target_date,
      balanceBeforePrevCents: row.balance_before_prev_cents,
      balanceBeforeEfetCents: row.balance_before_efet_cents,
      budgetRemainingCents: row.budget_remaining_cents,
      wishlistAllocatedCents: row.wishlist_allocated_cents,
      savingsMonthlyCents: row.savings_monthly_cents,
      savingsClosingCents: row.savings_closing_cents,
      closingPrevCents: row.closing_prev_cents,
      closingEfetCents: row.closing_efet_cents,
      rulesVersion: row.rules_version,
      computedAt: row.computed_at,
    };
  }

  /** Aloca entries da wishlist no banco para o mês (cascade persistido). */
  private async readWishlistAlloc(month: Ym): Promise<MonthLedgerWishRow[]> {
    const rows = await this.db.getAllAsync<{
      item_id: string;
      classificacao: 'PRIORIDADE' | 'NECESSARIO' | 'DESEJO';
      shortage_start_cents: number;
      covered_cents: number;
      shortage_end_cents: number;
    }>(
      `SELECT * FROM month_ledger_wishlist WHERE month = ?`,
      [month]
    );
    return rows.map((r) => ({
      month: month,
      itemId: r.item_id,
      classificacao: r.classificacao,
      shortageStartCents: r.shortage_start_cents,
      coveredCents: r.covered_cents,
      shortageEndCents: r.shortage_end_cents,
    }));
  }

  /**
   * Primeiro mês com dado de CONTA (o que o Fluxo mostra): o
   * carrossel PARA nele — nem solto para trás, nem parado num
   * teto inventado (Tiago, 2026-12-23: parava em junho/2025,
   * que não era o último dado antigo; no backup dele o dado
   * mais antigo é de abril/2016). Sem lançamento de conta,
   * começa no mês atual.
   */
  async firstFlowMonth(): Promise<Ym> {
    const current = monthOf(todaySP());
    const row = await this.db.getFirstAsync<{ v: string | null }>(
      `SELECT MIN(occurred_on) AS v FROM transactions
        WHERE status != 'VOIDED' AND account_id IS NOT NULL`
    );
    const m = safeMonthOf(row?.v ?? null);
    return m && m < current ? m : current;
  }

  // ---------------------------------------------------- cálculo ----------

  /** Lista de ids de contas do escopo (mesmo filtro do Fluxo legado). */
  private async getScope(): Promise<BalanceScope> {
    const contas = await this.db.getAllAsync<BalanceScope['contas'][number]>(
      `SELECT id, initial_balance_cents, initial_balance_date FROM accounts
        WHERE include_in_general_balance = 1 AND archived_at IS NULL`
    );
    return { scopeIds: contas.map((r) => r.id), contas };
  }

  /**
   * v17 — Primeiro mês com alguma "atividade de ledger": primeira
   * transação, primeiro orçamento ativo, primeiro plano de poupança
   * ativo, primeiro item aberto OU 24 meses atrás do mês atual (o que
   * for mais tarde). Retorna `null` se NENHUM módulo está ativo — o
   * Fluxo usa o saldo bruto do BalanceService (legado) nesse caso.
   */
  private async computeM0(todayMonth: Ym): Promise<Ym | null> {
    // Os 4 MIN numa consulta só (antes 4 idas ao banco por recálculo).
    const row = await this.db.getFirstAsync<{
      tx: string | null; budget: string | null; plan: string | null; wish: string | null;
    }>(
      `SELECT
         (SELECT MIN(occurred_on) FROM transactions WHERE status != 'VOIDED') AS tx,
         (SELECT MIN(effective_month) || '-01' FROM budget_versions WHERE is_active = 1 AND is_deleted = 0) AS budget,
         (SELECT MIN(created_at) FROM savings_plans WHERE is_active = 1) AS plan,
         (SELECT MIN(created_at) FROM wishlist_items WHERE status = 'OPEN') AS wish`
    );
    const cand: Array<Ym | null> = [
      safeMonthOf(row?.tx ?? null),
      safeMonthOf(row?.budget ?? null),
      safeMonthOf(row?.plan ?? null),
      safeMonthOf(row?.wish ?? null),
    ];
    let m0: Ym | null = null;
    for (const c of cand) {
      if (!c) continue;
      if (!m0 || c < m0) m0 = c;
    }
    const floorMonth = monthAdd(todayMonth, -24);
    if (m0 && m0 < floorMonth) m0 = floorMonth;
    return m0;
  }

  /**
   * Recalcula em cadeia do mês `fromMonth` até `target`. Assume `fromMonth`
   * ≤ `target`. Persiste cada mês em SQLite. Tudo dentro de uma transação.
   *
   * Devolve a linha do mês-alvo e a marca final: quem chamou não relê
   * nenhum dos dois do banco. `useDualOpening` (fromMonth é o m0): a
   * abertura sai do dual da faixa, sem dual avulso só para ela.
   */
  private async recalcRange(
    fromMonth: Ym,
    target: Ym,
    opts: GetMonthOpts,
    dirtyAtStart: string,
    useDualOpening: boolean,
    returnMonth: Ym = target
  ): Promise<{ row: MonthLedgerRow; dirtyFrom: string }> {
    const todayMonth = monthOf(todaySP());
    // Foto das tabelas-fonte ANTES de calcular: gravação no meio do
    // recálculo (salvar lançamento/transitória em outra carga) muda a foto
    // e a marca não sobe — sem isso o salvar ficava enterrado e a tela
    // mostrava o fechamento velho até sair e voltar.
    const fingerprintAntes = (await this.ledgerFingerprint()).fp;
    const scope = opts.scopeContas
      ? { scopeIds: opts.scopeContas.map((r) => r.id), contas: opts.scopeContas }
      : await this.getScope();
    let plansReadOk = true;
    const closingPlans = await this.savings.listPlans().catch(() => {
      plansReadOk = false;
      return [];
    });
    const closingPlan = closingPlans.find((p) => p.mode === 'CLOSING' && p.is_active === 1);
    const closingSinceMonth = closingPlan?.created_at ? safeMonthOf(closingPlan.created_at) : null;
    const closingActive = !!closingPlan;

    // Faixa pré-carregada (2026-12-17, salto de ano travava): flags,
    // dual, última atividade e sync da transitória UMA vez para a
    // cadeia — antes cada mês relia flags, dual (6 consultas varrendo
    // o histórico), última atividade e sincronizava a transitória 2x.
    const [budgetsOn, savingsOn, wishOn] = await Promise.all([
      this.settings.getBool('orcamentos_ativado'),
      this.settings.getBool('poupanca_ativado'),
      this.settings.getBool('wishlist_na_home'),
    ]);
    // Contexto orçamentos/categorias compartilhado pela faixa inteira
    // (sync, resumo, ajuste e compromisso leem o mesmo). Módulo vazio
    // (ligado, nenhum orçamento ativo) pula os quatro derivados: o
    // computeMonth trata budgetsEmpty como restante/ajuste zero, que é
    // o que as faixas devolveriam. A transitória velha, se houver, o
    // próximo sync do Fluxo limpa — no livro ela já não entra.
    const budgetCtx = budgetsOn ? await this.budgets.loadRecalcContext(opts.dataVersion) : undefined;
    const budgetsEmpty = budgetsOn && !(budgetCtx?.budgets.some((b) => b.is_active === 1 && b.is_deleted !== 1) ?? false);
    const budgetsActive = budgetsOn && !budgetsEmpty;
    // Materializou regra ele mesmo (escrita sem bump): as linhas do ajuste
    // guardadas por versão estão velhas e a transitória precisa ressincronizar.
    const materializou = !opts.skipEnsureMaterialized;
    if (materializou && budgetsActive) this.budgets.invalidateAdjustRows();
    if (budgetsActive && !opts.skipTransitorySync) {
      await this.budgets.syncTransitoryEntries(budgetCtx, {
        dataVersion: opts.dataVersion, force: materializou,
      }).catch(() => undefined);
    }
    const [dualByMonth, lastActivityByMonth] = await Promise.all([
      this.balance.getDailyBalancesDualRange(fromMonth, target, scope.contas),
      this.balance.getLastActivityDateRange(fromMonth, target),
    ]);
    // Abertura da cadeia: fechamento persistido do mês anterior, ou a
    // abertura do dual da faixa (m0, ou mês anterior sem linha — mesmo
    // fallback do dual avulso de antes, sem a leitura repetida).
    let openingPrev = dualByMonth.get(fromMonth)?.openingPrevisto ?? 0;
    let openingEfet = dualByMonth.get(fromMonth)?.openingEfetivado ?? 0;
    if (!useDualOpening) {
      const prevRow = await this.readRow(monthAdd(fromMonth, -1));
      if (prevRow) {
        openingPrev = prevRow.closingPrevCents;
        openingEfet = prevRow.closingEfetCents;
      }
    }
    // Derivados da cadeia em lote: antes cada mês relia resumo/ajustes/
    // transitória/compromisso/cascata/poupança (salto a dez/2030 passava
    // de 1.000 consultas). Mesmas funções de conta, linhas lidas 1 vez.
    const budgetSummaryByMonth = budgetsActive
      ? await this.budgets.getMonthSummariesRange(fromMonth, target, opts.dataVersion, budgetCtx) : undefined;
    const budgetAdjustByMonth = budgetsActive
      ? await this.budgets.getMonthFluxAdjustsRange(fromMonth, target, scope.scopeIds, opts.dataVersion, budgetCtx) : undefined;
    const savingsAdjustByMonth = savingsOn
      ? await this.savings.getMonthFluxAdjustsRange(fromMonth, target, scope.scopeIds, opts.dataVersion) : undefined;
    const transitoryAdjustByMonth = budgetsActive
      ? await this.budgets.getTransitoryClosingAdjustsRange(fromMonth, target) : undefined;
    const futureCommitmentByMonth = budgetsActive
      ? await this.budgets.getFutureDueCommitmentsRange(fromMonth, target, budgetCtx) : undefined;
    // Poupança desligada pula a faixa (computeMonth zera pelo savingsOn);
    // ligada, flag e planos mensais vêm do que já foi lido aqui.
    const monthlySavingsByMonth = savingsOn
      ? await this.savings.monthlyTotalsRange(fromMonth, target, {
          savingsOn: true,
          // Leitura de planos falhou: monthlyTotals relê os dela.
          plans: plansReadOk
            ? closingPlans.filter(
                (p) => p.mode === 'MONTHLY' && p.is_active === 1 && p.amount_cents != null
              )
            : undefined,
        })
      : undefined;
    const wishClasses = wishOn ? await this.wishlist.listOpen(opts.dataVersion) : undefined;
    const wishHasItems = !!wishClasses?.some((c) => c.itemCount > 0);
    let futureReserves: Map<string, Map<string, number>> | undefined;
    if (wishOn && wishHasItems) {
      futureReserves = new Map();
      const resRows = await this.db.getAllAsync<{
        item_id: string; amount_cents: number; occurred_on: string | null; created_at: string;
      }>(
        `SELECT r.item_id, r.amount_cents, t.occurred_on, r.created_at
           FROM wishlist_reserves r
           LEFT JOIN transactions t ON t.id = r.transaction_id`
      );
      for (const r of resRows) {
        const rm = r.occurred_on ? r.occurred_on.slice(0, 7) : monthOf(spDateOfIso(r.created_at));
        if (rm <= todayMonth) continue;
        const byMonth = futureReserves.get(r.item_id) ?? new Map<string, number>();
        byMonth.set(rm, (byMonth.get(rm) ?? 0) + r.amount_cents);
        futureReserves.set(r.item_id, byMonth);
      }
    }
    // Alocações já persistidas numa consulta só, do mês anterior ao
    // alvo: o mês anterior é o carry de entrada e os da faixa cobrem
    // mês sem resultado novo (mantém a linha antiga no banco — persist
    // só roda com resultado — e o mês seguinte lê dela). Sem item
    // aberto a cascata é vazia e o carry não é lido: pula a consulta.
    const allocByMonth = new Map<string, Map<string, number>>();
    if (wishOn && wishHasItems) {
      const allocRows = await this.db.getAllAsync<{
        month: string; item_id: string; shortage_end_cents: number;
      }>(
        'SELECT month, item_id, shortage_end_cents FROM month_ledger_wishlist WHERE month >= ? AND month <= ?',
        [monthAdd(fromMonth, -1), target] as never
      );
      for (const r of allocRows) {
        const byItem = allocByMonth.get(r.month) ?? new Map<string, number>();
        byItem.set(r.item_id, r.shortage_end_cents);
        allocByMonth.set(r.month, byItem);
      }
    }
    const prevWishlistAlloc = new Map(allocByMonth.get(monthAdd(fromMonth, -1)) ?? []);

    if (opts.shouldContinue && !opts.shouldContinue()) throw new LedgerRecalcAborted();
    // Abort por navegação GRAVA o parcial: antes o throw dentro da
    // transação desfazia TODOS os meses já calculados e a carga
    // seguinte refazia a cadeia inteira — clicar durante o recálculo
    // virava livelock (abort → rollback → recalcula → abort...), a
    // lista nunca alcançava o destino. Agora os meses prontos ficam,
    // a marca suja aponta o primeiro não calculado e a próxima carga
    // retoma dali. Número não muda: mesma conta, só não se joga fora.
    let abortedAt: Ym | null = null;
    let targetRow: MonthLedgerRow | null = null;
    await this.db.transactionAsync(async () => {
      // Linhas do livro gravadas em LOTE (2026-12-21): a cadeia até
      // dez/36 são 121 meses — antes 121 INSERT um a um dentro da
      // transação. Nada no computeMonth lê a linha do mês anterior
      // do banco (abertura e carry vêm em memória), então acumular e
      // gravar em blocos não muda número nenhum. No abort por
      // navegação o parcial acumulado grava antes de sair.
      const pendingRows: MonthLedgerRow[] = [];
      const pendingWish: Array<{ month: Ym; rows: WishItemResult[] }> = [];
      const flushPending = async () => {
        if (pendingRows.length > 0) {
          await this.persistRows(pendingRows.splice(0, pendingRows.length));
        }
        if (pendingWish.length > 0) {
          await this.persistWishlistAllocs(pendingWish.splice(0, pendingWish.length));
        }
      };
      let m = fromMonth;
      while (m <= target) {
        if (opts.shouldContinue && !opts.shouldContinue()) { abortedAt = m; break; }
        const rec = await this.computeMonth(m, {
          todayMonth,
          scope,
          openingPrev,
          openingEfet,
          closingActive,
          closingSinceMonth,
          budgetsOn,
          budgetsEmpty,
          savingsOn,
          wishOn,
          dualByMonth,
          lastActivityByMonth,
          budgetSummaryByMonth,
          budgetAdjustByMonth,
          savingsAdjustByMonth,
          transitoryAdjustByMonth,
          futureCommitmentByMonth,
          monthlySavingsByMonth,
          wishClasses,
          futureReserves,
          prevWishlistAlloc,
          dataVersion: opts.dataVersion,
        });
        pendingRows.push(rec.row);
        if (m === returnMonth) targetRow = rec.row;
        if (rec.wishlist.length > 0) pendingWish.push({ month: m, rows: rec.wishlist });
        if (pendingRows.length >= 60) await flushPending();
        prevWishlistAlloc.clear();
        if (rec.wishlist.length > 0) {
          for (const w of rec.wishlist) prevWishlistAlloc.set(w.itemId, w.shortageEndCents);
        } else {
          for (const [itemId, shortage] of allocByMonth.get(m) ?? []) {
            prevWishlistAlloc.set(itemId, shortage);
          }
        }
        openingPrev = rec.row.closingPrevCents;
        openingEfet = rec.row.closingEfetCents;
        if (m === target) break;
        m = monthAdd(m, 1);
      }
      await flushPending();
    });

    const abortedMonth = abortedAt as Ym | null;
    if (abortedMonth) {
      const depois = await this.ledgerFingerprint();
      // Gravação no meio: nem o parcial vale — suja desde o começo.
      // Sem gravação: parcial vale, retoma do mês abortado.
      await this.setSetting(
        'dirtyFrom',
        depois.fp !== fingerprintAntes
          ? minDirty(depois.dirtyFrom, fromMonth)
          : minDirty(depois.dirtyFrom, abortedMonth)
      );
      for (let m = fromMonth; m < abortedMonth; m = monthAdd(m, 1)) {
        this.memCache.delete(m);
      }
      throw new LedgerRecalcAborted();
    }

    // v17 — MARCA D'ÁGUA sempre sobe para target + 1: o livro é válido
    // para meses < marca. A regra anterior (`if (current !== DIRTY_ALL`)
    // deixava a marca presa em '0000-00' e o Fluxo recalculava em cada
    // leitura. Como o `recalcRange` sempre começa de `max(m0, dirtyFrom)`
    // e percorre até `target`, qualquer mês entre m0 e target AGORA está
    // válido — a marca pode subir livremente.
    // A linha do alvo é a calculada e gravada na transação acima —
    // devolvida sem reler. Sem ela (não deveria acontecer), lança e a
    // marca fica suja para a próxima leitura recalcular.
    // Mês pedido anterior à faixa recalculada (leitura de dezembro
    // com sujeira de março em diante): a linha dele já estava certa
    // e não foi regravada — lê a persistida.
    if (!targetRow && returnMonth < fromMonth) {
      targetRow = await this.readRow(returnMonth);
    }
    if (!targetRow) throw new Error(`[livro] recálculo não gravou ${returnMonth}`);
    let dirtyFinal: string;
    {
      const nextDirty = monthAdd(target, 1);
      // Escrita durante o recálculo: não sobrescrever a marca — a próxima
      // leitura (ou a próxima volta do laço em getMonthLedgerSummary)
      // recalcula o que mudou no meio do caminho. A marca sozinha não
      // basta: salvar no MESMO mês da marca não a move (min(mês, mês) =
      // mês), então a foto das tabelas-fonte é quem denuncia a gravação.
      // Foto e marca vêm na mesma consulta.
      const depois = await this.ledgerFingerprint();
      if (depois.fp !== fingerprintAntes) {
        dirtyFinal = minDirty(depois.dirtyFrom, fromMonth);
        await this.setSetting('dirtyFrom', dirtyFinal);
      } else if (depois.dirtyFrom === dirtyAtStart || depois.dirtyFrom > target) {
        dirtyFinal = nextDirty;
        await this.setSetting('dirtyFrom', dirtyFinal);
      } else {
        dirtyFinal = depois.dirtyFrom;
      }
    }
    // Limpa memCache das entradas regravadas.
    for (let m = fromMonth; m <= target; m = monthAdd(m, 1)) {
      this.memCache.delete(m);
    }
    return { row: targetRow, dirtyFrom: dirtyFinal };
  }

  /** Persistir linhas do ledger em lote (REPLACE para idempotência).
   *  14 colunas x 50 linhas = 700 parâmetros (limite SQLite 999). */
  private async persistRows(rows: MonthLedgerRow[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 50) {
      const chunk = rows.slice(i, i + 50);
      await this.db.runAsync(
        `INSERT OR REPLACE INTO month_ledger
          (month, opening_prev_cents, opening_efet_cents, target_date,
           balance_before_prev_cents, balance_before_efet_cents,
           budget_remaining_cents, wishlist_allocated_cents,
           savings_monthly_cents, savings_closing_cents,
           closing_prev_cents, closing_efet_cents,
           rules_version, computed_at)
         VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
        chunk.flatMap((row) => [
          row.month,
          row.openingPrevCents,
          row.openingEfetCents,
          row.targetDate,
          row.balanceBeforePrevCents,
          row.balanceBeforeEfetCents,
          row.budgetRemainingCents,
          row.wishlistAllocatedCents,
          row.savingsMonthlyCents,
          row.savingsClosingCents,
          row.closingPrevCents,
          row.closingEfetCents,
          row.rulesVersion,
          row.computedAt,
        ]) as never
      );
    }
  }

  /** Cascade da wishlist de vários meses em lote: um DELETE por bloco
   *  de meses + INSERT multi-linha (antes DELETE + INSERT por item). */
  private async persistWishlistAllocs(
    allocs: Array<{ month: Ym; rows: WishItemResult[] }>
  ): Promise<void> {
    const months = allocs.map((a) => a.month);
    for (let i = 0; i < months.length; i += 400) {
      const chunk = months.slice(i, i + 400);
      await this.db.runAsync(
        `DELETE FROM month_ledger_wishlist WHERE month IN (${chunk.map(() => '?').join(',')})`,
        chunk as never
      );
    }
    const flat = allocs.flatMap((a) => a.rows.map((r) => ({ month: a.month, ...r })));
    for (let i = 0; i < flat.length; i += 100) {
      const chunk = flat.slice(i, i + 100);
      await this.db.runAsync(
        `INSERT INTO month_ledger_wishlist
          (month, item_id, classificacao, shortage_start_cents, covered_cents, shortage_end_cents)
         VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
        chunk.flatMap((r) => [
          r.month,
          r.itemId,
          r.classificacao,
          r.shortageStartCents,
          r.coveredCents,
          r.shortageEndCents,
        ]) as never
      );
    }
  }

  /** Calcula UM mês (puro em relação à escrita). */
  private async computeMonth(
    month: Ym,
    ctx: ComputeMonthCtx
  ): Promise<{ row: MonthLedgerRow; wishlist: WishItemResult[] }> {
    const isCurrentOrFuture = month >= ctx.todayMonth;
    // 1) dual + last activity (UMA chamada por mês).
    const dual = ctx.dualByMonth?.get(month)
      ?? await this.balance.getDailyBalancesDual(month, undefined);
    const lastActivity = ctx.lastActivityByMonth
      ? (ctx.lastActivityByMonth.get(month) ?? null)
      : await this.balance.getLastActivityDate(month);
    const lastDay = (() => {
      const [yy, mm] = month.split('-').map((x) => Number(x));
      return new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    })();
    const targetDate: Ymd = lastActivity ?? `${month}-${String(lastDay).padStart(2, '0')}`;

    // 2) orçamentos — summary + adjust.
    const budgetsOn = ctx.budgetsOn ?? await this.settings.getBool('orcamentos_ativado');
    let budgetSummary = null;
    let budgetAdjust: { previsto: Record<string, number>; efetivado: Record<string, number> } | null = null;
    if (budgetsOn && !ctx.budgetsEmpty) {
      budgetSummary = ctx.budgetSummaryByMonth?.get(month)
        ?? await this.budgets.getMonthSummary(month, undefined);
      budgetAdjust = ctx.budgetAdjustByMonth?.get(month)
        ?? await this.budgets.getMonthFluxAdjust(month, ctx.scope.scopeIds, undefined, { skipTransitorySync: !!ctx.dualByMonth });
    }

    // 3) poupança — savAdj diário. (v19.1: o `savings.getMonthOverview`
    //    que era chamado aqui NUNCA tinha seu valor usado — código morto —
    //    e era o gatilho da recursão com o próprio livro: getMonthOverview →
    //    getClosingSuggestion → getMonthLedgerSummary DENTRO do recalcRange.
    //    O efeito colateral desejado, recalcClosing da estimativa pendente,
    //    continua garantido: o Fluxo chama getMonthOverview logo após a
    //    leitura do livro, fora da transação do recálculo.)
    const savingsOn = ctx.savingsOn ?? await this.settings.getBool('poupanca_ativado');
    const savingsAdjust = savingsOn
      ? (ctx.savingsAdjustByMonth?.get(month)
        ?? await this.savings.getMonthFluxAdjust(month, ctx.scope.scopeIds, undefined))
      : null;

    // 4) v17 — ENCADEADO: `opening + (dual.alvo − dual.opening) + ajustes`.
    // No primeiro mês da cadeia `opening == dual.opening`, então a fórmula
    // recai no comportamento v16 (apenas os ajustes somam). Nos meses
    // posteriores a abertura é o `closing` do mês anterior — a carga bate
    // automaticamente.
    const dualOpeningPrev = dual.openingPrevisto ?? 0;
    const dualOpeningEfet = dual.openingEfetivado ?? 0;
    // Transitória do cartão orçado: só no fechamento (último dia), junto do
    // saldo do orçamento — dias intermediários não descontam. Mês fechado
    // não carrega reserva de orçamento (mesma regra do remaining abaixo).
    const transitoryClosingAdjust = budgetsOn && !ctx.budgetsEmpty && isCurrentOrFuture
      ? (ctx.transitoryAdjustByMonth?.get(month)
        ?? await this.budgets.getTransitoryClosingAdjustCents(month, { skipTransitorySync: !!ctx.dualByMonth }))
      : 0;
    const balancePrev =
      ctx.openingPrev +
      ((dual.previsto[targetDate] ?? 0) - dualOpeningPrev) +
      (budgetAdjust?.previsto[targetDate] ?? 0) +
      transitoryClosingAdjust +
      (savingsAdjust?.previsto[targetDate] ?? 0);
    // Efetivado é fato: sem ajuste de orçamento/poupança devolvendo transitória.
    const balanceEfet =
      ctx.openingEfet +
      ((dual.efetivado[targetDate] ?? 0) - dualOpeningEfet);

    // 5) v17 — capacidade da cascata calculada DEPOIS do orçamento e do
    // saldo. O orçamento é subtraído POR INTEIRO do saldo previsto; a
    // Programação só recebe o que SOBRAR do saldo. Sem isso a cascade
    // poderia querer alocar além da disponibilidade real.
    // v18 — MESSES FUTUROS: o restante do orçamento abate TAMBÉM o
    // compromisso já previsto daquele mês nas categorias orçadas (parcelas
    // em conta com débito no mês + faturas com vencimento no mês — a fixa
    // SIMPLE pendente já está no remainingCents). Antes, no mês futuro só a
    // fixa abatia (a parcela conta no mês da COMPRA — âncora v72 — e a
    // fatura não abatia nada): o orçamento ficava praticamente inteiro POR
    // CIMA de um saldo que JÁ descontou as pendências — a capacidade da
    // Programação zerava (cabe = 0 mesmo com a falta viajando do mês
    // anterior) e o closing ficava negativo: a dívida fantasma abria o mês
    // seguinte sem zerar o Saldo do dia Efetivado/Previsto.
    let budgetRemainingRaw = budgetSummary?.remainingCents ?? 0;
    if (budgetSummary && month > ctx.todayMonth) {
      const dueCommitment = ctx.futureCommitmentByMonth?.get(month)
        ?? await this.budgets.getFutureDueCommitmentCents(month);
      budgetRemainingRaw = Math.max(0, budgetSummary.remainingCents - dueCommitment);
    }
    // v58 — MÊS FECHADO NÃO CARREGA ORÇAMENTO: o "restante" do orçamento é uma
    // RESERVA para o que ainda vai ser gasto (mês corrente em diante). Em mês
    // passado o que sobrou do orçamento não foi gasto — não é dívida. Antes o
    // livro descontava o limite inteiro em TODO mês da cadeia (inclusive os
    // anteriores à criação do orçamento) e o saldo afundava R$ 1.600 por mês
    // (jun→nov = −R$ 9.563 na abertura de dezembro).
    if (!isCurrentOrFuture) budgetRemainingRaw = 0;
    // Fechamento chumba saldo do orçamento + transitória: o remaining do
    // resumo já caiu com a compra no cartão; somar a transitória aberta de
    // volta aqui (remaining − ajuste, ajuste é negativo na despesa) faz o
    // último dia abater os dois, sem tocar nos dias intermediários.
    if (isCurrentOrFuture && transitoryClosingAdjust !== 0) {
      budgetRemainingRaw -= transitoryClosingAdjust;
    }
    const budgetRemaining = Math.max(0, budgetRemainingRaw);
    const wishlistCapacity = Math.max(0, balancePrev - budgetRemaining);

    // 6) cascade da wishlist (P → N → D) — só do mês corrente em diante.
    let wishlistResults: WishItemResult[] = [];
    let wishlistTotal = 0;
    if (isCurrentOrFuture) {
      wishlistResults = await this.cascadeWishlistForMonth(month, ctx, wishlistCapacity);
      wishlistTotal = wishlistResults.reduce((s, r) => s + r.coveredCents, 0);
    }

    // 7) poupança mensal do mês: ENTRY MONTHLY > plano ativo (amount_cents).
    // Módulo desligado é zero direto (a faixa foi pulada no recálculo).
    const monthlySavings = ctx.savingsOn === false
      ? 0
      : ctx.monthlySavingsByMonth?.get(month)
        ?? await this.resolveMonthlySavings(month);

    // 8) fechamento ativo.
    const regimeActive = ctx.closingActive && (
      !ctx.closingSinceMonth || month >= ctx.closingSinceMonth
    );

    const hier: ClosingHierarchyOutput = applyClosingHierarchy({
      balancePrevCents: balancePrev,
      balanceEfetCents: balanceEfet,
      budgetRemainingCents: budgetRemainingRaw,
      wishlistTotalCents: wishlistTotal,
      monthlySavingsCents: monthlySavings,
      closingModeActive: regimeActive,
      isCurrentOrFuture,
    });

    const row: MonthLedgerRow = {
      month,
      // Opening_prev/efet — vem do chain (carry da iteração anterior ou
      // do dual opening na primeira passada).
      openingPrevCents: ctx.openingPrev,
      openingEfetCents: ctx.openingEfet,
      targetDate,
      balanceBeforePrevCents: balancePrev,
      balanceBeforeEfetCents: balanceEfet,
      budgetRemainingCents: budgetRemainingRaw,
      wishlistAllocatedCents: hier.wishlistAllocatedCents,
      savingsMonthlyCents: hier.savingsMonthlyCents,
      savingsClosingCents: hier.savingsClosingCents,
      closingPrevCents: hier.closingPrevCents,
      closingEfetCents: hier.closingEfetCents,
      rulesVersion: LEDGER_RULES_VERSION,
      computedAt: new Date().toISOString(),
    };
    return { row, wishlist: wishlistResults };
  }

  /**
   * Cascade da wishlist para o mês m. Usa o carryover do ledger[m-1] quando
   * houver (sinaliza o que sobrou dos meses anteriores); senão usa a falta
   * fresca `max(0, target - reserved)` (primeira passagem / sem histórico).
   *
   * v17 (c): o carry é usado SEMPRE que existir — mesmo com valor 0. Antes
   * a regra `carry != null && carry > 0` zerava o carry quando era 0, o
   * que reativava items que já tinham sido totalmente cobertos no mês
   * anterior (a falta fresca é max(0, target - reserved) e ignora o
   * trabalho do mês anterior).
   *
   * v27 (fix "fila recomeça do zero"): item SEM linha no mês anterior
   * (`carry == undefined`) significa que ele NÃO estava mais na fila — a
   * falta dele zerou em algum mês anterior e a cascade o omitiu
   * (`faltaInicio <= 0 → continue`, sem linha persistida). O fallback para
   * `fresh` ressuscitava o item com a falta inteira: ao avançar os meses a
   * fila REINICIAVA (ex.: P 900k fechando em fev/2027 voltava com 900k em
   * abr/2027), empurrando Necessário/Desejo para trás e o plano nunca
   * chegava a "done". Nos meses futuros, carry ausente = 0.
   */
  private async cascadeWishlistForMonth(
    month: Ym,
    ctx: ComputeMonthCtx,
    capacity: number
  ): Promise<WishItemResult[]> {
    const prevByItem = ctx.prevWishlistAlloc ?? new Map<string, number>();
    if (!ctx.prevWishlistAlloc) {
      const prevAlloc = await this.readWishlistAlloc(monthAdd(month, -1));
      for (const r of prevAlloc) prevByItem.set(r.itemId, r.shortageEndCents);
    }

    // Itens abertos HOJE.
    const wishOn = ctx.wishOn ?? await this.settings.getBool('wishlist_na_home');
    if (!wishOn) return [];

    const classes = ctx.wishClasses ?? await this.wishlist.listOpen(ctx.dataVersion);
    if (classes.every((c) => c.itemCount === 0)) {
      // sem itens abertos: nada a alocar.
      return [];
    }
    // Para o mês corrente: usa a falta fresca (target - reserved). Para
    // meses futuros (>current): usa o carryover (shortage_end do mês
    // anterior). v27: carry AUSENTE (item sem linha no mês anterior) = o
    // item já tinha saído da fila (falta zerou) → 0, nunca volta para a
    // falta fresca — a falta fresca só vale para o mês corrente (estado
    // real de hoje).
    // v37 — reservas datadas num mês FUTURO (feitas pelo Fluxo daquele mês)
    // só abatem a falta a partir dele: item → mês → centavos.
    const futureReserves = ctx.futureReserves ?? new Map<string, Map<string, number>>();
    const resRows = ctx.futureReserves ? [] : await this.db.getAllAsync<{
      item_id: string; amount_cents: number; occurred_on: string | null; created_at: string;
    }>(
      `SELECT r.item_id, r.amount_cents, t.occurred_on, r.created_at
         FROM wishlist_reserves r
         LEFT JOIN transactions t ON t.id = r.transaction_id`
    );
    for (const r of resRows) {
      const rm = r.occurred_on ? r.occurred_on.slice(0, 7) : monthOf(spDateOfIso(r.created_at));
      if (rm <= ctx.todayMonth) continue;
      const byMonth = futureReserves.get(r.item_id) ?? new Map<string, number>();
      byMonth.set(rm, (byMonth.get(rm) ?? 0) + r.amount_cents);
      futureReserves.set(r.item_id, byMonth);
    }
    const items: WishItemRef[] = [];
    for (const cl of classes) {
      for (const item of cl.items) {
        const target_ = item.target_cents;
        const reserved = item.reserved_cents;
        const futRes = futureReserves.get(item.id);
        let futAfterEntry = 0;
        let futThisMonth = 0;
        if (futRes) {
          for (const [rm, v] of futRes) {
            if (rm > (item.start_month && item.start_month > ctx.todayMonth ? item.start_month : ctx.todayMonth)) futAfterEntry += v;
            if (rm === month) futThisMonth += v;
          }
        }
        // fresh (mês de entrada) não conta reservas de meses POSTERIORES.
        const fresh = Math.max(0, target_ - (reserved - futAfterEntry));
        const carry = prevByItem.get(item.id);
        // v36 — item incluído num mês FUTURO só entra na fila a partir dele:
        // antes disso não concorre à sobra; no mês de entrada usa a falta
        // fresca; depois, o carry. Sem start_month = mês corrente (antigo).
        const entryMonth =
          item.start_month && item.start_month > ctx.todayMonth ? item.start_month : ctx.todayMonth;
        if (month < entryMonth) continue;
        const faltaInicio =
          month === entryMonth
            ? fresh
            : (carry != null ? Math.max(0, carry - futThisMonth) : 0);
        if (faltaInicio <= 0) continue;
        items.push({
          itemId: item.id,
          classificacao: cl.cls,
          faltaInicioCents: faltaInicio,
        });
      }
    }
    if (items.length === 0) return [];

    return cascadeWishlist(items, capacity);
  }

  /**
   * Resolve a Poupança Mensal do mês (de entries MONTHLY OU dos planos ativos).
   * Aceita entry confirmada (já existe transferência) e projected (FORECAST).
   * v19.1 — SOMA de TODOS os planos: antes era `LIMIT 1` (uma entrada/plano
   * só), o que subestimava a poupança mensal de quem tem MAIS DE UM plano
   * (ex.: 2 mensais + fechamento) e inflava a estimativa do Fechamento —
   * a sobra aparecia maior porque só 1 dos planos era abatido. Mesma regra
   * do v87 do SavingsService: entries de plano ativo (ou órfãs).
   */
  private async resolveMonthlySavings(month: Ym): Promise<number> {
    // v35 — delega ao SavingsService (respeita a data de inclusão do plano).
    return this.savings.monthlyTotalForMonth(month);
  }

  // ---------------------------------------------------- inspeção --------

  /**
   * Helper de leitura para o card de Programação de Compra (Fluxo):
   * entries do cascade do mês (ou null se mês anterior a m0 / sem dados).
   * Caso o livro esteja sujo ou incompleto, dispara o recálculo automaticamente.
   */
  async getMonthWishlistEntries(month: Ym): Promise<MonthLedgerWishRow[] | null> {
    const dirtyFrom = (await this.syncDirty()).dirtyFrom;
    const todayMonth = monthOf(todaySP());
    const m0 = await this.computeM0(todayMonth);
    if (!m0) return null;

    // Meses anteriores a m0: nada foi computado, sem rows.
    if (month < m0) return null;

    // Marca acima do mês → cascade persistido está atual: lê direto,
    // sem passar pelo resumo do livro de novo (a projeção da
    // Programação lê mês a mês e pagava um resumo por mês à toa).
    if (dirtyFrom > month) {
      return this.readWishlistAlloc(month);
    }

    // Garanta a linha do mês (e sua cascade) e devolva.
    await this.getMonthLedgerSummary(month);
    return this.readWishlistAlloc(month);
  }

  /**
   * Faixa da Programação em lote: garante a cadeia UMA vez até `end`
   * e lê linhas do livro + entries da faixa em 2 consultas. Antes a
   * projeção chamava resumo+entries por mês (medido no backup:
   * 30–60 consultas por troca de mês, mesmo sem item aberto), e cada
   * consulta atravessa a fila serial do driver no aparelho.
   */
  async getWishlistRange(
    start: Ym,
    end: Ym,
    opts?: { ledgerEnsured?: boolean }
  ): Promise<{ rows: Map<string, MonthLedgerRow>; entries: Map<string, MonthLedgerWishRow[]> }> {
    if (!opts?.ledgerEnsured) await this.getMonthLedgerSummary(end);
    const [ledgerRows, wishRows] = await Promise.all([
      this.db.getAllAsync<Record<string, string | number>>(
        'SELECT * FROM month_ledger WHERE month >= ? AND month <= ? ORDER BY month',
        [start, end]
      ),
      this.db.getAllAsync<{
        month: string;
        item_id: string;
        classificacao: 'PRIORIDADE' | 'NECESSARIO' | 'DESEJO';
        shortage_start_cents: number;
        covered_cents: number;
        shortage_end_cents: number;
      }>(
        'SELECT * FROM month_ledger_wishlist WHERE month >= ? AND month <= ? ORDER BY month',
        [start, end]
      ),
    ]);
    const rows = new Map<string, MonthLedgerRow>();
    for (const r of ledgerRows) {
      const row: MonthLedgerRow = {
        month: String(r.month),
        openingPrevCents: Number(r.opening_prev_cents),
        openingEfetCents: Number(r.opening_efet_cents),
        targetDate: String(r.target_date),
        balanceBeforePrevCents: Number(r.balance_before_prev_cents),
        balanceBeforeEfetCents: Number(r.balance_before_efet_cents),
        budgetRemainingCents: Number(r.budget_remaining_cents),
        wishlistAllocatedCents: Number(r.wishlist_allocated_cents),
        savingsMonthlyCents: Number(r.savings_monthly_cents),
        savingsClosingCents: Number(r.savings_closing_cents),
        closingPrevCents: Number(r.closing_prev_cents),
        closingEfetCents: Number(r.closing_efet_cents),
        rulesVersion: Number(r.rules_version),
        computedAt: String(r.computed_at),
      };
      rows.set(row.month, row);
      this.memCache.set(row.month, row);
    }
    const entries = new Map<string, MonthLedgerWishRow[]>();
    for (const r of wishRows) {
      const list = entries.get(r.month) ?? [];
      list.push({
        month: r.month,
        itemId: r.item_id,
        classificacao: r.classificacao,
        shortageStartCents: r.shortage_start_cents,
        coveredCents: r.covered_cents,
        shortageEndCents: r.shortage_end_cents,
      });
      entries.set(r.month, list);
    }
    return { rows, entries };
  }

  

}
