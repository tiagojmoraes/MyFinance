/**
 * v41 — QR NO NOVO LANÇAMENTO (pedido do usuário):
 *  · prepareFromHtml NÃO cria lançamento e NÃO aplica estoque — a nota fica
 *    preparada (documento + itens + resolução de produtos) para o FORMULÁRIO;
 *  · attachToTransaction cria o vínculo com o lançamento e aplica estoque
 *    SOMENTE dos itens marcados (os excluídos ficam reversíveis na revisão);
 *  · default de inclusão = canApplyStock && !needsReview ("só pergunta dos
 *    novos" v37 — novo produto/fuzzy baixo NÃO entra no estoque por padrão);
 *  · re-preparar a mesma nota NÃO duplica itens nem cria transação;
 *  · guarda: nota já anexada a um lançamento não vai para outro;
 *  · regressão: processItems (tela NFC-e) segue aplicando estoque automático.
 */

import { makeCtx, seedAccount } from '../helpers';
import type { TestCtx } from '../helpers';
import * as fs from 'fs';
import * as path from 'path';

const projectRoot = path.join(__dirname, '..', '..', '..');

// ───────────────────────── fixtures (layout por CLASSES da SEFAZ-SP) ─────────────────────────

const CNPJ = '06.057.223/0508-61';

let seq = 0;
const genKey = () => `3526${String(++seq).padStart(4, '0')}9140216900018765001000000000000000000000`.slice(0, 44);

const itemRow = (desc: string, code: string, qty: string, unit: string, unitPrice: string, total: string) => `
<tr id="Item + 1"><td>
<span class="txtTit">${desc}</span>
<span class="RCod">(Código: ${code} )</span><br/>
<span class="Rqtd"><strong>Qtde.:</strong>${qty}</span>
<span class="RUN"><strong>UN: </strong>${unit}</span>
<span class="RvlUnit"><strong>Vl. Unit.:</strong> ${unitPrice}</span></td>
<td class="txtTit noWrap">Vl. Total<br/><span class="valor">${total}</span></td></tr>`;

const notaHtml = (linhas: string, total = '25,48') => `
<html><body>
<div class="txtTopo">SENDAS DISTRIBUIDORA S/A</div>
<div>Nome Empresarial: SENDAS DISTRIBUIDORA S/A</div>
<div>CNPJ: ${CNPJ}</div>
<div>Data e Hora da Emissão: 31/10/2026 14:20:12</div>
<table id="tabResult"><tbody>${linhas}</tbody></table>
<div>Valor Total: R$ ${total}</div>
<div>Valor Pago: R$ ${total}</div>
</body></html>`;

const KEY = genKey();
/** 3 itens: leite (EAN conhecido), mamão (novo), arroz (EAN de produto UN, item KG). */
const NOTA = notaHtml(
  itemRow('LEITE INTEGRAL CAIXA 1L', '7891000100103', '6', 'UN', '5,99', '35,94') +
    itemRow('MAMAO PAPAYA kg', '8142', '2,616', 'Kg', '5,89', '15,40') +
    itemRow('ARROZ TIPO 1 kg', '7891234500007', '5', 'Kg', '4,53', '22,65'),
  '73,99'
);

let ctx: Awaited<ReturnType<typeof makeCtx>> | null = null;

beforeEach(async () => {
  ctx = await makeCtx();
  // Leite: produto CONHECIDO por EAN → casamento determinístico (auto, sem pergunta)
  await ctx!.services.products.createManualProduct({ name: 'Leite Integral Caixa 1L', ean: '7891000100103', baseUnit: 'UN' });
  // Arroz: produto conhecido por UN — item vem em KG (guarda de dimensão: fora do estoque)
  await ctx!.services.products.createManualProduct({ name: 'Arroz Tipo 1', ean: '7891234500007', baseUnit: 'UN' });
});

// ───────────────────────── 1. prepareFromHtml: nota NO FORMULÁRIO ─────────────────────────

describe('v41 — prepareFromHtml (nota no formulário)', () => {
  test('NÃO cria lançamento, NÃO aplica estoque e devolve itens prontos', async () => {
    const { services, db } = ctx!;
    const res = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    expect(res.alreadyRegistered).toBe(false);
    expect(res.items).toHaveLength(3);
    expect(res.header.storeName).toBe('SENDAS DISTRIBUIDORA S/A');
    expect(res.header.amountPaidCents).toBe(7399);

    // NENHUMA transação foi criada (o lançamento nasce no Salvar do formulário)
    const txCount = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM transactions');
    expect(txCount?.n).toBe(0);

    // Documento preparado (sem transação), itens gravados SEM estoque
    const doc = await db.getFirstAsync<{ parse_status: string; transaction_id: string | null }>(
      'SELECT parse_status, transaction_id FROM nfce_documents WHERE access_key = ?',
      [KEY]
    );
    expect(doc?.parse_status).toBe('COMPLETE');
    expect(doc?.transaction_id).toBeNull();

    const applied = await db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM nfce_items WHERE stock_applied = 1'
    );
    expect(applied?.n).toBe(0);

    // Soma dos itens = total da nota (73,99)
    const soma = res.items.reduce((a, b) => a + (b.totalCents ?? 0), 0);
    expect(soma).toBe(7399);
  });

  test('default de inclusão: conhecido entra; novo e choque de unidade ficam de fora', async () => {
    const { services } = ctx!;
    const res = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    const byDesc = (d: string) => res.items.find((i) => i.description?.startsWith(d))!;

    const leite = byDesc('LEITE');
    expect(leite.matchType).toBe('EAN');
    expect(leite.canApplyStock).toBe(true);
    expect(leite.needsReview).toBe(false); // EAN da tabela da verdade → automático

    const mamao = byDesc('MAMAO');
    expect(mamao.matchType).toBe('PENDING'); // produto novo → pendente para classificar no Catálogo
    expect(mamao.canApplyStock).toBe(false);
    expect(mamao.needsReview).toBe(true);

    const arroz = byDesc('ARROZ');
    expect(arroz.productId).toBeNull(); // KG × produto UN: não vincula (nunca mistura dimensão)
    expect(arroz.needsReview).toBe(true);
    expect(arroz.canApplyStock).toBe(false);
  });

  test('re-preparar a mesma nota não duplica itens nem cria transação', async () => {
    const { services, db } = ctx!;
    await services.nfce.prepareFromHtml(KEY, NOTA, null);
    const second = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    expect(second.items).toHaveLength(3);
    expect(second.alreadyRegistered).toBe(false);
    const txCount = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM transactions');
    expect(txCount?.n).toBe(0);
    const itemCount = await db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM nfce_items WHERE access_key = ?',
      [KEY]
    );
    expect(itemCount?.n).toBe(3);
  });

  test('nota JÁ registrada (fluxo automático da tela NFC-e) volta como alreadyRegistered', async () => {
    const { services, db } = ctx!;
    const acc = await seedAccount(db);
    await services.nfce.ingestFromHtml(KEY, NOTA, null); // fluxo antigo: cria a transação
    const res = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    expect(res.alreadyRegistered).toBe(true);
    expect(res.items).toHaveLength(0);
  });
});

// ───────────────────────── 2. attachToTransaction: salvar no formulário ─────────────────────────

describe('v41 — attachToTransaction (salvar lança o total e aplica o estoque marcado)', () => {
  test('lançamento pelo TOTAL da nota + estoque SÓ dos itens incluídos', async () => {
    const { services, db } = ctx!;
    const acc = await seedAccount(db);
    const res = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    const byDesc = (d: string) => res.items.find((i) => i.description?.startsWith(d))!;

    // O que o formulário faria: leite marcado (conhecido), mamão e arroz desmarcados
    const leite = byDesc('LEITE');
    const mamao = byDesc('MAMAO');
    const arroz = byDesc('ARROZ');
    const marcados = [leite.id];

    // Lançamento criado pelo botão Salvar com o TOTAL da nota
    const tx = await services.transactions.createAccountExpense({
      description: 'NFC-e SENDAS DISTRIBUIDORA S/A',
      amountCents: 7399,
      date: '2026-10-31',
      categoryId: null,
      accountId: acc,
    });

    const out = await services.nfce.attachToTransaction(KEY, tx.id, marcados);
    expect(out.applied).toBe(1);

    // Vínculo gravado no documento
    const doc = await db.getFirstAsync<{ transaction_id: string; parse_status: string }>(
      'SELECT transaction_id, parse_status FROM nfce_documents WHERE access_key = ?',
      [KEY]
    );
    expect(doc?.transaction_id).toBe(tx.id);
    expect(doc?.parse_status).toBe('COMPLETE');

    // Estoque: SÓ o leite (6 UN); mamão e arroz ficam stock_applied = 0
    const leiteId = leite.productId!;
    const leiteStock = await db.getFirstAsync<{ q: number }>(
      'SELECT quantity_base AS q FROM pantry_stock WHERE product_id = ?',
      [leiteId]
    );
    expect(leiteStock?.q).toBe(6);
    const mamaoStock = await db.getFirstAsync<{ q: number }>(
      'SELECT COALESCE(quantity_base, 0) AS q FROM pantry_stock WHERE product_id = ?',
      [mamao.productId!]
    );
    expect(mamaoStock?.q ?? 0).toBe(0); // sem linha no estoque — nada foi aplicado
    const arrozRow = await db.getFirstAsync<{ stock_applied: number }>(
      'SELECT stock_applied FROM nfce_items WHERE id = ?',
      [arroz.id]
    );
    expect(arrozRow?.stock_applied).toBe(0);
    const mamaoRow = await db.getFirstAsync<{ stock_applied: number }>(
      'SELECT stock_applied FROM nfce_items WHERE id = ?',
      [mamao.id]
    );
    expect(mamaoRow?.stock_applied).toBe(0);
  });

  test('item excluído continua reversível: aplicar depois na revisão funciona', async () => {
    const { services, db } = ctx!;
    const acc = await seedAccount(db);
    const res = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    const leite = res.items.find((i) => i.description?.startsWith('LEITE'))!;
    const mamao = res.items.find((i) => i.description?.startsWith('MAMAO'))!;
    const tx = await services.transactions.createAccountExpense({
      description: 'NFC-e',
      amountCents: 7399,
      date: '2026-10-31',
      categoryId: null,
      accountId: acc,
    });
    await services.nfce.attachToTransaction(KEY, tx.id, [leite.id]);
    // v101: o mamão AUTO-NFCE ainda não pode entrar sozinho — o usuário
    // precisa CLASSIFICAR pela revisão (Decidir item / decideImport), o que
    // vira o produto em USER e aí o estoque entra.
    await services.nfce.decideImport(mamao.id, { catalog: true, stockControl: true, neverAgain: false });
    // v101: decideImport > catalog: true CRIA um novo produto USER e rebinda
    // o item; pegamos o product_id ATUALIZADO para conferir o estoque.
    const mamaoRow = await db.getFirstAsync<{ product_id: string | null }>(
      'SELECT product_id FROM nfce_items WHERE id = ?',
      [mamao.id]
    );
    const mamaoStock = await db.getFirstAsync<{ q: number }>(
      'SELECT quantity_base AS q FROM pantry_stock WHERE product_id = ?',
      [mamaoRow?.product_id!]
    );
    expect(mamaoStock?.q).toBeGreaterThan(0);
  });

  test('reanexar os mesmos itens é idempotente (nada duplica no ledger)', async () => {
    const { services, db } = ctx!;
    const acc = await seedAccount(db);
    const res = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    const leite = res.items.find((i) => i.description?.startsWith('LEITE'))!;
    const tx = await services.transactions.createAccountExpense({
      description: 'NFC-e',
      amountCents: 7399,
      date: '2026-10-31',
      categoryId: null,
      accountId: acc,
    });
    await services.nfce.attachToTransaction(KEY, tx.id, [leite.id]);
    const again = await services.nfce.attachToTransaction(KEY, tx.id, [leite.id]);
    expect(again.applied).toBe(0);
    const ledger = await db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM pantry_ledger WHERE nfce_item_id = ?',
      [leite.id]
    );
    expect(ledger?.n).toBe(1);
  });

  test('guarda: nota anexada a um lançamento NÃO vai para outro', async () => {
    const { services, db } = ctx!;
    const acc = await seedAccount(db);
    const res = await services.nfce.prepareFromHtml(KEY, NOTA, null);
    const tx1 = await services.transactions.createAccountExpense({
      description: 'Compra 1', amountCents: 7399, date: '2026-10-31', categoryId: null, accountId: acc,
    });
    await services.nfce.attachToTransaction(KEY, tx1.id, []);
    const tx2 = await services.transactions.createAccountExpense({
      description: 'Compra 2', amountCents: 7399, date: '2026-10-31', categoryId: null, accountId: acc,
    });
    await expect(services.nfce.attachToTransaction(KEY, tx2.id, [])).rejects.toThrow(/outro lançamento/i);
  });
});

// ───────────────────────── 3. regressão: fluxo automático da tela NFC-e ─────────────────────────

describe('v41 — regressão do fluxo automático (tela NFC-e)', () => {
  test('ingestFromHtml + processItems continuam criando lançamento e aplicando estoque', async () => {
    const { services, db } = ctx!;
    const res = await services.nfce.ingestFromHtml(KEY, NOTA, null);
    expect(res.created).toBe(true);
    const proc = await services.nfce.processItems(KEY, NOTA);
    // Só o leite é confiável no ctx novo (mamão = novo, arroz = choque de unidade)
    expect(proc.items).toBe(3);
    expect(proc.appliedToStock).toBe(1);
    const txCount = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM transactions');
    expect(txCount?.n).toBe(1);
    const doc = await db.getFirstAsync<{ transaction_id: string | null }>(
      'SELECT transaction_id FROM nfce_documents WHERE access_key = ?',
      [KEY]
    );
    expect(doc?.transaction_id).not.toBeNull();
  });
});

describe('Scanner NFC-e — contrato visual', () => {
  const camera = () => fs.readFileSync(path.join(projectRoot, 'src', 'components', 'NfceCameraArea.tsx'), 'utf8');
  const modal = () => fs.readFileSync(path.join(projectRoot, 'src', 'components', 'NfceScannerModal.tsx'), 'utf8');
  const screen = () => fs.readFileSync(path.join(projectRoot, 'app', 'nfce.tsx'), 'utf8');

  test('scanner imersivo esconde a barra do sistema e enquadra o QR em um quadrado com foco e zoom', () => {
    expect(modal()).toContain('statusBarTranslucent');
    expect(modal()).toContain('<StatusBar hidden />');
    expect(camera()).toContain('autofocus="on"');
    expect(camera()).toContain('zoom={0.1}');
    expect(camera()).toContain('aspectRatio: 1');
  });

  test('sucesso navega para os itens e falha aparece em uma mensagem abaixo da câmera', () => {
    const modalSource = modal();
    const screenSource = screen();
    expect(screenSource).toContain('router.push(`/nfce/${accessKey}`)');
    expect(screenSource).toContain('errorMessage={errorMessage}');
    expect(modalSource.indexOf('<NfceCameraArea')).toBeLessThan(modalSource.indexOf('{errorMessage ?'));
    expect(modalSource).toContain('text-rose-300 text-sm text-center');
  });
});

// ───────────────────────── 4. v99 — FINALIZAR PELA ROTINA NFC-e (sem duplicar) ─────────────────────────

describe('v99 — finalizar o lançamento pela rotina NFC-e (sem duplicar transação)', () => {
  /** v99: o motor do aparelho GATEIA a página (`looksLikeNfcePage` exige
   *  marcadores NFC-?e + Nome Empresarial/Valor Total). A fixture `NOTA`
   *  é só para o parser — para a cadeia via `prepareByDirectFetch`, usamos
   *  o mesmo HTML com a marca "NFC-e" no topo (o portal sempre traz). */
  const NOTA_VIA_MOTOR = NOTA.replace('<html><body>', '<html><head><title>NFC-e</title></head><body>');

  /** Driver falso no MESMO MOLDE do `identidade-webview.test.ts`. */
  function fakeDriver(html: string) {
    return {
      read: jest.fn(async (_url: string, _timeoutMs: number) => ({ html, url: 'https://nfce.fazenda.sp.gov.br/qr' })),
    };
  }

  test('prepareByDirectFetch NÃO cria transação: motor do aparelho lendo a nota', async () => {
    const { services, db } = ctx!;
    const { nfceWebEngine, WEBENGINE_TIMEOUT_MS } = require('../../services/NfceWebEngine');
    const driver = fakeDriver(NOTA_VIA_MOTOR);
    nfceWebEngine.attach(driver);
    try {
      const res = await services.nfce.prepareByDirectFetch(KEY);
      expect(res).not.toBeNull();
      expect(res).not.toBeNull();
      expect(res!.alreadyRegistered).toBe(false);
      expect(res!.items.length).toBe(3);
      // ZERO transações — o lançamento nasce quando o usuário confirmar
      // em /lancamento?nfce=… e apertar Salvar.
      expect(await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM transactions')).toEqual({ n: 0 });
      // Cabeçalho já gravado: pessoa pode abrir a revisão, conferir e
      // CONFIRMAR para o formulário (não tinha antes — a v98 fazia isso
      // criando uma CONSOLIDATED que ninguém modificava).
      const doc = await db.getFirstAsync<{ parse_status: string; transaction_id: string | null }>(
        'SELECT parse_status, transaction_id FROM nfce_documents WHERE access_key = ?',
        [KEY]
      );
      expect(doc?.transaction_id).toBeNull();
      expect(doc?.parse_status).toBe('COMPLETE');
      // Motor foi chamado UMA vez (com o canal QR oficial) e o timeout oficial.
      expect(driver.read).toHaveBeenCalledTimes(1);
      expect(driver.read.mock.calls[0][0]).toContain('ConsultaQRCode.aspx?p=');
      expect(driver.read.mock.calls[0][1]).toBe(WEBENGINE_TIMEOUT_MS);
    } finally {
      nfceWebEngine.detach();
    }
  });

  test('salvar em /lancamento?nfce=… (attachToTransaction) é o caminho oficial de finalizar', async () => {
    const { services, db } = ctx!;
    const acc = await seedAccount(db);
    // 1) usuário leu a nota na rotina NFC-e → motor + prepare (sem transação)
    const { nfceWebEngine } = require('../../services/NfceWebEngine');
    nfceWebEngine.attach(fakeDriver(NOTA_VIA_MOTOR));
    try {
      const prepared = await services.nfce.prepareByDirectFetch(KEY);
      expect(prepared).not.toBeNull();
      // 2) confirmou → tela abre `/lancamento?nfce=${KEY}` → formulário vai
      // buscar prepareFromDocument no banco e PREENCHE (sem rede, sem transação).
      const recovered = await services.nfce.prepareFromDocument(KEY);
      expect(recovered.alreadyRegistered).toBe(false);
      expect(recovered.header.amountPaidCents).toBe(7399);
      expect(recovered.items).toHaveLength(3);
      // 3) usuário editou categoria/conta/pagamento (no-op aqui) e SALVOU.
      // createAccountExpense → attachToTransaction são EXATAMENTE os dois passos
      // que o botão Salvar de /lancamento executa.
      const leite = recovered.items.find((i) => i.description?.startsWith('LEITE'))!;
      const tx = await services.transactions.createAccountExpense({
        description: `NFC-e ${recovered.header.storeName ?? ''}`.trim(),
        amountCents: recovered.header.amountPaidCents!,
        date: '2026-10-31',
        categoryId: null,
        accountId: acc,
      });
      const out = await services.nfce.attachToTransaction(KEY, tx.id, [leite.id]);
      expect(out.applied).toBe(1);
      // Documento agora APONTANDO para o lançamento (readonly na revisão).
      const doc = await db.getFirstAsync<{ transaction_id: string | null }>(
        'SELECT transaction_id FROM nfce_documents WHERE access_key = ?',
        [KEY]
      );
      expect(doc?.transaction_id).toBe(tx.id);
      // 4) ao reabrir, prepareFromDocument vê a transação anexada.
      const again = await services.nfce.prepareFromDocument(KEY);
      expect(again.alreadyRegistered).toBe(true);
      expect(again.items).toHaveLength(0);
      const counts = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM transactions');
      expect(counts?.n).toBe(1);
    } finally {
      nfceWebEngine.detach();
    }
  });

  test('revisão sem os botões antigos e com botão de confirmação para Novo Lançamento', () => {
    const screen = () => fs.readFileSync(path.join(projectRoot, 'app', 'nfce', '[key].tsx'), 'utf8');
    const listScreen = () => fs.readFileSync(path.join(projectRoot, 'app', 'nfce.tsx'), 'utf8');
    const src = screen();
    expect(src).not.toContain('Processar itens');
    expect(src).not.toContain('Aplicar ao estoque');
    expect(src).not.toContain('Buscar página oficial de novo');
    expect(src).toContain('Confirmar e abrir Novo Lançamento');
    expect(src).toContain('router.push(`/lancamento?nfce=${key}`)');
    // A lista da rotina NFC-e também passou a PREPARE (não ingere mais).
    expect(listScreen()).toContain('prepareByDirectFetch');
    expect(listScreen()).not.toContain('ingestByDirectFetch');
  });
});
