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
import { bytesToBase64, utf8ToBytes } from '../services/DriveBackupService';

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
