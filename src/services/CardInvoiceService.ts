/**
 * CardInvoiceService — faturas por cartão.
 *
 * REGRA DE CORTE EXATA (spec v7):
 *   "Compra até 23:59:59 do dia de corte (America/Sao_Paulo) entra na fatura ATUAL.
 *    Dia seguinte entra na PRÓXIMA."
 *
 * Pagamento parcial: status PARTIALLY_PAID enquanto devido > 0.
 * Crédito excedente: pagamento maior que o devido gera credit_from_prev_cents na fatura seguinte.
 */

import type { DbDriver } from '../db/types';
import { genId } from '../lib/id';
import {
  monthAdd, monthOf, effectiveClosingDay, dayInMonth, addDays,
  monthLabel, lastDayNumberOf, spDateOfIso, todaySP, monthRange, noonUtcIsoOf,
} from '../lib/dates';
import { InvoiceRepo, InvoiceItemRepo, InvoicePaymentRepo } from '../repos/invoices';
import { FinancialMoveRepo, InstallmentRepo, TransactionRepo } from '../repos/finance';
import type { TransactionRow } from '../repos/finance';
import type { InvoiceRow } from '../repos/invoices';
import type { CardRow } from '../repos/accounts';
import { CardRepo } from '../repos/accounts';
import { VersionedCache } from '../lib/versionedCache';

export type InvoiceStatusView = 'OPEN' | 'CLOSED' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE';

export class CardInvoiceService {
  private invoices: InvoiceRepo;
  private items: InvoiceItemRepo;
  private payments: InvoicePaymentRepo;
  private moves: FinancialMoveRepo;
  private installments: InstallmentRepo;
  private cards: CardRepo;
  private transactions: TransactionRepo;
  /** Extras invariantes da tela da fatura (limites do carrossel +
   *  cartão) por versão dos dados + dia — rodada 5: trocar de mês
   *  não relê o que não muda por mês. Qualquer gravação dá bump e
   *  invalida; sem versão (testes), sempre recalcula. */
  private screenInvariantCache = new VersionedCache<{
    minMonth: string | null;
    maxMonth: string | null;
    unlimited: boolean;
    card: CardRow | null;
  }>();

  constructor(private db: DbDriver) {
    this.invoices = new InvoiceRepo(db);
    this.items = new InvoiceItemRepo(db);
    this.payments = new InvoicePaymentRepo(db);
    this.moves = new FinancialMoveRepo(db);
    this.installments = new InstallmentRepo(db);
    this.cards = new CardRepo(db);
    this.transactions = new TransactionRepo(db);
  }

  /**
   * Mês de referência da fatura para uma data-efetiva qualquer (compra ou parcela):
   * dia <= fechamento efetivo do mês -> fatura do próprio mês; senão -> mês seguinte.
   */
  referenceMonthForDate(card: Pick<CardRow, 'closing_day'>, dateYmd: string): string {
    const ym = monthOf(dateYmd);
    const day = parseInt(dateYmd.slice(8, 10), 10);
    const closing = effectiveClosingDay(ym, card.closing_day);
    return day <= closing ? ym : monthAdd(ym, 1);
  }

  /** Datas de período de uma fatura de referência. */
  periodOf(card: Pick<CardRow, 'closing_day'>, referenceMonth: string): { periodStart: string; periodEnd: string } {
    const periodEnd = dayInMonth(referenceMonth, card.closing_day);
    const prevMonth = monthAdd(referenceMonth, -1);
    const prevClose = dayInMonth(prevMonth, card.closing_day);
    return { periodStart: addDays(prevClose, 1), periodEnd };
  }

  /** Vencimento: dia de vencimento no mês do fechamento; se cair <= fim do período, vira pro mês seguinte. */
  dueDateOf(card: Pick<CardRow, 'due_day' | 'closing_day'>, referenceMonth: string): string {
    const { periodEnd } = this.periodOf(card, referenceMonth);
    const candidate = dayInMonth(referenceMonth, card.due_day);
    return candidate <= periodEnd ? dayInMonth(monthAdd(referenceMonth, 1), card.due_day) : candidate;
  }

  /** Garante a existência da fatura (idempotente) e fecha a anterior se ainda OPEN. */
  async ensureInvoice(cardId: string, referenceMonth: string): Promise<InvoiceRow> {
    const existing = await this.invoices.getByCardAndMonth(cardId, referenceMonth);
    if (existing) return existing;
    const card = await this.cards.getById(cardId);
    if (!card) throw new Error('Cartão não encontrado');
    const { periodStart, periodEnd } = this.periodOf(card, referenceMonth);
    const invoice: InvoiceRow = {
      id: genId(),
      card_id: cardId,
      reference_month: referenceMonth,
      period_start: periodStart,
      period_end: periodEnd,
      due_date: this.dueDateOf(card, referenceMonth),
      total_cents: 0,
      paid_cents: 0,
      credit_from_prev_cents: 0,
      status: 'OPEN',
    };
    await this.invoices.insert(invoice);
    // Fecha fatura anterior que ainda esteja OPEN — v12: APENAS se ela NÃO tem
    // saldo devido. Fatura com saldo em aberto nunca é fechada automaticamente
    // (bug: a fatura seguinte fechava/quitava a anterior com saldo maior).
    const prev = await this.invoices.getByCardAndMonth(cardId, monthAdd(referenceMonth, -1));
    if (prev && (prev.status === 'OPEN' || prev.status === 'OVERDUE')) {
      const prevDue = Math.max(0, prev.total_cents - prev.credit_from_prev_cents - prev.paid_cents);
      if (prevDue <= 0) {
        await this.invoices.updateTotals(prev.id, { status: 'CLOSED' });
      }
    }
    return invoice;
  }

  /**
   * v9 — sugere o mês da fatura para uma data de compra (usado na tela Novo
   * Lançamento ao selecionar "Cartão"): dia <= fechamento -> fatura do próprio
   * mês; senão -> fatura do mês seguinte.
   */
  suggestReferenceMonth(card: Pick<CardRow, 'closing_day'>, dateYmd: string): string {
    return this.referenceMonthForDate(card, dateYmd);
  }

  /**
   * v149 — ESTORNO de um item da fatura: cria um CRÉDITO no cartão
   * (transação INCOME "Estorno de <item>") no valor do item, na fatura
   * escolhida pelo usuário. A compra original continua na fatura.
   * Se o item for uma parcela, o estorno é só daquela parcela (o valor dela).
   * Idempotente por item: external_ref_id `REFUND:TX:<id>` / `REFUND:INST:<id>`
   * — estornar o mesmo item duas vezes é recusado. O mês segue a mesma
   * janela do registerPurchase (sugerido −1 até +6) e o bloqueio de fatura
   * fechada/paga.
   */
  async registerRefund(input: {
    cardId: string;
    referenceMonth: string;
    amountCents: number;
    description: string;
    originalTransactionId?: string | null;
    originalInstallmentId?: string | null;
  }): Promise<InvoiceRow> {
    const card = await this.cards.getById(input.cardId);
    if (!card) throw new Error('Cartão não encontrado');
    if (input.amountCents <= 0) throw new Error('Valor do estorno deve ser maior que zero');
    const refundKey = input.originalTransactionId
      ? `REFUND:TX:${input.originalTransactionId}`
      : input.originalInstallmentId
        ? `REFUND:INST:${input.originalInstallmentId}`
        : null;
    if (!refundKey) throw new Error('Estorno sem item de origem');
    const today = todaySP();
    const suggested = this.referenceMonthForDate(card, today);
    const minMonth = monthAdd(suggested, -1);
    const maxMonth = monthAdd(suggested, 6);
    if (input.referenceMonth < minMonth || input.referenceMonth > maxMonth) {
      throw new Error(`Mês da fatura inválido — permitido de ${monthLabel(minMonth)} até 6 meses à frente (${monthLabel(maxMonth)}).`);
    }
    await this.assertInvoiceOpenForEntry(card, input.referenceMonth, today);
    // Fatura paga trava o item: sem estornar item dela (reabre pelo pagamento).
    await this.assertItemNotInPaidInvoice({
      transactionId: input.originalTransactionId,
      installmentId: input.originalInstallmentId,
    });
    return this.db.transactionAsync(async () => {
      const existing = await this.transactions.findByExternalRef('MANUAL', refundKey);
      if (existing) throw new Error('Este item já foi estornado.');
      // v166: parcela de plano com alguma parcela já PAGA não pode ser
      // estornada — o estorno só vale enquanto NADA do plano foi pago.
      // À vista (originalTransactionId) não passa por aqui.
      if (input.originalInstallmentId) {
        const inst = await this.installments.getById(input.originalInstallmentId);
        if (inst) {
          const paid = await this.db.getFirstAsync<{ n: number }>(
            `SELECT COUNT(*) AS n FROM installments WHERE plan_id = ? AND status = 'PAID'`,
            [inst.plan_id]
          );
          if ((paid?.n ?? 0) > 0) {
            throw new Error('Não dá para estornar: alguma parcela deste parcelamento já foi paga.');
          }
        }
      }
      const tx: TransactionRow = {
        id: genId(),
        kind: 'SIMPLE',
        type: 'INCOME',
        amount_cents: input.amountCents,
        occurred_on: today,
        occurred_at: noonUtcIsoOf(today),
        description: `Estorno de ${input.description}`,
        category_id: null,
        account_id: null,
        transfer_account_id: null,
        card_id: input.cardId,
        source_system: 'MANUAL',
        external_ref_id: refundKey,
        recurrence_rule_id: null,
        status: 'CONFIRMED',
      };
      await this.transactions.insert(tx);
      const invoice = await this.ensureInvoice(input.cardId, input.referenceMonth);
      await this.items.insert({
        id: genId(),
        invoice_id: invoice.id,
        transaction_id: tx.id,
        installment_id: null,
        amount_cents: -input.amountCents,
      });
      await this.rebuildTotals(invoice.id);
      return invoice;
    });
  }

  /**
   * v166 — parcelas com estorno BLOQUEADO: todas as parcelas dos planos do
   * cartão que já têm alguma parcela PAGA. O botão Estornar some de todas
   * as parcelas do plano (só a 1ª parcela, antes de pagar, tem o botão).
   * À vista não entra aqui.
   */
  async listRefundBlockedInstallmentIds(cardId: string): Promise<string[]> {
    const rows = await this.db.getAllAsync<{ id: string }>(
      `SELECT i2.id FROM installments i2
        WHERE i2.plan_id IN (
          SELECT DISTINCT i.plan_id FROM installments i
            JOIN installment_plans p ON p.id = i.plan_id
           WHERE p.card_id = ? AND i.status = 'PAID'
        )`,
      [cardId]
    );
    return rows.map((r) => r.id);
  }

  /**
   * v149 — chaves dos itens já estornados do cartão (`TX:<id>` / `INST:<id>`),
   * para a tela da fatura esconder o botão e marcar o item como estornado.
   */
  async listRefundedItemKeys(cardId: string): Promise<string[]> {
    const rows = await this.db.getAllAsync<{ external_ref_id: string }>(
      `SELECT external_ref_id FROM transactions
        WHERE card_id = ? AND source_system = 'MANUAL'
          AND external_ref_id LIKE 'REFUND:%' AND status != 'VOIDED'`,
      [cardId]
    );
    return rows.map((r) => r.external_ref_id.replace('REFUND:', ''));
  }

  /** Extras da tela da fatura: limites do carrossel + cartão são
   *  INVARIANTES por mês (rodada 5: guardados por versão+dia, trocar
   *  de mês não relê); estornados/bloqueados são só dos itens desta
   *  fatura e leem a cada mês frio. O cartão volta junto para a tela
   *  passar ao detalhe — antes ele era lido duas vezes por carga
   *  (aqui e no detalhe). Sem `dataVersion` (testes), nada é
   *  guardado: recalcula tudo, como antes. */
  async getInvoiceScreenExtras(cardId: string, referenceMonth: string, dataVersion?: number) {
    const [invariant, refunded, blocked] = await Promise.all([
      this.screenInvariantCache.get(
        `${cardId}|${todaySP()}`,
        dataVersion,
        () => this.loadInvoiceScreenInvariant(cardId)
      ),
      this.db.getAllAsync<{ external_ref_id: string }>(
        `SELECT t.external_ref_id
           FROM transactions t
           JOIN invoices inv ON inv.card_id = t.card_id AND inv.reference_month = ?
           JOIN invoice_items ii ON ii.invoice_id = inv.id
            AND t.external_ref_id = 'REFUND:' || CASE
                  WHEN ii.transaction_id IS NOT NULL THEN 'TX:' || ii.transaction_id
                  ELSE 'INST:' || ii.installment_id END
          WHERE t.card_id = ? AND t.source_system = 'MANUAL'
            AND t.external_ref_id LIKE 'REFUND:%' AND t.status != 'VOIDED'`,
        [referenceMonth, cardId]
      ),
      this.db.getAllAsync<{ id: string }>(
        `SELECT ii.installment_id AS id
           FROM invoice_items ii
           JOIN invoices inv ON inv.id = ii.invoice_id
           JOIN installments i ON i.id = ii.installment_id
          WHERE inv.card_id = ? AND inv.reference_month = ?
            AND EXISTS (
              SELECT 1 FROM installments paid
               WHERE paid.plan_id = i.plan_id AND paid.status = 'PAID'
            )`,
        [cardId, referenceMonth]
      ),
    ]);
    return {
      minMonth: invariant.minMonth ?? referenceMonth,
      maxMonth: invariant.unlimited ? null : (invariant.maxMonth ?? referenceMonth),
      refundedKeys: refunded.map((r) => r.external_ref_id.replace('REFUND:', '')),
      refundBlockedInstallmentIds: blocked.map((r) => r.id),
      card: invariant.card,
    };
  }

  /** Parte invariante dos extras: limites do carrossel + cartão.
   *  Não depende do mês visto — só de gravação (bump invalida) e do
   *  dia (materialização da manutenção nasce com o dia). A
   *  manutenção de um mês mais longe não muda estes limites sem
   *  bump: o teto já antecipa a última parcela/fixa pela regra, e
   *  o piso só nasce de fatura que a manutenção até o mês visto já
   *  materializou. */
  private async loadInvoiceScreenInvariant(cardId: string) {
    const [boundsRow, plans, recurrences, card] = await Promise.all([
      // Só fatura com item ou pagamento conta como mês navegável: linha
      // vazia que sobrou de exclusão não vira mês no carrossel.
      this.db.getFirstAsync<{ min_month: string | null; max_month: string | null }>(
        `SELECT MIN(reference_month) AS min_month, MAX(reference_month) AS max_month
           FROM invoices inv
          WHERE inv.card_id = ?
            AND (EXISTS (SELECT 1 FROM invoice_items ii WHERE ii.invoice_id = inv.id)
              OR EXISTS (SELECT 1 FROM invoice_payments ip WHERE ip.invoice_id = inv.id))`,
        [cardId]
      ),
      // Parcela futura ainda não materializada já é fatura daquele mês:
      // o teto alcança a última parcela do plano, sem criar linha só
      // para o carrossel poder ir até lá (a materialização continua
      // nascendo quando o mês é aberto).
      this.db.getAllAsync<{
        total_installments: number; anchor_sequence: number | null;
        anchor_invoice_month: string | null; anchor_due_date: string | null;
        step_months: number | null; step_days: number | null;
      }>(
        `SELECT total_installments, anchor_sequence, anchor_invoice_month,
                anchor_due_date, step_months, step_days
           FROM installment_plans WHERE card_id = ?`,
        [cardId]
      ),
      this.db.getAllAsync<{ end_date: string | null; invoice_month_offset: number | null }>(
        'SELECT end_date, invoice_month_offset FROM recurrence_rules WHERE card_id = ? AND is_active = 1',
        [cardId]
      ),
      this.cards.getById(cardId),
    ]);
    let maxMonth: string | null = boundsRow?.max_month ?? null;
    const raiseMax = (ym: string | null | undefined) => {
      if (ym && (!maxMonth || ym > maxMonth)) maxMonth = ym;
    };
    for (const plan of plans) {
      if (plan.anchor_sequence == null) continue;
      const remaining = plan.total_installments - plan.anchor_sequence;
      if (remaining < 0) continue;
      if (plan.step_days && plan.step_days > 0) {
        if (plan.anchor_due_date && card) {
          raiseMax(this.referenceMonthForDate(card, addDays(plan.anchor_due_date, remaining * plan.step_days)));
        }
      } else if (plan.anchor_invoice_month) {
        raiseMax(monthAdd(plan.anchor_invoice_month, remaining * Math.max(1, plan.step_months ?? 1)));
      }
    }
    // Fixa no cartão sem data de fim: todo mês futuro tem fatura,
    // então não há teto. Com fim, o teto alcança o mês do fim.
    let unlimited = false;
    for (const rule of recurrences) {
      if (!rule.end_date) unlimited = true;
      else raiseMax(monthAdd(monthOf(rule.end_date), rule.invoice_month_offset ?? 0));
    }
    return {
      minMonth: boundsRow?.min_month ?? null,
      maxMonth,
      unlimited,
      card,
    };
  }

  /**
   * v9 — BLOQUEIO DE FATURA FECHADA: não permite novo lançamento quando a
   * fatura do mês escolhido já foi PAGA e a data da compra é posterior ao dia
   * de fechamento daquele mês (o período já encerrou).
   */
  private async assertInvoiceOpenForEntry(
    card: CardRow,
    referenceMonth: string,
    dateYmd: string
  ): Promise<void> {
    const invoice = await this.invoices.getByCardAndMonth(card.id, referenceMonth);
    if (!invoice) return;
    const paidFully = invoice.status === 'PAID' || this.computeLiveStatus(invoice) === 'PAID';
    if (!paidFully) return;
    const closing = effectiveClosingDay(referenceMonth, card.closing_day);
    // "Data do lançamento maior que a data do Dia de Fechamento" — comparação de DATA real
    if (dateYmd > dayInMonth(referenceMonth, closing)) {
      throw new Error(
        `Fatura ${monthLabel(referenceMonth)} do cartão ${card.name} já está fechada (paga e após o dia de fechamento ${closing}). Escolha outra fatura.`
      );
    }
  }

  /** Garante fatura para uma compra no cartão e insere o item.
   *  v9: aceita o mês de referência escolhido pelo usuário (sugestão + até 6
   *  meses à frente) e aplica o bloqueio de fatura fechada. */
  async registerPurchase(
    cardId: string,
    transactionId: string,
    amountCents: number,
    occurredAtIso: string,
    referenceMonth?: string
  ): Promise<InvoiceRow> {
    const card = await this.cards.getById(cardId);
    if (!card) throw new Error('Cartão não encontrado');
    const spDate = spDateOfIso(occurredAtIso);
    const suggested = this.referenceMonthForDate(card, spDate);
    let reference = suggested;
    if (referenceMonth) {
      // v9: manual = da fatura anterior (corrige retroativo) até 6 meses À FRENTE
      const minMonth = monthAdd(suggested, -1);
      const maxMonth = monthAdd(suggested, 6);
      if (referenceMonth < minMonth || referenceMonth > maxMonth) {
        throw new Error(`Mês da fatura inválido — permitido de ${monthLabel(minMonth)} até 6 meses à frente (${monthLabel(maxMonth)}).`);
      }
      reference = referenceMonth;
    }
    await this.assertInvoiceOpenForEntry(card, reference, spDate);
    return this.db.transactionAsync(async () => {
      const invoice = await this.ensureInvoice(cardId, reference);
      // v12: IDEMPOTENTE por transação — a previsão da conta fixa no cartão já
      // registra o item na fatura do mês futuro; a promoção (mês chegando) NÃO
      // pode duplicar o item.
      const existing = await this.items.getByTransaction(transactionId);
      if (existing) {
        // Fatura paga trava o lançamento: alterar valor ou mover de fatura
        // só reabrindo (estornar o pagamento). Re-registro idêntico é no-op.
        if (existing.invoice_id !== invoice.id || existing.amount_cents !== amountCents) {
          await this.assertItemNotInPaidInvoice({ transactionId });
        }
        if (existing.invoice_id !== invoice.id) {
          await this.items.deleteById(existing.id);
          await this.rebuildTotals(existing.invoice_id);
          await this.items.insert({
            id: genId(),
            invoice_id: invoice.id,
            transaction_id: transactionId,
            installment_id: null,
            amount_cents: amountCents,
          });
          await this.rebuildTotals(invoice.id);
        } else {
          if (existing.amount_cents !== amountCents) {
            await this.items.updateAmountByTransaction(transactionId, amountCents);
          }
          await this.rebuildTotals(invoice.id);
        }
        return invoice;
      }
      await this.items.insert({
        id: genId(),
        invoice_id: invoice.id,
        transaction_id: transactionId,
        installment_id: null,
        amount_cents: amountCents,
      });
      await this.rebuildTotals(invoice.id);
      return invoice;
    });
  }

  /** Garante fatura para uma parcela (por vencimento) e insere o item. */
  async registerInstallment(
    cardId: string,
    installmentId: string,
    amountCents: number,
    dueDate: string,
    /** v26: "mês da fatura" escolhido pelo usuário (sobrepõe a regra de corte). */
    referenceMonthOverride?: string
  ): Promise<InvoiceRow> {
    const card = await this.cards.getById(cardId);
    if (!card) throw new Error('Cartão não encontrado');
    const referenceMonth = referenceMonthOverride ?? this.referenceMonthForDate(card, dueDate);
    return this.db.transactionAsync(async () => {
      const invoice = await this.ensureInvoice(cardId, referenceMonth);
      await this.installments.setInvoiceId(installmentId, invoice.id);
      await this.items.insert({
        id: genId(),
        invoice_id: invoice.id,
        transaction_id: null,
        installment_id: installmentId,
        amount_cents: amountCents,
      });
      await this.rebuildTotals(invoice.id);
      return invoice;
    });
  }

  /**
   * Reavalia o item de fatura de uma parcela editada e recalcula os totais (v7.0.5).
   * Faturas de meses JÁ PAGOS nunca passam por aqui (só parcelas PENDING são editadas).
   */
  async updateInstallmentAmount(installmentId: string, amountCents: number): Promise<void> {
    const item = await this.items.getByInstallment(installmentId);
    if (!item) return;
    await this.items.updateAmountByInstallment(installmentId, amountCents);
    await this.rebuildTotals(item.invoice_id);
  }

  /** total = SOMA dos itens (agregado derivado); status derivado do devido.
   *  v87 (BUG MÉDIA): fatura SEM ITENS (tudo removido por edição/exclusão) tinha
   *  total 0 → due 0 → virava "PAID" (como se o usuário tivesse pago uma
   *  fatura que nunca teve nada). Agora, sem itens e sem pagamento, o status
   *  é preservado (OPEN/CLOSED). */
  async rebuildTotals(invoiceId: string): Promise<void> {
    const invoice = await this.invoices.getById(invoiceId);
    if (!invoice) return;
    const total = await this.items.sumByInvoice(invoiceId);
    const due = total - invoice.credit_from_prev_cents - invoice.paid_cents;
    let status: InvoiceRow['status'] = invoice.status;
    if (total <= 0 && invoice.paid_cents <= 0) {
      status = invoice.status === 'CLOSED' ? 'CLOSED' : 'OPEN';
    } else if (due <= 0) status = 'PAID';
    else if (invoice.paid_cents > 0) status = 'PARTIALLY_PAID';
    else if (invoice.status === 'PAID' || invoice.status === 'PARTIALLY_PAID') status = 'OPEN';
    await this.invoices.updateTotals(invoiceId, { total_cents: total, status });
  }

  /**
   * v86 (DESEMPENHO): recalcula VÁRIAS faturas com 2 leituras no total
   * (antes: 3 por fatura dentro de um laço) e atualiza tudo em UMA transação.
   * Mesma regra de status do rebuildTotals individual.
   */
  async rebuildTotalsMany(invoiceIds: string[]): Promise<void> {
    const ids = Array.from(new Set(invoiceIds));
    if (ids.length === 0) return;
    const invoices = await this.invoices.getByIds(ids);
    if (invoices.length === 0) return;
    const sums = await this.items.sumByInvoices(invoices.map((i) => i.id));
    const totalById = new Map(sums.map((s) => [s.invoice_id, s.total]));
    await this.db.transactionAsync(async () => {
      for (const invoice of invoices) {
        const total = totalById.get(invoice.id) ?? 0;
        const due = total - invoice.credit_from_prev_cents - invoice.paid_cents;
        let status: InvoiceRow['status'] = invoice.status;
        // v87: fatura vazia (sem itens) não vira "PAID" — igual ao rebuildTotals
        if (total <= 0 && invoice.paid_cents <= 0) {
          status = invoice.status === 'CLOSED' ? 'CLOSED' : 'OPEN';
        } else if (due <= 0) status = 'PAID';
        else if (invoice.paid_cents > 0) status = 'PARTIALLY_PAID';
        else if (invoice.status === 'PAID' || invoice.status === 'PARTIALLY_PAID') status = 'OPEN';
        await this.invoices.updateTotals(invoice.id, { total_cents: total, status });
      }
    });
  }

  /** Devido atual = total - crédito anterior - pago. */
  async getDueCents(invoiceId: string): Promise<number> {
    const inv = await this.invoices.getById(invoiceId);
    if (!inv) return 0;
    return Math.max(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents);
  }

  /**
   * Status "ao vivo", derivado da data real (nunca só do status gravado):
   * até o fechamento (period_end, inclusive) = Aberta; depois do fechamento
   * e antes da quitação = Fechada (Vencida se já passou do vencimento);
   * pagamento parcial = Pagamento parcial; quitada = Paga.
   * Fatura vazia (sem itens e sem pagamento) não é "Paga": segue Aberta/Fechada.
   */
  computeLiveStatus(invoice: InvoiceRow, today: string = todaySP()): InvoiceStatusView {
    const due = invoice.total_cents - invoice.credit_from_prev_cents - invoice.paid_cents;
    if (due <= 0 && (invoice.total_cents > 0 || invoice.paid_cents > 0)) return 'PAID';
    if (invoice.paid_cents > 0 && due > 0) return 'PARTIALLY_PAID';
    if (invoice.period_end && today > invoice.period_end) {
      return invoice.due_date && invoice.due_date < today ? 'OVERDUE' : 'CLOSED';
    }
    if (invoice.status === 'CLOSED') return 'CLOSED';
    if (invoice.due_date && invoice.due_date < today) return 'OVERDUE';
    return 'OPEN';
  }

  /**
   * Fatura paga trava os lançamentos (desenho aprovado 2026-12-15):
   * pagou, reconheceu débitos e créditos — item não altera, exclui nem
   * estorna. Ajuste posterior vai na próxima fatura, ou reabre
   * estornando o pagamento. Parcial continua editável.
   */
  async assertItemNotInPaidInvoice(item: {
    transactionId?: string | null;
    installmentId?: string | null;
  }): Promise<void> {
    const row = item.transactionId
      ? await this.db.getFirstAsync<{ invoice_id: string }>(
          'SELECT invoice_id FROM invoice_items WHERE transaction_id = ? LIMIT 1',
          [item.transactionId]
        )
      : item.installmentId
        ? await this.db.getFirstAsync<{ invoice_id: string }>(
            'SELECT invoice_id FROM invoice_items WHERE installment_id = ? LIMIT 1',
            [item.installmentId]
          )
        : null;
    if (!row) return;
    const invoice = await this.invoices.getById(row.invoice_id);
    if (invoice && this.computeLiveStatus(invoice) === 'PAID') {
      throw new Error(
        `Fatura ${monthLabel(invoice.reference_month)} já está paga e os lançamentos estão travados. Estorne o pagamento para reabrir.`
      );
    }
  }

  /**
   * Pagamento (parcial ou total) a partir de uma conta.
   * v12 — REGRA: o valor pago ABATE DIRETAMENTE o total DESTA fatura
   * (proporcional ao devido) e NUNCA toca a fatura seguinte — não existe mais
   * crédito excedente que quitasse/fechasse indevidamente a próxima fatura.
   * v16 (bug 4) — PAGAMENTO ADICIONAL: valor MAIOR que o saldo devido (ou
   * pagamento em fatura já quitada) deixou de ser recusado. Vale a regra
   * padrão de cartão pela DATA DE CORTE (fechamento):
   *  · a parte que cabe no devido desta fatura abate esta fatura;
   *  · o EXCEDENTE vai para a FATURA EM ABERTO na data do pagamento
   *    (referenceMonthForDate pela data de corte), onde já abate o que existe
   *    e passa a abater também lançamentos futuros do ciclo (pré-pagamento).
   * Cada parte vira um registro de pagamento próprio (com o seu débito na
   * conta), então o estorno (deletePayment) continua funcionando por parte.
   */
  async payInvoice(input: {
    invoiceId: string;
    fromAccountId: string;
    amountCents: number;
    paidOn?: string;
    method?: string;
  }): Promise<{ paymentId: string; appliedCents: number; surplusCents: number; routedInvoiceId: string | null; routedMonth: string | null }> {
    if (input.amountCents <= 0) throw new Error('Valor de pagamento deve ser maior que zero');
    const invoice = await this.invoices.getById(input.invoiceId);
    if (!invoice) throw new Error('Fatura não encontrada');
    const paidOn = input.paidOn ?? todaySP();

    return this.db.transactionAsync(async () => {
      // v12: relê a fatura DENTRO da transação e recalcula o total dos itens
      // (fonte da verdade) — evita quitação por leitura obsoleta
      const fresh = await this.invoices.getById(invoice.id);
      if (!fresh) throw new Error('Fatura não encontrada');
      const total = await this.items.sumByInvoice(fresh.id);
      const dueBefore = Math.max(0, total - fresh.credit_from_prev_cents - fresh.paid_cents);
      const card = await this.cards.getById(fresh.card_id);
      if (!card) throw new Error('Cartão não encontrado');

      // v16: fatura EM ABERTO pela data de corte (regra padrão do cartão)
      const openMonth = this.referenceMonthForDate(card, paidOn);

      // v52-22 (v63.1): IDEMPOTÊNCIA — fatura já QUITADA não aceita novo pagamento
      // na mesma fatura (não debita 2x). Pagar a fatura EM ABERTO com excedente
      // (pré-pagar o ciclo) continua valendo enquanto houver devido.
      // v91 (BUG v52-22): data relativa (paidOn) — o teste usa paidOn FIXO em
      // dia ANTERIOR ao fechamento (ex.: 2026-10-12 antes do close 15) para a
      // guarda disparar sem depender do calendário de hoje.
      if (dueBefore <= 0 && openMonth === fresh.reference_month && fresh.status === 'PAID') {
        throw new Error('Fatura já está paga — nada a pagar');
      }

      // Fatura vista É a fatura em aberto: tudo fica aqui — mesmo com valor
      // maior que o devido (o excedente pré-paga o ciclo e abate o que vier).
      if (openMonth === fresh.reference_month) {
        const paymentId = genId();
        await this.payments.insert({
          id: paymentId,
          invoice_id: fresh.id,
          from_account_id: input.fromAccountId,
          amount_cents: input.amountCents,
          paid_on: paidOn,
          method: input.method ?? null,
          status: 'CONFIRMED',
        });
        await this.moves.insert({
          id: genId(),
          transaction_id: null,
          installment_id: null,
          invoice_payment_id: paymentId,
          account_id: input.fromAccountId,
          direction: 'DEBIT',
          amount_cents: input.amountCents,
          effective_date: paidOn,
          status: 'CONFIRMED',
        });
        const newPaid = fresh.paid_cents + input.amountCents;
        const dueAfter = total - fresh.credit_from_prev_cents - newPaid;
        const status: InvoiceRow['status'] = dueAfter <= 0 ? 'PAID' : 'PARTIALLY_PAID';
        await this.invoices.updateTotals(fresh.id, { total_cents: total, paid_cents: newPaid, status });
        if (dueAfter <= 0) {
          await this.installments.markPaidByInvoice(fresh.id);
        }
        return { paymentId, appliedCents: input.amountCents, surplusCents: 0, routedInvoiceId: null, routedMonth: null };
      }

      // v16 (bug 4): fatura vista ≠ fatura em aberto pela data de corte —
      // reparte: o que cabe no devido aqui; o EXCEDENTE vai para a fatura
      // EM ABERTO (abate o devido dela e o que vier no ciclo).
      const applied = Math.min(input.amountCents, dueBefore);
      const surplus = input.amountCents - applied;

      let paymentId: string | null = null;
      if (applied > 0) {
        paymentId = genId();
        await this.payments.insert({
          id: paymentId,
          invoice_id: fresh.id,
          from_account_id: input.fromAccountId,
          amount_cents: applied,
          paid_on: paidOn,
          method: input.method ?? null,
          status: 'CONFIRMED',
        });
        await this.moves.insert({
          id: genId(),
          transaction_id: null,
          installment_id: null,
          invoice_payment_id: paymentId,
          account_id: input.fromAccountId,
          direction: 'DEBIT',
          amount_cents: applied,
          effective_date: paidOn,
          status: 'CONFIRMED',
        });
        const newPaid = fresh.paid_cents + applied;
        const dueAfter = total - fresh.credit_from_prev_cents - newPaid;
        const status: InvoiceRow['status'] = dueAfter <= 0 ? 'PAID' : 'PARTIALLY_PAID';
        await this.invoices.updateTotals(fresh.id, { total_cents: total, paid_cents: newPaid, status });
        if (dueAfter <= 0) {
          await this.installments.markPaidByInvoice(fresh.id);
        }
      }

      let routedInvoiceId: string | null = null;
      if (surplus > 0) {
        const target = await this.ensureInvoice(fresh.card_id, openMonth);
        const targetFresh = await this.invoices.getById(target.id);
        if (!targetFresh) throw new Error('Fatura em aberto não encontrada');
        const targetTotal = await this.items.sumByInvoice(target.id);
        const routedPaymentId = genId();
        await this.payments.insert({
          id: routedPaymentId,
          invoice_id: target.id,
          from_account_id: input.fromAccountId,
          amount_cents: surplus,
          paid_on: paidOn,
          method: input.method ?? null,
          status: 'CONFIRMED',
        });
        await this.moves.insert({
          id: genId(),
          transaction_id: null,
          installment_id: null,
          invoice_payment_id: routedPaymentId,
          account_id: input.fromAccountId,
          direction: 'DEBIT',
          amount_cents: surplus,
          effective_date: paidOn,
          status: 'CONFIRMED',
        });
        const targetPaid = targetFresh.paid_cents + surplus;
        const targetDue = targetTotal - targetFresh.credit_from_prev_cents - targetPaid;
        await this.invoices.updateTotals(target.id, {
          total_cents: targetTotal,
          paid_cents: targetPaid,
          status: targetDue <= 0 ? 'PAID' : 'PARTIALLY_PAID',
        });
        if (targetDue <= 0) {
          await this.installments.markPaidByInvoice(target.id);
        }
        routedInvoiceId = target.id;
      }

      if (!paymentId && routedInvoiceId) {
        // Tudo foi para a fatura em aberto (a vista já estava quitada):
        // o "pagamento" principal é o registro roteado.
        const routedPayments = await this.payments.getByInvoice(routedInvoiceId);
        const last = routedPayments[routedPayments.length - 1];
        paymentId = last?.id ?? genId();
      }
      return { paymentId: paymentId ?? genId(), appliedCents: applied, surplusCents: surplus, routedInvoiceId, routedMonth: surplus > 0 ? openMonth : null };
    });
  }

  /**
   * v10 — EXCLUSÃO/ESTORNO de um pagamento registrado (long-press de 3 s na
   * tela da fatura). O pagamento sai DEFINITIVAMENTE do banco (exclusão
   * física) e todo o movimento vinculado é estornado:
   *  - O débito na conta de pagamento é APAGADO (saldo da conta volta);
   *  - O total pago da fatura é recalculado — o status volta a
   *    OPEN/PARTIALLY_PAID quando a fatura deixa de estar quitada;
   *  - Parcelas marcadas PAID pela quitação voltam a PENDING;
   *  - Crédito excedente que ESTE pagamento tenha gerado na fatura seguinte
   *    é revertido.
   */
  async deletePayment(paymentId: string): Promise<void> {
    await this.db.transactionAsync(async () => {
      const payment = await this.payments.getById(paymentId);
      if (!payment) throw new Error('Pagamento não encontrado');
      const invoice = await this.invoices.getById(payment.invoice_id);
      if (!invoice) throw new Error('Fatura não encontrada');

      // 1. Estorna o movimento da conta (exclusão física)
      await this.moves.deleteByInvoicePayment(paymentId);

      // 2. Reverte crédito excedente gerado por ESTE pagamento na fatura seguinte
      //    (v12 não gera mais excedente — bloco mantido para dados antigos)
      const paidBefore = invoice.paid_cents - payment.amount_cents;
      const dueBefore = invoice.total_cents - invoice.credit_from_prev_cents - paidBefore;
      const surplus = payment.amount_cents - dueBefore;
      if (surplus > 0) {
        const next = await this.invoices.getByCardAndMonth(invoice.card_id, monthAdd(invoice.reference_month, 1));
        if (next) {
          await this.invoices.updateTotals(next.id, {
            credit_from_prev_cents: Math.max(0, next.credit_from_prev_cents - surplus),
          });
          await this.rebuildTotals(next.id);
        }
      }

      // 3. Apaga o pagamento e recalcula pago/status da fatura com LEITURA FRESCA
      //    (v12: totais relidos — o estorno reverte saldos e status de verdade)
      await this.payments.deleteById(paymentId);
      const remaining = await this.payments.sumConfirmedByInvoice(invoice.id);
      const fresh = await this.invoices.getById(invoice.id);
      const total = fresh ? await this.items.sumByInvoice(invoice.id) : invoice.total_cents;
      const credit = fresh?.credit_from_prev_cents ?? invoice.credit_from_prev_cents;
      await this.invoices.updateTotals(invoice.id, { paid_cents: remaining, total_cents: total });
      const dueAfter = Math.max(0, total - credit - remaining);
      if (dueAfter > 0) {
        // Deixou de estar quitada: parcelas marcadas PAID pela quitação voltam a PENDING
        await this.installments.unmarkPaidByInvoice(invoice.id);
      }
      await this.rebuildTotals(invoice.id);
    });
  }

  /** Detalhe completo da fatura (tela de fatura). `knownCard`
   *  presente (mesmo null) = cartão já lido nesta carga (extras
   *  invariantes da rodada 5): não lê de novo. */
  async getInvoiceDetail(
    invoiceId: string,
    knownInvoice?: InvoiceRow,
    opts?: { knownCard?: CardRow | null }
  ) {
    const invoice = knownInvoice ?? await this.invoices.getById(invoiceId);
    if (!invoice) return null;
    const [items, payments, card] = await Promise.all([
      this.items.getByInvoice(invoiceId),
      this.payments.getByInvoice(invoiceId),
      opts && 'knownCard' in opts
        ? Promise.resolve(opts.knownCard ?? null)
        : this.cards.getById(invoice.card_id),
    ]);
    const due = Math.max(0, invoice.total_cents - invoice.credit_from_prev_cents - invoice.paid_cents);
    return {
      invoice,
      liveStatus: this.computeLiveStatus(invoice),
      card,
      items,
      payments,
      dueCents: due,
      referenceLabel: monthLabel(invoice.reference_month),
    };
  }

  /** Detalhe por (cartão, mês de referência) — helper para a tela de fatura. */
  async getInvoiceDetailByCardMonth(
    cardId: string,
    referenceMonth: string,
    opts?: { knownCard?: CardRow | null }
  ) {
    const invoice = await this.invoices.getByCardAndMonth(cardId, referenceMonth);
    if (!invoice) return null;
    return this.getInvoiceDetail(invoice.id, invoice, opts);
  }

  /** Resumo leve para Registrar Pagamento: só a fatura, sem itens/pagamentos. */
  async getInvoiceSummaryByCardMonth(cardId: string, referenceMonth: string) {
    const invoice = await this.invoices.getByCardAndMonth(cardId, referenceMonth);
    if (!invoice) return null;
    return {
      invoice,
      liveStatus: this.computeLiveStatus(invoice),
      dueCents: Math.max(0, invoice.total_cents - invoice.credit_from_prev_cents - invoice.paid_cents),
    };
  }

  /** Próxima fatura em aberto de TODOS os cartões numa consulta só
   *  (lista de cartões: antes 1 consulta por cartão, relendo todas as
   *  faturas de cada um em sequência). Mesma regra do getNextOpenInvoice. */
  async listNextOpenInvoiceByCard() {
    const rows = await this.db.getAllAsync<InvoiceRow>(
      `SELECT * FROM invoices
        WHERE total_cents - credit_from_prev_cents - paid_cents > 0
        ORDER BY card_id, reference_month`
    );
    const byCard = new Map<string, { invoice: InvoiceRow; liveStatus: InvoiceStatusView; dueCents: number }>();
    for (const inv of rows) {
      if (byCard.has(inv.card_id)) continue;
      const liveStatus = this.computeLiveStatus(inv);
      if (liveStatus === 'PAID') continue;
      byCard.set(inv.card_id, {
        invoice: inv,
        liveStatus,
        dueCents: Math.max(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents),
      });
    }
    return byCard;
  }

  /** Mês da fatura de um lançamento no cartão (edição do lançamento). */
  async getReferenceMonthByTransaction(transactionId: string): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ reference_month: string }>(
      `SELECT i.reference_month FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
        WHERE ii.transaction_id = ?`,
      [transactionId]
    );
    return row?.reference_month ?? null;
  }

  /** Lista faturas de um cartão com status ao vivo. */
  async listInvoicesByCard(cardId: string) {
    const rows = await this.invoices.listByCard(cardId);
    return rows.map((inv) => ({
      invoice: inv,
      liveStatus: this.computeLiveStatus(inv),
      dueCents: Math.max(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents),
    }));
  }

  /**
   * Limite utilizado do cartão, numa consulta só: devido de TODAS as
   * faturas em aberto + parcelas futuras do parcelamento que ainda não
   * nasceram (só a regra está guardada — sem elas o disponível inflava).
   * Parcela já nascida entra pela fatura dela; cancelada existe como
   * linha e fica fora pelo NOT EXISTS. Receita parcelada abate.
   */
  async getCardLimitUsedCents(cardId: string): Promise<number> {
    const row = await this.db.getFirstAsync<{ used_cents: number }>(
      `WITH RECURSIVE seq(plan_id, seq, total, anchor_amount, last_amount, sign) AS (
         SELECT p.id, p.anchor_sequence, p.total_installments,
                COALESCE(p.anchor_amount_cents, p.fixed_amount_cents, 0),
                p.last_amount_cents,
                CASE WHEN t.type = 'INCOME' THEN -1 ELSE 1 END
           FROM installment_plans p
           LEFT JOIN transactions t ON t.id = p.original_transaction_id
          WHERE p.card_id = ?
            AND p.anchor_sequence IS NOT NULL
            AND p.anchor_sequence <= p.total_installments
         UNION ALL
         SELECT plan_id, seq + 1, total, anchor_amount, last_amount, sign
           FROM seq WHERE seq < total
       )
       SELECT
         (SELECT COALESCE(SUM(MAX(0, total_cents - credit_from_prev_cents - paid_cents)), 0)
            FROM invoices WHERE card_id = ?)
         + COALESCE((
             SELECT SUM(sign * CASE
                      WHEN seq = total AND last_amount IS NOT NULL THEN last_amount
                      ELSE anchor_amount END)
               FROM seq
              WHERE NOT EXISTS (
                SELECT 1 FROM installments i
                 WHERE i.plan_id = seq.plan_id AND i.sequence_number = seq.seq)
           ), 0) AS used_cents`,
      [cardId, cardId]
    );
    return row?.used_cents ?? 0;
  }

  /**
   * Limite utilizado NA FATURA VISTA (print aprovado por Tiago em
   * 2026-12-23), numa consulta só:
   *  - fatura em aberto (Aberta/Fechada/Parcial/Vencida): o utilizado
   *    DE HOJE — devido de todas as faturas em aberto + parcelas que
   *    ainda não nasceram. Compra parcelada consome o limite inteiro
   *    já na compra, então fevereiro e março mostram o mesmo consumo.
   *  - fatura QUITADA: o utilizado DA ÉPOCA do fechamento dela (cinza
   *    na tela — já foi, saldo restabelecido): totais das faturas até
   *    ela, menos pagamentos feitos até o fechamento, mais o que já
   *    estava comprometido para o futuro naquela data (parcelas
   *    nascidas em faturas seguintes + parcelas ainda não nascidas de
   *    compras feitas até lá). Pagamento depois do fechamento não
   *    apaga o retrato da época; pagar libera o limite daí em diante,
   *    parcela a parcela nas faturas seguintes.
   */
  async getInvoiceLimitUsedCents(
    cardId: string,
    referenceMonth: string
  ): Promise<{ usedCents: number; settled: boolean }> {
    const row = await this.db.getFirstAsync<{ used_cents: number; settled: number }>(
      `WITH RECURSIVE
       params(card_id, month, today) AS (SELECT ?, ?, ?),
       viewed AS (
         SELECT i.*,
                CASE WHEN i.total_cents - i.credit_from_prev_cents - i.paid_cents <= 0
                          AND (i.total_cents > 0 OR i.paid_cents > 0)
                     THEN 1 ELSE 0 END AS settled,
                CASE WHEN i.period_end IS NOT NULL AND i.period_end < p.today
                     THEN i.period_end ELSE p.today END AS as_of
           FROM invoices i, params p
          WHERE i.card_id = p.card_id AND i.reference_month = p.month
       ),
       seq(plan_id, seq, total, anchor_amount, last_amount, sign, started_on) AS (
         SELECT p.id, p.anchor_sequence, p.total_installments,
                COALESCE(p.anchor_amount_cents, p.fixed_amount_cents, 0),
                p.last_amount_cents,
                CASE WHEN t.type = 'INCOME' THEN -1 ELSE 1 END,
                COALESCE(t.occurred_on, p.first_due_date)
           FROM installment_plans p
           LEFT JOIN transactions t ON t.id = p.original_transaction_id
           CROSS JOIN params
          WHERE p.card_id = params.card_id
            AND p.anchor_sequence IS NOT NULL
            AND p.anchor_sequence <= p.total_installments
         UNION ALL
         SELECT plan_id, seq + 1, total, anchor_amount, last_amount, sign, started_on
           FROM seq WHERE seq < total
       ),
       unborn AS (
         SELECT COALESCE(SUM(sign * CASE
                  WHEN seq = total AND last_amount IS NOT NULL THEN last_amount
                  ELSE anchor_amount END), 0) AS all_cents,
                COALESCE(SUM(CASE WHEN started_on <= (SELECT as_of FROM viewed)
                  THEN sign * CASE
                    WHEN seq = total AND last_amount IS NOT NULL THEN last_amount
                    ELSE anchor_amount END ELSE 0 END), 0) AS then_cents
           FROM seq
          WHERE NOT EXISTS (
            SELECT 1 FROM installments i
             WHERE i.plan_id = seq.plan_id AND i.sequence_number = seq.seq)
       )
       SELECT
         COALESCE((SELECT settled FROM viewed), 0) AS settled,
         CASE WHEN COALESCE((SELECT settled FROM viewed), 0) = 1 THEN
           -- Retrato do fechamento: faturas até a vista, sem os
           -- pagamentos posteriores a ele, + compromisso futuro da época.
           (SELECT COALESCE(SUM(i.total_cents), 0)
              FROM invoices i, params p
             WHERE i.card_id = p.card_id AND i.reference_month <= p.month)
           - (SELECT COALESCE(SUM(pay.amount_cents), 0)
                FROM invoice_payments pay
                JOIN invoices i ON i.id = pay.invoice_id, params p
               WHERE i.card_id = p.card_id AND pay.status = 'CONFIRMED'
                 AND (pay.paid_on IS NULL
                      OR pay.paid_on <= (SELECT as_of FROM viewed)))
           + (SELECT COALESCE(SUM(ii.amount_cents), 0)
                FROM invoice_items ii
                JOIN invoices i ON i.id = ii.invoice_id
                LEFT JOIN installments inst ON inst.id = ii.installment_id
                LEFT JOIN installment_plans plan ON plan.id = inst.plan_id
                LEFT JOIN transactions orig ON orig.id = plan.original_transaction_id
                LEFT JOIN transactions tx ON tx.id = ii.transaction_id, params p
               WHERE i.card_id = p.card_id AND i.reference_month > p.month
                 AND CASE WHEN ii.installment_id IS NOT NULL
                          THEN inst.status <> 'CANCELED'
                               AND COALESCE(orig.occurred_on, plan.first_due_date)
                                     <= (SELECT as_of FROM viewed)
                          ELSE tx.occurred_on <= (SELECT as_of FROM viewed) END)
           + (SELECT then_cents FROM unborn)
         ELSE
           -- Hoje: devido de tudo em aberto + parcelas não nascidas.
           (SELECT COALESCE(SUM(MAX(0, i.total_cents - i.credit_from_prev_cents - i.paid_cents)), 0)
              FROM invoices i, params p WHERE i.card_id = p.card_id)
           + (SELECT all_cents FROM unborn)
         END AS used_cents`,
      [cardId, referenceMonth, todaySP()]
    );
    return { usedCents: row?.used_cents ?? 0, settled: row?.settled === 1 };
  }

  /**
   * v67 (BUG 6) — A PRÓXIMA FATURA EM ABERTO do cartão (o saldo do topo):
   * entre as faturas NÃO quitadas com devido > 0 (Aberta / Fechada /
   * Pagamento parcial / Vencida), é a de
   * MÊS DE REFERÊNCIA MAIS ANTIGO — a próxima a vencer, não a mais nova.
   * Sem fatura em aberto (todas quitadas / nenhuma) → null, e a tela mostra
   * R$ 0,00 · "Sem fatura em aberto". Cada cartão tem a sua.
   */
  async getNextOpenInvoice(cardId: string): Promise<{
    invoice: InvoiceRow;
    liveStatus: InvoiceStatusView;
    dueCents: number;
  } | null> {
    const rows = await this.invoices.listByCard(cardId);
    const open = rows
      .map((inv) => ({
        invoice: inv,
        liveStatus: this.computeLiveStatus(inv),
        dueCents: Math.max(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents),
      }))
      .filter((r) => r.dueCents > 0 && r.liveStatus !== 'PAID')
      .sort((a, b) => (a.invoice.reference_month < b.invoice.reference_month ? -1 : 1));
    return open[0] ?? null;
  }

  /** Faturas em aberto (alertas da tela Início — separadas do saldo). */
  async listOpenInvoices() {
    const rows = await this.invoices.listOpen();
    return rows.map((inv) => ({
      invoice: inv,
      liveStatus: this.computeLiveStatus(inv),
      dueCents: Math.max(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents),
    }));
  }

  /**
   * v9 — FATURAS COM VENCIMENTO NO MÊS (aglutinação no Fluxo):
   * cada fatura aparece UMA VEZ na data de vencimento, com o valor devido
   * (total − antecipados: pagamentos e créditos já lançados) e a lista de
   * lançamentos individuais para o expansor (seta).
   */
  async listInvoicesDueInMonth(month: string): Promise<Array<{
    invoice: InvoiceRow;
    cardId: string;
    cardName: string;
    dueDate: string;
    /** Data do card no Fluxo: quitação (100%) carimba o dia do pagamento;
     *  aberta/parcial fica no vencimento. */
    displayDate: string;
    paidOn: string | null;
    paidCents: number;
    totalCents: number;
    dueCents: number;
    liveStatus: InvoiceStatusView;
    items: Array<{
      description: string;
      date: string | null;
      amountCents: number;
      sequenceNumber: number | null;
      totalInstallments: number | null;
      /** v16 (bug 3): origem do item — RECURRENCE ganha a bolinha de CONTA FIXA
       *  no expansor da fatura no Fluxo (mesma iconografia da tela da fatura). */
      sourceSystem: string | null;
    }>;
  }>> {
    // v86 (DESEMPENHO): faixa indexável no lugar de LIKE 'YYYY-MM%'.
    const dueRange = monthRange(month);
    // Fatura quitada sai do vencimento e aparece no dia da quitação
    // (último pagamento); aberta/parcial continua no vencimento.
    const rows = await this.db.getAllAsync<InvoiceRow & { card_name: string; last_paid_on: string | null }>(
      `SELECT inv.*, c.name AS card_name, pay.last_paid_on
         FROM invoices inv
         JOIN cards c ON c.id = inv.card_id
         LEFT JOIN (
           SELECT invoice_id, MAX(paid_on) AS last_paid_on
             FROM invoice_payments WHERE status = 'CONFIRMED' GROUP BY invoice_id
         ) pay ON pay.invoice_id = inv.id
        WHERE c.archived_at IS NULL AND (
          (MAX(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) > 0
            AND inv.due_date >= ? AND inv.due_date < ?)
          OR (MAX(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) = 0
            AND inv.paid_cents > 0 AND pay.last_paid_on >= ? AND pay.last_paid_on < ?)
          OR (MAX(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) = 0
            AND inv.paid_cents = 0 AND inv.due_date >= ? AND inv.due_date < ?)
        )
        ORDER BY inv.due_date`,
      [dueRange.start, dueRange.end, dueRange.start, dueRange.end, dueRange.start, dueRange.end]
    );
    // v86 (DESEMPENHO): itens de todas as faturas do mês em UMA consulta
    // (antes: uma consulta por fatura dentro do laço).
    const allItems = await this.items.getByInvoiceIds(rows.map((r) => r.id));
    const itemsByInvoice = new Map<string, typeof allItems>();
    for (const it of allItems) {
      const list = itemsByInvoice.get(it.invoice_id);
      if (list) list.push(it);
      else itemsByInvoice.set(it.invoice_id, [it]);
    }
    const out = [];
    for (const inv of rows) {
      const rawItems = itemsByInvoice.get(inv.id) ?? [];
      const dueCents = Math.max(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents);
      const quitada = dueCents === 0 && inv.paid_cents > 0 && !!inv.last_paid_on;
      out.push({
        invoice: inv,
        cardId: inv.card_id,
        cardName: inv.card_name,
        dueDate: inv.due_date ?? dayInMonth(inv.reference_month, 1),
        displayDate: quitada ? inv.last_paid_on! : (inv.due_date ?? dayInMonth(inv.reference_month, 1)),
        paidOn: quitada ? inv.last_paid_on : null,
        paidCents: inv.paid_cents,
        totalCents: inv.total_cents,
        dueCents,
        liveStatus: this.computeLiveStatus(inv),
        items: rawItems.map((it) => ({
          description: it.description ?? (it.sequence_number != null ? 'Parcela' : 'Lançamento no cartão'),
          date: it.occurred_on,
          amountCents: it.amount_cents,
          sequenceNumber: it.sequence_number,
          totalInstallments: it.total_installments,
          sourceSystem: it.source_system ?? null,
        })),
      });
    }
    return out;
  }

  /**
   * v9 — CARTÕES COM A FATURA DO MÊS VIGENTE (seção "Cartões" da tela Início):
   * lista os cartões ativos com o valor a pagar da fatura cujo mês de
   * referência é o mês atual (ou aviso de fatura inexistente).
   */
  async listCardsWithCurrentInvoice(): Promise<Array<{
    cardId: string;
    cardName: string;
    bankCode: string | null;
    lastFour: string | null;
    closingDay: number;
    dueDay: number;
    hasInvoice: boolean;
    dueCents: number;
    totalCents: number;
    paidCents: number;
    dueDate: string | null;
    liveStatus: InvoiceStatusView | null;
    referenceMonth: string;
  }>> {
    const cards = await this.db.getAllAsync<CardRow>(
      'SELECT * FROM cards WHERE archived_at IS NULL ORDER BY name'
    );
    const referenceMonth = monthOf(todaySP());
    // v87 (BUG BAIXA — N+1): era 1 consulta por cartão (1+N na tela Início).
    // Agora as faturas do mês vêm em UMA consulta e o mapa é montado em memória.
    const invoices = await this.db.getAllAsync<InvoiceRow>(
      'SELECT * FROM invoices WHERE reference_month = ?',
      [referenceMonth]
    );
    const byCard = new Map(invoices.map((i) => [i.card_id, i]));
    const out = [];
    for (const card of cards) {
      const inv = byCard.get(card.id);
      out.push({
        cardId: card.id,
        cardName: card.name,
        bankCode: card.bank_code ?? null,
        lastFour: card.last_four_digits,
        closingDay: card.closing_day,
        dueDay: card.due_day,
        hasInvoice: !!inv,
        dueCents: inv ? Math.max(0, inv.total_cents - inv.credit_from_prev_cents - inv.paid_cents) : 0,
        totalCents: inv?.total_cents ?? 0,
        paidCents: inv?.paid_cents ?? 0,
        dueDate: inv?.due_date ?? null,
        liveStatus: inv ? this.computeLiveStatus(inv) : null,
        referenceMonth,
      });
    }
    return out;
  }

  /** Períodos dos últimos N meses (para criar fatura em branco na UI). */
  recentReferenceMonths(card: Pick<CardRow, 'closing_day'>, n = 12): string[] {
    const out: string[] = [];
    // v87 (BUG BAIXA): era new Date().toISOString() (UTC) — depois das 21h (BRT)
    // a lista começava no mês seguinte. Agora parte do mês LOCAL (SP).
    let ym = monthOf(todaySP());
    // Mês atual como referência (cortes futuros criam na hora)
    for (let i = 0; i < n; i++) {
      out.push(ym);
      ym = monthAdd(ym, -1);
    }
    void lastDayNumberOf; // util mantida para clareza de cálculo
    return out;
  }
}
