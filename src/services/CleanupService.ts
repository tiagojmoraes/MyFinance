/**
 * Limpeza da base (v201.1, TEMPORÁRIO — botão em Ajustes → Dados).
 *
 * Manutenção pontual autorizada pelo usuário depois de auditar o banco de
 * produção dele. Só remove lixo comprovado, sem tocar em dado real:
 *  1. HTML cru das NFC-e guardado em app_settings (nfce_html_*) — era só
 *     para diagnóstico (getCapturedHtml); nada funcional lê.
 *  2. financial_moves VOIDED — todos os cálculos já filtram status != VOIDED.
 *  3. Reparo de nfce_items: product_id vazio com vínculo por alias existente
 *     é preenchido; ean_extracted que não é código de barras de verdade
 *     (dígito verificador inválido) é limpo.
 *  4. Descartados da sincronização com mais de 60 dias (a janela de busca é
 *     de 30 dias; os velhos nunca voltam).
 *  5. Mensagens descartadas com mais de 30 dias (as recentes ficam: o
 *     dedupe precisa delas para a notificação não entrar de novo).
 *  6. Categorias sem uso nenhum: sem lançamento, produto, regra, orçamento,
 *     loja vinculada nem subcategoria.
 *
 * Idempotente: rodar de novo encontra 0. A tela faz backup automático antes
 * de chamar run(). Remover este serviço junto com o botão depois do uso.
 */

import type { DbDriver } from '../db/types';
import { isValidEan } from '../parsers/nfce';

export interface CleanupReport {
  htmlNotas: number;
  htmlBytes: number;
  movimentosAnulados: number;
  itensReparados: number;
  eanLimpos: number;
  descartadosSync: number;
  mensagensDescartadas: number;
  categorias: string[];
  total: number;
}

const SQL_CATEGORIAS_SEM_USO = `
  SELECT c.id, c.name FROM categories c
  WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE t.category_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM products_catalog p WHERE p.category_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM recurrence_rules r WHERE r.category_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM budgets b WHERE b.category_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM nfce_store_categories s WHERE s.category_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM categories f WHERE f.parent_id = c.id)
  ORDER BY c.name`;

const SQL_ITENS_REPARAVEIS = `
  SELECT COUNT(*) AS n FROM nfce_items i
  JOIN nfce_documents d ON d.access_key = i.access_key
  JOIN product_aliases a
    ON a.cnpj = d.cnpj AND a.store_product_code = i.store_product_code
  WHERE i.product_id IS NULL AND i.store_product_code IS NOT NULL`;

export class CleanupService {
  constructor(private db: DbDriver) {}

  private async count(sql: string, params: (string | number)[] = []): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>(sql, params);
    return row?.n ?? 0;
  }

  private async eanInvalidos(): Promise<{ id: string }[]> {
    const rows = await this.db.getAllAsync<{ id: string; ean_extracted: string }>(
      'SELECT id, ean_extracted FROM nfce_items WHERE ean_extracted IS NOT NULL'
    );
    return rows.filter((r) => !isValidEan(r.ean_extracted));
  }

  /** Contagens do que a limpeza faria agora, sem mexer em nada. */
  async preview(): Promise<CleanupReport> {
    const html = await this.db.getFirstAsync<{ n: number; bytes: number }>(
      "SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(value)), 0) AS bytes FROM app_settings WHERE key LIKE 'nfce_html_%'"
    );
    const categorias = await this.db.getAllAsync<{ id: string; name: string }>(SQL_CATEGORIAS_SEM_USO);
    const report: CleanupReport = {
      htmlNotas: html?.n ?? 0,
      htmlBytes: html?.bytes ?? 0,
      movimentosAnulados: await this.count(
        "SELECT COUNT(*) AS n FROM financial_moves WHERE status = 'VOIDED'"
      ),
      itensReparados: await this.count(SQL_ITENS_REPARAVEIS),
      eanLimpos: (await this.eanInvalidos()).length,
      descartadosSync: await this.count(
        "SELECT COUNT(*) AS n FROM pluggy_dismissed WHERE julianday(dismissed_at) < julianday('now', '-60 days')"
      ),
      mensagensDescartadas: await this.count(
        "SELECT COUNT(*) AS n FROM bank_messages WHERE status = 'DESCARTADA' AND julianday(received_at) < julianday('now', '-30 days')"
      ),
      categorias: categorias.map((c) => c.name),
      total: 0,
    };
    report.total =
      report.htmlNotas +
      report.movimentosAnulados +
      report.itensReparados +
      report.eanLimpos +
      report.descartadosSync +
      report.mensagensDescartadas +
      report.categorias.length;
    return report;
  }

  /** Executa a limpeza numa transação só e devolve o que foi feito. */
  async run(): Promise<CleanupReport> {
    const antes = await this.preview();
    const invalidos = await this.eanInvalidos();
    const categorias = await this.db.getAllAsync<{ id: string; name: string }>(SQL_CATEGORIAS_SEM_USO);

    const feito: CleanupReport = { ...antes, categorias: [] };
    await this.db.transactionAsync(async () => {
      feito.htmlNotas = (
        await this.db.runAsync("DELETE FROM app_settings WHERE key LIKE 'nfce_html_%'")
      ).changes;
      feito.movimentosAnulados = (
        await this.db.runAsync("DELETE FROM financial_moves WHERE status = 'VOIDED'")
      ).changes;
      feito.itensReparados = (
        await this.db.runAsync(`
          UPDATE nfce_items
          SET product_id = (
            SELECT a.product_id
            FROM nfce_documents d
            JOIN product_aliases a
              ON a.cnpj = d.cnpj AND a.store_product_code = nfce_items.store_product_code
            WHERE d.access_key = nfce_items.access_key
          )
          WHERE product_id IS NULL AND store_product_code IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM nfce_documents d
              JOIN product_aliases a
                ON a.cnpj = d.cnpj AND a.store_product_code = nfce_items.store_product_code
              WHERE d.access_key = nfce_items.access_key
            )`)
      ).changes;
      feito.eanLimpos = 0;
      for (const item of invalidos) {
        feito.eanLimpos += (
          await this.db.runAsync('UPDATE nfce_items SET ean_extracted = NULL WHERE id = ?', [item.id])
        ).changes;
      }
      feito.descartadosSync = (
        await this.db.runAsync(
          "DELETE FROM pluggy_dismissed WHERE julianday(dismissed_at) < julianday('now', '-60 days')"
        )
      ).changes;
      feito.mensagensDescartadas = (
        await this.db.runAsync(
          "DELETE FROM bank_messages WHERE status = 'DESCARTADA' AND julianday(received_at) < julianday('now', '-30 days')"
        )
      ).changes;
      for (const categoria of categorias) {
        const r = await this.db.runAsync('DELETE FROM categories WHERE id = ?', [categoria.id]);
        if (r.changes > 0) feito.categorias.push(categoria.name);
      }
    });
    feito.total =
      feito.htmlNotas +
      feito.movimentosAnulados +
      feito.itensReparados +
      feito.eanLimpos +
      feito.descartadosSync +
      feito.mensagensDescartadas +
      feito.categorias.length;
    return feito;
  }
}

/** Texto da prévia/resultado em linguagem de usuário, uma linha por item. */
export function cleanupReportText(r: CleanupReport): string {
  const linhas: string[] = [];
  if (r.htmlNotas > 0)
    linhas.push(`• Páginas das notas guardadas: ${r.htmlNotas} (${Math.round(r.htmlBytes / 1024)} KB)`);
  if (r.movimentosAnulados > 0)
    linhas.push(`• Movimentos anulados: ${r.movimentosAnulados}`);
  if (r.itensReparados > 0)
    linhas.push(`• Itens de nota reparados: ${r.itensReparados}`);
  if (r.eanLimpos > 0)
    linhas.push(`• Códigos de barras errados limpos: ${r.eanLimpos}`);
  if (r.descartadosSync > 0)
    linhas.push(`• Descartados antigos da sincronização: ${r.descartadosSync}`);
  if (r.mensagensDescartadas > 0)
    linhas.push(`• Mensagens descartadas antigas: ${r.mensagensDescartadas}`);
  if (r.categorias.length > 0)
    linhas.push(`• Categorias nunca usadas: ${r.categorias.join(', ')}`);
  return linhas.join('\n');
}
