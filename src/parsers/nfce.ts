/**
 * Parser NFC-e — SEFAZ São Paulo (v18, "leitura resiliente" — ARQ-008).
 *
 * O QR Code da NFC-e aponta para o portal da SEFAZ-SP
 * (ex.: https://www.nfce.fazenda.sp.gov.br/qrcode?p=<chave>|2|1|1|<assinatura>).
 * A página pública é raspada com regexes TOLERANTES a variações de layout:
 *  - Header: estabelecimento (nome), CNPJ, data/hora de emissão,
 *    valor total, valor pago e desconto.
 *  - Itens: descrição (nome do produto), código do produto (GTIN/EAN ou código
 *    interno da loja), quantidade (qtde), unidade de medida (un) e valor total.
 *
 * Regras do v18 (bug 6 — NFC-e ponta a ponta):
 *  - A URL ESCANEADA é sagrada: o reprocessamento usa exatamente o link do QR
 *    (com a assinatura); sem ele a SEFAZ-SP pode negar a página.
 *  - Fallbacks de URL para chave manual (portal público atual + legado).
 *  - CNPJ é extração OBRIGATÓRIA (formatado 00.000.000/0000-00 ou 14 dígitos).
 *  - Falha no parse de itens NUNCA derruba a transação financeira.

/**
 * Barril do parser da NFC-e (v103): o código vive em módulos por etapa —
 * nfceKeys (chave/URLs), nfceText (ajudantes de texto), nfceItems (itens) e
 * nfceHeader (cabeçalho/detecção de página). Este arquivo só re-exporta,
 * para nenhum import existente precisar mudar.
 */
export * from './nfceKeys';
export * from './nfceText';
export * from './nfceItems';
export * from './nfceHeader';
export * from './nfceTotals';
