/**
 * DriveBackupService — backup automático no Google Drive (appDataFolder),
 * criptografado no aparelho com a senha do usuário.
 *
 * Princípios (pedido do Tiago):
 *  - A cópia sai do aparelho já criptografada (AES-256-GCM, chave derivada
 *    da senha por PBKDF2-HMAC-SHA256). O Google só guarda bytes ilegíveis;
 *    sem a senha ninguém restaura — nem o app.
 *  - appDataFolder: pasta oculta do próprio app no Drive do usuário.
 *    Não aparece no Drive dele e nenhum outro app enxerga.
 *  - Rotação: 30 cópias automáticas (`myfinance-auto-…`) e 12 JSONs
 *    mensais legíveis (`myfinance-dados-AAAA-MM.json`). A rotação só
 *    apaga arquivos com esses prefixos, e só DEPOIS de a cópia nova
 *    estar confirmada no Drive. Falha nunca trava o app nem apaga nada.
 *  - O token OAuth vem de fora (módulo nativo): `getAccessToken` injetado.
 *    Este arquivo não conhece login, não guarda token e nunca o inclui
 *    em mensagem de erro.
 *
 * Formato da cópia criptografada (versionado, tudo big-endian):
 *   [0..3]   magic "MFDB"
 *   [4]      versão do formato (1)
 *   [5..8]   iterações do PBKDF2 (uint32) — gravado para poder subir
 *            o custo no futuro sem quebrar cópias antigas
 *   [9..24]  salt (16 bytes aleatórios, novo a cada cópia)
 *   [25..36] nonce do GCM (12 bytes aleatórios, novo a cada cópia)
 *   [37..]   ciphertext + tag GCM (16 bytes no fim)
 * O cabeçalho inteiro entra como AAD do GCM: adulterar salt/nonce/
 * iterações faz a autenticação falhar, igual a senha errada.
 *
 * Dependências: @noble/ciphers e @noble/hashes (v2 — os exports do
 * pacote exigem o sufixo `.js` nos imports) e expo-crypto (aleatoriedade).
 * Sem Buffer/atob/btoa: base64 e UTF-8 são implementados aqui (Hermes).
 */

import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2, pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { getRandomBytes } from 'expo-crypto';

// ---------------------------------------------------------------------------
// Constantes e tipos públicos
// ---------------------------------------------------------------------------

/** Prefixo das cópias automáticas criptografadas (rotação: 30). */
export const DRIVE_AUTO_PREFIX = 'myfinance-auto-';
/** Prefixo do JSON mensal legível (rotação: 12). */
export const DRIVE_JSON_PREFIX = 'myfinance-dados-';
/** Cópias automáticas mantidas no Drive. */
export const DRIVE_KEEP_AUTO = 30;
/** JSONs mensais mantidos no Drive. */
export const DRIVE_KEEP_JSON = 12;
/**
 * Iterações do PBKDF2-HMAC-SHA256 para cópias novas.
 * Medido nesta máquina (Node): ~0,7s só a derivação; no celular (Hermes)
 * tende a 1,5–3s. Por isso existem as variantes Async (cedem a thread)
 * e o valor vai gravado no cabeçalho — subir depois não quebra o passado.
 */
export const PBKDF2_ITERATIONS = 210_000;

const MAGIC = [0x4d, 0x46, 0x44, 0x42]; // "MFDB"
const FORMAT_VERSION = 1;
const SALT_LEN = 16;
const NONCE_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = 4 + 1 + 4 + SALT_LEN + NONCE_LEN; // 37
/** Teto ao ler: cabeçalho adulterado não pode travar o aparelho derivando. */
const MAX_ITERATIONS = 2_000_000;

const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';

/** Erro deste serviço. `status` = HTTP do Drive, quando houver. */
export class DriveBackupError extends Error {
  readonly status?: number;
  readonly code?: string;
  constructor(message: string, opts?: { status?: number; code?: string; cause?: unknown }) {
    super(message);
    this.name = 'DriveBackupError';
    this.status = opts?.status;
    this.code = opts?.code;
    if (opts?.cause !== undefined) (this as { cause?: unknown }).cause = opts.cause;
  }
}

/** Arquivo listado no appDataFolder. `size` em bytes (0 se o Drive omitir). */
export interface DriveCopy {
  id: string;
  name: string;
  createdTime: string; // ISO 8601, como o Drive devolve
  size: number;
  mimeType?: string;
}

export interface RotateResult {
  /** Excedentes apagados nesta rotação. */
  deleted: DriveCopy[];
  /** Excedentes que não deu para apagar (ficam para a próxima rotação). */
  failed: { copy: DriveCopy; error: string }[];
}

export interface DriveBackupDeps {
  /**
   * Token OAuth do Google (módulo nativo). `interactive=false` nunca pode
   * abrir tela de login (backup em segundo plano); devolve null sem token.
   */
  getAccessToken: (interactive: boolean) => Promise<string | null>;
  /** Lê arquivo local como base64 (ex.: expo-file-system). */
  readFileBase64: (path: string) => Promise<string>;
  /** Grava arquivo local a partir de base64 (ex.: expo-file-system). */
  writeFileBase64: (path: string, base64: string) => Promise<void>;
  /**
   * Apaga arquivo local. Reservado: hoje este serviço não cria temporário
   * local nenhum e, por princípio, falha nunca apaga arquivo do usuário.
   */
  deleteFile?: (path: string) => Promise<void>;
  /** Hoje em São Paulo, 'YYYY-MM-DD' (valor ou função — função não envelhece). */
  hojeSP: string | (() => string);
  /** fetch alternativo (testes). Padrão: fetch global. */
  fetchFn?: typeof fetch;
  /** Aleatoriedade alternativa (testes). Padrão: expo-crypto. */
  randomBytes?: (byteCount: number) => Uint8Array;
  /** Timeout por requisição ao Drive, ms. Padrão 120s (upload/download). */
  timeoutMs?: number;
}

export interface EncryptOptions {
  /** Iterações do PBKDF2 (padrão PBKDF2_ITERATIONS). */
  iterations?: number;
  /** Aleatoriedade alternativa (testes). Padrão: expo-crypto. */
  randomBytes?: (byteCount: number) => Uint8Array;
}

// ---------------------------------------------------------------------------
// Criptografia (pura, sem rede e sem arquivo)
// ---------------------------------------------------------------------------

function random(byteCount: number, opts?: EncryptOptions): Uint8Array {
  const bytes = opts?.randomBytes ? opts.randomBytes(byteCount) : getRandomBytes(byteCount);
  if (bytes.length !== byteCount) {
    throw new DriveBackupError('Falha ao gerar aleatoriedade para criptografar a cópia.', {
      code: 'aleatoriedade',
    });
  }
  return bytes;
}

function buildHeader(iterations: number, salt: Uint8Array, nonce: Uint8Array): Uint8Array {
  const header = new Uint8Array(HEADER_LEN);
  header.set(MAGIC, 0);
  header[4] = FORMAT_VERSION;
  header[5] = (iterations >>> 24) & 0xff;
  header[6] = (iterations >>> 16) & 0xff;
  header[7] = (iterations >>> 8) & 0xff;
  header[8] = iterations & 0xff;
  header.set(salt, 9);
  header.set(nonce, 9 + SALT_LEN);
  return header;
}

interface ParsedHeader {
  iterations: number;
  salt: Uint8Array;
  nonce: Uint8Array;
  header: Uint8Array;
  ciphertext: Uint8Array;
}

function parseHeader(blob: Uint8Array): ParsedHeader {
  const invalid = (msg: string) => new DriveBackupError(msg, { code: 'formato-invalido' });
  if (blob.length < HEADER_LEN + TAG_LEN) {
    throw invalid('Este arquivo não é uma cópia criptografada do MyFinance (arquivo curto demais).');
  }
  for (let i = 0; i < MAGIC.length; i++) {
    if (blob[i] !== MAGIC[i]) {
      throw invalid('Este arquivo não é uma cópia criptografada do MyFinance (formato não reconhecido).');
    }
  }
  const version = blob[4];
  if (version !== FORMAT_VERSION) {
    throw new DriveBackupError(
      `Esta cópia usa um formato mais novo (versão ${version}). Atualize o MyFinance para restaurá-la.`,
      { code: 'versao-desconhecida' }
    );
  }
  const iterations = ((blob[5] << 24) | (blob[6] << 16) | (blob[7] << 8) | blob[8]) >>> 0;
  if (iterations < 1 || iterations > MAX_ITERATIONS) {
    throw invalid('Esta cópia está danificada (parâmetros de criptografia inválidos). Nada foi alterado.');
  }
  return {
    iterations,
    salt: blob.slice(9, 9 + SALT_LEN),
    nonce: blob.slice(9 + SALT_LEN, HEADER_LEN),
    header: blob.slice(0, HEADER_LEN),
    ciphertext: blob.slice(HEADER_LEN),
  };
}

/** True se os bytes têm cara de cópia criptografada deste formato. */
export function looksLikeEncryptedBackup(blob: Uint8Array): boolean {
  try {
    parseHeader(blob);
    return true;
  } catch {
    return false;
  }
}

function assertPassword(password: string): void {
  if (!password) {
    throw new DriveBackupError('Informe uma senha para criptografar a cópia.', { code: 'sem-senha' });
  }
}

function seal(plain: Uint8Array, key: Uint8Array, header: Uint8Array, nonce: Uint8Array): Uint8Array {
  try {
    const ciphertext = gcm(key, nonce, header).encrypt(plain);
    const blob = new Uint8Array(HEADER_LEN + ciphertext.length);
    blob.set(header, 0);
    blob.set(ciphertext, HEADER_LEN);
    return blob;
  } finally {
    key.fill(0);
  }
}

function open(parsed: ParsedHeader, key: Uint8Array): Uint8Array {
  try {
    return gcm(key, parsed.nonce, parsed.header).decrypt(parsed.ciphertext);
  } catch {
    // GCM não distingue senha errada de arquivo adulterado — e nem deve.
    throw new DriveBackupError('Senha incorreta (ou a cópia está danificada). Nada foi alterado.', {
      code: 'senha-incorreta',
    });
  } finally {
    key.fill(0);
  }
}

/**
 * Criptografa bytes com a senha (AES-256-GCM + PBKDF2-HMAC-SHA256).
 * Síncrono e pesado (~segundos no celular): prefira `encryptBytesAsync`
 * em qualquer caminho que possa travar a tela.
 */
export function encryptBytes(plain: Uint8Array, password: string, opts?: EncryptOptions): Uint8Array {
  assertPassword(password);
  const iterations = opts?.iterations ?? PBKDF2_ITERATIONS;
  const salt = random(SALT_LEN, opts);
  const nonce = random(NONCE_LEN, opts);
  const key = pbkdf2(sha256, password, salt, { c: iterations, dkLen: 32 });
  return seal(plain, key, buildHeader(iterations, salt, nonce), nonce);
}

/** Igual a `encryptBytes`, mas a derivação da chave cede a thread. */
export async function encryptBytesAsync(
  plain: Uint8Array,
  password: string,
  opts?: EncryptOptions
): Promise<Uint8Array> {
  assertPassword(password);
  const iterations = opts?.iterations ?? PBKDF2_ITERATIONS;
  const salt = random(SALT_LEN, opts);
  const nonce = random(NONCE_LEN, opts);
  const key = await pbkdf2Async(sha256, password, salt, { c: iterations, dkLen: 32 });
  return seal(plain, key, buildHeader(iterations, salt, nonce), nonce);
}

/**
 * Descriptografa uma cópia. Senha errada (ou cópia danificada) lança
 * DriveBackupError com mensagem clara em português — nada é devolvido
 * pela metade.
 */
export function decryptBytes(blob: Uint8Array, password: string): Uint8Array {
  const parsed = parseHeader(blob);
  const key = pbkdf2(sha256, password ?? '', parsed.salt, { c: parsed.iterations, dkLen: 32 });
  return open(parsed, key);
}

/** Igual a `decryptBytes`, mas a derivação da chave cede a thread. */
export async function decryptBytesAsync(blob: Uint8Array, password: string): Promise<Uint8Array> {
  const parsed = parseHeader(blob);
  const key = await pbkdf2Async(sha256, password ?? '', parsed.salt, {
    c: parsed.iterations,
    dkLen: 32,
  });
  return open(parsed, key);
}

// ---------------------------------------------------------------------------
// Base64 e UTF-8 sem Buffer (Hermes), em blocos para arquivo grande
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REVERSE: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_REVERSE[B64[i]] = i;

export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const CHUNK = 3 * 16384; // múltiplo de 3: padding só no fim
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(start + CHUNK, bytes.length);
    let out = '';
    let i = start;
    for (; i + 2 < end; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
    }
    const rest = end - i;
    if (rest === 1) {
      const n = bytes[i] << 16;
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + '==';
    } else if (rest === 2) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + '=';
    }
    parts.push(out);
  }
  return parts.join('');
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const body = padding ? clean.slice(0, -padding) : clean;
  const out = new Uint8Array(Math.floor((body.length * 6) / 8));
  let acc = 0;
  let accBits = 0;
  let pos = 0;
  for (let i = 0; i < body.length; i++) {
    const value = B64_REVERSE[body[i]];
    if (value === undefined) {
      throw new DriveBackupError('Arquivo local em base64 inválido; cópia não enviada.', {
        code: 'base64-invalido',
      });
    }
    acc = (acc << 6) | value;
    accBits += 6;
    if (accBits >= 8) {
      accBits -= 8;
      out[pos++] = (acc >> accBits) & 0xff;
    }
  }
  return pos === out.length ? out : out.slice(0, pos);
}

/** UTF-8 sem TextEncoder (JSON mensal tem acento; nome de arquivo, não). */
export function utf8ToBytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000)
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
  }
  return Uint8Array.from(bytes);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    let code: number;
    let len: number;
    if (b < 0x80) { code = b; len = 1; }
    else if ((b & 0xe0) === 0xc0) { code = b & 0x1f; len = 2; }
    else if ((b & 0xf0) === 0xe0) { code = b & 0x0f; len = 3; }
    else if ((b & 0xf8) === 0xf0) { code = b & 0x07; len = 4; }
    else { code = 0xfffd; len = 1; }
    if (len > 1) {
      if (i + len > bytes.length) { code = 0xfffd; len = bytes.length - i; }
      else {
        for (let j = 1; j < len; j++) code = (code << 6) | (bytes[i + j] & 0x3f);
      }
    }
    i += len;
    chunk += code <= 0xffff
      ? String.fromCharCode(code)
      : String.fromCharCode(0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff));
    if (chunk.length >= 16384) { parts.push(chunk); chunk = ''; }
  }
  parts.push(chunk);
  return parts.join('');
}

// ---------------------------------------------------------------------------
// Nomes das cópias
// ---------------------------------------------------------------------------

/**
 * Nome da cópia automática: `myfinance-auto-2026-12-25-230510.enc`
 * (data de hoje em SP + hora em SP). Dois envios no mesmo segundo geram
 * nomes iguais com ids diferentes — o Drive aceita e a rotação ordena
 * pela data de criação, então é inofensivo.
 */
export function autoCopyName(hojeSP: string, agora: Date = new Date()): string {
  // SP é UTC-3 fixo (sem horário de verão), mesmo critério de lib/dates.
  const sp = new Date(agora.getTime() - 3 * 3600 * 1000);
  const hhmmss = sp.toISOString().slice(11, 19).replace(/:/g, '');
  return `${DRIVE_AUTO_PREFIX}${hojeSP}-${hhmmss}.enc`;
}

/** Nome do JSON mensal: `myfinance-dados-2026-12.json`. */
export function monthlyJsonName(hojeSP: string): string {
  return `${DRIVE_JSON_PREFIX}${hojeSP.slice(0, 7)}.json`;
}

// ---------------------------------------------------------------------------
// Serviço (Drive + fluxos completos)
// ---------------------------------------------------------------------------

export class DriveBackupService {
  constructor(private deps: DriveBackupDeps) {}

  private hoje(): string {
    return typeof this.deps.hojeSP === 'function' ? this.deps.hojeSP() : this.deps.hojeSP;
  }

  private async token(interactive: boolean): Promise<string> {
    const token = await this.deps.getAccessToken(interactive);
    if (!token) {
      throw new DriveBackupError(
        interactive
          ? 'Não foi possível conectar ao Google Drive (login cancelado ou sem permissão).'
          : 'Sem conexão com o Google Drive no momento; a cópia fica para a próxima vez.',
        { code: 'sem-token' }
      );
    }
    return token;
  }

  /** fetch com timeout e erro em português. Token vai só no cabeçalho. */
  private async request(
    accessToken: string,
    url: string,
    init: { method: string; headers?: Record<string, string>; body?: Uint8Array },
    acao: string
  ): Promise<Response> {
    const fetchFn = this.deps.fetchFn ?? ((input: RequestInfo, i?: RequestInit) => fetch(input, i));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.deps.timeoutMs ?? 120_000);
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: init.method,
        headers: { Authorization: `Bearer ${accessToken}`, ...init.headers },
        body: init.body as BodyInit | undefined,
        signal: ctrl.signal,
      });
    } catch (err) {
      const aborted = err instanceof Error && err.name === 'AbortError';
      throw new DriveBackupError(
        aborted
          ? `O Google Drive demorou demais para ${acao}. Nada foi apagado; tente de novo.`
          : `Sem conexão com o Google Drive para ${acao}. Nada foi apagado; tente de novo.`,
        { code: aborted ? 'timeout' : 'sem-conexao', cause: err }
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      // Mensagem do Google ajuda a diagnosticar; token nunca entra aqui.
      let detail = '';
      try {
        const text = await res.text();
        const parsed = JSON.parse(text) as { error?: { message?: string } };
        if (parsed?.error?.message) detail = ` (${parsed.error.message.slice(0, 200)})`;
      } catch {
        // corpo ilegível: fica só o status
      }
      throw new DriveBackupError(`O Google Drive respondeu ${res.status} ao ${acao}.${detail}`, {
        status: res.status,
        code: 'http',
      });
    }
    return res;
  }

  /**
   * Sobe bytes para o appDataFolder (multipart). Devolve o id criado.
   * Não apaga nem substitui nada: nome repetido vira arquivo novo.
   */
  async uploadEncrypted(
    accessToken: string,
    name: string,
    bytes: Uint8Array,
    mimeType: string = 'application/octet-stream'
  ): Promise<string> {
    const boundary = `mf-${bytesToHex(random(16, { randomBytes: this.deps.randomBytes }))}`;
    const metadata = JSON.stringify({ name, parents: ['appDataFolder'], mimeType });
    const head = utf8ToBytes(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
    );
    const tail = utf8ToBytes(`\r\n--${boundary}--\r\n`);
    const body = new Uint8Array(head.length + bytes.length + tail.length);
    body.set(head, 0);
    body.set(bytes, head.length);
    body.set(tail, head.length + bytes.length);

    const res = await this.request(
      accessToken,
      `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
      'enviar a cópia'
    );
    const data = (await res.json()) as { id?: string };
    if (!data?.id) {
      throw new DriveBackupError('O Google Drive não confirmou o envio da cópia.', { code: 'sem-id' });
    }
    return data.id;
  }

  /**
   * Lista cópias do appDataFolder com o prefixo dado (padrão: automáticas),
   * mais novas primeiro. O filtro por prefixo é refeito aqui, byte a byte:
   * o `contains` do Drive é substring e poderia trazer arquivo alheio.
   */
  async listCopies(accessToken: string, prefix: string = DRIVE_AUTO_PREFIX): Promise<DriveCopy[]> {
    const copies: DriveCopy[] = [];
    let pageToken: string | undefined;
    do {
      const params = [
        'spaces=appDataFolder',
        `q=${encodeURIComponent("trashed = false and name contains 'myfinance-'")}`,
        `fields=${encodeURIComponent('nextPageToken,files(id,name,createdTime,size,mimeType)')}`,
        `orderBy=${encodeURIComponent('createdTime desc')}`,
        'pageSize=100',
      ];
      if (pageToken) params.push(`pageToken=${encodeURIComponent(pageToken)}`);
      const res = await this.request(
        accessToken,
        `${DRIVE_FILES_URL}?${params.join('&')}`,
        { method: 'GET' },
        'listar as cópias'
      );
      const data = (await res.json()) as {
        nextPageToken?: string;
        files?: { id: string; name: string; createdTime: string; size?: string; mimeType?: string }[];
      };
      for (const f of data.files ?? []) {
        if (!f.name.startsWith(prefix)) continue;
        copies.push({
          id: f.id,
          name: f.name,
          createdTime: f.createdTime,
          size: f.size ? parseInt(f.size, 10) || 0 : 0,
          mimeType: f.mimeType,
        });
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
    copies.sort((a, b) => {
      const byTime = Date.parse(b.createdTime) - Date.parse(a.createdTime);
      return byTime !== 0 && !Number.isNaN(byTime) ? byTime : b.name.localeCompare(a.name);
    });
    return copies;
  }

  /** Baixa os bytes de uma cópia pelo id. */
  async downloadCopy(accessToken: string, id: string): Promise<Uint8Array> {
    const res = await this.request(
      accessToken,
      `${DRIVE_FILES_URL}/${encodeURIComponent(id)}?alt=media`,
      { method: 'GET' },
      'baixar a cópia'
    );
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Apaga um arquivo do Drive pelo id. Só a rotação chama isto. */
  async deleteCopy(accessToken: string, id: string): Promise<void> {
    await this.request(
      accessToken,
      `${DRIVE_FILES_URL}/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      'apagar cópia antiga'
    );
  }

  private async rotatePrefix(
    accessToken: string,
    prefix: string,
    keep: number,
    result: RotateResult
  ): Promise<void> {
    const copies = await this.listCopies(accessToken, prefix);
    // copies já vem mais-nova-primeiro e só com o prefixo exato.
    for (const copy of copies.slice(keep)) {
      try {
        await this.deleteCopy(accessToken, copy.id);
        result.deleted.push(copy);
      } catch (err) {
        // Excedente que não apagou fica para a próxima rotação.
        result.failed.push({ copy, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  /**
   * Rotação: mantém as `keep` automáticas mais novas (padrão 30) e os
   * `keepJson` JSONs mensais mais novos (padrão 12; null desliga o JSON).
   * Só apaga nomes com os prefixos do MyFinance — qualquer outro arquivo
   * do appDataFolder é intocável aqui. `keep` menor que 1 é recusado:
   * rotação nunca pode virar "apagar tudo".
   */
  async rotate(
    accessToken: string,
    keep: number = DRIVE_KEEP_AUTO,
    keepJson: number | null = DRIVE_KEEP_JSON
  ): Promise<RotateResult> {
    if (!Number.isInteger(keep) || keep < 1) {
      throw new DriveBackupError('Rotação recusada: é preciso manter pelo menos 1 cópia.', {
        code: 'rotacao-invalida',
      });
    }
    if (keepJson !== null && (!Number.isInteger(keepJson) || keepJson < 1)) {
      throw new DriveBackupError('Rotação recusada: é preciso manter pelo menos 1 JSON mensal.', {
        code: 'rotacao-invalida',
      });
    }
    const result: RotateResult = { deleted: [], failed: [] };
    await this.rotatePrefix(accessToken, DRIVE_AUTO_PREFIX, keep, result);
    if (keepJson !== null) await this.rotatePrefix(accessToken, DRIVE_JSON_PREFIX, keepJson, result);
    return result;
  }

  // -------------------------------------------------------------------------
  // Fluxos completos (usam as dependências injetadas)
  // -------------------------------------------------------------------------

  /**
   * Backup completo de um arquivo local (ex.: o .db do VACUUM INTO):
   * lê → criptografa com a senha → sobe → rotaciona. A rotação é
   * best-effort e só roda depois do envio confirmado; se ela falhar,
   * o backup continua válido e o erro volta em `rotateError`.
   * Sem token (interactive=false) lança DriveBackupError code 'sem-token'
   * para quem chama simplesmente pular esta rodada.
   */
  async backupFile(
    path: string,
    password: string,
    opts?: {
      interactive?: boolean;
      name?: string;
      rotate?: boolean;
      /** Etapa atual, para a tela mostrar andamento com número (2026-12-26:
       *  spinner sem número não diz se está acontecendo). O fetch do
       *  aparelho não expõe bytes enviados, então a etapa é o sinal honesto. */
      onStage?: (stage: 'autorizando' | 'criptografando' | 'enviando' | 'organizando') => void;
    }
  ): Promise<{ id: string; name: string; size: number; rotated?: RotateResult; rotateError?: string }> {
    opts?.onStage?.('autorizando');
    const accessToken = await this.token(opts?.interactive ?? false);
    opts?.onStage?.('criptografando');
    const plain = base64ToBytes(await this.deps.readFileBase64(path));
    const blob = await encryptBytesAsync(plain, password, { randomBytes: this.deps.randomBytes });
    const name = opts?.name ?? autoCopyName(this.hoje());
    opts?.onStage?.('enviando');
    const id = await this.uploadEncrypted(accessToken, name, blob);
    const out: { id: string; name: string; size: number; rotated?: RotateResult; rotateError?: string } = {
      id,
      name,
      size: blob.length,
    };
    if (opts?.rotate ?? true) {
      opts?.onStage?.('organizando');
      try {
        out.rotated = await this.rotate(accessToken);
      } catch (err) {
        out.rotateError = err instanceof Error ? err.message : String(err);
      }
    }
    return out;
  }

  /**
   * JSON mensal legível: sobe `myfinance-dados-AAAA-MM.json` se ainda não
   * existir o deste mês (sem `force`, mês já enviado é pulado — devolve
   * `skipped: true`). Com `force`, sobe outra cópia do mês; a rotação de
   * 12 cuida do excedente e a restauração deve pegar a mais nova.
   */
  async uploadMonthlyJson(
    json: string,
    opts?: { interactive?: boolean; force?: boolean }
  ): Promise<{ id: string | null; name: string; skipped: boolean; rotateError?: string }> {
    const accessToken = await this.token(opts?.interactive ?? false);
    const name = monthlyJsonName(this.hoje());
    if (!opts?.force) {
      const existing = await this.listCopies(accessToken, DRIVE_JSON_PREFIX);
      const sameMonth = existing.find((c) => c.name === name);
      if (sameMonth) return { id: sameMonth.id, name, skipped: true };
    }
    const id = await this.uploadEncrypted(accessToken, name, utf8ToBytes(json), 'application/json');
    const out: { id: string | null; name: string; skipped: boolean; rotateError?: string } = {
      id,
      name,
      skipped: false,
    };
    try {
      await this.rotate(accessToken);
    } catch (err) {
      out.rotateError = err instanceof Error ? err.message : String(err);
    }
    return out;
  }

  /** Lista automáticas e JSONs mensais com um token só (tela de restauração). */
  async listMyCopies(interactive: boolean = false): Promise<{ auto: DriveCopy[]; dados: DriveCopy[] }> {
    const accessToken = await this.token(interactive);
    const [auto, dados] = await Promise.all([
      this.listCopies(accessToken, DRIVE_AUTO_PREFIX),
      this.listCopies(accessToken, DRIVE_JSON_PREFIX),
    ]);
    return { auto, dados };
  }

  /** Baixa e descriptografa uma cópia automática. Senha errada lança e nada muda. */
  async downloadAndDecrypt(id: string, password: string, interactive: boolean = true): Promise<Uint8Array> {
    const accessToken = await this.token(interactive);
    const blob = await this.downloadCopy(accessToken, id);
    return decryptBytesAsync(blob, password);
  }

  /**
   * Restaura uma cópia para um arquivo local. Descriptografa TUDO antes de
   * escrever qualquer byte: senha errada não toca o destino. Grave num
   * caminho temporário, valide e só então troque pelo banco (mesmo padrão
   * do BackupService.restoreFrom) — aqui não se apaga nada.
   * Devolve o tamanho gravado, em bytes.
   */
  async restoreToFile(
    id: string,
    password: string,
    destPath: string,
    interactive: boolean = true
  ): Promise<number> {
    const plain = await this.downloadAndDecrypt(id, password, interactive);
    await this.deps.writeFileBase64(destPath, bytesToBase64(plain));
    return plain.length;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}
