/**
 * SettingsService (v9) — preferências do usuário.
 * v191: a LEITURA sai do SQLite e vai para o MMKV (leitura síncrona, sem
 * consulta ao banco a cada troca de mês) — exceção à regra geral de "tudo
 * no SQLite": as preferências continuam SÓ no aparelho, só mudam de cofre,
 * para um mais rápido. A ESCRITA continua espelhada no SQLite
 * (write-through): o backup copia o banco inteiro (as preferências seguem
 * no backup) e os gatilhos do livro-razão sobre `app_settings` continuam
 * disparando. Os testes continuam no SQLite (SqliteSettingsStore).
 * Chaves conhecidas:
 *   - fluxo_saldo_por_dia ('0'|'1'): exibe o saldo acumulado do dia em cada
 *     agrupamento de datas na tela Fluxo (Ajustes > Preferências).
 */

import type { DbDriver } from '../db/types';

/** Armazenamento de preferências (chave → string). */
export interface SettingsStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

/** Implementação SQLite (a original, v9) — usada pelos testes. */
export class SqliteSettingsStore implements SettingsStore {
  constructor(private db: DbDriver) {}

  async get(key: string): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ value: string | null }>(
      'SELECT value FROM app_settings WHERE key = ?',
      [key]
    );
    return row?.value ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value]
    );
  }
}

/**
 * v191: implementação MMKV — leitura síncrona no aparelho, sem consulta.
 * O import é dinâmico (mesmo padrão de src/db/index.ts) para não puxar o
 * módulo nativo para dentro dos testes Node.
 */
export class MmkvSettingsStore implements SettingsStore {
  private instance: import('react-native-mmkv').MMKV | null = null;

  private store(): import('react-native-mmkv').MMKV {
    if (!this.instance) {
      const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
      this.instance = createMMKV({ id: 'myfinance-settings' });
    }
    return this.instance;
  }

  async get(key: string): Promise<string | null> {
    return this.store().getString(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    this.store().set(key, value);
  }
}

export class SettingsService {
  /**
   * @param store onde as preferências são lidas/gravadas.
   * @param mirrorDb quando presente, cada escrita é espelhada no SQLite
   * (backup + gatilhos do livro-razão); sem ele, o store é a única fonte.
   */
  constructor(
    private store: SettingsStore,
    private mirrorDb?: DbDriver
  ) {}

  async get(key: string): Promise<string | null> {
    return this.store.get(key);
  }

  async getBool(key: string, fallback = false): Promise<boolean> {
    const raw = await this.get(key);
    if (raw == null) return fallback;
    return raw === '1';
  }

  async set(key: string, value: string): Promise<void> {
    await this.store.set(key, value);
    if (this.mirrorDb) {
      await this.mirrorDb
        .runAsync(
          `INSERT INTO app_settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [key, value]
        )
        .catch((err) => {
          console.warn('[SettingsService] espelho no SQLite falhou (segue):', err);
        });
    }
  }

  async setBool(key: string, value: boolean): Promise<void> {
    await this.set(key, value ? '1' : '0');
  }
}

/** Chaves centralizadas (mapa único — mesma convenção dos ícones). */
export const SETTING_KEYS = {
  fluxoSaldoPorDia: 'fluxo_saldo_por_dia',
  /** v33: provedor do serviço de leitura de NFC-e ('none' | 'scrapingbee' | 'scraperapi'). */
  nfceReaderProvider: 'nfce_reader_provider',
  /** v33: chave da API do serviço de leitura — fica SOMENTE no aparelho do usuário. */
  nfceReaderApiKey: 'nfce_reader_apikey',
  /** v40: histórico das últimas entradas NFC-e (JSON array) — fim da digitação. */
  nfceRecentInputs: 'nfce_recent_inputs',
  /** v42: flag ORÇAMENTOS — liga a ação "Orçamento" na tela inicial e o card no Fluxo. */
  budgetsAtivado: 'orcamentos_ativado',
  /** v42: flag POUPANÇA — liga a ação "Poupança" na tela inicial e o card no Fluxo. */
  poupancaAtivado: 'poupanca_ativado',
  /** v68: atalho NFC-e na tela inicial (Ações rápidas) — ligado por padrão. */
  nfceNaHome: 'nfce_na_home',
  /** v68: atalho OFX na tela inicial (Ações rápidas) — ligado por padrão. */
  ofxNaHome: 'ofx_na_home',
  /** v68: atalho Despensa na tela inicial (Ações rápidas) — ligado por padrão. */
  despensaNaHome: 'despensa_na_home',
  relatoriosNaHome: 'relatorios_na_home',
  /** v69: atalho Mensagens bancárias na tela inicial (Ações rápidas). */
  mensagensNaHome: 'mensagens_na_home',
  /** Ordem dos atalhos da tela inicial (OFX · Despensa · Mensagens), definida
   *  pelo usuário arrastando — CSV com os ids, ex.: 'mensagens,ofx,despensa'. */
  atalhosOrdem: 'atalhos_ordem',
  /** v158: atalho "Sincronizar banco" na tela inicial (Ações rápidas) — ligado por padrão. */
  sincronizarBancoNaHome: 'sincronizar_banco_na_home',
  /** v201.1: bloqueio por digital na abertura do app (ligado por padrão). */
  biometricLock: 'biometric_lock',
  /** v69: atalho Programação de Compra na tela inicial (Ações rápidas). */
  wishlistNaHome: 'wishlist_na_home',
  /** v72: carrinho da LISTA DE COMPRA da Despensa (JSON array de product_id). */
  despensaListaCompra: 'despensa_lista_compra',
  /** v68: a dica de deslizar a 1ª linha do Fluxo já foi exibida (mostra 1× por mês, v131). */
  fluxoSwipeDicaVista: 'fluxo_swipe_dica_vista',
  /** v131: mês (AAAA-MM) da última exibição da dica de deslizar — a dica
   *  reaparece no mês seguinte, não só 1× por instalação. */
  fluxoSwipeDicaVistaEm: 'fluxo_swipe_dica_vista_em',
  // v88: a preferência "Começar do zero a cada abertura" (zerar_ao_abrir) foi
  // REMOVIDA — os dados nunca são apagados sozinhos ao abrir o app.
} as const;

/**
 * v191: sincroniza as preferências do SQLite para o MMKV — uma consulta por
 * abertura do app, antes da UI (primeira abertura após a atualização e após
 * restaurar backup). Só as chaves de preferência (SETTING_KEYS): as chaves
 * do livro-razão (ledger_*) e o HTML da NF-e (nfce_html_*) ficam só no SQLite.
 */
export async function syncSettingsFromSqlite(db: DbDriver, store: SettingsStore): Promise<void> {
  const keys = Object.values(SETTING_KEYS);
  if (keys.length === 0) return;
  const placeholders = keys.map(() => '?').join(', ');
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    `SELECT key, value FROM app_settings WHERE key IN (${placeholders})`,
    keys
  );
  for (const row of rows) {
    await store.set(row.key, row.value);
  }
}
