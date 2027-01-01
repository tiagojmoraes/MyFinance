/**
 * Sistema de migrações baseado em PRAGMA user_version (Fase 1 da spec).
 * Cada migração roda dentro de BEGIN IMMEDIATE ... COMMIT (ARQ-004).
 */

import type { DbDriver } from './types';
import { SCHEMA_V1_SQL, PRESET_CATEGORIES } from './schema';
import { productKey } from '../lib/productName';
import { spDateOfIso } from '../lib/dates';
import { distributeProportional } from '../parsers/nfceTotals';
import { isValidEan } from '../parsers/nfceItems';
import { barcodeVariants, canonicalBarcode } from '../lib/productsCatalog';
import { convertToBaseUnit, NFCE_UNIT_TABLE_SEED } from '../parsers/nfceText';
import { recomputeBudgetSplitDb } from '../services/nfce/budgetSplit';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** v20: migração programática (guarda de coluna — bancos NOVOS já nascem com
   *  initial_balance_date no SCHEMA_V1; o ALTER só roda quando falta). */
  fn?: (driver: DbDriver) => Promise<void>;
}

/**
 * v10 — LIMPEZA DE DADOS (regra pedida pelo usuário):
 * ZERA todos os lançamentos e movimentações (transações, movimentos, faturas,
 * pagamentos, parcelas, planos, recorrências, importações OFX) e MANTÉM
 * INTOCADOS os cadastros base: CARTÕES, CONTAS e CATEGORIAS.
 * NFC-e reais, despensa e catálogo de produtos também são preservados.
 */
export const CLEAR_MOVEMENTS_SQL = /* sql */ `
-- 1. Libera referências cruzadas (FKs) antes de apagar
UPDATE nfce_documents SET transaction_id = NULL;
UPDATE pantry_ledger SET transaction_id = NULL;
UPDATE ofx_statement_lines SET matched_transaction_id = NULL;
UPDATE installment_plans SET original_transaction_id = NULL;
-- v42: as ocorrências da POUPANÇA saem junto com os lançamentos (ver
-- CLEAR_SAVINGS_SQL — roda SÓ quando a tabela já existe, porque este SQL
-- também roda em banco NOVO pela migração v7, antes da v42 criar as tabelas).

-- 1.5 v14 (bug 1): referências que apontam PARA recurrence_rules têm de sair
--  ANTES do DELETE das regras (transactions.recurrence_rule_id → rules) e a
--  AUTORREFERÊNCIA parent_transaction_id (linhas do consolidado) antes do
--  DELETE das transações — sem isso a limpeza falhava com
--  FOREIGN KEY constraint failed quando existia grupo consolidado/conta fixa.
UPDATE transactions SET recurrence_rule_id = NULL;
UPDATE transactions SET parent_transaction_id = NULL;

-- 2. Movimentações (ordem respeita as FKs — foreign_keys = ON)
DELETE FROM financial_moves;
DELETE FROM invoice_items;
DELETE FROM invoice_payments;
DELETE FROM installments;
DELETE FROM installment_plans;
DELETE FROM invoices;
DELETE FROM recurrence_exclusions;
DELETE FROM recurrence_rules;
DELETE FROM transactions;
DELETE FROM ofx_statement_lines;
DELETE FROM ofx_imports;
-- v19 (pedido do usuário): NFC-e SALVAS também saem — documentos, itens e o
-- vínculo de estoque (ledger) que veio delas. pantry_ledger aponta para
-- nfce_items (FK), então sai ANTES; a despensa (pantry_stock) fica intacta.
DELETE FROM pantry_ledger WHERE nfce_item_id IS NOT NULL;
DELETE FROM nfce_items;
DELETE FROM nfce_documents;
-- CARTÕES (cards), CONTAS (accounts) e CATEGORIAS (categories) permanecem.
`;

/**
 * v14 (bug 1): complemento da limpeza para bancos que JÁ passaram pela
 * migração v11 (colunas group_transaction_id — vínculo do fixo/parcelado com
 * o grupo consolidado). Executado condicionalmente pelo clearLancamentos
 * (a migração v7 usa o SQL base, onde essas colunas ainda não existem).
 */
export const CLEAR_GROUP_LINKS_SQL = /* sql */ `
UPDATE recurrence_rules SET group_transaction_id = NULL;
UPDATE installment_plans SET group_transaction_id = NULL;
`;

/**
 * v42 — complemento da limpeza para as tabelas da POUPANÇA: as ocorrências
 * (previsões/estimativas e suas transferências) saem junto com os
 * lançamentos; os PLANOS de poupança são cadastro e permanecem (a previsão
 * dos meses futuros é regenerada sozinha pelo SavingsService). Executado
 * condicionalmente pelo clearLancamentos — este SQL NÃO pode entrar no
 * CLEAR_MOVEMENTS_SQL, que também roda em banco NOVO (migração v7) antes da
 * v42 criar as tabelas.
 */
export const CLEAR_SAVINGS_SQL = /* sql */ `
DELETE FROM savings_entries;
`;

type CatalogClassifyEntry = [string, string, string, string, 'G' | 'UN', string?, boolean?];

/**
 * v94 — classificação dos pendentes do Catálogo aprovada por Tiago em
 * 2026-12-21 (lista conferida no backup dele daquele dia: 71 grupos,
 * 76 itens). Cada linha: [cnpj só dígitos, código da loja, nome do
 * produto no padrão do catálogo, subcategoria de Compra Mensal,
 * unidade base]. A unidade respeita a nota: KG vira G; embalagem
 * (UN/PC/FR/GF/LA/AM) vira UN. Produto existente só recebe o vínculo
 * se a unidade dele for a mesma; senão o item continua pendente.
 */
const CATALOG_CLASSIFY_V94: CatalogClassifyEntry[] = [
  ["06057223050861", "8189", "ABACATE", "FVL", "G"],
  ["06057223050861", "1080922", "ABOBRINHA • ITALIANA • BDJ • 400G", "FVL", "UN"],
  ["06057223050861", "46528", "ÁGUA SANITÁRIA • 2L", "Produto de Limpeza", "UN"],
  ["71322150002022", "5596", "TEMPERO • ALECRIM • 6G", "Molhos e temperos", "UN"],
  ["06057223050861", "3741", "ALFACE • CRESPA", "FVL", "UN"],
  ["06057223050861", "1023580", "AMEIXA • BDJ • 500G", "FVL", "UN"],
  ["71322150002022", "14525", "BACON • FATIADO • 250G", "Proteína", "UN"],
  ["06057223050861", "8218", "BANANA • NANICA", "FVL", "G"],
  ["06057223050861", "8162", "BATATA • DOCE • ROSA", "FVL", "G"],
  ["06057223050861", "8129", "BATATA • MONALISA • LAVADA", "FVL", "G"],
  ["06057223050861", "8134", "BETERRABA", "FVL", "G"],
  ["06057223050861", "1111131", "BROCOLIS NINJA • BDJ • 300G", "FVL", "UN"],
  ["06057223050861", "1050450", "CACAU • PÓ • 200G", "Mercearia seca", "UN"],
  ["06057223050861", "7832", "CEBOLA • NACIONAL", "FVL", "G"],
  ["06057223050861", "91497", "TEMPERO • CEBOLINHA • 5G", "Molhos e temperos", "UN"],
  ["06057223050861", "8133", "CENOURA", "FVL", "G"],
  ["06057223050861", "8295", "CEREJA • IMPORTADA", "FVL", "G"],
  ["06057223050861", "1124905", "TEMPERO • CHIMICHU", "Molhos e temperos", "UN"],
  ["06057223050861", "8136", "CHUCHU", "FVL", "G"],
  ["06057223050861", "1020264", "LIMPADOR • CREMOSO • 250ML", "Produto de Limpeza", "UN"],
  ["06057223050861", "57271", "REFRIGERANTE • ZERO • 1.5L", "Bebidas", "UN"],
  ["06057223050861", "6419", "COCO • RALADO • 100G", "Mercearia seca", "UN"],
  ["06057223050861", "89818", "COCO • RALADO • 50G", "Mercearia seca", "UN"],
  ["06057223050861", "1178081", "CONTRAFILÉ", "Proteína", "G"],
  ["06057223050861", "5167", "DESINFETANTE • 1L", "Produto de Limpeza", "UN"],
  ["06057223050861", "30552", "DESODORANTE • 50ML", "Higiene Pessoal", "UN"],
  ["06057223050861", "1223418", "DESODORANTE • ROLL-ON • 50ML", "Higiene Pessoal", "UN"],
  ["06057223050861", "1221168", "DESINFETANTE • LAVANDA • 5L", "Produto de Limpeza", "UN"],
  ["06057223050861", "1079839", "REFRIGERANTE • ZERO • 2L", "Bebidas", "UN"],
  ["71322150002022", "95529", "FEIJÃO • CARIOCA", "Mercearia seca", "UN"],
  ["71322150002022", "139853", "GEL ADESIVO • SANITÁRIO", "Produto de Limpeza", "UN"],
  ["06057223050861", "8212", "GOIABA • VERMELHA", "FVL", "G"],
  ["06057223050861", "8195", "KIWI", "FVL", "G"],
  ["06057223050861", "1128790", "LIMPADOR • BANHEIRO • 500ML", "Produto de Limpeza", "UN"],
  ["06057223050861", "8202", "LARANJA • PERA", "FVL", "G"],
  ["06057223050861", "8139", "LIMÃO • TAITI", "FVL", "G"],
  ["06057223050861", "8256", "MAÇÃ • GALA • NACIONAL", "FVL", "G"],
  ["06057223050861", "8142", "MAMÃO • PAPAYA", "FVL", "G"],
  ["06057223050861", "8140", "MANGA • PALMER", "FVL", "G"],
  ["06057223050861", "63781", "MELÃO • AMARELO", "FVL", "G"],
  ["06057223050861", "8226", "MILHO • BDJ • 750G", "FVL", "UN"],
  ["06057223050861", "70680", "QUEIJO • MUSSARELA • PD", "Refrigerado", "G"],
  ["06057223050861", "8126", "NECTARINA • NACIONAL", "FVL", "G"],
  ["71322150002022", "2728", "TEMPERO • ORÉGANO • 10G", "Molhos e temperos", "UN"],
  ["06057223050861", "86813", "OVOS • BCO • GD • 20UND", "Proteína", "UN"],
  ["06057223050861", "1077730", "PAPEL • HIGIÊNICO", "Higiene Pessoal", "UN"],
  ["06057223050861", "1225022", "PÃO • HAMBÚRGUER • BRIOCHE • 280G", "Padaria", "UN"],
  ["06057223050861", "1155473", "PANETONE • TRUFADO • 450G", "Doces e biscoitos", "UN"],
  ["06057223050861", "1117770", "PANETONE • FRUTAS • 400G", "Doces e biscoitos", "UN"],
  ["06057223050861", "8455", "PEITO • PERU • DEFUMADO • FATIADO", "Proteína", "G"],
  ["06057223050861", "1139456", "PEITO • BOVINO • SEM OSSO", "Proteína", "G"],
  ["06057223050861", "8138", "PEPINO • COMUM", "FVL", "G"],
  ["06057223050861", "8199", "PERA • PACKHAM", "FVL", "G"],
  ["06057223050861", "9862", "PERA • PORTUGUESA", "FVL", "G"],
  ["06057223050861", "8220", "PESSEGO • NACIONAL", "FVL", "G"],
  ["06057223050861", "8117", "PIMENTÃO • VERDE", "FVL", "G"],
  ["71322150002022", "30703", "REFRIGERANTE • ZERO • 2L", "Bebidas", "UN"],
  ["06057223050861", "1131354", "REMOVEDOR • ESMALTE • 500ML", "Higiene Pessoal", "UN"],
  ["06057223050861", "1117347", "REQUEIJÃO • 400G", "Refrigerado", "UN"],
  ["06057223050861", "1202644", "SACO • ASSAR • 48X55", "Descartáveis", "UN"],
  ["06057223050861", "3350", "SALSA • COMUM", "FVL", "UN"],
  ["06057223050861", "76873", "TEMPERO • SALSA • 8G", "Molhos e temperos", "UN"],
  ["06057223050861", "3745", "SALSA • CEBOLINHA", "FVL", "UN"],
  ["06057223050861", "1187441", "SABONETE • LÍQUIDO • 2X200ML", "Higiene Pessoal", "UN"],
  ["06057223050861", "1295771", "SACO • EMBALAGEM • ANTIBACTERIANO • 100UN", "Descartáveis", "UN"],
  ["06057223050861", "1182583", "SACO • LIXO • 15L", "Descartáveis", "UN"],
  ["71322150002022", "127911", "TEMPERO • CHURRASCO • 12G", "Molhos e temperos", "UN"],
  ["06057223050861", "8186", "TOMATE", "FVL", "G"],
  ["06057223050861", "91516", "TEMPERO • TOMILHO • 10G", "Molhos e temperos", "UN"],
  ["71322150002022", "127912", "TEMPERO • TOMILHO • 10G", "Molhos e temperos", "UN"],
  ["06057223050861", "1111035", "UVA • PRETA • SEM SEMENTE • BDJ • 500G", "FVL", "UN"],
];

/**
 * v97 — segunda leva aprovada por Tiago em 2026-12-22 (backup daquele
 * dia: 4 itens, 3 grupos, nota do Tiba de 21/12). Mesmo formato da
 * v94; o bacon pesado (kg) não junta no BACON • FATIADO • 250G (UN)
 * pela regra da unidade da nota.
 */
const CATALOG_CLASSIFY_V97: CatalogClassifyEntry[] = [
  ["09634249000204", "22299", "BOLINHO • ANA MARIA • BAUNILHA • 70G • 2UN", "Doces e biscoitos", "UN"],
  ["09634249000204", "02599", "BACON • FRIMESA", "Proteína", "G"],
  ["09634249000204", "150894", "PAÇOCA • BIRO BIRO • 20G", "Doces e biscoitos", "UN"],
];

/**
 * v108 — compras Sendas/WMS da noite de 2026-12-26, classificação
 * aprovada por Tiago no backup daquele dia: 12 produtos, 14 linhas
 * (Stikadinho repetido 3×). Pão francês vincula no produto que já
 * existe; os demais nascem no padrão semântico separado dele, com a
 * unidade da nota (KG vira G; PC/UND/UN vira UN). Morango é
 * congelado e a caixa organizadora de plástico, pra ajeitar
 * brinquedo, fica em Compra Mensal › Restante.
 */
const CATALOG_CLASSIFY_V108: CatalogClassifyEntry[] = [
  ["06057223050861", "1207247", "PAO • FRANCES • KG", "Padaria", "G"],
  ["06057223050861", "8521", "PRESUNTO • FATIADO", "Refrigerado", "G"],
  ["06057223050861", "1064821", "QUEIJO • MUSSARELA • FATIADO • 400G", "Refrigerado", "UN"],
  ["06057223050861", "1223496", "CHOCOLATE • LAKA • 28G", "Doces e biscoitos", "UN"],
  ["06057223050861", "1201366", "CHOCOLATE • STIKADINHO • MORANGO • 12,3G", "Doces e biscoitos", "UN"],
  ["06057223050861", "1213072", "FLAMULA • PARABENS", "Descartáveis", "UN"],
  ["06057223050861", "1340202", "BALAO • FESTA • Nº7 • C/50", "Descartáveis", "UN"],
  ["06057223050861", "1229119", "MORANGO • CONGELADO • 1,02KG", "FVL", "UN"],
  ["06057223050861", "1109659", "REFRIGERANTE • ORIGINAL • 2L", "Bebidas", "UN"],
  ["06057223050861", "1231063", "CAIXA • ORGANIZADORA • PLASTICO • 29L", "Restante", "UN"],
  ["93209765060870", "AR086859", "VELA • ANIVERSARIO", "Descartáveis", "UN"],
  ["93209765060870", "AR022238", "PRATO • DESCARTAVEL • 15", "Descartáveis", "UN"],
];

/**
 * v113 — os 4 pendentes do backup de 2026-12-28 (Tiago: "se você
 * quiser já classificar pra mim é bom"). Dois já existiam no catálogo
 * e só caíram para classificar por código diferente: o granulado
 * Dori veio com zero na frente do GTIN e o suco Natus é outro código
 * do mesmo SUCO - LARANJA - 900ML. Bolo naked cake de maracujá
 * trufado pesado (KG vira G) e pastilha Mentos nascem novos, sem
 * controle de estoque.
 */
const CATALOG_CLASSIFY_V113: CatalogClassifyEntry[] = [
  ["03640467004777", "75940", "BOLO • NAKED CAKE • MARACUJÁ TRUFADO • KG", "Padaria", "G"],
  ["03640467004777", "20307230", "CHOCOLATE • GRANULADO", "Doces e biscoitos", "UN"],
  ["03640467004777", "20396970", "SUCO - LARANJA - 900ML", "Bebidas", "UN"],
  ["71322150002022", "103761", "PASTILHA • MENTOS • 37,5G", "Doces e biscoitos", "UN"],
];

/**
 * v121 — os 5 pendentes da nota Sendas de 2026-12-30, classificação
 * aprovada por Tiago em 2026-12-31. Linguiça fatiada pesada e salame
 * nascem novos em Proteína (o pacote de 400G é embalagem diferente);
 * requeijão 380G não junta nos de 180G/400G; lâmpada é ocasional:
 * classifica em Manutenção Residencial › Acabamento e o produto já
 * nasce INATIVO (6º campo = categoria-mãe, 7º = inativar depois).
 */
const CATALOG_CLASSIFY_V121: CatalogClassifyEntry[] = [
  ["06057223050861", "8476", "LINGUIÇA • CALABRESA • DEFUMADA • FATIADA", "Proteína", "G"],
  ["06057223050861", "8145", "SALAME • ITALIANO • FATIADO", "Proteína", "G"],
  ["06057223050861", "1101899", "LÂMPADA • LED • 12W", "Acabamento", "UN", "Manutenção Residencial", true],
  ["06057223050861", "1225481", "REQUEIJÃO • 380G", "Refrigerado", "UN"],
  ["06057223050861", "36049", "MOLHO • SHOYU • 150ML", "Molhos e temperos", "UN"],
];

/**
 * Classificação aprovada dos pendentes do Catálogo (v94/v97): vincula
 * cada grupo (cnpj + código da loja) ao produto do nome aprovado —
 * existente de mesma unidade é reaproveitado, novo nasce sem controle
 * de estoque — grava o alias (próxima nota da loja resolve sozinha),
 * aplica estoque só em produto que já era Com controle e recalcula o
 * split de orçamento das notas. Grupo sem item pendente (já
 * classificado na mão) é pulado: a decisão dele no aparelho manda.
 */
async function classifyCatalogPending(
  driver: DbDriver,
  entries: CatalogClassifyEntry[],
  prefix: string,
  now: string,
): Promise<void> {
  const affectedDocs = new Set<string>();
  for (const [cnpj, code, name, subName, baseUnit, parentName, inactivate] of entries) {
    const items = await driver.getAllAsync<{
      id: string; access_key: string; qty: number | null;
      unit_original: string | null; ean_extracted: string | null;
      stock_applied: number;
    }>(
      `SELECT ni.id, ni.access_key, ni.qty, ni.unit_original,
              ni.ean_extracted, ni.stock_applied
         FROM nfce_items ni
         JOIN nfce_documents d ON d.access_key = ni.access_key
        WHERE ni.status = 'PARSED' AND ni.product_id IS NULL
          AND ni.store_product_code = ?
          AND replace(replace(replace(COALESCE(d.cnpj,''),'.',''),'/',''),'-','') = ?`,
      [code, cnpj] as never);
    if (items.length === 0) continue;
    const sub = await driver.getFirstAsync<{ id: string }>(
      `SELECT c.id FROM categories c
         JOIN categories p ON p.id = c.parent_id
        WHERE c.name = ? AND p.name = ?`,
      [subName, parentName ?? 'Compra Mensal'] as never);
    if (!sub) continue;
    const ean = items.map((i) => canonicalBarcode(i.ean_extracted)).find(
      (e) => e && isValidEan(e)) ?? null;
    type ProductRow = { id: string; name: string; ean: string | null;
      base_unit: string | null; stock_control: number };
    let product: ProductRow | null = null;
    if (ean) {
      // Principal gravado no formato equivalente é o mesmo produto.
      const variants = barcodeVariants(ean);
      product = await driver.getFirstAsync<ProductRow>(
        `SELECT id, name, ean, base_unit, stock_control FROM products_catalog
          WHERE ean IN (${variants.map(() => '?').join(',')})`,
        variants as never) ?? null;
      if (!product) {
        // Código já aprendido de outro produto (v112) também é dono:
        // classificar não rouba o código dele.
        const hasEans = await driver.getFirstAsync<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'product_eans'");
        if (hasEans) {
          product = await driver.getFirstAsync<ProductRow>(
            `SELECT pc.id, pc.name, pc.ean, pc.base_unit, pc.stock_control
               FROM product_eans pe
               JOIN products_catalog pc ON pc.id = pe.product_id
              WHERE pe.ean IN (${variants.map(() => '?').join(',')})`,
            variants as never) ?? null;
        }
      }
    }
    if (!product) {
      // Produto existente recebe o vínculo mesmo inativo (ex.: pão
      // francês comprado de novo): criar outro com o mesmo nome
      // duplicaria o catálogo. Ativo ganha preferência se houver dois.
      const catalog = await driver.getAllAsync<ProductRow & { status: string | null }>(
        `SELECT id, name, ean, base_unit, stock_control, status
           FROM products_catalog
          ORDER BY CASE WHEN COALESCE(status, 'ATIVO') = 'ATIVO' THEN 0 ELSE 1 END`);
      product = catalog.find(
        (p) => productKey(p.name) === productKey(name)
          && (p.base_unit ?? null) === baseUnit) ?? null;
    }
    // Unidade da nota manda: existente de outra unidade não recebe.
    if (product && (product.base_unit ?? null) !== baseUnit) continue;
    if (!product) {
      const id = `${prefix}-${cnpj}-${code}`;
      await driver.runAsync(
        `INSERT OR IGNORE INTO products_catalog
           (id, ean, name, category_id, base_unit, origin,
            pantry_policy, stock_control, status)
         VALUES (?, ?, ?, ?, ?, 'USER', 'NEVER', 0, 'ATIVO')`,
        [id, ean, name, sub.id, baseUnit] as never);
      product = await driver.getFirstAsync<ProductRow>(
        'SELECT id, name, ean, base_unit, stock_control FROM products_catalog WHERE id = ?',
        [id] as never) ?? null;
      if (!product) continue;
    }
    // EAN da nota entra se o produto ainda não tem um (sem roubar
    // EAN preso em outro produto, em qualquer formato). Principal
    // deste produto no formato equivalente normaliza para o canônico.
    if (ean && (!product.ean || barcodeVariants(ean).includes(product.ean))) {
      const variants = barcodeVariants(ean);
      const taken = await driver.getFirstAsync<{ id: string }>(
        `SELECT id FROM products_catalog
          WHERE ean IN (${variants.map(() => '?').join(',')}) AND id <> ?`,
        [...variants, product.id] as never);
      if (!taken) {
        await driver.runAsync(
          'UPDATE products_catalog SET ean = ? WHERE id = ?',
          [ean, product.id] as never);
      }
    }
    // Código de barras aprendido (v112): classificação por migração
    // também alimenta a primeira camada, senão o código novo do suco
    // voltava para classificar na próxima loja.
    if (ean) {
      const hasEans = await driver.getFirstAsync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'product_eans'");
      if (hasEans) {
        const variants = barcodeVariants(ean);
        await driver.runAsync(
          `DELETE FROM product_eans
            WHERE ean IN (${variants.map(() => '?').join(',')}) AND ean <> ?`,
          [...variants, ean] as never);
        await driver.runAsync(
          `INSERT INTO product_eans (ean, product_id, created_at) VALUES (?, ?, ?)
           ON CONFLICT(ean) DO UPDATE SET product_id = excluded.product_id`,
          [ean, product.id, now] as never);
      }
    }
    // Alias (cnpj + código): decisão gravada para a próxima nota.
    const alias = await driver.getFirstAsync<{ id: string }>(
      'SELECT id FROM product_aliases WHERE cnpj = ? AND store_product_code = ?',
      [cnpj, code] as never);
    if (alias) {
      await driver.runAsync(
        'UPDATE product_aliases SET product_id = ? WHERE id = ?',
        [product.id, alias.id] as never);
    } else {
      await driver.runAsync(
        `INSERT OR IGNORE INTO product_aliases
           (id, product_id, store_product_code, cnpj)
         VALUES (?, ?, ?, ?)`,
        [`${prefix}-alias-${cnpj}-${code}`, product.id, code, cnpj] as never);
    }
    // Ocasional aprovado: classifica e já inativa o produto.
    if (inactivate) {
      await driver.runAsync(
        "UPDATE products_catalog SET status = 'INATIVO' WHERE id = ?",
        [product.id] as never);
    }
    for (const item of items) {
      await driver.runAsync(
        `UPDATE nfce_items
            SET product_id = ?, match_type = 'MANUAL', match_score = 1
          WHERE id = ?`,
        [product.id, item.id] as never);
      affectedDocs.add(item.access_key);
      // Estoque só onde já era Com controle (mesmo caminho do
      // classifyPendingBatch), com a unidade da nota convertida.
      if ((product.stock_control ?? 0) === 1 && !item.stock_applied
          && item.qty != null) {
        const unit = (item.unit_original ?? 'UN').toUpperCase();
        const delta = unit === 'KG' && baseUnit === 'G'
          ? Math.round(item.qty * 1000)
          : (unit === 'UN' || unit === 'PC') && baseUnit === 'UN'
            ? Math.round(item.qty)
            : null;
        if (delta != null && delta > 0) {
          const already = await driver.getFirstAsync<{ id: string }>(
            'SELECT id FROM pantry_ledger WHERE nfce_item_id = ?',
            [item.id] as never);
          if (!already) {
            await driver.runAsync(
              `INSERT INTO pantry_ledger
                 (id, product_id, delta_base, reason_code, nfce_item_id, created_at)
               VALUES (?, ?, ?, 'PURCHASE_NFCE', ?, ?)`,
              [`${prefix}-ledger-${item.id}`, product.id, delta, item.id, now] as never);
            const stock = await driver.getFirstAsync<{
              quantity_base: number; low_threshold_base: number | null }>(
              'SELECT quantity_base, low_threshold_base FROM pantry_stock WHERE product_id = ?',
              [product.id] as never);
            await driver.runAsync(
              `INSERT INTO pantry_stock
                 (product_id, quantity_base, low_threshold_base, last_movement_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(product_id) DO UPDATE SET
                 quantity_base = excluded.quantity_base,
                 last_movement_at = excluded.last_movement_at`,
              [product.id, (stock?.quantity_base ?? 0) + delta,
               stock?.low_threshold_base ?? null, now] as never);
            await driver.runAsync(
              'UPDATE nfce_items SET stock_applied = 1 WHERE id = ?',
              [item.id] as never);
          }
        }
      }
    }
  }
  for (const accessKey of affectedDocs) {
    const pending = await driver.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM nfce_items
        WHERE access_key = ? AND status = 'PARSED'
          AND (product_id IS NULL OR match_type IN ('NEW','FUZZY'))`,
      [accessKey] as never);
    await driver.runAsync(
      'UPDATE nfce_documents SET needs_review = ? WHERE access_key = ?',
      [(pending?.n ?? 0) > 0 ? 1 : 0, accessKey] as never);
    await recomputeBudgetSplitDb(driver, accessKey);
  }
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'schema_v7_core',
    sql: SCHEMA_V1_SQL,
  },
  {
    version: 2,
    name: 'seed_categories_desativado_v88',
    // v88: o app NÃO cria mais categorias automaticamente (o usuário cadastra
    // as dele). A migração v57 (abaixo) remove as que o seed antigo deixou.
    sql: '',
  },
  {
    version: 3,
    name: 'v7_1_consolidado_categorias',
    sql: /* sql */ `
-- 1. Grupos consolidados manuais: lançamentos-filhos apontam para o pai (cabeçalho).
ALTER TABLE transactions ADD COLUMN parent_transaction_id TEXT REFERENCES transactions(id);
CREATE INDEX IF NOT EXISTS idx_tx_parent ON transactions(parent_transaction_id);

-- 2. Categorias com pictograma e direção (Débito/Crédito) — Cadastro > Categorias.
ALTER TABLE categories ADD COLUMN icon TEXT;
ALTER TABLE categories ADD COLUMN direction TEXT NOT NULL DEFAULT 'BOTH';
UPDATE categories SET direction = 'DEBIT'
 WHERE id NOT IN ('cat-salario', 'cat-rendimentos', 'cat-receitas-outros');
UPDATE categories SET direction = 'CREDIT'
 WHERE id IN ('cat-salario', 'cat-rendimentos', 'cat-receitas-outros');
UPDATE categories SET icon = '🛒' WHERE id = 'cat-mercado';
UPDATE categories SET icon = '🍽️' WHERE id = 'cat-alimentacao';
UPDATE categories SET icon = '🚗' WHERE id = 'cat-transporte';
UPDATE categories SET icon = '🏠' WHERE id = 'cat-moradia';
UPDATE categories SET icon = '🏥' WHERE id = 'cat-saude';
UPDATE categories SET icon = '🎓' WHERE id = 'cat-educacao';
UPDATE categories SET icon = '🎮' WHERE id = 'cat-lazer';
UPDATE categories SET icon = '🛍️' WHERE id = 'cat-compras';
UPDATE categories SET icon = '🔧' WHERE id = 'cat-servicos';
UPDATE categories SET icon = '📌' WHERE id = 'cat-outros';
UPDATE categories SET icon = '💼' WHERE id = 'cat-salario';
UPDATE categories SET icon = '📈' WHERE id = 'cat-rendimentos';
UPDATE categories SET icon = '💰' WHERE id = 'cat-receitas-outros';

-- 3. Conta fixa (recorrência) criada no Lançamento guarda a categoria escolhida.
ALTER TABLE recurrence_rules ADD COLUMN category_id TEXT REFERENCES categories(id);
`,
  },
  {
    version: 4,
    name: 'v8_arquivar_limite_mock',
    sql: /* sql */ `
-- 1. Arquivamento de contas e cartões (v8): saem dos filtros/escolhas, histórico preservado.
ALTER TABLE accounts ADD COLUMN archived_at TEXT;
ALTER TABLE cards ADD COLUMN archived_at TEXT;

-- 2. Limite do cartão de crédito (v8) — editável na tela do cartão.
ALTER TABLE cards ADD COLUMN limit_cents INTEGER;
`,
  },
  {
    version: 5,
    name: 'v9_preferencias_app',
    sql: /* sql */ `
-- v9: preferências do aplicativo persistidas no banco (regra geral: nada estático em tela).
-- Ex.: "Exibir saldo por dia" no Fluxo (Ajustes > Preferências).
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT
);
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('fluxo_saldo_por_dia', '0');
`,
  },
  {
    version: 6,
    name: 'v10_exclusao_fisica',
    sql: /* sql */ `
-- v10: EXCLUSÃO FÍSICA — a marca "Cancelado" (VOIDED) foi abolida.
-- 1. Meses de contas fixas excluídos pelo usuário não são recriados pela regra.
CREATE TABLE IF NOT EXISTS recurrence_exclusions (
  rule_id TEXT NOT NULL REFERENCES recurrence_rules(id),
  occurred_month TEXT NOT NULL,
  PRIMARY KEY (rule_id, occurred_month)
);

-- 2. Libera referências cruzadas de transações VOIDED antes de apagá-las.
UPDATE ofx_statement_lines SET matched_transaction_id = NULL
 WHERE matched_transaction_id IN (SELECT id FROM transactions WHERE status = 'VOIDED');
UPDATE pantry_ledger SET transaction_id = NULL
 WHERE transaction_id IN (SELECT id FROM transactions WHERE status = 'VOIDED');
UPDATE nfce_documents SET transaction_id = NULL
 WHERE transaction_id IN (SELECT id FROM transactions WHERE status = 'VOIDED');
UPDATE installment_plans SET original_transaction_id = NULL
 WHERE original_transaction_id IN (SELECT id FROM transactions WHERE status = 'VOIDED');

-- 3. Itens de fatura derivados de transações VOIDED (se houver).
DELETE FROM invoice_items
 WHERE transaction_id IN (SELECT id FROM transactions WHERE status = 'VOIDED');

-- 4. Movimentos e transações com marca "Cancelado" saem do banco de vez.
DELETE FROM financial_moves WHERE status = 'VOIDED';
DELETE FROM financial_moves
 WHERE installment_id IN (SELECT id FROM installments WHERE status = 'CANCELED');
DELETE FROM installments WHERE status = 'CANCELED';
DELETE FROM installment_plans
 WHERE NOT EXISTS (SELECT 1 FROM installments i WHERE i.plan_id = installment_plans.id);
DELETE FROM transactions WHERE status = 'VOIDED';
`,
  },
  {
    version: 7,
    name: 'v10_limpeza_lancamentos',
    sql: CLEAR_MOVEMENTS_SQL,
  },
  {
    version: 8,
    name: 'v11_grupo_vincula_fixo_parcelado',
    sql: /* sql */ `
-- v11 (Fluxo, bug do consolidado): linhas Fixo e Parcelado criadas dentro de
-- uma operação consolidada ficam VINCULADAS ao grupo — aparecem na expansão
-- do card do grupo no Fluxo (histórico completo da operação).
ALTER TABLE recurrence_rules ADD COLUMN group_transaction_id TEXT REFERENCES transactions(id);
ALTER TABLE installment_plans ADD COLUMN group_transaction_id TEXT REFERENCES transactions(id);
`,
  },
  {
    version: 9,
    name: 'v17_categorias_arquivar',
    sql: /* sql */ `
-- v17 (melhoria 5): ARQUIVAMENTO de categorias/subcategorias — regra de ciclo
-- de vida: categoria COM movimentação vinculada só pode ser ARQUIVADA (sai
-- das escolhas de novo lançamento, histórico preservado); categoria NUNCA
-- usada pode ser EXCLUÍDA definitivamente.
ALTER TABLE categories ADD COLUMN archived_at TEXT;
`,
  },
  {
    version: 10,
    name: 'v18_nfce_cnpj_url',
    sql: /* sql */ `
-- v18 (bug 6): NFC-e ponta a ponta — o documento guarda o CNPJ do
-- estabelecimento (exigência da extração) e a URL ORIGINAL do QR Code
-- (o reprocessamento dos itens passa a usar exatamente o link escaneado,
-- com a assinatura do QR — reabrir a página sem ele falha na SEFAZ-SP).
ALTER TABLE nfce_documents ADD COLUMN cnpj TEXT;
ALTER TABLE nfce_documents ADD COLUMN source_url TEXT;
`,
  },
  {
    version: 11,
    name: 'v20_saldo_inicial_data',
    sql: '', // aplicado por fn (guarda de existência da coluna)
    fn: async (driver) => {
      // v20 (bug do usuário): o SALDO INICIAL ganha DATA ÂNCORA.
      // Antes o initial_balance_cents era tratado como válido "desde sempre":
      // qualquer lançamento com data ANTERIOR ao momento em que aquele saldo era
      // verdade entrava POR CIMA do valor inicial (contagem em dobro) e meses
      // passados mostravam um saldo que nunca existiu — o "Saldo do dia
      // Previsto/Efetivado" nunca batia com o extrato real.
      // Semântica nova (quando a data está preenchida):
      //  · o saldo inicial é o valor NO INÍCIO do dia informado (00:00);
      //  · lançamentos DO dia da âncora em diante somam por cima;
      //  · lançamentos ANTERIORES à âncora já estão DENTRO do saldo inicial
      //    (não somam de novo);
      //  · dias ANTERIORES à âncora mostram saldo 0,00 (desconhecido).
      // NULL mantém o comportamento antigo ("vale desde sempre") — nada muda
      // para contas existentes até o usuário informar a data na tela Contas.
      const cols = await driver.getAllAsync<{ name: string }>("PRAGMA table_info('accounts')");
      if (!cols.some((c) => c.name === 'initial_balance_date')) {
        await driver.execAsync('ALTER TABLE accounts ADD COLUMN initial_balance_date TEXT;');
      }
    },
  },
  {
    version: 12,
    name: 'v26_fixa_cartao_mes_da_fatura',
    sql: '', // aplicado por fn (guarda de existência da coluna)
    fn: async (driver) => {
      // v26: conta FIXA no cartão pode escolher o "mês da fatura" — guardado como
      // DESLOCAMENTO (em meses) sobre a regra de corte do cartão, para valer
      // em todas as ocorrências (0 = regra padrão do fechamento).
      const cols = await driver.getAllAsync<{ name: string }>("PRAGMA table_info('recurrence_rules')");
      if (!cols.some((c) => c.name === 'invoice_month_offset')) {
        await driver.execAsync('ALTER TABLE recurrence_rules ADD COLUMN invoice_month_offset INTEGER NOT NULL DEFAULT 0;');
      }
    },
  },
  {
    version: 13,
    name: 'v37_tabela_da_verdade',
    sql: '', // aplicado por fn (guarda de existência de cada coluna)
    fn: async (driver) => {
      // v37 — TABELA DA VERDADE (pedido do usuário): unificar o MESMO produto
      // entre lojas DIFERENTES (Assaí 123 = Carrefour 456 = Empório 789) e
      // aprender com cada decisão para a próxima nota não perguntar de novo.
      //
      //  · product_aliases.cnpj      — a chave da verdade é o CNPJ fiscal
      //    (o store_name varia: "SENDAS DISTRIBUIDORA" × "Assaí"); o código
      //    interno da loja passa a ser único POR CNPJ, não por nome;
      //  · product_aliases.match_count / last_matched_at — telemetria: quantas
      //    notas cada alias já resolveu (desempenho visível do aprendizado);
      //  · nfce_items.match_type / match_score — LOG DA DECISÃO de cada item:
      //    EAN | ALIAS (código) | FUZZY (nome, com score) | MANUAL (você
      //    decidiu) | NEW (produto novo, classificar uma vez).
      const aliasCols = await driver.getAllAsync<{ name: string }>("PRAGMA table_info('product_aliases')");
      if (!aliasCols.some((c) => c.name === 'cnpj')) {
        await driver.execAsync('ALTER TABLE product_aliases ADD COLUMN cnpj TEXT;');
      }
      if (!aliasCols.some((c) => c.name === 'match_count')) {
        await driver.execAsync('ALTER TABLE product_aliases ADD COLUMN match_count INTEGER NOT NULL DEFAULT 0;');
      }
      if (!aliasCols.some((c) => c.name === 'last_matched_at')) {
        await driver.execAsync('ALTER TABLE product_aliases ADD COLUMN last_matched_at TEXT;');
      }
      await driver.execAsync(
        `CREATE INDEX IF NOT EXISTS idx_aliases_cnpj_code
           ON product_aliases (cnpj, store_product_code)
          WHERE store_product_code IS NOT NULL AND cnpj IS NOT NULL`
      );
      await driver.execAsync(
        'CREATE INDEX IF NOT EXISTS idx_aliases_product ON product_aliases (product_id)'
      );
      const itemCols = await driver.getAllAsync<{ name: string }>("PRAGMA table_info('nfce_items')");
      if (!itemCols.some((c) => c.name === 'match_type')) {
        await driver.execAsync('ALTER TABLE nfce_items ADD COLUMN match_type TEXT;');
      }
      if (!itemCols.some((c) => c.name === 'match_score')) {
        await driver.execAsync('ALTER TABLE nfce_items ADD COLUMN match_score REAL;');
      }
    },
  },
  {
    version: 14,
    name: 'v42_orcamentos_poupanca',
    sql: /* sql */ `
-- v42 — ORÇAMENTOS + POUPANÇA (pedido do usuário)
-- 1. ORÇAMENTOS mensais por categoria (item ▸ subitem) — valor único que se
--    repete todo mês até desativar. Um orçamento por categoria.
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_category ON budgets(category_id);

-- 2. PLANOS de poupança — MONTHLY (valor fixo todo mês, no dia escolhido) ou
--    CLOSING (no fechamento do mês, o saldo previsto positivo vira estimativa).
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

-- 3. OCORRÊNCIAS mensais da poupança — a transferência prevista (FORECAST,
--    transação PENDING) ou já efetivada (a TRANSFER confirmada entra no
--    saldo). MONTHLY: uma entry por plano/mês (UNIQUE parcial); CLOSING: uma
--    entry por mês (a estimativa de fechamento confirmada pelo usuário).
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
CREATE UNIQUE INDEX IF NOT EXISTS uq_savings_monthly
  ON savings_entries(plan_id, month) WHERE kind = 'MONTHLY' AND plan_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_savings_closing
  ON savings_entries(month) WHERE kind = 'CLOSING';
CREATE INDEX IF NOT EXISTS idx_savings_month ON savings_entries(month);
`,
  },
  {
    version: 48,
    name: 'v48_performance',
    sql: '', // v61: aplicado por fn com GUARDAS — a v48 original quebrava em bancos antigos
    fn: async (driver) => {
      // v48 original fazia CREATE INDEX ON nfce_documents(created_at), mas
      // nfce_documents NUNCA teve created_at no SCHEMA_V1 (só issued_at).
      // Banco antigo (user_version 14) → "no such column: created_at" → bootstrap error → tela vermelha.
      const docsCols = await driver.getAllAsync<{ name: string }>("PRAGMA table_info('nfce_documents')");
      if (!docsCols.some((c) => c.name === 'created_at')) {
        await driver.execAsync('ALTER TABLE nfce_documents ADD COLUMN created_at TEXT;');
        // Backfill: usa issued_at (que existe desde o início) como created_at
        await driver.execAsync('UPDATE nfce_documents SET created_at = issued_at WHERE created_at IS NULL;');
      }
      await driver.execAsync('CREATE INDEX IF NOT EXISTS idx_pantry_stock_product ON pantry_stock(product_id);');
      await driver.execAsync('CREATE INDEX IF NOT EXISTS idx_pantry_ledger_created ON pantry_ledger(created_at);');
      await driver.execAsync('CREATE INDEX IF NOT EXISTS idx_nfce_docs_date ON nfce_documents(created_at);');
    },
  },
  {
    version: 49,
    name: 'v61_reparo_banco_antigo',
    sql: '', // v61: REPARO — garante que TODAS as colunas que o código espera existam, mesmo em banco de 2024/2025
    fn: async (driver) => {
      const colsOf = async (t: string) => (await driver.getAllAsync<{ name: string }>(`PRAGMA table_info('${t}')`)).map((c) => c.name);
      const ensure = async (table: string, col: string, ddl: string) => {
        const cols = await colsOf(table);
        if (!cols.includes(col)) await driver.execAsync(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
      };
      // Catadão v61 — cada linha abaixo é um "no such column" que já apareceu ou ia aparecer:
      // 1) nfce_documents.created_at (v48) — já garantido acima, reforça aqui
      await ensure('nfce_documents', 'created_at', 'created_at TEXT');
      await ensure('nfce_documents', 'cnpj', 'cnpj TEXT');
      await ensure('nfce_documents', 'source_url', 'source_url TEXT');
      // 2) products_catalog.pantry_policy (v57) — NUNCA teve migração! Código faz SET pantry_policy, banco antigo não tem.
      await ensure('products_catalog', 'pantry_policy', "pantry_policy TEXT NOT NULL DEFAULT 'ASK'");
      // 3) products_catalog.origin já existe no schema, mas garante
      await ensure('products_catalog', 'origin', "origin TEXT NOT NULL DEFAULT 'USER'");
      // 4) product_aliases (v37) — cnpj / match_count / last_matched_at
      await ensure('product_aliases', 'cnpj', 'cnpj TEXT');
      await ensure('product_aliases', 'match_count', 'match_count INTEGER NOT NULL DEFAULT 0');
      await ensure('product_aliases', 'last_matched_at', 'last_matched_at TEXT');
      // 5) nfce_items (v37) — match_type / match_score
      await ensure('nfce_items', 'match_type', 'match_type TEXT');
      await ensure('nfce_items', 'match_score', 'match_score REAL');
      // 6) accounts / cards / categories — archived_at, initial_balance_date, etc.
      await ensure('accounts', 'archived_at', 'archived_at TEXT');
      await ensure('accounts', 'initial_balance_date', 'initial_balance_date TEXT');
      await ensure('cards', 'archived_at', 'archived_at TEXT');
      await ensure('cards', 'limit_cents', 'limit_cents INTEGER');
      await ensure('categories', 'archived_at', 'archived_at TEXT');
      await ensure('categories', 'icon', 'icon TEXT');
      await ensure('categories', 'direction', "direction TEXT NOT NULL DEFAULT 'BOTH'");
      // 7) transactions / recurrence_rules — parent, group, category, invoice_month_offset
      await ensure('transactions', 'parent_transaction_id', 'parent_transaction_id TEXT');
      await ensure('recurrence_rules', 'category_id', 'category_id TEXT');
      await ensure('recurrence_rules', 'group_transaction_id', 'group_transaction_id TEXT');
      await ensure('recurrence_rules', 'invoice_month_offset', 'invoice_month_offset INTEGER NOT NULL DEFAULT 0');
      await ensure('installment_plans', 'group_transaction_id', 'group_transaction_id TEXT');
      // 8) v54 — amarração OFX: código FEBRABAN do banco + últimos 4 da conta
      await ensure('accounts', 'bank_code', 'bank_code TEXT');
      await ensure('accounts', 'bank_acct_last4', 'bank_acct_last4 TEXT');
      // Índices (idempotentes)
      await driver.execAsync('CREATE INDEX IF NOT EXISTS idx_aliases_cnpj_code ON product_aliases (cnpj, store_product_code) WHERE store_product_code IS NOT NULL AND cnpj IS NOT NULL;');
      await driver.execAsync('CREATE INDEX IF NOT EXISTS idx_aliases_product ON product_aliases (product_id);');
      await driver.execAsync('CREATE INDEX IF NOT EXISTS idx_nfce_docs_date ON nfce_documents(created_at);');
    },
  },
  {
    version: 50,
    name: 'v63_1_ofx_amarracao_banco',
    sql: '', // v63.1: colunas da amarração OFX (v54) — banco novo já nasce com elas (schema.ts); bancos antigos ganham aqui
    fn: async (driver) => {
      const cols = (await driver.getAllAsync<{ name: string }>("PRAGMA table_info('accounts')")).map((c) => c.name);
      if (!cols.includes('bank_code')) await driver.execAsync('ALTER TABLE accounts ADD COLUMN bank_code TEXT;');
      if (!cols.includes('bank_acct_last4')) await driver.execAsync('ALTER TABLE accounts ADD COLUMN bank_acct_last4 TEXT;');
    },
  },
  {
    version: 51,
    name: 'v68_repetir_cadencia',
    sql: '', // v68: "Repetir" no Novo Lançamento — cadência das contas fixas e parcelas
    fn: async (driver) => {
      const ensure = async (table: string, col: string, ddl: string) => {
        const cols = (await driver.getAllAsync<{ name: string }>(`PRAGMA table_info('${table}')`)).map((c) => c.name);
        if (!cols.includes(col)) await driver.execAsync(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
      };
      // Contas fixas (Fixo) e planos (Parcelado): step_months = de quantos em
      // quantos meses a ocorrência/parcela nasce (1=mensal, 2=bimestral,
      // 3=trimestral, 6=semestral, 12=anual); step_days = cadência em dias
      // (7=semanal). Banco antigo: default mensal (comportamento de sempre).
      await ensure('recurrence_rules', 'step_months', 'step_months INTEGER NOT NULL DEFAULT 1');
      await ensure('recurrence_rules', 'step_days', 'step_days INTEGER');
      await ensure('installment_plans', 'step_months', 'step_months INTEGER NOT NULL DEFAULT 1');
      await ensure('installment_plans', 'step_days', 'step_days INTEGER');
    },
  },
  {
    version: 52,
    name: 'v69_mensagens_bancarias_lista_desejos',
    sql: /* sql */ `
-- v69: banco novo já nasce com as tabelas (schema.ts); bancos antigos criam aqui.
CREATE TABLE IF NOT EXISTS bank_messages (
  id TEXT PRIMARY KEY NOT NULL,
  sender TEXT,
  body TEXT NOT NULL,
  received_at TEXT NOT NULL,
  tx_date TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  kind TEXT NOT NULL CHECK (kind IN ('DEBIT','CREDIT')),
  description TEXT,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','LANCADO','DESCARTADA')),
  transaction_id TEXT REFERENCES transactions(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bank_messages_status ON bank_messages(status, received_at);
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
);
CREATE INDEX IF NOT EXISTS idx_wishlist_status ON wishlist_items(status, classificacao);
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
CREATE INDEX IF NOT EXISTS idx_wishlist_reserves_item ON wishlist_reserves(item_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_reserves_dest ON wishlist_reserves(to_account_id);
`,
  },
  {
    version: 53,
    name: 'v70_notificacoes_bancarias',
    sql: '', // v70: notificações bancárias (não SMS) — parser ganha forma de pagamento e final do cartão
    fn: async (driver) => {
      const ensure = async (table: string, col: string, ddl: string) => {
        const cols = (await driver.getAllAsync<{ name: string }>(`PRAGMA table_info('${table}')`)).map((c) => c.name);
        if (!cols.includes(col)) await driver.execAsync(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
      };
      // bank_messages (v69/v52): novas colunas da notificação bancária —
      // payment_method = forma de pagamento citada ('DEBITO' | 'CREDITO' | NULL);
      // card_final = 4 últimos dígitos do cartão quando a notificação cita.
      await ensure('bank_messages', 'payment_method', "payment_method TEXT CHECK (payment_method IN ('DEBITO','CREDITO'))");
      await ensure('bank_messages', 'card_final', 'card_final TEXT');
    },
  },
  {
    version: 54,
    name: 'v72_renomeia_conta_reserva_programacao',
    // v72 — a feature "Lista de Desejos" passou a se chamar "Programação de
    // Compra". O NOME da caixinha vive NO BANCO (accounts.name) — sem esta
    // migração o app criaria uma SEGUNDA conta com o nome novo e a reserva
    // antiga ficaria órfã. Renomeia a conta existente (idêntico em id, saldo
    // e reservas — só o nome muda).
    sql: `
UPDATE accounts SET name = 'Reserva · Programação de Compra'
 WHERE name = 'Reserva · Lista de Desejos' AND archived_at IS NULL;
`,
  },
    // v86 (DESEMPENHO): as consultas por mês passaram de substr(col,1,7)/LIKE
    // para faixa (>= início AND < fim). Sem estes índices a faixa ainda faria
    // full scan; com eles o SQLite resolve por range scan.
    {
      version: 55,
      name: 'v86_indices_performance',
      sql: '',
      fn: async (driver) => {
        const idx: Array<[string, string]> = [
          ['idx_tx_occurred_on', 'transactions(occurred_on)'],
          ['idx_tx_recurrence_date', 'transactions(recurrence_rule_id, occurred_on)'],
          ['idx_fm_effective_date', 'financial_moves(effective_date)'],
          ['idx_inv_due_date', 'invoices(due_date)'],
          ['idx_inst_due_date', 'installments(due_date)'],
          ['idx_rules_group', 'recurrence_rules(group_transaction_id)'],
          ['idx_plans_group', 'installment_plans(group_transaction_id)'],
        ];
        for (const [name, target] of idx) {
          await driver.execAsync(`CREATE INDEX IF NOT EXISTS ${name} ON ${target};`);
        }
      },
    },
    // v87: "NÃO PAGO" escolhido pelo usuário passa a ser MEMORIZADO — antes a
    // promoção automática (vencida → efetivada) voltava atrás da escolha do
    // usuário no próximo abrir do app e o saldo mudava sozinho.
    {
      version: 56,
      name: 'v87_nao_pago_manual',
      sql: '',
      fn: async (driver) => {
        const cols = (await driver.getAllAsync<{ name: string }>("PRAGMA table_info('transactions')")).map(
          (c) => c.name
        );
        if (!cols.includes('payment_hold')) {
          await driver.execAsync('ALTER TABLE transactions ADD COLUMN payment_hold INTEGER NOT NULL DEFAULT 0;');
        }
      },
    },
    // v88: as CATEGORIAS PADRÃO saem do app — o usuário reclamou de
    // "categorias que não fui eu que cadastrei". O banco novo já nasce sem
    // nenhuma (a migração v2 não insere mais nada) e esta migração remove
    // das bases já existentes as categorias do seed ANTIGO, com duas
    // proteções: só sai a que está INTACTA (nome igual ao do seed — se o
    // usuário renomeou, fica) e só a que NÃO está em uso (movimentação,
    // conta fixa, catálogo da despensa ou subcategoria) — nenhum dado
    // quebra por causa de uma limpeza.
    {
      version: 57,
      name: 'v88_remove_categorias_padrao',
      sql: '',
      fn: async (driver) => {
        const tabelas = await driver.getAllAsync<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table'"
        );
        const tem = (t: string) => tabelas.some((x) => x.name === t);
        for (const c of PRESET_CATEGORIES) {
          const usos = await driver.getFirstAsync<{ n: number }>(
            `SELECT
               (SELECT COUNT(*) FROM transactions WHERE category_id = ?)
             + (SELECT COUNT(*) FROM recurrence_rules WHERE category_id = ?)
             + (SELECT COUNT(*) FROM categories WHERE parent_id = ?)
             + (SELECT COUNT(*) FROM products_catalog WHERE category_id = ?) AS n`,
            [c.id, c.id, c.id, c.id]
          );
          let emUso = usos?.n ?? 0;
          // tabelas extras que também podem apontar para a categoria
          for (const tabela of ['nfce_items', 'pantry_items', 'pantry_stock']) {
            if (emUso > 0) break;
            if (!tem(tabela)) continue;
            const cols = await driver.getAllAsync<{ name: string }>(
              `PRAGMA table_info('${tabela}')`
            );
            if (!cols.some((x) => x.name === 'category_id')) continue;
            const usa = await driver.getFirstAsync<{ n: number }>(
              `SELECT COUNT(*) AS n FROM "${tabela}" WHERE category_id = ?`,
              [c.id]
            );
            emUso += usa?.n ?? 0;
          }
          if (emUso > 0) continue;
          await driver.runAsync('DELETE FROM categories WHERE id = ? AND name = ?', [c.id, c.name]);
        }
      },
    },
    // v94: a regra do produto pediu que toda conta do tipo POUPANÇA saia do
    // saldo geral (a caderneta é um destino de transferência — não pode
    // somar de novo em "Aparece no saldo do Fluxo"). A tela de cadastro já
    // impede o toggle para SAVINGS e força o flag em 0 na criação/edição;
    // esta migração normaliza bancos existentes (poupança marcada como
    // SIM volta para NÃO). Idempotente.
    {
      version: 58,
      name: 'v94_poupanca_fora_saldo',
      sql: `
UPDATE accounts SET include_in_general_balance = 0
 WHERE type = 'SAVINGS' AND include_in_general_balance <> 0;
`,
    },
    // v98 — DESEMPENHO DO FLUXO: índices ausentes em bancos antigos (os que
    // o v55 não criou) + coluna de valor unitário nos itens NFC-e + tabela
    // de regras "nunca mais" para ignorar itens de NFC-e definitivamente.
    // Sem esses índices a rotina do cartão de orçamento varria o histórico
    // inteiro com subconsulta por linha (`getMonthFluxAdjust`).
    {
      version: 59,
      name: 'v98_indices_perf_unidade_nfce',
      sql: '',
      fn: async (driver) => {
        const idx: Array<[string, string]> = [
          // transactions: orçamento/poupança/leitura por ESCOPO/MÊS/STATUS
          ['idx_tx_account_date', 'transactions(account_id, occurred_on)'],
          ['idx_tx_card_date', 'transactions(card_id, occurred_at)'],
          ['idx_trans_acc_amt_date', 'transactions(account_id, amount_cents, occurred_on)'],
          // orçamento: `WHERE t.category_id IN (...)` sem varredura de tabela
          ['idx_tx_category', 'transactions(category_id)'],
          // orçamento: `WHERE t.kind = ?` + `t.source_system != ?` (group headers)
          ['idx_tx_kind_source', 'transactions(kind, source_system)'],
          // saldo do dia: `fm.account_id IN (...) AND fm.status = ? AND fm.effective_date <= ?`
          ['idx_move_account_date_status', 'financial_moves(account_id, effective_date, status)'],
          // faturas: `WHERE inv.card_id = ? AND inv.reference_month = ?`
          ['idx_inv_card_month', 'invoices(card_id, reference_month)'],
          // items de fatura: `ii.transaction_id = ?` (subconsulta por linha em orçamento)
          ['idx_inv_item_tx', 'invoice_items(transaction_id)'],
          // items de fatura: `ii.invoice_id IN (...)` (lista de fatura do mês)
          ['idx_inv_item_invoice', 'invoice_items(invoice_id)'],
          // parcelas: `i.plan_id IN (...) AND i.status = ?` (orçamento/programação)
          ['idx_inst_plan_status', 'installments(plan_id, status)'],
        ];
        for (const [name, target] of idx) {
          await driver.execAsync(`CREATE INDEX IF NOT EXISTS ${name} ON ${target};`);
        }
        // valor unitário em cada item da NFC-e (recuperado do QR/portal)
        await driver.execAsync(
          'ALTER TABLE nfce_items ADD COLUMN unit_price_cents INTEGER'
        );
        // tabela para "não entrar nunca mais" (mesma loja/EAN/descrição)
        await driver.execAsync(`
CREATE TABLE IF NOT EXISTS nfce_item_ignores (
  id TEXT PRIMARY KEY NOT NULL,
  cnpj TEXT,
  ean TEXT,
  store_product_code TEXT,
  description_norm TEXT NOT NULL,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_nfce_ignores_cnpj_code ON nfce_item_ignores(cnpj, store_product_code);
CREATE INDEX IF NOT EXISTS idx_nfce_ignores_cnpj_ean ON nfce_item_ignores(cnpj, ean);
CREATE INDEX IF NOT EXISTS idx_nfce_ignores_cnpj_desc ON nfce_item_ignores(cnpj, description_norm);
        `);
      },
    },
    // v100 — NOME/AMARRAÇÃO/DESPENSA/LISTA/ORÇAMENTO (pedido do usuário):
    //  · products_catalog.stock_control + status (Catálogo: 1 formulário com •)
    //  · nfce_store_categories: categoria lembrada por CNPJ (orçamento)
    //  · nfce_documents.budget_split_json: split congelado por item (subcat
    //    com orçamento próprio desconta do orçamento dela, classificação
    //    tardia não recalcula)
    //  · UNIQUE(product_aliases(cnpj,store_product_code))
    //  · UNIQUE(nfce_documents(transaction_id)): 1 NF = 1 lançamento
    //  · backfill: classificar como Com controle os produtos em uso;
    //    renomear produtos para a forma de exibição com bullet
    {
      version: 60,
      name: 'v100_nome_amarracao_despensa_lista_orcamento',
      sql: '',
      fn: async (driver) => {
        // 1) Colunas do catálogo (idempotente — guarda "duplicate column" aplicada na própria transactionAsync)
        await driver.execAsync(
          `ALTER TABLE products_catalog ADD COLUMN stock_control INTEGER NOT NULL DEFAULT 0`
        );
        await driver.execAsync(
          // SQLite não tem IF NOT EXISTS em ALTER, então o migrations.ts v61+
          // já tolera "duplicate column". Aqui garantimos via try/catch.
          `ALTER TABLE products_catalog ADD COLUMN status TEXT NOT NULL DEFAULT 'ATIVO'`
        );

        // 2) Memória de categoria por CNPJ (usada na tela Lançamento quando há NF)
        await driver.execAsync(`
          CREATE TABLE IF NOT EXISTS nfce_store_categories (
            cnpj TEXT PRIMARY KEY NOT NULL,
            category_id TEXT REFERENCES categories(id),
            updated_at TEXT
          );
        `);

        // 3) Split de orçamento congelado por NF
        await driver.execAsync(
          `ALTER TABLE nfce_documents ADD COLUMN budget_split_json TEXT`
        );

        // 4) UNIQUE(cnpj, store_product_code) na tabela da verdade.
        //    Antes de criar o índice, dedupe (mantém o de match mais recente).
        const dupes = await driver.getAllAsync<{ cnpj: string; store_product_code: string; n: number }>(
          `SELECT cnpj, store_product_code, COUNT(*) AS n
             FROM product_aliases
            WHERE cnpj IS NOT NULL AND store_product_code IS NOT NULL
            GROUP BY cnpj, store_product_code
           HAVING COUNT(*) > 1`
        );
        for (const d of dupes) {
          const rows = await driver.getAllAsync<{ id: string; last_matched_at: string | null; match_count: number }>(
            `SELECT id, last_matched_at, COALESCE(match_count,0) AS mc
               FROM product_aliases
              WHERE cnpj = ? AND store_product_code = ?
              ORDER BY COALESCE(last_matched_at,'') DESC, mc DESC`,
            [d.cnpj, d.store_product_code]
          );
          // mantém o primeiro (mais recente), apaga os demais
          for (let i = 1; i < rows.length; i++) {
            await driver.runAsync('DELETE FROM product_aliases WHERE id = ?', [rows[i].id]);
          }
        }
        await driver.execAsync(`
          CREATE UNIQUE INDEX IF NOT EXISTS uq_alias_cnpj_code
            ON product_aliases(cnpj, store_product_code)
            WHERE cnpj IS NOT NULL AND store_product_code IS NOT NULL;
        `);

        // 5) UNIQUE(transaction_id) no nfce_documents: 1 NF = 1 lançamento.
        //    Dedupe: a NF mais recente vence; as demais ficam com transaction_id NULL.
        const txDupes = await driver.getAllAsync<{ transaction_id: string; n: number }>(
          `SELECT transaction_id, COUNT(*) AS n FROM nfce_documents
            WHERE transaction_id IS NOT NULL
            GROUP BY transaction_id HAVING COUNT(*) > 1`
        );
        for (const d of txDupes) {
          await driver.runAsync(
            `UPDATE nfce_documents SET transaction_id = NULL
              WHERE transaction_id = ?
                AND access_key NOT IN (SELECT access_key FROM nfce_documents
                                        WHERE transaction_id = ?
                                        ORDER BY created_at DESC LIMIT 1)`,
            [d.transaction_id, d.transaction_id]
          );
        }
        await driver.execAsync(`
          CREATE UNIQUE INDEX IF NOT EXISTS uq_nfce_doc_transaction
            ON nfce_documents(transaction_id)
            WHERE transaction_id IS NOT NULL;
        `);

        // 6) Backfill de controle de estoque e de status
        //    Com controle: produto tem qualquer linha em pantry_stock/ledger
        //    OU origem NFCE OU pantry_policy='ALWAYS'; demais: Sem controle.
        await driver.runAsync(
          `UPDATE products_catalog SET stock_control = 1
            WHERE pantry_policy = 'ALWAYS'
               OR origin = 'NFCE'
               OR id IN (SELECT product_id FROM pantry_stock)
               OR id IN (SELECT DISTINCT product_id FROM pantry_ledger)`,
          []
        );
        // status: marca INATIVO os produtos sem estoque mas com aliases já
        // criados (mantém cadastro para histórico); não é obrigatório.
        // Por padrão tudo fica ATIVO — o usuário marca Inativo à mão.

        // 7) Backfill de NOME: garante que cada produto esteja na forma de
        //    EXIBIÇÃO com bullet. NÃO renomeia itens (alias textual guarda o
        //    que veio da NF, para auditoria). Idempotente — productKey(name)
        //    é estável sob transformações de maiúscula/sem acento.
        const rows = await driver.getAllAsync<{ id: string; name: string; origin: string }>(
          `SELECT id, name, origin FROM products_catalog WHERE origin = 'NFCE'`
        );
        for (const row of rows) {
          // Se a chave já começa com bullet, está no formato novo — deixa.
          if (/\s•\s/.test(row.name)) continue;
          const rebuilt = rebuildDisplayName(row.name);
          if (rebuilt && rebuilt !== row.name) {
            await driver.runAsync('UPDATE products_catalog SET name = ? WHERE id = ?', [rebuilt, row.id]);
          }
        }
      },
    },
    // v104 — LISTA DE COMPRA SALVA: o carrinho único (despensa_lista_compra em
    // app_settings) sai e dá lugar a 2 tabelas próprias. Cada lista tem
    // cabeçalho (nome, datas, status) e itens com quantidade na UNIDADE BASE
    // (g, ml, un) — mantém compat com KG via parseKgToGrams e com UN inteiro.
    //  · shopping_lists: cabeçalho. status = 'OPEN' | 'CLOSED' (não decidido em tela).
    //  · shopping_list_items: itens por lista. UNIQUE(list_id, product_id) para
    //    evitar duplicar o mesmo produto na mesma lista.
    // Migração antiga (cart em app_settings): o conteúdo existente é convertido
    // em uma lista "Lista anterior" só se houver itens salvos.
    {
      version: 61,
      name: 'v104_listas_compra_salvas',
      sql: '', // aplicado por fn (precisa migrar carrinho do app_settings)
      fn: async (driver) => {
        await driver.execAsync(/* sql */ `
CREATE TABLE IF NOT EXISTS shopping_lists (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED'))
);
CREATE TABLE IF NOT EXISTS shopping_list_items (
  id TEXT PRIMARY KEY NOT NULL,
  list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products_catalog(id),
  qty_base INTEGER NOT NULL CHECK (qty_base > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_shopping_list_item
  ON shopping_list_items(list_id, product_id);
CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list
  ON shopping_list_items(list_id);
        `);
        // v104: migra o carrinho ÚNICO (v72) para a primeira lista, se houver.
        // O carrinho guardava só product_id — quantidade padrão 1 na unidade
        // base (o usuário ajustava ao "Ver lista"). Mantém o nome
        // "Lista anterior" como rótulo amigável.
        const raw = await driver.getFirstAsync<{ value: string | null }>(
          "SELECT value FROM app_settings WHERE key = 'despensa_lista_compra'"
        );
        if (raw?.value) {
          let productIds: string[] = [];
          try {
            const arr = JSON.parse(raw.value);
            if (Array.isArray(arr)) productIds = arr.filter((x) => typeof x === 'string');
          } catch {
            /* best-effort */
          }
          if (productIds.length > 0) {
            const now = new Date().toISOString();
            const listId = `list-${now.replace(/[^0-9]/g, '')}-${Math.random().toString(36).slice(2, 8)}`;
            await driver.runAsync(
              `INSERT INTO shopping_lists (id, name, created_at, updated_at, status)
               VALUES (?, 'Lista anterior', ?, ?, 'OPEN')`,
              [listId, now, now]
            );
            // Dedup antes de inserir (a chave uq_shopping_list_item garante 1 ocorrência).
            const unique = Array.from(new Set(productIds));
            for (const pid of unique) {
              await driver.runAsync(
                `INSERT INTO shopping_list_items (id, list_id, product_id, qty_base)
                 VALUES (?, ?, ?, 1)`,
                [`item-${listId}-${pid}`, listId, pid]
              );
            }
          }
          // Apaga o setting legado (a partir de agora tudo passa pela tabela).
          await driver.runAsync("DELETE FROM app_settings WHERE key = 'despensa_lista_compra'");
        }
      },
    },
    // -------------------------------------------------------------------------
    // v16 — livro-razão mensal (month_ledger): cada mês vira uma linha com o
    // fechamento líquido do Previsto/Efetivado. O saldo de um mês passa a ser
    // a abertura do mês seguinte; a hierarquia (orçamento → programação →
    // poupança mensal → fechamento) é aplicada uma única vez por mês e o
    // resultado persiste. Os triggers nas tabelas de origem INVALIDAM o livro
    // (ledger_dirty_from) sempre que algo muda; a próxima leitura recalcula
    // só do mês alterado para frente. As tabelas month_ledger* NÃO entram
    // no BackupService (são cache reconstruível); a constante
    // LEDGER_RULES_VERSION no código invalida caches antigos após upgrade.
    // -------------------------------------------------------------------------
    {
      version: 62,
      name: 'v16_month_ledger',
      sql: '',
      fn: async (driver) => {
        // 1) tabelas
        await driver.execAsync(`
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
CREATE INDEX IF NOT EXISTS idx_month_ledger_wishlist_month
  ON month_ledger_wishlist(month);
        `);

        // 2) chaves de controle em app_settings (key-value); INSERT OR IGNORE
        // é idempotente
        await driver.execAsync(`
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('ledger_dirty_from', '0000-00');
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('ledger_today_month', '');
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('ledger_rules_version', '1');
        `);

        // 3) triggers — baixam a marca d'água com MIN até o mês da mudança.
        // Para tabelas SEM coluna de mês (budgets, accounts, savings_plans,
        // wishlist_items, invoice_items, categories, cards, products_catalog,
        // shopping_lists, shopping_list_items), a invalidação vai inteira
        // para '0000-00' (recalcular tudo é o caminho seguro).

        // helper de SQL inline para atualização da marca — note que
        // '0000-00' é o chão (tudo precisa recalcular) e '9999-12' é o
        // teto (nada precisa recalcular). Comparação lexicográfica funciona
        // porque o formato é sempre 'YYYY-MM'.
        const dirtyUpd = (colExpr: string) => `
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN ${colExpr} IS NOT NULL AND ${colExpr} < value THEN ${colExpr}
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';
`;
        const dirtySetZero = `
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
`;

        // 3a) tabelas COM coluna de mês
        const withDate: Array<{
          table: string;
          col: string;          // nome da coluna YYYY-MM-DD (ou YYYY-MM)
          op: 'INS' | 'UPD' | 'DEL';
          monthExpr?: string;   // expressão que produz 'YYYY-MM' (default = substr(col,1,7))
        }> = [
          { table: 'transactions',        col: 'occurred_on',  op: 'INS', monthExpr: "substr(NEW.occurred_on,1,7)" },
          { table: 'transactions',        col: 'occurred_on',  op: 'UPD', monthExpr: "substr(NEW.occurred_on,1,7)" },
          { table: 'transactions',        col: 'occurred_on',  op: 'DEL', monthExpr: "substr(OLD.occurred_on,1,7)" },
          { table: 'installments',        col: 'due_date',     op: 'INS', monthExpr: "substr(NEW.due_date,1,7)" },
          { table: 'installments',        col: 'due_date',     op: 'UPD', monthExpr: "substr(NEW.due_date,1,7)" },
          { table: 'installments',        col: 'due_date',     op: 'DEL', monthExpr: "substr(OLD.due_date,1,7)" },
          { table: 'installment_plans',   col: 'first_due_date', op: 'INS', monthExpr: "substr(NEW.first_due_date,1,7)" },
          { table: 'installment_plans',   col: 'first_due_date', op: 'UPD', monthExpr: "substr(NEW.first_due_date,1,7)" },
          { table: 'installment_plans',   col: 'first_due_date', op: 'DEL', monthExpr: "substr(OLD.first_due_date,1,7)" },
          // invoices: due_date é a coluna canônica; se NULL usa period_end
          { table: 'invoices',            col: 'due_date',     op: 'INS', monthExpr: "(CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END)" },
          { table: 'invoices',            col: 'due_date',     op: 'UPD', monthExpr: "(CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END)" },
          { table: 'invoices',            col: 'due_date',     op: 'DEL', monthExpr: "(CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END)" },
          // invoice_payments: paid_on é a coluna
          { table: 'invoice_payments',    col: 'paid_on',      op: 'INS', monthExpr: "(CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) ELSE '9999-12' END)" },
          { table: 'invoice_payments',    col: 'paid_on',      op: 'UPD', monthExpr: "(CASE WHEN NEW.paid_on IS NOT NULL THEN substr(NEW.paid_on,1,7) WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END)" },
          { table: 'invoice_payments',    col: 'paid_on',      op: 'DEL', monthExpr: "(CASE WHEN OLD.paid_on IS NOT NULL THEN substr(OLD.paid_on,1,7) ELSE '9999-12' END)" },
          // financial_moves: effective_date
          { table: 'financial_moves',     col: 'effective_date', op: 'INS', monthExpr: "substr(NEW.effective_date,1,7)" },
          { table: 'financial_moves',     col: 'effective_date', op: 'UPD', monthExpr: "substr(NEW.effective_date,1,7)" },
          { table: 'financial_moves',     col: 'effective_date', op: 'DEL', monthExpr: "substr(OLD.effective_date,1,7)" },
          // recurrence_rules: start_date
          { table: 'recurrence_rules',    col: 'start_date',   op: 'INS', monthExpr: "substr(NEW.start_date,1,7)" },
          { table: 'recurrence_rules',    col: 'start_date',   op: 'UPD', monthExpr: "(CASE WHEN substr(NEW.start_date,1,7) <= substr(OLD.start_date,1,7) THEN substr(NEW.start_date,1,7) ELSE substr(OLD.start_date,1,7) END)" },
          { table: 'recurrence_rules',    col: 'start_date',   op: 'DEL', monthExpr: "substr(OLD.start_date,1,7)" },
          // recurrence_exclusions: occurred_month já é 'YYYY-MM'
          { table: 'recurrence_exclusions', col: 'occurred_month', op: 'INS', monthExpr: "NEW.occurred_month" },
          { table: 'recurrence_exclusions', col: 'occurred_month', op: 'UPD', monthExpr: "(CASE WHEN NEW.occurred_month <= OLD.occurred_month THEN NEW.occurred_month ELSE OLD.occurred_month END)" },
          { table: 'recurrence_exclusions', col: 'occurred_month', op: 'DEL', monthExpr: "OLD.occurred_month" },
          // savings_entries: month já é 'YYYY-MM'
          { table: 'savings_entries',     col: 'month',        op: 'INS', monthExpr: "NEW.month" },
          { table: 'savings_entries',     col: 'month',        op: 'UPD', monthExpr: "(CASE WHEN NEW.month <= OLD.month THEN NEW.month ELSE OLD.month END)" },
          { table: 'savings_entries',     col: 'month',        op: 'DEL', monthExpr: "OLD.month" },
          // wishlist_reserves: created_at (ISO 8601) → substring 0..7
          { table: 'wishlist_reserves',   col: 'created_at',   op: 'INS', monthExpr: "substr(NEW.created_at,1,7)" },
          { table: 'wishlist_reserves',   col: 'created_at',   op: 'UPD', monthExpr: "(CASE WHEN substr(NEW.created_at,1,7) <= substr(OLD.created_at,1,7) THEN substr(NEW.created_at,1,7) ELSE substr(OLD.created_at,1,7) END)" },
          { table: 'wishlist_reserves',   col: 'created_at',   op: 'DEL', monthExpr: "substr(OLD.created_at,1,7)" },
          // bank_messages: tx_date é o canônico; cai em received_at
          { table: 'bank_messages',       col: 'tx_date',      op: 'INS', monthExpr: "(CASE WHEN NEW.tx_date IS NOT NULL THEN substr(NEW.tx_date,1,7) ELSE substr(NEW.received_at,1,7) END)" },
          { table: 'bank_messages',       col: 'tx_date',      op: 'UPD', monthExpr: "(CASE WHEN NEW.tx_date IS NOT NULL THEN substr(NEW.tx_date,1,7) WHEN OLD.tx_date IS NOT NULL THEN substr(OLD.tx_date,1,7) ELSE substr(NEW.received_at,1,7) END)" },
          { table: 'bank_messages',       col: 'tx_date',      op: 'DEL', monthExpr: "(CASE WHEN OLD.tx_date IS NOT NULL THEN substr(OLD.tx_date,1,7) ELSE substr(OLD.received_at,1,7) END)" },
        ];

        for (const t of withDate) {
          const action = t.op === 'INS' ? 'INSERT' : t.op === 'UPD' ? 'UPDATE' : 'DELETE';
          const expr = t.monthExpr!;
          const updSql = dirtyUpd(expr);
          await driver.execAsync(`
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_${t.table}_${t.op.toLowerCase()}
AFTER ${action} ON ${t.table}
FOR EACH ROW
BEGIN
${updSql}
END;
          `);
        }

        // 3b) tabelas SEM coluna de mês — invalidar tudo
        const noDate: string[] = [
          'budgets', 'savings_plans', 'wishlist_items', 'invoice_items',
          'accounts', 'categories', 'cards',
        ];
        for (const tbl of noDate) {
          for (const op of ['INSERT', 'UPDATE', 'DELETE'] as const) {
            await driver.execAsync(`
CREATE TRIGGER IF NOT EXISTS trg_ledger_dirty_${tbl}_${op.toLowerCase()}
AFTER ${op} ON ${tbl}
FOR EACH ROW
BEGIN
${dirtySetZero}
END;
            `);
          }
        }
      },
    },
    // -------------------------------------------------------------------------
    // v17 — TRIGGERS REFINADOS (UPDATE usa MIN(OLD, NEW)) + app_settings gate:
    //  · UPDATE em transactions / installments / installment_plans / invoices /
    //    financial_moves passa a marcar o MENOR entre o mês OLD e o mês NEW.
    //    A v16 só considerava o mês NEW, então editar a DATA de uma transação
    //    antiga (mexer em lançamento do passado) não puxava a marca para trás
    //    — o saldo do mês antigo ficava stale até invalidar manualmente.
    //  · app_settings (AFT INSERT e AFT UPDATE) só dispara quando NEW.key está
    //    entre (orcamentos_ativado, poupanca_ativado, wishlist_na_home) E no
    //    UPDATE o valor mudou de fato. As chaves ledger_* ficam de fora para
    //    não criar recursão (a própria MonthLedgerService altera
    //    ledger_dirty_from/ledger_today_month/ledger_rules_version).
    //  · v17: o `recalcRange` agora SEMPRE sobe a marca para target+1 (mesmo
    //    vindo de '0000-00') — antes o `if (current !== DIRTY_ALL)` deixava a
    //    marca presa e o Fluxo recalculava tudo a cada leitura enquanto o
    //    usuário não tocasse em outra coisa.
    // -------------------------------------------------------------------------
    {
      version: 63,
      name: 'v17_triggers_min_appsettings',
      sql: '',
      fn: async (driver) => {
        // 1) UPDATEs que precisam olhar TANTO OLD quanto NEW (a v16 só olhava
        // NEW; aqui reescrevemos marcando o MENOR dos dois meses).
        // Helper: corpo que considera NEW.month e OLD.month (com fallback caso
        // uma das colunas seja NULL). Cada tabela tem suas colunas canônicas.
        const twosidedUpdates: Array<{
          triggerName: string;
          newMonthExpr: string;  // expressão que produz 'YYYY-MM' para NEW (ou NULL)
          oldMonthExpr: string;  // expressão que produz 'YYYY-MM' para OLD (ou NULL)
        }> = [
          {
            triggerName: 'trg_ledger_dirty_transactions_update',
            newMonthExpr: "substr(NEW.occurred_on,1,7)",
            oldMonthExpr: "substr(OLD.occurred_on,1,7)",
          },
          {
            triggerName: 'trg_ledger_dirty_installments_update',
            newMonthExpr: "substr(NEW.due_date,1,7)",
            oldMonthExpr: "substr(OLD.due_date,1,7)",
          },
          {
            triggerName: 'trg_ledger_dirty_installment_plans_update',
            newMonthExpr: "substr(NEW.first_due_date,1,7)",
            oldMonthExpr: "substr(OLD.first_due_date,1,7)",
          },
          {
            triggerName: 'trg_ledger_dirty_invoices_update',
            newMonthExpr: "(CASE WHEN NEW.due_date IS NOT NULL THEN substr(NEW.due_date,1,7) WHEN NEW.period_end IS NOT NULL THEN substr(NEW.period_end,1,7) END)",
            oldMonthExpr: "(CASE WHEN OLD.due_date IS NOT NULL THEN substr(OLD.due_date,1,7) WHEN OLD.period_end IS NOT NULL THEN substr(OLD.period_end,1,7) END)",
          },
          {
            triggerName: 'trg_ledger_dirty_financial_moves_update',
            newMonthExpr: "substr(NEW.effective_date,1,7)",
            oldMonthExpr: "substr(OLD.effective_date,1,7)",
          },
        ];
        for (const t of twosidedUpdates) {
          await driver.execAsync(`DROP TRIGGER IF EXISTS ${t.triggerName};`);
          await driver.execAsync(`
CREATE TRIGGER ${t.triggerName}
AFTER UPDATE ON ${t.triggerName.replace('trg_ledger_dirty_', '').replace('_update', '')}
FOR EACH ROW
BEGIN
  UPDATE app_settings
     SET value = CASE
       WHEN value = '0000-00' THEN value
       WHEN ${t.newMonthExpr} IS NOT NULL AND ${t.newMonthExpr} < value THEN ${t.newMonthExpr}
       WHEN ${t.oldMonthExpr} IS NOT NULL AND ${t.oldMonthExpr} < value THEN ${t.oldMonthExpr}
       ELSE value
     END
   WHERE key = 'ledger_dirty_from';
END;
          `);
        }

        // 2) app_settings — gate: SOMENTE as três chaves de módulo mudam o
        // livro (orçamento/poupança/programação alteram a hierarquia inteira).
        // As chaves ledger_* (atualizadas pela própria MonthLedgerService)
        // ficam de fora para evitar recursão.
        await driver.execAsync(`DROP TRIGGER IF EXISTS trg_ledger_dirty_appsettings_insert;`);
        await driver.execAsync(`
CREATE TRIGGER trg_ledger_dirty_appsettings_insert
AFTER INSERT ON app_settings
FOR EACH ROW
WHEN NEW.key IN ('orcamentos_ativado','poupanca_ativado','wishlist_na_home')
BEGIN
  UPDATE app_settings
     SET value = '0000-00'
   WHERE key = 'ledger_dirty_from';
END;
        `);
        await driver.execAsync(`DROP TRIGGER IF EXISTS trg_ledger_dirty_appsettings_update;`);
        await driver.execAsync(`
CREATE TRIGGER trg_ledger_dirty_appsettings_update
AFTER UPDATE ON app_settings
FOR EACH ROW
WHEN NEW.key IN ('orcamentos_ativado','poupanca_ativado','wishlist_na_home')
     AND COALESCE(OLD.value,'') <> COALESCE(NEW.value,'')
BEGIN
  UPDATE app_settings
     SET value = '0000-00'
   WHERE key = 'ledger_dirty_from';
END;
        `);
      },
    },
    // v24 (DESEMPENHO): repara os índices que as migrações v3 e v59 não criavam
    // (o ALTER TABLE de coluna já existente derrubava o bloco antes do
    // CREATE INDEX). Só CREATE INDEX IF NOT EXISTS, um por execAsync, sem ALTER.
    // Sem idx_tx_parent a lista do Fluxo varria `transactions` inteira por linha.
    {
      version: 64,
      name: 'v24_indices_faltantes_fluxo',
      sql: '',
      fn: async (driver) => {
        const idx: Array<[string, string]> = [
          ['idx_tx_parent', 'transactions(parent_transaction_id)'],
          ['idx_tx_category', 'transactions(category_id)'],
          ['idx_tx_kind_source', 'transactions(kind, source_system)'],
          ['idx_inv_card_month', 'invoices(card_id, reference_month)'],
          ['idx_inv_item_tx', 'invoice_items(transaction_id)'],
          ['idx_inv_item_invoice', 'invoice_items(invoice_id)'],
          ['idx_inst_plan_status', 'installments(plan_id, status)'],
        ];
        for (const [name, target] of idx) {
          await driver.execAsync(`CREATE INDEX IF NOT EXISTS ${name} ON ${target};`);
        }
      },
    },
    // v31: remove vínculos (alias) com código de loja VAZIO — ligavam todo item sem
    // código daquela loja ao mesmo produto. Só os sem texto de apelido.
    {
      version: 65,
      name: 'v31_remove_alias_codigo_vazio',
      sql: '',
      fn: async (driver) => {
        await driver.execAsync(
          "DELETE FROM product_aliases WHERE TRIM(COALESCE(store_product_code, '')) = '' AND alias_text IS NULL;"
        );
      },
    },
    // v33 — o layout "Visualizar em Abas" › "Produto/Serviços" traz o desconto
    // POR ITEM ("Valor do Desconto"). O total do item continua bruto (bate com
    // o total de produtos da nota); o preço efetivo usa total − desconto.
    {
      version: 66,
      name: 'v33_nfce_items_discount',
      sql: 'ALTER TABLE nfce_items ADD COLUMN discount_cents INTEGER;',
    },
    // v34 — índices das consultas do extrato escopado ao mês e dos ajustes do
    // saldo do dia. Só CREATE INDEX IF NOT EXISTS (idempotente, sem ALTER):
    // o índice de `financial_moves(transaction_id)` é o que tirava o ajuste da
    // Poupança do caminho de SCAN por entry; `invoices(due_date, status)` e
    // `installments(status, due_date)` sustentam as pendências do mês.
    {
      version: 67,
      name: 'v34_indices_extrato',
      sql: '',
      fn: async (driver) => {
        const idx: Array<[string, string]> = [
          ['idx_fm_transaction', 'financial_moves(transaction_id)'],
          ['idx_fm_installment', 'financial_moves(installment_id)'],
          ['idx_inv_due_status', 'invoices(due_date, status)'],
          ['idx_inst_status_due', 'installments(status, due_date)'],
          ['idx_tx_status_date', 'transactions(status, occurred_on)'],
          ['idx_savings_tx', 'savings_entries(transaction_id)'],
        ];
        for (const [name, target] of idx) {
          await driver.execAsync(`CREATE INDEX IF NOT EXISTS ${name} ON ${target};`);
        }
      },
    },
    // v35 — poupança SEM retroativo: apaga as entries MONTHLY cujo dia é
    // anterior à data de inclusão do plano (SP), com a transação e os
    // movimentos. Não toca em CLOSING nem em transferência avulsa.
    {
      version: 68,
      name: 'v35_poupanca_sem_retroativo',
      sql: '',
      fn: async (driver) => {
        const rows = await driver.getAllAsync<{
          entry_id: string; transaction_id: string | null; occurred_on: string; created_at: string;
        }>(
          `SELECT se.id AS entry_id, se.transaction_id AS transaction_id,
                  t.occurred_on AS occurred_on, sp.created_at AS created_at
             FROM savings_entries se
             JOIN savings_plans sp ON sp.id = se.plan_id
             JOIN transactions t ON t.id = se.transaction_id
            WHERE se.kind = 'MONTHLY' AND sp.mode = 'MONTHLY'`
        );
        for (const r of rows) {
          if (!(r.occurred_on < spDateOfIso(r.created_at))) continue;
          await driver.runAsync('DELETE FROM financial_moves WHERE transaction_id = ?', [r.transaction_id]);
          await driver.runAsync('DELETE FROM savings_entries WHERE id = ?', [r.entry_id]);
          await driver.runAsync('DELETE FROM transactions WHERE id = ?', [r.transaction_id]);
        }
      },
    },
    // v36 — Programação de Compra: mês em que o item ENTRA na fila. Item
    // incluído pelo Fluxo de um mês futuro (ex.: DEZ) só concorre à sobra a
    // partir daquele mês; antes caía no mês corrente (NOV) e já debitava lá.
    // NULL = comportamento antigo (entra no mês corrente).
    {
      version: 69,
      name: 'v36_wishlist_start_month',
      sql: 'ALTER TABLE wishlist_items ADD COLUMN start_month TEXT;',
    },
    // v65 — Antecipação de parcelas: o lançamento da antecipação carrega a
    // QUANTIDADE de parcelas quitadas de uma vez e o DESCONTO obtido
    // (negativo = acréscimo de juros/multa). Só informação — todo lançamento
    // anterior nasce com NULL.
    {
      version: 70,
      name: 'v65_antecipacao_parcelas',
      sql: '',
      fn: async (driver) => {
        await driver.execAsync('ALTER TABLE transactions ADD COLUMN anticipated_installments INTEGER;');
        await driver.execAsync('ALTER TABLE transactions ADD COLUMN anticipated_discount_cents INTEGER;');
      },
    },
    // v111 — Revisão da sincronização: o usuário pode IGNORAR um lançamento
    // da Pluggy (swipe na revisão) e ele não volta mais — nem na revisão
    // nem no sincronizar. Tabela nova, só cria; não toca nos dados.
    {
      version: 71,
      name: 'v111_pluggy_dismissed',
      sql: `
CREATE TABLE IF NOT EXISTS pluggy_dismissed (
  pluggy_tx_id TEXT PRIMARY KEY NOT NULL,
  dismissed_at TEXT NOT NULL
);
`,
    },
    // v179 — Meta da poupança: a conta poupança pode ter um objetivo
    // (target_cents, opcional). NULL = sem meta, sem barrinha na Início.
    {
      version: 72,
      name: 'v179_meta_poupanca',
      sql: 'ALTER TABLE accounts ADD COLUMN target_cents INTEGER;',
    },
    // v201.1 — RETROFIT único (pedido dele em 2026-12-12): as notas antigas
    // foram lidas só na consulta resumida, sem EAN. As 10 notas salvas foram
    // relidas na consulta completa e o EAN de cada item vinculado entra aqui,
    // uma vez só — não é rotina do app. Só preenche produto sem EAN e nunca
    // rouba EAN de outro. Itens "SEM GTIN" na nota (hortifruti a kg etc.)
    // continuam sem, e EAN variável de peso (pão/bisnaquinha) ficou fora.
    {
      version: 73,
      name: 'v201_retrofit_ean_notas_antigas',
      sql: `
UPDATE products_catalog SET ean = '7898906535756' WHERE name = 'ALFACE • AMERICANA' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898906535756');
UPDATE products_catalog SET ean = '7891910020065' WHERE name = 'AÇUCAR • DEMERARA • 1KG' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7891910020065');
UPDATE products_catalog SET ean = '7898906535701' WHERE name = 'BROCOLIS NINJA • BDJ • 150G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898906535701');
UPDATE products_catalog SET ean = '7898000050124' WHERE name = 'CHAMPIGNON • 100G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898000050124');
UPDATE products_catalog SET ean = '0000078912359' WHERE name = 'CHOCOLATE • BATON • 16G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '0000078912359');
UPDATE products_catalog SET ean = '7891008123463' WHERE name = 'CHOCOLATE • TAB • 85G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7891008123463');
UPDATE products_catalog SET ean = '7898906535800' WHERE name = 'COUVE FLOR • BDJ • 150G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898906535800');
UPDATE products_catalog SET ean = '7898215151784' WHERE name = 'CREME DE LEITE - 200G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898215151784');
UPDATE products_catalog SET ean = '7896022200961' WHERE name = 'FARINHA TRIGO • PREMIUM • 1KG' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896022200961');
UPDATE products_catalog SET ean = '7896005279489' WHERE name = 'FERMENTO • 100G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896005279489');
UPDATE products_catalog SET ean = '7896005803721' WHERE name = 'FILTRO PAPEL - N° 103' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896005803721');
UPDATE products_catalog SET ean = '7898215152002' WHERE name = 'LEITE CONDENSADO - 395G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898215152002');
UPDATE products_catalog SET ean = '7896051111764' WHERE name = 'LEITE • ZERO LACTOSE • 1L' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896051111764');
UPDATE products_catalog SET ean = '7891172172106' WHERE name = 'LENCO PAPEL • BOX • 60UNI' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7891172172106');
UPDATE products_catalog SET ean = '7896292340503' WHERE name = 'MILHO VERDE • LATA • 170G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896292340503');
UPDATE products_catalog SET ean = '7898906535572' WHERE name = 'MILHO • BDJ • 600G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898906535572');
UPDATE products_catalog SET ean = '7891107101621' WHERE name = 'OLEO • SOJA • 900ML' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7891107101621');
UPDATE products_catalog SET ean = '7898131940813' WHERE name = 'OVOS • BCO • GD • 12UND' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898131940813');
UPDATE products_catalog SET ean = '7896982103388' WHERE name = 'OVOS • BCO • GD • 20UND' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896982103388');
UPDATE products_catalog SET ean = '7908643400702' WHERE name = 'PAPEL TOALHA - 2UN' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7908643400702');
UPDATE products_catalog SET ean = '7896481055515' WHERE name = 'PIPOCA • 60G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896481055515');
UPDATE products_catalog SET ean = '7898215150688' WHERE name = 'QUEIJO - MUSSARELA - 500G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898215150688');
UPDATE products_catalog SET ean = '7891991008785' WHERE name = 'REFRIGERANTE • ZERO • 1.5L' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7891991008785');
UPDATE products_catalog SET ean = '7896077600037' WHERE name = 'REQUEIJAO - 180G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7896077600037');
UPDATE products_catalog SET ean = '7891167099678' WHERE name = 'SARDINHA • ENLATADO • 110G' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7891167099678');
UPDATE products_catalog SET ean = '7897195981374' WHERE name = 'SUCO - LARANJA - 900ML' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7897195981374');
UPDATE products_catalog SET ean = '7898925213741' WHERE name = 'UVA • PASSA • ESCURA' AND (ean IS NULL OR ean = '') AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE ean = '7898925213741');
`,
    },
    // v201.1 — pictogramas das categorias (pedido de Tiago, vídeo
    // 2026-12-12): os genéricos/repetidos ganham o desenho certo, e as
    // subcategorias da Compra Mensal ganham o delas — o produto no
    // catálogo herda o pictograma da subcategoria.
    {
      version: 74,
      name: 'v201_pictogramas_categorias',
      sql: `
UPDATE categories SET icon = '💡' WHERE name = 'Consumo';
UPDATE categories SET icon = '🤝' WHERE name = 'Empréstimo';
UPDATE categories SET icon = '🎓' WHERE name = 'Estudo';
UPDATE categories SET icon = '🎮' WHERE name = 'Lazer';
UPDATE categories SET icon = '🧾' WHERE name = 'Imposto';
UPDATE categories SET icon = '💰' WHERE name = 'Renda';
UPDATE categories SET icon = '💇' WHERE name = 'Cuidado Pessoal';
UPDATE categories SET icon = '🧰' WHERE name = 'Manutenção Residencial';
UPDATE categories SET icon = '🥦' WHERE name = 'FVL';
UPDATE categories SET icon = '🧴' WHERE name = 'Restante';
UPDATE categories SET icon = '🥩' WHERE name = 'Proteína';
UPDATE categories SET icon = '🥫' WHERE name = 'Enlatado';
UPDATE categories SET icon = '🧊' WHERE name = 'Refrigerado';
`,
    },
    // v201.1 — Lazer sem joystick (Tiago, 2026-12-12: "escala zero").
    {
      version: 75,
      name: 'v201_lazer_sem_joystick',
      sql: `UPDATE categories SET icon = '🎡' WHERE name = 'Lazer' AND icon = '🎮';`,
    },
    // v201.1 — parcelado que se repete todo ano (acordo sindical: R$ 400
    // em 3 parcelas todo ano). Cada ciclo é um plano; repeat_root_id liga
    // os ciclos e repeat_yearly marca a repetição ativa.
    {
      version: 76,
      name: 'v201_parcelado_anual_repetido',
      sql: `
ALTER TABLE installment_plans ADD COLUMN repeat_yearly INTEGER NOT NULL DEFAULT 0;
ALTER TABLE installment_plans ADD COLUMN repeat_root_id TEXT;
`,
    },
    // v201.1 — quebra do Restante (Tiago, 2026-12-13): 47 produtos
    // realocados em subcategorias de verdade da Compra Mensal.
    {
      version: 77,
      name: 'v201_quebra_restante',
      sql: `
INSERT INTO categories (id, name, parent_id, icon, direction) SELECT 'cat-' || lower(replace(replace('Mercearia seca',' ', '-'),'ç','c')), 'Mercearia seca', id, '🌾', 'EXPENSE' FROM categories WHERE name='Compra Mensal' AND NOT EXISTS (SELECT 1 FROM categories WHERE name='Mercearia seca');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='ACUÇAR • ORGÂNICO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='AÇUCAR • DEMERARA • 1KG' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='AMIDO • MILHO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='FARINHA TRIGO • PREMIUM • 1KG' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='FARINHA • AVEIA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='FARINHA • MANDIOCA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='FLOCOS • MILHO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='MILHO • PIPOCA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='OLEO • SOJA • 900ML' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='FERMENTO • 100G' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='CAFE • 500G' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='MASSA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Mercearia seca') WHERE name='RAVIOLI' AND category_id = (SELECT id FROM categories WHERE name='Restante');
INSERT INTO categories (id, name, parent_id, icon, direction) SELECT 'cat-' || lower(replace(replace('Molhos e temperos',' ', '-'),'ç','c')), 'Molhos e temperos', id, '🧂', 'EXPENSE' FROM categories WHERE name='Compra Mensal' AND NOT EXISTS (SELECT 1 FROM categories WHERE name='Molhos e temperos');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='CATCHUP' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='MAIONESE' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='MOLHO TOMATE • PASSATA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='MOLHO • MOSTARDA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='VINAGRE' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='TEMPERO • CHIMICHU' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='TEMPERO • FOLHA LOURO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='AROMA • BAUNILHA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Molhos e temperos') WHERE name='CAMOMILA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
INSERT INTO categories (id, name, parent_id, icon, direction) SELECT 'cat-' || lower(replace(replace('Doces e biscoitos',' ', '-'),'ç','c')), 'Doces e biscoitos', id, '🍫', 'EXPENSE' FROM categories WHERE name='Compra Mensal' AND NOT EXISTS (SELECT 1 FROM categories WHERE name='Doces e biscoitos');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='BISCOITO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='BISCOITO • WAFER' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='BOLINHO • CHOCOLATE • 70G' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='CHOCOLATE • GRANULADO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='CHOCOLATE • TAB • 85G' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='LEITE CONDENSADO • 395G' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='CREME DE LEITE - 200G' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='LEITE • COCO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='PANETONE • CHOCOLATE' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Doces e biscoitos') WHERE name='SEQUILHOS' AND category_id = (SELECT id FROM categories WHERE name='Restante');
INSERT INTO categories (id, name, parent_id, icon, direction) SELECT 'cat-' || lower(replace(replace('Conservas',' ', '-'),'ç','c')), 'Conservas', id, '🫒', 'EXPENSE' FROM categories WHERE name='Compra Mensal' AND NOT EXISTS (SELECT 1 FROM categories WHERE name='Conservas');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Conservas') WHERE name='AZEITONA • SEM CAROÇO • FATIADA' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Conservas') WHERE name='CHAMPIGNON • 100G' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Conservas') WHERE name='PALMITO' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Conservas') WHERE name='UVA • BJD' AND category_id = (SELECT id FROM categories WHERE name='Restante');
INSERT INTO categories (id, name, parent_id, icon, direction) SELECT 'cat-' || lower(replace(replace('Bebidas',' ', '-'),'ç','c')), 'Bebidas', id, '🥤', 'EXPENSE' FROM categories WHERE name='Compra Mensal' AND NOT EXISTS (SELECT 1 FROM categories WHERE name='Bebidas');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Bebidas') WHERE name='REFRIGERANTE • ZERO • 1.5L' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Bebidas') WHERE name='REFRIGERANTE • ZERO • 2L' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Bebidas') WHERE name='SUCO - LARANJA - 900ML' AND category_id = (SELECT id FROM categories WHERE name='Restante');
INSERT INTO categories (id, name, parent_id, icon, direction) SELECT 'cat-' || lower(replace(replace('Padaria',' ', '-'),'ç','c')), 'Padaria', id, '🍞', 'EXPENSE' FROM categories WHERE name='Compra Mensal' AND NOT EXISTS (SELECT 1 FROM categories WHERE name='Padaria');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Padaria') WHERE name='PAO • FRANCES • KG' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Padaria') WHERE name='BISNAQUINHA - KG' AND category_id = (SELECT id FROM categories WHERE name='Restante');
INSERT INTO categories (id, name, parent_id, icon, direction) SELECT 'cat-' || lower(replace(replace('Descartáveis',' ', '-'),'ç','c')), 'Descartáveis', id, '🧻', 'EXPENSE' FROM categories WHERE name='Compra Mensal' AND NOT EXISTS (SELECT 1 FROM categories WHERE name='Descartáveis');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Descartáveis') WHERE name='FILME • PVC' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Descartáveis') WHERE name='FILTRO PAPEL - N° 103' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Descartáveis') WHERE name='FOLHA • ALUMINIO • 30X4,0' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Descartáveis') WHERE name='LENCO PAPEL • BOX • 60UNI' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Descartáveis') WHERE name='PAPEL TOALHA - 2UN' AND category_id = (SELECT id FROM categories WHERE name='Restante');
UPDATE products_catalog SET category_id = (SELECT id FROM categories WHERE name='Descartáveis') WHERE name='SACO • FREEZER' AND category_id = (SELECT id FROM categories WHERE name='Restante');
`,
    },
    // v201.1 — recalcula o split de orçamento das notas com a
    // classificação atual dos produtos (quebra do Restante).
    {
      version: 78,
      name: 'v201_recalcula_split_notas',
      sql: '',
      fn: async (driver) => {
        const docs = await driver.getAllAsync<{ access_key: string; transaction_id: string | null }>(
          'SELECT access_key, transaction_id FROM nfce_documents WHERE budget_split_json IS NOT NULL'
        );
        for (const doc of docs) {
          const rows = await driver.getAllAsync<{ category_id: string | null; cents: number }>(
            `SELECT p.category_id AS category_id, SUM(i.total_cents) AS cents
               FROM nfce_items i
               LEFT JOIN products_catalog p ON p.id = i.product_id
              WHERE i.access_key = ?
              GROUP BY p.category_id`,
            [doc.access_key] as never
          );
          const tx = doc.transaction_id
            ? await driver.getFirstAsync<{ category_id: string | null; amount_cents: number }>(
                'SELECT category_id, amount_cents FROM transactions WHERE id = ?',
                [doc.transaction_id] as never
              )
            : null;
          const parts = rows
            .filter((r) => r.category_id && r.cents > 0)
            .map((r) => ({ categoryId: r.category_id as string, cents: r.cents }));
          const classified = parts.reduce((a, b) => a + b.cents, 0);
          const rest = (tx?.amount_cents ?? classified) - classified;
          if (rest > 0 && tx?.category_id) {
            const existing = parts.find((x) => x.categoryId === tx.category_id);
            if (existing) existing.cents += rest;
            else parts.push({ categoryId: tx.category_id, cents: rest });
          }
          await driver.runAsync(
            'UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?',
            [JSON.stringify(parts), doc.access_key] as never
          );
        }
      },
    },
    // v201.1 — Restante vira resto automático: orçamento-pai Compra
    // Mensal com a soma dos subitens, Restante desativado.
    {
      version: 79,
      name: 'v201_restante_vira_resto',
      sql: `
INSERT INTO budgets (id, category_id, amount_cents, is_active, created_at)
SELECT 'budget-compra-mensal', cm.id,
       (SELECT COALESCE(SUM(b.amount_cents),0) FROM budgets b JOIN categories c ON c.id=b.category_id WHERE c.parent_id=cm.id AND b.is_active=1),
       1, datetime('now')
  FROM categories cm
 WHERE cm.name='Compra Mensal'
   AND NOT EXISTS (SELECT 1 FROM budgets WHERE category_id=cm.id)
   AND EXISTS (SELECT 1 FROM budgets b JOIN categories c ON c.id=b.category_id WHERE c.name='Restante' AND b.is_active=1);
UPDATE budgets SET is_active=0
 WHERE category_id=(SELECT id FROM categories WHERE name='Restante');
`,
    },
    // v201.1 — desfaz a v79: a meta é do Restante, não do resto.
    {
      version: 80,
      name: 'v201_resto_volta_restante',
      sql: `
DELETE FROM budgets WHERE id='budget-compra-mensal';
UPDATE budgets SET is_active=1
 WHERE category_id=(SELECT id FROM categories WHERE name='Restante');
`,
    },
    {
      version: 81,
      name: 'v201_subcategorias_compra_mensal_debito',
      sql: `UPDATE categories SET direction='DEBIT' WHERE direction='EXPENSE';`,
    },
    {
      version: 82,
      name: 'v201_split_liquido',
      sql: '',
      fn: async (driver) => {
        const docs = await driver.getAllAsync<{ access_key: string; transaction_id: string | null }>(
          'SELECT access_key, transaction_id FROM nfce_documents WHERE budget_split_json IS NOT NULL'
        );
        for (const doc of docs) {
          const rows = await driver.getAllAsync<{ category_id: string | null; cents: number }>(
            `SELECT p.category_id AS category_id, SUM(i.total_cents - COALESCE(i.discount_cents, 0)) AS cents
               FROM nfce_items i
               LEFT JOIN products_catalog p ON p.id = i.product_id
              WHERE i.access_key = ?
              GROUP BY p.category_id`,
            [doc.access_key] as never
          );
          const tx = doc.transaction_id
            ? await driver.getFirstAsync<{ category_id: string | null; amount_cents: number }>(
                'SELECT category_id, amount_cents FROM transactions WHERE id = ?',
                [doc.transaction_id] as never
              )
            : null;
          const parts = rows
            .filter((r) => r.category_id && r.cents > 0)
            .map((r) => ({ categoryId: r.category_id as string, cents: r.cents }));
          const classified = parts.reduce((a, b) => a + b.cents, 0);
          const rest = (tx?.amount_cents ?? classified) - classified;
          if (rest > 0 && tx?.category_id) {
            const existing = parts.find((x) => x.categoryId === tx.category_id);
            if (existing) existing.cents += rest;
            else parts.push({ categoryId: tx.category_id, cents: rest });
          }
          await driver.runAsync(
            'UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?',
            [JSON.stringify(parts), doc.access_key] as never
          );
        }
      },
    },
    {
      // Processo único líquido do item: corrige documento/itens já guardados
      // (WMS bruto 936,84 → pago 924,12; desconto global Savegnago 0,30
      // distribuído nos itens) e recalcula o split para fechar no pago.
      version: 83,
      name: 'v201_nfce_liquido_item',
      sql: '',
      fn: async (driver) => {
        const docs = await driver.getAllAsync<{
          access_key: string; amount_paid_cents: number | null;
          gross_total_cents: number | null; discount_cents: number;
          transaction_id: string | null; budget_split_json: string | null;
        }>('SELECT access_key, amount_paid_cents, gross_total_cents, discount_cents, transaction_id, budget_split_json FROM nfce_documents');
        for (const doc of docs) {
          const items = await driver.getAllAsync<{
            id: string; total_cents: number | null; discount_cents: number | null;
            status: string; category_id: string | null;
          }>(
            `SELECT i.id, i.total_cents, i.discount_cents, i.status, p.category_id
               FROM nfce_items i LEFT JOIN products_catalog p ON p.id = i.product_id
              WHERE i.access_key = ? ORDER BY i.line_number`,
            [doc.access_key] as never
          );
          if (!items.length || items.some((i) => i.total_cents == null)) continue;
          const gross = items.reduce((a, i) => a + (i.total_cents ?? 0), 0);
          const itemDiscount = items.reduce((a, i) => a + (i.discount_cents ?? 0), 0);
          const sumNet = gross - itemDiscount;
          const tx = doc.transaction_id
            ? await driver.getFirstAsync<{ category_id: string | null; amount_cents: number }>(
                'SELECT category_id, amount_cents FROM transactions WHERE id = ?',
                [doc.transaction_id] as never)
            : null;
          // Pago de verdade: lançamento anexado; sem ele, amount_paid só
          // quando menor que o bruto (senão é bruto disfarçado → líquido).
          const paid = tx?.amount_cents ??
            (doc.amount_paid_cents != null && doc.amount_paid_cents < gross
              ? doc.amount_paid_cents : sumNet);
          const global = sumNet - paid;
          const nets = items.map((i) => Math.max(0, (i.total_cents ?? 0) - (i.discount_cents ?? 0)));
          const shares = distributeProportional(global, nets);
          for (let idx = 0; idx < items.length; idx++) {
            if (shares[idx] !== 0) {
              await driver.runAsync(
                'UPDATE nfce_items SET discount_cents = ? WHERE id = ?',
                [(items[idx].discount_cents ?? 0) + shares[idx], items[idx].id] as never);
            }
          }
          await driver.runAsync(
            `UPDATE nfce_documents
                SET amount_paid_cents = ?, gross_total_cents = ?, discount_cents = ?
              WHERE access_key = ?`,
            [paid, gross, itemDiscount + global, doc.access_key] as never);
          if (doc.budget_split_json != null || tx) {
            const split = new Map<string, number>();
            let residual = 0;
            items.forEach((i, idx) => {
              const cents = (i.total_cents ?? 0) - ((i.discount_cents ?? 0) + shares[idx]);
              if (cents <= 0) return;
              if (i.category_id) split.set(i.category_id, (split.get(i.category_id) ?? 0) + cents);
              else residual += cents;
            });
            if (residual > 0 && tx?.category_id) {
              split.set(tx.category_id, (split.get(tx.category_id) ?? 0) + residual);
            }
            const parts = Array.from(split.entries()).map(([categoryId, cents]) => ({ categoryId, cents }));
            await driver.runAsync(
              'UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?',
              [JSON.stringify(parts), doc.access_key] as never);
          }
        }
      },
    },
    {
      // Desconto provado na SEFAZ: Savegnago 06/12/2026, R$ 0,30 é do
      // item 1 (milho), não global distribuído (v83 espalhou). Zera os
      // demais itens dessa nota, põe 30 no milho e recalcula o split.
      // WMS já está certo (120+560+592=1272); só recalcula o split.
      version: 84,
      name: 'v201_nfce_desconto_item_milho',
      sql: '',
      fn: async (driver) => {
        const keys = [
          '35261271322150002022650110000445981001148140',
          '35261293209765060870655130000283521048579171',
        ];
        await driver.runAsync(
          `UPDATE nfce_items SET discount_cents = CASE WHEN line_number = 1 THEN 30 ELSE 0 END
            WHERE access_key = ?`,
          [keys[0]] as never);
        for (const key of keys) {
          const doc = await driver.getFirstAsync<{
            transaction_id: string | null; budget_split_json: string | null;
          }>('SELECT transaction_id, budget_split_json FROM nfce_documents WHERE access_key = ?',
            [key] as never);
          if (!doc) continue;
          const agg = await driver.getFirstAsync<{ gross: number; disc: number }>(
            `SELECT COALESCE(SUM(total_cents),0) AS gross,
                    COALESCE(SUM(COALESCE(discount_cents,0)),0) AS disc
               FROM nfce_items WHERE access_key = ?`, [key] as never);
          if (agg) {
            await driver.runAsync(
              `UPDATE nfce_documents SET gross_total_cents = ?, discount_cents = ?,
                      amount_paid_cents = ? WHERE access_key = ?`,
              [agg.gross, agg.disc, agg.gross - agg.disc, key] as never);
          }
          if (doc.budget_split_json == null && !doc.transaction_id) continue;
          const tx = doc.transaction_id
            ? await driver.getFirstAsync<{ category_id: string | null }>(
                'SELECT category_id FROM transactions WHERE id = ?', [doc.transaction_id] as never)
            : null;
          const rows = await driver.getAllAsync<{ category_id: string | null; cents: number }>(
            `SELECT p.category_id AS category_id,
                    SUM(i.total_cents - COALESCE(i.discount_cents, 0)) AS cents
               FROM nfce_items i LEFT JOIN products_catalog p ON p.id = i.product_id
              WHERE i.access_key = ? GROUP BY p.category_id`, [key] as never);
          const split = new Map<string, number>();
          let residual = 0;
          for (const r of rows) {
            if (r.cents <= 0) continue;
            if (r.category_id) split.set(r.category_id, (split.get(r.category_id) ?? 0) + r.cents);
            else residual += r.cents;
          }
          if (residual > 0 && tx?.category_id) {
            split.set(tx.category_id, (split.get(tx.category_id) ?? 0) + residual);
          }
          const parts = Array.from(split.entries()).map(([categoryId, cents]) => ({ categoryId, cents }));
          await driver.runAsync(
            'UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?',
            [JSON.stringify(parts), key] as never);
        }
      },
    },
    {
      // GRANDE MARCO v85 — UNIFICAÇÃO: um só método de lançamento.
      // O plano guarda a REGRA (âncora sequência/data/valor); parcela física
      // só existe na janela perto do mês atual e nasce sob demanda quando o
      // usuário navega para o mês dela (InstallmentService.ensureThrough).
      // Pagas e histórico ficam intocados. Pendências regeneráveis além da
      // janela saem junto com seus moves; cartão/recorrência são podados na
      // rotina de arranque (precisam recalcular totais de fatura).
      version: 85,
      name: 'v202_unificacao_regra_materializacao',
      sql: '',
      fn: async (driver) => {
        const cols = await driver.getAllAsync<{ name: string }>('PRAGMA table_info(installment_plans)');
        const have = new Set(cols.map((c) => c.name));
        const add: Array<[string, string]> = [
          ['anchor_sequence', 'INTEGER'], ['anchor_due_date', 'TEXT'],
          ['anchor_amount_cents', 'INTEGER'], ['last_amount_cents', 'INTEGER'],
          ['anchor_invoice_month', 'TEXT'], ['materialized_through', 'TEXT'],
        ];
        for (const [name, type] of add) {
          if (!have.has(name)) await driver.execAsync(`ALTER TABLE installment_plans ADD COLUMN ${name} ${type}`);
        }
        const plans = await driver.getAllAsync<{ id: string; total_installments: number }>(
          'SELECT id, total_installments FROM installment_plans');
        for (const plan of plans) {
          const anchor = await driver.getFirstAsync<{
            sequence_number: number; due_date: string; amount_cents: number; reference_month: string | null;
          }>(
            `SELECT i.sequence_number, i.due_date, i.amount_cents, inv.reference_month
               FROM installments i LEFT JOIN invoices inv ON inv.id = i.invoice_id
              WHERE i.plan_id = ? AND i.status != 'CANCELED'
              ORDER BY CASE WHEN i.status = 'PENDING' THEN 0 ELSE 1 END, i.sequence_number
              LIMIT 1`, [plan.id] as never);
          const last = await driver.getFirstAsync<{ amount_cents: number }>(
            'SELECT amount_cents FROM installments WHERE plan_id = ? AND sequence_number = ?',
            [plan.id, plan.total_installments] as never);
          if (anchor) {
            await driver.runAsync(
              `UPDATE installment_plans SET anchor_sequence = ?, anchor_due_date = ?,
                      anchor_amount_cents = ?, last_amount_cents = ?, anchor_invoice_month = ?
                WHERE id = ?`,
              [anchor.sequence_number, anchor.due_date, anchor.amount_cents,
               last?.amount_cents ?? anchor.amount_cents, anchor.reference_month, plan.id] as never);
          }
        }
        // Janela física: mês atual (SP) + 2. Só conta (cartão poda no arranque
        // com recálculo de fatura) e só pendência regenerável pela regra.
        const horizon = await driver.getFirstAsync<{ m: string }>(
          "SELECT strftime('%Y-%m', date('now','-3 hours','+2 months')) AS m");
        const hm = horizon?.m ?? '9999-12';
        await driver.runAsync(
          `DELETE FROM financial_moves WHERE installment_id IN (
             SELECT i.id FROM installments i JOIN installment_plans p ON p.id = i.plan_id
              WHERE p.account_id IS NOT NULL AND i.status = 'PENDING'
                AND substr(i.due_date,1,7) > ?)`, [hm] as never);
        await driver.runAsync(
          `DELETE FROM installments WHERE id IN (
             SELECT i.id FROM installments i JOIN installment_plans p ON p.id = i.plan_id
              WHERE p.account_id IS NOT NULL AND i.status = 'PENDING'
                AND substr(i.due_date,1,7) > ?)`, [hm] as never);
        // Canceladas além do total atual são resto de antecipação: a regra
        // (total_installments menor) já diz que elas não voltam.
        await driver.runAsync(
          `DELETE FROM installments WHERE status = 'CANCELED' AND sequence_number > (
             SELECT total_installments FROM installment_plans WHERE id = installments.plan_id)`);
        await driver.runAsync(
          'UPDATE installment_plans SET materialized_through = ?', [hm] as never);
        await driver.runAsync(
          "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('ledger_dirty_from','0000-00')");
      },
    },
    {
      // Reparo do bug de 15/12/2026: "Só este mês" no grupo 13º usou a data
      // traduzida para o mês do cabeçalho e jogou as ocorrências de
      // dez/2026 para dez/2027 (lançamento sumiu do Fluxo). Só o estado
      // exato do bug volta; exceção legítima não é tocada.
      version: 86,
      name: 'v202_reparo_13salario_data',
      sql: '',
      fn: async (driver) => {
        const rows = await driver.getAllAsync<{ id: string }>(
          `SELECT t.id FROM transactions t
             JOIN recurrence_rules r ON r.id = t.recurrence_rule_id
            WHERE r.group_transaction_id = '761a7e36-77bd-4b3f-8472-3aa68807b05a'
              AND t.external_ref_id LIKE '%:2026-12'
              AND t.occurred_on = '2027-12-15'`);
        for (const row of rows) {
          await driver.runAsync(
            "UPDATE transactions SET occurred_on = '2026-12-15', occurred_at = '2026-12-15T12:00:00.000Z' WHERE id = ?",
            [row.id] as never);
          await driver.runAsync(
            "UPDATE financial_moves SET effective_date = '2026-12-15' WHERE transaction_id = ?",
            [row.id] as never);
        }
        if (rows.length > 0) {
          await driver.runAsync(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('ledger_dirty_from','0000-00')");
        }
      },
    },
    {
      // Orçamento da nota acompanhando a classificação: classificar pela
      // tela da nota (decideImport/createProductFromItem) e trocar a
      // categoria do produto não reescreviam o split congelado — o gasto
      // ficava na categoria antiga (ex.: pão fora do Restante/Padaria).
      // Reparo: recalcula o split de todas as notas anexadas pelo líquido
      // do item na categoria atual do produto; resíduo sem categoria vai
      // para a categoria do lançamento. Daqui para frente o recálculo
      // acontece na hora, em cada classificação/troca (budgetSplit.ts).
      version: 87,
      name: 'v202_split_orcamento_recalcula',
      sql: '',
      fn: async (driver) => {
        const docs = await driver.getAllAsync<{ access_key: string; category_id: string | null }>(
          `SELECT d.access_key, t.category_id
             FROM nfce_documents d
             JOIN transactions t ON t.id = d.transaction_id`);
        for (const doc of docs) {
          const items = await driver.getAllAsync<{ cents: number; category_id: string | null }>(
            `SELECT ni.total_cents - COALESCE(ni.discount_cents, 0) AS cents, pc.category_id
               FROM nfce_items ni
               LEFT JOIN products_catalog pc ON pc.id = ni.product_id
              WHERE ni.access_key = ? AND ni.total_cents IS NOT NULL`,
            [doc.access_key] as never);
          const split = new Map<string, number>();
          let residual = 0;
          for (const it of items) {
            if (it.cents <= 0) continue;
            if (it.category_id) split.set(it.category_id, (split.get(it.category_id) ?? 0) + it.cents);
            else residual += it.cents;
          }
          if (residual > 0 && doc.category_id) {
            split.set(doc.category_id, (split.get(doc.category_id) ?? 0) + residual);
          }
          await driver.runAsync(
            'UPDATE nfce_documents SET budget_split_json = ? WHERE access_key = ?',
            [JSON.stringify(Array.from(split.entries()).map(([categoryId, cents]) => ({ categoryId, cents }))), doc.access_key] as never);
        }
        await driver.runAsync(
          "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('ledger_dirty_from','0000-00')");
      },
    },
    {
      // Tabela transitória (desenho do usuário, 2026-12-16): controle de
      // SALDO gravado da compra no crédito em categoria orçada. Gasto num
      // mês, pagamento no outro: a linha nasce na compra (orçamento do mês
      // desconta tudo), abate conforme cada fatura/parcela é paga, fecha
      // zerada como histórico e some inteira se o lançamento é excluído —
      // exclusão real, sem crédito/débito de compensação. A varredura dos
      // lançamentos atuais (fatura não vencida entra; vencida não) e a
      // manutenção daqui para frente são do BudgetService
      // (syncTransitoryEntries), que também alimenta o Previsto.
      version: 88,
      name: 'v202_tabela_transitoria_orcamento',
      sql: `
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
CREATE INDEX IF NOT EXISTS idx_transitory_status_due ON budget_transitory_entries(status, due_date);
CREATE INDEX IF NOT EXISTS idx_transitory_tx ON budget_transitory_entries(transaction_id);
CREATE INDEX IF NOT EXISTS idx_transitory_plan ON budget_transitory_entries(plan_id);
INSERT OR REPLACE INTO app_settings (key, value) VALUES ('ledger_dirty_from','0000-00');
`,
    },
    {
      // Histórico Construção do app antigo (autorizado 2026-12-16): 838
      // linhas nas datas originais, categoria Construção com 9
      // subcategorias aprovadas, sem consolidado inventado. Conta de
      // origem histórica ARQUIVADA e fora do saldo geral
      // (include_in_general_balance=0): aparece no Fluxo antigo ao
      // navegar para trás, mas não mexe no saldo atual (dez em diante).
      // Linha de R$ 0,00 não vira lançamento (amount_cents > 0); o
      // estorno positivo entra como INCOME para o líquido fechar.
      version: 89,
      name: 'v202_historico_construcao',
      sql: '',
      fn: async (driver) => {
        const now = '2026-12-16T12:00:00.000Z';
        const categoryId = async (name: string, parentId: string | null, icon: string) => {
          const found = await driver.getFirstAsync<{ id: string }>(
            parentId
              ? 'SELECT id FROM categories WHERE name = ? AND parent_id = ?'
              : 'SELECT id FROM categories WHERE name = ? AND parent_id IS NULL',
            (parentId ? [name, parentId] : [name]) as never);
          if (found) return found.id;
          const id = `hist-cat-${name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          await driver.runAsync(
            'INSERT OR IGNORE INTO categories (id, name, parent_id, icon, direction) VALUES (?, ?, ?, ?, ?)',
            [id, name, parentId, icon, 'DEBIT'] as never);
          return id;
        };
        const parentId = await categoryId('Construção', null, '🏗️');
        const subIcons: Record<string, string> = {
          'Estrutura': '🧱', 'Serviços/mão de obra': '👷', 'Alvenaria': '🧱',
          'Acabamento': '🎨', 'Hidráulica': '🚿', 'Equipamentos/ferramentas': '🛠️',
          'Elétrica': '⚡', 'Projeto/documentação': '📐', 'Outros': '📦',
        };
        const subIds = new Map<string, string>();
        for (const name of Object.keys(subIcons)) {
          subIds.set(name, await categoryId(name, parentId, subIcons[name]));
        }
        const accountIds = new Map<string, string>();
        const accountId = async (origin: string) => {
          const cached = accountIds.get(origin);
          if (cached) return cached;
          const name = `Histórico • ${origin}`;
          const found = await driver.getFirstAsync<{ id: string }>(
            'SELECT id FROM accounts WHERE name = ?', [name] as never);
          const id = found?.id ?? `hist-acc-${origin.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          if (!found) {
            await driver.runAsync(
              `INSERT OR IGNORE INTO accounts
                 (id, name, type, initial_balance_cents, initial_balance_date,
                  include_in_general_balance, archived_at)
               VALUES (?, ?, 'CHECKING', 0, '2026-12-01', 0, ?)`,
              [id, name, now] as never);
          }
          accountIds.set(origin, id);
          return id;
        };
        // require preguiçoso: histórico só é avaliado se esta migração rodar.
        const { HISTORICAL_CONSTRUCTION } = require('./historicalConstruction') as typeof import('./historicalConstruction');
        let seq = 0;
        for (const [date, description, cents, origin, sub] of HISTORICAL_CONSTRUCTION) {
          seq += 1;
          if (cents === 0) continue;
          const txId = `hist-construcao-${String(seq).padStart(4, '0')}`;
          const accId = await accountId(origin);
          await driver.runAsync(
            `INSERT OR IGNORE INTO transactions
               (id, kind, type, amount_cents, occurred_on, occurred_at, description,
                category_id, account_id, source_system, external_ref_id, status)
             VALUES (?, 'SIMPLE', ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, 'CONFIRMED')`,
            [txId, cents > 0 ? 'INCOME' : 'EXPENSE', Math.abs(cents), date,
             `${date}T12:00:00.000Z`, description, subIds.get(sub), accId, txId] as never);
          await driver.runAsync(
            `INSERT OR IGNORE INTO financial_moves
               (id, transaction_id, account_id, direction, amount_cents, effective_date, status)
             VALUES (?, ?, ?, ?, ?, ?, 'CONFIRMED')`,
            [`${txId}-move`, txId, accId, cents > 0 ? 'CREDIT' : 'DEBIT',
             Math.abs(cents), date] as never);
        }
      },
    },
    {
      // Histórico Geraldo + Caixa do app antigo (autorizado 2026-12-17):
      // 349 lançamentos soltos nas datas originais, com os nomes ATUAIS
      // do app (Financiamento • Geraldo Felipe Faria, PR - BR e
      // Financiamento • Dr. F. M, SP-BR) e a numeração original
      // (Geraldo até 65/152, Caixa /360 até 116/360). Geraldo sem a
      // 9/152 duplicada conta+cartão; Caixa sem amortizações zeradas
      // e sem compensações do rateio. Origem histórica ARQUIVADA e
      // fora do saldo geral: não mexe no saldo atual (dez em diante).
      version: 90,
      name: 'v202_historico_geraldo_caixa',
      sql: '',
      fn: async (driver) => {
        const now = '2026-12-17T12:00:00.000Z';
        const categoryId = async (name: string, parentId: string | null) => {
          const found = await driver.getFirstAsync<{ id: string }>(
            parentId
              ? 'SELECT id FROM categories WHERE name = ? AND parent_id = ?'
              : 'SELECT id FROM categories WHERE name = ? AND parent_id IS NULL',
            (parentId ? [name, parentId] : [name]) as never);
          if (found) return found.id;
          const id = `hist-cat-${name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          await driver.runAsync(
            'INSERT OR IGNORE INTO categories (id, name, parent_id, direction) VALUES (?, ?, ?, ?)',
            [id, name, parentId, 'DEBIT'] as never);
          return id;
        };
        const financiamentoId = await categoryId('Financiamento', null);
        const catIds: Record<string, string | null> = {
          LOTEADORA: await categoryId('Loteadora', financiamentoId),
          BANCO: await categoryId('Banco', financiamentoId),
          '': null,
        };
        const accountIds = new Map<string, string>();
        const accountId = async (origin: string) => {
          const cached = accountIds.get(origin);
          if (cached) return cached;
          const name = `Histórico • ${origin}`;
          const found = await driver.getFirstAsync<{ id: string }>(
            'SELECT id FROM accounts WHERE name = ?', [name] as never);
          const id = found?.id ?? `hist-acc-${origin.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          if (!found) {
            await driver.runAsync(
              `INSERT OR IGNORE INTO accounts
                 (id, name, type, initial_balance_cents, initial_balance_date,
                  include_in_general_balance, archived_at)
               VALUES (?, ?, 'CHECKING', 0, '2026-12-01', 0, ?)`,
              [id, name, now] as never);
          }
          accountIds.set(origin, id);
          return id;
        };
        // require preguiçoso: histórico só é avaliado se esta migração rodar.
        const { HISTORICAL_FINANCING } = require('./historicalFinancing') as typeof import('./historicalFinancing');
        let seq = 0;
        for (const [date, description, cents, origin, cat] of HISTORICAL_FINANCING) {
          seq += 1;
          if (cents === 0) continue;
          const txId = `hist-financ-${String(seq).padStart(4, '0')}`;
          const accId = await accountId(origin);
          await driver.runAsync(
            `INSERT OR IGNORE INTO transactions
               (id, kind, type, amount_cents, occurred_on, occurred_at, description,
                category_id, account_id, source_system, external_ref_id, status)
             VALUES (?, 'SIMPLE', 'EXPENSE', ?, ?, ?, ?, ?, ?, 'MANUAL', ?, 'CONFIRMED')`,
            [txId, Math.abs(cents), date, `${date}T12:00:00.000Z`,
             description, catIds[cat] ?? null, accId, txId] as never);
          await driver.runAsync(
            `INSERT OR IGNORE INTO financial_moves
               (id, transaction_id, account_id, direction, amount_cents, effective_date, status)
             VALUES (?, ?, ?, 'DEBIT', ?, ?, 'CONFIRMED')`,
            [`${txId}-move`, txId, accId, Math.abs(cents), date] as never);
        }
      },
    },

    {
      // Histórico dos parcelamentos vivos (autorizado 2026-12-17): 83
      // lançamentos soltos nas datas originais, nomes ATUAIS do app.
      // Jorge só débito 1-55/84 (sem entrada de R$ 20 mil); Fono 1-10/48;
      // Nicolino inteiro (débito + reembolsos); Cota FGTS 1-10/12.
      // Origem histórica ARQUIVADA e fora do saldo geral: não mexe no
      // saldo atual (dez em diante).
      version: 91,
      name: 'v202_historico_parcelamentos_vivos',
      sql: '',
      fn: async (driver) => {
        const now = '2026-12-17T12:00:00.000Z';
        const categoryId = async (name: string, parentId: string | null) => {
          const found = await driver.getFirstAsync<{ id: string }>(
            parentId
              ? 'SELECT id FROM categories WHERE name = ? AND parent_id = ?'
              : 'SELECT id FROM categories WHERE name = ? AND parent_id IS NULL',
            (parentId ? [name, parentId] : [name]) as never);
          if (found) return found.id;
          const id = `hist-cat-${name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          await driver.runAsync(
            'INSERT OR IGNORE INTO categories (id, name, parent_id, direction) VALUES (?, ?, ?, ?)',
            [id, name, parentId, 'DEBIT'] as never);
          return id;
        };
        const catIds: Record<string, string | null> = {
          JORGE: await categoryId('Pessoa Física', await categoryId('Empréstimo', null)),
          FONO: await categoryId('Curso Superior', await categoryId('Estudo', null)),
          NICOLINO: null,
          FGTS: null,
        };
        const accountIds = new Map<string, string>();
        const accountId = async (origin: string) => {
          const cached = accountIds.get(origin);
          if (cached) return cached;
          const name = `Histórico • ${origin}`;
          const found = await driver.getFirstAsync<{ id: string }>(
            'SELECT id FROM accounts WHERE name = ?', [name] as never);
          const id = found?.id ?? `hist-acc-${origin.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          if (!found) {
            await driver.runAsync(
              `INSERT OR IGNORE INTO accounts
                 (id, name, type, initial_balance_cents, initial_balance_date,
                  include_in_general_balance, archived_at)
               VALUES (?, ?, 'CHECKING', 0, '2026-12-01', 0, ?)`,
              [id, name, now] as never);
          }
          accountIds.set(origin, id);
          return id;
        };
        // require preguiçoso: histórico só é avaliado se esta migração rodar.
        const { HISTORICAL_INSTALLMENTS } = require('./historicalInstallments') as typeof import('./historicalInstallments');
        let seq = 0;
        for (const [date, description, cents, origin, group] of HISTORICAL_INSTALLMENTS) {
          seq += 1;
          if (cents === 0) continue;
          const txId = `hist-parcel-${String(seq).padStart(4, '0')}`;
          const accId = await accountId(origin);
          await driver.runAsync(
            `INSERT OR IGNORE INTO transactions
               (id, kind, type, amount_cents, occurred_on, occurred_at, description,
                category_id, account_id, source_system, external_ref_id, status)
             VALUES (?, 'SIMPLE', ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, 'CONFIRMED')`,
            [txId, cents > 0 ? 'INCOME' : 'EXPENSE', Math.abs(cents), date,
             `${date}T12:00:00.000Z`, description, catIds[group] ?? null, accId, txId] as never);
          await driver.runAsync(
            `INSERT OR IGNORE INTO financial_moves
               (id, transaction_id, account_id, direction, amount_cents, effective_date, status)
             VALUES (?, ?, ?, ?, ?, ?, 'CONFIRMED')`,
            [`${txId}-move`, txId, accId, cents > 0 ? 'CREDIT' : 'DEBIT',
             Math.abs(cents), date] as never);
        }
      },
    },
    {
      // Gatilho do livro × materialized_through (2026-12-17): a coluna é
      // só controle da janela física (ninguém lê para decidir número) e
      // era reescrita em TODA navegação de mês (ensureThrough, um UPDATE
      // por plano). O gatilho de UPDATE do plano baixava a marca do
      // livro para o mês do plano mais antigo (jun/2026) — cada troca de
      // mês recalculava a cadeia inteira jun→mês visto (400-900
      // consultas) e a lista ficava presa no mês anterior atrás da fila
      // de cargas. Agora o gatilho só suja quando uma coluna que afeta
      // número muda; escrever só materialized_through não suja nada.
      version: 92,
      name: 'v202_gatilho_plano_ignora_materialized_through',
      sql: `
DROP TRIGGER IF EXISTS trg_ledger_dirty_installment_plans_upd;
DROP TRIGGER IF EXISTS trg_ledger_dirty_installment_plans_update;
CREATE TRIGGER trg_ledger_dirty_installment_plans_upd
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
`,
    },
    {
      // Histórico Condomínio + encerrados grandes (autorizado
      // 2026-12-17): 718 lançamentos soltos nas datas originais
      // (719 linhas da fonte; 1 zerada do condomínio não vira
      // lançamento). Condomínio inteiro, componentes com os nomes
      // atuais do app; encerrados só débito (Acordo C6, Dívida
      // Nubank, Joaquim, ITBI 10-79/79, Escritura Terra Nova IV),
      // sem compensações nem entradas. Origem histórica ARQUIVADA
      // e fora do saldo geral: não mexe no saldo atual (dez em
      // diante).
      version: 93,
      name: 'v202_historico_condominio_encerrados',
      sql: '',
      fn: async (driver) => {
        const now = '2026-12-17T12:00:00.000Z';
        const categoryId = async (name: string, parentId: string | null) => {
          const found = await driver.getFirstAsync<{ id: string }>(
            parentId
              ? 'SELECT id FROM categories WHERE name = ? AND parent_id = ?'
              : 'SELECT id FROM categories WHERE name = ? AND parent_id IS NULL',
            (parentId ? [name, parentId] : [name]) as never);
          if (found) return found.id;
          const id = `hist-cat-${name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          await driver.runAsync(
            'INSERT OR IGNORE INTO categories (id, name, parent_id, direction) VALUES (?, ?, ?, ?)',
            [id, name, parentId, 'DEBIT'] as never);
          return id;
        };
        const bancoId = await categoryId('Banco', await categoryId('Financiamento', null));
        const catIds: Record<string, string | null> = {
          COND: null,
          C6: bancoId,
          NUBANK: bancoId,
          JOAQUIM: await categoryId('Pessoa Física', await categoryId('Empréstimo', null)),
          ITBI: await categoryId('ITBI', await categoryId('Imposto', null)),
          ESCRITURA: await categoryId('Projeto/documentação', await categoryId('Construção', null)),
        };
        const accountIds = new Map<string, string>();
        const accountId = async (origin: string) => {
          const cached = accountIds.get(origin);
          if (cached) return cached;
          const name = `Histórico • ${origin}`;
          const found = await driver.getFirstAsync<{ id: string }>(
            'SELECT id FROM accounts WHERE name = ?', [name] as never);
          const id = found?.id ?? `hist-acc-${origin.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
          if (!found) {
            await driver.runAsync(
              `INSERT OR IGNORE INTO accounts
                 (id, name, type, initial_balance_cents, initial_balance_date,
                  include_in_general_balance, archived_at)
               VALUES (?, ?, 'CHECKING', 0, '2026-12-01', 0, ?)`,
              [id, name, now] as never);
          }
          accountIds.set(origin, id);
          return id;
        };
        // require preguiçoso: histórico só é avaliado se esta migração rodar.
        const { HISTORICAL_CONDO_CLOSED } = require('./historicalCondoClosed') as typeof import('./historicalCondoClosed');
        let seq = 0;
        for (const [date, description, cents, origin, group] of HISTORICAL_CONDO_CLOSED) {
          seq += 1;
          if (cents === 0) continue;
          const txId = `hist-condo-${String(seq).padStart(4, '0')}`;
          const accId = await accountId(origin);
          await driver.runAsync(
            `INSERT OR IGNORE INTO transactions
               (id, kind, type, amount_cents, occurred_on, occurred_at, description,
                category_id, account_id, source_system, external_ref_id, status)
             VALUES (?, 'SIMPLE', ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, 'CONFIRMED')`,
            [txId, cents > 0 ? 'INCOME' : 'EXPENSE', Math.abs(cents), date,
             `${date}T12:00:00.000Z`, description, catIds[group] ?? null, accId, txId] as never);
          await driver.runAsync(
            `INSERT OR IGNORE INTO financial_moves
               (id, transaction_id, account_id, direction, amount_cents, effective_date, status)
             VALUES (?, ?, ?, ?, ?, ?, 'CONFIRMED')`,
            [`${txId}-move`, txId, accId, cents > 0 ? 'CREDIT' : 'DEBIT',
             Math.abs(cents), date] as never);
        }
      },
    },
    {
      // Classificação dos pendentes do Catálogo (aprovada 2026-12-21):
      // vincula cada grupo (cnpj + código da loja) ao produto do nome
      // aprovado — existente de mesma unidade é reaproveitado, novo
      // nasce sem controle de estoque — grava o alias (próxima nota da
      // loja resolve sozinha), aplica estoque só em produto que já era
      // Com controle e recalcula o split de orçamento das notas.
      // Grupo sem item pendente (já classificado na mão) é pulado:
      // a decisão dele no aparelho manda.
      version: 94,
      name: 'v94_classifica_pendentes_catalogo',
      sql: '',
      fn: (driver) => classifyCatalogPending(
        driver, CATALOG_CLASSIFY_V94, 'cat94', '2026-12-21T12:00:00.000Z'),
    },
    // Pictogramas próprios das subcategorias da Compra Mensal
    // (2026-12-21): Produto de Limpeza e Higiene Pessoal herdaram o
    // carrinho da mãe e ficaram iguais no Catálogo/Orçamento.
    // Vassoura = limpeza da casa; sabonete = higiene pessoal.
    // Só troca quem ainda está com o carrinho herdado — pictograma
    // escolhido na mão pelo Tiago não é sobrescrito.
    {
      version: 95,
      name: 'v95_pictogramas_limpeza_higiene',
      sql: `
UPDATE categories SET icon = '🧹'
 WHERE name = 'Produto de Limpeza' AND icon = '🛒'
   AND parent_id IN (SELECT id FROM categories WHERE name = 'Compra Mensal');
UPDATE categories SET icon = '🧼'
 WHERE name = 'Higiene Pessoal' AND icon = '🛒'
   AND parent_id IN (SELECT id FROM categories WHERE name = 'Compra Mensal');
`,
    },
    // Corte de desperdício nos gatilhos do livro (2026-12-21): a marca
    // ledger_dirty_from em '0000-00' recalcula ~25 meses, e vários
    // gatilhos sujavam sem necessidade. Sem mudar número nenhum:
    //  1) UPDATE dobrado: transactions/installments/financial_moves/
    //     invoices tinham *_upd (só o mês NEW) E *_update (menor entre
    //     OLD e NEW, superconjunto) — os *_upd saem.
    //  2) bank_messages: o livro não lê essa tabela — os 3 gatilhos
    //     saem (descartar mensagem do banco não recalcula nada).
    //  3) invoice_items zerava a marca; agora baixa só até o mês da
    //     fatura (due_date, senão period_end). UPDATE olha a fatura
    //     antiga e a nova (a menor); fatura que não existe mais cai
    //     para '0000-00' (seguro).
    //  4) UPDATE com guarda de coluna (modelo v92): trocar ícone/cor/
    //     nome comum de categoria, renomear conta/cartão, editar
    //     descrição/link da programação etc. não suja o livro — só
    //     coluna que muda número. INSERT/DELETE seguem zerando.
    //  5) Índices que faltavam em chaves de ligação muito consultadas
    //     (invoice_items(invoice_id) já tem idx_inv_item_invoice).
    {
      version: 96,
      name: 'v96_gatilhos_livro_sem_desperdicio',
      sql: `
DROP TRIGGER IF EXISTS trg_ledger_dirty_transactions_upd;
DROP TRIGGER IF EXISTS trg_ledger_dirty_installments_upd;
DROP TRIGGER IF EXISTS trg_ledger_dirty_financial_moves_upd;
DROP TRIGGER IF EXISTS trg_ledger_dirty_invoices_upd;
DROP TRIGGER IF EXISTS trg_ledger_dirty_bank_messages_ins;
DROP TRIGGER IF EXISTS trg_ledger_dirty_bank_messages_upd;
DROP TRIGGER IF EXISTS trg_ledger_dirty_bank_messages_del;

DROP TRIGGER IF EXISTS trg_ledger_dirty_invoice_items_insert;
CREATE TRIGGER trg_ledger_dirty_invoice_items_insert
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
DROP TRIGGER IF EXISTS trg_ledger_dirty_invoice_items_update;
CREATE TRIGGER trg_ledger_dirty_invoice_items_update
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
DROP TRIGGER IF EXISTS trg_ledger_dirty_invoice_items_delete;
CREATE TRIGGER trg_ledger_dirty_invoice_items_delete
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

DROP TRIGGER IF EXISTS trg_ledger_dirty_categories_update;
CREATE TRIGGER trg_ledger_dirty_categories_update
AFTER UPDATE ON categories
FOR EACH ROW
WHEN OLD.parent_id IS NOT NEW.parent_id
  OR OLD.direction IS NOT NEW.direction
  OR (OLD.name IS NOT NEW.name AND (OLD.name = 'Restante' OR NEW.name = 'Restante'))
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
DROP TRIGGER IF EXISTS trg_ledger_dirty_accounts_update;
CREATE TRIGGER trg_ledger_dirty_accounts_update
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
DROP TRIGGER IF EXISTS trg_ledger_dirty_cards_update;
CREATE TRIGGER trg_ledger_dirty_cards_update
AFTER UPDATE ON cards
FOR EACH ROW
WHEN OLD.closing_day IS NOT NEW.closing_day
  OR OLD.due_day IS NOT NEW.due_day
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
DROP TRIGGER IF EXISTS trg_ledger_dirty_wishlist_items_update;
CREATE TRIGGER trg_ledger_dirty_wishlist_items_update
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
DROP TRIGGER IF EXISTS trg_ledger_dirty_budgets_update;
CREATE TRIGGER trg_ledger_dirty_budgets_update
AFTER UPDATE ON budgets
FOR EACH ROW
WHEN OLD.category_id IS NOT NEW.category_id
  OR OLD.amount_cents IS NOT NEW.amount_cents
  OR OLD.is_active IS NOT NEW.is_active
BEGIN
  UPDATE app_settings SET value = '0000-00' WHERE key = 'ledger_dirty_from';
END;
DROP TRIGGER IF EXISTS trg_ledger_dirty_savings_plans_update;
CREATE TRIGGER trg_ledger_dirty_savings_plans_update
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

CREATE INDEX IF NOT EXISTS idx_inst_invoice ON installments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_inv_pay_invoice ON invoice_payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_fm_invoice_payment ON financial_moves(invoice_payment_id);
CREATE INDEX IF NOT EXISTS idx_cat_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_reserves_tx ON wishlist_reserves(transaction_id);
`,
    },
    // Classificação dos pendentes do Catálogo, 2ª leva (aprovada
    // 2026-12-22): bolinho Ana Maria, bacon Frimesa pesado e paçoca
    // Biro Biro da nota do Tiba de 21/12. Mesma rotina da v94.
    {
      version: 97,
      name: 'v97_classifica_pendentes_catalogo_2',
      sql: '',
      fn: (driver) => classifyCatalogPending(
        driver, CATALOG_CLASSIFY_V97, 'cat97', '2026-12-22T14:00:00.000Z'),
    },
    // Pictogramas de categorias/subcategorias (aprovado 2026-12-24):
    // desenho genérico repetido ganha desenho próprio; Imposto é um só
    // (💸) na mãe e em todas as filhas. Só troca onde o desenho atual é
    // exatamente o antigo esperado — não pisa em desenho trocado na mão.
    // A categoria solta "Produto de Limpeza", duplicada da subcategoria da
    // Compra Mensal, é arquivada se continuar sem nenhum uso.
    {
      version: 98,
      name: 'v98_pictogramas_categorias',
      sql: `
UPDATE categories SET icon = '🚧' WHERE parent_id IS NULL AND name = 'Construção' AND icon IN ('🏗', '🏗️');
UPDATE categories SET icon = '🔌' WHERE parent_id IS NULL AND name = 'Consumo' AND icon IN ('💡');
UPDATE categories SET icon = '💸' WHERE parent_id IS NULL AND name = 'Imposto' AND icon IN ('🧾');
UPDATE categories SET icon = '🛜' WHERE name = 'Internet Fixa' AND icon IN ('📌') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Consumo');
UPDATE categories SET icon = '📱' WHERE name = 'Internet Móvel' AND icon IN ('📌') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Consumo');
UPDATE categories SET icon = '💡' WHERE name = 'Luz' AND icon IN ('📌') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Consumo');
UPDATE categories SET icon = '💻' WHERE name = 'Tecnologia' AND icon IN ('📌') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Consumo');
UPDATE categories SET icon = '💧' WHERE name = 'Água' AND icon IN ('📌') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Consumo');
UPDATE categories SET icon = '💸' WHERE name = 'INSS' AND icon IN ('🛒') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Imposto');
UPDATE categories SET icon = '💸' WHERE name = 'IPTU' AND icon IN ('🧾') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Imposto');
UPDATE categories SET icon = '💸' WHERE name = 'IRRF' AND icon IN ('🛒') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Imposto');
UPDATE categories SET icon = '💸' WHERE name = 'ISS' AND icon IN ('💼') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Imposto');
UPDATE categories SET icon = '💸' WHERE name = 'ITBI' AND (icon IS NULL OR icon = '') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Imposto');
UPDATE categories SET icon = '🏘️' WHERE name = 'Aluguel' AND icon IN ('💼') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Renda');
UPDATE categories SET icon = '📈' WHERE name = 'Investimento' AND icon IN ('💼') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Renda');
UPDATE categories SET icon = '🔄' WHERE name = 'Retorno' AND icon IN ('💼') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Renda');
UPDATE categories SET icon = '💵' WHERE name = 'Salário' AND icon IN ('💼') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Renda');
UPDATE categories SET icon = '🦷' WHERE name = 'Odontológico' AND icon IN ('🛒') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Saúde');
UPDATE categories SET icon = '🩺' WHERE name = 'Saúde' AND icon IN ('🛒') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Saúde');
UPDATE categories SET icon = '🍽️' WHERE name = 'Alimentação' AND icon IN ('📌') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Lazer');
UPDATE categories SET icon = '🍬' WHERE name = 'Doce' AND icon IN ('🎡') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Lazer');
UPDATE categories SET icon = '🎲' WHERE name = 'Jogatina' AND icon IN ('📌') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Lazer');
UPDATE categories SET icon = '⛽' WHERE name = 'Gasolina' AND icon IN ('🚗') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Automóvel');
UPDATE categories SET icon = '🔧' WHERE name = 'Manutenção' AND icon IN ('🚗') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Automóvel');
UPDATE categories SET icon = '🏦' WHERE name = 'Banco' AND icon IN ('🏠') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Financiamento');
UPDATE categories SET icon = '🗺️' WHERE name = 'Loteadora' AND icon IN ('🏠') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Financiamento');
UPDATE categories SET icon = '👟' WHERE name = 'Calçado' AND icon IN ('👕') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Vestiário');
UPDATE categories SET icon = '👖' WHERE name = 'Roupa' AND icon IN ('👕') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Vestiário');
UPDATE categories SET icon = '💄' WHERE name = 'Cosmético' AND icon IN ('🏋', '🏋️') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Cuidado Pessoal');
UPDATE categories SET icon = '👤' WHERE name = 'Pessoa Física' AND icon IN ('🛒') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Empréstimo');
UPDATE categories SET icon = '📚' WHERE name = 'Curso Superior' AND icon IN ('🛒') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Estudo');
UPDATE categories SET icon = '🎨' WHERE name = 'Acabamento' AND icon IN ('🏠') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Manutenção Residencial');
UPDATE categories SET icon = '🧺' WHERE name = 'Restante' AND icon IN ('🧴') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Compra Mensal');
UPDATE categories SET icon = '🏗️' WHERE name = 'Estrutura' AND icon IN ('🧱') AND parent_id IN (SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Construção');
UPDATE categories SET archived_at = '2026-12-24T14:30:00.000Z'
WHERE parent_id IS NULL AND name = 'Produto de Limpeza' AND archived_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM transactions WHERE category_id = categories.id)
  AND NOT EXISTS (SELECT 1 FROM budgets WHERE category_id = categories.id)
  AND NOT EXISTS (SELECT 1 FROM recurrence_rules WHERE category_id = categories.id)
  AND NOT EXISTS (SELECT 1 FROM products_catalog WHERE category_id = categories.id);
`,
    },
    // Carteira de bancos (prints aprovados 2026-12-24): o cartão guarda o
    // banco EMISSOR (bank_code, FEBRABAN) separado da conta que paga a
    // fatura (linked_account_id, definido no cadastro da conta corrente).
    // Preenche pelo nome onde ele já é o nome do banco — conta e cartão —
    // sem pisar em bank_code já gravado. Números/lançamentos intocados.
    {
      version: 99,
      name: 'v99_banco_emissor_cartao',
      sql: '',
      fn: async (driver) => {
        const cols = (await driver.getAllAsync<{ name: string }>("PRAGMA table_info('cards')")).map((c) => c.name);
        if (!cols.includes('bank_code')) await driver.execAsync('ALTER TABLE cards ADD COLUMN bank_code TEXT;');
        const byName: Array<[string, string]> = [
          ['inter', '077'], ['banco inter', '077'],
          ['itaú', '341'], ['itau', '341'],
          ['nubank', '260'],
          ['caixa', '104'], ['caixa econômica federal', '104'],
          ['bradesco', '237'],
          ['banco do brasil', '001'],
        ];
        for (const [name, code] of byName) {
          await driver.execAsync(
            `UPDATE accounts SET bank_code = '${code}' WHERE bank_code IS NULL AND lower(trim(name)) = '${name}';`
          );
          await driver.execAsync(
            `UPDATE cards SET bank_code = '${code}' WHERE bank_code IS NULL AND lower(trim(name)) = '${name}';`
          );
        }
        // Cartão sem nome de banco herda o banco da conta que paga a fatura.
        await driver.execAsync(
          `UPDATE cards SET bank_code = (SELECT a.bank_code FROM accounts a WHERE a.id = cards.linked_account_id)
           WHERE bank_code IS NULL AND linked_account_id IS NOT NULL;`
        );
      },
    },
    // Reparo do sinal do crédito no cartão (auditoria 2026-12-24): estorno
    // nasce item NEGATIVO (abate a fatura), mas editar o lançamento regravava
    // o valor positivo e o estorno passava a SOMAR como compra (Estorno de
    // Calça +R$ 100,81 inflando a fatura de jan/2027 em R$ 201,62). A edição
    // foi corrigida no TransactionService; aqui o dado já gravado é reparado:
    // item de transação INCOME no cartão volta a negativo e o total/status
    // das faturas atingidas é recalculado pela mesma regra do rebuildTotals.
    // O gatilho de invoice_items suja o livro desde o mês da fatura.
    {
      version: 100,
      name: 'v100_sinal_credito_cartao',
      sql: '',
      fn: async (driver) => {
        const affected = await driver.getAllAsync<{ invoice_id: string }>(
          `SELECT DISTINCT ii.invoice_id AS invoice_id
             FROM invoice_items ii
             JOIN transactions t ON t.id = ii.transaction_id
            WHERE t.type = 'INCOME' AND t.card_id IS NOT NULL AND ii.amount_cents > 0`
        );
        if (affected.length === 0) return;
        await driver.execAsync(
          `UPDATE invoice_items SET amount_cents = -ABS(amount_cents)
            WHERE amount_cents > 0
              AND transaction_id IN (
                SELECT id FROM transactions WHERE type = 'INCOME' AND card_id IS NOT NULL
              );`
        );
        for (const { invoice_id } of affected) {
          const inv = await driver.getFirstAsync<{
            status: string; paid_cents: number; credit_from_prev_cents: number;
          }>('SELECT status, paid_cents, credit_from_prev_cents FROM invoices WHERE id = ?', [invoice_id]);
          if (!inv) continue;
          const sum = await driver.getFirstAsync<{ total: number }>(
            'SELECT COALESCE(SUM(amount_cents), 0) AS total FROM invoice_items WHERE invoice_id = ?',
            [invoice_id]
          );
          const total = sum?.total ?? 0;
          const due = total - inv.credit_from_prev_cents - inv.paid_cents;
          let status = inv.status;
          if (total <= 0 && inv.paid_cents <= 0) status = inv.status === 'CLOSED' ? 'CLOSED' : 'OPEN';
          else if (due <= 0) status = 'PAID';
          else if (inv.paid_cents > 0) status = 'PARTIALLY_PAID';
          else if (inv.status === 'PAID' || inv.status === 'PARTIALLY_PAID') status = 'OPEN';
          await driver.runAsync(
            'UPDATE invoices SET total_cents = ?, status = ? WHERE id = ?',
            [total, status, invoice_id]
          );
        }
      },
    },
    // Reparo imediato da regra da madrugada (2026-12-24): os dois itens já
    // importados e conferidos no retorno real corrigem ao abrir o app, sem
    // esperar a próxima sincronização. Casamento exato (descrição, valor,
    // data crua, cartão, origem da integração) e só se ainda estiverem na
    // data crua — data já corrigida na mão ou pela sincronização não é
    // tocada. A fatura de jan/2027 e os valores não mudam; só o dia da
    // compra: TikTok Shop R$ 108,30 de 22/12 -> 21/12 e Calça - 2UN
    // R$ 100,81 de 17/12 -> 16/12.
    {
      version: 101,
      name: 'v101_madrugada_cartao_ja_importado',
      sql: `
UPDATE transactions
   SET occurred_on = '2026-12-21',
       occurred_at = '2026-12-21T12:00:00.000Z'
 WHERE kind = 'SIMPLE' AND type = 'EXPENSE' AND card_id IS NOT NULL
   AND source_system = 'OFX_CARD'
   AND description = 'TIKTOK SHOP  MISSELKFA SAO PAULO     BRA'
   AND amount_cents = 10830 AND occurred_on = '2026-12-22';
UPDATE transactions
   SET occurred_on = '2026-12-16',
       occurred_at = '2026-12-16T12:00:00.000Z'
 WHERE kind = 'SIMPLE' AND type = 'EXPENSE' AND card_id IS NOT NULL
   AND source_system = 'OFX_CARD'
   AND description = 'Calça - 2UN'
   AND amount_cents = 10081 AND occurred_on = '2026-12-17';
`,
    },
    // Reparo imediato da regra online até 08:00 (2026-12-24): compra
    // online capturada na manhã seguinte volta 1 dia (ver
    // pluggyCardDateToYmd). Os três já importados e conferidos no
    // retorno real corrigem ao abrir o app, sem esperar sincronizar:
    // Blusinhas (TikTok, entregue 20/12 às 07:57) R$ 85,00 -> 19/12;
    // NAC (Mercado Livre, 05/12 às 06:36) R$ 78,59 -> 04/12; Calça
    // (Shopee, 17/12 às 07:21) R$ 119,84 -> 16/12. Casamento exato
    // (descrição, valor, data crua, cartão, origem da integração) e
    // só se ainda estiverem na data crua. Faturas e valores não
    // mudam; só o dia da compra, dentro do mesmo mês. Os créditos
    // correspondentes (estorno TikTok 06:57, crédito Shopee 07:21)
    // não foram importados — foram dispensados na revisão — e os
    // estornos manuais não são tocados.
    {
      version: 102,
      name: 'v102_online_08h_cartao_ja_importado',
      sql: `
UPDATE transactions
   SET occurred_on = '2026-12-19',
       occurred_at = '2026-12-19T12:00:00.000Z'
 WHERE kind = 'SIMPLE' AND type = 'EXPENSE' AND card_id IS NOT NULL
   AND source_system = 'OFX_CARD'
   AND description = 'Blusinhas'
   AND amount_cents = 8500 AND occurred_on = '2026-12-20';
UPDATE transactions
   SET occurred_on = '2026-12-04',
       occurred_at = '2026-12-04T12:00:00.000Z'
 WHERE kind = 'SIMPLE' AND type = 'EXPENSE' AND card_id IS NOT NULL
   AND source_system = 'OFX_CARD'
   AND description = 'NAC'
   AND amount_cents = 7859 AND occurred_on = '2026-12-05';
UPDATE transactions
   SET occurred_on = '2026-12-16',
       occurred_at = '2026-12-16T12:00:00.000Z'
 WHERE kind = 'SIMPLE' AND type = 'EXPENSE' AND card_id IS NOT NULL
   AND source_system = 'OFX_CARD'
   AND description = 'Calça - 2UN'
   AND amount_cents = 11984 AND occurred_on = '2026-12-17';
`,
    },
    // Rodada 1 de otimização (2026-12-25, autorizada): só índices que
    // faltavam, cada um com consulta real por trás — planos por cartão
    // (CardInvoiceService.getInvoiceScreenExtras e guarda de exclusão do
    // cartão), planos por conta (parcelas abertas por conta) e regras
    // fixas por cartão ativas (extras da fatura). Antes os três caminhos
    // varriam a tabela inteira (SCAN no plano de consulta). Nenhum dado
    // muda; índice só acelera leitura.
    {
      version: 103,
      name: 'v103_indices_planos_regras',
      sql: `
CREATE INDEX IF NOT EXISTS idx_plans_card ON installment_plans(card_id);
CREATE INDEX IF NOT EXISTS idx_plans_account ON installment_plans(account_id);
CREATE INDEX IF NOT EXISTS idx_rules_card_active ON recurrence_rules(card_id, is_active);
`,
    },
    // Rodada 4 de otimização (2026-12-25, autorização expressa — mexe
    // no paradigma do livro, prova mês a mês no backup antes de
    // publicar). Três cortes, nenhum número muda:
    //  1) Criar/apagar categoria, conta ou cartão sujava o livro
    //     desde '0000-00' (~25 meses recalculados por uma categoria
    //     de teste). Agora suja do mês corrente (São Paulo = UTC-3,
    //     sem horário de verão desde 2019), com as guardas de quem
    //     PODE afetar o passado: conta nova com saldo inicial datado
    //     suja do mês do saldo (sem data, de '0000-00', porque o
    //     saldo entra em toda abertura); subcategoria 'Restante'
    //     nova e apagar algo ainda referenciado seguem '0000-00'
    //     (a tela já bloqueia apagar em uso — a guarda é estrutural).
    //     UPDATE segue como a v96 deixou.
    //  2) Contador de escrita do livro (`ledger_write_counter`):
    //     gatilho em cada tabela-fonte que a impressão digital do
    //     recálculo varria (17 agregações COUNT/SUM/MAX por foto,
    //     2 fotos por recálculo). A foto vira ler o contador — e
    //     fica MAIS forte: edição só de data, invisível para
    //     COUNT/SUM, agora denuncia a escrita no meio do recálculo.
    //     Fora do contador, como fora da foto: budget_transitory_
    //     entries (sync dentro do computeMonth), month_ledger* e
    //     app_settings (escritas do próprio recálculo).
    {
      version: 104,
      name: 'v104_livro_so_o_que_sujou',
      sql: '',
      fn: async (driver) => {
        const MES_ATUAL = "substr(date('now', '-3 hours'), 1, 7)";
        // Baixa a marca até a expressão (nunca sobe, '0000-00' é o chão).
        const sujaAte = (expr: string) => `
  UPDATE app_settings
  SET value = CASE
    WHEN value = '0000-00' THEN value
    WHEN (${expr}) < value THEN (${expr})
    ELSE value
  END
  WHERE key = 'ledger_dirty_from';`;
        const trocaGatilho = async (nome: string, tabela: string, op: string, expr: string) => {
          await driver.execAsync(`DROP TRIGGER IF EXISTS ${nome};`);
          await driver.execAsync(`
CREATE TRIGGER ${nome}
AFTER ${op} ON ${tabela}
FOR EACH ROW
BEGIN
${sujaAte(expr)}
END;`);
        };
        await trocaGatilho('trg_ledger_dirty_categories_insert', 'categories', 'INSERT',
          `CASE WHEN NEW.name = 'Restante' AND NEW.parent_id IS NOT NULL THEN '0000-00' ELSE ${MES_ATUAL} END`);
        await trocaGatilho('trg_ledger_dirty_categories_delete', 'categories', 'DELETE',
          `CASE WHEN EXISTS (SELECT 1 FROM transactions WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM budgets WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE category_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM categories WHERE parent_id = OLD.id)
                THEN '0000-00' ELSE ${MES_ATUAL} END`);
        const saldoInicial = (linha: string) =>
          `CASE WHEN ${linha}.initial_balance_cents <> 0 AND ${linha}.include_in_general_balance = 1
                  AND ${linha}.initial_balance_date IS NULL THEN '0000-00'
                WHEN ${linha}.initial_balance_cents <> 0 AND ${linha}.include_in_general_balance = 1
                  AND substr(${linha}.initial_balance_date, 1, 7) < ${MES_ATUAL}
                  THEN substr(${linha}.initial_balance_date, 1, 7)
                ELSE ${MES_ATUAL} END`;
        await trocaGatilho('trg_ledger_dirty_accounts_insert', 'accounts', 'INSERT', saldoInicial('NEW'));
        await trocaGatilho('trg_ledger_dirty_accounts_delete', 'accounts', 'DELETE',
          `CASE WHEN EXISTS (SELECT 1 FROM transactions WHERE account_id = OLD.id OR transfer_account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM financial_moves WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM installment_plans WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM savings_plans WHERE source_account_id = OLD.id OR target_account_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM cards WHERE linked_account_id = OLD.id)
                THEN '0000-00' ELSE (${saldoInicial('OLD')}) END`);
        await trocaGatilho('trg_ledger_dirty_cards_insert', 'cards', 'INSERT', MES_ATUAL);
        await trocaGatilho('trg_ledger_dirty_cards_delete', 'cards', 'DELETE',
          `CASE WHEN EXISTS (SELECT 1 FROM invoices WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM transactions WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM installment_plans WHERE card_id = OLD.id)
                  OR EXISTS (SELECT 1 FROM recurrence_rules WHERE card_id = OLD.id)
                THEN '0000-00' ELSE ${MES_ATUAL} END`);

        // Contador de escrita: mesma lista de tabelas da foto antiga.
        await driver.execAsync(
          "INSERT OR IGNORE INTO app_settings (key, value) VALUES ('ledger_write_counter', '0');"
        );
        const fontes = [
          'transactions', 'installments', 'installment_plans', 'invoices',
          'invoice_items', 'invoice_payments', 'financial_moves',
          'recurrence_rules', 'recurrence_exclusions', 'budgets',
          'savings_plans', 'savings_entries', 'wishlist_items',
          'wishlist_reserves', 'nfce_documents', 'categories',
          'accounts', 'cards',
        ];
        for (const tabela of fontes) {
          for (const [op, sufixo] of [['INSERT', 'ins'], ['UPDATE', 'upd'], ['DELETE', 'del']] as const) {
            await driver.execAsync(`DROP TRIGGER IF EXISTS trg_ledger_counter_${tabela}_${sufixo};`);
            await driver.execAsync(`
CREATE TRIGGER trg_ledger_counter_${tabela}_${sufixo}
AFTER ${op} ON ${tabela}
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;`);
          }
        }
      },
    },
    // Classificação de janeiro/2027 aprovada por Tiago (2026-12-26):
    // 29% da despesa estava sem categoria. Lógica dele: consolidado é
    // uma coisa só — tudo do grupo vai pro mesmo lugar, a categoria
    // mora no grupo e os filhos herdam; crédito compensatório (água
    // do inquilino, Cota FGTS) só abate o líquido, não vira receita
    // nem custo fixo. Aluguel não é consumo: nasce o guarda-chuva
    // provisório "Custo Fixo" (nome a rever) com Aluguel e Taxa
    // Bancária, e Água/Luz/Internet migram de Consumo pra dentro
    // dele (ids das subs não mudam e nenhuma tem orçamento próprio,
    // então o orçamento aprovado não se mexe). Condomínio vira
    // categoria nova com cada linha na sua sub, água do condomínio
    // dentro dela zerando com a receita do inquilino. Juros ganha
    // sub em Financiamento, Seguro vai pra Banco, Corte de Cabelo
    // ganha sub em Cuidado Pessoal. Pega regra e template de plano,
    // pra fevereiro já nascer classificado; ocorrências de dezembro
    // NÃO são tocadas (a fatura de dezembro fica como está, proposta
    // separada) e o TikTok Shop da fatura de janeiro continua sem
    // classificar, pendente de identificação dele. Só category_id
    // muda: nenhum valor, data ou status — Saiu e fechamento intactos.
    {
      version: 105,
      name: 'v105_classificacao_janeiro_2027',
      sql: `
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-custo-fixo', 'Custo Fixo', NULL, '🧾', 'DEBIT'
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Custo Fixo' AND parent_id IS NULL);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio', 'Condomínio', NULL, '🏢', 'DEBIT'
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Condomínio' AND parent_id IS NULL);

UPDATE categories
   SET parent_id = (SELECT id FROM categories WHERE name = 'Custo Fixo' AND parent_id IS NULL)
 WHERE name IN ('Água', 'Luz', 'Internet Fixa', 'Internet Móvel')
   AND parent_id = (SELECT id FROM categories WHERE name = 'Consumo' AND parent_id IS NULL);

INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-custo-fixo-aluguel', 'Aluguel', p.id, '🏘️', 'DEBIT'
  FROM categories p WHERE p.name = 'Custo Fixo' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Aluguel' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-custo-fixo-taxa-bancaria', 'Taxa Bancária', p.id, '🏦', 'DEBIT'
  FROM categories p WHERE p.name = 'Custo Fixo' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Taxa Bancária' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-cota', 'Cota Condominial', p.id, '🏢', 'DEBIT'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Cota Condominial' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-piscina', 'Empréstimo • Piscina', p.id, '🏊', 'DEBIT'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Empréstimo • Piscina' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-prestacao', 'Prestação de Serviço', p.id, '🧹', 'DEBIT'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Prestação de Serviço' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-fundo', 'Fundo de Reserva', p.id, '🛟', 'DEBIT'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Fundo de Reserva' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-painel', 'Painel Solar', p.id, '☀️', 'DEBIT'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Painel Solar' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-zeladoria', 'Zeladoria', p.id, '🔑', 'DEBIT'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Zeladoria' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-agua', 'Água', p.id, '💧', 'BOTH'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Água' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-condominio-iptu', 'IPTU', p.id, '💸', 'DEBIT'
  FROM categories p WHERE p.name = 'Condomínio' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'IPTU' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-financiamento-juros', 'Juros', p.id, '📈', 'DEBIT'
  FROM categories p WHERE p.name = 'Financiamento' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Juros' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-cuidado-cabelo', 'Cabelo', p.id, '💇', 'DEBIT'
  FROM categories p WHERE p.name = 'Cuidado Pessoal' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Cabelo' AND parent_id = p.id);

UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'Cota Condominial')
 WHERE category_id IS NULL AND description = 'Cota Condominial'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Condomínio • Geraldo%');
UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'Zeladoria')
 WHERE category_id IS NULL AND description = 'Direito Trabalhista • Zeladoria'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Condomínio • Geraldo%');
UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'Fundo de Reserva')
 WHERE category_id IS NULL AND description = 'Fundo de Reserva'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Condomínio • Geraldo%');
UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'Prestação de Serviço')
 WHERE category_id IS NULL AND description = 'Prestação de Serviço'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Condomínio • Geraldo%');
UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'Água')
 WHERE category_id IS NULL AND description = 'Água'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Condomínio • Geraldo%');
UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Cuidado Pessoal' AND p.parent_id IS NULL AND c.name = 'Cabelo')
 WHERE category_id IS NULL AND description = 'Corte de Cabelo';

UPDATE transactions
   SET category_id = (SELECT r.category_id FROM recurrence_rules r WHERE r.id = transactions.recurrence_rule_id)
 WHERE category_id IS NULL AND occurred_on >= '2027-01-01'
   AND recurrence_rule_id IN (
     SELECT r.id FROM recurrence_rules r
      WHERE r.category_id IS NOT NULL
        AND (r.description = 'Corte de Cabelo'
             OR r.group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Condomínio • Geraldo%'))
   );

UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Custo Fixo' AND p.parent_id IS NULL AND c.name = 'Aluguel')
 WHERE category_id IS NULL AND description = 'Aluguel'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Aluguel • Nicolino%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Custo Fixo' AND p.parent_id IS NULL AND c.name = 'Taxa Bancária')
 WHERE category_id IS NULL AND description = 'Taxa Bancária'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Aluguel • Nicolino%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'Painel Solar')
 WHERE category_id IS NULL AND description = 'Painel Solar'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Condomínio • Geraldo%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'Empréstimo • Piscina')
 WHERE category_id IS NULL AND description = 'Empréstimo • Piscina'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Condomínio • Geraldo%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Condomínio' AND p.parent_id IS NULL AND c.name = 'IPTU')
 WHERE description = 'IPTU'
   AND category_id IN (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                        WHERE p.name = 'Imposto' AND p.parent_id IS NULL AND c.name = 'IPTU')
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Condomínio • Geraldo%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Juros')
 WHERE category_id IS NULL AND description = 'Juros'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Financiamento • Dr%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Banco')
 WHERE category_id IS NULL AND description = 'Seguro'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Financiamento • Dr%');

UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Custo Fixo' AND p.parent_id IS NULL AND c.name = 'Aluguel')
 WHERE category_id IS NULL AND kind = 'CONSOLIDATED' AND description LIKE 'Aluguel • Nicolino%';
UPDATE transactions
   SET category_id = (SELECT id FROM categories WHERE name = 'Condomínio' AND parent_id IS NULL)
 WHERE category_id IS NULL AND kind = 'CONSOLIDATED' AND description LIKE 'Condomínio • Geraldo%';
UPDATE transactions
   SET category_id = (SELECT id FROM categories WHERE name = 'Financiamento' AND parent_id IS NULL)
 WHERE category_id IS NULL AND kind = 'CONSOLIDATED' AND description LIKE 'Financiamento • Dr%';
`,
    },
    // Regra estrutural do Tiago (2026-12-26): consolidado fica tudo
    // dentro da mesma categoria, quebrado em subcategorias pelo valor
    // cheio — rateio descaracteriza, ele não sabe quanto gasta.
    // Crédito dentro do grupo ganha subcategoria própria e aparece
    // como linha abatendo dentro da categoria: a Cota FGTS vira
    // "Antecipação FGTS" em Financiamento (uso raro, mas contabiliza;
    // é crédito dele, não receita solta nem custo fixo). Amortização
    // e Seguro saem de "Banco" pra subcategoria própria, pra cada
    // linha do grupo aparecer com o nome e o valor do Fluxo. Só
    // category_id muda em template/regra: nenhum valor, data ou
    // status — líquido, KPI e fechamento intactos.
    {
      version: 106,
      name: 'v106_consolidado_valor_cheio_fgts',
      sql: `
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-financiamento-antecipacao-fgts', 'Antecipação FGTS', p.id, '🏦', 'BOTH'
  FROM categories p WHERE p.name = 'Financiamento' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Antecipação FGTS' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-financiamento-amortizacao', 'Amortização', p.id, '📉', 'DEBIT'
  FROM categories p WHERE p.name = 'Financiamento' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Amortização' AND parent_id = p.id);
INSERT INTO categories (id, name, parent_id, icon, direction)
SELECT 'cat-financiamento-seguro', 'Seguro', p.id, '🛡️', 'DEBIT'
  FROM categories p WHERE p.name = 'Financiamento' AND p.parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Seguro' AND parent_id = p.id);

UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Antecipação FGTS')
 WHERE description LIKE 'Cota • FGTS%'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Financiamento • Dr%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Amortização')
 WHERE description = 'Amortização'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Financiamento • Dr%');
UPDATE transactions
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Seguro')
 WHERE description = 'Seguro'
   AND id IN (SELECT p.original_transaction_id FROM installment_plans p
               JOIN transactions g ON g.id = p.group_transaction_id
              WHERE g.description LIKE 'Financiamento • Dr%');

UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Antecipação FGTS')
 WHERE description LIKE 'Cota • FGTS%'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Financiamento • Dr%');
UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Amortização')
 WHERE description = 'Amortização'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Financiamento • Dr%');
UPDATE recurrence_rules
   SET category_id = (SELECT c.id FROM categories c JOIN categories p ON p.id = c.parent_id
                       WHERE p.name = 'Financiamento' AND p.parent_id IS NULL AND c.name = 'Seguro')
 WHERE description = 'Seguro'
   AND group_transaction_id IN (SELECT id FROM transactions WHERE description LIKE 'Financiamento • Dr%');
`,
    },
    // Rebatismo aprovado por Tiago (2026-12-26): o guarda-chuva
    // provisório "Custo Fixo" da v105 ganha o nome bom que ele
    // prometeu — "Despesas Residenciais". Só o nome da categoria
    // muda: id, subcategorias, regras/templates e orçamento ficam
    // intactos, nenhum número se mexe.
    {
      version: 107,
      name: 'v107_despesas_residenciais',
      sql: `
UPDATE categories
   SET name = 'Despesas Residenciais'
 WHERE name = 'Custo Fixo' AND parent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM categories
                    WHERE name = 'Despesas Residenciais' AND parent_id IS NULL);
`,
    },
    // Classificação aprovada das compras Sendas/WMS de 2026-12-26
    // (CATALOG_CLASSIFY_V108): vincula/cria produto, grava alias/EAN
    // e recalcula o split do orçamento — total das notas intacto.
    {
      version: 108,
      name: 'v108_classifica_compras_2026_12_26',
      sql: '',
      fn: (driver) => classifyCatalogPending(
        driver, CATALOG_CLASSIFY_V108, 'cat108', '2026-12-27T02:02:00.000Z'),
    },
    // Pagamento de fatura fora da regra da madrugada (auditoria
    // do cru em 2026-12-27, aprovado por Tiago): "PAGAMENTO ON LINE"
    // R$ 5.414,03 entregue 15/12 00:00 aparecia 14/12 na revisão
    // guardada. O pagamento real já está em 15/12 (invoice_payments)
    // e não é tocado; aqui só sai a revisão persistida com a data
    // errada (recalcula na próxima sincronização, já com a regra
    // nova) e, se algum lançamento importado desse pagamento tiver
    // ficado em 14/12, volta para 15/12 — casamento exato, origem da
    // integração, sem desfazer correção manual de outro dia.
    {
      version: 109,
      name: 'v109_pagamento_fatura_fora_madrugada',
      sql: `
DELETE FROM app_settings WHERE key = 'pluggy_last_review';
UPDATE transactions
   SET occurred_on = '2026-12-15',
       occurred_at = '2026-12-15T12:00:00.000Z'
 WHERE kind = 'SIMPLE' AND type = 'INCOME' AND card_id IS NOT NULL
   AND source_system = 'OFX_CARD'
   AND description = 'PAGAMENTO ON LINE'
   AND amount_cents = 541403 AND occurred_on = '2026-12-14';
`,
    },
    // Regra da madrugada fechada em 2026-12-27 (Tiago: corte nas
    // 08:00): só compra à vista volta um dia — antes das 06:00
    // qualquer loja, 06:00–07:59 só online conhecida, 08:00 em
    // diante fica. Estorno nunca volta (antes voltava junto da
    // compra). Os estornos já gravados na base são manuais
    // (REFUND) e não são tocados; crédito importado que tiver
    // voltado é corrigido na próxima sincronização, que reconhece
    // a data um dia antes da crua. Aqui só sai a revisão guardada
    // com datas da regra antiga, para recalcular na sincronização.
    {
      version: 110,
      name: 'v110_madrugada_so_compra_ate_08',
      sql: `
DELETE FROM app_settings WHERE key = 'pluggy_last_review';
`,
    },
    // Orçamento com vigência (2026-12-28, Tiago: alterar em jan/2027
    // alterava dez/2026): cada alteração vale do mês editado para
    // frente; o passado fica com o valor que tinha. `budgets` vira a
    // identidade e `budget_versions` guarda valor/ativo por mês de
    // início. A versão inicial nasce no mês de criação do orçamento
    // com o valor atual — histórico anterior a esta migração não
    // existe para recuperar. O livro suja só do mês da versão em
    // diante (gatilhos novos), nunca mais do zero por orçamento.
    {
      version: 111,
      name: 'v111_orcamento_vigencia',
      sql: `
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
INSERT OR IGNORE INTO budget_versions
  (id, budget_id, effective_month, amount_cents, is_active, is_deleted, created_at)
SELECT id || ':v:' || substr(created_at, 1, 7), id, substr(created_at, 1, 7),
       amount_cents, is_active, 0, created_at
  FROM budgets;
CREATE INDEX IF NOT EXISTS idx_budget_versions_budget
  ON budget_versions(budget_id, effective_month);
DROP TRIGGER IF EXISTS trg_ledger_dirty_budgets_insert;
DROP TRIGGER IF EXISTS trg_ledger_dirty_budgets_update;
DROP TRIGGER IF EXISTS trg_ledger_dirty_budgets_delete;
DROP TRIGGER IF EXISTS trg_ledger_dirty_budget_versions_insert;
CREATE TRIGGER trg_ledger_dirty_budget_versions_insert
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
DROP TRIGGER IF EXISTS trg_ledger_dirty_budget_versions_update;
CREATE TRIGGER trg_ledger_dirty_budget_versions_update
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
DROP TRIGGER IF EXISTS trg_ledger_dirty_budget_versions_delete;
CREATE TRIGGER trg_ledger_dirty_budget_versions_delete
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
DROP TRIGGER IF EXISTS trg_ledger_counter_budget_versions_ins;
CREATE TRIGGER trg_ledger_counter_budget_versions_ins
AFTER INSERT ON budget_versions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
DROP TRIGGER IF EXISTS trg_ledger_counter_budget_versions_upd;
CREATE TRIGGER trg_ledger_counter_budget_versions_upd
AFTER UPDATE ON budget_versions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
DROP TRIGGER IF EXISTS trg_ledger_counter_budget_versions_del;
CREATE TRIGGER trg_ledger_counter_budget_versions_del
AFTER DELETE ON budget_versions
FOR EACH ROW
BEGIN
  INSERT INTO app_settings (key, value) VALUES ('ledger_write_counter', '1')
  ON CONFLICT(key) DO UPDATE SET value = CAST(app_settings.value AS INTEGER) + 1;
END;
`,
    },
    // Código de barras é a primeira camada (2026-12-28, Tiago: a descrição
    // muda de loja para loja; o código e a unidade, não). O catálogo só
    // guardava UM código por produto, então o segundo código de um produto
    // já classificado se perdia e a próxima compra voltava para classificar.
    // product_eans guarda todos. Preenchimento inicial:
    //  · código principal do catálogo;
    //  · código de item já vinculado, GTIN válido fora de peso variável e
    //    com unidade compatível com o produto;
    //  · código ligado a mais de um produto só entra se um deles é o dono
    //    no catálogo; ambíguo sem dono fica fora para ele decidir 1 vez.
    // Pendente não é vinculado retroativamente aqui (estoque/split não são
    // mexidos por migração): a próxima nota casa sozinha pela primeira camada.
    {
      version: 112,
      name: 'v112_produto_varios_codigos_barras',
      sql: '',
      fn: async (driver) => {
        await driver.execAsync(`
CREATE TABLE IF NOT EXISTS product_eans (
  ean TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products_catalog(id),
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_product_eans_product ON product_eans(product_id);
`);
        const products = await driver.getAllAsync<{
          id: string; ean: string | null; base_unit: 'G' | 'ML' | 'UN' | null;
        }>('SELECT id, ean, base_unit FROM products_catalog');
        const byId = new Map(products.map((p) => [p.id, p]));
        const candidates = new Map<string, Set<string>>();
        const catalogOwner = new Map<string, string>();
        const add = (code: string | null, productId: string) => {
          if (!code) return;
          if (!candidates.has(code)) candidates.set(code, new Set());
          candidates.get(code)!.add(productId);
        };
        for (const product of products) {
          const code = canonicalBarcode(product.ean);
          if (code) {
            catalogOwner.set(code, product.id);
            add(code, product.id);
          }
        }
        const linked = await driver.getAllAsync<{
          product_id: string; ean_extracted: string | null;
          qty: number | null; unit_original: string | null;
        }>(
          `SELECT product_id, ean_extracted, qty, unit_original
             FROM nfce_items
            WHERE status = 'PARSED' AND product_id IS NOT NULL
              AND ean_extracted IS NOT NULL`
        );
        for (const item of linked) {
          const product = byId.get(item.product_id);
          if (!product) continue;
          const conv = item.qty != null ? convertToBaseUnit(item.qty, item.unit_original) : null;
          if (product.base_unit && conv && conv.baseUnit !== product.base_unit) continue;
          add(canonicalBarcode(item.ean_extracted), item.product_id);
        }
        for (const [code, productIds] of candidates) {
          const owner = catalogOwner.get(code);
          const productId = owner ?? (productIds.size === 1 ? [...productIds][0] : null);
          if (!productId) continue;
          await driver.runAsync(
            `INSERT INTO product_eans (ean, product_id, created_at) VALUES (?, ?, ?)
             ON CONFLICT(ean) DO UPDATE SET product_id = excluded.product_id`,
            [code, productId, '2026-12-28T20:21:00.000Z']
          );
        }
      },
    },
    // Os 4 pendentes de 2026-12-28 classificados (CATALOG_CLASSIFY_V113)
    // e os códigos já aprendidos normalizados: GTIN-14 com zero na
    // frente e GTIN-12 viram o GTIN-13 do mesmo produto, senão a
    // primeira camada não casa a nota que traz o outro formato.
    {
      version: 113,
      name: 'v113_classifica_pendentes_2026_12_28',
      sql: '',
      fn: async (driver) => {
        const learned = await driver.getAllAsync<{ ean: string; product_id: string }>(
          'SELECT ean, product_id FROM product_eans');
        for (const row of learned) {
          const code = canonicalBarcode(row.ean);
          if (!code || code === row.ean) continue;
          await driver.runAsync('DELETE FROM product_eans WHERE ean = ?', [row.ean] as never);
          await driver.runAsync(
            `INSERT INTO product_eans (ean, product_id, created_at) VALUES (?, ?, ?)
             ON CONFLICT(ean) DO NOTHING`,
            [code, row.product_id, '2026-12-28T20:40:00.000Z'] as never);
        }
        await classifyCatalogPending(
          driver, CATALOG_CLASSIFY_V113, 'cat113', '2026-12-28T20:40:00.000Z');
      },
    },
    // Índices dos itens de nota (refatoração rodada 1): nfce_items só
    // tinha o único (access_key, line_number), então pendentes do
    // Catálogo, lote por código da loja, lote por mesmo código de
    // barras e itens de um produto varriam a tabela inteira — que só
    // cresce. Parciais onde a consulta é sempre sobre o subconjunto:
    //  · pending_code: pendentes (lista/contagem) e lote/ignorar por
    //    (código da loja) entre pendentes;
    //  · pending_ean: mesmo código de barras pendente em outra loja
    //    (classifyPendingBatch, formatos equivalentes via IN);
    //  · product_ean: itens de um produto (desvincular, mesclar,
    //    remover, histórico de preço) e a contagem de restantes do
    //    desvínculo por (produto, código).
    // Só índice, nenhum dado muda. Banco novo já nasce com eles
    // (schema.ts); aqui é IF NOT EXISTS para o banco existente.
    {
      version: 114,
      name: 'v114_indices_itens_nfce',
      sql: /* sql */ `
CREATE INDEX IF NOT EXISTS idx_nfce_items_pending_code
  ON nfce_items(store_product_code)
  WHERE status = 'PARSED' AND product_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_nfce_items_pending_ean
  ON nfce_items(ean_extracted)
  WHERE status = 'PARSED' AND product_id IS NULL AND ean_extracted IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_nfce_items_product_ean
  ON nfce_items(product_id, ean_extracted)
  WHERE product_id IS NOT NULL;
`,
    },
    // Consolidado é continuação (Tiago, 2026-12-29): o grupo de
    // dezembro pra frente passa a valer pra trás, desde o primeiro
    // lançamento (2016). Histórico importado solto com o nome do
    // grupo na frente vira filho do card daquele mês, linha com
    // nome limpo; valor, data, conta e categoria da linha não
    // mudam — só a apresentação. Grupo sem passado importado
    // (Salário, 13º, aluguéis recebidos) fica zero pra trás.
    {
      version: 115,
      name: 'v115_consolidado_continuacao_passado',
      sql: '',
      fn: async (driver) => {
        const grupos: Array<{ slug: string; nome: string }> = [
          { slug: 'condominio', nome: 'Condomínio • Geraldo Felipe Faria, PR - BR' },
          { slug: 'fin-dr', nome: 'Financiamento • Dr. F. M, SP-BR' },
          { slug: 'fin-geraldo', nome: 'Financiamento • Geraldo Felipe Faria, PR - BR' },
          { slug: 'aluguel-nicolino', nome: 'Aluguel • Nicolino Raia, SP - BR' },
        ];
        for (const grupo of grupos) {
          const ancora = await driver.getFirstAsync<{ category_id: string | null }>(
            `SELECT category_id FROM transactions
              WHERE kind = 'CONSOLIDATED' AND description = ?
              ORDER BY occurred_on DESC LIMIT 1`,
            [grupo.nome] as never);
          const linhas = await driver.getAllAsync<{
            id: string; description: string; occurred_on: string;
            amount_cents: number; type: string;
          }>(
            `SELECT id, description, occurred_on, amount_cents, type
               FROM transactions
              WHERE kind = 'SIMPLE' AND parent_transaction_id IS NULL
                AND occurred_on < '2026-12-01'
                AND (description = ? OR description LIKE ? OR description LIKE ?)
              ORDER BY occurred_on`,
            [grupo.nome, `${grupo.nome} • %`, `${grupo.nome} %`] as never);
          const porMes = new Map<string, typeof linhas>();
          for (const linha of linhas) {
            const mes = linha.occurred_on.slice(0, 7);
            const lista = porMes.get(mes);
            if (lista) lista.push(linha); else porMes.set(mes, [linha]);
          }
          for (const [mes, filhos] of porMes) {
            const paiId = `hist-cons-${grupo.slug}-${mes}`;
            const liquido = filhos.reduce(
              (soma, f) => soma + (f.type === 'INCOME' ? -f.amount_cents : f.amount_cents), 0);
            const data = filhos[filhos.length - 1].occurred_on;
            await driver.runAsync(
              `INSERT OR IGNORE INTO transactions
                 (id, kind, type, amount_cents, occurred_on, occurred_at,
                  description, category_id, source_system, status)
               VALUES (?, 'CONSOLIDATED', 'EXPENSE', ?, ?, ?, ?, ?, 'MANUAL', 'CONFIRMED')`,
              [paiId, Math.abs(liquido), data, `${data}T12:00:00.000Z`,
               grupo.nome, ancora?.category_id ?? null] as never);
            for (const filho of filhos) {
              let nome = filho.description.slice(grupo.nome.length).trim();
              nome = nome.replace(/^•\s*/, '').replace(/^\((.+)\)/, '$1');
              if (!nome) nome = grupo.nome;
              else if (/^\d+\/\d+$/.test(nome)) nome = `Parcela ${nome}`;
              await driver.runAsync(
                'UPDATE transactions SET parent_transaction_id = ?, description = ? WHERE id = ?',
                [paiId, nome, filho.id] as never);
            }
          }
        }
      },
    },
    // Cota FGTS é crédito DENTRO do Financiamento Dr. F. M, igual
    // dezembro (Tiago, 2026-12-29): as 10 cotas de 2026 ficaram
    // fora da v115 porque o nome não traz o grupo na frente.
    {
      version: 116,
      name: 'v116_cota_fgts_dentro_financiamento',
      sql: '',
      fn: async (driver) => {
        const cotas = await driver.getAllAsync<{
          id: string; occurred_on: string; amount_cents: number;
        }>(
          `SELECT id, occurred_on, amount_cents FROM transactions
            WHERE kind = 'SIMPLE' AND parent_transaction_id IS NULL
              AND occurred_on < '2026-12-01'
              AND description LIKE 'Cota • FGTS %'`);
        for (const cota of cotas) {
          const paiId = `hist-cons-fin-dr-${cota.occurred_on.slice(0, 7)}`;
          await driver.runAsync(
            `UPDATE transactions
                SET parent_transaction_id = ?,
                    category_id = COALESCE(category_id, 'cat-financiamento-antecipacao-fgts')
              WHERE id = ? AND EXISTS (SELECT 1 FROM transactions WHERE id = ?)`,
            [paiId, cota.id, paiId] as never);
          await driver.runAsync(
            `UPDATE transactions
                SET amount_cents = amount_cents - ?
              WHERE id = ?`,
            [cota.amount_cents, paiId] as never);
        }
      },
    },
    // Financiamento Geraldo NÃO é consolidado em dezembro — é
    // parcelamento simples (Tiago, 2026-12-29). Desfaz a junção da
    // v115 só dele: linhas voltam soltas com o nome original.
    {
      version: 117,
      name: 'v117_desfaz_consolidado_fin_geraldo',
      sql: '',
      fn: async (driver) => {
        const nome = 'Financiamento • Geraldo Felipe Faria, PR - BR';
        const filhos = await driver.getAllAsync<{ id: string; description: string }>(
          `SELECT id, description FROM transactions
            WHERE parent_transaction_id LIKE 'hist-cons-fin-geraldo-%'`);
        for (const filho of filhos) {
          const original = filho.description.startsWith('Parcela ')
            ? `${nome} ${filho.description.slice('Parcela '.length)}`
            : filho.description === nome
              ? nome
              : `${nome} • ${filho.description}`;
          await driver.runAsync(
            'UPDATE transactions SET parent_transaction_id = NULL, description = ? WHERE id = ?',
            [original, filho.id] as never);
        }
        await driver.runAsync(
          `DELETE FROM transactions WHERE id LIKE 'hist-cons-fin-geraldo-%'`);
      },
    },
    // Mês com DOIS pagamentos do Financiamento Dr. F. M são dois
    // cards, um por parcela — não um card unificado (Tiago,
    // 2026-12-29, agosto/2025: parcelas 100 e 101). Vale para os
    // 7 meses assim desde 2017.
    {
      version: 118,
      name: 'v118_fin_dr_um_card_por_parcela',
      sql: '',
      fn: async (driver) => {
        const pais = await driver.getAllAsync<{ id: string }>(
          `SELECT id FROM transactions WHERE id LIKE 'hist-cons-fin-dr-%'`);
        for (const pai of pais) {
          const filhos = await driver.getAllAsync<{
            id: string; description: string; occurred_on: string;
            amount_cents: number; type: string;
          }>(
            `SELECT id, description, occurred_on, amount_cents, type
               FROM transactions WHERE parent_transaction_id = ?
              ORDER BY occurred_on`,
            [pai.id] as never);
          const seqs = new Set<string>();
          for (const f of filhos) {
            const m = f.description.match(/(\d+)\/360$/);
            if (m) seqs.add(m[1]);
          }
          if (seqs.size < 2) continue;
          const porSeq = new Map<string, typeof filhos>();
          for (const f of filhos) {
            const m = f.description.match(/(\d+)\/360$/);
            const seq = m ? m[1]
              : filhos.find((o) => o.occurred_on === f.occurred_on &&
                  /(\d+)\/360$/.test(o.description))?.description.match(/(\d+)\/360$/)?.[1]
                ?? [...seqs][0];
            const lista = porSeq.get(seq);
            if (lista) lista.push(f); else porSeq.set(seq, [f]);
          }
          let primeiro = true;
          for (const [seq, linhas] of porSeq) {
            const liquido = linhas.reduce(
              (soma, f) => soma + (f.type === 'INCOME' ? -f.amount_cents : f.amount_cents), 0);
            const data = linhas[linhas.length - 1].occurred_on;
            if (primeiro) {
              await driver.runAsync(
                'UPDATE transactions SET amount_cents = ?, occurred_on = ? WHERE id = ?',
                [Math.abs(liquido), data, pai.id] as never);
              primeiro = false;
            } else {
              const novoId = `${pai.id}-${seq}`;
              await driver.runAsync(
                `INSERT OR IGNORE INTO transactions
                   (id, kind, type, amount_cents, occurred_on, occurred_at,
                    description, category_id, source_system, status)
                 SELECT ?, kind, type, ?, ?, ?, description, category_id,
                        source_system, status
                   FROM transactions WHERE id = ?`,
                [novoId, Math.abs(liquido), data, `${data}T12:00:00.000Z`, pai.id] as never);
              for (const linha of linhas) {
                await driver.runAsync(
                  'UPDATE transactions SET parent_transaction_id = ? WHERE id = ?',
                  [novoId, linha.id] as never);
              }
            }
          }
        }
      },
    },
    // Financiamento Geraldo: SÓ os pagamentos com mais de uma linha
    // viram consolidado (juros/multa, parcela dividida e a Escritura
    // Terra Nova IV, que vinha no boleto da loteadora — Tiago,
    // 2026-12-29). O resto fica unitário. Dezembro/2026 pra trás.
    {
      version: 119,
      name: 'v119_fin_geraldo_meses_divididos_consolidados',
      sql: '',
      fn: async (driver) => {
        const nome = 'Financiamento • Geraldo Felipe Faria, PR - BR';
        const cards: Array<{ id: string; de: string; ate: string }> = [
          { id: '2022-03', de: '2022-03-01', ate: '2022-03-31' },
          { id: '2023-05', de: '2023-05-01', ate: '2023-05-31' },
          { id: '2024-10', de: '2024-10-01', ate: '2024-10-31' },
          { id: '2024-11a', de: '2024-11-01', ate: '2024-11-26' },
          { id: '2024-11b', de: '2024-11-27', ate: '2024-11-30' },
          { id: '2025-08', de: '2025-08-01', ate: '2025-08-31' },
          { id: '2025-09', de: '2025-09-01', ate: '2025-09-30' },
          { id: '2025-10', de: '2025-10-01', ate: '2025-10-31' },
          { id: '2025-12', de: '2025-12-01', ate: '2025-12-31' },
        ];
        for (const card of cards) {
          const filhos = await driver.getAllAsync<{
            id: string; description: string; occurred_on: string;
            amount_cents: number; type: string; category_id: string | null;
          }>(
            `SELECT id, description, occurred_on, amount_cents, type, category_id
               FROM transactions
              WHERE kind = 'SIMPLE' AND parent_transaction_id IS NULL
                AND occurred_on BETWEEN ? AND ?
                AND (description LIKE ? OR description LIKE 'Escritura • Terra Nova IV%')
              ORDER BY occurred_on`,
            [card.de, card.ate, `${nome}%`] as never);
          if (filhos.length < 2) continue;
          const paiId = `hist-cons-fin-geraldo-${card.id}`;
          const liquido = filhos.reduce(
            (soma, f) => soma + (f.type === 'INCOME' ? -f.amount_cents : f.amount_cents), 0);
          const data = filhos[filhos.length - 1].occurred_on;
          const ancora = filhos.find((f) => f.description.startsWith(nome));
          await driver.runAsync(
            `INSERT OR IGNORE INTO transactions
               (id, kind, type, amount_cents, occurred_on, occurred_at,
                description, category_id, source_system, status)
             VALUES (?, 'CONSOLIDATED', 'EXPENSE', ?, ?, ?, ?, ?, 'MANUAL', 'CONFIRMED')`,
            [paiId, Math.abs(liquido), data, `${data}T12:00:00.000Z`,
             nome, ancora?.category_id ?? null] as never);
          for (const filho of filhos) {
            let linha = filho.description;
            if (linha.startsWith(nome)) {
              linha = linha.slice(nome.length).trim()
                .replace(/^•\s*/, '').replace(/^\((.+)\)/, '$1');
              if (/^\d+\/\d+/.test(linha)) linha = `Parcela ${linha}`;
              if (!linha) linha = nome;
            }
            await driver.runAsync(
              'UPDATE transactions SET parent_transaction_id = ?, description = ? WHERE id = ?',
              [paiId, linha, filho.id] as never);
          }
        }
      },
    },
    // Conversão unitário→consolidado SÓ naquele mês (Tiago, 2026-12-29):
    // cabeçalho do mês + vínculo daquela parcela (group_header_id), sem
    // apontar o plano/regra inteiro — mês vizinho continua unitário.
    // Acordo parcelado dentro do card: month_group_agreements liga o
    // plano do acordo à origem; cada mês dele nasce consolidado.
    {
      version: 120,
      name: 'v120_conversao_unitario_consolidado_mes',
      sql: '',
      fn: async (driver) => {
        const cols = await driver.getAllAsync<{ name: string }>(
          'PRAGMA table_info(installments)');
        if (!cols.some((c) => c.name === 'group_header_id')) {
          await driver.execAsync(
            'ALTER TABLE installments ADD COLUMN group_header_id TEXT');
        }
        await driver.execAsync(`
          CREATE INDEX IF NOT EXISTS idx_inst_group_header
            ON installments(group_header_id);
          CREATE TABLE IF NOT EXISTS month_group_headers (
            header_id TEXT PRIMARY KEY,
            month TEXT NOT NULL,
            origin_plan_id TEXT,
            origin_rule_id TEXT,
            origin_tx_id TEXT
          );
          CREATE TABLE IF NOT EXISTS month_group_agreements (
            plan_id TEXT PRIMARY KEY,
            origin_plan_id TEXT,
            origin_rule_id TEXT,
            origin_tx_id TEXT
          );
          CREATE TABLE IF NOT EXISTS month_group_optouts (
            origin_key TEXT NOT NULL,
            month TEXT NOT NULL,
            PRIMARY KEY (origin_key, month)
          );`);
      },
    },
    // v121 (Tiago, 2026-12-31): classifica os 5 pendentes da Sendas
    // de 30/12 aprovados por ele e apaga o HTML inteiro das notas
    // guardado em app_settings (nfce_html_*) — ele achou estranho
    // guardar a página inteira; o app para de gravar (items.ts) e
    // reprocessar busca a página na SEFAZ de novo. Itens já
    // extraídos ficam intactos, nenhum número muda.
    {
      version: 121,
      name: 'v121_classifica_sendas_2026_12_30_sem_html_nota',
      sql: '',
      fn: async (driver) => {
        await classifyCatalogPending(
          driver, CATALOG_CLASSIFY_V121, 'cat121', '2026-12-31T03:00:00.000Z');
        await driver.execAsync(
          "DELETE FROM app_settings WHERE key LIKE 'nfce_html_%'");
      },
    },
    // v122 (Tiago, 2026-12-31): tabela de unidades da nota — trabalhar
    // uma vez só. Semeada do histórico real dele; sigla conhecida já
    // vem setada na classificação, exceção pergunta uma vez e entra
    // na tabela, divergente vira exceção do produto sem sobrescrever
    // o padrão. Nenhum dado apagado, produto classificado não muda.
    {
      version: 122,
      name: 'v122_tabela_unidades_nota',
      sql: '',
      fn: async (driver) => {
        await driver.execAsync(`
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
          CREATE INDEX IF NOT EXISTS idx_unit_exc_product
            ON nfce_unit_exceptions(product_id);`);
        for (const seed of NFCE_UNIT_TABLE_SEED) {
          await driver.runAsync(
            `INSERT INTO nfce_unit_conversions (unit_token, base_unit, factor, confirmed, updated_at)
             VALUES (?, ?, ?, ?, NULL)
             ON CONFLICT(unit_token) DO NOTHING`,
            [seed.token, seed.base, seed.factor, seed.confirmed] as never);
        }
      },
    },
];

/**
 * v100 — reconstrói a forma de exibição "CAFÉ • 500G" a partir de uma string
 * qualquer. Heurística: 1º termo = o que é; demais = qualificador único; o
 * token de tamanho (500G, 1L, 12X350ML) vai sozinho. Não inventa qualificador.
 */
function rebuildDisplayName(raw: string): string {
  return raw;
  // placeholder: a função real fica em src/lib/productName.ts; o nome é
  // aplicado via services/products ao salvar. Aqui só atualizamos se o nome
  // já vir com ` • ` (do form novo). Migração é defensiva.
}

/**
 * Rodada 1 de otimização (2026-12-25): ANALYZE uma vez por versão do app
 * (marcador em app_settings com versão + esquema; troca de qualquer um
 * reanalisa, e estatística ausente — ex.: backup restaurado — também).
 * Sem estatísticas o SQLite escolhia índice errado nas consultas do mês
 * (orçamento varrendo pelo kind em vez da data: 29× mais lento na
 * simulação com volume histórico; números idênticos antes/depois).
 *
 * Exceção provada na mesma simulação: idx_tx_parent fica FORA. Quase todo
 * lançamento tem parent_transaction_id NULL, então a estatística dele diz
 * "cada pai tem milhares de filhos" e o planejador abandona o índice nas
 * subconsultas de filhos do consolidado (lista do Fluxo 140× mais lenta).
 * Sem estatística dele, o caminho volta a ser o de hoje — rápido.
 *
 * Falha aqui nunca trava a abertura: estatística é só dica de caminho.
 */
async function analyzeOncePerVersion(driver: DbDriver, appVersion: string | undefined, schema: number): Promise<void> {
  try {
    const marker = `${appVersion ?? 'sem-versao'}|schema${schema}`;
    const saved = await driver.getFirstAsync<{ value: string | null }>(
      "SELECT value FROM app_settings WHERE key = 'analyze_app_version'"
    );
    const stat = await driver.getFirstAsync<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_stat1'"
    );
    if (saved?.value === marker && (stat?.n ?? 0) > 0) return;
    const indexes = await driver.getAllAsync<{ name: string }>(
      `SELECT name FROM sqlite_master
        WHERE type = 'index' AND name NOT LIKE 'sqlite_%' AND name != 'idx_tx_parent'`
    );
    for (const { name } of indexes) {
      await driver.execAsync(`ANALYZE "${name.replace(/"/g, '""')}"`);
    }
    // Defensivo: se algum dia a estatística do pai existir (backup de
    // outra origem), ela sai — é a que envenena o planejador (acima).
    await driver.execAsync("DELETE FROM sqlite_stat1 WHERE idx = 'idx_tx_parent'");
    await driver.runAsync(
      `INSERT INTO app_settings (key, value) VALUES ('analyze_app_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [marker]
    );
  } catch (e: any) {
    console.warn(`[migrations] ANALYZE pulado: ${String(e?.message ?? e)}`);
  }
}

/**
 * Aplica migrações pendentes de forma atômica. Idempotente.
 *
 * Migração que falha (e não é "já existe") PARA a sequência: as
 * posteriores não rodam e o user_version fica na última aplicada,
 * então o próximo boot tenta a que falhou de novo. Antes o laço
 * seguia, uma posterior gravava user_version maior e a falha ficava
 * enterrada para sempre. O app continua abrindo nesse caso (era o
 * comportamento) e o retorno traz `failed` com a migração pendente;
 * erro fora do padrão conhecido continua lançando, como antes.
 * `migrations` injetável só para teste da sequência.
 */
export async function runMigrations(
  driver: DbDriver,
  appVersion?: string,
  migrations: Migration[] = MIGRATIONS
): Promise<{
  applied: number[];
  current: number;
  failed?: { version: number; name: string; error: string };
}> {
  const row = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row ? Number(row.user_version) : 0;
  const applied: number[] = [];
  let lastApplied = current;
  let failed: { version: number; name: string; error: string } | undefined;
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    try {
      await driver.transactionAsync(async () => {
        if (migration.fn) await migration.fn(driver);
        else await driver.execAsync(migration.sql);
        await driver.execAsync(`PRAGMA user_version = ${migration.version}`);
      });
    } catch (e: any) {
      // v61: migração que falha por coluna/índice já existir NÃO pode travar o app (tela vermelha).
      const msg = String(e?.message ?? e);
      if (!/duplicate column|already exists|no such column/i.test(msg)) throw e;
      // v87 (BUG ALTA — drift de esquema): a transação da migração foi ROLLBACK
      // (nada foi aplicado), mas a versão era marcada MESMO ASSIM, fora da
      // transação → o app achava que a migração tinha sido aplicada e o
      // esquema ficava PARA SEMPRE incompleto. Agora:
      //  1) tenta de novo (o que faltava pode ter sido criado por outra via);
      //  2) só marca a versão se a 2ª tentativa passar;
      //  3) "duplicate/already exists" = o objeto já existe → estado desejado
      //     garantido → pode marcar;
      //  4) "no such column" = a migração NÃO foi aplicada → NÃO marca e
      //     PARA aqui: rodar as posteriores gravaria user_version maior
      //     e a falha nunca mais tentaria (enterrada). Parando, o
      //     user_version fica antes dela e o próximo boot retenta.
      console.warn(`[migrations] v${migration.version} (${migration.name}) falhou; tentando de novo: ${msg}`);
      try {
        await driver.transactionAsync(async () => {
          if (migration.fn) await migration.fn(driver);
          else await driver.execAsync(migration.sql);
          await driver.execAsync(`PRAGMA user_version = ${migration.version}`);
        });
      } catch (e2: any) {
        const msg2 = String(e2?.message ?? e2);
        if (/duplicate column|already exists/i.test(msg2)) {
          await driver.execAsync(`PRAGMA user_version = ${migration.version}`);
        } else {
          console.warn(
            `[migrations] v${migration.version} (${migration.name}) segue PENDENTE (não foi aplicada); ` +
            `migrações posteriores NÃO rodam e o user_version fica em ${lastApplied}: ${msg2}`
          );
          failed = { version: migration.version, name: migration.name, error: msg2 };
          break;
        }
      }
    }
    applied.push(migration.version);
    lastApplied = migration.version;
  }
  await analyzeOncePerVersion(driver, appVersion, lastApplied);
  return { applied, current: lastApplied, ...(failed ? { failed } : {}) };
}
