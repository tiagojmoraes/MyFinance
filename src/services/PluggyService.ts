/**
 * PluggyService (v105) — Open Finance gratuito para 1 usuário (Meu Pluggy).
 *
 * Caminho documentado (guia oficial de uso pessoal da Pluggy):
 *   1. O usuário conecta os bancos no Meu Pluggy (meu.pluggy.ai) — fora do app.
 *   2. No Dashboard ele ativa o conector MeuPluggy e, na Demo, conecta o
 *      MeuPluggy — cada banco vira um item (itemId copiado para o app).
 *   3. O CLIENT_SECRET mora SÓ no Worker (pluggy-proxy/); o app nunca o vê.
 *      O Worker troca as credenciais por uma apiKey (2h) e emite connect
 *      tokens (30 min). O app chama https://api.pluggy.ai direto com a apiKey
 *      (padrão do Quick Start da Pluggy).
 *
 * Limites do caminho gratuito: até 5 conexões, sem SLA; o Meu Pluggy
 * atualiza cada banco 1× por dia e os itens não aceitam refresh manual
 * pela API. A autorização dura 1 ano.
 *
 * O que fica no aparelho: URL do proxy, chave do proxy e itemIds — tudo no
 * SecureStore (nunca no banco do app nem em código). Nenhum segredo da
 * Pluggy aparece aqui.
 */

type SecureStoreLike = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

let memStore: SecureStoreLike | null = null;

function secureStore(): SecureStoreLike {
  if (memStore) return memStore;
  try {
    // require dinâmico: o núcleo de domínio fica livre de dependências Expo
    // nos testes (mesmo padrão do bootstrap em src/services/index.ts).
    memStore = require('expo-secure-store') as SecureStoreLike;
  } catch {
    const mem = new Map<string, string>();
    memStore = {
      getItemAsync: async (k: string) => mem.get(k) ?? null,
      setItemAsync: async (k: string, v: string) => {
        mem.set(k, v);
      },
      deleteItemAsync: async (k: string) => {
        mem.delete(k);
      },
    };
  }
  return memStore;
}

export interface PluggyConfig {
  proxyUrl: string;
  proxyKey: string;
  itemIds: string[];
}

/** Conta da Pluggy (GET /accounts?itemId=). `type` vem como texto — só
 *  CHECKING, SAVINGS e CREDIT têm destino no MyFinance. */
export interface PluggyAccount {
  id: string;
  itemId: string;
  name: string;
  type: string;
  number: string | null;
  balance: number | null;
  currencyCode: string | null;
}

export interface PluggyCreditCardMetadata {
  totalAmount?: number;
  totalInstallments?: number;
  installmentNumber?: number;
  purchaseDate?: string;
  cardNumber?: string;
  billId?: string;
  billForecastDate?: string;
  paymentType?: string;
}

/** Transação da Pluggy (GET /v2/transactions). `amount` é o valor em reais;
 *  o sentido (saiu/entrou) é o campo `type` — DEBIT = saiu, CREDIT = entrou.
 *  `date` é a data da transação (ISO). */
export interface PluggyTransaction {
  id: string;
  accountId: string;
  date: string;
  description: string;
  amount: number;
  type: 'DEBIT' | 'CREDIT';
  status: string | null;
  category: string | null;
  creditCardMetadata?: PluggyCreditCardMetadata;
}

/** Fatura do cartão (GET /bills). Só os campos usados pelo app são tipados;
 *  o resto passa como está. */
export interface PluggyBill {
  id: string;
  accountId: string;
  dueDate: string | null;
  closeDate: string | null;
  totalAmount: number | null;
  [key: string]: unknown;
}

export type PluggyAccountLink = { kind: 'account' | 'card'; localId: string; label: string };

const KEY_PROXY_URL = 'pluggy.proxyUrl';
const KEY_PROXY_KEY = 'pluggy.proxyKey';
const KEY_ITEM_IDS = 'pluggy.itemIds';
const KEY_ACCOUNT_LINKS = 'pluggy.accountLinks';
const KEY_LAST_SYNC_AT = 'pluggy.lastSyncAt';

const PLUGGY_API = 'https://api.pluggy.ai';

export function pluggyTxToCents(amount: number): number {
  return Math.round(Math.abs(amount) * 100);
}

/** '2020-10-14T00:00:00.000Z' -> '2020-10-14'. */
export function pluggyDateToYmd(iso: string): string {
  return iso.slice(0, 10);
}

/** Tipo da conta da Pluggy -> destino no MyFinance (null = sem destino). */
export function mapPluggyAccountType(type: string): 'CHECKING' | 'SAVINGS' | 'CREDIT' | null {
  if (type === 'CHECKING') return 'CHECKING';
  if (type === 'SAVINGS') return 'SAVINGS';
  if (type === 'CREDIT') return 'CREDIT';
  return null;
}

export class PluggyService {
  private apiKey: string | null = null;
  private apiKeyExpiresAt = 0;

  // --- configuração (SecureStore) ---

  async getConfig(): Promise<PluggyConfig> {
    const store = secureStore();
    const [proxyUrl, proxyKey, itemIdsRaw] = await Promise.all([
      store.getItemAsync(KEY_PROXY_URL),
      store.getItemAsync(KEY_PROXY_KEY),
      store.getItemAsync(KEY_ITEM_IDS),
    ]);
    let itemIds: string[] = [];
    try {
      itemIds = itemIdsRaw ? (JSON.parse(itemIdsRaw) as string[]) : [];
    } catch {
      itemIds = [];
    }
    return { proxyUrl: proxyUrl ?? '', proxyKey: proxyKey ?? '', itemIds };
  }

  async saveConfig(cfg: PluggyConfig): Promise<void> {
    const store = secureStore();
    await Promise.all([
      store.setItemAsync(KEY_PROXY_URL, cfg.proxyUrl.trim()),
      store.setItemAsync(KEY_PROXY_KEY, cfg.proxyKey),
      store.setItemAsync(KEY_ITEM_IDS, JSON.stringify(cfg.itemIds.map((s) => s.trim()).filter(Boolean))),
    ]);
    this.apiKey = null;
    this.apiKeyExpiresAt = 0;
  }

  async getAccountLinks(): Promise<Record<string, PluggyAccountLink>> {
    const raw = await secureStore().getItemAsync(KEY_ACCOUNT_LINKS);
    if (!raw) return {};
    try {
      return JSON.parse(raw) as Record<string, PluggyAccountLink>;
    } catch {
      return {};
    }
  }

  async saveAccountLinks(links: Record<string, PluggyAccountLink>): Promise<void> {
    await secureStore().setItemAsync(KEY_ACCOUNT_LINKS, JSON.stringify(links));
  }

  async getLastSyncAt(): Promise<string | null> {
    return secureStore().getItemAsync(KEY_LAST_SYNC_AT);
  }

  async setLastSyncAt(iso: string): Promise<void> {
    await secureStore().setItemAsync(KEY_LAST_SYNC_AT, iso);
  }

  // --- rede (via proxy para o segredo; direto na Pluggy com a apiKey) ---

  private async proxyPost(path: string, body: unknown): Promise<Record<string, unknown>> {
    const cfg = await this.getConfig();
    if (!cfg.proxyUrl) throw new Error('Configure a URL do proxy em Ajustes → Bancos');
    if (!cfg.proxyKey) throw new Error('Configure a chave do proxy em Ajustes → Bancos');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(`${cfg.proxyUrl.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Pluggy-Proxy-Key': cfg.proxyKey },
        body: JSON.stringify(body ?? {}),
        signal: ctrl.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401) throw new Error('Chave do proxy inválida — confira em Ajustes → Bancos');
      if (!res.ok) throw new Error(`Proxy respondeu ${res.status} — confira a URL em Ajustes → Bancos`);
      return data;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('O proxy não respondeu em 30s — confira a URL e a internet');
      }
      if (err instanceof Error && err.message.startsWith('Chave do proxy')) throw err;
      if (err instanceof Error && err.message.startsWith('Proxy respondeu')) throw err;
      throw new Error('Sem conexão com o proxy — confira a URL e a internet');
    } finally {
      clearTimeout(timer);
    }
  }

  /** apiKey de 2h, guardada só em memória (nunca persistida). */
  async getApiKey(): Promise<string> {
    if (this.apiKey && Date.now() < this.apiKeyExpiresAt) return this.apiKey;
    const data = await this.proxyPost('/auth', {});
    const apiKey = data.apiKey;
    if (typeof apiKey !== 'string' || !apiKey) throw new Error('O proxy não devolveu a chave da Pluggy');
    this.apiKey = apiKey;
    this.apiKeyExpiresAt = Date.now() + 110 * 60 * 1000; // 2h menos margem
    return apiKey;
  }

  /** Token de 30 min para o widget Connect (uso futuro / Demo no painel). */
  async getConnectToken(): Promise<string> {
    const data = await this.proxyPost('/connect-token', { options: { clientUserId: 'myfinance-1' } });
    const token = data.accessToken;
    if (typeof token !== 'string' || !token) throw new Error('O proxy não devolveu o token de conexão');
    return token;
  }

  private async pluggyGet(path: string): Promise<Record<string, unknown>> {
    const apiKey = await this.getApiKey();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(`${PLUGGY_API}${path}`, {
        headers: { 'X-API-KEY': apiKey },
        signal: ctrl.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401) {
        this.apiKey = null;
        throw new Error('A Pluggy recusou a chave — confira as credenciais no Worker');
      }
      if (!res.ok) throw new Error(`A Pluggy respondeu ${res.status}`);
      return data;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('A Pluggy não respondeu em 30s — tente de novo');
      }
      if (err instanceof Error && err.message.startsWith('A Pluggy')) throw err;
      throw new Error('Sem conexão com a Pluggy — confira a internet');
    } finally {
      clearTimeout(timer);
    }
  }

  // --- dados ---

  async listAccounts(itemId: string): Promise<PluggyAccount[]> {
    const data = await this.pluggyGet(`/accounts?itemId=${encodeURIComponent(itemId)}`);
    const results = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
    return results.map((a) => ({
      id: String(a.id ?? ''),
      itemId,
      name: String(a.name ?? 'Conta'),
      type: String(a.type ?? ''),
      number: (a.number as string | null) ?? null,
      balance: typeof a.balance === 'number' ? a.balance : null,
      currencyCode: (a.currencyCode as string | null) ?? null,
    }));
  }

  async listAllAccounts(): Promise<PluggyAccount[]> {
    const cfg = await this.getConfig();
    if (!cfg.itemIds.length) throw new Error('Nenhum banco conectado — cole os itemIds em Ajustes → Bancos');
    const all: PluggyAccount[] = [];
    for (const itemId of cfg.itemIds) {
      const accs = await this.listAccounts(itemId);
      all.push(...accs);
    }
    return all;
  }

  /** Uma página de transações (paginação por cursor — GET /v2/transactions).
   *  `next` é a query pronta da página anterior; devolva-a como veio. */
  async listTransactionsPage(
    accountId: string,
    opts: { dateFrom?: string; dateTo?: string; after?: string } = {}
  ): Promise<{ results: PluggyTransaction[]; next: string | null }> {
    const params = new URLSearchParams({ accountId });
    if (opts.dateFrom) params.set('dateFrom', opts.dateFrom);
    if (opts.dateTo) params.set('dateTo', opts.dateTo);
    let path = `/v2/transactions?${params.toString()}`;
    if (opts.after) path = `/v2/transactions?after=${encodeURIComponent(opts.after)}`;
    const data = await this.pluggyGet(path);
    const results = ((data.results as Array<Record<string, unknown>> | undefined) ?? []).map((t) => ({
      id: String(t.id ?? ''),
      accountId: String(t.accountId ?? accountId),
      date: String(t.date ?? ''),
      description: String(t.description ?? ''),
      amount: typeof t.amount === 'number' ? t.amount : 0,
      type: t.type === 'CREDIT' ? ('CREDIT' as const) : ('DEBIT' as const),
      status: (t.status as string | null) ?? null,
      category: (t.category as string | null) ?? null,
      creditCardMetadata: (t.creditCardMetadata as PluggyCreditCardMetadata | undefined) ?? undefined,
    }));
    const next = typeof data.next === 'string' ? data.next : null;
    return { results, next };
  }

  /** Todas as transações do período, seguindo o cursor (teto de 50 páginas). */
  async fetchAllTransactions(
    accountId: string,
    opts: { dateFrom?: string; dateTo?: string } = {}
  ): Promise<PluggyTransaction[]> {
    const all: PluggyTransaction[] = [];
    let after: string | undefined;
    for (let page = 0; page < 50; page++) {
      const { results, next } = await this.listTransactionsPage(accountId, { ...opts, after });
      all.push(...results);
      if (!next) break;
      // `next` vem como query pronta ("?after=...&...") — extrai só o after.
      const m = /[?&]after=([^&]+)/.exec(next);
      after = m ? decodeURIComponent(m[1]) : undefined;
      if (!after) break;
    }
    return all;
  }

  /** Faturas do cartão (GET /bills?accountId=). */
  async listBills(accountId: string): Promise<PluggyBill[]> {
    const data = await this.pluggyGet(`/bills?accountId=${encodeURIComponent(accountId)}`);
    const results = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
    return results.map((b) => ({
      id: String(b.id ?? ''),
      accountId: String(b.accountId ?? accountId),
      dueDate: (b.dueDate as string | null) ?? null,
      closeDate: (b.closeDate as string | null) ?? null,
      totalAmount: typeof b.totalAmount === 'number' ? b.totalAmount : null,
      ...b,
    }));
  }

  /** Validação rápida: autentica e lista as contas de todos os itens. */
  async testConnection(): Promise<PluggyAccount[]> {
    return this.listAllAccounts();
  }
}
