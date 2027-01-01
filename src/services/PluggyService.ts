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

import type { DbDriver } from '../db/types';
import { TransactionRepo, InstallmentRepo } from '../repos/finance';
import type { TransactionService } from './TransactionService';
import type { InstallmentService } from './InstallmentService';
import { matchBankLine, matchCardInstallment, type ExistingTx } from '../lib/bankMatch';
import { buildGroupMonths, groupStatusItems, openGroupMonthTotals, paidGroupMonthTotals, type FlowTx, type PaidGroupMonthTotal } from '../lib/flowModel';
import { normalizeText } from '../lib/text';
import { addDays, daysBetween, noonUtcIsoOf, nowIso, spDateOfIso, todaySP } from '../lib/dates';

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

/** Conta da Pluggy (GET /accounts?itemId=). `type` vem como texto — CHECKING,
 *  SAVINGS, CREDIT e BANK (conta genérica: corrente ou poupança) têm destino
 *  no MyFinance. */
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

export type PluggyAccountLink = {
  kind: 'account' | 'card' | 'investment' | 'declined';
  localId: string;
  label: string;
  /** v168 — último saldo buscado na Pluggy do investimento vinculado:
   *  saldo líquido, investido e lucro, em centavos, e quando foi
   *  buscado (ISO). A poupança vinculada mostra esse saldo em vez do
   *  saldo dos lançamentos. Conta/cartão também guardam o saldo
   *  (2026-12-31, vídeo do Tiago: detalhe do Já vinculadas mostrava
   *  valor só no investimento) — investido/lucro seguem só do
   *  investimento. */
  balanceCents?: number | null;
  investedCents?: number | null;
  profitCents?: number | null;
  balanceUpdatedAt?: string | null;
};

/** Saldo guardado do investimento vinculado a uma conta local (v168). */
export interface PluggyInvestmentBalance {
  balanceCents: number | null;
  investedCents: number | null;
  profitCents: number | null;
  updatedAt: string | null;
}

/** Foto do saldo de um investimento da Pluggy, em centavos (v168). */
function investmentSnapshot(inv: PluggyInvestment) {
  return {
    balanceCents: inv.balance != null ? Math.round(inv.balance * 100) : null,
    investedCents: inv.amountOriginal != null ? Math.round(inv.amountOriginal * 100) : null,
    profitCents: inv.amountProfit != null ? Math.round(inv.amountProfit * 100) : null,
    balanceUpdatedAt: nowIso(),
  };
}

/** Foto do saldo de uma conta/cartão da Pluggy, em centavos
 *  (2026-12-31): mesmo retrato do investimento, sem investido/lucro. */
function accountSnapshot(acc: PluggyAccount) {
  return {
    balanceCents: acc.balance != null ? Math.round(acc.balance * 100) : null,
    balanceUpdatedAt: nowIso(),
  };
}

/** Investimento da Pluggy (GET /investments?itemId=). `balance` é o saldo
 *  líquido atual; `amountOriginal` o valor investido; `amountProfit` o lucro
 *  até hoje. Não tem lançamentos como conta/cartão — só saldo. */
export interface PluggyInvestment {
  id: string;
  itemId: string;
  name: string;
  type: string;
  subtype: string | null;
  balance: number | null;
  amountOriginal: number | null;
  amountProfit: number | null;
  status: string | null;
}

/** Conta/investimento encontrado na sincronização, guardado no aparelho
 *  (2026-12-31): a aba Contas do Conciliar pinta as sem decisão na hora,
 *  sem esperar a rede — antes só os ids ficavam guardados e o nome/tipo
 *  só chegava com o syncAll, segurando a tela no "Buscando…". */
export type PluggyFoundAccount =
  | { kind: 'account'; acc: PluggyAccount }
  | { kind: 'investment'; inv: PluggyInvestment };

/** Origem gravada para lançamentos da Pluggy (v110): o CHECK do banco não
 *  aceita 'PLUGGY' (src/db/schema.ts), então grava extrato bancário_BANK/extrato bancário_CARD com a
 *  marca da Pluggy na referência — a idempotência continua valendo. */
export function pluggySourceFor(kind: 'account' | 'card' | 'investment'): 'OFX_BANK' | 'OFX_CARD' {
  return kind === 'card' ? 'OFX_CARD' : 'OFX_BANK';
}

export function pluggyRef(txId: string): string {
  return `PLUGGY:${txId}`;
}

const KEY_PROXY_URL = 'pluggy.proxyUrl';
const KEY_PROXY_KEY = 'pluggy.proxyKey';
const KEY_ITEM_IDS = 'pluggy.itemIds';
const KEY_ACCOUNT_LINKS = 'pluggy.accountLinks';
const KEY_LAST_SYNC_AT = 'pluggy.lastSyncAt';
const KEY_FOUND_IDS = 'pluggy.foundIds';
const KEY_FOUND_ACCOUNTS = 'pluggy.foundAccounts';

const PLUGGY_API = 'https://api.pluggy.ai';

export function pluggyTxToCents(amount: number): number {
  return Math.round(Math.abs(amount) * 100);
}

/** '2020-10-14T00:00:00.000Z' -> '2020-10-14' — data no fuso de São
 *  Paulo. A Pluggy manda a data de lançamento em UTC e a própria doc
 *  manda converter para GMT-3; cortar o texto direto jogava a transação
 *  depois das 21h no dia seguinte (ex.: Pix de 05/12 às 23:17 aparecia
 *  dia 06/12). v152. */
export function pluggyDateToYmd(iso: string): string {
  return spDateOfIso(iso);
}

/** Regra da madrugada do cartão (aprovada por Tiago, fechada em
 *  2026-12-27 com o corte nas 08:00, conferida lançamento a
 *  lançamento no retorno cru e no print do banco): só COMPRA à vista
 *  no cartão volta um dia — entregue antes das 06:00 de São Paulo,
 *  qualquer loja (TikTok Shop 22/12 às 04:06, compra de 21/12);
 *  entregue entre 06:00 e 07:59, só loja online conhecida
 *  (TikTok 20/12 às 07:57, compra de 19/12; Shopee 17/12 às 07:21,
 *  compra de 16/12). Compra física de manhã é do dia mesmo (Tiba
 *  20/12 às 07:46). Das 08:00 em diante fica o dia entregue.
 *  Estorno, pagamento de fatura e parcela nunca voltam: estorno e
 *  pagamento são acontecimentos próprios, parcela tem data de ciclo
 *  da fatura. Conta corrente não passa por aqui. */
const ONLINE_STORE_RE =
  /TIKTOK|SHOPEE|MERCADO ?LIVRE|AMAZON|ALIEXPRESS|SHEIN|TEMU|MAGALU|MAGAZINE LUIZA|AMERICANAS|NETSHOES|KABUM/;

export function pluggyCardDateToYmd(iso: string, description = '', type?: string): string {
  // Só compra (débito) volta dia. Crédito — estorno ou pagamento de
  // fatura — fica no dia entregue (regra fechada em 2026-12-27).
  if (type !== 'DEBIT') return spDateOfIso(iso);
  const ymd = spDateOfIso(iso);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return ymd;
  let hour: number;
  try {
    hour = parseInt(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        hourCycle: 'h23',
      }).format(d),
      10
    );
  } catch {
    hour = new Date(d.getTime() - 3 * 3600 * 1000).getUTCHours();
  }
  const online = ONLINE_STORE_RE.test(description.toUpperCase());
  return hour < 6 || (hour < 8 && online) ? addDays(ymd, -1) : ymd;
}

/** v174 — 'YYYY-MM' -> 'dez/2026' (rótulo curto do mês no motivo do
 *  casamento com o total do grupo). */
export function monthShortSlash(ym: string): string {
  const [y, m] = ym.split('-').map((x) => parseInt(x, 10));
  const mon = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, 1)))
    .replace('.', '');
  return `${mon}/${y}`;
}

/** Tipo da conta da Pluggy -> destino no MyFinance (null = sem destino). */
export function mapPluggyAccountType(type: string): 'CHECKING' | 'SAVINGS' | 'CREDIT' | 'ACCOUNT' | null {
  if (type === 'CHECKING') return 'CHECKING';
  if (type === 'SAVINGS') return 'SAVINGS';
  if (type === 'CREDIT') return 'CREDIT';
  if (type === 'BANK') return 'ACCOUNT';
  return null;
}

/** TTL da sincronização: reabrir o app dentro de 5 min não refaz rede. */
const SYNC_TTL_MS = 5 * 60 * 1000;
const KEY_LAST_REVIEW = 'pluggy_last_review';
const KEY_LAST_SYNC_ALL = 'pluggy_last_sync_all';

export class PluggyService {
  private apiKey: string | null = null;
  private apiKeyExpiresAt = 0;
  private apiKeyInFlight: Promise<string> | null = null;
  private apiKeyGeneration = 0;
  private syncAllTail: Promise<void> | null = null;
  /** Última revisão buscada: a tela Revisão pinta esta lista na hora e
   *  atualiza por trás, em vez de "Buscando…" esperando a rede
   *  (2026-12-21). Persiste em app_settings: nem a abertura a frio
   *  depende da rede para pintar. `lastReviewAt/Key` dão o TTL: abrir a
   *  Revisão logo depois da sincronização da Início NÃO refaz a busca
   *  inteira (medido: 10 chamadas + ~500 consultas por abertura). */
  private lastReview: PluggyReview | null = null;
  private lastReviewAt = 0;
  private lastReviewKey = '';
  private lastSyncAll: PluggySyncAllResult | null = null;
  private lastSyncAllAt = 0;
  private lastSyncAllKey = '';
  /** Mutação sobe a geração: voo iniciado antes dela não volta a gravar
   *  TTL fresco por cima da expiração (fotografia anterior à mutação). */
  private syncGeneration = 0;
  /** Expiração persistida em andamento (invalidateSyncFlights é síncrono
   *  para quem chama; a próxima sincronização espera ela pousar). */
  private syncInvalidation: Promise<void> | null = null;

  getLastReview(): PluggyReview | null {
    return this.lastReview;
  }

  /** Lista guardada no aparelho (abertura a frio): lê 1 linha local. */
  async getPersistedReview(): Promise<PluggyReview | null> {
    if (this.lastReview) return this.lastReview;
    try {
      const row = await this.db.getFirstAsync<{ value: string }>(
        'SELECT value FROM app_settings WHERE key = ?',
        [KEY_LAST_REVIEW]
      );
      if (!row?.value) return null;
      const parsed = JSON.parse(row.value) as { at?: number; key?: string; review?: PluggyReview };
      if (!parsed.review || !Array.isArray(parsed.review.items)) return null;
      this.lastReview = parsed.review;
      this.lastReviewAt = parsed.at ?? 0;
      this.lastReviewKey = parsed.key ?? '';
      return this.lastReview;
    } catch {
      return null;
    }
  }

  private async persistReview(): Promise<void> {
    if (!this.lastReview) return;
    // Expiração pendente pousa antes: gravar depois dela com o at já
    // zerado pela mutação mantém a lista pintando sem reviver o TTL.
    if (this.syncInvalidation) await this.syncInvalidation.catch(() => {});
    if (!this.lastReview) return;
    const value = JSON.stringify({ at: this.lastReviewAt, key: this.lastReviewKey, review: this.lastReview });
    await this.db
      .runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [KEY_LAST_REVIEW, value])
      .catch(() => {});
  }

  /** Carimbo pequeno do syncAll ({at,key}): é ele que faz o TTL de 5 min
   *  atravessar o fechamento do app, junto da revisão persistida. */
  private async persistSyncAllStamp(at: number, key: string, generation: number): Promise<void> {
    if (this.syncInvalidation) await this.syncInvalidation.catch(() => {});
    if (generation !== this.syncGeneration) return; // mutação no meio: não revive
    await this.db
      .runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [
        KEY_LAST_SYNC_ALL,
        JSON.stringify({ at, key }),
      ])
      .catch(() => {});
  }

  /** Abertura a frio dentro do TTL: carimbo + revisão persistida numa
   *  consulta só. Contas/investimentos não são persistidos — o resultado
   *  volta `cached` e quem chama usa revisão (bolinha) + saldo guardado
   *  dos vínculos (investimento). Sem revisão persistida, sem cache. */
  private async loadPersistedSyncAll(key: string, reviewKey: string): Promise<PluggySyncAllResult | null> {
    try {
      const rows = await this.db.getAllAsync<{ key: string; value: string }>(
        'SELECT key, value FROM app_settings WHERE key IN (?, ?)',
        [KEY_LAST_SYNC_ALL, KEY_LAST_REVIEW]
      );
      let stamp: { at?: number; key?: string } | null = null;
      let saved: { at?: number; key?: string; review?: PluggyReview } | null = null;
      for (const row of rows) {
        if (row.key === KEY_LAST_SYNC_ALL) stamp = JSON.parse(row.value);
        else if (row.key === KEY_LAST_REVIEW) saved = JSON.parse(row.value);
      }
      const review = saved?.review;
      if (review && Array.isArray(review.items) && !this.lastReview) {
        // Hidrata a lista de pintura mesmo se o TTL já venceu.
        this.lastReview = review;
        this.lastReviewAt = saved?.at ?? 0;
        this.lastReviewKey = saved?.key ?? '';
      }
      const fresh = (at?: number) => at != null && at > 0 && at <= Date.now() && Date.now() - at < SYNC_TTL_MS;
      if (!stamp || stamp.key !== key || !fresh(stamp.at)) return null;
      if (!review || !Array.isArray(review.items) || saved?.key !== reviewKey || !fresh(saved?.at)) return null;
      return { accounts: [], failedItemIds: [], investments: [], review, cached: true };
    } catch {
      return null;
    }
  }

  private setLastReview(review: PluggyReview, key: string): void {
    this.lastReview = review;
    this.lastReviewAt = Date.now();
    this.lastReviewKey = key;
    // Quem chama grava (fetchReview aguarda persistReview): gravar aqui
    // também dobrava stringify+INSERT da revisão inteira.
  }

  /** Revisão fresca o bastante para não refazer rede+classificação. */
  private freshReview(key: string): PluggyReview | null {
    if (!this.lastReview || this.lastReviewKey !== key) return null;
    const at = this.lastReviewAt;
    return at > 0 && at <= Date.now() && Date.now() - at < SYNC_TTL_MS ? this.lastReview : null;
  }

  /** Ação otimista da Revisão reflete na lista guardada, para voltar à
   *  tela não mostrar como novo o que acabou de importar/ignorar. */
  updateLastReviewStatus(
    updates: Map<string, { status: PluggyReviewItem['status']; reason: string }>
  ): void {
    if (!this.lastReview || updates.size === 0) return;
    this.lastReview = {
      ...this.lastReview,
      items: this.lastReview.items.map((i) => {
        const u = updates.get(i.key);
        return u ? { ...i, status: u.status, reason: u.reason } : i;
      }),
    };
    void this.persistReview();
  }
  private transactionsRepo: TransactionRepo;
  private installmentsRepo: InstallmentRepo;
  /** Chamadas iguais em voo compartilham a mesma busca (abertura:
   *  foco da Início + sincronização automática pediam a revisão 2x). */
  private inflight = new Map<string, Promise<unknown>>();

  /** Mutação (config/vínculo/decisão/importação) desliga voos juntáveis:
   *  quem pedir depois busca de novo, não recebe fotografia anterior. */
  private invalidateSyncFlights(): void {
    this.inflight.clear();
    // Mutação expira o TTL (a lista guardada continua pintando a tela,
    // mas a próxima abertura busca de novo em vez de reusar fotografia).
    this.lastReviewAt = 0;
    this.lastSyncAllAt = 0;
    this.syncGeneration++;
    // Mata também o persistido (at=0, sem apagar a lista de pintura):
    // sem isso, fechar/reabrir revivia o TTL anterior à mutação.
    const kill = this.expirePersistedSync();
    this.syncInvalidation = kill;
    void kill.finally(() => {
      if (this.syncInvalidation === kill) this.syncInvalidation = null;
    });
  }

  /** Zera o `at` da revisão e do carimbo persistidos numa escrita só,
   *  preservando conteúdo/chave (pintura continua, TTL morre). */
  private async expirePersistedSync(): Promise<void> {
    try {
      const rows = await this.db.getAllAsync<{ key: string; value: string }>(
        'SELECT key, value FROM app_settings WHERE key IN (?, ?)',
        [KEY_LAST_REVIEW, KEY_LAST_SYNC_ALL]
      );
      const entries: Array<[string, string]> = [];
      let hasReview = false;
      let hasStamp = false;
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.value) as { key?: string; review?: PluggyReview };
          if (row.key === KEY_LAST_REVIEW && parsed.review && Array.isArray(parsed.review.items)) {
            hasReview = true;
            entries.push([row.key, JSON.stringify({ at: 0, key: parsed.key ?? '', review: parsed.review })]);
          } else if (row.key === KEY_LAST_SYNC_ALL) {
            hasStamp = true;
            entries.push([row.key, JSON.stringify({ at: 0, key: parsed.key ?? '' })]);
          }
        } catch {
          // Linha ilegível: não é cache válido de qualquer forma.
        }
      }
      if (!hasReview && this.lastReview) {
        entries.push([
          KEY_LAST_REVIEW,
          JSON.stringify({ at: 0, key: this.lastReviewKey, review: this.lastReview }),
        ]);
      }
      if (!hasStamp && this.lastSyncAllKey) {
        entries.push([KEY_LAST_SYNC_ALL, JSON.stringify({ at: 0, key: this.lastSyncAllKey })]);
      }
      if (!entries.length) return;
      await this.db.runAsync(
        `INSERT INTO app_settings (key, value) VALUES ${entries.map(() => '(?, ?)').join(', ')}
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        entries.flat()
      );
    } catch {
      // Sem matar o persistido, o pior caso é reusar cache por <5 min.
    }
  }

  private singleFlight<T>(key: string, run: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const promise = run().finally(() => {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  constructor(
    private db: DbDriver,
    private transactions: TransactionService,
    private installments: InstallmentService
  ) {
    this.transactionsRepo = new TransactionRepo(db);
    this.installmentsRepo = new InstallmentRepo(db);
  }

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
    this.apiKeyGeneration++;
    this.apiKeyInFlight = null;
    this.invalidateSyncFlights();
  }

  async getAccountLinks(): Promise<Record<string, PluggyAccountLink>> {
    const raw = await secureStore().getItemAsync(KEY_ACCOUNT_LINKS);
    if (!raw) return {};
    let links: Record<string, PluggyAccountLink>;
    try {
      links = JSON.parse(raw) as Record<string, PluggyAccountLink>;
    } catch {
      return {};
    }
    // Vínculo de conta/cartão de antes de guardar saldo (2026-12-31):
    // completa do retrato já guardado no aparelho e grava, para o
    // detalhe não sair pelado esperando a próxima sincronização.
    const missing = Object.entries(links).filter(
      ([, l]) => (l.kind === 'account' || l.kind === 'card') && l.balanceCents == null
    );
    if (missing.length > 0) {
      const found = await this.getFoundAccounts().catch(() => [] as PluggyFoundAccount[]);
      let changed = false;
      for (const f of found) {
        if (f.kind !== 'account' || f.acc.balance == null) continue;
        const link = links[f.acc.id];
        if (!link || (link.kind !== 'account' && link.kind !== 'card') || link.balanceCents != null) continue;
        links[f.acc.id] = { ...link, ...accountSnapshot(f.acc) };
        changed = true;
      }
      if (changed) await this.writeAccountLinks(links).catch(() => {});
    }
    return links;
  }

  async saveAccountLinks(links: Record<string, PluggyAccountLink>): Promise<void> {
    await this.writeAccountLinks(links);
    this.invalidateSyncFlights();
  }

  private async writeAccountLinks(links: Record<string, PluggyAccountLink>): Promise<void> {
    await secureStore().setItemAsync(KEY_ACCOUNT_LINKS, JSON.stringify(links));
  }

  /** v201.1 — ids de tudo que a sincronização já encontrou (contas,
   *  cartões, investimentos). Junto dos vínculos, separa três estados:
   *  vinculado, "não quero vincular" (kind 'declined') e NOVO sem
   *  decisão (encontrado e sem vínculo nenhum) — este último acende a
   *  bolinha vermelha até o usuário decidir. */
  async saveFoundIds(ids: string[], merge: boolean): Promise<void> {
    let next = ids;
    if (merge) {
      const raw = await secureStore().getItemAsync(KEY_FOUND_IDS);
      const prev: string[] = raw ? (JSON.parse(raw) as string[]) : [];
      next = [...new Set([...prev, ...ids])];
    }
    await secureStore().setItemAsync(KEY_FOUND_IDS, JSON.stringify(next));
  }

  /** Quantos itens encontrados ainda estão sem decisão do usuário.
   *  Fonte única das três contagens (bolinha da inicial, pílula Contas
   *  do Conciliar e lista de Bancos): conta sem destino no app não
   *  entra — ela nunca pede decisão (2026-12-31). */
  async countUndecided(): Promise<number> {
    const found = await this.getFoundAccounts();
    if (found.length > 0) return (await this.getUndecidedAccounts()).length;
    const raw = await secureStore().getItemAsync(KEY_FOUND_IDS);
    if (!raw) return 0;
    try {
      const ids = JSON.parse(raw) as string[];
      const links = await this.getAccountLinks();
      return ids.filter((id) => !links[id]).length;
    } catch {
      return 0;
    }
  }

  /** Guarda o retrato das contas/investimentos encontrados (nome, tipo,
   *  saldo do investimento) junto dos ids: é o que a aba Contas pinta
   *  na abertura, antes da sincronização. Banco que falhou mantém o
   *  retrato antigo dele (merge), igual aos ids. */
  async saveFoundAccounts(
    accounts: PluggyAccount[],
    investments: PluggyInvestment[],
    merge: boolean
  ): Promise<void> {
    let next: PluggyFoundAccount[] = [
      ...accounts.map((acc) => ({ kind: 'account' as const, acc })),
      ...investments.map((inv) => ({ kind: 'investment' as const, inv })),
    ];
    if (merge) {
      const prev = await this.getFoundAccounts();
      const freshIds = new Set(next.map((f) => (f.kind === 'account' ? f.acc.id : f.inv.id)));
      next = [...next, ...prev.filter((f) => !freshIds.has(f.kind === 'account' ? f.acc.id : f.inv.id))];
    }
    await secureStore().setItemAsync(KEY_FOUND_ACCOUNTS, JSON.stringify(next));
  }

  private async getFoundAccounts(): Promise<PluggyFoundAccount[]> {
    try {
      const raw = await secureStore().getItemAsync(KEY_FOUND_ACCOUNTS);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as PluggyFoundAccount[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /** Contas/investimentos sem decisão já guardados no aparelho: leitura
   *  local, sem rede. É a pintura imediata da aba Contas; a
   *  sincronização atualiza por trás. */
  async getUndecidedAccounts(): Promise<PluggyFoundAccount[]> {
    const [found, links] = await Promise.all([this.getFoundAccounts(), this.getAccountLinks()]);
    return found.filter((f) =>
      f.kind === 'account' ? mapPluggyAccountType(f.acc.type) && !links[f.acc.id] : !links[f.inv.id]
    );
  }

  /** v168 — vincula um investimento a uma poupança guardando junto o
   *  último saldo buscado na Pluggy (líquido, investido, lucro). Só
   *  investimento liga em poupança; cartão de crédito e conta de débito
   *  não passam por aqui e a sincronização deles não muda em nada. */
  async linkInvestment(inv: PluggyInvestment, localId: string, label: string): Promise<void> {
    const links = await this.getAccountLinks();
    links[inv.id] = { kind: 'investment', localId, label, ...investmentSnapshot(inv) };
    await this.saveAccountLinks(links);
  }

  /** v168 — ao carregar os investimentos, atualiza o saldo guardado dos
   *  que já estão vinculados, para a poupança mostrar o saldo da Pluggy. */
  async updateInvestmentBalances(investments: PluggyInvestment[]): Promise<void> {
    const links = await this.getAccountLinks();
    let changed = false;
    for (const inv of investments) {
      const link = links[inv.id];
      if (!link || link.kind !== 'investment') continue;
      links[inv.id] = { ...link, ...investmentSnapshot(inv) };
      changed = true;
    }
    if (changed) await this.writeAccountLinks(links);
  }

  /** Ao carregar as contas, atualiza o saldo guardado das vinculadas
   *  (conta e cartão), igual ao investimento (2026-12-31): é esse
   *  retrato que o detalhe do Já vinculadas mostra. */
  async updateAccountBalances(accounts: PluggyAccount[]): Promise<void> {
    const links = await this.getAccountLinks();
    let changed = false;
    for (const acc of accounts) {
      const link = links[acc.id];
      if (!link || (link.kind !== 'account' && link.kind !== 'card')) continue;
      links[acc.id] = { ...link, ...accountSnapshot(acc) };
      changed = true;
    }
    if (changed) await this.writeAccountLinks(links);
  }

  /** v168 — saldo guardado do investimento vinculado a cada conta local
   *  (chave: id da conta; só entra vínculo com saldo já buscado).
   *  v171 — SOMA por conta: vários investimentos vinculados à mesma
   *  poupança somam saldo, investido e lucro (antes sobrescrevia e só
   *  o último CDB aparecia). */
  async getInvestmentBalancesByAccount(): Promise<Record<string, PluggyInvestmentBalance>> {
    const links = await this.getAccountLinks();
    const out: Record<string, PluggyInvestmentBalance> = {};
    for (const link of Object.values(links)) {
      if (link.kind !== 'investment' || link.balanceCents == null) continue;
      const cur = out[link.localId];
      const updatedAt = link.balanceUpdatedAt ?? null;
      out[link.localId] = {
        balanceCents: (cur?.balanceCents ?? 0) + link.balanceCents,
        investedCents:
          cur?.investedCents == null && link.investedCents == null
            ? null
            : (cur?.investedCents ?? 0) + (link.investedCents ?? 0),
        profitCents:
          cur?.profitCents == null && link.profitCents == null
            ? null
            : (cur?.profitCents ?? 0) + (link.profitCents ?? 0),
        updatedAt:
          cur?.updatedAt == null || (updatedAt != null && updatedAt > cur.updatedAt)
            ? updatedAt
            : cur.updatedAt,
      };
    }
    return out;
  }

  async getLastSyncAt(): Promise<string | null> {
    return secureStore().getItemAsync(KEY_LAST_SYNC_AT);
  }

  async setLastSyncAt(iso: string): Promise<void> {
    await secureStore().setItemAsync(KEY_LAST_SYNC_AT, iso);
  }

  // --- ignorados da revisão (v111) ---

  /** Marca um lançamento da Pluggy como ignorado: não volta como novo na
   *  revisão nem entra no sincronizar. Só some da lista de novos. */
  async dismissPluggyTx(txId: string): Promise<void> {
    await this.db.runAsync(
      'INSERT OR IGNORE INTO pluggy_dismissed (pluggy_tx_id, dismissed_at) VALUES (?, ?)',
      [txId, nowIso()]
    );
    this.invalidateSyncFlights();
  }

  async restorePluggyTx(txId: string): Promise<void> {
    await this.db.runAsync('DELETE FROM pluggy_dismissed WHERE pluggy_tx_id = ?', [txId]);
    this.invalidateSyncFlights();
  }

  async listDismissedTxIds(): Promise<string[]> {
    const rows = await this.db.getAllAsync<{ pluggy_tx_id: string }>(
      'SELECT pluggy_tx_id FROM pluggy_dismissed'
    );
    return rows.map((r) => r.pluggy_tx_id);
  }

  /** Histórico do Conciliar vindo do aparelho (2026-12-31, vídeo do
   *  Tiago): o que já foi importado pela sincronização está gravado em
   *  `transactions` com a referência do banco — o histórico não pode
   *  depender só da última busca (busca vazia/falha apagava o histórico
   *  da tela mesmo com tudo feito e guardado). Uma consulta só. */
  async getLocalHistoryItems(): Promise<PluggyReviewItem[]> {
    const [links, rows] = await Promise.all([
      this.getAccountLinks().catch(() => ({}) as Record<string, PluggyAccountLink>),
      this.db.getAllAsync<{
        id: string; description: string; amountCents: number; occurredOn: string;
        type: string; accountId: string | null; cardId: string | null;
        externalRefId: string; accountName: string | null; cardName: string | null;
      }>(
        `SELECT t.id AS "id", t.description AS "description",
                t.amount_cents AS "amountCents", t.occurred_on AS "occurredOn",
                t.type AS "type", t.account_id AS "accountId", t.card_id AS "cardId",
                t.external_ref_id AS "externalRefId",
                a.name AS "accountName", c.name AS "cardName"
           FROM transactions t
           LEFT JOIN accounts a ON a.id = t.account_id
           LEFT JOIN cards c ON c.id = t.card_id
          WHERE t.status != 'VOIDED'
            AND ((t.source_system IN ('OFX_BANK', 'OFX_CARD')
                  AND t.external_ref_id >= 'PLUGGY:' AND t.external_ref_id < 'PLUGGY;')
                 OR (t.source_system = 'PLUGGY' AND t.external_ref_id IS NOT NULL))
          ORDER BY t.occurred_on DESC`
      ),
    ]);
    const labelByLocalId = new Map<string, string>();
    for (const link of Object.values(links)) {
      if (link.kind !== 'declined' && link.localId) labelByLocalId.set(link.localId, link.label);
    }
    return rows.map((row) => {
      const localId = row.cardId ?? row.accountId ?? '';
      const key = row.externalRefId.startsWith('PLUGGY:')
        ? row.externalRefId.slice('PLUGGY:'.length)
        : row.externalRefId;
      const isCredit = row.type === 'INCOME';
      return {
        key,
        pluggyTx: {
          id: key,
          accountId: '',
          date: row.occurredOn,
          description: row.description,
          amount: row.amountCents / 100,
          type: isCredit ? 'CREDIT' : 'DEBIT',
          status: null,
          category: null,
        },
        localKind: row.cardId ? 'card' : 'account',
        localId,
        localLabel: labelByLocalId.get(localId) ?? row.cardName ?? row.accountName ?? 'Conta vinculada',
        amountCents: row.amountCents,
        date: row.occurredOn,
        description: row.description,
        status: 'ALREADY_IMPORTED',
        matchedTxId: row.id,
        installmentId: null,
        installmentLabel: null,
        suggestedCategoryId: null,
        reason: 'Já importado antes',
      } satisfies PluggyReviewItem;
    });
  }

  // --- rede (via proxy para o segredo; direto na Pluggy com a apiKey) ---

  private async proxyPost(path: string, body: unknown): Promise<Record<string, unknown>> {
    const cfg = await this.getConfig();
    if (!cfg.proxyUrl) throw new Error('Configure a URL do proxy em Ajustes → Bancos');
    if (!cfg.proxyKey) throw new Error('Configure a chave do proxy em Ajustes → Bancos');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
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
        throw new Error('O proxy não respondeu em 15s — confira a URL e a internet');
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
    if (this.apiKeyInFlight) return this.apiKeyInFlight;
    const generation = this.apiKeyGeneration;
    const promise = (async () => {
      const data = await this.proxyPost('/auth', {});
      const apiKey = data.apiKey;
      if (typeof apiKey !== 'string' || !apiKey) throw new Error('O proxy não devolveu a chave da Pluggy');
      if (generation === this.apiKeyGeneration) {
        this.apiKey = apiKey;
        this.apiKeyExpiresAt = Date.now() + 110 * 60 * 1000; // 2h menos margem
      }
      return apiKey;
    })();
    this.apiKeyInFlight = promise;
    const clear = () => {
      if (this.apiKeyInFlight === promise) this.apiKeyInFlight = null;
    };
    void promise.then(clear, clear);
    return promise;
  }

  

  private async pluggyGet(path: string): Promise<Record<string, unknown>> {
    const apiKey = await this.getApiKey();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(`${PLUGGY_API}${path}`, {
        headers: { 'X-API-KEY': apiKey },
        signal: ctrl.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401) {
        if (this.apiKey === apiKey) this.apiKey = null;
        throw new Error('A Pluggy recusou a chave — confira as credenciais no Worker');
      }
      if (!res.ok) throw new Error(`A Pluggy respondeu ${res.status}`);
      return data;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('A sincronização não respondeu em 15s — tente de novo');
      }
      if (err instanceof Error && err.message.startsWith('A sincronização')) throw err;
      throw new Error('Sem conexão com a sincronização — confira a internet');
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
    opts: {
      dateFrom?: string;
      dateTo?: string;
      next?: string;
    } = {}
  ): Promise<{ results: PluggyTransaction[]; next: string | null }> {
    const params = new URLSearchParams({ accountId });
    if (opts.dateFrom) params.set('dateFrom', opts.dateFrom);
    if (opts.dateTo) params.set('dateTo', opts.dateTo);
    let path = `/v2/transactions?${params.toString()}`;
    if (opts.next) {
      // Doc da Pluggy: `next` é a query pronta da página seguinte (já
      // carrega accountId, filtros e o cursor) — usar EXATAMENTE como
      // veio. Extrair só o `after` jogava fora conta e período: a 2ª
      // página ia sem accountId (obrigatório) e a busca quebrava/voltava
      // sem filtro. URL completa só vale se for do próprio host.
      const next = opts.next;
      if (next.startsWith('?')) path = `/v2/transactions${next}`;
      else if (next.startsWith('/v2/transactions')) path = next;
      else if (next.startsWith(`${PLUGGY_API}/v2/transactions`)) path = next.slice(PLUGGY_API.length);
      else throw new Error('A sincronização devolveu uma página inválida — tente de novo');
    }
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
    let next: string | undefined;
    for (let page = 0; page < 50; page++) {
      const res = await this.listTransactionsPage(accountId, { ...opts, next });
      all.push(...res.results);
      if (!res.next || res.next === next) break;
      next = res.next;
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

  /** Investimentos (GET /investments?itemId=) — busca separada de /accounts.
   *  Item sem o produto INVESTMENTS devolve erro: ignora esse item e segue. */
  async listInvestments(itemId: string): Promise<PluggyInvestment[]> {
    const data = await this.pluggyGet(`/investments?itemId=${encodeURIComponent(itemId)}`);
    const results = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
    return results.map((inv) => ({
      id: String(inv.id ?? ''),
      itemId,
      name: String(inv.name ?? 'Investimento'),
      type: String(inv.type ?? ''),
      subtype: (inv.subtype as string | null) ?? null,
      balance: typeof inv.balance === 'number' ? inv.balance : null,
      amountOriginal: typeof inv.amountOriginal === 'number' ? inv.amountOriginal : null,
      amountProfit: typeof inv.amountProfit === 'number' ? inv.amountProfit : null,
      status: (inv.status as string | null) ?? null,
    }));
  }

  async listAllInvestments(): Promise<PluggyInvestment[]> {
    const cfg = await this.getConfig();
    // Bancos em paralelo: sequencial somava o tempo de cada um (e o
    // teto de cada pedido) na abertura da Revisão.
    const perItem = await Promise.all(
      cfg.itemIds.map((itemId) => this.listInvestments(itemId).catch(() => [] as PluggyInvestment[]))
    );
    return perItem.flat();
  }

  

  // --- revisão e importação (v106) ---

  /** Sugestão de categoria: nome da categoria da Pluggy (por CNAE do
   *  estabelecimento) batendo com o nome da categoria local. Não há no app
   *  aprendizado descrição→categoria — fora o nome, o usuário escolhe na
   *  revisão. */
  private suggestCategory(
    pluggyCategory: string | null,
    direction: 'DEBIT' | 'CREDIT',
    categories: Array<{ id: string; name: string; direction: string | null }>
  ): string | null {
    if (!pluggyCategory) return null;
    const want = direction === 'DEBIT' ? 'DEBIT' : 'CREDIT';
    const norm = normalizeText(pluggyCategory);
    if (!norm) return null;
    const hit = categories.find((c) => c.direction === want && normalizeText(c.name) === norm);
    return hit?.id ?? null;
  }

  /** v170 — sincronização unificada: uma rotina só busca tudo de uma vez —
   *  contas e cartões, investimentos (atualizando o saldo guardado dos
   *  vinculados, v168) e lançamentos/faturas do período (o que o fetchReview
   *  faz). A Revisão e a tela de Bancos usam a mesma rotina e cada uma usa
   *  o que precisa do resultado; o investimento continua sem lançamentos
   *  para importar (o fetchReview pula investimento na classificação).
   *  Sem vínculo nenhum, a revisão volta vazia — salvo `requireLinks`,
   *  que deixa o fetchReview jogar o erro "Nenhuma conta vinculada" para
   *  a Revisão avisar (a tela de Bancos precisa abrir sem vínculo, para
   *  vincular). */
  async syncAll(
    dateFrom: string,
    dateTo: string,
    categories: Array<{ id: string; name: string; direction: string | null }>,
    opts: { requireLinks?: boolean; force?: boolean } = {}
  ): Promise<PluggySyncAllResult> {
    const catKey = categories.map((c) => `${c.id}:${c.direction ?? ''}:${c.name}`).join('|');
    const key = `syncAll|${dateFrom}|${dateTo}|${catKey}`;
    const generation = this.syncGeneration;
    // Expiração de mutação anterior pousa antes de ler qualquer TTL.
    if (this.syncInvalidation) await this.syncInvalidation.catch(() => {});
    // TTL de 5 min: a Início sincroniza ao abrir SEM force; fechar e
    // reabrir dentro do TTL reusa carimbo+revisão persistidos (sem rede).
    // Manual (Bancos/Revisão) chama com force e sempre busca.
    if (!opts.force) {
      if (
        this.lastSyncAll &&
        this.lastSyncAllKey === key &&
        this.lastSyncAllAt > 0 &&
        this.lastSyncAllAt <= Date.now() &&
        Date.now() - this.lastSyncAllAt < SYNC_TTL_MS
      ) {
        await this.assertRequireLinks(opts);
        return { ...this.lastSyncAll, cached: true };
      }
      const persisted = await this.loadPersistedSyncAll(key, `fetchReview|${dateFrom}|${dateTo}|${catKey}`);
      if (persisted) {
        await this.assertRequireLinks(opts);
        this.lastSyncAll = persisted;
        this.lastSyncAllKey = key;
        // lastSyncAllAt fica o do carimbo via revisão hidratada; sem
        // hidratação (memória já tinha lista), o próximo acerto é o
        // persistido de novo — 1 consulta pequena, sem rede.
        this.lastSyncAllAt = this.lastReviewKey === `fetchReview|${dateFrom}|${dateTo}|${catKey}` ? this.lastReviewAt : 0;
        return persisted;
      }
    }
    const result = await this.singleFlight(
      key,
      async () => {
        // syncAll diferente espera o anterior: escritas de vínculos/
        // encontrados nunca concorrem entre sincronizações.
        const previous = this.syncAllTail;
        const run = (async () => {
          await previous;
          return this.syncAllInner(dateFrom, dateTo, categories, opts.force === true);
        })();
        this.syncAllTail = run.then(() => undefined, () => undefined);
        return run;
      }
    );
    if (generation === this.syncGeneration) {
      this.lastSyncAll = result;
      this.lastSyncAllAt = Date.now();
      this.lastSyncAllKey = key;
      // Carimbo gravado antes de devolver: fechar o app logo depois não
      // perde o TTL (a revisão já foi gravada pelo fetchReview).
      await this.persistSyncAllStamp(this.lastSyncAllAt, key, generation);
    }
    await this.assertRequireLinks(opts);
    return result;
  }

  private async assertRequireLinks(opts: { requireLinks?: boolean }): Promise<void> {
    if (opts.requireLinks && Object.keys(await this.getAccountLinks()).length === 0) {
      throw new Error('Nenhuma conta vinculada — ligue as contas em Ajustes → Bancos');
    }
  }

  private async syncAllInner(
    dateFrom: string,
    dateTo: string,
    categories: Array<{ id: string; name: string; direction: string | null }>,
    force = false
  ): Promise<PluggySyncAllResult> {
    const cfg = await this.getConfig();
    const links = await this.getAccountLinks();
    const hasLinks = Object.values(links).some((l) => l.kind !== 'declined');
    // Contas, investimentos E lançamentos em paralelo: a revisão só
    // precisa dos vínculos (já lidos), não da lista de contas — esperar
    // contas/investimentos antes de buscar lançamento somava uma rodada
    // inteira de rede na tela.
    const [perItem, investments, review] = await Promise.all([
      Promise.all(
        cfg.itemIds.map(async (itemId) => {
          try {
            return { itemId, accounts: await this.listAccounts(itemId), failed: false };
          } catch {
            return { itemId, accounts: [] as PluggyAccount[], failed: true }; // v135 — um banco com erro não quebra os outros
          }
        })
      ),
      this.listAllInvestments().catch(() => [] as PluggyInvestment[]),
      hasLinks
        ? this.fetchReview(dateFrom, dateTo, categories, { force })
        : Promise.resolve({ items: [], bills: [] } as PluggyReview),
    ]);
    const accounts = perItem.flatMap((r) => r.accounts);
    const failedItemIds = perItem.filter((r) => r.failed).map((r) => r.itemId);
    await this.updateInvestmentBalances(investments);
    await this.updateAccountBalances(accounts);
    // Banco que falhou: mantém os ids antigos dele (merge) para a bolinha
    // de "sem decisão" não piscar por erro de busca.
    await this.saveFoundIds(
      [
        ...accounts.filter((a) => mapPluggyAccountType(a.type)).map((a) => a.id),
        ...investments.map((i) => i.id),
      ],
      failedItemIds.length > 0
    ).catch(() => {});
    await this.saveFoundAccounts(accounts, investments, failedItemIds.length > 0).catch(() => {});
    return { accounts, failedItemIds, investments, review };
  }

  /** Busca as transações do período nas contas vinculadas e classifica cada
   *  uma — mesmo padrão de conciliação do extrato bancário (DATA+VALOR, v88).
   *  `categories` vem da tela (loadCategories) para a sugestão. */
  async fetchReview(
    dateFrom: string,
    dateTo: string,
    categories: Array<{ id: string; name: string; direction: string | null }>,
    opts: { force?: boolean } = {}
  ): Promise<PluggyReview> {
    const catKey = categories.map((c) => `${c.id}:${c.direction ?? ''}:${c.name}`).join('|');
    const key = `fetchReview|${dateFrom}|${dateTo}|${catKey}`;
    const generation = this.syncGeneration;
    if (this.syncInvalidation) await this.syncInvalidation.catch(() => {});
    if (!opts.force) {
      // Abertura a frio: hidrata a revisão persistida antes do TTL —
      // dentro dos 5 min ela vale sem rede, igual ao syncAll.
      if (!this.lastReview) await this.getPersistedReview();
      const fresh = this.freshReview(key);
      if (fresh) return fresh;
    }
    const review = await this.singleFlight(
      key,
      () => this.fetchReviewInner(dateFrom, dateTo, categories)
    );
    if (generation === this.syncGeneration) {
      this.setLastReview(review, key);
      // Grava antes de devolver: fechar o app logo depois da sincronização
      // não pode perder a lista guardada (abertura seguinte pintaria dela).
      await this.persistReview();
    }
    return review;
  }

  private async fetchReviewInner(
    dateFrom: string,
    dateTo: string,
    categories: Array<{ id: string; name: string; direction: string | null }>
  ): Promise<PluggyReview> {
    const links = await this.getAccountLinks();
    const linkedIds = Object.keys(links);
    if (!linkedIds.length) throw new Error('Nenhuma conta vinculada — ligue as contas em Ajustes → Bancos');

    const items: PluggyReviewItem[] = [];
    const bills: Array<{ accountId: string; localLabel: string; bills: PluggyBill[] }> = [];
    const dismissed = new Set(await this.listDismissedTxIds());

    // v174 — totais do mês dos grupos quitados, por mês da linha do banco
    // (o mês da linha decide: grupo fixo repete o mesmo total todo mês).
    // v182 — junto, os totais dos grupos em ABERTO (viram "A efetivar").
    // Carrega sob demanda, uma vez por mês — a revisão cobre no máximo 2.
    const groupTotalsByMonth = new Map<string, { paid: PaidGroupMonthTotal[]; open: PaidGroupMonthTotal[] }>();
    const groupTotalsForMonth = async (month: string): Promise<{ paid: PaidGroupMonthTotal[]; open: PaidGroupMonthTotal[] }> => {
      const cached = groupTotalsByMonth.get(month);
      if (cached) return cached;
      const rows = await this.transactions.listFlow(month);
      const built = await buildGroupMonths(this.db, month, rows as unknown as FlowTx[]);
      const totals = { paid: paidGroupMonthTotals(built), open: openGroupMonthTotals(built) };
      groupTotalsByMonth.set(month, totals);
      return totals;
    };

    // A classificação abaixo continua sequencial no banco local
    // (sem corrida nos totais).
    const activeIds = linkedIds.filter((id) => {
      const l = links[id];
      return l && l.kind !== 'declined' && l.kind !== 'investment';
    });
    const fetched = new Map<string, { txs: PluggyTransaction[]; bills: PluggyBill[] }>();
    // Rede em paralelo por conta vinculada. (2026-12-31: a limpeza do
    // backup sem Drive levou este laço junto com a captura crua e a
    // revisão passou a classificar lista vazia — Lançamentos e o
    // histórico sumiram da tela. Restaurado sem a captura.)
    await Promise.all(
      activeIds.map(async (id) => {
        const link = links[id];
        const [txs, cardBills] = await Promise.all([
          this.fetchAllTransactions(id, { dateFrom, dateTo }),
          link.kind === 'card' ? this.listBills(id) : Promise.resolve([] as PluggyBill[]),
        ]);
        fetched.set(id, { txs, bills: cardBills });
      })
    );
    // Classificação EM LOTE (2026-12-21): antes eram até 4 consultas
    // POR lançamento (já importado x2 + candidatos efetivado/previsto),
    // ~500 consultas para 120 itens — no aparelho, segundos de fila no
    // banco. Agora: referências importadas numa leitura só e candidatos
    // da janela inteira numa leitura por conta; o casamento é em memória,
    // com a MESMA regra (valor exato, ±30 dias, mesmo escopo).
    type CandidateRow = {
      id: string; amountCents: number; occurredOn: string; type: string;
      description: string | null; cardId: string | null; accountId: string | null;
      transferAccountId: string | null; status: string;
    };
    const importedByRef = new Map<string, string>();
    // Indexável (uq_tx_source_ref): faixa 'PLUGGY:'..'PLUGGY;' = prefixo
    // 'PLUGGY:' e só nas origens que a consulta abaixo procura
    // (extrato bancário_BANK/extrato bancário_CARD + legado 'PLUGGY' com referência) — antes o
    // LIKE ... OR varria `transactions` inteira a cada sincronização.
    // Linhas fora disso (outra origem, 'pluggy:' minúsculo, legado sem
    // referência) geravam chave que nenhuma consulta lê.
    for (const row of await this.db.getAllAsync<{ id: string; source_system: string; external_ref_id: string }>(
      `SELECT id, source_system, external_ref_id FROM transactions
        WHERE (source_system IN ('OFX_BANK', 'OFX_CARD')
               AND external_ref_id >= 'PLUGGY:' AND external_ref_id < 'PLUGGY;')
           OR (source_system = 'PLUGGY' AND external_ref_id IS NOT NULL)`
    )) {
      importedByRef.set(`${row.source_system}|${row.external_ref_id}`, row.id);
    }
    const candidatesByLink = new Map<string, Map<string, CandidateRow[]>>();
    await Promise.all(activeIds.map(async (id) => {
      const link = links[id];
      const scope = link.kind === 'account' ? '(t.account_id = ? OR t.transfer_account_id = ?)' : 't.card_id = ?';
      const rows = await this.db.getAllAsync<CandidateRow>(
        `SELECT t.id AS "id", t.amount_cents AS "amountCents", t.occurred_on AS "occurredOn",
                t.type AS "type", t.description AS "description",
                t.card_id AS "cardId", t.account_id AS "accountId",
                t.transfer_account_id AS "transferAccountId", t.status AS "status"
           FROM transactions t
          WHERE ${scope}
            AND t.status IN ('CONFIRMED', 'PENDING')
            AND t.occurred_on BETWEEN ? AND ?`,
        link.kind === 'account'
          ? [link.localId, link.localId, addDays(dateFrom, -30), addDays(dateTo, 30)]
          : [link.localId, addDays(dateFrom, -30), addDays(dateTo, 30)]
      );
      const byAmountStatus = new Map<string, CandidateRow[]>();
      for (const row of rows) {
        const k = `${row.amountCents}|${row.status}`;
        const list = byAmountStatus.get(k);
        if (list) list.push(row);
        else byAmountStatus.set(k, [row]);
      }
      candidatesByLink.set(id, byAmountStatus);
    }));
    const candidatesFor = (linkId: string, amountCents: number, date: string, status: 'CONFIRMED' | 'PENDING'): CandidateRow[] =>
      (candidatesByLink.get(linkId)?.get(`${amountCents}|${status}`) ?? [])
        .filter((c) => Math.abs(daysBetween(date, c.occurredOn)) <= 30);

    for (const pluggyAccountId of linkedIds) {
      const link = links[pluggyAccountId];
      if (!link) continue;
      if (link.kind === 'declined') continue; // "não quero vincular" — decisão do usuário
      if (link.kind === 'investment') continue; // investimento não tem lançamentos para importar
      const { txs, bills: cardBills } = fetched.get(pluggyAccountId) ?? { txs: [], bills: [] };
      if (link.kind === 'card') {
        bills.push({ accountId: pluggyAccountId, localLabel: link.label, bills: cardBills });
      }
      // v113 — conciliação por valor exato em 30 dias corridos (antes ±5
      // cartão / ±10 conta): o valor exato já é um sinal forte, e o dia
      // mais perto vence; empate fica ambíguo, sem adivinhar.
      const windowDays = 30;
      const installments =
        link.kind === 'card'
          ? await this.installmentsRepo.listOpenByCard(link.localId)
          : await this.installmentsRepo.listOpenByAccount(link.localId);

      for (const tx of txs) {
        const amountCents = pluggyTxToCents(tx.amount);
        const rawDate = pluggyDateToYmd(tx.date);
        // Madrugada do cartão (ver pluggyCardDateToYmd): só compra à
        // vista; parcela mantém a data do ciclo que a integração manda.
        const meta = tx.creditCardMetadata;
        const isCardSingle =
          link.kind === 'card' &&
          meta?.paymentType !== 'INSTALLMENT' &&
          !(meta?.installmentNumber && (meta?.totalInstallments ?? 0) > 1);
        const date = isCardSingle ? pluggyCardDateToYmd(tx.date, tx.description, tx.type) : rawDate;
        if (!tx.id || !amountCents || !date) continue;
        const signed = tx.type === 'DEBIT' ? -amountCents : amountCents;
        const base: PluggyReviewItem = {
          key: tx.id,
          pluggyTx: tx,
          localKind: link.kind,
          localId: link.localId,
          localLabel: link.label,
          amountCents,
          date,
          description: tx.description,
          status: 'NEW_TX',
          matchedTxId: null,
          installmentId: null,
          installmentLabel: null,
          suggestedCategoryId: this.suggestCategory(tx.category, tx.type, categories),
          reason: '',
          referenceMonth: tx.creditCardMetadata?.billForecastDate ?? undefined,
        };

        // v111 — ignorado na revisão: não volta como novo, aparece só na
        // seção "Ignorados" (de onde pode ser restaurado).
        if (dismissed.has(tx.id)) {
          items.push({ ...base, status: 'DISMISSED', matchedTxId: null, reason: 'Ignorado na revisão' });
          continue;
        }

        // Idempotência ARQ-003: já importado antes, não aparece como novo.
        // Formato v110 (extrato bancário_* + 'PLUGGY:<id>') ou legado ('PLUGGY').
        const alreadyId =
          importedByRef.get(`${pluggySourceFor(link.kind)}|${pluggyRef(tx.id)}`) ??
          importedByRef.get(`PLUGGY|${tx.id}`);
        if (alreadyId) {
          // Já importado com a data de outra versão da regra: corrige
          // para o dia que a regra atual manda. Só mexe se a data
          // gravada é exatamente a que a regra antiga produziria —
          // data crua (compra ainda não voltada) ou um dia antes da
          // crua (crédito que voltou e não devia). Data diferente
          // disso é correção manual dele: não desfaz. O mês da fatura
          // continua o que a integração previu (billForecastDate).
          if (date !== rawDate || tx.type === 'CREDIT') {
            try {
              const stored = await this.transactionsRepo.getById(alreadyId);
              if (
                stored &&
                stored.kind === 'SIMPLE' &&
                stored.card_id === link.localId &&
                stored.occurred_on !== date &&
                (stored.occurred_on === rawDate ||
                  (tx.type === 'CREDIT' && stored.occurred_on === addDays(rawDate, -1)))
              ) {
                await this.transactions.updateSimple(alreadyId, {
                  date,
                  referenceMonth: meta?.billForecastDate ?? undefined,
                });
              }
            } catch {
              // Não quebra a sincronização por isso: na próxima, tenta de novo.
            }
          }
          items.push({ ...base, status: 'ALREADY_IMPORTED', matchedTxId: alreadyId, reason: 'Já importado antes' });
          continue;
        }

        const candidates = candidatesFor(pluggyAccountId, amountCents, date, 'CONFIRMED');
        const result = matchBankLine(
          { fitid: tx.id, postedOn: date, amountCents: signed, memo: tx.description },
          candidates.map((c) => ({
            id: c.id,
            amountCents: c.amountCents,
            occurredOn: c.occurredOn,
            // Perna de destino da transferência é crédito nesta conta.
            type: (c.type === 'TRANSFER' && c.transferAccountId === link.localId
              ? 'INCOME'
              : c.type) as ExistingTx['type'],
            description: c.description,
            cardId: c.cardId,
            accountId: c.accountId,
          })),
          windowDays
        );
        if (result.status === 'MATCHED_AUTO' && result.txId) {
          items.push({ ...base, status: 'MATCHED_AUTO', matchedTxId: result.txId, reason: result.reason });
          continue;
        }
        if (result.status === 'AMBIGUOUS') {
          // v136 — guarda o candidato mais perto da data, para a tela
          // mostrar o lançamento parecido ("Parece com: ...").
          const closest = result.candidates.reduce<ExistingTx | null>((best, c) => {
            if (!best) return c;
            return Math.abs(daysBetween(date, c.occurredOn)) < Math.abs(daysBetween(date, best.occurredOn)) ? c : best;
          }, null);
          items.push({
            ...base,
            status: 'AMBIGUOUS',
            reason: result.reason,
            similarTx: closest ? { description: closest.description ?? '', date: closest.occurredOn, amountCents: closest.amountCents } : null,
          });
          continue;
        }

        // v176 — a linha pode ser um lançamento PREVISTO que já existe no
        // app (ainda não efetivado): SÓ depois de tentar o efetivado —
        // se casou com um efetivado, vale o efetivado (acima) e nada muda.
        // Dois previstos empatados ficam ambíguos, mesmo princípio da v113.
        const pendingCandidates = candidatesFor(pluggyAccountId, amountCents, date, 'PENDING');
        const pendingResult = matchBankLine(
          { fitid: tx.id, postedOn: date, amountCents: signed, memo: tx.description },
          pendingCandidates.map((c) => ({
            id: c.id,
            amountCents: c.amountCents,
            occurredOn: c.occurredOn,
            // Perna de destino da transferência é crédito nesta conta.
            type: (c.type === 'TRANSFER' && c.transferAccountId === link.localId
              ? 'INCOME'
              : c.type) as ExistingTx['type'],
            description: c.description,
            cardId: c.cardId,
            accountId: c.accountId,
          })),
          windowDays
        );
        if (pendingResult.status === 'MATCHED_AUTO' && pendingResult.txId) {
          const matched = pendingCandidates.find((c) => c.id === pendingResult.txId);
          items.push({
            ...base,
            status: 'TO_CONFIRM',
            matchedTxId: pendingResult.txId,
            reason: '',
            similarTx: matched ? { description: matched.description ?? '', date: matched.occurredOn, amountCents: matched.amountCents } : null,
          });
          continue;
        }
        if (pendingResult.status === 'AMBIGUOUS') {
          const closest = pendingResult.candidates.reduce<ExistingTx | null>((best, c) => {
            if (!best) return c;
            return Math.abs(daysBetween(date, c.occurredOn)) < Math.abs(daysBetween(date, best.occurredOn)) ? c : best;
          }, null);
          items.push({
            ...base,
            status: 'AMBIGUOUS',
            reason: 'Dois ou mais lançamentos previstos com o mesmo valor e data — confira antes de importar',
            similarTx: closest ? { description: closest.description ?? '', date: closest.occurredOn, amountCents: closest.amountCents } : null,
          });
          continue;
        }

        // v112 — a linha pode ser a parcela de um plano que já existe
        // (cartão ou conta: o parcelamento em conta não casava e a linha
        // entrava de novo como lançamento novo). v151: a lista inclui as
        // parcelas já pagas, então a linha do banco casa com a parcela
        // já baixada no Fluxo e cai em "Já existe" em vez de novo.
        // v176: a parcela em ABERTO cai em "a efetivar"; só a paga
        // continua em "Já existe" como hoje.
        if (installments.length > 0) {
          const inst = matchCardInstallment(
            { fitid: tx.id, postedOn: date, amountCents: signed, memo: tx.description },
            installments,
            windowDays
          );
          if (inst.status === 'MATCHED_AUTO' && inst.installmentId) {
            const row = installments.find((i) => i.id === inst.installmentId);
            if (row?.status === 'PENDING') {
              items.push({
                ...base,
                status: 'TO_CONFIRM',
                installmentId: inst.installmentId,
                installmentLabel: row ? `Parcela ${row.sequenceNumber}/${row.totalInstallments} — ${row.description}` : inst.reason,
                reason: '',
              });
              continue;
            }
            items.push({
              ...base,
              status: 'INSTALLMENT_MATCHED',
              installmentId: inst.installmentId,
              installmentLabel: row ? `Parcela ${row.sequenceNumber}/${row.totalInstallments} — ${row.description}` : inst.reason,
              reason: inst.reason,
            });
            continue;
          }
        }

        // v174 — a linha pode ser o TOTAL DO MÊS de um grupo consolidado
        // quitado (ex.: financiamento/aluguel: várias linhas somam o valor
        // da linha do banco, e nenhuma linha sozinha tem esse valor). Só
        // grupos da mesma conta/cartão, com o total exato do mês da linha
        // e tudo pago no Fluxo; dois grupos empatados ficam ambíguos.
        // v182 — grupo em ABERTO com o total exato vira "A efetivar"
        // (mesma regra de valor exato e mesma conta/cartão; efetivar dá
        // baixa em todos os itens pendentes do mês do grupo).
        const month = date.slice(0, 7);
        const groupTotals = await groupTotalsForMonth(month);
        const sameLink = (g: PaidGroupMonthTotal) =>
          g.signedCents === signed &&
          (link.kind === 'account' ? g.accountId === link.localId : g.cardId === link.localId);
        const totals = groupTotals.paid.filter(sameLink);
        if (totals.length === 1) {
          const g = totals[0];
          items.push({
            ...base,
            status: 'MATCHED_AUTO',
            matchedTxId: g.groupId,
            reason: `Grupo ${g.description} · ${monthShortSlash(month)} — total do mês`,
          });
          continue;
        }
        if (totals.length > 1) {
          items.push({
            ...base,
            status: 'AMBIGUOUS',
            reason: `Dois grupos com o mesmo total em ${monthShortSlash(month)} — confira antes de importar`,
          });
          continue;
        }
        const openTotals = groupTotals.open.filter(sameLink);
        if (openTotals.length === 1) {
          const g = openTotals[0];
          items.push({
            ...base,
            status: 'TO_CONFIRM',
            matchedTxId: g.groupId,
            groupId: g.groupId,
            groupMonth: month,
            reason: `Grupo ${g.description} · ${monthShortSlash(month)} — total do mês`,
          });
          continue;
        }
        if (openTotals.length > 1) {
          items.push({
            ...base,
            status: 'AMBIGUOUS',
            reason: `Dois grupos em aberto com o mesmo total em ${monthShortSlash(month)} — confira antes de importar`,
          });
          continue;
        }

        items.push({ ...base, status: 'NEW_TX', reason: 'Sem lançamento com esse valor e data' });
      }
    }

    items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return { items, bills };
  }

  /** v176 — efetiva o lançamento previsto (ou a parcela em aberto) que a
   *  linha do banco confirmou: dá baixa no lançamento/parcela em vez de
   *  criar um lançamento novo — o mesmo gesto do Fluxo (swipe à direita).
   *  Lançamento de conta fixa: vale só aquela ocorrência/mês (a baixa é
   *  na transação da ocorrência, sem mexer na regra nem nos próximos). */
  async confirmPending(item: PluggyReviewItem): Promise<void> {
    try {
      await this.confirmPendingOnce(item);
    } finally {
      this.invalidateSyncFlights();
    }
  }

  private async confirmPendingOnce(item: PluggyReviewItem): Promise<void> {
    if (item.groupId && item.groupMonth) {
      // v202 — só os itens DESTE MÊS mudam de data (para a data do movimento
      // do banco). Não mexe no grupo como um todo nem em parcelas futuras.
      await this.confirmGroupMonth(item.groupId, item.groupMonth, item.date);
      return;
    }
    if (item.installmentId) {
      await this.installments.setPaymentStatus(item.installmentId, true);
      return;
    }
    if (!item.matchedTxId) throw new Error('Nada previsto para efetivar neste item');
    // v202 — a data do lançamento passa a ser a data do movimento do banco:
    // o dinheiro entrou no dia do movimento, não no dia previsto. O
    // setPaymentStatus abaixo lê o lançamento de novo, então o movimento
    // financeiro já nasce com a data nova.
    const matched = await this.transactionsRepo.getById(item.matchedTxId);
    if (matched && matched.occurred_on !== item.date) {
      await this.db.runAsync(
        'UPDATE transactions SET occurred_on = ?, occurred_at = ? WHERE id = ?',
        [item.date, noonUtcIsoOf(item.date), item.matchedTxId]
      );
    }
    if (matched?.type === 'TRANSFER') {
      // Transferência programada: as duas pernas efetivam juntas, sem
      // mexer no saldo de novo além da efetivação.
      await this.transactions.setTransferStatus(item.matchedTxId, true);
      return;
    }
    await this.transactions.setPaymentStatus(item.matchedTxId, true);
  }

  /** v182 — efetiva o grupo em aberto: dá baixa em TODOS os itens
   *  pendentes do mês do grupo (linhas à vista + ocorrências de fixas em
   *  conta + parcelas em conta), tudo ou nada numa transação só — a MESMA
   *  mecânica do "efetivar grupo" do Fluxo (toggleGroupPayment). Itens de
   *  CARTÃO não entram (são pagos pela fatura, ciclo próprio). */
  async confirmGroupMonth(groupId: string, month: string, bankDate?: string): Promise<void> {
    const rows = await this.transactions.listFlow(month);
    const built = await buildGroupMonths(this.db, month, rows as unknown as FlowTx[]);
    const grp = built.gm[groupId];
    if (!grp) throw new Error('Grupo não encontrado neste mês');
    const children = built.childrenByGroup[groupId] ?? [];
    const { txs, insts } = groupStatusItems(grp, children);
    const pendingTxs = txs.filter((t) => t.status !== 'CONFIRMED');
    const pendingInsts = insts.filter((i) => i.status !== 'PAID');
    if (pendingTxs.length === 0 && pendingInsts.length === 0) throw new Error('Grupo já está efetivado');
    await this.db.transactionAsync(async () => {
      // v202 — só os itens DESTE MÊS mudam de data (para a data do movimento
      // do banco): o cabeçalho, as linhas pendentes e as parcelas pendentes
      // deste mês. Não usa updateGroupHeader — ele mexeria no grupo inteiro
      // (fixas e parcelas futuras). Só vale quando a data do banco foi dada.
      if (bankDate) {
        if (grp.header.occurred_on !== bankDate) {
          await this.db.runAsync(
            'UPDATE transactions SET occurred_on = ?, occurred_at = ? WHERE id = ?',
            [bankDate, noonUtcIsoOf(bankDate), grp.header.id]
          );
        }
        for (const t of pendingTxs) {
          if (t.occurred_on !== bankDate) {
            await this.db.runAsync(
              'UPDATE transactions SET occurred_on = ?, occurred_at = ? WHERE id = ?',
              [bankDate, noonUtcIsoOf(bankDate), t.id]
            );
          }
        }
        for (const i of pendingInsts) {
          if (i.dueDate !== bankDate) {
            await this.db.runAsync('UPDATE installments SET due_date = ? WHERE id = ?', [bankDate, i.installmentId]);
          }
        }
      }
      for (const t of pendingTxs) await this.transactions.setPaymentStatus(t.id, true);
      for (const i of pendingInsts) await this.installments.setPaymentStatus(i.installmentId, true);
    });
  }

  /** Importa os itens revisados que o usuário confirmou. Idempotente por
   *  (source_system='PLUGGY', external_ref_id) — reimportar não duplica. */
  async importReviewed(
    selected: Array<{ item: PluggyReviewItem; categoryId: string | null }>
  ): Promise<{ created: number; skipped: number; errors: string[] }> {
    let created = 0;
    let skipped = 0;
    const errors: string[] = [];

    // Uma transação externa só (antes: uma por item, cada uma com seu
    // BEGIN/COMMIT): dentro dela, cada item roda no seu savepoint —
    // item que falha desfaz só ele, os demais importam (falha parcial).
    // O rebuild da fatura continua por item dentro do createCardExpense
    // (adiar para o fim exige mexer no TransactionService — fora daqui).
    await this.db.transactionAsync(async () => {
      // Idempotência numa consulta só (blocos de 400 referências), em vez
      // de 2 consultas por item: formato v110 (extrato bancário_* + 'PLUGGY:<id>') e
      // legado ('PLUGGY' + id). Dentro da transação: ninguém importa no
      // meio entre a consulta e a criação.
      const refs = [
        ...new Set(selected.flatMap(({ item }) => [pluggyRef(item.key), item.key])),
      ];
      const imported = new Set<string>();
      for (let i = 0; i < refs.length; i += 400) {
        const block = refs.slice(i, i + 400);
        const rows = await this.db.getAllAsync<{ source_system: string; external_ref_id: string }>(
          `SELECT source_system, external_ref_id FROM transactions
            WHERE source_system IN ('OFX_BANK', 'OFX_CARD', 'PLUGGY')
              AND external_ref_id IN (${block.map(() => '?').join(', ')})`,
          block
        );
        for (const row of rows) imported.add(`${row.source_system}|${row.external_ref_id}`);
      }

      for (const { item, categoryId } of selected) {
        const refKey = `${pluggySourceFor(item.localKind)}|${pluggyRef(item.key)}`;
        if (imported.has(refKey) || imported.has(`PLUGGY|${item.key}`)) {
          skipped++;
          continue;
        }
        try {
          await this.db.transactionAsync(async () => {
            if (item.localKind === 'card') {
              await this.transactions.createCardExpense({
                description: item.description,
                amountCents: item.amountCents,
                date: item.date,
                categoryId,
                cardId: item.localId,
                source: pluggySourceFor(item.localKind),
                externalRefId: pluggyRef(item.key),
                referenceMonth: item.referenceMonth,
              });
            } else if (item.pluggyTx.type === 'DEBIT') {
              await this.transactions.createAccountExpense({
                description: item.description,
                amountCents: item.amountCents,
                date: item.date,
                categoryId,
                accountId: item.localId,
                source: pluggySourceFor(item.localKind),
                externalRefId: pluggyRef(item.key),
              });
            } else {
              await this.transactions.createAccountIncome({
                description: item.description,
                amountCents: item.amountCents,
                date: item.date,
                categoryId,
                accountId: item.localId,
                source: pluggySourceFor(item.localKind),
                externalRefId: pluggyRef(item.key),
              });
            }
          });
          created++;
          // Duplicado dentro do mesmo lote: o segundo vira skipped.
          imported.add(refKey);
          imported.add(`PLUGGY|${item.key}`);
        } catch (err) {
          errors.push(`${item.description}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    });
    this.invalidateSyncFlights();
    return { created, skipped, errors };
  }

  /** v107 — SINCRONIZAÇÃO em 1 toque: busca o período desde a última
   *  sincronização (ou 30 dias, na primeira vez) e importa sozinha só os
   *  itens NOVOS, com a categoria sugerida (ou sem categoria). Ambíguos e
   *  já conciliados NÃO entram sozinhos — o usuário decide na revisão.
   *  Idempotente: re-sincronizar não duplica nada (id externo). Os saldos
   *  seguem dos lançamentos criados, como no lançamento manual — o Fluxo
   *  mostra tudo sem mais nada a fazer. */
  async syncNow(
    categories: Array<{ id: string; name: string; direction: string | null }>,
    /** Revisão já buscada (ex.: syncAll do Salvar em Bancos): se ela cobre
     *  a janela do syncNow, reaproveita filtrando pela data — sem buscar
     *  tudo de novo na rede (era sync 2× no mesmo toque). Janela maior que
     *  a buscada (última sincronização antiga) busca como antes. */
    prefetched?: { items: PluggyReviewItem[]; dateFrom: string }
  ): Promise<{ created: number; already: number; matched: number; ambiguous: number; errors: string[] }> {
    const lastSync = await this.getLastSyncAt();
    const dateTo = todaySP();
    const dateFrom = lastSync ? addDays(lastSync.slice(0, 10), -3) : addDays(dateTo, -30);
    let items: PluggyReviewItem[];
    if (prefetched && prefetched.dateFrom <= dateFrom) {
      // Mesmo erro do fetchReview quando não há vínculo nenhum.
      if (Object.keys(await this.getAccountLinks()).length === 0) {
        throw new Error('Nenhuma conta vinculada — ligue as contas em Ajustes → Bancos');
      }
      items = prefetched.items.filter((i) => i.date >= dateFrom && i.date <= dateTo);
    } else {
      items = (await this.fetchReview(dateFrom, dateTo, categories, { force: true })).items;
    }
    const novos = items.filter((i) => i.status === 'NEW_TX');
    const res = await this.importReviewed(
      novos.map((item) => ({ item, categoryId: item.suggestedCategoryId }))
    );
    // Só avança a última sincronização sem erro: com erro, os que falharam
    // seguem dentro da janela na próxima vez (v110).
    if (res.errors.length === 0) await this.setLastSyncAt(nowIso());
    return {
      created: res.created,
      already: items.filter((i) => i.status === 'ALREADY_IMPORTED').length + res.skipped,
      matched: items.filter((i) => i.status === 'MATCHED_AUTO' || i.status === 'INSTALLMENT_MATCHED').length,
      ambiguous: items.filter((i) => i.status === 'AMBIGUOUS').length,
      errors: res.errors,
    };
  }
}

export interface PluggyReview {
  items: PluggyReviewItem[];
  bills: Array<{ accountId: string; localLabel: string; bills: PluggyBill[] }>;
}

/** v170 — tudo que a sincronização unificada (syncAll) busca de uma vez. */
export interface PluggySyncAllResult {
  /** true quando veio do TTL (memória ou persistido): accounts e
   *  investments vêm vazios — revisão e saldo guardado dos vínculos
   *  são a fonte (bolinha/investimento da Início). */
  cached?: boolean;
  accounts: PluggyAccount[];
  /** itemIds que falharam na busca de contas (v135) — a tela traduz para o nome do banco. */
  failedItemIds: string[];
  investments: PluggyInvestment[];
  review: PluggyReview;
}

export interface PluggyReviewItem {
  key: string;
  pluggyTx: PluggyTransaction;
  localKind: 'account' | 'card';
  localId: string;
  localLabel: string;
  amountCents: number;
  date: string;
  description: string;
  status: 'ALREADY_IMPORTED' | 'MATCHED_AUTO' | 'AMBIGUOUS' | 'NEW_TX' | 'INSTALLMENT_MATCHED' | 'DISMISSED' | 'TO_CONFIRM';
  matchedTxId: string | null;
  installmentId: string | null;
  installmentLabel: string | null;
  /** v182 — grupo em aberto a efetivar: id do cabeçalho e mês do total. */
  groupId?: string | null;
  groupMonth?: string | null;
  suggestedCategoryId: string | null;
  /** v136 — o lançamento parecido (só no AMBIGUOUS), para o "Parece com:". */
  similarTx?: { description: string; date: string; amountCents: number } | null;
  reason: string;
  referenceMonth?: string;
}
