/** Chave de acesso da NFC-e (44 dígitos) e URLs do portal SEFAZ-SP. */

const CHAVE_RE = /\d{44}/;

/** Chave de 44 dígitos a partir de URL do QR Code ou texto puro. */
export function extractAccessKey(input: string): string | null {
  const trimmed = input.trim();
  // Chave pura
  const pure = trimmed.match(new RegExp(`\\b${CHAVE_RE.source}\\b`));
  if (pure) return pure[0];
  // Parâmetros comuns de URL: p=n=chave|ts|valor / chaveAcesso / chave / chNFe
  try {
    const url = new URL(trimmed);
    const candidates = [
      url.searchParams.get('p'),
      url.searchParams.get('chaveAcesso'),
      url.searchParams.get('chave'),
      url.searchParams.get('chNFe'),
      url.searchParams.get('chNf-e'),
    ];
    for (const c of candidates) {
      if (!c) continue;
      const decoded = decodeURIComponent(c);
      const inside = decoded.match(CHAVE_RE);
      if (inside) return inside[0];
    }
    // Chave embutida em qualquer parte da URL
    const inUrl = trimmed.match(CHAVE_RE);
    if (inUrl) return inUrl[0];
  } catch {
    // não é URL — segue
  }
  return null;
}

/* ════════════════════════════════════════════════════════════════════
 * v40 — VALIDAÇÃO DA CHAVE DE ACESSO (diagnóstico de causa raiz).
 *
 * A chave NFe/NFC-e de 44 dígitos tem layout oficial:
 *   cUF(2) · AAMM(4) · CNPJ(14) · modelo(2) · série(3) · nº(9) ·
 *   tpEmis(1) · cNF(8) · cDV(1)
 * O DV é módulo 11 com pesos 2..9 (da direita para a esquerda, ciclando):
 *   resto = soma % 11;  DV = (resto 0 ou 1) ? 0 : 11 - resto.
 * Fórmula provada contra a chave real do cupom Fonseca
 * 352610…3362 (DV=2 — scripts/prova-dv11.mjs).
 *
 * Com isto, UM dígito errado ao digitar a chave é apontado na hora
 * (ETAPA 2/8 do terminal) — sem gastar 20 s com o portal para falhar.
 * ════════════════════════════════════════════════════════════════════ */

/** Código IBGE da UF (2 primeiros dígitos da chave). */
const UF_POR_CODIGO: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
  '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR',
  '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
};

/** DV módulo 11 (pesos 2..9 da direita para a esquerda, ciclando). */

export function accessKeyDv(key43: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = key43.length - 1; i >= 0; i--) {
    soma += Number(key43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto <= 1 ? 0 : 11 - resto;
}

export interface NfceKeyCheck {
  key: string;
  digits: number;
  ok: boolean;            // 44 dígitos + DV correto + modelo lível
  dvOk: boolean;
  dvInformed: number | null;
  dvExpected: number | null;
  ufCode: string | null;
  ufName: string | null;  // 'SP' etc. (null = código desconhecido)
  year: number | null;    // da AAMM
  month: number | null;   // da AAMM
  cnpj: string | null;    // formatado 00.000.000/0000-00
  modelo: string | null;  // '65' | '55' | ...
  modeloName: string | null; // 'NFC-e' | 'NFe (eletrônica)' | ...
  serie: string | null;
  numero: string | null;
  problems: string[];     // causas raiz legíveis (vazio = chave íntegra)
}

/** Valida e decodifica a chave de 44 dígitos — pura, sem rede, testável. */

export function checkAccessKey(key: string): NfceKeyCheck {
  const problems: string[] = [];
  const digits = /^\d+$/.test(key) ? key.length : (key.match(/\d/g) ?? []).length;
  const onlyDigits = key.replace(/\D/g, '');
  const base: NfceKeyCheck = {
    key,
    digits,
    ok: false,
    dvOk: false,
    dvInformed: null,
    dvExpected: null,
    ufCode: null,
    ufName: null,
    year: null,
    month: null,
    cnpj: null,
    modelo: null,
    modeloName: null,
    serie: null,
    numero: null,
    problems,
  };

  if (onlyDigits.length !== 44) {
    problems.push(
      `chave tem ${onlyDigits.length} dígito(s) — o padrão da NFC-e é 44; confira se copiou a chave inteira`
    );
    return base;
  }

  const dvInformed = Number(onlyDigits[43]);
  const dvExpected = accessKeyDv(onlyDigits.slice(0, 43));
  base.dvInformed = dvInformed;
  base.dvExpected = dvExpected;
  base.dvOk = dvInformed === dvExpected;
  if (!base.dvOk) {
    problems.push(
      `DV da chave NÃO confere (esperado ${dvExpected}, informado ${dvInformed}) — provável dígito errado ao digitar/copiar`
    );
  }

  const ufCode = onlyDigits.slice(0, 2);
  base.ufCode = ufCode;
  base.ufName = UF_POR_CODIGO[ufCode] ?? null;
  if (!base.ufName) {
    problems.push(`código de UF "${ufCode}" não é de nenhuma unidade federativa — chave inválida`);
  }

  const year = Number(onlyDigits.slice(2, 4)) + 2000;
  const month = Number(onlyDigits.slice(4, 6));
  base.year = year;
  base.month = month;
  if (month < 1 || month > 12) {
    problems.push(`mês de emissão na chave ("${onlyDigits.slice(4, 6)}") é inválido — chave mal copiada`);
  }

  const cnpjDigits = onlyDigits.slice(6, 20);
  base.cnpj = `${cnpjDigits.slice(0, 2)}.${cnpjDigits.slice(2, 5)}.${cnpjDigits.slice(5, 8)}/${cnpjDigits.slice(8, 12)}-${cnpjDigits.slice(12)}`;

  const modelo = onlyDigits.slice(20, 22);
  base.modelo = modelo;
  base.modeloName = modelo === '65' ? 'NFC-e' : modelo === '55' ? 'NFe' : null;
  if (modelo === '55') {
    problems.push('a chave é de NFe (modelo 55) — o leitor do app lê NFC-e (modelo 65); escaneie o QR da NFC-e');
  } else if (modelo !== '65') {
    problems.push(`modelo "${modelo}" da chave não é NFC-e (65) — o portal pode recusar a consulta`);
  }

  base.serie = onlyDigits.slice(22, 25);
  base.numero = onlyDigits.slice(25, 34);

  base.ok = base.dvOk && !!base.ufName && modelo === '65';
  return base;
}

/** Uma linha resumo da validação (para a ETAPA 2/8 do terminal). */

export function nfceKeyDescribe(c: NfceKeyCheck): string {
  const bits = [
    c.dvOk ? `DV ✓ (${c.dvExpected})` : `DV ✗ (esp. ${c.dvExpected}, info ${c.dvInformed})`,
    c.ufName ? `UF ${c.ufCode}=${c.ufName}` : `UF ${c.ufCode ?? '?'}=?`,
    c.month != null ? `emissão ${c.year}-${String(c.month).padStart(2, '0')}` : null,
    c.cnpj ? `CNPJ ${c.cnpj}` : null,
    c.modeloName ? `modelo ${c.modelo} (${c.modeloName})` : `modelo ${c.modelo ?? '?'}`,
    c.numero ? `nº ${c.numero}` : null,
    `série ${c.serie ?? '?'}`,
  ].filter(Boolean);
  return bits.join(' · ');
}

/**
 * v23 (bug "The requested URL was rejected"): SANITIZA a URL escaneada do QR.
 *
 * O conteúdo do QR da SEFAZ-SP traz `p=<chave>|2|...` com BARRAS VERTICAIS
 * CRUAS. O Chrome codifica `|` para %7C na rede; o WebView do Android pode
 * enviar o caractere cru — e o firewall F5/BIG-IP do portal REJEITA na hora
 * ("The requested URL was rejected. Please consult with your administrator.",
 * com "Your support ID"). Aqui codificamos APENAS os caracteres ilegais em
 * URL (RFC 3986) preservando o que já está válido (%, &, =, +, letras...):
 * espaço→%20, |→%7C, "→%22, <→%3C, >→%3E, `→%60, ^→%5E, {→%7B, }→%7D, \→%5C.
 */

export function sanitizeSefazUrl(raw: string): string {
  const trimmed = raw.trim();
  const qIdx = trimmed.indexOf('?');
  if (qIdx < 0) return trimmed;
  const base = trimmed.slice(0, qIdx);
  const query = trimmed.slice(qIdx + 1);
  const fixed = query.replace(/[^A-Za-z0-9\-._~!$&'()*+,;=:@%/?]/g, (ch) => encodeURIComponent(ch));
  return `${base}?${fixed}`;
}

/**
 * v23: a página exibida é o BLOQUEIO do firewall (não é o desafio JavaScript,
 * que resolve sozinho)? Texto típico: "The requested URL was rejected. Please
 * consult with your administrator." + "Your support ID is: ...".
 */

export function isSefazUrl(input: string): boolean {
  return /nfce?\.fazenda\.|sefaz\./i.test(input) && /^https?:\/\//i.test(input.trim());
}

/**
 * v18: URL pública de consulta completa da NFC-e SP a partir da chave.
 * Portal público ATUAL (NFCeConsultaPublica) — o antigo consultacompleta.aspx
 * foi descontinuado pela SEFAZ-SP e não responde mais.
 */

export function buildSpConsultUrl(accessKey: string): string {
  return `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaPublica.aspx?chaveAcesso=${accessKey}`;
}

/**
 * v32: link do QR montado a partir da CHAVE (sem escanear). O QR da NFC-e-SP
 * atual usa p=chave|3|1 (versão 3 do QR, ambiente 1 = produção). Sonda real do
 * usuário (PowerShell, out/2025) confirmou: esse link responde HTTP 200 com a
 * página COMPLETA da nota (~25 KB). O `|` vai codificado (%7C) — mesmo valor
 * que o Chrome envia na rede.
 */
export function buildSpQrUrl(accessKey: string): string {
  return `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx?p=${accessKey}%7C3%7C1`;
}

/** v18: URL legada (descontinuada — NÃO entra mais na fila de tentativas). */
export function buildLegacyConsultUrl(accessKey: string): string {
  return `https://nfce.fazenda.sp.gov.br/consultacompleta.aspx?chaveAcesso=${accessKey}`;
}

/**
 * v100 — CANDIDATOS de URL em ordem de tentativa (fila de 3 canais):
 *  1. A URL escaneada do QR Code (assinatura oficial — caminho do consumidor),
 *     SANITIZADA (v23: o "|" cru derruba a conexão — RemoteDisconnected);
 *     só a chave colada? nada aqui — monta o link do QR completo (v32);
 *  2. QR canônico montado da chave p=chave|3|1;
 *  3. Consulta pública por chave (sem assinatura).
 * Dedupe preserva a ordem (QRs que já vêm no formato canônico não se repetem).
 */
export function listConsultUrls(input: string, accessKey: string): string[] {
  const fila: string[] = [];
  if (isSefazUrl(input)) fila.push(sanitizeSefazUrl(input));
  fila.push(buildSpQrUrl(accessKey));
  fila.push(buildSpConsultUrl(accessKey));
  const vistas = new Set<string>();
  return fila.filter((u) => (vistas.has(u) ? false : (vistas.add(u), true)));
}
