/**
 * Backup cifrado automático (Grupo 6, 2027-01-01) — motor sem tela.
 *
 * A cópia do banco é cifrada NO APARELHO com a senha do usuário e só o
 * pacote fechado sobe para o mesmo Worker/KV gratuito da lista de
 * compras. A senha nunca sai do aparelho, nunca é gravada aqui e nunca
 * é logada; quem lê o servidor vê só bytes cifrados.
 *
 * Cifra: XChaCha20-Poly1305 (@noble/ciphers, já no app), chave de 32
 * bytes derivada da senha com scrypt (@noble/hashes, já no app).
 * Formato do pacote (cabeçalho autenticado como AAD — mexer em
 * qualquer byte dele faz a abertura falhar):
 *
 *   magic "MFEB" (4) · versão (1) · kdf=1 scrypt (1)
 *   N u32 BE (4) · r (1) · p (1)
 *   saltLen (1) · salt (16) · nonceLen (1) · nonce (24)
 *   ciphertext + tag Poly1305 (16)
 *
 * Gaveta no servidor: derivada da própria senha (scrypt com salt fixo
 * de domínio, separado do salt aleatório da cifra). Restaurar num
 * aparelho novo pede só a senha — sem código de recuperação para
 * guardar. Quem não sabe a senha não acha a gaveta nem baixa o pacote
 * para tentar adivinhar offline; quem sabe a senha já abriria o
 * pacote de qualquer jeito. Metade do material derivado vira o
 * endereço (id) e a outra metade vira o token de autenticação
 * (cabeçalho), então o endereço sozinho não basta.
 */

import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';

/** Mesmo Worker gratuito da lista (lista-sync/); rota própria /api/backup. */
export const BACKUP_SYNC_BASE = 'https://lista.tiagoj-moraes.workers.dev';

const MAGIC = [0x4d, 0x46, 0x45, 0x42]; // "MFEB"
const VERSION = 1;
const KDF_SCRYPT = 1;
const SALT_LEN = 16;
const NONCE_LEN = 24; // XChaCha20
const TAG_LEN = 16; // Poly1305
const KEY_LEN = 32;

/**
 * scrypt N=2^15, r=8, p=1: ~32 MiB de memória e fração de segundo em
 * JS puro — pesado para quem tenta adivinhar a senha, leve para o
 * backup diário no aparelho. Os parâmetros vão gravados no cabeçalho,
 * então dá para aumentar no futuro sem quebrar pacotes antigos.
 */
export const BACKUP_SCRYPT = { N: 32768, r: 8, p: 1 } as const;

/** Teto ao abrir pacote de fora: parâmetro absurdo não vira DoS. */
const MAX_SCRYPT_MEMORY = 256 * 1024 * 1024;

export class EncryptedBackupError extends Error {
  constructor(
    public code: 'formato' | 'senha-ou-arquivo' | 'senha-curta' | 'servidor',
    message: string,
  ) {
    super(message);
    this.name = 'EncryptedBackupError';
  }
}

export type RandomBytes = (len: number) => Uint8Array;

/**
 * Aleatório de verdade ou nada: Node tem getRandomValues, Hermes usa
 * expo-crypto (mesmo caminho de src/lib/id.ts). Sem fonte segura,
 * falha — salt/nonce com Math.random não é opção.
 */
function defaultRandomBytes(len: number): Uint8Array {
  const g = globalThis as unknown as {
    crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array };
  };
  if (g.crypto?.getRandomValues) {
    return g.crypto.getRandomValues(new Uint8Array(len));
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ExpoCrypto = require('expo-crypto');
    if (ExpoCrypto?.getRandomBytes) return ExpoCrypto.getRandomBytes(len) as Uint8Array;
  } catch {
    // cai para o erro abaixo
  }
  throw new Error('Sem fonte segura de aleatório neste aparelho');
}

/** UTF-8 sem TextEncoder (Hermes), mesmo desenho de listaSync. */
function utf8ToBytes(text: string): Uint8Array {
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
        0x80 | (code & 0x3f),
      );
  }
  return Uint8Array.from(bytes);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REVERSE: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_REVERSE[B64[i]] = i;

/** Base64 em blocos (arquivo de MBs), sem Buffer — transporte do Worker. */
export function backupBytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const CHUNK = 3 * 16384;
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

export function backupBase64ToBytes(text: string): Uint8Array {
  const clean = text.trim();
  if (clean.length % 4 !== 0) {
    throw new EncryptedBackupError('formato', 'Pacote de backup incompleto.');
  }
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - padding);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const vals: number[] = [];
    for (let j = 0; j < 4; j++) {
      const ch = clean[i + j];
      if (ch === '=') vals.push(0);
      else {
        const v = B64_REVERSE[ch];
        if (v === undefined) {
          throw new EncryptedBackupError('formato', 'Pacote de backup inválido.');
        }
        vals.push(v);
      }
    }
    const n = (vals[0] << 18) | (vals[1] << 12) | (vals[2] << 6) | vals[3];
    if (pos < out.length) out[pos++] = (n >> 16) & 0xff;
    if (pos < out.length) out[pos++] = (n >> 8) & 0xff;
    if (pos < out.length) out[pos++] = n & 0xff;
  }
  return out;
}

function base64Url(bytes: Uint8Array): string {
  return backupBytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface EncryptOptions {
  randomBytes?: RandomBytes;
  /** Só para teste/prova; produção usa BACKUP_SCRYPT. */
  scrypt?: { N: number; r: number; p: number };
}

/** Cifra os bytes do banco (.db do VACUUM INTO) com a senha. */
export async function encryptBackup(
  plain: Uint8Array,
  password: string,
  options: EncryptOptions = {},
): Promise<Uint8Array> {
  if (!password || password.length < 8) {
    throw new EncryptedBackupError('senha-curta', 'A senha do backup precisa de pelo menos 8 caracteres.');
  }
  const random = options.randomBytes ?? defaultRandomBytes;
  const params = options.scrypt ?? BACKUP_SCRYPT;
  const salt = random(SALT_LEN);
  const nonce = random(NONCE_LEN);

  const header = new Uint8Array(4 + 1 + 1 + 4 + 1 + 1 + 1 + SALT_LEN + 1 + NONCE_LEN);
  let o = 0;
  header.set(MAGIC, o); o += 4;
  header[o++] = VERSION;
  header[o++] = KDF_SCRYPT;
  header[o++] = (params.N >>> 24) & 0xff;
  header[o++] = (params.N >>> 16) & 0xff;
  header[o++] = (params.N >>> 8) & 0xff;
  header[o++] = params.N & 0xff;
  header[o++] = params.r;
  header[o++] = params.p;
  header[o++] = SALT_LEN;
  header.set(salt, o); o += SALT_LEN;
  header[o++] = NONCE_LEN;
  header.set(nonce, o);

  const passwordBytes = utf8ToBytes(password);
  let key: Uint8Array | null = null;
  try {
    key = await scryptAsync(passwordBytes, salt, { ...params, dkLen: KEY_LEN });
    const cipher = xchacha20poly1305(key, nonce, header).encrypt(plain);
    const blob = new Uint8Array(header.length + cipher.length);
    blob.set(header);
    blob.set(cipher, header.length);
    return blob;
  } finally {
    passwordBytes.fill(0);
    key?.fill(0);
  }
}

interface ParsedHeader {
  header: Uint8Array;
  params: { N: number; r: number; p: number };
  salt: Uint8Array;
  nonce: Uint8Array;
  cipherStart: number;
}

function parseHeader(blob: Uint8Array): ParsedHeader {
  const fail = () => {
    throw new EncryptedBackupError('formato', 'Este arquivo não é um backup cifrado do MyFinance.');
  };
  if (blob.length < 4 + 1 + 1 + 4 + 1 + 1 + 1 + 1 + TAG_LEN) fail();
  for (let i = 0; i < 4; i++) if (blob[i] !== MAGIC[i]) fail();
  if (blob[4] !== VERSION || blob[5] !== KDF_SCRYPT) fail();
  const N = ((blob[6] << 24) | (blob[7] << 16) | (blob[8] << 8) | blob[9]) >>> 0;
  const r = blob[10];
  const p = blob[11];
  // Parâmetros sãos ou nada: pacote adulterado não pede memória absurda.
  if (
    N < 1024 || (N & (N - 1)) !== 0 || r < 1 || r > 32 || p < 1 || p > 16 ||
    128 * r * (N + p + 1) > MAX_SCRYPT_MEMORY
  ) fail();
  const saltLen = blob[12];
  if (saltLen < 8 || saltLen > 64) fail();
  const nonceLenAt = 13 + saltLen;
  if (blob.length < nonceLenAt + 1 + TAG_LEN) fail();
  const nonceLen = blob[nonceLenAt];
  if (nonceLen !== NONCE_LEN) fail();
  const cipherStart = nonceLenAt + 1 + nonceLen;
  if (blob.length < cipherStart + TAG_LEN) fail();
  return {
    header: blob.slice(0, cipherStart),
    params: { N, r, p },
    salt: blob.slice(13, 13 + saltLen),
    nonce: blob.slice(nonceLenAt + 1, cipherStart),
    cipherStart,
  };
}

/** É um pacote nosso? (só o magic — não abre nada). */
export function isEncryptedBackup(blob: Uint8Array): boolean {
  return blob.length >= 4 && MAGIC.every((b, i) => blob[i] === b);
}

/**
 * Abre o pacote com a senha. Senha errada e arquivo adulterado caem no
 * mesmo erro de propósito: a tag Poly1305 não distingue os dois, e a
 * tela mostra uma mensagem só ("senha errada ou cópia danificada").
 */
export async function decryptBackup(blob: Uint8Array, password: string): Promise<Uint8Array> {
  const parsed = parseHeader(blob);
  const passwordBytes = utf8ToBytes(password ?? '');
  let key: Uint8Array | null = null;
  try {
    key = await scryptAsync(passwordBytes, parsed.salt, { ...parsed.params, dkLen: KEY_LEN });
    return xchacha20poly1305(key, parsed.nonce, parsed.header)
      .decrypt(blob.slice(parsed.cipherStart));
  } catch (e) {
    if (e instanceof EncryptedBackupError) throw e;
    throw new EncryptedBackupError(
      'senha-ou-arquivo',
      'Senha errada ou cópia danificada. Nada foi alterado.',
    );
  } finally {
    passwordBytes.fill(0);
    key?.fill(0);
  }
}

export interface BackupSlot {
  /** Endereço da gaveta no Worker (22 caracteres, derivado da senha). */
  id: string;
  /** Token do cabeçalho x-backup-auth (nunca vai na URL). */
  authToken: string;
}

/**
 * Gaveta + token derivados da senha, com salt fixo de domínio — é o
 * que permite restaurar em aparelho novo só com a senha. Separado da
 * cifra (salt aleatório por pacote): saber o endereço não ajuda a
 * abrir o pacote, e o token é hash da outra metade do material.
 */
export async function deriveBackupSlot(password: string): Promise<BackupSlot> {
  const passwordBytes = utf8ToBytes(password ?? '');
  let material: Uint8Array | null = null;
  try {
    material = await scryptAsync(
      passwordBytes,
      utf8ToBytes('myfinance-backup-gaveta-v1'),
      { ...BACKUP_SCRYPT, dkLen: 32 },
    );
    const id = base64Url(material.slice(0, 16));
    const authInput = new Uint8Array([
      ...utf8ToBytes('myfinance-backup-auth-v1:'),
      ...material.slice(16, 32),
    ]);
    const authToken = base64Url(sha256(authInput));
    authInput.fill(0);
    return { id, authToken };
  } finally {
    passwordBytes.fill(0);
    material?.fill(0);
  }
}

export interface BackupMeta {
  exists: boolean;
  /** ISO de quando a cópia atual subiu (relógio do servidor). */
  uploadedAt?: string;
  /** Tamanho do pacote cifrado em bytes. */
  bytes?: number;
  hasPrevious?: boolean;
}

type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  headers: { get: (name: string) => string | null };
}>;

export interface BackupSyncOptions {
  fetchFn?: FetchLike;
  baseUrl?: string;
}

function resolveFetch(options: BackupSyncOptions): { fetchFn: FetchLike; baseUrl: string } {
  const fetchFn = options.fetchFn ?? (globalThis as { fetch?: FetchLike }).fetch;
  if (!fetchFn) throw new EncryptedBackupError('servidor', 'Sem rede neste aparelho.');
  return { fetchFn, baseUrl: options.baseUrl ?? BACKUP_SYNC_BASE };
}

/** Sobe o pacote cifrado (base64, mesmo transporte provado da lista). */
export async function uploadEncryptedBackup(
  blob: Uint8Array,
  password: string,
  options: BackupSyncOptions = {},
): Promise<BackupMeta> {
  const { fetchFn, baseUrl } = resolveFetch(options);
  const slot = await deriveBackupSlot(password);
  const res = await fetchFn(`${baseUrl}/api/backup/${slot.id}`, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain', 'x-backup-auth': slot.authToken },
    body: backupBytesToBase64(blob),
  });
  if (!res.ok) {
    throw new EncryptedBackupError('servidor', `O servidor do backup respondeu ${res.status}.`);
  }
  return JSON.parse(await res.text()) as BackupMeta;
}

/** Estado da cópia na nuvem, sem baixar o pacote (linha do card). */
export async function encryptedBackupMeta(
  password: string,
  options: BackupSyncOptions = {},
): Promise<BackupMeta> {
  const { fetchFn, baseUrl } = resolveFetch(options);
  const slot = await deriveBackupSlot(password);
  const res = await fetchFn(`${baseUrl}/api/backup/${slot.id}/meta`, {
    headers: { 'x-backup-auth': slot.authToken },
  });
  if (res.status === 404) return { exists: false };
  if (!res.ok) {
    throw new EncryptedBackupError('servidor', `O servidor do backup respondeu ${res.status}.`);
  }
  return JSON.parse(await res.text()) as BackupMeta;
}

/**
 * Baixa e abre a cópia da nuvem. `previous` busca a geração anterior
 * (a que a última subida substituiu) — rede de segurança se a atual
 * estiver danificada. Devolve os bytes do .db, prontos para a
 * validação/restauração que já existe.
 */
export async function downloadEncryptedBackup(
  password: string,
  options: BackupSyncOptions & { previous?: boolean } = {},
): Promise<Uint8Array> {
  const { fetchFn, baseUrl } = resolveFetch(options);
  const slot = await deriveBackupSlot(password);
  const query = options.previous ? '?geracao=anterior' : '';
  const res = await fetchFn(`${baseUrl}/api/backup/${slot.id}${query}`, {
    headers: { 'x-backup-auth': slot.authToken },
  });
  if (res.status === 404) {
    throw new EncryptedBackupError('servidor', 'Nenhuma cópia na nuvem para esta senha.');
  }
  if (!res.ok) {
    throw new EncryptedBackupError('servidor', `O servidor do backup respondeu ${res.status}.`);
  }
  const blob = backupBase64ToBytes(await res.text());
  return decryptBackup(blob, password);
}
