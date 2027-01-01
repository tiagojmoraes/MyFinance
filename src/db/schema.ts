/**
 * SCHEMA BASELINE v122 (faxina 2026-12-31, autorizada por Tiago).
 * Banco novo nasce direto aqui; banco antigo é reconciliado
 * estruturalmente (cria tabela/coluna/índice/trigger que falta,
 * nunca apaga dado). As 122 migrations antigas — inclusive SQL
 * com dado pessoal — saíram do código. Migration nova entra em
 * MIGRATIONS (src/db/migrations.ts) com versão > 122.
 */

export const BASELINE_VERSION = 122;

export const BASELINE_TABLES_SQL = /* sql */ `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('CHECKING','SAVINGS','CASH')),
  initial_balance_cents INTEGER NOT NULL DEFAULT 0,
  -- v20: data âncora do saldo inicial (NULL = vale "desde sempre", regra antiga).
  -- O valor é o saldo NO INÍCIO do dia informado; lançamentos anteriores a ele
  -- já estão DENTRO do saldo e não somam de novo.
  initial_balance_date TEXT,
  include_in_general_balance INTEGER NOT NULL DEFAULT 1,
  -- v54: amarração com o OFX do banco — código FEBRABAN (ex. 341 = Itaú) e
  -- últimos 4 dígitos da conta (ACCTID). Preenchidos no cadastro/importação.
  bank_code TEXT,
  bank_acct_last4 TEXT,
  archived_at TEXT
, target_cents INTEGER);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT
);
CREATE TABLE IF NOT EXISTS bank_messages (
  id TEXT PRIMARY KEY NOT NULL,
  sender TEXT,
  body TEXT NOT NULL,
  received_at TEXT NOT NULL,
  tx_date TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  kind TEXT NOT NULL CHECK (kind IN ('DEBIT','CREDIT')),
  description TEXT,
  payment_method TEXT CHECK (payment_method IN ('DEBITO','CREDITO')),
  card_final TEXT,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','LANCADO','DESCARTADA')),
  transaction_id TEXT REFERENCES transactions(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budget_transitory_entries (
  id TEXT PRIMARY KEY NOT NULL,
  origin_key TEXT NOT NULL UNIQUE,
  transaction_id TEXT,
  plan_id TEXT,
  installment_id TEXT,
  sequence_number INTEGER,
  category_id TEXT,
  budget_category_id TEXT,
  amount_cents INTEGER NOT NULL,
  open_cents INTEGER NOT NULL,
  purchased_on TEXT NOT NULL,
  due_date TEXT,
  invoice_id TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  closed_on TEXT,
  paid_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budget_versions (
  id TEXT PRIMARY KEY NOT NULL,
  budget_id TEXT NOT NULL REFERENCES budgets(id),
  effective_month TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (budget_id, effective_month)
);
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  last_four_digits TEXT,
  closing_day INTEGER NOT NULL CHECK (closing_day BETWEEN 1 AND 31),
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  linked_account_id TEXT REFERENCES accounts(id),
  -- v99: banco emissor do cartão (FEBRABAN), separado da conta que paga.
  bank_code TEXT,
  archived_at TEXT,
  limit_cents INTEGER
);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES categories(id),
  color_hex TEXT,
  -- v62: icon/direction (v7.1) + archived_at (v17) já no schema novo
  icon TEXT,
  direction TEXT NOT NULL DEFAULT 'BOTH',
  archived_at TEXT
);
CREATE TABLE IF NOT EXISTS financial_moves (
  id TEXT PRIMARY KEY NOT NULL,
  transaction_id TEXT REFERENCES transactions(id) ON DELETE RESTRICT,
  installment_id TEXT REFERENCES installments(id) ON DELETE RESTRICT,
  invoice_payment_id TEXT REFERENCES invoice_payments(id) ON DELETE RESTRICT,
  account_id TEXT REFERENCES accounts(id),
  direction TEXT NOT NULL CHECK (direction IN ('DEBIT','CREDIT')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  effective_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('CONFIRMED','VOIDED')),
  CHECK ((transaction_id IS NOT NULL) + (installment_id IS NOT NULL) + (invoice_payment_id IS NOT NULL) = 1)
);
CREATE TABLE IF NOT EXISTS installment_plans (
  id TEXT PRIMARY KEY NOT NULL,
  original_transaction_id TEXT UNIQUE REFERENCES transactions(id),
  total_installments INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('DIVIDE_TOTAL','FIXED_PER_MONTH')),
  total_cents INTEGER,
  fixed_amount_cents INTEGER,
  first_due_date TEXT NOT NULL,
  card_id TEXT REFERENCES cards(id),
  account_id TEXT REFERENCES accounts(id),
  group_transaction_id TEXT REFERENCES transactions(id),
  -- v68 "Repetir": cadência das parcelas (mesma semântica das contas fixas).
  step_months INTEGER NOT NULL DEFAULT 1,
  step_days INTEGER, repeat_yearly INTEGER NOT NULL DEFAULT 0, repeat_root_id TEXT, anchor_sequence INTEGER, anchor_due_date TEXT, anchor_amount_cents INTEGER, last_amount_cents INTEGER, anchor_invoice_month TEXT, materialized_through TEXT,
  CHECK ((card_id IS NOT NULL) + (account_id IS NOT NULL) = 1)
);
CREATE TABLE IF NOT EXISTS installments (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT NOT NULL REFERENCES installment_plans(id) ON DELETE RESTRICT,
  sequence_number INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  invoice_id TEXT REFERENCES invoices(id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PAID','CANCELED'))
, group_header_id TEXT);
CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  transaction_id TEXT REFERENCES transactions(id),
  installment_id TEXT REFERENCES installments(id),
  amount_cents INTEGER NOT NULL,
  CHECK ((transaction_id IS NOT NULL) + (installment_id IS NOT NULL) = 1)
);
CREATE TABLE IF NOT EXISTS invoice_payments (
  id TEXT PRIMARY KEY NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  from_account_id TEXT REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL,
  paid_on TEXT,
  method TEXT,
  status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','VOIDED'))
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY NOT NULL,
  card_id TEXT NOT NULL REFERENCES cards(id),
  reference_month TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  due_date TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  credit_from_prev_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED','PARTIALLY_PAID','PAID','OVERDUE'))
);
CREATE TABLE IF NOT EXISTS month_group_agreements (
            plan_id TEXT PRIMARY KEY,
            origin_plan_id TEXT,
            origin_rule_id TEXT,
            origin_tx_id TEXT
          );
CREATE TABLE IF NOT EXISTS month_group_headers (
            header_id TEXT PRIMARY KEY,
            month TEXT NOT NULL,
            origin_plan_id TEXT,
            origin_rule_id TEXT,
            origin_tx_id TEXT
          );
CREATE TABLE IF NOT EXISTS month_group_optouts (
            origin_key TEXT NOT NULL,
            month TEXT NOT NULL,
            PRIMARY KEY (origin_key, month)
          );
CREATE TABLE IF NOT EXISTS month_ledger (
  month TEXT PRIMARY KEY NOT NULL,
  opening_prev_cents INTEGER NOT NULL,
  opening_efet_cents INTEGER NOT NULL,
  target_date TEXT NOT NULL,
  balance_before_prev_cents INTEGER NOT NULL,
  balance_before_efet_cents INTEGER NOT NULL,
  budget_remaining_cents INTEGER NOT NULL,
  wishlist_allocated_cents INTEGER NOT NULL,
  savings_monthly_cents INTEGER NOT NULL,
  savings_closing_cents INTEGER NOT NULL,
  closing_prev_cents INTEGER NOT NULL,
  closing_efet_cents INTEGER NOT NULL,
  rules_version INTEGER NOT NULL,
  computed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS month_ledger_wishlist (
  month TEXT NOT NULL REFERENCES month_ledger(month) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  classificacao TEXT NOT NULL CHECK (classificacao IN ('PRIORIDADE','NECESSARIO','DESEJO')),
  shortage_start_cents INTEGER NOT NULL,
  covered_cents INTEGER NOT NULL,
  shortage_end_cents INTEGER NOT NULL,
  PRIMARY KEY (month, item_id)
);
CREATE TABLE IF NOT EXISTS nfce_documents (
  access_key TEXT PRIMARY KEY NOT NULL CHECK (length(access_key) = 44),
  store_name TEXT,
  issued_at TEXT,
  amount_paid_cents INTEGER,
  gross_total_cents INTEGER,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  parse_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (parse_status IN ('PENDING','HEADER_ONLY','PARTIAL','COMPLETE','FAILED')),
  needs_review INTEGER NOT NULL DEFAULT 0,
  transaction_id TEXT REFERENCES transactions(id),
  cnpj TEXT,
  source_url TEXT,
  created_at TEXT,
  -- v100: split congelado de orçamento da NF (classificação tardia não recalcula)
  budget_split_json TEXT
);
CREATE TABLE IF NOT EXISTS nfce_item_ignores (
  id TEXT PRIMARY KEY NOT NULL,
  cnpj TEXT,
  ean TEXT,
  store_product_code TEXT,
  description_norm TEXT NOT NULL,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS nfce_items (
  id TEXT PRIMARY KEY NOT NULL,
  access_key TEXT NOT NULL REFERENCES nfce_documents(access_key),
  line_number INTEGER NOT NULL,
  description TEXT,
  ean_extracted TEXT,
  store_product_code TEXT,
  qty REAL,
  unit_original TEXT,
  total_cents INTEGER,
  -- v98: valor unitário lido da nota (Vl. Unit. / Vl. Unitário); null = não veio na página
  unit_price_cents INTEGER,
  -- v33: desconto do ITEM (Valor do Desconto); o total_cents continua bruto
  discount_cents INTEGER,
  product_id TEXT REFERENCES products_catalog(id),
  -- v62: log da decisão v37 já no schema novo
  match_type TEXT,
  match_score REAL,
  status TEXT NOT NULL DEFAULT 'PARSED' CHECK (status IN ('PARSED','ERROR','IGNORED')),
  stock_applied INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS nfce_store_categories (
  cnpj TEXT PRIMARY KEY NOT NULL,
  category_id TEXT REFERENCES categories(id),
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS nfce_unit_conversions (
            unit_token TEXT PRIMARY KEY,
            base_unit TEXT NOT NULL,
            factor REAL NOT NULL,
            confirmed INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT
          );
CREATE TABLE IF NOT EXISTS nfce_unit_exceptions (
            unit_token TEXT NOT NULL,
            scope_key TEXT NOT NULL,
            product_id TEXT,
            base_unit TEXT NOT NULL,
            factor REAL NOT NULL,
            updated_at TEXT,
            PRIMARY KEY (unit_token, scope_key)
          );
CREATE TABLE IF NOT EXISTS ofx_imports (
  id TEXT PRIMARY KEY NOT NULL,
  content_hash_sha256 TEXT UNIQUE NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  imported_at TEXT NOT NULL,
  lines_processed INTEGER NOT NULL,
  errors_json TEXT
);
CREATE TABLE IF NOT EXISTS ofx_statement_lines (
  id TEXT PRIMARY KEY NOT NULL,
  import_id TEXT NOT NULL REFERENCES ofx_imports(id),
  fitid TEXT NOT NULL,
  posted_on TEXT,
  amount_cents INTEGER,
  memo TEXT,
  matched_transaction_id TEXT REFERENCES transactions(id),
  match_status TEXT NOT NULL DEFAULT 'UNPROCESSED' CHECK (match_status IN ('UNPROCESSED','MATCHED_AUTO','AMBIGUOUS','NEW_TX'))
);
CREATE TABLE IF NOT EXISTS pantry_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products_catalog(id),
  delta_base INTEGER NOT NULL,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('PURCHASE_NFCE','PURCHASE_MANUAL','CONSUMPTION','WASTE','CORRECTION')),
  nfce_item_id TEXT REFERENCES nfce_items(id),
  transaction_id TEXT REFERENCES transactions(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pantry_stock (
  product_id TEXT PRIMARY KEY REFERENCES products_catalog(id),
  quantity_base INTEGER NOT NULL DEFAULT 0 CHECK (quantity_base >= 0),
  low_threshold_base INTEGER,
  last_movement_at TEXT
);
CREATE TABLE IF NOT EXISTS pluggy_dismissed (
  pluggy_tx_id TEXT PRIMARY KEY NOT NULL,
  dismissed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS product_aliases (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products_catalog(id),
  alias_text TEXT,
  store_name TEXT,
  store_product_code TEXT,
  cnpj TEXT,
  match_count INTEGER NOT NULL DEFAULT 0,
  last_matched_at TEXT
);
CREATE TABLE IF NOT EXISTS product_eans (
  ean TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products_catalog(id),
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS products_catalog (
  id TEXT PRIMARY KEY NOT NULL,
  ean TEXT UNIQUE,
  name TEXT NOT NULL,
  brand TEXT,
  category_id TEXT REFERENCES categories(id),
  base_unit TEXT CHECK (base_unit IN ('G','ML','UN')),
  origin TEXT NOT NULL DEFAULT 'USER' CHECK (origin IN ('USER','NFCE')),
  pantry_policy TEXT NOT NULL DEFAULT 'ASK' CHECK (pantry_policy IN ('ALWAYS','ASK','NEVER')),
  -- v100: Com controle / Sem controle (Despensa e Lista de Compra)
  stock_control INTEGER NOT NULL DEFAULT 0,
  -- v100: ATIVO / INATIVO (aposentadoria no Catálogo — não remove da Despensa por saldo)
  status TEXT NOT NULL DEFAULT 'ATIVO' CHECK (status IN ('ATIVO','INATIVO'))
);
CREATE TABLE IF NOT EXISTS recurrence_exclusions (
  rule_id TEXT NOT NULL REFERENCES recurrence_rules(id),
  occurred_month TEXT NOT NULL,
  PRIMARY KEY (rule_id, occurred_month)
);
CREATE TABLE IF NOT EXISTS recurrence_rules (
  id TEXT PRIMARY KEY NOT NULL,
  description TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('INCOME','EXPENSE')),
  amount_cents INTEGER NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('MONTHLY')),
  day_of_month INTEGER NOT NULL CHECK (day_of_month BETWEEN 1 AND 31),
  start_date TEXT NOT NULL,
  end_date TEXT,
  account_id TEXT REFERENCES accounts(id),
  card_id TEXT REFERENCES cards(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  category_id TEXT REFERENCES categories(id),
  group_transaction_id TEXT REFERENCES transactions(id),
  invoice_month_offset INTEGER NOT NULL DEFAULT 0,
  -- v68 "Repetir": cadência da conta fixa — step_months (1=mensal, 2=bimestral,
  -- 3=trimestral, 6=semestral, 12=anual) ou step_days (7=semanal). NULL/1 = mensal.
  step_months INTEGER NOT NULL DEFAULT 1,
  step_days INTEGER
);
CREATE TABLE IF NOT EXISTS savings_entries (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT REFERENCES savings_plans(id),
  month TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('MONTHLY','CLOSING')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL DEFAULT 'FORECAST' CHECK (status IN ('FORECAST','EFFECTED')),
  transaction_id TEXT REFERENCES transactions(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS savings_plans (
  id TEXT PRIMARY KEY NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('MONTHLY','CLOSING')),
  amount_cents INTEGER,
  day_of_month INTEGER,
  source_account_id TEXT REFERENCES accounts(id),
  target_account_id TEXT REFERENCES accounts(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shopping_list_items (
  id TEXT PRIMARY KEY NOT NULL,
  list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products_catalog(id),
  qty_base INTEGER NOT NULL CHECK (qty_base > 0)
);
CREATE TABLE IF NOT EXISTS shopping_lists (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED'))
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('SIMPLE','CONSOLIDATED')),
  type TEXT NOT NULL CHECK (type IN ('INCOME','EXPENSE','TRANSFER')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  occurred_on TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  description TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id),
  account_id TEXT REFERENCES accounts(id),
  transfer_account_id TEXT REFERENCES accounts(id),
  card_id TEXT REFERENCES cards(id),
  source_system TEXT NOT NULL CHECK (source_system IN ('MANUAL','OFX_BANK','OFX_CARD','NFCE','RECURRENCE','INSTALLMENT')),
  external_ref_id TEXT,
  recurrence_rule_id TEXT REFERENCES recurrence_rules(id),
  status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('PENDING','CONFIRMED','VOIDED')),
  parent_transaction_id TEXT REFERENCES transactions(id)
, payment_hold INTEGER NOT NULL DEFAULT 0, anticipated_installments INTEGER, anticipated_discount_cents INTEGER);
CREATE TABLE IF NOT EXISTS wishlist_items (
  id TEXT PRIMARY KEY NOT NULL,
  classificacao TEXT NOT NULL CHECK (classificacao IN ('PRIORIDADE','NECESSARIO','DESEJO')),
  description TEXT NOT NULL,
  target_cents INTEGER NOT NULL CHECK (target_cents > 0),
  link TEXT,
  reserved_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','BOUGHT')),
  bought_transaction_id TEXT REFERENCES transactions(id),
  created_at TEXT NOT NULL
, start_month TEXT);
CREATE TABLE IF NOT EXISTS wishlist_reserves (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES wishlist_items(id) ON DELETE CASCADE,
  from_account_id TEXT NOT NULL REFERENCES accounts(id),
  to_account_id TEXT NOT NULL REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  is_poupanca INTEGER NOT NULL DEFAULT 0,
  transaction_id TEXT NOT NULL REFERENCES transactions(id),
  created_at TEXT NOT NULL
);
`;

export const BASELINE_INDEXES_SQL = /* sql */ `
CREATE INDEX IF NOT EXISTS idx_aliases_cnpj_code
           ON product_aliases (cnpj, store_product_code)
          WHERE store_product_code IS NOT NULL AND cnpj IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_aliases_product ON product_aliases (product_id);
CREATE INDEX IF NOT EXISTS idx_bank_messages_status ON bank_messages(status, received_at);
CREATE INDEX IF NOT EXISTS idx_budget_versions_budget
  ON budget_versions(budget_id, effective_month);
CREATE INDEX IF NOT EXISTS idx_cat_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_fm_effective_date ON financial_moves(effective_date);
CREATE INDEX IF NOT EXISTS idx_fm_installment ON financial_moves(installment_id);
CREATE INDEX IF NOT EXISTS idx_fm_invoice_payment ON financial_moves(invoice_payment_id);
CREATE INDEX IF NOT EXISTS idx_fm_transaction ON financial_moves(transaction_id);
CREATE INDEX IF NOT EXISTS idx_inst_due_date ON installments(due_date);
CREATE INDEX IF NOT EXISTS idx_inst_group_header
            ON installments(group_header_id);
CREATE INDEX IF NOT EXISTS idx_inst_invoice ON installments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_inst_plan_status ON installments(plan_id, status);
CREATE INDEX IF NOT EXISTS idx_inst_status_due ON installments(status, due_date);
CREATE INDEX IF NOT EXISTS idx_inv_card_month ON invoices(card_id, reference_month);
CREATE INDEX IF NOT EXISTS idx_inv_due_date ON invoices(due_date);
CREATE INDEX IF NOT EXISTS idx_inv_due_status ON invoices(due_date, status);
CREATE INDEX IF NOT EXISTS idx_inv_item_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_inv_item_tx ON invoice_items(transaction_id);
CREATE INDEX IF NOT EXISTS idx_inv_pay_invoice ON invoice_payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_ledger_product_time ON pantry_ledger(product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_month_ledger_wishlist_month
  ON month_ledger_wishlist(month);
CREATE INDEX IF NOT EXISTS idx_move_account_date_status ON financial_moves(account_id, effective_date, status);
CREATE INDEX IF NOT EXISTS idx_nfce_docs_date ON nfce_documents(created_at);
CREATE INDEX IF NOT EXISTS idx_nfce_ignores_cnpj_code ON nfce_item_ignores(cnpj, store_product_code);
CREATE INDEX IF NOT EXISTS idx_nfce_ignores_cnpj_desc ON nfce_item_ignores(cnpj, description_norm);
CREATE INDEX IF NOT EXISTS idx_nfce_ignores_cnpj_ean ON nfce_item_ignores(cnpj, ean);
CREATE INDEX IF NOT EXISTS idx_nfce_items_pending_code
  ON nfce_items(store_product_code)
  WHERE status = 'PARSED' AND product_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_nfce_items_pending_ean
  ON nfce_items(ean_extracted)
  WHERE status = 'PARSED' AND product_id IS NULL AND ean_extracted IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_nfce_items_product_ean
  ON nfce_items(product_id, ean_extracted)
  WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pantry_ledger_created ON pantry_ledger(created_at);
CREATE INDEX IF NOT EXISTS idx_pantry_stock_product ON pantry_stock(product_id);
CREATE INDEX IF NOT EXISTS idx_plans_account ON installment_plans(account_id);
CREATE INDEX IF NOT EXISTS idx_plans_card ON installment_plans(card_id);
CREATE INDEX IF NOT EXISTS idx_plans_group ON installment_plans(group_transaction_id);
CREATE INDEX IF NOT EXISTS idx_product_eans_product ON product_eans(product_id);
CREATE INDEX IF NOT EXISTS idx_rules_card_active ON recurrence_rules(card_id, is_active);
CREATE INDEX IF NOT EXISTS idx_rules_group ON recurrence_rules(group_transaction_id);
CREATE INDEX IF NOT EXISTS idx_savings_month ON savings_entries(month);
CREATE INDEX IF NOT EXISTS idx_savings_tx ON savings_entries(transaction_id);
CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list
  ON shopping_list_items(list_id);
CREATE INDEX IF NOT EXISTS idx_trans_acc_amt_date ON transactions(account_id, amount_cents, occurred_on);
CREATE INDEX IF NOT EXISTS idx_transitory_plan ON budget_transitory_entries(plan_id);
CREATE INDEX IF NOT EXISTS idx_transitory_status_due ON budget_transitory_entries(status, due_date);
CREATE INDEX IF NOT EXISTS idx_transitory_tx ON budget_transitory_entries(transaction_id);
CREATE INDEX IF NOT EXISTS idx_tx_account_date ON transactions(account_id, occurred_on);
CREATE INDEX IF NOT EXISTS idx_tx_card_date ON transactions(card_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_tx_kind_source ON transactions(kind, source_system);
CREATE INDEX IF NOT EXISTS idx_tx_occurred_on ON transactions(occurred_on);
CREATE INDEX IF NOT EXISTS idx_tx_parent ON transactions(parent_transaction_id);
CREATE INDEX IF NOT EXISTS idx_tx_recurrence_date ON transactions(recurrence_rule_id, occurred_on);
CREATE INDEX IF NOT EXISTS idx_tx_status_date ON transactions(status, occurred_on);
CREATE INDEX IF NOT EXISTS idx_unit_exc_product
            ON nfce_unit_exceptions(product_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_reserves_dest ON wishlist_reserves(to_account_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_reserves_item ON wishlist_reserves(item_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_reserves_tx ON wishlist_reserves(transaction_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_status ON wishlist_items(status, classificacao);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alias_cnpj_code
  ON product_aliases(cnpj, store_product_code) WHERE cnpj IS NOT NULL AND store_product_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_alias_store_code
  ON product_aliases(store_name, store_product_code) WHERE store_product_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_category ON budgets(category_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inst_plan_seq ON installments(plan_id, sequence_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_item_inst ON invoice_items(installment_id) WHERE installment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_item_tx ON invoice_items(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_card_month ON invoices(card_id, reference_month);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_nfce_item
  ON pantry_ledger(nfce_item_id) WHERE nfce_item_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_nfce_doc_transaction
  ON nfce_documents(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_nfce_item_line ON nfce_items(access_key, line_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ofx_line_fitid ON ofx_statement_lines(import_id, fitid);
CREATE UNIQUE INDEX IF NOT EXISTS uq_savings_closing
  ON savings_entries(month) WHERE kind = 'CLOSING';
CREATE UNIQUE INDEX IF NOT EXISTS uq_savings_monthly
  ON savings_entries(plan_id, month) WHERE kind = 'MONTHLY' AND plan_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shopping_list_item
  ON shopping_list_items(list_id, product_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tx_source_ref
  ON transactions(source_system, external_ref_id) WHERE external_ref_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_accounts_del
AFTER DELETE ON accounts
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_accounts_ins
AFTER INSERT ON accounts
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_accounts_upd
AFTER UPDATE ON accounts
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_budget_versions_del
AFTER DELETE ON budget_versions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_budget_versions_ins
AFTER INSERT ON budget_versions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_budget_versions_upd
AFTER UPDATE ON budget_versions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_budgets_del
AFTER DELETE ON budgets
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_budgets_ins
AFTER INSERT ON budgets
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_budgets_upd
AFTER UPDATE ON budgets
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_cards_del
AFTER DELETE ON cards
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_cards_ins
AFTER INSERT ON cards
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_cards_upd
AFTER UPDATE ON cards
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_categories_del
AFTER DELETE ON categories
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_categories_ins
AFTER INSERT ON categories
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_categories_upd
AFTER UPDATE ON categories
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_financial_moves_del
AFTER DELETE ON financial_moves
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_financial_moves_ins
AFTER INSERT ON financial_moves
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_financial_moves_upd
AFTER UPDATE ON financial_moves
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_installment_plans_del
AFTER DELETE ON installment_plans
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_installment_plans_ins
AFTER INSERT ON installment_plans
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_installment_plans_upd
AFTER UPDATE ON installment_plans
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_installments_del
AFTER DELETE ON installments
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_installments_ins
AFTER INSERT ON installments
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_installments_upd
AFTER UPDATE ON installments
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoice_items_del
AFTER DELETE ON invoice_items
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoice_items_ins
AFTER INSERT ON invoice_items
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoice_items_upd
AFTER UPDATE ON invoice_items
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoice_payments_del
AFTER DELETE ON invoice_payments
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoice_payments_ins
AFTER INSERT ON invoice_payments
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoice_payments_upd
AFTER UPDATE ON invoice_payments
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoices_del
AFTER DELETE ON invoices
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoices_ins
AFTER INSERT ON invoices
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_invoices_upd
AFTER UPDATE ON invoices
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_nfce_documents_del
AFTER DELETE ON nfce_documents
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_nfce_documents_ins
AFTER INSERT ON nfce_documents
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_nfce_documents_upd
AFTER UPDATE ON nfce_documents
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_recurrence_exclusions_del
AFTER DELETE ON recurrence_exclusions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_recurrence_exclusions_ins
AFTER INSERT ON recurrence_exclusions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_recurrence_exclusions_upd
AFTER UPDATE ON recurrence_exclusions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_recurrence_rules_del
AFTER DELETE ON recurrence_rules
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_recurrence_rules_ins
AFTER INSERT ON recurrence_rules
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_recurrence_rules_upd
AFTER UPDATE ON recurrence_rules
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_savings_entries_del
AFTER DELETE ON savings_entries
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_savings_entries_ins
AFTER INSERT ON savings_entries
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_savings_entries_upd
AFTER UPDATE ON savings_entries
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_savings_plans_del
AFTER DELETE ON savings_plans
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_savings_plans_ins
AFTER INSERT ON savings_plans
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_savings_plans_upd
AFTER UPDATE ON savings_plans
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_transactions_del
AFTER DELETE ON transactions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_transactions_ins
AFTER INSERT ON transactions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_transactions_upd
AFTER UPDATE ON transactions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_wishlist_items_del
AFTER DELETE ON wishlist_items
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_wishlist_items_ins
AFTER INSERT ON wishlist_items
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_wishlist_items_upd
AFTER UPDATE ON wishlist_items
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_wishlist_reserves_del
AFTER DELETE ON wishlist_reserves
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_wishlist_reserves_ins
AFTER INSERT ON wishlist_reserves
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_counter_wishlist_reserves_upd
AFTER UPDATE ON wishlist_reserves
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_accounts_delete
AFTER DELETE ON accounts
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN EXISTS (SELECT 1 FROM transactions WHERE account_id = OLD.id OR transfer_account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM financial_moves WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM installment_plans WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM savings_plans WHERE source_account_id = OLD.id OR target_account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM cards WHERE linked_account_id = OLD.id)
                THEN '0000-00' ELSE (CASE WHEN OLD.initial_balance_cents <> 0 AND OLD.include_in_general_balance = 1
                  AND OLD.initial_balance_date IS NULL THEN '0000-00'
                WHEN OLD.initial_balance_cents <> 0 AND OLD.include_in_general_balance = 1
                  AND substr(OLD.initial_balance_date, 1, 7) < substr(date('now', '-3 hours'), 1, 7)
                  THEN substr(OLD.initial_balance_date, 1, 7)
                ELSE substr(date('now', '-3 hours'), 1, 7) END) END) < value THEN (CASE WHEN EXISTS (SELECT 1 FROM transactions WHERE account_id = OLD.id OR transfer_account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM financial_moves WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM installment_plans WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM savings_plans WHERE source_account_id = OLD.id OR target_account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM cards WHERE linked_account_id = OLD.id)
                THEN '0000-00' ELSE (CASE WHEN OLD.initial_balance_cents <> 0 AND OLD.include_in_general_balance = 1
                  AND OLD.initial_balance_date IS NULL THEN '0000-00'
                WHEN OLD.initial_balance_cents <> 0 AND OLD.include_in_general_balance = 1
                  AND substr(OLD.initial_balance_date, 1, 7) < substr(date('now', '-3 hours'), 1, 7)
                  THEN substr(OLD.initial_balance_date, 1, 7)
                ELSE substr(date('now', '-3 hours'), 1, 7) END) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_accounts_insert
AFTER INSERT ON accounts
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN NEW.initial_balance_cents <> 0 AND NEW.include_in_general_balance = 1
                  AND NEW.initial_balance_date IS NULL THEN '0000-00'
                WHEN NEW.initial_balance_cents <> 0 AND NEW.include_in_general_balance = 1
                  AND substr(NEW.initial_balance_date, 1, 7) < substr(date('now', '-3 hours'), 1, 7)
                  THEN substr(NEW.initial_balance_date, 1, 7)
                ELSE substr(date('now', '-3 hours'), 1, 7) END) < value THEN (CASE WHEN NEW.initial_balance_cents <> 0 AND NEW.include_in_general_balance = 1
                  AND NEW.initial_balance_date IS NULL THEN '0000-00'
                WHEN NEW.initial_balance_cents <> 0 AND NEW.include_in_general_balance = 1
                  AND substr(NEW.initial_balance_date, 1, 7) < substr(date('now', '-3 hours'), 1, 7)
                  THEN substr(NEW.initial_balance_date, 1, 7)
                ELSE substr(date('now', '-3 hours'), 1, 7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_accounts_update
AFTER UPDATE ON accounts
FOR EACH ROW
WHEN OLD.initial_balance_cents IS NOT NEW.initial_balance_cents
  OR OLD.initial_balance_date IS NOT NEW.initial_balance_date
  OR OLD.include_in_general_balance IS NOT NEW.include_in_general_balance
  OR OLD.archived_at IS NOT NEW.archived_at
  OR OLD.type IS NOT NEW.type
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_appsettings_insert
AFTER INSERT ON app_settings
FOR EACH ROW
WHEN NEW.key IN ('orcamentos_ativado','poupanca_ativado','wishlist_na_home')
BEGIN
  UPDATE app_settings
     SET value = '0000-00'
   WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_appsettings_update
AFTER UPDATE ON app_settings
FOR EACH ROW
WHEN NEW.key IN ('orcamentos_ativado','poupanca_ativado','wishlist_na_home')
     AND COALESCE(OLD.value,'') <> COALESCE(NEW.value,'')
BEGIN
  UPDATE app_settings
     SET value = '0000-00'
   WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_budget_versions_delete
AFTER DELETE ON budget_versions
FOR EACH ROW
BEGIN
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN OLD.effective_month < value THEN OLD.effective_month
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_budget_versions_insert
AFTER INSERT ON budget_versions
FOR EACH ROW
BEGIN
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN NEW.effective_month < value THEN NEW.effective_month
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_budget_versions_update
AFTER UPDATE ON budget_versions
FOR EACH ROW
WHEN OLD.amount_cents IS NOT NEW.amount_cents
  OR OLD.is_active IS NOT NEW.is_active
  OR OLD.is_deleted IS NOT NEW.is_deleted
  OR OLD.effective_month IS NOT NEW.effective_month
BEGIN
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN MIN(OLD.effective_month, NEW.effective_month) < value
      THEN MIN(OLD.effective_month, NEW.effective_month)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_cards_delete
AFTER DELETE ON cards
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN EXISTS (SELECT 1 FROM invoices WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM transactions WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM installment_plans WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE card_id = OLD.id)
                THEN '0000-00' ELSE substr(date('now', '-3 hours'), 1, 7) END) < value THEN (CASE WHEN EXISTS (SELECT 1 FROM invoices WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM transactions WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM installment_plans WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE card_id = OLD.id)
                THEN '0000-00' ELSE substr(date('now', '-3 hours'), 1, 7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_cards_insert
AFTER INSERT ON cards
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (substr(date('now', '-3 hours'), 1, 7)) < value THEN (substr(date('now', '-3 hours'), 1, 7))
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_cards_update
AFTER UPDATE ON cards
FOR EACH ROW
WHEN OLD.closing_day IS NOT NEW.closing_day
  OR OLD.due_day IS NOT NEW.due_day
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_categories_delete
AFTER DELETE ON categories
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN EXISTS (SELECT 1 FROM transactions WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM budgets WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM categories WHERE parent_id = OLD.id)
                THEN '0000-00' ELSE substr(date('now', '-3 hours'), 1, 7) END) < value THEN (CASE WHEN EXISTS (SELECT 1 FROM transactions WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM budgets WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM categories WHERE parent_id = OLD.id)
                THEN '0000-00' ELSE substr(date('now', '-3 hours'), 1, 7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_categories_insert
AFTER INSERT ON categories
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN NEW.name = 'Restante' AND NEW.parent_id IS NOT NULL THEN '0000-00' ELSE substr(date('now', '-3 hours'), 1, 7) END) < value THEN (CASE WHEN NEW.name = 'Restante' AND NEW.parent_id IS NOT NULL THEN '0000-00' ELSE substr(date('now', '-3 hours'), 1, 7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_categories_update
AFTER UPDATE ON categories
FOR EACH ROW
WHEN OLD.parent_id IS NOT NEW.parent_id
  OR OLD.direction IS NOT NEW.direction
  OR (OLD.name IS NOT NEW.name AND (OLD.name = 'Restante' OR NEW.name = 'Restante'))
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_financial_moves_del
AFTER DELETE ON financial_moves
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(OLD.effective_date,1,7) IS NOT NULL AND substr(OLD.effective_date,1,7) < value THEN substr(OLD.effective_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_financial_moves_ins
AFTER INSERT ON financial_moves
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(NEW.effective_date,1,7) IS NOT NULL AND substr(NEW.effective_date,1,7) < value THEN substr(NEW.effective_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_financial_moves_update
AFTER UPDATE ON financial_moves
FOR EACH ROW
BEGIN
  UPDATE app_settings
     SET value = CASE
       WHEN value = '0000-00' THEN value
       WHEN substr(NEW.effective_date,1,7) IS NOT NULL AND substr(NEW.effective_date,1,7) < value THEN substr(NEW.effective_date,1,7)
       WHEN substr(OLD.effective_date,1,7) IS NOT NULL AND substr(OLD.effective_date,1,7) < value THEN substr(OLD.effective_date,1,7)
       ELSE value
     END
   WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_installment_plans_del
AFTER DELETE ON installment_plans
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(OLD.first_due_date,1,7) IS NOT NULL AND substr(OLD.first_due_date,1,7) < value THEN substr(OLD.first_due_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_installment_plans_ins
AFTER INSERT ON installment_plans
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(NEW.first_due_date,1,7) IS NOT NULL AND substr(NEW.first_due_date,1,7) < value THEN substr(NEW.first_due_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_installment_plans_upd
AFTER UPDATE ON installment_plans
FOR EACH ROW
WHEN OLD.original_transaction_id IS NOT NEW.original_transaction_id
  OR OLD.total_installments IS NOT NEW.total_installments
  OR OLD.mode IS NOT NEW.mode
  OR OLD.total_cents IS NOT NEW.total_cents
  OR OLD.fixed_amount_cents IS NOT NEW.fixed_amount_cents
  OR OLD.first_due_date IS NOT NEW.first_due_date
  OR OLD.card_id IS NOT NEW.card_id
  OR OLD.account_id IS NOT NEW.account_id
  OR OLD.group_transaction_id IS NOT NEW.group_transaction_id
  OR OLD.step_months IS NOT NEW.step_months
  OR OLD.step_days IS NOT NEW.step_days
  OR OLD.repeat_yearly IS NOT NEW.repeat_yearly
  OR OLD.repeat_root_id IS NOT NEW.repeat_root_id
  OR OLD.anchor_sequence IS NOT NEW.anchor_sequence
  OR OLD.anchor_due_date IS NOT NEW.anchor_due_date
  OR OLD.anchor_amount_cents IS NOT NEW.anchor_amount_cents
  OR OLD.last_amount_cents IS NOT NEW.last_amount_cents
  OR OLD.anchor_invoice_month IS NOT NEW.anchor_invoice_month
BEGIN
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(NEW.first_due_date,1,7) IS NOT NULL AND substr(NEW.first_due_date,1,7) < value THEN substr(NEW.first_due_date,1,7)
    WHEN substr(OLD.first_due_date,1,7) IS NOT NULL AND substr(OLD.first_due_date,1,7) < value THEN substr(OLD.first_due_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_installments_del
AFTER DELETE ON installments
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(OLD.due_date,1,7) IS NOT NULL AND substr(OLD.due_date,1,7) < value THEN substr(OLD.due_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_installments_ins
AFTER INSERT ON installments
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(NEW.due_date,1,7) IS NOT NULL AND substr(NEW.due_date,1,7) < value THEN substr(NEW.due_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_installments_update
AFTER UPDATE ON installments
FOR EACH ROW
BEGIN
  UPDATE app_settings
     SET value = CASE
       WHEN value = '0000-00' THEN value
       WHEN substr(NEW.due_date,1,7) IS NOT NULL AND substr(NEW.due_date,1,7) < value THEN substr(NEW.due_date,1,7)
       WHEN substr(OLD.due_date,1,7) IS NOT NULL AND substr(OLD.due_date,1,7) < value THEN substr(OLD.due_date,1,7)
       ELSE value
     END
   WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoice_items_delete
AFTER DELETE ON invoice_items
FOR EACH ROW
BEGIN
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN COALESCE((SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id), '0000-00') < value
      THEN COALESCE((SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id), '0000-00')
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoice_items_insert
AFTER INSERT ON invoice_items
FOR EACH ROW
BEGIN
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN COALESCE((SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id), '0000-00') < value
      THEN COALESCE((SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id), '0000-00')
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoice_items_update
AFTER UPDATE ON invoice_items
FOR EACH ROW
BEGIN
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE
            WHEN (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id) IS NULL
              OR (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id) IS NULL
              THEN '0000-00'
            WHEN (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id)
               <= (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id)
              THEN (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id)
            ELSE (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id)
          END) < value
      THEN (CASE
            WHEN (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id) IS NULL
              OR (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id) IS NULL
              THEN '0000-00'
            WHEN (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id)
               <= (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id)
              THEN (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = NEW.invoice_id)
            ELSE (SELECT substr(COALESCE(due_date, period_end),1,7) FROM invoices WHERE id = OLD.invoice_id)
          END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoice_payments_del
AFTER DELETE ON invoice_payments
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END) IS NOT NULL AND (CASE WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END) < value THEN (CASE WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoice_payments_ins
AFTER INSERT ON invoice_payments
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) ELSE '9999-12' END) IS NOT NULL AND (CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) ELSE '9999-12' END) < value THEN (CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) ELSE '9999-12' END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoice_payments_upd
AFTER UPDATE ON invoice_payments
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END) IS NOT NULL AND (CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END) < value THEN (CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoices_del
AFTER DELETE ON invoices
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END) IS NOT NULL AND (CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END) < value THEN (CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoices_ins
AFTER INSERT ON invoices
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END) IS NOT NULL AND (CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END) < value THEN (CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_invoices_update
AFTER UPDATE ON invoices
FOR EACH ROW
BEGIN
  UPDATE app_settings
     SET value = CASE
       WHEN value = '0000-00' THEN value
       WHEN (CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END) IS NOT NULL AND (CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END) < value THEN (CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END)
       WHEN (CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END) IS NOT NULL AND (CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END) < value THEN (CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END)
       ELSE value
     END
   WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_recurrence_exclusions_del
AFTER DELETE ON recurrence_exclusions
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN OLD.occurred_month IS NOT NULL AND OLD.occurred_month < value THEN OLD.occurred_month
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_recurrence_exclusions_ins
AFTER INSERT ON recurrence_exclusions
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN NEW.occurred_month IS NOT NULL AND NEW.occurred_month < value THEN NEW.occurred_month
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_recurrence_exclusions_upd
AFTER UPDATE ON recurrence_exclusions
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN NEW.occurred_month <= OLD.occurred_month THEN NEW.occurred_month ELSE OLD.occurred_month END) IS NOT NULL AND (CASE WHEN NEW.occurred_month <= OLD.occurred_month THEN NEW.occurred_month ELSE OLD.occurred_month END) < value THEN (CASE WHEN NEW.occurred_month <= OLD.occurred_month THEN NEW.occurred_month ELSE OLD.occurred_month END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_recurrence_rules_del
AFTER DELETE ON recurrence_rules
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(OLD.start_date,1,7) IS NOT NULL AND substr(OLD.start_date,1,7) < value THEN substr(OLD.start_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_recurrence_rules_ins
AFTER INSERT ON recurrence_rules
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(NEW.start_date,1,7) IS NOT NULL AND substr(NEW.start_date,1,7) < value THEN substr(NEW.start_date,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_recurrence_rules_upd
AFTER UPDATE ON recurrence_rules
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN substr(NEW.start_date,1,7) <= substr(OLD.start_date,1,7) THEN substr(NEW.start_date,1,7) ELSE substr(OLD.start_date,1,7) END) IS NOT NULL AND (CASE WHEN substr(NEW.start_date,1,7) <= substr(OLD.start_date,1,7) THEN substr(NEW.start_date,1,7) ELSE substr(OLD.start_date,1,7) END) < value THEN (CASE WHEN substr(NEW.start_date,1,7) <= substr(OLD.start_date,1,7) THEN substr(NEW.start_date,1,7) ELSE substr(OLD.start_date,1,7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_savings_entries_del
AFTER DELETE ON savings_entries
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN OLD.month IS NOT NULL AND OLD.month < value THEN OLD.month
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_savings_entries_ins
AFTER INSERT ON savings_entries
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN NEW.month IS NOT NULL AND NEW.month < value THEN NEW.month
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_savings_entries_upd
AFTER UPDATE ON savings_entries
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN NEW.month <= OLD.month THEN NEW.month ELSE OLD.month END) IS NOT NULL AND (CASE WHEN NEW.month <= OLD.month THEN NEW.month ELSE OLD.month END) < value THEN (CASE WHEN NEW.month <= OLD.month THEN NEW.month ELSE OLD.month END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_savings_plans_delete
AFTER DELETE ON savings_plans
FOR EACH ROW
BEGIN

  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_savings_plans_insert
AFTER INSERT ON savings_plans
FOR EACH ROW
BEGIN

  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_savings_plans_update
AFTER UPDATE ON savings_plans
FOR EACH ROW
WHEN OLD.mode IS NOT NEW.mode
  OR OLD.amount_cents IS NOT NEW.amount_cents
  OR OLD.day_of_month IS NOT NEW.day_of_month
  OR OLD.source_account_id IS NOT NEW.source_account_id
  OR OLD.target_account_id IS NOT NEW.target_account_id
  OR OLD.is_active IS NOT NEW.is_active
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_transactions_del
AFTER DELETE ON transactions
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(OLD.occurred_on,1,7) IS NOT NULL AND substr(OLD.occurred_on,1,7) < value THEN substr(OLD.occurred_on,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_transactions_ins
AFTER INSERT ON transactions
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(NEW.occurred_on,1,7) IS NOT NULL AND substr(NEW.occurred_on,1,7) < value THEN substr(NEW.occurred_on,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_transactions_update
AFTER UPDATE ON transactions
FOR EACH ROW
BEGIN
  UPDATE app_settings
     SET value = CASE
       WHEN value = '0000-00' THEN value
       WHEN substr(NEW.occurred_on,1,7) IS NOT NULL AND substr(NEW.occurred_on,1,7) < value THEN substr(NEW.occurred_on,1,7)
       WHEN substr(OLD.occurred_on,1,7) IS NOT NULL AND substr(OLD.occurred_on,1,7) < value THEN substr(OLD.occurred_on,1,7)
       ELSE value
     END
   WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_wishlist_items_delete
AFTER DELETE ON wishlist_items
FOR EACH ROW
BEGIN

  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_wishlist_items_insert
AFTER INSERT ON wishlist_items
FOR EACH ROW
BEGIN

  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_wishlist_items_update
AFTER UPDATE ON wishlist_items
FOR EACH ROW
WHEN OLD.classificacao IS NOT NEW.classificacao
  OR OLD.target_cents IS NOT NEW.target_cents
  OR OLD.reserved_cents IS NOT NEW.reserved_cents
  OR OLD.status IS NOT NEW.status
  OR OLD.bought_transaction_id IS NOT NEW.bought_transaction_id
  OR OLD.start_month IS NOT NEW.start_month
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_wishlist_reserves_del
AFTER DELETE ON wishlist_reserves
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(OLD.created_at,1,7) IS NOT NULL AND substr(OLD.created_at,1,7) < value THEN substr(OLD.created_at,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_wishlist_reserves_ins
AFTER INSERT ON wishlist_reserves
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN substr(NEW.created_at,1,7) IS NOT NULL AND substr(NEW.created_at,1,7) < value THEN substr(NEW.created_at,1,7)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_wishlist_reserves_upd
AFTER UPDATE ON wishlist_reserves
FOR EACH ROW
BEGIN

  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (CASE WHEN substr(NEW.created_at,1,7) <= substr(OLD.created_at,1,7) THEN substr(NEW.created_at,1,7) ELSE substr(OLD.created_at,1,7) END) IS NOT NULL AND (CASE WHEN substr(NEW.created_at,1,7) <= substr(OLD.created_at,1,7) THEN substr(NEW.created_at,1,7) ELSE substr(OLD.created_at,1,7) END) < value THEN (CASE WHEN substr(NEW.created_at,1,7) <= substr(OLD.created_at,1,7) THEN substr(NEW.created_at,1,7) ELSE substr(OLD.created_at,1,7) END)
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';

END;
`;

/** Colunas do baseline, para reconciliar banco antigo sem apagar nada. */
export const BASELINE_COLUMNS: Record<string, Array<{ name: string; type: string; notnull: number; dflt: string | null }>> =
{
 "accounts": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "name", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "type", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "initial_balance_cents", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "initial_balance_date", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "include_in_general_balance", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "bank_code", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "bank_acct_last4", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "archived_at", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "target_cents", "type": "INTEGER", "notnull": 0, "dflt": null}],
 "app_settings": [{"name": "key", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "value", "type": "TEXT", "notnull": 0, "dflt": null}],
 "bank_messages": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "sender", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "body", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "received_at", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "tx_date", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "kind", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "description", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "payment_method", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "card_final", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'NEW'"}, {"name": "transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "budget_transitory_entries": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "origin_key", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "plan_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "installment_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "sequence_number", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "category_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "budget_category_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "open_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "purchased_on", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "due_date", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "invoice_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'OPEN'"}, {"name": "closed_on", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "paid_on", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "updated_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "budget_versions": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "budget_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "effective_month", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "is_active", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "is_deleted", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "budgets": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "category_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "is_active", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "cards": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "name", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "last_four_digits", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "closing_day", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "due_day", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "linked_account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "bank_code", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "archived_at", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "limit_cents", "type": "INTEGER", "notnull": 0, "dflt": null}],
 "categories": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "name", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "parent_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "color_hex", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "icon", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "direction", "type": "TEXT", "notnull": 1, "dflt": "'BOTH'"}, {"name": "archived_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "financial_moves": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "installment_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "invoice_payment_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "direction", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "effective_date", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": null}],
 "installment_plans": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "original_transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "total_installments", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "mode", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "total_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "fixed_amount_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "first_due_date", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "card_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "group_transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "step_months", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "step_days", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "repeat_yearly", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "repeat_root_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "anchor_sequence", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "anchor_due_date", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "anchor_amount_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "last_amount_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "anchor_invoice_month", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "materialized_through", "type": "TEXT", "notnull": 0, "dflt": null}],
 "installments": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "plan_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "sequence_number", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "due_date", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "invoice_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'PENDING'"}, {"name": "group_header_id", "type": "TEXT", "notnull": 0, "dflt": null}],
 "invoice_items": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "invoice_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "installment_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}],
 "invoice_payments": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "invoice_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "from_account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "paid_on", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "method", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'CONFIRMED'"}],
 "invoices": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "card_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "reference_month", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "period_start", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "period_end", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "due_date", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "total_cents", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "paid_cents", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "credit_from_prev_cents", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'OPEN'"}],
 "month_group_agreements": [{"name": "plan_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "origin_plan_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "origin_rule_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "origin_tx_id", "type": "TEXT", "notnull": 0, "dflt": null}],
 "month_group_headers": [{"name": "header_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "month", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "origin_plan_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "origin_rule_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "origin_tx_id", "type": "TEXT", "notnull": 0, "dflt": null}],
 "month_group_optouts": [{"name": "origin_key", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "month", "type": "TEXT", "notnull": 1, "dflt": null}],
 "month_ledger": [{"name": "month", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "opening_prev_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "opening_efet_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "target_date", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "balance_before_prev_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "balance_before_efet_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "budget_remaining_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "wishlist_allocated_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "savings_monthly_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "savings_closing_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "closing_prev_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "closing_efet_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "rules_version", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "computed_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "month_ledger_wishlist": [{"name": "month", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "item_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "classificacao", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "shortage_start_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "covered_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "shortage_end_cents", "type": "INTEGER", "notnull": 1, "dflt": null}],
 "nfce_documents": [{"name": "access_key", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "store_name", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "issued_at", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "amount_paid_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "gross_total_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "discount_cents", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "parse_status", "type": "TEXT", "notnull": 1, "dflt": "'PENDING'"}, {"name": "needs_review", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "cnpj", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "source_url", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "budget_split_json", "type": "TEXT", "notnull": 0, "dflt": null}],
 "nfce_item_ignores": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "cnpj", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "ean", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "store_product_code", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "description_norm", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "nfce_items": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "access_key", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "line_number", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "description", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "ean_extracted", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "store_product_code", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "qty", "type": "REAL", "notnull": 0, "dflt": null}, {"name": "unit_original", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "total_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "unit_price_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "discount_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "product_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "match_type", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "match_score", "type": "REAL", "notnull": 0, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'PARSED'"}, {"name": "stock_applied", "type": "INTEGER", "notnull": 1, "dflt": "0"}],
 "nfce_store_categories": [{"name": "cnpj", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "category_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "updated_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "nfce_unit_conversions": [{"name": "unit_token", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "base_unit", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "factor", "type": "REAL", "notnull": 1, "dflt": null}, {"name": "confirmed", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "updated_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "nfce_unit_exceptions": [{"name": "unit_token", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "scope_key", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "product_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "base_unit", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "factor", "type": "REAL", "notnull": 1, "dflt": null}, {"name": "updated_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "ofx_imports": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "content_hash_sha256", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "account_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "imported_at", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "lines_processed", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "errors_json", "type": "TEXT", "notnull": 0, "dflt": null}],
 "ofx_statement_lines": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "import_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "fitid", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "posted_on", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "memo", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "matched_transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "match_status", "type": "TEXT", "notnull": 1, "dflt": "'UNPROCESSED'"}],
 "pantry_ledger": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "product_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "delta_base", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "reason_code", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "nfce_item_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "pantry_stock": [{"name": "product_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "quantity_base", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "low_threshold_base", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "last_movement_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "pluggy_dismissed": [{"name": "pluggy_tx_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "dismissed_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "product_aliases": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "product_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "alias_text", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "store_name", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "store_product_code", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "cnpj", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "match_count", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "last_matched_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "product_eans": [{"name": "ean", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "product_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 0, "dflt": null}],
 "products_catalog": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "ean", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "name", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "brand", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "category_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "base_unit", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "origin", "type": "TEXT", "notnull": 1, "dflt": "'USER'"}, {"name": "pantry_policy", "type": "TEXT", "notnull": 1, "dflt": "'ASK'"}, {"name": "stock_control", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'ATIVO'"}],
 "recurrence_exclusions": [{"name": "rule_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "occurred_month", "type": "TEXT", "notnull": 1, "dflt": null}],
 "recurrence_rules": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "description", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "type", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "frequency", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "day_of_month", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "start_date", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "end_date", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "card_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "is_active", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "category_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "group_transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "invoice_month_offset", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "step_months", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "step_days", "type": "INTEGER", "notnull": 0, "dflt": null}],
 "savings_entries": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "plan_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "month", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "kind", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'FORECAST'"}, {"name": "transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "savings_plans": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "mode", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "day_of_month", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "source_account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "target_account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "is_active", "type": "INTEGER", "notnull": 1, "dflt": "1"}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}],
 "shopping_list_items": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "list_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "product_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "qty_base", "type": "INTEGER", "notnull": 1, "dflt": null}],
 "shopping_lists": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "name", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "updated_at", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'OPEN'"}],
 "transactions": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "kind", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "type", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "occurred_on", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "occurred_at", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "description", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "category_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "transfer_account_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "card_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "source_system", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "external_ref_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "recurrence_rule_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'CONFIRMED'"}, {"name": "parent_transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "payment_hold", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "anticipated_installments", "type": "INTEGER", "notnull": 0, "dflt": null}, {"name": "anticipated_discount_cents", "type": "INTEGER", "notnull": 0, "dflt": null}],
 "wishlist_items": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "classificacao", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "description", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "target_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "link", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "reserved_cents", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "status", "type": "TEXT", "notnull": 1, "dflt": "'OPEN'"}, {"name": "bought_transaction_id", "type": "TEXT", "notnull": 0, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "start_month", "type": "TEXT", "notnull": 0, "dflt": null}],
 "wishlist_reserves": [{"name": "id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "item_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "from_account_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "to_account_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "amount_cents", "type": "INTEGER", "notnull": 1, "dflt": null}, {"name": "is_poupanca", "type": "INTEGER", "notnull": 1, "dflt": "0"}, {"name": "transaction_id", "type": "TEXT", "notnull": 1, "dflt": null}, {"name": "created_at", "type": "TEXT", "notnull": 1, "dflt": null}],
};

/** Categorias do seed antigo (pré-v88), só referência histórica. */
export const PRESET_CATEGORIES: Array<{ id: string; name: string; colorHex: string }> = [
  { id: 'cat-mercado', name: 'Mercado', colorHex: '#10b981' },
  { id: 'cat-alimentacao', name: 'Alimentação', colorHex: '#f59e0b' },
  { id: 'cat-transporte', name: 'Transporte', colorHex: '#3b82f6' },
  { id: 'cat-moradia', name: 'Moradia', colorHex: '#8b5cf6' },
  { id: 'cat-saude', name: 'Saúde', colorHex: '#ef4444' },
  { id: 'cat-educacao', name: 'Educação', colorHex: '#0ea5e9' },
  { id: 'cat-lazer', name: 'Lazer', colorHex: '#ec4899' },
  { id: 'cat-compras', name: 'Compras', colorHex: '#64748b' },
  { id: 'cat-servicos', name: 'Serviços', colorHex: '#14b8a6' },
  { id: 'cat-outros', name: 'Outros', colorHex: '#94a3b8' },
  { id: 'cat-salario', name: 'Salário', colorHex: '#22c55e' },
  { id: 'cat-rendimentos', name: 'Rendimentos', colorHex: '#84cc16' },
  { id: 'cat-receitas-outros', name: 'Outras receitas', colorHex: '#a3e635' },
];
