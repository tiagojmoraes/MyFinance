/**
 * Link sincronizado da lista de compras (autorizado por Tiago em
 * 2026-12-27): em vez de anexo HTML no WhatsApp — que não salva de
 * verdade, porque o Android entrega o anexo por endereço temporário —
 * o Exportar gera um link secreto. Quem abre no navegador marca,
 * ajusta quantidade/preço e inclui item; cada alteração salva em
 * silêncio no servidor e sair/voltar continua de onde parou.
 *
 * Segurança: a lista sobe criptografada do aparelho (AES-256-GCM).
 * O servidor (Worker separado, plano gratuito, sem cartão) guarda só
 * o pacote fechado; a chave vai no fragmento do link (#...), que o
 * navegador nunca envia ao servidor. Quem tiver o link abre e altera:
 * o link é a chave. A lista expira sozinha em 3 dias no servidor.
 */

import { gcm } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { getRandomBytes } from 'expo-crypto';

/** Base64 e UTF-8 sem Buffer (Hermes), em blocos para arquivo grande. */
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

/** UTF-8 sem TextEncoder (Hermes sem TextEncoder garantido). */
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

/** Worker separado do dos bancos, na mesma conta gratuita. */
export const LISTA_SYNC_BASE = 'https://lista.tiagoj-moraes.workers.dev';

function base64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** nonce (12) + ciphertext, em base64 — formato que a página lê. */
function encryptBlob(plain: Uint8Array, key: Uint8Array): string {
  const nonce = getRandomBytes(12);
  const cipher = gcm(key, nonce).encrypt(plain);
  const blob = new Uint8Array(nonce.length + cipher.length);
  blob.set(nonce);
  blob.set(cipher, nonce.length);
  return bytesToBase64(blob);
}

export interface ListaResumo {
  itens: number;
  previstoCents: number;
}

function derive(secret: Uint8Array, label: string): Uint8Array {
  const prefix = utf8ToBytes(`myfinance-lista:${label}:`);
  const input = new Uint8Array(prefix.length + secret.length);
  input.set(prefix);
  input.set(secret, prefix.length);
  return sha256(input);
}

/**
 * Sobe a página criptografada e devolve a mensagem pronta para
 * compartilhar: texto bonito + link curto de 63 caracteres.
 * Um segredo só de 128 bits (22 caracteres) no fragmento deriva, com
 * separação, o endereço da gaveta no servidor e a chave AES — o
 * servidor nunca vê o segredo nem lê a lista. `storageKey` vai dentro
 * do pacote para a página carregar o andamento na mesma chave do HTML.
 */
export async function criarLinkLista(
  html: string,
  storageKey: string,
  resumo: ListaResumo,
): Promise<string> {
  const doc = utf8ToBytes(JSON.stringify({ html, storageKey }));
  for (let attempt = 0; attempt < 2; attempt++) {
    const secret = getRandomBytes(16); // 128 bits, não adivinhável
    const id = base64Url(derive(secret, 'id').slice(0, 16));
    const key = derive(secret, 'key');
    const res = await fetch(`${LISTA_SYNC_BASE}/api/${id}/doc`, {
      method: 'PUT',
      headers: { 'content-type': 'text/plain' },
      body: encryptBlob(doc, key),
    });
    if (res.status === 409) continue; // colisão: gera outro segredo
    if (!res.ok) throw new Error(`servidor da lista respondeu ${res.status}`);
    const previsto = (resumo.previstoCents / 100).toLocaleString('pt-BR', {
      style: 'currency', currency: 'BRL',
    });
    const itens = `${resumo.itens} ${resumo.itens === 1 ? 'item' : 'itens'}`;
    return `🛒 Lista de compras\n${itens} · previsto ${previsto} · vale 3 dias\n`
      + `${LISTA_SYNC_BASE}/#${base64Url(secret)}`;
  }
  throw new Error('não consegui gerar o link da lista');
}
