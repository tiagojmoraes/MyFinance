package com.tiago.myfinance.provakotlin

import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/*
 * Etapa 1 da prova Kotlin: o Fluxo real sobre uma cópia importada do backup.
 *
 * A cópia é aberta somente leitura pelo Android e lida uma vez para memória.
 * Tudo que o app atual materializaria ao abrir/navegar (fixas, parcelas,
 * ciclos anuais, poupança, transitória e livro mensal) é projetado aqui, sem
 * gravar na cópia. As contas seguem as fontes atuais do MyFinance:
 * BalanceService/StatementService, MonthLedgerService, BudgetService,
 * SavingsService, WishlistService, RecurrenceService, InstallmentService,
 * CardInvoiceService e flowModel.
 */

internal val SP_ZONE: ZoneId = ZoneId.of("America/Sao_Paulo")

internal fun todaySP(): String = LocalDate.now(SP_ZONE).toString()
internal fun monthOf(date: String): String = date.take(7)
internal fun monthAdd(month: String, n: Int): String = YearMonth.parse(month).plusMonths(n.toLong()).toString()
internal fun monthDiff(from: String, to: String): Int {
    val a = YearMonth.parse(from); val b = YearMonth.parse(to)
    return (b.year - a.year) * 12 + (b.monthValue - a.monthValue)
}
internal fun lastDayNumberOf(month: String): Int = YearMonth.parse(month).lengthOfMonth()
internal fun dayInMonth(month: String, day: Int): String =
    YearMonth.parse(month).atDay(min(max(day, 1), lastDayNumberOf(month))).toString()
internal fun addDays(date: String, n: Int): String = LocalDate.parse(date).plusDays(n.toLong()).toString()
internal fun addMonths(date: String, n: Int): String {
    val d = LocalDate.parse(date)
    val ym = YearMonth.from(d).plusMonths(n.toLong())
    return ym.atDay(min(d.dayOfMonth, ym.lengthOfMonth())).toString()
}
internal fun nextBusinessDay(date: String): String = when (LocalDate.parse(date).dayOfWeek.value) {
    6 -> addDays(date, 2) // sábado
    7 -> addDays(date, 1) // domingo
    else -> date
}
internal fun wasShiftedToBusinessDay(nominal: String, actual: String): Boolean =
    nominal != actual && nextBusinessDay(nominal) == actual
internal fun daysBetween(from: String, to: String): Long =
    LocalDate.parse(to).toEpochDay() - LocalDate.parse(from).toEpochDay()
internal fun spDateOfIso(iso: String): String = try {
    Instant.parse(iso).atZone(SP_ZONE).toLocalDate().toString()
} catch (_: Exception) {
    // created_at também pode vir como data pura em bases antigas.
    try { LocalDate.parse(iso.take(10)).toString() } catch (_: Exception) { iso.take(10) }
}
internal fun safeMonthOf(value: String?): String? {
    if (value == null || value.length < 7) return null
    val ym = value.take(7)
    return if (Regex("""\d{4}-\d{2}""").matches(ym)) ym else null
}
internal fun normalizeYmd(value: String): String {
    val t = value.trim()
    val iso = Regex("""^(\d{4})-(\d{2})-(\d{2})""").find(t)
    if (iso != null) return "${iso.groupValues[1]}-${iso.groupValues[2]}-${iso.groupValues[3]}"
    val br = Regex("""^(\d{1,2})/(\d{1,2})/(\d{4})$""").find(t)
    if (br != null) return dayInMonth("${br.groupValues[3]}-${br.groupValues[2].padStart(2, '0')}", br.groupValues[1].toInt())
    return t.take(10)
}
internal fun ymdToBr(date: String): String {
    val d = normalizeYmd(date)
    return if (d.length >= 10) "${d.substring(8, 10)}/${d.substring(5, 7)}/${d.substring(0, 4)}" else d
}
internal fun weekdayShort(date: String): String = try {
    arrayOf("seg", "ter", "qua", "qui", "sex", "sáb", "dom")[LocalDate.parse(normalizeYmd(date)).dayOfWeek.value - 1]
} catch (_: Exception) { "—" }

internal fun formatBRL(cents: Long): String {
    val sign = if (cents < 0) "-" else ""
    val v = abs(cents)
    val reais = (v / 100).toString().reversed().chunked(3).joinToString(".").reversed()
    return "${sign}R$ $reais,${(v % 100).toString().padStart(2, '0')}"
}
internal fun formatSignedBRL(cents: Long): String = if (cents > 0) "+${formatBRL(cents)}" else formatBRL(cents)

internal typealias Row = Map<String, String?>

internal fun Row.s(key: String): String? = this[key]?.takeIf { it.isNotEmpty() }
internal fun Row.req(key: String): String = s(key) ?: error("Campo obrigatório ausente: $key")
internal fun Row.l(key: String): Long = s(key)?.toDoubleOrNull()?.roundToLong() ?: 0L
internal fun Row.ln(key: String): Long? = s(key)?.toDoubleOrNull()?.roundToLong()
internal fun Row.i(key: String): Int = l(key).toInt()
internal fun Row.inn(key: String): Int? = ln(key)?.toInt()

internal data class Account(
    val id: String, val name: String, val type: String,
    val initialBalanceCents: Long, val initialBalanceDate: String?,
    val includeInGeneral: Boolean, val archivedAt: String?, val targetCents: Long?,
)
internal data class Card(
    val id: String, val name: String, val lastFour: String?,
    val closingDay: Int, val dueDay: Int, val linkedAccountId: String?,
    val archivedAt: String?, val limitCents: Long?,
)
internal data class Category(
    val id: String, val name: String, val parentId: String?,
    val colorHex: String?, val icon: String?, val direction: String?, val archivedAt: String?,
)
internal data class Tx(
    val id: String, var kind: String, var type: String, var amountCents: Long,
    var occurredOn: String, var occurredAt: String, var description: String,
    var categoryId: String?, var accountId: String?, var transferAccountId: String?,
    var cardId: String?, var sourceSystem: String, var externalRefId: String?,
    var recurrenceRuleId: String?, var status: String, var parentTransactionId: String?,
    var paymentHold: Int = 0,
)
internal data class Move(
    val id: String, var transactionId: String?, var installmentId: String?,
    var invoicePaymentId: String?, var accountId: String, var direction: String,
    var amountCents: Long, var effectiveDate: String, var status: String,
)
internal data class Plan(
    val id: String, var originalTransactionId: String?, var totalInstallments: Int,
    var mode: String, var totalCents: Long?, var fixedAmountCents: Long?,
    var firstDueDate: String, var cardId: String?, var accountId: String?,
    var groupTransactionId: String?, var stepMonths: Int, var stepDays: Int?,
    var repeatYearly: Boolean, var repeatRootId: String?,
    var anchorSequence: Int?, var anchorDueDate: String?, var anchorAmountCents: Long?,
    var lastAmountCents: Long?, var anchorInvoiceMonth: String?, var materializedThrough: String?,
)
internal data class Installment(
    val id: String, var planId: String, var sequenceNumber: Int, var amountCents: Long,
    var dueDate: String, var invoiceId: String?, var status: String,
)
internal data class Rule(
    val id: String, val description: String, val type: String, val amountCents: Long,
    val dayOfMonth: Int, val startDate: String, val endDate: String?,
    val accountId: String?, val cardId: String?, val isActive: Boolean,
    val categoryId: String?, val groupTransactionId: String?, val invoiceMonthOffset: Int,
    val stepMonths: Int?, val stepDays: Int?,
)
internal data class Invoice(
    val id: String, var cardId: String, var referenceMonth: String,
    var periodStart: String?, var periodEnd: String?, var dueDate: String?,
    var totalCents: Long, var paidCents: Long, var creditFromPrevCents: Long, var status: String,
)
internal data class InvoiceItem(
    val id: String, var invoiceId: String, var transactionId: String?,
    var installmentId: String?, var amountCents: Long,
)
internal data class InvoicePayment(
    val id: String, val invoiceId: String, val fromAccountId: String?,
    val amountCents: Long, val paidOn: String?, val status: String,
)
internal data class Budget(
    val id: String, val categoryId: String, val amountCents: Long,
    val isActive: Boolean, val createdAt: String,
)
internal data class SplitDoc(val transactionId: String?, val splitJson: String?)
internal data class Transitory(
    val id: String, val originKey: String, var transactionId: String?, var planId: String?,
    var installmentId: String?, var sequenceNumber: Int?, var categoryId: String?,
    var budgetCategoryId: String?, var amountCents: Long, var openCents: Long,
    var purchasedOn: String, var dueDate: String?, var invoiceId: String?,
    var status: String, var closedOn: String?, var paidOn: String?,
)
internal data class SavingsPlan(
    val id: String, val mode: String, val amountCents: Long?, val dayOfMonth: Int?,
    val sourceAccountId: String?, val targetAccountId: String?,
    val isActive: Boolean, val createdAt: String,
)
internal data class SavingsEntry(
    val id: String, var planId: String?, var month: String, var kind: String,
    var amountCents: Long, var status: String, var transactionId: String?, val createdAt: String,
)
internal data class WishItem(
    val id: String, val classificacao: String, val description: String,
    val targetCents: Long, val reservedCents: Long, val status: String,
    val createdAt: String, val startMonth: String?,
)
internal data class WishReserve(
    val id: String, val itemId: String, val amountCents: Long,
    val transactionId: String?, val createdAt: String,
)
internal data class LedgerRow(
    val month: String, val openingPrevCents: Long, val openingEfetCents: Long,
    val targetDate: String, val balanceBeforePrevCents: Long, val balanceBeforeEfetCents: Long,
    val budgetRemainingCents: Long, val wishlistAllocatedCents: Long,
    val savingsMonthlyCents: Long, val savingsClosingCents: Long,
    val closingPrevCents: Long, val closingEfetCents: Long,
)
internal data class WishAlloc(
    val month: String, val itemId: String, val classificacao: String,
    val shortageStartCents: Long, val coveredCents: Long, val shortageEndCents: Long,
)

internal class Snapshot(
    val userVersion: Int,
    val accounts: List<Account>, val cards: List<Card>, val categories: List<Category>,
    val transactions: List<Tx>, val moves: List<Move>, val plans: List<Plan>,
    val installments: List<Installment>, val rules: List<Rule>,
    val exclusions: List<Pair<String, String>>, val invoices: List<Invoice>,
    val invoiceItems: List<InvoiceItem>, val invoicePayments: List<InvoicePayment>,
    val budgets: List<Budget>, val splitDocs: List<SplitDoc>,
    val transitory: List<Transitory>, val savingsPlans: List<SavingsPlan>,
    val savingsEntries: List<SavingsEntry>, val wishItems: List<WishItem>,
    val wishReserves: List<WishReserve>, val ledger: List<LedgerRow>,
    val wishAllocs: List<WishAlloc>, val settings: Map<String, String>,
) {
    companion object {
        fun fromRows(userVersion: Int, rows: Map<String, List<Row>>): Snapshot {
            fun t(name: String) = rows[name].orEmpty()
            return Snapshot(
                userVersion = userVersion,
                accounts = t("accounts").map { Account(it.req("id"), it.req("name"), it.s("type") ?: "", it.l("initial_balance_cents"), it.s("initial_balance_date"), it.i("include_in_general_balance") == 1, it.s("archived_at"), it.ln("target_cents")) },
                cards = t("cards").map { Card(it.req("id"), it.req("name"), it.s("last_four_digits"), it.i("closing_day"), it.i("due_day"), it.s("linked_account_id"), it.s("archived_at"), it.ln("limit_cents")) },
                categories = t("categories").map { Category(it.req("id"), it.req("name"), it.s("parent_id"), it.s("color_hex"), it.s("icon"), it.s("direction"), it.s("archived_at")) },
                transactions = t("transactions").map {
                    Tx(it.req("id"), it.req("kind"), it.req("type"), it.l("amount_cents"), it.req("occurred_on"), it.s("occurred_at") ?: "", it.s("description") ?: "", it.s("category_id"), it.s("account_id"), it.s("transfer_account_id"), it.s("card_id"), it.s("source_system") ?: "", it.s("external_ref_id"), it.s("recurrence_rule_id"), it.req("status"), it.s("parent_transaction_id"), it.i("payment_hold"))
                },
                moves = t("financial_moves").map { Move(it.req("id"), it.s("transaction_id"), it.s("installment_id"), it.s("invoice_payment_id"), it.req("account_id"), it.req("direction"), it.l("amount_cents"), it.req("effective_date"), it.req("status")) },
                plans = t("installment_plans").map {
                    Plan(it.req("id"), it.s("original_transaction_id"), it.i("total_installments"), it.s("mode") ?: "", it.ln("total_cents"), it.ln("fixed_amount_cents"), it.req("first_due_date"), it.s("card_id"), it.s("account_id"), it.s("group_transaction_id"), it.inn("step_months") ?: 1, it.inn("step_days"), it.i("repeat_yearly") == 1, it.s("repeat_root_id"), it.inn("anchor_sequence"), it.s("anchor_due_date"), it.ln("anchor_amount_cents"), it.ln("last_amount_cents"), it.s("anchor_invoice_month"), it.s("materialized_through"))
                },
                installments = t("installments").map { Installment(it.req("id"), it.req("plan_id"), it.i("sequence_number"), it.l("amount_cents"), it.req("due_date"), it.s("invoice_id"), it.req("status")) },
                rules = t("recurrence_rules").map {
                    Rule(it.req("id"), it.s("description") ?: "", it.req("type"), it.l("amount_cents"), it.i("day_of_month"), it.req("start_date"), it.s("end_date"), it.s("account_id"), it.s("card_id"), it.i("is_active") == 1, it.s("category_id"), it.s("group_transaction_id"), it.i("invoice_month_offset"), it.inn("step_months"), it.inn("step_days"))
                },
                exclusions = t("recurrence_exclusions").map { it.req("rule_id") to it.req("occurred_month") },
                invoices = t("invoices").map { Invoice(it.req("id"), it.req("card_id"), it.req("reference_month"), it.s("period_start"), it.s("period_end"), it.s("due_date"), it.l("total_cents"), it.l("paid_cents"), it.l("credit_from_prev_cents"), it.req("status")) },
                invoiceItems = t("invoice_items").map { InvoiceItem(it.req("id"), it.req("invoice_id"), it.s("transaction_id"), it.s("installment_id"), it.l("amount_cents")) },
                invoicePayments = t("invoice_payments").map { InvoicePayment(it.req("id"), it.req("invoice_id"), it.s("from_account_id"), it.l("amount_cents"), it.s("paid_on"), it.req("status")) },
                budgets = t("budgets").map { Budget(it.req("id"), it.req("category_id"), it.l("amount_cents"), it.i("is_active") == 1, it.s("created_at") ?: "") },
                splitDocs = t("nfce_documents").map { SplitDoc(it.s("transaction_id"), it.s("budget_split_json")) },
                transitory = t("budget_transitory_entries").map {
                    Transitory(it.req("id"), it.req("origin_key"), it.s("transaction_id"), it.s("plan_id"), it.s("installment_id"), it.inn("sequence_number"), it.s("category_id"), it.s("budget_category_id"), it.l("amount_cents"), it.l("open_cents"), it.req("purchased_on"), it.s("due_date"), it.s("invoice_id"), it.req("status"), it.s("closed_on"), it.s("paid_on"))
                },
                savingsPlans = t("savings_plans").map { SavingsPlan(it.req("id"), it.req("mode"), it.ln("amount_cents"), it.inn("day_of_month"), it.s("source_account_id"), it.s("target_account_id"), it.i("is_active") == 1, it.s("created_at") ?: "") },
                savingsEntries = t("savings_entries").map { SavingsEntry(it.req("id"), it.s("plan_id"), it.req("month"), it.req("kind"), it.l("amount_cents"), it.req("status"), it.s("transaction_id"), it.s("created_at") ?: "") },
                wishItems = t("wishlist_items").map { WishItem(it.req("id"), it.req("classificacao"), it.s("description") ?: "", it.l("target_cents"), it.l("reserved_cents"), it.req("status"), it.s("created_at") ?: "", it.s("start_month")) },
                wishReserves = t("wishlist_reserves").map { WishReserve(it.req("id"), it.req("item_id"), it.l("amount_cents"), it.s("transaction_id"), it.s("created_at") ?: "") },
                ledger = t("month_ledger").map {
                    LedgerRow(it.req("month"), it.l("opening_prev_cents"), it.l("opening_efet_cents"), it.req("target_date"), it.l("balance_before_prev_cents"), it.l("balance_before_efet_cents"), it.l("budget_remaining_cents"), it.l("wishlist_allocated_cents"), it.l("savings_monthly_cents"), it.l("savings_closing_cents"), it.l("closing_prev_cents"), it.l("closing_efet_cents"))
                },
                wishAllocs = t("month_ledger_wishlist").map { WishAlloc(it.req("month"), it.req("item_id"), it.req("classificacao"), it.l("shortage_start_cents"), it.l("covered_cents"), it.l("shortage_end_cents")) },
                settings = t("app_settings").mapNotNull { r -> r.s("key")?.let { it to (r.s("value") ?: "") } }.toMap(),
            )
        }
    }
}

internal data class FlowChild(
    val id: String, val title: String, val subtitle: String,
    val signedCents: Long, val status: String, val settled: Boolean,
    val fixed: Boolean = false, val installmentLabel: String? = null,
    val progress: Float? = null, val shifted: Boolean = false,
    val primaryLabel: String? = null, val leftLabels: List<String> = emptyList(),
    val amountText: String? = null,
)
internal data class FlowEntry(
    val id: String, val date: String, val title: String, val subtitle: String,
    val signedCents: Long, val amountText: String, val status: String?,
    val settled: Boolean, val income: Boolean, val transfer: Boolean = false,
    val fixed: Boolean = false, val installmentLabel: String? = null,
    val progress: Float? = null, val shifted: Boolean = false,
    val children: List<FlowChild> = emptyList(), val expandable: Boolean = false,
    val primaryLabel: String? = null, val leftLabels: List<String> = emptyList(),
    val searchText: String = "",
)
internal data class FlowDay(
    val date: String, val prevCents: Long?, val efetCents: Long?,
    val adjustCents: Long, val entries: List<FlowEntry>,
)
internal data class BudgetLine(
    val id: String, val label: String, val amountCents: Long, val spentCents: Long,
    val remainingCents: Long, val pct: Int, val partOfParent: Boolean,
    val subs: List<BudgetSub>,
)
internal data class BudgetSub(val id: String, val name: String, val spentCents: Long, val budgetCents: Long?)
internal data class BudgetSummary(
    val items: List<BudgetLine>, val budgetedCents: Long, val spentCents: Long,
    val previstoCents: Long, val efetivadoCents: Long, val remainingCents: Long,
    val firstMonth: String?,
)
internal data class SavingsSummary(
    val plannedCents: Long, val programadoCents: Long, val effectedCents: Long,
    val remainingCents: Long, val closingSuggestionCents: Long?,
    val closingSinceMonth: String?, val planCount: Int, val firstMonth: String?,
    val hasPendingClosing: Boolean,
)
internal data class WishClassSummary(
    val cls: String, val label: String, val totalCents: Long, val faltaCents: Long,
    val itemCount: Int, val cabeCents: Long, val items: List<WishItemView>,
)
internal data class WishItemView(
    val id: String, val description: String, val targetCents: Long,
    val reservedCents: Long, val faltaCents: Long, val pct: Int, val pronto: Boolean,
)
internal data class WishSummary(
    val planoCents: Long, val faltaInicioCents: Long, val capacityCents: Long,
    val totalItems: Int, val classes: List<WishClassSummary>, val message: String?,
)
internal data class MonthView(
    val month: String, val days: List<FlowDay>, val lastActivityDate: String?,
    val ledger: LedgerRow?, val openingPrevCents: Long?, val openingEfetCents: Long?,
    val showDaily: Boolean, val budgetsOn: Boolean, val savingsOn: Boolean, val wishlistOn: Boolean,
    val budget: BudgetSummary?, val savings: SavingsSummary?, val wish: WishSummary?,
    val showBudgetCard: Boolean, val showSavingsCard: Boolean,
    val rootCount: Int, val groupCount: Int, val invoiceCount: Int, val installmentCount: Int,
)

internal class FluxoEngine(private val snap: Snapshot, private val today: String = todaySP()) {
    private val accounts = snap.accounts
    private val cards = snap.cards
    private val categories = snap.categories
    private val txs = snap.transactions.map { it.copy() }.toMutableList()
    private val moves = snap.moves.map { it.copy() }.toMutableList()
    private val plans = snap.plans.map { it.copy() }.toMutableList()
    private val installments = snap.installments.map { it.copy() }.toMutableList()
    private val rules = snap.rules
    private val exclusions = snap.exclusions.toMutableList()
    private val invoices = snap.invoices.map { it.copy() }.toMutableList()
    private val invoiceItems = snap.invoiceItems.map { it.copy() }.toMutableList()
    private val invoicePayments = snap.invoicePayments
    private val budgets = snap.budgets
    private val splitDocs = snap.splitDocs
    private val transitory = snap.transitory.map { it.copy() }.toMutableList()
    private val savingsPlans = snap.savingsPlans
    private val savingsEntries = snap.savingsEntries.map { it.copy() }.toMutableList()
    private val wishItems = snap.wishItems
    private val wishReserves = snap.wishReserves
    private val ledgerRows = snap.ledger.associateBy { it.month }.toMutableMap()
    private val wishAllocs = snap.wishAllocs.groupBy { it.month }.mapValues { it.value.toMutableList() }.toMutableMap()
    private val settings = snap.settings.toMutableMap()

    private var seq = 0
    private var startupDone = false
    private val maintenanceMonths = mutableSetOf<String>()
    private var dirtyFrom: String = settings["ledger_dirty_from"]?.takeIf { it.isNotEmpty() } ?: "0000-00"

    val currentMonth: String get() = monthOf(today)
    val firstFlowMonth: String
        get() {
            val min = txs.filter { it.status != "VOIDED" && it.accountId != null }.minOfOrNull { it.occurredOn }
            val m = safeMonthOf(min)
            return if (m != null && m < currentMonth) m else currentMonth
        }

    private fun nextId(prefix: String): String = "kotlin-$prefix-${++seq}"
    private fun settingBool(key: String): Boolean = settings[key] == "1"
    private val budgetsOn get() = settingBool("orcamentos_ativado")
    private val savingsOn get() = settingBool("poupanca_ativado")
    private val wishlistOn get() = settingBool("wishlist_na_home")
    private val showDaily get() = settingBool("fluxo_saldo_por_dia")

    private fun markDirty(month: String?) {
        if (month == null) return
        dirtyFrom = when {
            dirtyFrom == "0000-00" || month == "0000-00" -> "0000-00"
            month < dirtyFrom -> month
            else -> dirtyFrom
        }
    }
    private fun markDirtyDate(date: String?) = markDirty(safeMonthOf(date))
    private fun markDirtyAll() { dirtyFrom = "0000-00" }

    private fun accountById(id: String?) = accounts.firstOrNull { it.id == id }
    private fun cardById(id: String?) = cards.firstOrNull { it.id == id }
    private fun categoryById(id: String?) = categories.firstOrNull { it.id == id }
    private fun txById(id: String?) = txs.firstOrNull { it.id == id }
    private fun planById(id: String?) = plans.firstOrNull { it.id == id }
    private fun invoiceById(id: String?) = invoices.firstOrNull { it.id == id }
    private fun scopeAccounts() = accounts.filter { it.includeInGeneral && it.archivedAt == null }
    private fun scopeIds() = scopeAccounts().map { it.id }

    // ---------- mutações projetadas (com a mesma baixa de marca dos gatilhos) ----------
    private fun addTx(tx: Tx) { txs.add(tx); markDirtyDate(tx.occurredOn) }
    private fun updateTx(tx: Tx, change: (Tx) -> Unit) {
        val old = tx.occurredOn; change(tx); markDirtyDate(minOf(old, tx.occurredOn))
    }
    private fun deleteTx(tx: Tx) { txs.remove(tx); markDirtyDate(tx.occurredOn) }
    private fun addMove(move: Move) { moves.add(move); markDirtyDate(move.effectiveDate) }
    private fun updateMove(move: Move, change: (Move) -> Unit) {
        val old = move.effectiveDate; change(move); markDirtyDate(minOf(old, move.effectiveDate))
    }
    private fun deleteMove(move: Move) { moves.remove(move); markDirtyDate(move.effectiveDate) }
    private fun addPlan(plan: Plan) { plans.add(plan); markDirtyDate(plan.firstDueDate) }
    private fun deletePlan(plan: Plan) { plans.remove(plan); markDirtyDate(plan.firstDueDate) }
    private fun addInstallment(inst: Installment) { installments.add(inst); markDirtyDate(inst.dueDate) }
    private fun updateInstallment(inst: Installment, change: (Installment) -> Unit) {
        val old = inst.dueDate; change(inst); markDirtyDate(minOf(old, inst.dueDate))
    }
    private fun deleteInstallment(inst: Installment) { installments.remove(inst); markDirtyDate(inst.dueDate) }
    private fun addInvoice(inv: Invoice) { invoices.add(inv); markDirtyDate(inv.dueDate ?: inv.periodEnd) }
    private fun updateInvoice(inv: Invoice, change: (Invoice) -> Unit) {
        val old = inv.dueDate ?: inv.periodEnd; change(inv)
        markDirtyDate(listOfNotNull(old, inv.dueDate ?: inv.periodEnd).minOrNull())
    }
    private fun addInvoiceItem(item: InvoiceItem) { invoiceItems.add(item); markDirtyAll() }
    private fun updateInvoiceItem(item: InvoiceItem, change: (InvoiceItem) -> Unit) { change(item); markDirtyAll() }
    private fun deleteInvoiceItem(item: InvoiceItem) { invoiceItems.remove(item); markDirtyAll() }
    private fun addSavingsEntry(entry: SavingsEntry) { savingsEntries.add(entry); markDirty(entry.month) }
    private fun updateSavingsEntry(entry: SavingsEntry, change: (SavingsEntry) -> Unit) {
        val old = entry.month; change(entry); markDirty(minOf(old, entry.month))
    }
    private fun deleteSavingsEntry(entry: SavingsEntry) { savingsEntries.remove(entry); markDirty(entry.month) }

    // ---------- fatura ----------
    private fun referenceMonthForDate(card: Card, date: String): String {
        val ym = monthOf(date); val day = date.substring(8, 10).toInt()
        val closing = min(card.closingDay, lastDayNumberOf(ym))
        return if (day <= closing) ym else monthAdd(ym, 1)
    }
    private fun periodOf(card: Card, referenceMonth: String): Pair<String, String> {
        val end = dayInMonth(referenceMonth, card.closingDay)
        val prevClose = dayInMonth(monthAdd(referenceMonth, -1), card.closingDay)
        return addDays(prevClose, 1) to end
    }
    private fun dueDateOf(card: Card, referenceMonth: String): String {
        val end = periodOf(card, referenceMonth).second
        val candidate = dayInMonth(referenceMonth, card.dueDay)
        return if (candidate <= end) dayInMonth(monthAdd(referenceMonth, 1), card.dueDay) else candidate
    }
    private fun ensureInvoice(cardId: String, referenceMonth: String): Invoice {
        invoices.firstOrNull { it.cardId == cardId && it.referenceMonth == referenceMonth }?.let { return it }
        val card = cardById(cardId) ?: error("Cartão não encontrado")
        val (start, end) = periodOf(card, referenceMonth)
        val inv = Invoice(nextId("inv"), cardId, referenceMonth, start, end, dueDateOf(card, referenceMonth), 0, 0, 0, "OPEN")
        addInvoice(inv)
        val prev = invoices.firstOrNull { it.cardId == cardId && it.referenceMonth == monthAdd(referenceMonth, -1) }
        if (prev != null && (prev.status == "OPEN" || prev.status == "OVERDUE")) {
            val due = max(0L, prev.totalCents - prev.creditFromPrevCents - prev.paidCents)
            if (due <= 0) updateInvoice(prev) { it.status = "CLOSED" }
        }
        return inv
    }
    private fun rebuildInvoiceTotals(invoiceId: String) {
        val inv = invoiceById(invoiceId) ?: return
        val total = invoiceItems.filter { it.invoiceId == invoiceId }.sumOf { it.amountCents }
        val due = total - inv.creditFromPrevCents - inv.paidCents
        var status = inv.status
        if (total <= 0 && inv.paidCents <= 0) status = if (inv.status == "CLOSED") "CLOSED" else "OPEN"
        else if (due <= 0) status = "PAID"
        else if (inv.paidCents > 0) status = "PARTIALLY_PAID"
        else if (inv.status == "PAID" || inv.status == "PARTIALLY_PAID") status = "OPEN"
        updateInvoice(inv) { it.totalCents = total; it.status = status }
    }
    private fun liveStatus(inv: Invoice): String {
        val due = inv.totalCents - inv.creditFromPrevCents - inv.paidCents
        if (due <= 0 && (inv.totalCents > 0 || inv.paidCents > 0)) return "PAID"
        if (inv.paidCents > 0 && due > 0) return "PARTIALLY_PAID"
        if (inv.periodEnd != null && today > inv.periodEnd!!) {
            return if (inv.dueDate != null && inv.dueDate!! < today) "OVERDUE" else "CLOSED"
        }
        if (inv.status == "CLOSED") return "CLOSED"
        if (inv.dueDate != null && inv.dueDate!! < today) return "OVERDUE"
        return "OPEN"
    }
    private fun assertItemNotInPaidInvoice(txId: String? = null, instId: String? = null) {
        val item = invoiceItems.firstOrNull {
            if (txId != null) it.transactionId == txId else it.installmentId == instId
        } ?: return
        val inv = invoiceById(item.invoiceId) ?: return
        if (liveStatus(inv) == "PAID") error("Fatura já está paga")
    }
    private fun assertInvoiceOpenForEntry(card: Card, referenceMonth: String, date: String) {
        val inv = invoices.firstOrNull { it.cardId == card.id && it.referenceMonth == referenceMonth } ?: return
        val paidFully = inv.status == "PAID" || liveStatus(inv) == "PAID"
        if (!paidFully) return
        val closing = min(card.closingDay, lastDayNumberOf(referenceMonth))
        if (date > dayInMonth(referenceMonth, closing)) error("Fatura já está fechada")
    }
    private fun registerPurchase(cardId: String, txId: String, amount: Long, date: String, referenceMonth: String? = null) {
        val card = cardById(cardId) ?: error("Cartão não encontrado")
        val suggested = referenceMonthForDate(card, date)
        var reference = suggested
        if (referenceMonth != null) {
            if (referenceMonth < monthAdd(suggested, -1) || referenceMonth > monthAdd(suggested, 6)) {
                error("Mês da fatura inválido")
            }
            reference = referenceMonth
        }
        assertInvoiceOpenForEntry(card, reference, date)
        val inv = ensureInvoice(cardId, reference)
        val existing = invoiceItems.firstOrNull { it.transactionId == txId }
        if (existing != null) {
            if (existing.invoiceId != inv.id || existing.amountCents != amount) assertItemNotInPaidInvoice(txId = txId)
            if (existing.invoiceId != inv.id) {
                val oldInvoice = existing.invoiceId
                deleteInvoiceItem(existing); rebuildInvoiceTotals(oldInvoice)
                addInvoiceItem(InvoiceItem(nextId("item"), inv.id, txId, null, amount)); rebuildInvoiceTotals(inv.id)
            } else {
                if (existing.amountCents != amount) updateInvoiceItem(existing) { it.amountCents = amount }
                rebuildInvoiceTotals(inv.id)
            }
            return
        }
        addInvoiceItem(InvoiceItem(nextId("item"), inv.id, txId, null, amount))
        rebuildInvoiceTotals(inv.id)
    }
    private fun registerInstallment(cardId: String, instId: String, amount: Long, dueDate: String, referenceOverride: String? = null) {
        val card = cardById(cardId) ?: error("Cartão não encontrado")
        val reference = referenceOverride ?: referenceMonthForDate(card, dueDate)
        val inv = ensureInvoice(cardId, reference)
        installments.firstOrNull { it.id == instId }?.let { inst -> updateInstallment(inst) { it.invoiceId = inv.id } }
        addInvoiceItem(InvoiceItem(nextId("item"), inv.id, null, instId, amount))
        rebuildInvoiceTotals(inv.id)
    }

    // ---------- fixas ----------
    private fun ruleStepMonths(rule: Rule): Int = max(1, rule.stepMonths ?: 1)
    private fun ruleOnCadence(rule: Rule, ym: String): Boolean {
        val startYm = monthOf(rule.startDate)
        if (ym < startYm) return false
        val diff = monthDiff(startYm, ym)
        return diff % ruleStepMonths(rule) == 0
    }
    private fun exclusionSet(ruleId: String): Set<String> =
        exclusions.filter { it.first == ruleId }.map { it.second }.toSet()
    private fun occurrenceExists(ref: String): Tx? =
        txs.firstOrNull { it.externalRefId == ref && it.status != "VOIDED" }
    private fun createRecurrence(rule: Rule, nominal: String, status: String): Tx {
        val display = nextBusinessDay(nominal)
        val tx = Tx(
            id = nextId("rec"), kind = "SIMPLE", type = rule.type, amountCents = rule.amountCents,
            occurredOn = display, occurredAt = display, description = rule.description,
            categoryId = rule.categoryId, accountId = rule.accountId, transferAccountId = null,
            cardId = rule.cardId, sourceSystem = "RECURRENCE", externalRefId = null,
            recurrenceRuleId = rule.id, status = status, parentTransactionId = null,
        )
        return tx
    }
    private fun attachRecurrenceToCard(rule: Rule, tx: Tx) {
        val cardId = rule.cardId ?: return
        val signed = if (rule.type == "INCOME") -rule.amountCents else rule.amountCents
        val card = cardById(cardId)
        val reference = if (card != null && (rule.invoiceMonthOffset ?: 0) != 0) {
            monthAdd(referenceMonthForDate(card, tx.occurredOn), rule.invoiceMonthOffset)
        } else null
        try { registerPurchase(cardId, tx.id, signed, tx.occurredOn, reference) } catch (_: Exception) {
            // Igual ao app atual: erro de fatura não impede a ocorrência.
        }
    }
    private fun runDueRecurrences() {
        for (rule in rules.filter { it.isActive && (it.accountId != null || it.cardId != null) }) {
            val excluded = exclusionSet(rule.id)
            val candidates = mutableListOf<Pair<String, String>>() // nominal, ref
            if ((rule.stepDays ?: 0) > 0) {
                var nominal = rule.startDate
                var guard = 0
                while (nominal <= today && guard < 600) {
                    guard++
                    if (rule.endDate == null || nominal <= rule.endDate!!) {
                        candidates.add(nominal to "REC:${rule.id}:D:$nominal")
                    }
                    nominal = addDays(nominal, rule.stepDays!!)
                }
            } else {
                var ym = monthOf(rule.startDate)
                var guard = 0
                while (ym <= currentMonth && guard < 120) {
                    guard++
                    if (ruleOnCadence(rule, ym)) {
                        val nominal = dayInMonth(ym, rule.dayOfMonth)
                        if (nominal >= rule.startDate && nominal <= today && (rule.endDate == null || nominal <= rule.endDate!!)) {
                            candidates.add(nominal to "REC:${rule.id}:$ym")
                        }
                    }
                    ym = monthAdd(ym, 1)
                }
            }
            for ((nominal, ref) in candidates) {
                val display = nextBusinessDay(nominal)
                if (monthOf(nominal) in excluded || "D:$display" in excluded) continue
                val existing = occurrenceExists(ref)
                if (rule.cardId != null) {
                    if (existing == null) {
                        val tx = createRecurrence(rule, nominal, "CONFIRMED").copy(externalRefId = ref)
                        addTx(tx); attachRecurrenceToCard(rule, tx)
                    } else if (existing.status == "PENDING" && existing.paymentHold == 0) {
                        updateTx(existing) { it.status = "CONFIRMED" }
                        attachRecurrenceToCard(rule, existing)
                    }
                } else if (existing == null) {
                    addTx(createRecurrence(rule, nominal, "PENDING").copy(externalRefId = ref))
                }
            }
        }
    }
    private fun runForecast(monthsAhead: Int) {
        val horizonMonth = monthAdd(currentMonth, monthsAhead)
        val horizonDate = dayInMonth(horizonMonth, lastDayNumberOf(horizonMonth))
        for (rule in rules.filter { it.isActive && (it.accountId != null || it.cardId != null) }) {
            val excluded = exclusionSet(rule.id)
            val candidates = mutableListOf<Pair<String, String>>()
            if ((rule.stepDays ?: 0) > 0) {
                var nominal = rule.startDate
                var guard = 0
                while (nominal <= horizonDate && guard < 20000) {
                    guard++
                    if (nominal > today && (rule.endDate == null || nominal <= rule.endDate!!)) {
                        candidates.add(nominal to "REC:${rule.id}:D:$nominal")
                    }
                    nominal = addDays(nominal, rule.stepDays!!)
                }
            } else {
                var ym = currentMonth
                var guard = 0
                while (ym <= horizonMonth && guard < monthsAhead + 1) {
                    guard++
                    if (ruleOnCadence(rule, ym)) {
                        val nominal = dayInMonth(ym, rule.dayOfMonth)
                        if (nominal >= rule.startDate && nominal > today && (rule.endDate == null || nominal <= rule.endDate!!)) {
                            candidates.add(nominal to "REC:${rule.id}:$ym")
                        }
                    }
                    ym = monthAdd(ym, 1)
                }
            }
            for ((nominal, ref) in candidates) {
                if (monthOf(nominal) in excluded || occurrenceExists(ref) != null) continue
                val tx = createRecurrence(rule, nominal, "PENDING").copy(externalRefId = ref)
                addTx(tx)
                if (rule.cardId != null) attachRecurrenceToCard(rule, tx)
            }
        }
    }
    private fun ensureForecastThrough(targetMonth: String) {
        if (targetMonth < currentMonth) return
        runForecast(max(1, monthDiff(currentMonth, targetMonth)))
    }
    private fun pruneForecast() {
        val horizonMonth = monthAdd(currentMonth, 2)
        val horizonDate = dayInMonth(horizonMonth, lastDayNumberOf(horizonMonth))
        val doomed = txs.filter { tx ->
            if (tx.status != "PENDING" || tx.recurrenceRuleId == null || tx.cardId != null) return@filter false
            if (tx.parentTransactionId != null || tx.transferAccountId != null || tx.paymentHold != 0) return@filter false
            if (tx.occurredOn <= horizonDate) return@filter false
            val rule = rules.firstOrNull { it.id == tx.recurrenceRuleId } ?: return@filter false
            if (!rule.isActive || rule.cardId != null) return@filter false
            if (tx.amountCents != rule.amountCents || tx.description != rule.description || tx.type != rule.type ||
                tx.categoryId != rule.categoryId || tx.accountId != rule.accountId) return@filter false
            val ref = tx.externalRefId ?: return@filter false
            val nominal = when {
                ref.startsWith("REC:${rule.id}:D:") -> ref.removePrefix("REC:${rule.id}:D:")
                ref.startsWith("REC:${rule.id}:") -> {
                    val ym = ref.removePrefix("REC:${rule.id}:")
                    if (!Regex("""\d{4}-\d{2}""").matches(ym)) return@filter false
                    dayInMonth(ym, rule.dayOfMonth)
                }
                else -> return@filter false
            }
            if (tx.occurredOn != nextBusinessDay(nominal)) return@filter false
            if (nominal < rule.startDate || (rule.endDate != null && nominal > rule.endDate!!)) return@filter false
            moves.none { it.transactionId == tx.id } &&
                invoiceItems.none { it.transactionId == tx.id } &&
                txs.none { it.parentTransactionId == tx.id }
        }
        doomed.forEach { deleteTx(it) }
    }

    // ---------- parcelas / ciclo anual ----------
    private fun sequenceDueDate(plan: Plan, seqNumber: Int): String? {
        val anchorSeq = plan.anchorSequence ?: return null
        val anchorDate = plan.anchorDueDate ?: return null
        val offset = seqNumber - anchorSeq
        val nominal = if ((plan.stepDays ?: 0) > 0) addDays(anchorDate, offset * plan.stepDays!!)
            else addMonths(anchorDate, offset * max(1, plan.stepMonths))
        return nextBusinessDay(nominal)
    }
    private fun sequenceAmount(plan: Plan, seqNumber: Int): Long =
        if (seqNumber == plan.totalInstallments && plan.lastAmountCents != null) plan.lastAmountCents!!
        else plan.anchorAmountCents ?: plan.fixedAmountCents ?: 0L
    private fun ensureInstallmentsThrough(targetMonth: String) {
        for (plan in plans.toList()) {
            if (plan.anchorSequence == null || plan.anchorDueDate == null) continue
            val anchor = txById(plan.originalTransactionId)
            for (seqNumber in plan.anchorSequence!!..plan.totalInstallments) {
                val due = sequenceDueDate(plan, seqNumber) ?: continue
                if (monthOf(due) > targetMonth) break
                if (installments.any { it.planId == plan.id && it.sequenceNumber == seqNumber }) continue
                val amount = sequenceAmount(plan, seqNumber)
                if (amount <= 0) continue
                val inst = Installment(nextId("inst"), plan.id, seqNumber, amount, due, null, "PENDING")
                addInstallment(inst)
                if (plan.cardId != null) {
                    val signed = if (anchor?.type == "INCOME") -amount else amount
                    val reference = if (plan.anchorInvoiceMonth != null && (plan.stepDays ?: 0) <= 0) {
                        monthAdd(plan.anchorInvoiceMonth!!, (seqNumber - plan.anchorSequence!!) * max(1, plan.stepMonths))
                    } else null
                    registerInstallment(plan.cardId!!, inst.id, signed, due, reference)
                } else if (plan.accountId != null) {
                    addMove(Move(
                        nextId("move"), null, inst.id, null, plan.accountId!!,
                        if (anchor?.type == "INCOME") "CREDIT" else "DEBIT", amount, due, "CONFIRMED",
                    ))
                }
            }
            val through = plan.materializedThrough
            if (through == null || targetMonth > through) plan.materializedThrough = targetMonth
        }
    }
    private fun pruneMaterialized() {
        val horizonMonth = monthAdd(currentMonth, 2)
        val doomed = installments.filter { inst ->
            if (inst.status != "PENDING" || monthOf(inst.dueDate) <= horizonMonth) return@filter false
            val plan = planById(inst.planId) ?: return@filter false
            val expectedDue = sequenceDueDate(plan, inst.sequenceNumber) ?: return@filter false
            val expectedAmount = sequenceAmount(plan, inst.sequenceNumber)
            inst.dueDate == expectedDue && inst.amountCents == expectedAmount &&
                (inst.invoiceId == null || invoiceById(inst.invoiceId)?.let { liveStatus(it) != "PAID" } == true)
        }
        val touchedInvoices = mutableSetOf<String>()
        for (inst in doomed) {
            moves.filter { it.installmentId == inst.id }.forEach { deleteMove(it) }
            invoiceItems.filter { it.installmentId == inst.id }.forEach {
                touchedInvoices.add(it.invoiceId); deleteInvoiceItem(it)
            }
            deleteInstallment(inst)
        }
        touchedInvoices.forEach { rebuildInvoiceTotals(it) }
        // Ciclo anual futuro inteiro além do horizonte, sem parcela paga, sai com plano e âncora.
        val futureCycles = plans.filter { plan ->
            plan.repeatRootId != null && plan.repeatRootId != plan.id &&
                monthOf(plan.firstDueDate) > horizonMonth &&
                installments.none { it.planId == plan.id && it.status == "PAID" }
        }
        for (plan in futureCycles) {
            val insts = installments.filter { it.planId == plan.id }
            val invTouched = mutableSetOf<String>()
            for (inst in insts) {
                moves.filter { it.installmentId == inst.id }.forEach { deleteMove(it) }
                invoiceItems.filter { it.installmentId == inst.id }.forEach {
                    invTouched.add(it.invoiceId); deleteInvoiceItem(it)
                }
                deleteInstallment(inst)
            }
            invTouched.forEach { rebuildInvoiceTotals(it) }
            val anchor = txById(plan.originalTransactionId)
            deletePlan(plan)
            if (anchor != null) deleteTx(anchor)
        }
    }
    private fun divideCents(total: Long, parts: Int): List<Long> {
        if (parts <= 0) return emptyList()
        val base = floor(total.toDouble() / parts).toLong()
        val rest = (total - base * parts).toInt()
        return (0 until parts).map { i -> base + if (i < rest) 1 else 0 }
    }
    private fun ensureYearlyCycles(targetMonth: String? = null) {
        val horizon = if (targetMonth != null && targetMonth > monthAdd(currentMonth, 2)) targetMonth
            else monthAdd(currentMonth, 2)
        val roots = plans.filter { it.repeatYearly }
        for (root in roots) {
            val rootId = root.repeatRootId ?: root.id
            var guard = 0
            while (guard < 40) {
                guard++
                val cycles = plans.filter { (it.repeatRootId ?: it.id) == rootId }
                    .sortedBy { it.firstDueDate }
                val last = cycles.lastOrNull() ?: break
                val nextFirst = addMonths(last.firstDueDate, 12)
                if (monthOf(nextFirst) > horizon) break
                if (cycles.any { monthOf(it.firstDueDate) == monthOf(nextFirst) }) break
                val templateAnchor = txById(last.originalTransactionId)
                val totalParts = max(1, last.totalInstallments)
                val amounts = if (last.mode == "DIVIDE_TOTAL") divideCents(last.totalCents ?: 0L, totalParts)
                    else List(totalParts) { last.fixedAmountCents ?: 0L }
                val anchor = Tx(
                    id = nextId("cycle-anchor"), kind = "CONSOLIDATED",
                    type = templateAnchor?.type ?: "EXPENSE",
                    amountCents = if (last.mode == "DIVIDE_TOTAL") (last.totalCents ?: 0L) else amounts.sum(),
                    occurredOn = nextFirst, occurredAt = nextFirst,
                    description = templateAnchor?.description ?: "Parcelamento",
                    categoryId = templateAnchor?.categoryId, accountId = last.accountId,
                    transferAccountId = null, cardId = last.cardId, sourceSystem = "INSTALLMENT",
                    externalRefId = null, recurrenceRuleId = null, status = "CONFIRMED",
                    parentTransactionId = null,
                )
                addTx(anchor)
                val plan = Plan(
                    id = nextId("cycle-plan"), originalTransactionId = anchor.id,
                    totalInstallments = totalParts, mode = last.mode,
                    totalCents = last.totalCents, fixedAmountCents = last.fixedAmountCents,
                    firstDueDate = nextFirst, cardId = last.cardId, accountId = last.accountId,
                    groupTransactionId = last.groupTransactionId, stepMonths = 1, stepDays = null,
                    repeatYearly = true, repeatRootId = rootId, anchorSequence = 1,
                    anchorDueDate = nextBusinessDay(nextFirst),
                    anchorAmountCents = amounts.firstOrNull() ?: 0L,
                    lastAmountCents = amounts.lastOrNull() ?: 0L,
                    anchorInvoiceMonth = null, materializedThrough = null,
                )
                addPlan(plan)
                // Parcelas físicas iniciais só até o horizonte de arranque.
                val physicalHorizon = monthAdd(currentMonth, 2)
                for ((idx, amount) in amounts.withIndex()) {
                    val seqNumber = idx + 1
                    val due = sequenceDueDate(plan, seqNumber) ?: continue
                    if (monthOf(due) > physicalHorizon) break
                    if (amount <= 0) continue
                    val inst = Installment(nextId("inst"), plan.id, seqNumber, amount, due, null, "PENDING")
                    addInstallment(inst)
                    if (plan.cardId != null) {
                        val signed = if (anchor.type == "INCOME") -amount else amount
                        registerInstallment(plan.cardId!!, inst.id, signed, due)
                    } else if (plan.accountId != null) {
                        addMove(Move(nextId("move"), null, inst.id, null, plan.accountId!!,
                            if (anchor.type == "INCOME") "CREDIT" else "DEBIT", amount, due, "CONFIRMED"))
                    }
                }
                plan.materializedThrough = physicalHorizon
            }
        }
    }
    private fun promoteDuePendings() {
        val due = txs.filter {
            it.status == "PENDING" && it.cardId != null && it.paymentHold == 0 && it.occurredOn <= today
        }
        for (tx in due) {
            updateTx(tx) { it.status = "CONFIRMED" }
            val signed = if (tx.type == "INCOME") -tx.amountCents else tx.amountCents
            try { registerPurchase(tx.cardId!!, tx.id, signed, tx.occurredOn) } catch (_: Exception) {
                // Fatura paga/fechada não bloqueia a promoção no app atual.
            }
        }
    }

    // ---------- poupança: previsão ----------
    private fun generateSavingsForecast() {
        if (!savingsOn) return
        val plansMonthly = savingsPlans.filter { it.isActive && it.mode == "MONTHLY" && (it.amountCents ?: 0) > 0 && it.dayOfMonth != null }
        for (plan in plansMonthly) {
            for (offset in 0..24) {
                val ym = monthAdd(currentMonth, offset)
                val date = dayInMonth(ym, plan.dayOfMonth!!)
                if (offset == 0 && date < today) continue
                val exists = savingsEntries.any { it.planId == plan.id && it.month == ym && it.kind == "MONTHLY" }
                if (exists) continue
                val confirmed = date <= today
                val tx = Tx(
                    id = nextId("sav-tx"), kind = "TRANSFER", type = "TRANSFER",
                    amountCents = plan.amountCents!!, occurredOn = date, occurredAt = date,
                    description = "Poupança mensal", categoryId = null,
                    accountId = plan.sourceAccountId, transferAccountId = plan.targetAccountId,
                    cardId = null, sourceSystem = "MANUAL", externalRefId = null,
                    recurrenceRuleId = null, status = if (confirmed) "CONFIRMED" else "PENDING",
                    parentTransactionId = null,
                )
                addTx(tx)
                if (plan.sourceAccountId != null) addMove(Move(nextId("move"), tx.id, null, null, plan.sourceAccountId!!, "DEBIT", plan.amountCents!!, date, if (confirmed) "CONFIRMED" else "VOIDED"))
                if (plan.targetAccountId != null) addMove(Move(nextId("move"), tx.id, null, null, plan.targetAccountId!!, "CREDIT", plan.amountCents!!, date, if (confirmed) "CONFIRMED" else "VOIDED"))
                addSavingsEntry(SavingsEntry(nextId("sav-entry"), plan.id, ym, "MONTHLY", plan.amountCents!!, "FORECAST", tx.id, today))
            }
        }
    }

    private fun startup() {
        if (startupDone) return
        startupDone = true
        runDueRecurrences()
        pruneMaterialized()
        pruneForecast()
        ensureYearlyCycles()
        ensureInstallmentsThrough(monthAdd(currentMonth, 2))
        runForecast(2)
        promoteDuePendings()
        generateSavingsForecast()
        ensureYearlyCycles()
    }
    private fun maintenance(month: String) {
        startup()
        if (!maintenanceMonths.add(month)) return
        promoteDuePendings()
        ensureForecastThrough(month)
        generateSavingsForecast()
        ensureYearlyCycles(month)
        ensureInstallmentsThrough(month)
    }

    // ---------- saldo diário ----------
    internal data class Dual(
        val openingPrevisto: Long, val openingEfetivado: Long,
        val previsto: Map<String, Long>, val efetivado: Map<String, Long>,
    )
    private fun rawDual(month: String): Dual {
        val scope = scopeAccounts()
        val first = dayInMonth(month, 1)
        val last = dayInMonth(month, lastDayNumberOf(month))
        if (scope.isEmpty()) {
            val zeros = (1..lastDayNumberOf(month)).associate { dayInMonth(month, it) to 0L }
            return Dual(0, 0, zeros, zeros)
        }
        val scopeIds = scope.map { it.id }.toSet()
        val accountById = scope.associateBy { it.id }
        fun anchorOk(accountId: String, date: String): Boolean {
            val anchor = accountById[accountId]?.initialBalanceDate
            return anchor == null || date >= anchor
        }
        fun initialAt(date: String): Long = scope.sumOf { acc ->
            val anchor = acc.initialBalanceDate
            if (anchor == null || anchor <= date) acc.initialBalanceCents else 0L
        }
        val confirmedBefore = moves.filter {
            it.status == "CONFIRMED" && it.accountId in scopeIds && it.effectiveDate < first &&
                anchorOk(it.accountId, it.effectiveDate)
        }.sumOf { if (it.direction == "CREDIT") it.amountCents else -it.amountCents }
        val openingEfet = initialAt(addDays(first, -1)) + confirmedBefore

        val efetDelta = mutableMapOf<String, Long>()
        val prevDelta = mutableMapOf<String, Long>()
        fun addDelta(map: MutableMap<String, Long>, date: String, cents: Long) {
            if (date in first..last) map[date] = (map[date] ?: 0L) + cents
        }
        for (acc in scope) {
            val anchor = acc.initialBalanceDate
            if (anchor != null && anchor in first..last) addDelta(efetDelta, anchor, acc.initialBalanceCents)
        }
        for (move in moves) {
            if (move.accountId !in scopeIds || !anchorOk(move.accountId, move.effectiveDate)) continue
            val signed = if (move.direction == "CREDIT") move.amountCents else -move.amountCents
            if (move.status == "CONFIRMED") {
                val inst = move.installmentId?.let { id -> installments.firstOrNull { it.id == id } }
                if (inst == null || inst.status != "PENDING") addDelta(efetDelta, move.effectiveDate, signed)
                else addDelta(prevDelta, move.effectiveDate, signed)
            }
        }
        // Pendências simples e transferências pendentes (pelos movimentos).
        val transferTxIds = txs.filter { it.kind == "TRANSFER" && it.status == "PENDING" }.map { it.id }.toSet()
        for (move in moves) {
            if (move.transactionId != null && move.transactionId in transferTxIds && move.accountId in scopeIds &&
                anchorOk(move.accountId, move.effectiveDate)) {
                addDelta(prevDelta, move.effectiveDate, if (move.direction == "CREDIT") move.amountCents else -move.amountCents)
            }
        }
        for (tx in txs) {
            if (tx.status != "PENDING" || tx.kind == "TRANSFER") continue
            val accountId = tx.accountId ?: continue
            if (accountId !in scopeIds || !anchorOk(accountId, tx.occurredOn)) continue
            addDelta(prevDelta, tx.occurredOn, if (tx.type == "INCOME") tx.amountCents else -tx.amountCents)
        }
        for (inv in invoices) {
            if (inv.dueDate == null) continue
            val due = max(0L, inv.totalCents - inv.creditFromPrevCents - inv.paidCents)
            if (due > 0) addDelta(prevDelta, inv.dueDate!!, -due)
        }
        // Abertura prevista bruta: efetivado + pendências acumuladas antes do mês.
        var pendingBefore = 0L
        for (move in moves) {
            if (move.accountId !in scopeIds || !anchorOk(move.accountId, move.effectiveDate)) continue
            if (move.effectiveDate >= first) continue
            val inst = move.installmentId?.let { id -> installments.firstOrNull { it.id == id } }
            if (move.status == "CONFIRMED" && inst != null && inst.status == "PENDING") {
                pendingBefore += if (move.direction == "CREDIT") move.amountCents else -move.amountCents
            }
            if (move.transactionId != null && move.transactionId in transferTxIds) {
                pendingBefore += if (move.direction == "CREDIT") move.amountCents else -move.amountCents
            }
        }
        for (tx in txs) {
            if (tx.status != "PENDING" || tx.kind == "TRANSFER") continue
            val accountId = tx.accountId ?: continue
            if (accountId !in scopeIds || !anchorOk(accountId, tx.occurredOn)) continue
            if (tx.occurredOn < first) pendingBefore += if (tx.type == "INCOME") tx.amountCents else -tx.amountCents
        }
        for (inv in invoices) {
            if (inv.dueDate == null || inv.dueDate!! >= first) continue
            val due = max(0L, inv.totalCents - inv.creditFromPrevCents - inv.paidCents)
            if (due > 0) pendingBefore -= due
        }
        val openingPrev = openingEfet + pendingBefore
        val previsto = mutableMapOf<String, Long>()
        val efetivado = mutableMapOf<String, Long>()
        var runEfet = openingEfet
        var runPrev = openingPrev
        for (d in 1..lastDayNumberOf(month)) {
            val date = dayInMonth(month, d)
            runEfet += efetDelta[date] ?: 0L
            runPrev += (efetDelta[date] ?: 0L) + (prevDelta[date] ?: 0L)
            efetivado[date] = runEfet
            previsto[date] = runPrev
        }
        return Dual(openingPrev, openingEfet, previsto, efetivado)
    }
    private fun lastActivityDate(month: String): String? {
        val candidates = mutableListOf<String>()
        txs.filter { it.status != "VOIDED" && it.cardId == null && monthOf(it.occurredOn) == month }
            .forEach { candidates.add(it.occurredOn) }
        for (inv in invoices) {
            val payments = invoicePayments.filter { it.invoiceId == inv.id && it.status == "CONFIRMED" && it.paidOn != null }
            val due = max(0L, inv.totalCents - inv.creditFromPrevCents - inv.paidCents)
            if (due <= 0 && payments.isNotEmpty()) {
                val lastPaid = payments.maxOf { it.paidOn!! }
                if (monthOf(lastPaid) == month) candidates.add(lastPaid)
            } else if (inv.dueDate != null && monthOf(inv.dueDate!!) == month) {
                candidates.add(inv.dueDate!!)
            }
        }
        moves.filter { it.status != "VOIDED" && monthOf(it.effectiveDate) == month }
            .forEach { candidates.add(it.effectiveDate) }
        return candidates.maxOrNull()
    }

    // ---------- orçamento ----------
    private fun categorySubtree(rootId: String): Set<String> {
        val out = mutableSetOf(rootId)
        var grew = true
        while (grew) {
            grew = false
            for (cat in categories) {
                if (cat.parentId != null && cat.parentId in out && out.add(cat.id)) grew = true
            }
        }
        return out
    }
    private fun parseSplit(txId: String): List<Pair<String, Long>> {
        val doc = splitDocs.firstOrNull { it.transactionId == txId } ?: return emptyList()
        val json = doc.splitJson ?: return emptyList()
        if (json.isBlank() || json == "[]") return emptyList()
        val parts = mutableListOf<Pair<String, Long>>()
        // Formato gravado pelo app: [{"categoryId":"...","cents":123}, ...]
        val objRe = Regex("""\{[^{}]*\}""")
        for (m in objRe.findAll(json)) {
            val obj = m.value
            val cat = Regex(""""categoryId"\s*:\s*"([^"]+)"""").find(obj)?.groupValues?.get(1) ?: continue
            val cents = Regex(""""cents"\s*:\s*(-?\d+(?:\.\d+)?)""").find(obj)?.groupValues?.get(1)?.toDoubleOrNull() ?: continue
            parts.add(cat to max(0L, cents.roundToLong()))
        }
        return parts
    }
    private inner class Spend(
        val byCategory: Map<String, Long>, val prevByCategory: Map<String, Long>,
        val efetByCategory: Map<String, Long>,
    )
    private fun monthSpend(month: String): Spend {
        val planAnchorIds = plans.mapNotNull { it.originalTransactionId }.toSet()
        val byCategory = mutableMapOf<String, Long>()
        val prevByCategory = mutableMapOf<String, Long>()
        val efetByCategory = mutableMapOf<String, Long>()
        fun add(catId: String, pending: Long, confirmed: Long) {
            byCategory[catId] = (byCategory[catId] ?: 0L) + pending + confirmed
            prevByCategory[catId] = (prevByCategory[catId] ?: 0L) + pending
            efetByCategory[catId] = (efetByCategory[catId] ?: 0L) + confirmed
        }
        for (tx in txs) {
            if (tx.kind != "SIMPLE" || tx.type != "EXPENSE" || tx.status == "VOIDED") continue
            if (tx.sourceSystem == "INSTALLMENT" || tx.id in planAnchorIds) continue
            if (monthOf(tx.occurredOn) != month || tx.categoryId == null) continue
            if (tx.status == "PENDING") add(tx.categoryId!!, tx.amountCents, 0)
            else add(tx.categoryId!!, 0, tx.amountCents)
        }
        for (plan in plans) {
            val anchor = txById(plan.originalTransactionId) ?: continue
            if (anchor.categoryId == null || monthOf(anchor.occurredOn) != month) continue
            val paid = installments.filter { it.planId == plan.id && it.status == "PAID" }.sumOf { it.amountCents }
            add(anchor.categoryId!!, anchor.amountCents - paid, paid)
        }
        // Split NFC-e: remove da categoria do lançamento (piso zero por mapa)
        // e distribui proporcionalmente entre pendente/confirmado.
        for (tx in txs) {
            if (tx.type != "EXPENSE" || tx.status == "VOIDED" || monthOf(tx.occurredOn) != month) continue
            val split = parseSplit(tx.id)
            if (split.isEmpty()) continue
            val pending = if (tx.status == "PENDING") tx.amountCents else 0L
            val confirmed = if (tx.status == "PENDING") 0L else tx.amountCents
            val cid = tx.categoryId ?: ""
            byCategory[cid] = max(0L, (byCategory[cid] ?: 0L) - pending - confirmed)
            prevByCategory[cid] = max(0L, (prevByCategory[cid] ?: 0L) - pending)
            efetByCategory[cid] = max(0L, (efetByCategory[cid] ?: 0L) - confirmed)
            val total = pending + confirmed
            if (total <= 0) continue
            for ((catId, cents) in split) {
                val share = cents.toDouble() / total
                add(catId, (pending * share).roundToLong(), (confirmed * share).roundToLong())
            }
        }
        return Spend(byCategory, prevByCategory, efetByCategory)
    }
    private fun subtreeSpend(byCategory: Map<String, Long>, rootId: String): Long =
        categorySubtree(rootId).sumOf { byCategory[it] ?: 0L }
    private fun budgetSummary(month: String): BudgetSummary {
        val spend = monthSpend(month)
        val active = budgets.filter { it.isActive }.sortedWith(
            compareBy<Budget>(
                { categoryById(categoryById(it.categoryId)?.parentId)?.name ?: categoryById(it.categoryId)?.name ?: "" },
                { categoryById(it.categoryId)?.name ?: "" },
            )
        )
        val budgetedCatIds = active.map { it.categoryId }.toSet()
        data class Line(var budget: Budget, var label: String, var amount: Long, var spent: Long,
                        var previsto: Long, var efetivado: Long,
                        var partOfParent: Boolean, var synthetic: Boolean, var subs: List<BudgetSub>)
        val lines = mutableListOf<Line>()
        for (budget in active) {
            val cat = categoryById(budget.categoryId)
            val parent = categoryById(cat?.parentId)
            val parentBudgeted = parent != null && parent.id in budgetedCatIds
            val subBudgets = active.filter { categoryById(it.categoryId)?.parentId == budget.categoryId }
            var amount = if (budget.amountCents > 0) budget.amountCents else subBudgets.sumOf { it.amountCents }
            val subtree = categorySubtree(budget.categoryId)
            var spentLine = subtree.sumOf { spend.byCategory[it] ?: 0L }
            var previstoLine = subtree.sumOf { spend.prevByCategory[it] ?: 0L }
            var efetivadoLine = subtree.sumOf { spend.efetByCategory[it] ?: 0L }
            var subs: List<BudgetSub> = categories
                .filter { it.id in subtree && it.id != budget.categoryId }
                .map { sub ->
                    BudgetSub(sub.id, sub.name, spend.byCategory[sub.id] ?: 0L,
                        active.firstOrNull { it.categoryId == sub.id }?.amountCents)
                }
                .filter { it.spentCents > 0 || (it.budgetCents ?: 0) > 0 }
                .sortedByDescending { it.spentCents }
            if (cat != null && cat.name == "Restante" && parent != null) {
                val restanteCats = listOf(parent.id) + categorySubtree(parent.id)
                    .filter { it != parent.id && it != cat.id && it !in budgetedCatIds }
                spentLine += restanteCats.sumOf { spend.byCategory[it] ?: 0L }
                previstoLine += restanteCats.sumOf { spend.prevByCategory[it] ?: 0L }
                efetivadoLine += restanteCats.sumOf { spend.efetByCategory[it] ?: 0L }
                val breakdown = (listOf(cat.id) + restanteCats)
                    .map { cid -> BudgetSub(cid, categoryById(cid)?.name ?: "", spend.byCategory[cid] ?: 0L, null) }
                    .filter { it.spentCents > 0 }
                    .sortedByDescending { it.spentCents }
                if (breakdown.isNotEmpty()) subs = breakdown
            }
            val label = if (parent != null) "${parent.name} ▸ ${cat?.name ?: "Categoria"}" else cat?.name ?: "Categoria"
            lines.add(Line(budget, label, amount, spentLine, previstoLine, efetivadoLine, parentBudgeted, false, subs))
        }
        val previstoTotal = lines.filter { !it.partOfParent }.sumOf { it.previsto }
        val efetivadoTotal = lines.filter { !it.partOfParent }.sumOf { it.efetivado }
        // Cabeçalho sintético: pai sem orçamento próprio com filhos orçados.
        val parentIds = active.mapNotNull { categoryById(it.categoryId)?.parentId }.distinct()
        for (parentId in parentIds) {
            if (parentId in budgetedCatIds) continue
            val parent = categoryById(parentId) ?: continue
            val children = lines.filter { categoryById(it.budget.categoryId)?.parentId == parentId }
            if (children.isEmpty()) continue
            children.forEach { it.partOfParent = true }
            val amount = children.sumOf { it.budget.amountCents }
            val subtree = categorySubtree(parentId)
            val spentLine = subtree.sumOf { spend.byCategory[it] ?: 0L }
            val subs = categories.filter { it.id in subtree && it.id != parentId }
                .map { sub ->
                    BudgetSub(sub.id, sub.name, spend.byCategory[sub.id] ?: 0L,
                        active.firstOrNull { it.categoryId == sub.id }?.amountCents)
                }
                .filter { it.spentCents > 0 || (it.budgetCents ?: 0) > 0 }
                .sortedByDescending { it.spentCents }
            lines.add(Line(
                Budget("cat-$parentId", parentId, amount, true, ""), parent.name, amount, spentLine,
                subtree.sumOf { spend.prevByCategory[it] ?: 0L },
                subtree.sumOf { spend.efetByCategory[it] ?: 0L },
                false, true, subs,
            ))
        }
        val top = lines.filter { !it.partOfParent }
        val budgeted = top.sumOf { it.amount }
        val spentTop = top.sumOf { it.spent }
        val firstMonth = active.mapNotNull { safeMonthOf(it.createdAt) }.minOrNull()
        return BudgetSummary(
            items = lines.map {
                BudgetLine(it.budget.id, it.label, it.amount, it.spent, it.amount - it.spent,
                    if (it.amount > 0) ((it.spent.toDouble() / it.amount) * 100).roundToLong().toInt() else 0,
                    it.partOfParent, it.subs)
            },
            budgetedCents = budgeted, spentCents = spentTop,
            previstoCents = previstoTotal, efetivadoCents = efetivadoTotal,
            remainingCents = budgeted - spentTop, firstMonth = firstMonth,
        )
    }
    private fun budgetCoverage(): Map<String, String> {
        // categoria coberta -> categoria do orçamento (primeira cobertura vence)
        val coverage = linkedMapOf<String, String>()
        for (budget in budgets.filter { it.isActive }) {
            val cat = categoryById(budget.categoryId)
            val roots = mutableListOf(budget.categoryId)
            if (cat?.parentId != null) roots.add(cat.parentId!!)
            for (root in roots) for (id in categorySubtree(root)) {
                if (id !in coverage) coverage[id] = budget.categoryId
            }
        }
        return coverage
    }
    private fun dailyBudgetAdjust(month: String): Map<String, Long> {
        val out = mutableMapOf<String, Long>()
        if (!budgetsOn) return out
        val coverage = budgetCoverage()
        if (coverage.isEmpty()) return out
        val scopeIds = scopeIds().toSet()
        val planAnchorIds = plans.mapNotNull { it.originalTransactionId }.toSet()
        val childParents = txs.mapNotNull { it.parentTransactionId }.toSet()
        val deltas = mutableMapOf<String, Long>()
        for (tx in txs) {
            if (tx.kind != "SIMPLE" || tx.status == "VOIDED" || tx.sourceSystem == "INSTALLMENT") continue
            if (tx.id in planAnchorIds || tx.id in childParents || tx.cardId != null) continue
            if (monthOf(tx.occurredOn) != month) continue
            if (tx.accountId != null && tx.accountId in scopeIds) continue
            if (tx.status != "PENDING") continue // dailyShown só soma o ajuste previsto
            val split = parseSplit(tx.id)
            val budgetedCents = if (split.isNotEmpty()) {
                split.filter { it.first in coverage }.sumOf { it.second }
            } else if (tx.categoryId != null && tx.categoryId in coverage) tx.amountCents else 0L
            if (budgetedCents == 0L) continue
            val signed = if (tx.type == "INCOME") budgetedCents else -budgetedCents
            deltas[tx.occurredOn] = (deltas[tx.occurredOn] ?: 0L) + signed
        }
        var running = 0L
        for (d in 1..lastDayNumberOf(month)) {
            val date = dayInMonth(month, d)
            running += deltas[date] ?: 0L
            out[date] = running
        }
        return out
    }
    private fun futureDueCommitment(month: String): Long {
        val budgetedCatIds = budgets.filter { it.isActive }.map { it.categoryId }.toSet()
        if (budgetedCatIds.isEmpty()) return 0L
        var accountPart = 0L
        for (inst in installments) {
            if (inst.status != "PENDING" || monthOf(inst.dueDate) != month) continue
            val plan = planById(inst.planId) ?: continue
            if (plan.cardId != null || plan.accountId == null) continue
            val anchor = txById(plan.originalTransactionId) ?: continue
            if (monthOf(anchor.occurredOn) >= month) continue
            if (anchor.categoryId == null || anchor.categoryId !in budgetedCatIds) continue
            val move = moves.firstOrNull { it.installmentId == inst.id && it.status == "CONFIRMED" && monthOf(it.effectiveDate) == month }
                ?: continue
            accountPart += if (move.direction == "DEBIT") inst.amountCents else -inst.amountCents
        }
        var cardPart = 0L
        for (inv in invoices) {
            if (inv.dueDate == null || monthOf(inv.dueDate!!) != month) continue
            if (liveStatus(inv) == "PAID") continue
            val open = max(0L, inv.totalCents - inv.creditFromPrevCents - inv.paidCents)
            var sum = 0L
            for (item in invoiceItems.filter { it.invoiceId == inv.id }) {
                val tx = txById(item.transactionId)
                val inst = installments.firstOrNull { it.id == item.installmentId }
                val anchor = inst?.let { planById(it.planId)?.originalTransactionId }?.let { txById(it) }
                val catId = tx?.categoryId ?: anchor?.categoryId
                val boughtOn = tx?.occurredOn ?: anchor?.occurredOn
                if (catId == null || catId !in budgetedCatIds) continue
                if (boughtOn == null || monthOf(boughtOn) >= month) continue
                sum += item.amountCents
            }
            cardPart += min(open, max(0L, sum))
        }
        return max(0L, accountPart) + max(0L, cardPart)
    }

    // ---------- transitória ----------
    private fun paidRatio(invoiceId: String?): Double {
        val inv = invoiceById(invoiceId) ?: return 0.0
        if (liveStatus(inv) == "PAID") return 1.0
        if (inv.totalCents <= 0) return 0.0
        val paid = invoicePayments.filter { it.invoiceId == inv.id && it.status == "CONFIRMED" }.sumOf { it.amountCents }
        return min(1.0, paid.toDouble() / inv.totalCents)
    }
    private fun syncTransitory() {
        if (!budgetsOn) return
        val coverage = budgetCoverage()
        val desired = mutableMapOf<String, Transitory>()
        val planAnchorIds = plans.mapNotNull { it.originalTransactionId }.toSet()
        val childParents = txs.mapNotNull { it.parentTransactionId }.toSet()
        for (tx in txs) {
            if (tx.kind != "SIMPLE" || tx.status == "VOIDED" || tx.cardId == null) continue
            if (tx.sourceSystem == "INSTALLMENT" || tx.id in planAnchorIds || tx.id in childParents) continue
            val split = parseSplit(tx.id)
            val budgetedCents: Long
            val budgetCat: String?
            if (split.isNotEmpty()) {
                val covered = split.filter { it.first in coverage }
                if (covered.isEmpty()) continue
                budgetedCents = covered.sumOf { it.second }
                budgetCat = coverage[covered.first().first]
            } else {
                if (tx.categoryId == null || tx.categoryId !in coverage) continue
                budgetedCents = tx.amountCents
                budgetCat = coverage[tx.categoryId]
            }
            val signed = if (tx.type == "INCOME") -budgetedCents else budgetedCents
            val items = invoiceItems.filter { it.transactionId == tx.id }
            val invoiceId = items.map { it.invoiceId }.maxOrNull()
            val due = invoiceId?.let { invoiceById(it)?.dueDate }
            val open = (signed * (1.0 - paidRatio(invoiceId))).roundToLong()
            val key = "TX:${tx.id}"
            desired[key] = Transitory(nextId("trans"), key, tx.id, null, null, null, tx.categoryId, budgetCat,
                signed, open, tx.occurredOn, due, invoiceId, if (open == 0L) "CLOSED" else "OPEN", null, null)
        }
        for (plan in plans) {
            if (plan.cardId == null) continue
            val anchor = txById(plan.originalTransactionId) ?: continue
            if (anchor.categoryId == null || anchor.categoryId !in coverage) continue
            val startSeq = plan.anchorSequence ?: 1
            for (seqNumber in startSeq..plan.totalInstallments) {
                val physical = installments.firstOrNull { it.planId == plan.id && it.sequenceNumber == seqNumber }
                if (physical != null && physical.status == "CANCELED") continue
                val amount = physical?.amountCents ?: sequenceAmount(plan, seqNumber)
                val signed = if (anchor.type == "INCOME") -amount else amount
                val invoiceId = physical?.invoiceId
                val card = cardById(plan.cardId)
                val due = invoiceId?.let { invoiceById(it)?.dueDate }
                    ?: if (plan.anchorInvoiceMonth != null && card != null && (plan.stepDays ?: 0) <= 0) {
                        dayInMonth(monthAdd(plan.anchorInvoiceMonth!!, (seqNumber - startSeq) * max(1, plan.stepMonths)), card.dueDay)
                    } else physical?.dueDate ?: sequenceDueDate(plan, seqNumber)
                val open = (signed * (1.0 - paidRatio(invoiceId))).roundToLong()
                val key = "PLAN:${plan.id}:$seqNumber"
                desired[key] = Transitory(nextId("trans"), key, anchor.id, plan.id, physical?.id, seqNumber,
                    anchor.categoryId, coverage[anchor.categoryId], signed, open, anchor.occurredOn,
                    due, invoiceId, if (open == 0L) "CLOSED" else "OPEN", null, null)
            }
        }
        var changed = false
        val existingByKey = transitory.associateBy { it.originKey }
        val toDelete = transitory.filter { it.originKey !in desired }
        if (toDelete.isNotEmpty()) changed = true
        transitory.removeAll(toDelete)
        for ((key, want) in desired) {
            val existing = existingByKey[key]
            if (existing == null) {
                if (want.dueDate != null && want.dueDate!! < today) continue
                transitory.add(want); changed = true
            } else {
                val same = existing.transactionId == want.transactionId && existing.planId == want.planId &&
                    existing.installmentId == want.installmentId && existing.sequenceNumber == want.sequenceNumber &&
                    existing.categoryId == want.categoryId && existing.budgetCategoryId == want.budgetCategoryId &&
                    existing.amountCents == want.amountCents && existing.openCents == want.openCents &&
                    existing.purchasedOn == want.purchasedOn && existing.dueDate == want.dueDate &&
                    existing.invoiceId == want.invoiceId && existing.status == want.status
                if (!same) {
                    existing.transactionId = want.transactionId; existing.planId = want.planId
                    existing.installmentId = want.installmentId; existing.sequenceNumber = want.sequenceNumber
                    existing.categoryId = want.categoryId; existing.budgetCategoryId = want.budgetCategoryId
                    existing.amountCents = want.amountCents; existing.openCents = want.openCents
                    existing.purchasedOn = want.purchasedOn; existing.dueDate = want.dueDate
                    existing.invoiceId = want.invoiceId; existing.status = want.status
                    changed = true
                }
            }
        }
        if (changed) markDirty(currentMonth)
    }
    private fun transitoryClosingAdjust(month: String): Long {
        val monthEnd = dayInMonth(month, lastDayNumberOf(month))
        val open = transitory.filter {
            monthOf(it.purchasedOn) == month && (it.dueDate == null || it.dueDate!! > monthEnd)
        }.sumOf { it.openCents }
        return -open
    }

    // ---------- poupança: totais, fechamento, ajuste ----------
    private fun savingsMonthlyTotal(month: String): Long {
        if (!savingsOn) return 0
        val activeIds = savingsPlans.filter { it.isActive }.map { it.id }.toSet()
        val entriesSum = savingsEntries.filter {
            it.month == month && it.kind == "MONTHLY" && (it.planId == null || it.planId in activeIds)
        }.sumOf { it.amountCents }
        if (entriesSum > 0) return entriesSum
        var total = 0L
        for (plan in savingsPlans.filter { it.isActive && it.mode == "MONTHLY" && (it.amountCents ?: 0) > 0 && it.dayOfMonth != null }) {
            val createdMonth = safeMonthOf(plan.createdAt)
            if (createdMonth != null && month < createdMonth) continue
            val date = dayInMonth(month, plan.dayOfMonth!!)
            if (createdMonth == month && date < spDateOfIso(plan.createdAt)) continue
            if (month == currentMonth && date < today) continue
            total += plan.amountCents!!
        }
        return total
    }
    private fun closingPlansDesc() = savingsPlans.filter { it.isActive && it.mode == "CLOSING" }
        .sortedByDescending { it.createdAt }
    private fun closingSinceMonth(): String? =
        savingsPlans.filter { it.isActive && it.mode == "CLOSING" }.minByOrNull { it.createdAt }
            ?.let { safeMonthOf(it.createdAt) }
    private fun remainderBeforeClosing(month: String, closingTxId: String? = null): Long? {
        val row = ledgerRows[month]
        if (row != null) {
            var remainder = row.balanceBeforePrevCents - max(0L, row.budgetRemainingCents) -
                row.wishlistAllocatedCents - row.savingsMonthlyCents
            if (!savingsOn && closingTxId != null) {
                val tx = txById(closingTxId)
                if (tx != null && tx.status == "PENDING") {
                    val scopeIds = scopeIds().toSet()
                    if (tx.accountId != null && tx.accountId in scopeIds) remainder += tx.amountCents
                }
            }
            return remainder
        }
        // Fallback legado completo (mês sem linha do livro).
        val dual = rawDual(month)
        val last = lastActivityDate(month) ?: dayInMonth(month, lastDayNumberOf(month))
        var balance = dual.previsto[last] ?: dual.openingPrevisto
        var budgetRemaining = 0L
        if (budgetsOn) {
            val summary = budgetSummary(month)
            budgetRemaining = summary.remainingCents
            if (month > currentMonth) budgetRemaining = max(0L, budgetRemaining - futureDueCommitment(month))
            if (month < currentMonth) budgetRemaining = 0
            balance += dailyBudgetAdjust(month)[last] ?: 0L
            if (month >= currentMonth) {
                syncTransitory()
                val adjust = transitoryClosingAdjust(month)
                balance += adjust
                budgetRemaining -= adjust
            }
            budgetRemaining = max(0L, budgetRemaining)
        }
        if (savingsOn) balance += dailySavingsAdjust(month)[last] ?: 0L
        var wishAlloc = 0L
        if (wishlistOn && month >= currentMonth) {
            val capacity = max(0L, balance - budgetRemaining)
            wishAlloc = min(capacity, openWishItems().sumOf { max(0L, it.targetCents - it.reservedCents) })
        }
        return balance - budgetRemaining - wishAlloc - savingsMonthlyTotal(month)
    }
    private fun recalcClosing(month: String) {
        val plan = closingPlansDesc().firstOrNull() ?: return
        val entry = savingsEntries.firstOrNull { it.month == month && it.kind == "CLOSING" } ?: return
        val tx = txById(entry.transactionId) ?: return
        if (tx.status != "PENDING") return
        val remainder = remainderBeforeClosing(month, tx.id) ?: return
        if (remainder > 0) {
            if (tx.amountCents != remainder || entry.amountCents != remainder) {
                updateTx(tx) { it.amountCents = remainder }
                moves.filter { it.transactionId == tx.id }.forEach { move ->
                    updateMove(move) { it.amountCents = remainder }
                }
                updateSavingsEntry(entry) { it.amountCents = remainder; it.planId = plan.id }
            }
        } else {
            moves.filter { it.transactionId == tx.id }.forEach { deleteMove(it) }
            deleteSavingsEntry(entry)
            deleteTx(tx)
        }
    }
    private fun savingsOverview(month: String): SavingsSummary {
        recalcClosing(month)
        val activePlans = savingsPlans.filter { it.isActive }
        val activeIds = activePlans.map { it.id }.toSet()
        val entries = savingsEntries.filter { it.month == month }
            .sortedBy { txById(it.transactionId)?.occurredOn ?: it.createdAt }
        val planned = entries.filter { it.planId == null || it.planId in activeIds }.sumOf { it.amountCents }
        val effectedFromEntries = entries.sumOf { entry ->
            val tx = txById(entry.transactionId)
            if (tx != null && tx.status == "CONFIRMED") entry.amountCents else 0L
        }
        val hasClosingEntry = entries.any { it.kind == "CLOSING" }
        var suggestion: Long? = null
        if (closingPlansDesc().isNotEmpty() && !hasClosingEntry) {
            val remainder = remainderBeforeClosing(month)
            if (remainder != null && remainder > 0) suggestion = remainder
        }
        val programado = planned + (suggestion ?: 0L)
        val entryTxIds = savingsEntries.mapNotNull { it.transactionId }.toSet()
        val reserveTxIds = wishReserves.mapNotNull { it.transactionId }.toSet()
        val targetAccountIds = activePlans.mapNotNull { it.targetAccountId }.toSet()
        val extra = txs.filter {
            it.kind == "TRANSFER" && it.status == "CONFIRMED" && monthOf(it.occurredOn) == month &&
                it.transferAccountId != null && it.transferAccountId in targetAccountIds &&
                it.id !in entryTxIds && it.id !in reserveTxIds
        }.sumOf { it.amountCents }
        val effected = effectedFromEntries + extra
        val firstMonth = activePlans.mapNotNull { safeMonthOf(it.createdAt) }.minOrNull()
        return SavingsSummary(
            plannedCents = planned, programadoCents = programado, effectedCents = effected,
            remainingCents = max(0L, programado - effected), closingSuggestionCents = suggestion,
            closingSinceMonth = closingSinceMonth(), planCount = activePlans.size,
            firstMonth = firstMonth,
            hasPendingClosing = entries.any { it.kind == "CLOSING" && txById(it.transactionId)?.status == "PENDING" },
        )
    }
    private fun dailySavingsAdjust(month: String): Map<String, Long> {
        val out = mutableMapOf<String, Long>()
        if (!savingsOn) return out
        val scopeIds = scopeIds().toSet()
        val deltas = mutableMapOf<String, Long>()
        for (entry in savingsEntries.filter { it.month == month }) {
            val tx = txById(entry.transactionId) ?: continue
            if (monthOf(tx.occurredOn) > month) continue
            if (tx.status != "PENDING") continue // dailyShown soma só o ajuste previsto
            val impact = moves.filter { it.transactionId == tx.id && it.accountId in scopeIds }
                .sumOf { if (it.direction == "CREDIT") it.amountCents else -it.amountCents }
            if (impact >= 0) continue
            val date = if (monthOf(tx.occurredOn) < month) dayInMonth(month, 1) else tx.occurredOn
            deltas[date] = (deltas[date] ?: 0L) + impact
        }
        var running = 0L
        for (d in 1..lastDayNumberOf(month)) {
            val date = dayInMonth(month, d)
            running += deltas[date] ?: 0L
            out[date] = running
        }
        return out
    }

    // ---------- Programação ----------
    private fun openWishItems(): List<WishItem> {
        val order = mapOf("PRIORIDADE" to 0, "NECESSARIO" to 1, "DESEJO" to 2)
        return wishItems.filter { it.status == "OPEN" }
            .sortedWith(compareBy<WishItem>({ order[it.classificacao] ?: 9 }, { it.createdAt }))
    }
    private fun reserveMonth(reserve: WishReserve): String {
        val tx = txById(reserve.transactionId)
        return if (tx != null) monthOf(tx.occurredOn) else monthOf(spDateOfIso(reserve.createdAt))
    }
    private fun wishCascade(month: String, capacity: Long, prevAllocs: List<WishAlloc>): List<WishAlloc> {
        val items = openWishItems()
        if (items.isEmpty()) return emptyList()
        val prevByItem = prevAllocs.associateBy { it.itemId }
        data class Need(val item: WishItem, val shortage: Long)
        val needs = mutableListOf<Need>()
        for (item in items) {
            val entryMonth = if (item.startMonth != null && item.startMonth!! > currentMonth) item.startMonth!! else currentMonth
            if (month < entryMonth) continue
            val shortage = if (month == entryMonth) {
                val futureReserved = wishReserves.filter { it.itemId == item.id && reserveMonth(it) > entryMonth }
                    .sumOf { it.amountCents }
                max(0L, item.targetCents - item.reservedCents + futureReserved)
            } else {
                val prev = prevByItem[item.id] ?: continue
                val reservedThisMonth = wishReserves.filter { it.itemId == item.id && reserveMonth(it) == month }
                    .sumOf { it.amountCents }
                max(0L, prev.shortageEndCents - reservedThisMonth)
            }
            if (shortage > 0) needs.add(Need(item, shortage))
        }
        var remainingCapacity = max(0L, capacity)
        val covered = mutableMapOf<String, Long>()
        for (cls in listOf("PRIORIDADE", "NECESSARIO", "DESEJO")) {
            val group = needs.filter { it.item.classificacao == cls && it.shortage > 0 }
            val total = group.sumOf { it.shortage }
            if (total <= 0 || remainingCapacity <= 0) {
                group.forEach { covered[it.item.id] = 0L }
                continue
            }
            val allocTotal = min(remainingCapacity, total)
            // Rateio proporcional sem perder centavos (maiores frações primeiro).
            val exact = group.map { it to allocTotal.toDouble() * it.shortage / total }
            val floors = exact.map { it.first to floor(it.second).toLong() }.toMutableList()
            var rest = allocTotal - floors.sumOf { it.second }
            val byFraction = exact.sortedByDescending { it.second - floor(it.second) }
            var idx = 0
            val extra = mutableMapOf<String, Long>()
            while (rest > 0 && byFraction.isNotEmpty()) {
                val id = byFraction[idx % byFraction.size].first.item.id
                extra[id] = (extra[id] ?: 0L) + 1
                rest--; idx++
            }
            for ((need, base) in floors) covered[need.item.id] = base + (extra[need.item.id] ?: 0L)
            remainingCapacity -= allocTotal
        }
        return needs.map { need ->
            val cov = covered[need.item.id] ?: 0L
            WishAlloc(month, need.item.id, need.item.classificacao, need.shortage, cov, need.shortage - cov)
        }
    }

    // ---------- livro mensal ----------
    private fun syncDirty() {
        val version = settings["ledger_rules_version"]?.toIntOrNull()
        if (version != 11) {
            settings["ledger_rules_version"] = "11"
            dirtyFrom = "0000-00"
        }
        val storedToday = settings["ledger_today_month"]
        if (storedToday != null && storedToday != currentMonth && dirtyFrom != "0000-00") {
            val candidate = monthAdd(storedToday, -1)
            if (candidate < dirtyFrom) dirtyFrom = candidate
        }
        settings["ledger_today_month"] = currentMonth
    }
    private fun computeM0(): String? {
        val candidates = mutableListOf<String>()
        txs.filter { it.status != "VOIDED" }.minOfOrNull { it.occurredOn }?.let { candidates.add(monthOf(it)) }
        budgets.filter { it.isActive }.minOfOrNull { it.createdAt }?.let { safeMonthOf(it)?.let(candidates::add) }
        savingsPlans.filter { it.isActive }.minOfOrNull { it.createdAt }?.let { safeMonthOf(it)?.let(candidates::add) }
        wishItems.filter { it.status == "OPEN" }.minOfOrNull { it.createdAt }?.let { safeMonthOf(it)?.let(candidates::add) }
        if (candidates.isEmpty()) return null
        val floorMonth = monthAdd(currentMonth, -24)
        return maxOf(candidates.min(), floorMonth)
    }
    private fun computeLedgerMonth(month: String, openingPrev: Long, openingEfet: Long): LedgerRow {
        val isCurrentOrFuture = month >= currentMonth
        val dual = rawDual(month)
        val last = lastActivityDate(month)
        val targetDate = last ?: dayInMonth(month, lastDayNumberOf(month))
        var budgetRemainingRaw = 0L
        var budgetAdjust = 0L
        var transitoryAdjust = 0L
        if (budgetsOn) {
            val summary = budgetSummary(month)
            budgetRemainingRaw = summary.remainingCents
            budgetAdjust = dailyBudgetAdjust(month)[targetDate] ?: 0L
            if (isCurrentOrFuture) {
                syncTransitory()
                transitoryAdjust = transitoryClosingAdjust(month)
            }
            if (month > currentMonth) budgetRemainingRaw = max(0L, budgetRemainingRaw - futureDueCommitment(month))
            if (month < currentMonth) budgetRemainingRaw = 0
            if (isCurrentOrFuture && transitoryAdjust != 0L) budgetRemainingRaw -= transitoryAdjust
        }
        val savingsAdjust = if (savingsOn) dailySavingsAdjust(month)[targetDate] ?: 0L else 0L
        val balancePrev = openingPrev + ((dual.previsto[targetDate] ?: dual.openingPrevisto) - dual.openingPrevisto) +
            budgetAdjust + transitoryAdjust + savingsAdjust
        val balanceEfet = openingEfet + ((dual.efetivado[targetDate] ?: dual.openingEfetivado) - dual.openingEfetivado)
        val budgetRemaining = max(0L, budgetRemainingRaw)
        var wishAllocated = 0L
        if (wishlistOn && isCurrentOrFuture) {
            val capacity = max(0L, balancePrev - budgetRemaining)
            val prevAllocs = wishAllocs[monthAdd(month, -1)].orEmpty()
            val allocs = wishCascade(month, capacity, prevAllocs)
            wishAllocs[month] = allocs.toMutableList()
            wishAllocated = allocs.sumOf { it.coveredCents }
        } else {
            wishAllocs[month] = mutableListOf()
        }
        val monthlySavings = savingsMonthlyTotal(month)
        val closingPlan = closingPlansDesc().firstOrNull()
        val closingSince = closingPlan?.let { safeMonthOf(it.createdAt) }
        val closingActive = closingPlan != null && (closingSince == null || month >= closingSince)
        val afterBudget = balancePrev - budgetRemaining
        val wishAlloc = if (isCurrentOrFuture) min(max(0L, afterBudget), max(0L, wishAllocated)) else 0L
        val afterWish = afterBudget - wishAlloc
        val monthlySav = max(0L, monthlySavings)
        val remainder = afterWish - monthlySav
        var closingSavings = 0L
        var closingPrev = remainder
        if (closingActive && remainder > 0) {
            closingSavings = remainder
            closingPrev = 0
        }
        return LedgerRow(
            month = month, openingPrevCents = openingPrev, openingEfetCents = openingEfet,
            targetDate = targetDate, balanceBeforePrevCents = balancePrev,
            balanceBeforeEfetCents = balanceEfet, budgetRemainingCents = budgetRemainingRaw,
            wishlistAllocatedCents = wishAlloc, savingsMonthlyCents = monthlySav,
            savingsClosingCents = closingSavings, closingPrevCents = closingPrev,
            closingEfetCents = balanceEfet,
        )
    }
    private fun ledgerSummary(target: String): LedgerRow? {
        syncDirty()
        val m0 = computeM0() ?: return null
        if (target < m0) return null
        val dirty = dirtyFrom
        if (dirty > target) {
            ledgerRows[target]?.let { return it }
        }
        if (dirty <= target) {
            // Materializa regras/parcelas até o alvo, como o livro atual.
            ensureForecastThrough(target)
            ensureYearlyCycles(target)
            ensureInstallmentsThrough(target)
        }
        val start = if (dirty == "0000-00") m0 else maxOf(dirty, m0)
        var openingPrev: Long
        var openingEfet: Long
        if (start == m0) {
            val dual = rawDual(start)
            openingPrev = dual.openingPrevisto
            openingEfet = dual.openingEfetivado
        } else {
            val prev = ledgerRows[monthAdd(start, -1)]
            if (prev != null) {
                openingPrev = prev.closingPrevCents
                openingEfet = prev.closingEfetCents
            } else {
                val dual = rawDual(start)
                openingPrev = dual.openingPrevisto
                openingEfet = dual.openingEfetivado
            }
        }
        var month = start
        var result: LedgerRow? = null
        var guard = 0
        while (month <= target && guard < 600) {
            guard++
            val row = computeLedgerMonth(month, openingPrev, openingEfet)
            ledgerRows[month] = row
            result = row
            openingPrev = row.closingPrevCents
            openingEfet = row.closingEfetCents
            month = monthAdd(month, 1)
        }
        val nextDirty = monthAdd(target, 1)
        if (dirtyFrom == dirty || dirtyFrom <= target) dirtyFrom = nextDirty
        return result
    }

    // ---------- lista do mês ----------
    private fun txSubtitle(tx: Tx): String {
        val cat = categoryById(tx.categoryId)?.name ?: ""
        val acc = if (tx.type == "TRANSFER") {
            listOfNotNull(accountById(tx.accountId)?.name, accountById(tx.transferAccountId)?.name).joinToString(" → ")
        } else accountById(tx.accountId)?.name ?: cardById(tx.cardId)?.name ?: ""
        return listOf(cat, acc).filter { it.isNotEmpty() }.joinToString(" · ")
    }
    private fun txStatus(tx: Tx): String? = when {
        tx.status == "VOIDED" -> "Excluído"
        tx.type == "TRANSFER" -> if (tx.status == "CONFIRMED") "Transferido" else "A transferir"
        tx.kind != "SIMPLE" || tx.cardId != null -> null
        tx.status == "CONFIRMED" -> if (tx.type == "INCOME") "Recebido" else "Pago"
        tx.type == "EXPENSE" && tx.occurredOn < today -> "Venceu ${ymdToBr(tx.occurredOn).take(5)}"
        else -> if (tx.type == "INCOME") "Não recebido" else "Não pago"
    }
    private fun txShifted(tx: Tx): Boolean {
        if (tx.sourceSystem != "RECURRENCE" && tx.recurrenceRuleId == null) return false
        val rule = rules.firstOrNull { it.id == tx.recurrenceRuleId } ?: return false
        val month = monthOf(tx.occurredOn)
        for (ym in listOf(month, monthAdd(month, -1))) {
            val nominal = dayInMonth(ym, rule.dayOfMonth)
            if (wasShiftedToBusinessDay(nominal, tx.occurredOn)) return true
        }
        if ((rule.stepDays ?: 0) > 0) {
            for (back in listOf(1, 2)) {
                val d = addDays(tx.occurredOn, -back)
                if (d >= rule.startDate && daysBetween(rule.startDate, d) % rule.stepDays!! == 0L &&
                    wasShiftedToBusinessDay(d, tx.occurredOn)) return true
            }
        }
        return false
    }
    private fun installmentShifted(plan: Plan, inst: Installment): Boolean {
        val startSequence = installments.filter { it.planId == plan.id }.minOfOrNull { it.sequenceNumber } ?: return false
        val offset = inst.sequenceNumber - startSequence
        val nominal = if ((plan.stepDays ?: 0) > 0) addDays(plan.firstDueDate, offset * plan.stepDays!!)
            else addMonths(plan.firstDueDate, offset * max(1, plan.stepMonths))
        return wasShiftedToBusinessDay(nominal, inst.dueDate)
    }
    private fun txPrimary(tx: Tx, child: Boolean): String? {
        if (tx.status == "VOIDED" || tx.cardId != null) return null
        if (child && (tx.kind != "SIMPLE" || tx.type == "TRANSFER")) return null
        val done = tx.status == "CONFIRMED"
        return when (tx.type) {
            "TRANSFER" -> if (done) "Desfazer" else "Transferir"
            "INCOME" -> if (tx.kind != "SIMPLE") null else if (done) "Desfazer" else "Receber"
            "EXPENSE" -> if (tx.kind != "SIMPLE") null else if (done) "Desfazer" else "Pagar"
            else -> null
        }
    }
    private fun txLeft(tx: Tx, child: Boolean): List<String> {
        if (child) return emptyList()
        val out = mutableListOf<String>()
        if (tx.status != "VOIDED" && (tx.kind == "SIMPLE" || tx.sourceSystem == "INSTALLMENT" ||
                (tx.kind == "CONSOLIDATED" && tx.sourceSystem != "INSTALLMENT"))) out.add("Alterar")
        out.add("Excluir")
        return out
    }
    private fun txSettled(tx: Tx): Boolean =
        tx.status == "CONFIRMED" && (tx.type == "TRANSFER" ||
            ((tx.type == "INCOME" || tx.type == "EXPENSE") && tx.kind == "SIMPLE" && tx.cardId == null))
    private fun txChild(tx: Tx): FlowChild {
        val plan = plans.firstOrNull { it.originalTransactionId == tx.id }
        val paidCount = plan?.let { p -> installments.count { it.planId == p.id && it.status == "PAID" } } ?: 0
        val hasPill = plan != null && plan.totalInstallments > 1
        return FlowChild(
            id = tx.id, title = tx.description, subtitle = txSubtitle(tx),
            signedCents = when (tx.type) { "INCOME" -> tx.amountCents; "EXPENSE" -> -tx.amountCents; else -> tx.amountCents },
            status = txStatus(tx) ?: "", settled = txSettled(tx),
            fixed = tx.sourceSystem == "RECURRENCE" || tx.recurrenceRuleId != null,
            installmentLabel = if (hasPill) "${paidCount + 1}/${plan!!.totalInstallments}" else null,
            progress = if (hasPill) (paidCount + 1).toFloat() / plan!!.totalInstallments else null,
            shifted = txShifted(tx), primaryLabel = txPrimary(tx, child = true), leftLabels = txLeft(tx, child = true),
        )
    }
    private fun installmentChild(plan: Plan, inst: Installment): FlowChild {
        val anchor = txById(plan.originalTransactionId)
        val isIncome = anchor?.type == "INCOME"
        val paid = inst.status == "PAID"
        val late = !paid && !isIncome && inst.dueDate < today
        return FlowChild(
            id = inst.id, title = anchor?.description ?: "Parcelamento",
            subtitle = accountById(plan.accountId)?.name ?: "",
            signedCents = if (isIncome) inst.amountCents else -inst.amountCents,
            status = when {
                paid -> if (isIncome) "Recebido" else "Pago"
                late -> "Venceu ${ymdToBr(inst.dueDate).take(5)}"
                else -> if (isIncome) "Não recebido" else "Não pago"
            },
            settled = paid, installmentLabel = "${inst.sequenceNumber}/${plan.totalInstallments}",
            progress = inst.sequenceNumber.toFloat() / max(1, plan.totalInstallments),
            shifted = installmentShifted(plan, inst), primaryLabel = null,
            leftLabels = if (isIncome) emptyList() else listOf("Ajuste"),
        )
    }
    private data class GroupMonthData(
        val header: Tx, val occurrences: List<Tx>, val groupInstallments: List<Pair<Plan, Installment>>,
        val children: List<Tx>, val isHeaderMonth: Boolean, val date: String,
    )
    private fun buildGroups(month: String, roots: List<Tx>): Pair<List<GroupMonthData>, Set<String>> {
        fun isHeader(tx: Tx) = tx.kind == "CONSOLIDATED" && tx.sourceSystem != "INSTALLMENT" && tx.parentTransactionId == null
        val headerRows = roots.filter { isHeader(it) }
        val linkedIds = txs.filter { tx ->
            isHeader(tx) && (rules.any { it.groupTransactionId == tx.id } || plans.any { it.groupTransactionId == tx.id })
        }.map { it.id }
        val headerIds = headerRows.map { it.id }.toSet()
        val extra = linkedIds.filter { it !in headerIds }.mapNotNull { txById(it) }
        val pool = headerRows + extra
        val groupIds = (pool.map { it.id } + linkedIds).distinct()
        val result = mutableListOf<GroupMonthData>()
        val occurrenceIds = mutableSetOf<String>()
        for (gid in groupIds) {
            val header = pool.firstOrNull { it.id == gid } ?: continue
            val ruleIds = rules.filter { it.groupTransactionId == gid }.map { it.id }.toSet()
            val occurrences = txs.filter {
                it.recurrenceRuleId != null && it.recurrenceRuleId in ruleIds &&
                    monthOf(it.occurredOn) == month && it.status != "VOIDED"
            }
            val groupPlans = plans.filter { it.groupTransactionId == gid && it.cardId == null && it.accountId != null }
            val groupInsts = groupPlans.flatMap { plan ->
                installments.filter { it.planId == plan.id && it.status != "CANCELED" && monthOf(it.dueDate) == month }
                    .map { plan to it }
            }
            val isHeaderMonth = monthOf(header.occurredOn) == month
            if (!isHeaderMonth && occurrences.isEmpty() && groupInsts.isEmpty()) continue
            val children = if (isHeaderMonth) {
                txs.filter { it.parentTransactionId == gid }
                    .sortedWith(compareByDescending<Tx> { it.type }.thenByDescending { it.amountCents })
            } else emptyList()
            val date = if (isHeaderMonth) header.occurredOn
                else (occurrences.map { it.occurredOn } + groupInsts.map { it.second.dueDate }).minOrNull() ?: header.occurredOn
            occurrences.forEach { occurrenceIds.add(it.id) }
            result.add(GroupMonthData(header, occurrences, groupInsts, children, isHeaderMonth, date))
        }
        return result to occurrenceIds
    }
    private fun groupEntry(group: GroupMonthData): FlowEntry {
        val header = group.header
        val allHeaderChildren = if (group.isHeaderMonth) group.children else emptyList()
        val headerChildren = allHeaderChildren.filter { it.status != "VOIDED" }
        val debits = headerChildren.filter { it.type == "EXPENSE" }.sumOf { it.amountCents } +
            group.occurrences.filter { it.type == "EXPENSE" }.sumOf { it.amountCents } +
            group.groupInstallments.filter { txById(it.first.originalTransactionId)?.type != "INCOME" }.sumOf { it.second.amountCents }
        val credits = headerChildren.filter { it.type == "INCOME" }.sumOf { it.amountCents } +
            group.occurrences.filter { it.type == "INCOME" }.sumOf { it.amountCents } +
            group.groupInstallments.filter { txById(it.first.originalTransactionId)?.type == "INCOME" }.sumOf { it.second.amountCents }
        val saldo = credits - debits
        val eligibleTx = (allHeaderChildren + group.occurrences).filter {
            it.kind == "SIMPLE" && it.cardId == null && it.accountId != null &&
                (it.type == "INCOME" || it.type == "EXPENSE") && it.status != "VOIDED"
        }
        val eligibleCount = eligibleTx.size + group.groupInstallments.size
        val allDone = eligibleCount > 0 &&
            eligibleTx.all { it.status == "CONFIRMED" } &&
            group.groupInstallments.all { it.second.status == "PAID" }
        val settled = header.status != "VOIDED" && allDone
        val itemCount = (if (group.isHeaderMonth) group.children.count { it.status != "VOIDED" } else 0) +
            group.occurrences.size + group.groupInstallments.size
        val pure = group.groupInstallments.isNotEmpty() && group.occurrences.isEmpty() &&
            allHeaderChildren.isEmpty() &&
            group.groupInstallments.any { txById(it.first.originalTransactionId)?.type != "INCOME" }
        val headInst = if (pure) group.groupInstallments
            .filter { txById(it.first.originalTransactionId)?.type != "INCOME" }
            .maxByOrNull { it.first.totalInstallments } else null
        val subtitle = if (headInst != null) {
            val faltam = headInst.first.totalInstallments - headInst.second.sequenceNumber
            "${if (faltam == 1) "falta 1" else "faltam $faltam"} · Saldo do grupo · $itemCount ${if (itemCount == 1) "item" else "itens"}"
        } else "Saldo do grupo · $itemCount ${if (itemCount == 1) "item" else "itens"}"
        val childViews = mutableListOf<Pair<Int, FlowChild>>()
        for (tx in allHeaderChildren + group.occurrences) childViews.add((if (tx.type == "INCOME") 0 else 1) to txChild(tx))
        for ((plan, inst) in group.groupInstallments) {
            val income = txById(plan.originalTransactionId)?.type == "INCOME"
            childViews.add((if (income) 0 else 1) to installmentChild(plan, inst))
        }
        val sortedChildren = childViews.sortedWith(
            compareBy<Pair<Int, FlowChild>> { it.first }
                .thenByDescending { abs(it.second.signedCents) }
                .thenBy { it.second.title.lowercase(Locale.forLanguageTag("pt-BR")) }
        ).map { it.second }
        return FlowEntry(
            id = "group-${header.id}", date = normalizeYmd(group.date), title = header.description,
            subtitle = subtitle, signedCents = saldo, amountText = formatBRL(saldo),
            status = if (settled) when { saldo > 0 -> "Recebido"; saldo < 0 -> "Pago"; else -> "Efetivado" }
                else if (saldo > 0) "Não recebido" else "Não pago",
            settled = settled, income = saldo > 0,
            installmentLabel = headInst?.let { "${it.second.sequenceNumber}/${it.first.totalInstallments}" },
            progress = headInst?.let { it.second.sequenceNumber.toFloat() / max(1, it.first.totalInstallments) },
            children = sortedChildren, expandable = true,
            primaryLabel = if (eligibleCount == 0 || header.status == "VOIDED") null
                else if (allDone) "Desfazer"
                else if (saldo > 0) "Receber saldo"
                else if (saldo < 0) "Pagar saldo" else "Efetivar",
            leftLabels = listOf("Alterar") + (if (pure) listOf("Ajuste") else emptyList()) + listOf("Excluir"),
            searchText = (header.description + " " + sortedChildren.joinToString(" ") { it.title }).lowercase(),
        )
    }
    private fun rootEntry(tx: Tx): FlowEntry {
        val signed = when (tx.type) { "INCOME" -> tx.amountCents; "EXPENSE" -> -tx.amountCents; else -> tx.amountCents }
        val plan = plans.firstOrNull { it.originalTransactionId == tx.id }
        val paidCount = plan?.let { p -> installments.count { it.planId == p.id && it.status == "PAID" } } ?: 0
        val hasPill = plan != null && plan.totalInstallments > 1
        return FlowEntry(
            id = tx.id, date = normalizeYmd(tx.occurredOn), title = tx.description,
            subtitle = txSubtitle(tx), signedCents = signed,
            amountText = when (tx.type) {
                "INCOME" -> "+${formatBRL(tx.amountCents)}"
                "TRANSFER" -> "⇄ ${formatBRL(tx.amountCents)}"
                else -> "−${formatBRL(tx.amountCents)}"
            },
            status = txStatus(tx), settled = txSettled(tx),
            income = tx.type == "INCOME", transfer = tx.type == "TRANSFER",
            fixed = tx.sourceSystem == "RECURRENCE" || tx.recurrenceRuleId != null,
            installmentLabel = if (hasPill) "${paidCount + 1}/${plan!!.totalInstallments}" else null,
            progress = if (hasPill) (paidCount + 1).toFloat() / plan!!.totalInstallments else null,
            shifted = txShifted(tx), primaryLabel = txPrimary(tx, child = false),
            leftLabels = txLeft(tx, child = false),
            searchText = (tx.description + " " + txSubtitle(tx)).lowercase(),
        )
    }
    private fun invoiceEntries(month: String): List<FlowEntry> {
        val out = mutableListOf<FlowEntry>()
        val candidates = invoices.filter { inv ->
            val card = cardById(inv.cardId)
            if (card == null || card.archivedAt != null) return@filter false
            val due = max(0L, inv.totalCents - inv.creditFromPrevCents - inv.paidCents)
            val lastPaid = invoicePayments.filter { it.invoiceId == inv.id && it.status == "CONFIRMED" && it.paidOn != null }
                .maxOfOrNull { it.paidOn!! }
            when {
                due > 0 -> inv.dueDate != null && monthOf(inv.dueDate!!) == month
                inv.paidCents > 0 -> lastPaid != null && monthOf(lastPaid) == month
                else -> inv.dueDate != null && monthOf(inv.dueDate!!) == month
            }
        }.sortedBy { it.dueDate ?: "" }
        for (inv in candidates) {
            val card = cardById(inv.cardId)!!
            val due = max(0L, inv.totalCents - inv.creditFromPrevCents - inv.paidCents)
            val paid = due <= 0 && inv.paidCents > 0
            val partial = inv.paidCents > 0 && due > 0
            val lastPaid = invoicePayments.filter { it.invoiceId == inv.id && it.status == "CONFIRMED" && it.paidOn != null }
                .maxOfOrNull { it.paidOn!! }
            val displayDate = if (paid && lastPaid != null) lastPaid else inv.dueDate ?: dayInMonth(month, 1)
            val items = invoiceItems.filter { it.invoiceId == inv.id }.map { item ->
                val tx = txById(item.transactionId)
                val inst = installments.firstOrNull { it.id == item.installmentId }
                val anchor = inst?.let { planById(it.planId)?.originalTransactionId }?.let { txById(it) }
                val description = tx?.description ?: anchor?.description
                    ?: if (inst != null) "Parcela" else "Lançamento no cartão"
                val date = tx?.occurredOn ?: inst?.dueDate
                val plan = inst?.let { planById(it.planId) }
                Triple(date ?: "", description, FlowChild(
                    id = item.id, title = description,
                    subtitle = date?.let { ymdToBr(it) } ?: "",
                    signedCents = -item.amountCents, status = "", settled = paid,
                    fixed = tx?.sourceSystem == "RECURRENCE",
                    installmentLabel = if (inst != null && plan != null) "${inst.sequenceNumber}/${plan.totalInstallments}" else null,
                    progress = if (inst != null && plan != null) inst.sequenceNumber.toFloat() / max(1, plan.totalInstallments) else null,
                    amountText = "−${formatBRL(item.amountCents)}",
                ))
            }.sortedBy { it.first }.map { it.third }
            val status = when {
                paid || liveStatus(inv) == "PAID" -> "Paga"
                partial || liveStatus(inv) == "PARTIALLY_PAID" -> "Pagamento parcial"
                liveStatus(inv) == "CLOSED" -> "Fechada"
                liveStatus(inv) == "OVERDUE" -> "Vencida"
                else -> "Aberta"
            }
            val subtitle = when {
                paid -> "Paga em ${ymdToBr(lastPaid ?: displayDate).take(5)} · Vence ${ymdToBr(inv.dueDate ?: displayDate).take(5)} · ${items.size} ${if (items.size == 1) "lançamento" else "lançamentos"}"
                partial -> "Vence ${ymdToBr(inv.dueDate ?: displayDate).take(5)} · Falta ${formatBRL(due)} · ${items.size} ${if (items.size == 1) "lançamento" else "lançamentos"}"
                else -> "Vence ${ymdToBr(inv.dueDate ?: displayDate).take(5)} · ${items.size} ${if (items.size == 1) "lançamento" else "lançamentos"}"
            }
            out.add(FlowEntry(
                id = "invoice-${inv.id}", date = normalizeYmd(displayDate),
                title = "Fatura ${card.name}", subtitle = subtitle,
                signedCents = -(if (paid) inv.totalCents else due),
                amountText = "−${formatBRL(if (paid) inv.totalCents else due)}",
                status = status, settled = paid, income = false,
                children = items, expandable = true,
                primaryLabel = if (paid) "Desfazer" else "Pagar fatura",
                leftLabels = listOf("Alterar"),
                searchText = ("Fatura ${card.name} " + items.joinToString(" ") { it.title }).lowercase(),
            ))
        }
        return out
    }
    private fun rootInstallmentEntries(month: String, groupInstIds: Set<String>): List<FlowEntry> {
        val candidates = installments.filter { inst ->
            if (inst.id in groupInstIds || inst.status == "CANCELED" || monthOf(inst.dueDate) != month) return@filter false
            val plan = planById(inst.planId) ?: return@filter false
            plan.cardId == null && plan.accountId != null
        }.sortedBy { it.dueDate }
        return candidates.map { inst ->
            val plan = planById(inst.planId)!!
            val child = installmentChild(plan, inst)
            val isIncome = txById(plan.originalTransactionId)?.type == "INCOME"
            val paid = inst.status == "PAID"
            FlowEntry(
                id = "inst-${inst.id}", date = normalizeYmd(inst.dueDate), title = child.title,
                subtitle = child.subtitle, signedCents = child.signedCents,
                amountText = "${if (isIncome) "+" else "−"}${formatBRL(inst.amountCents)}",
                status = child.status, settled = paid, income = isIncome,
                installmentLabel = child.installmentLabel, progress = child.progress,
                shifted = child.shifted,
                primaryLabel = if (paid) "Desfazer" else if (isIncome) "Receber" else "Pagar",
                leftLabels = listOf("Alterar") + (if (!isIncome) listOf("Ajuste") else emptyList()) +
                    (if (!paid) listOf("Excluir") else emptyList()),
                searchText = (child.title + " " + child.subtitle).lowercase(),
            )
        }
    }

    private fun wishSummary(month: String): WishSummary {
        // Metodologia: capacidade do livro do mês visto.
        val row = ledgerSummary(month)
        val capacity = max(0L, (row?.balanceBeforePrevCents ?: 0L) - max(0L, row?.budgetRemainingCents ?: 0L))
        val items = openWishItems()
        val labels = mapOf("PRIORIDADE" to "Prioridade", "NECESSARIO" to "Necessário", "DESEJO" to "Desejo")
        // Projeção: lê alocações do mês corrente até o alvo, no máximo 12 meses.
        var planAllocs: List<WishAlloc> = emptyList()
        var sim = currentMonth
        for (i in 0 until 12) {
            ledgerSummary(sim)
            val allocs = wishAllocs[sim].orEmpty()
            if (sim == month) planAllocs = allocs
            if (sim >= month) break
            sim = monthAdd(sim, 1)
        }
        if (month < currentMonth || month > monthAdd(currentMonth, 11)) planAllocs = emptyList()
        val lastReserveMonth = wishReserves.groupBy { it.itemId }
            .mapValues { (_, reserves) -> reserves.maxOf { reserveMonth(it) } }
        val classes = listOf("PRIORIDADE", "NECESSARIO", "DESEJO").map { cls ->
            val classItems = items.filter { it.classificacao == cls }
            val allocs = planAllocs.filter { it.classificacao == cls }
            WishClassSummary(
                cls = cls, label = labels[cls] ?: cls,
                totalCents = classItems.sumOf { it.targetCents },
                faltaCents = allocs.sumOf { it.shortageStartCents },
                itemCount = classItems.count { item ->
                    val pronto = item.reservedCents >= item.targetCents
                    val last = lastReserveMonth[item.id]
                    !(pronto && last != null && last < month)
                },
                cabeCents = allocs.sumOf { it.coveredCents },
                items = classItems.map { item ->
                    WishItemView(
                        id = item.id, description = item.description, targetCents = item.targetCents,
                        reservedCents = item.reservedCents,
                        faltaCents = max(0L, item.targetCents - item.reservedCents),
                        pct = if (item.targetCents > 0) ((item.reservedCents.toDouble() / item.targetCents) * 100).roundToLong().toInt() else 0,
                        pronto = item.reservedCents >= item.targetCents,
                    )
                },
            )
        }
        var fimAcumulado = 0
        var mesesTotal: Int? = null
        for (cls in classes) {
            if (cls.itemCount > 0 && capacity > 0) {
                fimAcumulado += ceil(cls.totalCents.toDouble() / capacity).toInt()
                mesesTotal = fimAcumulado
            }
        }
        val message = when {
            classes.none { it.itemCount > 0 } -> null
            mesesTotal != null -> "Para comprar tudo, você demora $mesesTotal ${if (mesesTotal == 1) "mês" else "meses"}."
            else -> "Sem sobra prevista neste mês — nenhuma classificação começa a reservar."
        }
        return WishSummary(
            planoCents = planAllocs.sumOf { it.coveredCents },
            faltaInicioCents = planAllocs.sumOf { it.shortageStartCents },
            capacityCents = capacity,
            totalItems = classes.sumOf { it.itemCount },
            classes = classes, message = message,
        )
    }

    fun monthView(month: String): MonthView {
        maintenance(month)
        // Lista/grupos/faturas/parcelas: foto logo após a manutenção do mês.
        val roots = txs.filter { it.parentTransactionId == null && monthOf(it.occurredOn) == month }
            .sortedWith(compareByDescending<Tx> { it.occurredOn }.thenByDescending { it.occurredAt })
        val (groups, occurrenceIds) = buildGroups(month, roots)
        val groupInstIds = groups.flatMap { g -> g.groupInstallments.map { it.second.id } }.toSet()
        val visibleRoots = roots.filter {
            it.cardId == null && it.sourceSystem != "INSTALLMENT" && it.id !in occurrenceIds &&
                !(it.kind == "CONSOLIDATED" && it.sourceSystem != "INSTALLMENT")
        }
        val entries = mutableListOf<FlowEntry>()
        visibleRoots.forEach { entries.add(rootEntry(it)) }
        groups.forEach { entries.add(groupEntry(it)) }
        val invoiceList = invoiceEntries(month)
        entries.addAll(invoiceList)
        val installmentList = rootInstallmentEntries(month, groupInstIds)
        entries.addAll(installmentList)

        if (budgetsOn) syncTransitory()
        val dual = rawDual(month)
        val ledger = ledgerSummary(month)
        val budget = if (budgetsOn) budgetSummary(month) else null
        val savings = if (savingsOn) savingsOverview(month) else null
        val wish = if (wishlistOn) wishSummary(month) else null
        val budgetAdjust = dailyBudgetAdjust(month)
        val savingsAdjust = dailySavingsAdjust(month)
        val lastActivity = lastActivityDate(month)

        val openDelta = if (ledger != null) ledger.openingPrevCents - dual.openingPrevisto else 0L
        val byDate = entries.groupBy { it.date }
        val dates = (byDate.keys + (lastActivity?.let { listOf(it) } ?: emptyList())).distinct().sortedDescending()
        val days = dates.map { date ->
            var prev = (dual.previsto[date] ?: dual.openingPrevisto) + openDelta +
                (budgetAdjust[date] ?: 0L) + (savingsAdjust[date] ?: 0L)
            if (ledger != null && date == lastActivity) prev = ledger.closingPrevCents
            val adjust = (budgetAdjust[date] ?: 0L) + (savingsAdjust[date] ?: 0L)
            FlowDay(
                date = date,
                prevCents = if (showDaily) prev else null,
                efetCents = if (showDaily) dual.efetivado[date] ?: dual.openingEfetivado else null,
                adjustCents = adjust,
                entries = byDate[date].orEmpty(),
            )
        }
        return MonthView(
            month = month, days = days, lastActivityDate = lastActivity, ledger = ledger,
            openingPrevCents = ledger?.openingPrevCents ?: dual.openingPrevisto,
            openingEfetCents = dual.openingEfetivado,
            showDaily = showDaily, budgetsOn = budgetsOn, savingsOn = savingsOn, wishlistOn = wishlistOn,
            budget = budget, savings = savings, wish = wish,
            showBudgetCard = budgetsOn && (budget?.firstMonth == null || month >= budget.firstMonth),
            showSavingsCard = savingsOn && (savings?.firstMonth == null || month >= savings.firstMonth),
            rootCount = visibleRoots.size, groupCount = groups.size,
            invoiceCount = invoiceList.size, installmentCount = installmentList.size,
        )
    }

    /** Resumo textual para a prova numérica fora da tela (sem dado pessoal além dos números). */
    fun debugSummary(month: String): String {
        val view = monthView(month)
        val sb = StringBuilder()
        sb.appendLine("MES $month raizes=${view.rootCount} grupos=${view.groupCount} faturas=${view.invoiceCount} parcelas=${view.installmentCount} ultima=${view.lastActivityDate}")
        view.ledger?.let {
            sb.appendLine("LIVRO aberturaPrev=${it.openingPrevCents} aberturaEfet=${it.openingEfetCents} alvo=${it.targetDate} antesPrev=${it.balanceBeforePrevCents} antesEfet=${it.balanceBeforeEfetCents} orcRestante=${it.budgetRemainingCents} wish=${it.wishlistAllocatedCents} poupMensal=${it.savingsMonthlyCents} poupFech=${it.savingsClosingCents} fechPrev=${it.closingPrevCents} fechEfet=${it.closingEfetCents}")
        } ?: sb.appendLine("LIVRO null")
        view.budget?.let {
            sb.appendLine("ORCAMENTO orcado=${it.budgetedCents} gasto=${it.spentCents} falta=${it.remainingCents} previsto=${it.previstoCents} efetivado=${it.efetivadoCents}")
            for (item in it.items) sb.appendLine("ORC_ITEM ${item.label} orcado=${item.amountCents} gasto=${item.spentCents} falta=${item.remainingCents} parte=${item.partOfParent}")
        }
        for (day in view.days.sortedBy { it.date }) {
            sb.appendLine("DIA ${day.date} prev=${day.prevCents} efet=${day.efetCents} ajuste=${day.adjustCents}")
            for (entry in day.entries) {
                sb.appendLine("ENTRADA ${entry.date} ${entry.title} valor=${entry.signedCents} selo=${entry.status} filhos=${entry.children.size}")
            }
        }
        return sb.toString()
    }
}
