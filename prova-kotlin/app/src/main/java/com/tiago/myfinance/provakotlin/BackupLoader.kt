package com.tiago.myfinance.provakotlin

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import java.io.File

/*
 * Importação da cópia do backup na prova Kotlin.
 *
 * O arquivo escolhido pelo usuário é copiado para o armazenamento interno
 * desta prova e aberto com OPEN_READONLY. Nenhum dado real vai embutido no
 * APK: sem escolher um backup, a tela fica vazia pedindo a cópia.
 */

internal data class LoadedBackup(
    val snapshot: Snapshot,
    val fileName: String,
)

internal object BackupLoader {
    private const val INTERNAL_NAME = "backup-importado.db"
    private const val SUPPORTED_USER_VERSION = 93

    private val columns: Map<String, List<String>> = linkedMapOf(
        "accounts" to listOf("id", "name", "type", "initial_balance_cents", "initial_balance_date", "include_in_general_balance", "archived_at", "target_cents"),
        "cards" to listOf("id", "name", "last_four_digits", "closing_day", "due_day", "linked_account_id", "archived_at", "limit_cents"),
        "categories" to listOf("id", "name", "parent_id", "color_hex", "icon", "direction", "archived_at"),
        "transactions" to listOf("id", "kind", "type", "amount_cents", "occurred_on", "occurred_at", "description", "category_id", "account_id", "transfer_account_id", "card_id", "source_system", "external_ref_id", "recurrence_rule_id", "status", "parent_transaction_id", "payment_hold"),
        "financial_moves" to listOf("id", "transaction_id", "installment_id", "invoice_payment_id", "account_id", "direction", "amount_cents", "effective_date", "status"),
        "installment_plans" to listOf("id", "original_transaction_id", "total_installments", "mode", "total_cents", "fixed_amount_cents", "first_due_date", "card_id", "account_id", "group_transaction_id", "step_months", "step_days", "repeat_yearly", "repeat_root_id", "anchor_sequence", "anchor_due_date", "anchor_amount_cents", "last_amount_cents", "anchor_invoice_month", "materialized_through"),
        "installments" to listOf("id", "plan_id", "sequence_number", "amount_cents", "due_date", "invoice_id", "status"),
        "recurrence_rules" to listOf("id", "description", "type", "amount_cents", "day_of_month", "start_date", "end_date", "account_id", "card_id", "is_active", "category_id", "group_transaction_id", "invoice_month_offset", "step_months", "step_days"),
        "recurrence_exclusions" to listOf("rule_id", "occurred_month"),
        "invoices" to listOf("id", "card_id", "reference_month", "period_start", "period_end", "due_date", "total_cents", "paid_cents", "credit_from_prev_cents", "status"),
        "invoice_items" to listOf("id", "invoice_id", "transaction_id", "installment_id", "amount_cents"),
        "invoice_payments" to listOf("id", "invoice_id", "from_account_id", "amount_cents", "paid_on", "status"),
        "budgets" to listOf("id", "category_id", "amount_cents", "is_active", "created_at"),
        "nfce_documents" to listOf("transaction_id", "budget_split_json"),
        "budget_transitory_entries" to listOf("id", "origin_key", "transaction_id", "plan_id", "installment_id", "sequence_number", "category_id", "budget_category_id", "amount_cents", "open_cents", "purchased_on", "due_date", "invoice_id", "status", "closed_on", "paid_on"),
        "savings_plans" to listOf("id", "mode", "amount_cents", "day_of_month", "source_account_id", "target_account_id", "is_active", "created_at"),
        "savings_entries" to listOf("id", "plan_id", "month", "kind", "amount_cents", "status", "transaction_id", "created_at"),
        "wishlist_items" to listOf("id", "classificacao", "description", "target_cents", "reserved_cents", "status", "created_at", "start_month"),
        "wishlist_reserves" to listOf("id", "item_id", "amount_cents", "transaction_id", "created_at"),
        "month_ledger" to listOf("month", "opening_prev_cents", "opening_efet_cents", "target_date", "balance_before_prev_cents", "balance_before_efet_cents", "budget_remaining_cents", "wishlist_allocated_cents", "savings_monthly_cents", "savings_closing_cents", "closing_prev_cents", "closing_efet_cents"),
        "month_ledger_wishlist" to listOf("month", "item_id", "classificacao", "shortage_start_cents", "covered_cents", "shortage_end_cents"),
        "app_settings" to listOf("key", "value"),
    )

    private val settingKeys = listOf(
        "fluxo_saldo_por_dia", "orcamentos_ativado", "poupanca_ativado", "wishlist_na_home",
        "ledger_dirty_from", "ledger_rules_version", "ledger_today_month",
    )

    fun internalFile(context: Context): File = File(context.filesDir, INTERNAL_NAME)

    fun hasImported(context: Context): Boolean = internalFile(context).let { it.exists() && it.length() > 0 }

    fun importFrom(context: Context, uri: Uri): LoadedBackup {
        val target = internalFile(context)
        val temp = File(context.filesDir, "$INTERNAL_NAME.tmp")
        context.contentResolver.openInputStream(uri)?.use { input ->
            temp.outputStream().use { output -> input.copyTo(output) }
        } ?: error("Não consegui abrir o arquivo escolhido.")
        try {
            val loaded = read(temp)
            if (target.exists()) target.delete()
            if (!temp.renameTo(target)) {
                temp.copyTo(target, overwrite = true)
                temp.delete()
            }
            return loaded.copy(fileName = displayName(context, uri))
        } catch (e: Exception) {
            temp.delete()
            throw e
        }
    }

    fun loadImported(context: Context): LoadedBackup = read(internalFile(context))

    private fun displayName(context: Context, uri: Uri): String {
        var name: String? = null
        try {
            context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) name = cursor.getString(0)
            }
        } catch (_: Exception) {
            // Nome é só exibição; a cópia já foi validada.
        }
        return name ?: "backup escolhido"
    }

    private fun read(file: File): LoadedBackup {
        if (!file.exists() || file.length() < 100) error("Arquivo vazio ou muito pequeno para ser um backup do MyFinance.")
        file.inputStream().use { input ->
            val header = ByteArray(16)
            val read = input.read(header)
            val magic = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)
            if (read < 16 || !header.contentEquals(magic)) {
                error("Este arquivo não é o banco do MyFinance. Escolha a cópia do backup exportada pelo app.")
            }
        }
        val db = SQLiteDatabase.openDatabase(file.absolutePath, null, SQLiteDatabase.OPEN_READONLY)
        try {
            val version = db.rawQuery("PRAGMA user_version", null).use { cursor ->
                if (cursor.moveToFirst()) cursor.getInt(0) else 0
            }
            if (version > SUPPORTED_USER_VERSION) {
                error("Backup de uma versão mais nova do MyFinance (banco $version). Atualize a prova antes de comparar.")
            }
            if (version < SUPPORTED_USER_VERSION) {
                error("Backup de uma versão antiga do MyFinance (banco $version). Abra o app atual uma vez, exporte de novo e escolha a cópia nova.")
            }
            val integrity = db.rawQuery("PRAGMA quick_check", null).use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else ""
            }
            if (integrity != "ok") error("A cópia escolhida está danificada (conferência: $integrity).")
            validateSchema(db)
            val rows = mutableMapOf<String, List<Row>>()
            for ((table, cols) in columns) {
                rows[table] = readTable(db, table, cols)
            }
            return LoadedBackup(Snapshot.fromRows(version, rows), "backup importado")
        } finally {
            db.close()
        }
    }

    private fun validateSchema(db: SQLiteDatabase) {
        for ((table, cols) in columns) {
            val existing = mutableSetOf<String>()
            db.rawQuery("PRAGMA table_info($table)", null).use { cursor ->
                val nameIdx = cursor.getColumnIndex("name")
                while (cursor.moveToNext()) existing.add(cursor.getString(nameIdx))
            }
            if (existing.isEmpty()) error("Falta a tabela $table nesta cópia. Ela não parece um backup completo do MyFinance.")
            val missing = cols.filter { it !in existing }
            if (missing.isNotEmpty()) error("Faltam campos em $table: ${missing.joinToString(", ")}.")
        }
    }

    private fun readTable(db: SQLiteDatabase, table: String, cols: List<String>): List<Row> {
        val sql = if (table == "app_settings") {
            val marks = settingKeys.joinToString(",") { "?" }
            "SELECT ${cols.joinToString(",")} FROM $table WHERE key IN ($marks) ORDER BY rowid"
        } else {
            "SELECT ${cols.joinToString(",")} FROM $table ORDER BY rowid"
        }
        val args = if (table == "app_settings") settingKeys.toTypedArray() else null
        val out = mutableListOf<Row>()
        db.rawQuery(sql, args).use { cursor ->
            while (cursor.moveToNext()) {
                val row = mutableMapOf<String, String?>()
                cols.forEachIndexed { index, col ->
                    row[col] = if (cursor.isNull(index)) null else cursor.getString(index)
                }
                out.add(row)
            }
        }
        return out
    }
}
