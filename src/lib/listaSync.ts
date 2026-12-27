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
import { getRandomBytes } from 'expo-crypto';
import { bytesToBase64, utf8ToBytes } from '../services/DriveBackupService';

/** Worker separado do dos bancos, na mesma conta gratuita. */
export const LISTA_SYNC_BASE = 'https://myfinance-lista.tiagoj-moraes.workers.dev';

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

/**
 * Sobe a página da lista criptografada e devolve o link secreto.
 * `storageKey` vai dentro do pacote: ao abrir, a página carrega o
 * andamento salvo no servidor para a mesma chave que o HTML usa.
 */
export async function criarLinkLista(html: string, storageKey: string): Promise<string> {
  const doc = utf8ToBytes(JSON.stringify({ html, storageKey }));
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = base64Url(getRandomBytes(16)); // 128 bits, não adivinhável
    const key = getRandomBytes(32);
    const res = await fetch(`${LISTA_SYNC_BASE}/api/${id}/doc`, {
      method: 'PUT',
      headers: { 'content-type': 'text/plain' },
      body: encryptBlob(doc, key),
    });
    if (res.status === 409) continue; // colisão de id: gera outro
    if (!res.ok) throw new Error(`servidor da lista respondeu ${res.status}`);
    return `${LISTA_SYNC_BASE}/l/${id}#${base64Url(key)}`;
  }
  throw new Error('não consegui gerar o link da lista');
}
