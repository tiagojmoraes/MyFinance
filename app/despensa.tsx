/** Tela Despensa — cache atômico, alertas de estoque baixo e movimentos manuais.
 *  v68 (DESEMPENHO): linha da lista MEMOIZADA (React.memo com props primitivas)
 *  — mexer em 1 produto não re-renderiza a despensa inteira.
 *  v72 — LISTA DE COMPRA: o carrinho ficava salvo em app_settings (carrinho
 *  único). v104 — LISTAS DE COMPRA SALVAS: várias, com quantidade por item
 *  (tabelas shopping_lists e shopping_list_items). Migração 61 preservou o
 *  carrinho antigo em uma lista "Lista anterior".
 *  v104 — botões −1/+1 do Estoque em Kilos passam de ±1g para ±100g (0,1 kg)
 *  para que o usuário VEJA o efeito do toque na base em gramas. */

import React from 'react';
import { View, Text, Pressable, TextInput } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import * as FileSystem from 'expo-file-system/legacy';
import { showToast } from '../lib/toast';
import { Screen, Card, EmptyState, SectionTitle } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL, formatStockQty, parseKgToGrams, gramsToKgText } from '../src/lib/money';
import { displayProductName, productKey } from '../src/lib/productName';
import { ymdToBr } from '../src/lib/dates';
import type { ListaCompraProduct, ListaCompraOffer } from '../src/services/PantryService';
import type { ShoppingListSummary } from '../src/services/ShoppingListService';

/** v106 — junta mensagem + códigos de erro do nativo (expo-modules). Usado
 *  no catch do PDF para mostrar a causa completa em vez do cabeçalho
 *  truncado que vinha antes. */
function formatErr(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err.slice(0, 200);
  if (err instanceof Error) {
    const e = err as Error & { code?: string; cause?: unknown };
    const parts = [e.message];
    if (e.code) parts.push(`código: ${e.code}`);
    if (e.cause) {
      try { parts.push(`causa: ${e.cause instanceof Error ? e.cause.message : String(e.cause)}`); }
      catch { parts.push('causa: [indisponível]'); }
    }
    return parts.join(' · ').slice(0, 200);
  }
  try { return JSON.stringify(err).slice(0, 200); } catch { return String(err).slice(0, 200); }
}

interface PantryItem {
  product_id: string;
  name: string;
  base_unit: 'G' | 'ML' | 'UN' | null;
  quantity_base: number;
  low_threshold_base: number | null;
  isLow: boolean;
  /** v101: indica controle de estoque — vem de listClassifiedActive() (Com/Sem). */
  stock_control?: number | null;
}

export default function DespensaScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [listaTab, setListaTab] = React.useState<'ESTOQUE' | 'COMPRA'>('ESTOQUE');
  /** v133 (item 25) — busca na aba Estoque, mesmo campo do Catálogo. */
  const [search, setSearch] = React.useState('');
  const [items, setItems] = React.useState<PantryItem[]>([]);
  const filteredItems = React.useMemo(() => {
    const q = productKey(search);
    if (!q) return items;
    return items.filter((i) => productKey(i.name).includes(q));
  }, [items, search]);
  /** v101 — base da aba Lista de Compra: classificados pelo usuário (USER) com ou
   *  sem controle — independentes de `listPantry` que filtra Com controle. */
  // const [classifiedActive, setClassifiedActive] = React.useState<PantryItem[]>([]);
  // v104: o carrinho único saiu — as listas vêm de shoppingList.listSummaries().
  const [lists, setLists] = React.useState<ShoppingListSummary[]>([]);
  const [previewListId, setPreviewListId] = React.useState<string | null>(null);
  const [previewListData, setPreviewListData] = React.useState<ListaCompraProduct[]>([]);
  const [previewListMeta, setPreviewListMeta] = React.useState<{
    name: string; updatedAt: string;
  } | null>(null);
  const [visao, setVisao] = React.useState<'CATEGORIA' | 'LOJA'>('CATEGORIA');
  /** v106 — anti duplo toque do PDF (gera + compartilha). */
  const [pdfBusy, setPdfBusy] = React.useState(false);

  const reloadLists = React.useCallback(async () => {
    const summaries = await services.shoppingList.listSummaries();
    setLists(summaries);
  }, [services]);

  const reloadPreview = React.useCallback(async (listId: string) => {
    try {
      const [meta, items] = await Promise.all([
        services.shoppingList.getList(listId),
        services.shoppingList.getItems(listId),
      ]);
      if (!meta) {
        setPreviewListId(null);
        setPreviewListData([]);
        setPreviewListMeta(null);
        return;
      }
      const data = await services.pantry.getListaCompraData(
        items.map((it) => ({ productId: it.product_id, qtyBase: it.qty_base }))
      );
      setPreviewListData(data);
      setPreviewListMeta({ name: meta.name, updatedAt: meta.updated_at });
    } catch {
      setPreviewListData([]);
    }
  }, [services]);

  const load = React.useCallback(async () => {
    const lst = await services.pantry.listPantry();
    setItems(lst as unknown as PantryItem[]);
    await reloadLists();
    if (previewListId) await reloadPreview(previewListId);
  }, [services, previewListId, reloadLists, reloadPreview]);

  useDataEffect(load);

  // v104 — abrir uma lista do menu "Ver lista"
  const openList = async (listId: string) => {
    setPreviewListId(listId);
    await reloadPreview(listId);
  };

  // v104 — voltar do preview para a lista de listas (botão dentro do preview)
  const closeList = () => {
    setPreviewListId(null);
    setPreviewListData([]);
    setPreviewListMeta(null);
  };

  const deleteList = async (listId: string) => {
    try {
      await services.shoppingList.delete(listId);
      bump();
      if (previewListId === listId) closeList();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  // v68: handler por id (estável) — as linhas memoizadas não mudam de callbacks.
  // v104: o `deltaUi` aqui é na ESCALA DA UI (±1 = 1 passo visível). Para
  // produtos em Kilos a base é grama, então o passo de "1" = 0,1 kg = 100 g na
  // base (delta em GRAMA). Para UN/ML, o passo = a própria unidade.
  const moveById = React.useCallback(async (productId: string, deltaUi: number, reason: 'CONSUMPTION' | 'WASTE' | 'CORRECTION') => {
    try {
      const item = items.find((i) => i.product_id === productId);
      const baseUnit = item?.base_unit ?? null;
      const step = baseUnit === 'G' ? 100 : 1; // KG → 100 g; UN/ML → 1 un/ml
      const deltaBase = deltaUi * step;
      await services.pantry.registerManualMovement({ productId, deltaBase, reason });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump, items]);

  // v133 (item 24) — quantidade digitada: ajusta o estoque para o valor
  // absoluto (diferença vira movimento de CORRECTION). 0 zera o estoque.
  const setQtyById = React.useCallback(async (productId: string, targetBase: number) => {
    try {
      const item = items.find((i) => i.product_id === productId);
      if (!item) return;
      const delta = targetBase - item.quantity_base;
      if (delta === 0) return;
      await services.pantry.registerManualMovement({ productId, deltaBase: delta, reason: 'CORRECTION' });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump, items]);

  const fmtQty = (item: PantryItem): string => {
    // v104: a seleção `pc.stock_control` agora chega do repo, então esta
    // checagem está correta (antes chegava undefined). Para ESTOQUE, o
    // listPantry JÁ filtra stock_control=1 — esta defesa é mantida só se um
    // item escapar do filtro em uma corrida futura.
    if ((item.stock_control ?? 0) !== 1) return 'Sem controle';
    return formatStockQty(item.base_unit, item.quantity_base);
  };

  // ---------- v104: formatação dos preços da lista ----------
  const priceLabel = (offer: ListaCompraOffer): string => {
    if (offer.dim === 'G') return `${formatBRL(Math.round(offer.unitPriceBaseCents * 1000))}/KG`;
    if (offer.dim === 'ML') return `${formatBRL(Math.round(offer.unitPriceBaseCents * 1000))}/L`;
    // v32: mostra a embalagem da nota (BDJ, PCT, CX...) quando o preço por
    // unidade base é o mesmo da embalagem; para DZ (12 un) mostra os dois.
    const u = (offer.unitOriginal ?? '').trim().toUpperCase();
    const isPackaging = !!u && !['UN', 'UND', 'UNIDADE', 'UNIDADES'].includes(u);
    if (isPackaging && offer.notePriceCents > 0) {
      if (Math.abs(offer.unitFactor - 1) < 0.001) {
        return `${formatBRL(Math.round(offer.notePriceCents))}/${u}`;
      }
      return `${formatBRL(Math.round(offer.unitPriceBaseCents * 100) / 100)}/UN · ${formatBRL(Math.round(offer.notePriceCents))}/${u}`;
    }
    return `${formatBRL(Math.round(offer.unitPriceBaseCents * 100) / 100)}/UN`;
  };

  /** v104 — helper de cálculo: preço do ITEM na loja = qty × unitPriceBase,
   *  SEMPRE na UNIDADE BASE. Para KG (g) e ML (ml) o unitPriceBase já é
   *  por grama/ml — multiplicar pela qty em g/ml dá o total em REAL. UN é
   *  análogo (preço por unidade × quantidade de unidades). */
  const itemTotalCents = (p: ListaCompraProduct, o: ListaCompraOffer): number =>
    p.qtyBase * o.unitPriceBaseCents;

  const catLabel = (p: ListaCompraProduct): string =>
    p.parentCategoryName ? `${p.parentCategoryName} ▸ ${p.categoryName}` : p.categoryName ?? 'Sem categoria';

  /** VISÃO ① — POR CATEGORIA: menor preço de cada item + loja + data +
   *  subtotal = qty × preço unitário BASE. */
  const porCategoria = React.useMemo(() => {
    const groups = new Map<string, Array<{ p: ListaCompraProduct; melhor: ListaCompraOffer | null; subtotalCents: number }>>();
    for (const p of previewListData) {
      const melhor = p.offers.length > 0
        ? p.offers.reduce((a, b) => (b.unitPriceBaseCents < a.unitPriceBaseCents ? b : a))
        : null;
      const subtotalCents = melhor ? itemTotalCents(p, melhor) : 0;
      const key = catLabel(p);
      const arr = groups.get(key) ?? [];
      arr.push({ p, melhor, subtotalCents });
      groups.set(key, arr);
    }
    return [...groups.entries()]
      .map(([cat, items]) => ({
        cat,
        items,
        totalCents: items.reduce((a, b) => a + b.subtotalCents, 0),
      }))
      .sort((a, b) => a.cat.localeCompare(b.cat));
  }, [previewListData]);

  /** VISÃO ② — POR LOJA: loja ▸ categoria ▸ item (preço NA loja) +
   *  total da loja = soma de qty × unitPriceBaseCents para cada item (correto
   *  para KG/UN/ML). v104 — antes somava só `unitPriceBaseCents` (preço
   *  unitário) e ignorava a quantidade. */
  const porLoja = React.useMemo(() => {
    const lojaMap = new Map<string, Map<string, Array<{ p: ListaCompraProduct; offer: ListaCompraOffer; subtotalCents: number }>>>();
    for (const p of previewListData) {
      for (const o of p.offers) {
        const cats = lojaMap.get(o.storeName) ?? new Map();
        const key = catLabel(p);
        const arr = cats.get(key) ?? [];
        arr.push({ p, offer: o, subtotalCents: itemTotalCents(p, o) });
        cats.set(key, arr);
        lojaMap.set(o.storeName, cats);
      }
    }
    return [...lojaMap.entries()]
      .map(([loja, cats]) => {
        const todos = [...cats.values()].flat();
        const total = todos.reduce((a, b) => a + b.subtotalCents, 0);
        const faltam = previewListData.length - todos.length;
        return { loja, cats: [...cats.entries()].sort((a, b) => a[0].localeCompare(b[0])), total, faltam };
      })
      .sort((a, b) => a.total - b.total);
  }, [previewListData]);

  // v104 — ações do menu "⋮" das listas salvas:
  // "Ver lista" abre previewListId (mantém layout e visões atuais).
  // "Gerar Lista" produz o PDF agrupado conforme a visão ativa e compartilha.
  // v106 — anti duplo toque + erro completo + cópia do PDF com nome limpo +
  // fallback para o diálogo nativo de impressão.
  const generatePdf = async (grouping: 'CATEGORIA' | 'LOJA') => {
    if (pdfBusy) return;
    setPdfBusy(true);
    let generatedUri: string | null = null;
    const stamp = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    // v108 — nome legível, sem ":" (caractere inválido em arquivo no
    // Android/Windows). Hífen entre HH e MM é o equivalente seguro.
    const fileName = `Lista_Compra_${pad(stamp.getDate())}-${pad(stamp.getMonth() + 1)}-${stamp.getFullYear()}_${pad(stamp.getHours())}-${pad(stamp.getMinutes())}.pdf`;
    try {
      const { printListaPdf } = await import('../src/lib/listaPdf');
      const groups = grouping === 'CATEGORIA'
        ? porCategoria.map((g) => ({
            title: g.cat,
            lines: g.items.map(({ p, melhor, subtotalCents }) => ({
              productName: displayProductName(p.name),
              qty: formatQtyForPdf(p),
              // v106 — "R$ 19,90/KG · R$ 9,95" (preço unitário + total do item).
              priceLabel: melhor
                ? `${priceLabel(melhor)} · ${formatBRL(Math.round(subtotalCents * 100) / 100)}`
                : undefined,
              categoryLabel: melhor?.storeName ?? undefined,
            })),
            totalLabel: formatBRL(Math.round(g.totalCents * 100) / 100),
          }))
        : porLoja.map((g) => ({
            title: `${g.loja} · ${formatBRL(Math.round(g.total * 100) / 100)}`,
            lines: g.cats.flatMap(([cat, prods]) => prods.map(({ p, offer, subtotalCents }) => ({
              productName: displayProductName(p.name),
              qty: formatQtyForPdf(p),
              priceLabel: `${priceLabel(offer)} · ${formatBRL(Math.round(subtotalCents * 100) / 100)}`,
              categoryLabel: cat,
            }))),
          }));
      const grandTotalCents = grouping === 'CATEGORIA'
        ? porCategoria.reduce((a, b) => a + b.totalCents, 0)
        : porLoja.reduce((a, b) => a + b.total, 0);
      const input = {
        title: previewListMeta?.name ?? 'Lista de Compra',
        subtitle: grouping === 'LOJA' ? 'Agrupado por loja' : 'Agrupado por categoria',
        groups,
        grandTotalLabel: formatBRL(Math.round(grandTotalCents * 100) / 100),
      };
      const { uri } = await printListaPdf(input);
      generatedUri = uri;
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        showToast('PDF gerado — sem app de compartilhamento no aparelho');
        return;
      }
      // v106 — copia o PDF para o cache com nome limpo (muitos visualizadores
      // ignoram nomes tipo "Print_AAA..."). Compartilha a cópia. Em fallback
      // (cópia falha), usa o URI original.
      const targetUri = `${FileSystem.cacheDirectory ?? ''}${fileName}`;
      let shareUri = uri;
      if (targetUri) {
        try {
          // v108 — apagar o destino antes de copiar: dois PDFs no mesmo
          // minuto cairiam no fallback de nome estranho (Expo-prefixado) e
          // o usuário perdia o arquivo limpo.
          await FileSystem.deleteAsync(targetUri, { idempotent: true });
          await FileSystem.copyAsync({ from: uri, to: targetUri });
          shareUri = targetUri;
        } catch (copyErr) {
          console.warn('[despensa] Falha ao copiar PDF para cache — usando URI original.', copyErr);
        }
      }
      try {
        await Sharing.shareAsync(shareUri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Compartilhar lista',
          UTI: 'com.adobe.pdf',
        } as Parameters<typeof Sharing.shareAsync>[1]);
      } catch (shareErr) {
        // v106 — fallback: abre o diálogo nativo do sistema (permite "Salvar
        // como PDF" no Android). Se também falhar, mostra causa completa.
        const fullShare = formatErr(shareErr);
        console.warn('[despensa] Sharing.shareAsync falhou; tentando Print.printAsync.', shareErr);
        try {
          await Print.printAsync({ uri });
          showToast('PDF aberto para impressão/salvar — escolha "Salvar como PDF" se quiser o arquivo.');
        } catch (printErr) {
          console.warn('[despensa] Print.printAsync também falhou.', printErr);
          const fullPrint = formatErr(printErr);
          showToast(`PDF gerado, mas falhou compartilhar: ${fullPrint || fullShare}`, 'err');
        }
      }
    } catch (err) {
      const msg = formatErr(err);
      console.warn('[despensa] Falha ao gerar/compartilhar PDF.', err, { generatedUri, fileName });
      const tail = `PDF: ${generatedUri ?? '—'} · arquivo: ${fileName}`;
      showToast(`${msg || 'Falha ao gerar PDF'} — ${tail}`.slice(0, 320), 'err');
    } finally {
      setPdfBusy(false);
    }
  };

  // v86 (DESEMPENHO): as abas ficam FIXAS no topo (headerArea) e a lista do
  // estoque é VIRTUALIZADA (FlashList) — antes cada produto da despensa era
  // montado de uma vez dentro da ScrollView.
  const tabs = (
    <View className="flex-row gap-1.5">
      <Pressable
        onPress={() => setListaTab('ESTOQUE')}
        className={`flex-1 items-center rounded-xl border py-2 ${listaTab === 'ESTOQUE' ? 'bg-[#064E3B] border-transparent' : 'bg-white border-slate-200'}`}
        accessibilityRole="button"
      >
        <Text className={`text-xs font-semibold ${listaTab === 'ESTOQUE' ? 'text-white' : 'text-slate-600'}`}>Estoque</Text>
      </Pressable>
      <Pressable
        onPress={() => setListaTab('COMPRA')}
        className={`flex-1 items-center rounded-xl border py-2 ${listaTab === 'COMPRA' ? 'bg-[#064E3B] border-transparent' : 'bg-white border-slate-200'}`}
        accessibilityRole="button"
      >
        <Text className={`text-xs font-semibold ${listaTab === 'COMPRA' ? 'text-white' : 'text-slate-600'}`}>
          Lista de Compra{lists.length > 0 ? ` (${lists.length})` : ''}
        </Text>
      </Pressable>
    </View>
  );

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo).
  // ＋ no cabeçalho, no mesmo nível do título — padrão do sistema (decidido por Tiago, 2026-12-09): o botão grande do rodapé saiu. O ＋ abre o que a aba ativa mostra: novo produto (Estoque) ou nova lista (Lista de Compra).
  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Despensa</Text>
      <Pressable
        onPress={() => router.push(listaTab === 'ESTOQUE' ? '/produtos/novo' : '/lista-compra-nova')}
        accessibilityRole="button"
        accessibilityLabel={listaTab === 'ESTOQUE' ? 'Novo produto' : 'Nova lista'}
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">＋</Text>
      </Pressable>
    </View>
  );

  return (
    <Screen
      hero={hero}
      headerArea={
        // v133 (item 25) — busca só na aba Estoque, fixa abaixo das abas.
        // Barra arredondada sem rótulo (esboço aprovado).
        listaTab === 'ESTOQUE' ? (
          <View className="gap-2">
            {tabs}
            <View className="flex-row items-center gap-2 bg-white border border-slate-200 rounded-2xl px-3 py-2.5">
              <Ionicons name="search-outline" size={20} color="#64748B" />
              <TextInput
                className="flex-1 text-base text-slate-900"
                value={search}
                onChangeText={setSearch}
                placeholder="Ex.: Café • Gourmet • 500G"
                placeholderTextColor="#94a3b8"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
          </View>
        ) : tabs
      }
      body={
        listaTab === 'ESTOQUE' ? (
          <FlashList
            data={filteredItems}
            keyExtractor={(item) => item.product_id}
            renderItem={({ item }) => (
              <View className="pb-1.5">
                <PantryRow item={item} qtyLabel={fmtQty(item)} onMove={moveById} onSetQty={setQtyById} />
              </View>
            )}
            contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32 }}
            ListEmptyComponent={
              <View className="pt-4">
                {search.trim() ? (
                  <EmptyState icon="🔍" title="Nada encontrado" hint="Nenhum produto do estoque combina com essa busca." />
                ) : (
                  <EmptyState icon="🧺" title="Despensa vazia" hint="Produtos aparecem aqui via NFC-e ou cadastro manual. Toque no ＋ para cadastrar." />
                )}
              </View>
            }
          />
        ) : undefined
      }
    >
      {listaTab === 'COMPRA' ? (
        previewListId ? (
          /* v104 — PREVIEW de uma lista salva: layout e visões idênticos ao
           * carrinho antigo + botões para ajustar quantidade, incluir e
           * remover itens, e gerar PDF. */
          <ListPreview
            listName={previewListMeta?.name ?? 'Lista'}
            updatedAt={previewListMeta?.updatedAt ?? ''}
            data={previewListData}
            visao={visao}
            setVisao={setVisao}
            porCategoria={porCategoria}
            porLoja={porLoja}
            priceLabel={priceLabel}
            formatBRL={formatBRL}
            pdfBusy={pdfBusy}
            onClose={closeList}
            onGeneratePdf={generatePdf}
            onRemoveItem={async (productId) => {
              await services.shoppingList.removeItem(previewListId, productId);
              bump(); // recarrega lista e preview pelo useDataEffect
            }}
            onSetQty={async (productId, qtyBase) => {
              await services.shoppingList.setItemQty(previewListId, productId, qtyBase);
              bump(); // recarrega lista e preview pelo useDataEffect
            }}
          />
        ) : (
          /* v104 — LISTA DE LISTAS salvas. */
          <>
            <Card className="gap-2">
              <View className="flex-row justify-between items-center">
                <Text className="font-semibold text-slate-900">Listas salvas</Text>
                <Text className="text-xs text-slate-500">{lists.length} lista(s)</Text>
              </View>
              <Pressable
                onPress={() => router.push('/lista-compra-nova')}
                accessibilityRole="button"
                accessibilityLabel="Criar nova lista"
                className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex-row items-center justify-between"
              >
                <Text className="text-emerald-800 font-medium">＋ Nova lista de compra</Text>
                <Text className="text-emerald-600 font-bold">＋</Text>
              </Pressable>
            </Card>
            {lists.length === 0 ? (
              <EmptyState icon="🛒" title="Nenhuma lista" hint="Toque em ＋ Nova lista ou no botão ＋ do cabeçalho para montar a primeira." />
            ) : (
              lists.map((lst) => (
                <ListRow
                  key={lst.id}
                  list={lst}
                  fmtTotal={(c) => formatBRL(Math.round(c * 100) / 100)}
                  onPress={() => openList(lst.id)}
                  onDelete={() => deleteList(lst.id)}
                />
              ))
            )}
          </>
        )
      ) : null}
    </Screen>
  );
}

// ----------------------------------------------------------------------------
// COMPONENTES
// ----------------------------------------------------------------------------

/** v104 — formata quantidade da lista para o PDF (KG, UN, ML). */
function formatQtyForPdf(p: ListaCompraProduct): string {
  if ((p.baseUnit ?? p.dim) === 'G') {
    const kg = p.qtyBase / 1000;
    return `${kg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} KG`;
  }
  if ((p.baseUnit ?? p.dim) === 'ML') return `${p.qtyBase} ML`;
  return `${p.qtyBase} UN`;
}

/** v68 — linha MEMOIZADA da despensa (props primitivas + callback estável).
 *  v104 — removeu o botão "=" (era ajuste rápido da v19, sem util).
 *  v133 (item 24) — tocar no número da quantidade abre campo para digitar
 *  (kg com vírgula, ex.: 0,5); confirmar ajusta o estoque para o valor.
 *  v133 (item 26) — tocar no nome abre a edição do produto. */
const PantryRow = React.memo(function PantryRow({ item, qtyLabel, onMove, onSetQty }: {
  item: PantryItem;
  qtyLabel: string;
  onMove: (productId: string, deltaUi: number, reason: 'CONSUMPTION' | 'WASTE' | 'CORRECTION') => void;
  onSetQty: (productId: string, targetBase: number) => void;
}) {
  const editable = (item.stock_control ?? 0) === 1;
  const isKg = item.base_unit === 'G';
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState('');
  /** Trava o commit (onBlur + onSubmitEditing disparam juntos — sem ela o
   *  ajuste seria registrado duas vezes). */
  const committedRef = React.useRef(false);
  // Texto inicial da edição: quantidade atual na unidade da UI (kg / un / ml).
  const startEditing = () => {
    if (!editable) return;
    setText(isKg ? gramsToKgText(item.quantity_base) : String(item.quantity_base));
    committedRef.current = false;
    setEditing(true);
  };
  const commit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    setEditing(false);
    const target = isKg ? parseKgToGrams(text) : Number.parseInt(text.replace(',', '.'), 10);
    if (!Number.isFinite(target) || target < 0) return;
    onSetQty(item.product_id, Math.round(target));
  };
  return (
    <Card className="!py-3">
      <View className="flex-row justify-between items-center">
        <View className="flex-1">
          <Pressable
            onPress={() => router.push(`/produtos/${item.product_id}`)}
            accessibilityRole="button"
            accessibilityLabel={`Editar ${item.name}`}
          >
            <Text className="font-semibold text-slate-900">{displayProductName(item.name)}</Text>
          </Pressable>
          {editing ? (
            <TextInput
              value={text}
              onChangeText={setText}
              keyboardType={isKg ? 'decimal-pad' : 'numeric'}
              returnKeyType="done"
              autoFocus
              onBlur={commit}
              onSubmitEditing={commit}
              placeholder={isKg ? 'Ex.: 0,5 KG' : 'Ex.: 2'}
              placeholderTextColor="#94a3b8"
              accessibilityLabel="Quantidade em estoque"
              style={{ fontSize: 14, fontWeight: '700', color: '#065f46', paddingVertical: 2, minWidth: 80 }}
            />
          ) : (
            <Pressable onPress={startEditing} accessibilityRole="button" accessibilityLabel={editable ? 'Editar quantidade' : undefined} disabled={!editable}>
              <Text className={`text-sm font-bold ${item.isLow ? 'text-rose-600' : 'text-emerald-700'}`}>{qtyLabel}</Text>
            </Pressable>
          )}
          {item.isLow ? <Text className="text-xs text-rose-500 mt-0.5">⚠ Estoque baixo</Text> : null}
        </View>
        <View className="flex-row gap-1">
          <Pressable onPress={() => onMove(item.product_id, -1, 'CONSUMPTION')} accessibilityRole="button" className="bg-slate-100 rounded-lg px-3 py-2">
            <Text className="font-bold text-slate-700">−1</Text>
          </Pressable>
          <Pressable onPress={() => onMove(item.product_id, +1, 'CORRECTION')} accessibilityRole="button" className="bg-emerald-50 rounded-lg px-3 py-2">
            <Text className="font-bold text-emerald-700">+1</Text>
          </Pressable>
        </View>
      </View>
    </Card>
  );
});

/** v104 — linha da lista de listas salvas (nome · data · nº itens · total
 *  estimado · menu ⋮ com Ver lista / Gerar Lista / Excluir). */
function ListRow({ list, fmtTotal, onPress, onDelete }: {
  list: ShoppingListSummary;
  fmtTotal: (cents: number) => string;
  onPress: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  return (
    <View className="relative">
      <Card className="!py-3">
        <View className="flex-row justify-between items-center">
          <Pressable onPress={onPress} accessibilityRole="button" className="flex-1" accessibilityLabel={`Abrir ${list.name}`}>
            <Text className="font-semibold text-slate-900" numberOfLines={1}>{list.name}</Text>
            <Text className="text-xs text-slate-500 mt-0.5">
              {ymdToBr(list.updated_at.slice(0, 10))} · {list.itemCount} item(ns) · {fmtTotal(list.estimatedTotalCents)}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setMenuOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel="Mais opções"
            className="bg-slate-100 rounded-lg px-3 py-2"
          >
            <Text className="text-slate-700 font-bold">⋮</Text>
          </Pressable>
        </View>
      </Card>
      {menuOpen ? (
        <View className={`absolute right-2 top-12 z-10 bg-white border border-slate-200 rounded-xl p-1 shadow-lg`}>
          <Pressable
            onPress={() => { setMenuOpen(false); onPress(); }}
            accessibilityRole="button"
            className="px-4 py-2 rounded-lg"
          >
            <Text className="text-slate-800 font-medium">Ver lista</Text>
          </Pressable>
          <Pressable
            onPress={() => { setMenuOpen(false); onDelete(); }}
            accessibilityRole="button"
            className="px-4 py-2 rounded-lg"
          >
            <Text className="text-rose-700 font-medium">Excluir lista</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** v106 — item agrupado por loja (preço daquela loja + subtotal). */
type PorLojaItem = { p: ListaCompraProduct; offer: ListaCompraOffer; subtotalCents: number };
/** v106 — agrupamento por loja: cats são [categoria, itens[]]. */
type PorLojaGroup = {
  loja: string;
  cats: Array<[string, PorLojaItem[]]>;
  total: number;
  /** Itens da lista que NÃO têm oferta nesta loja (cobre o "rodapé N sem preço"). */
  faltam: number;
};

/** v104 — preview de uma lista (mantém layout e visões atuais do v72 +
 *  botões para alterar quantidade / excluir / gerar PDF).
 *  v106 — recebe `porLoja` pré-calculada (com subtotalCents e `faltam`),
 *  e expõe `pdfBusy` para travar o botão enquanto gera/compartilha. */
function ListPreview(props: {
  listName: string;
  updatedAt: string;
  data: ListaCompraProduct[];
  visao: 'CATEGORIA' | 'LOJA';
  setVisao: (v: 'CATEGORIA' | 'LOJA') => void;
  porCategoria: Array<{ cat: string; items: Array<{ p: ListaCompraProduct; melhor: ListaCompraOffer | null; subtotalCents: number }>; totalCents: number }>;
  porLoja: PorLojaGroup[];
  priceLabel: (offer: ListaCompraOffer) => string;
  formatBRL: (cents: number) => string;
  pdfBusy: boolean;
  onClose: () => void;
  onGeneratePdf: (grouping: 'CATEGORIA' | 'LOJA') => Promise<void>;
  onRemoveItem: (productId: string) => Promise<void>;
  onSetQty: (productId: string, qtyBase: number) => Promise<void>;
}) {
  const totalLista = props.porCategoria.reduce((a, b) => a + b.totalCents, 0);
  const semPreco = props.data.filter((p) => p.offers.length === 0).length;
  return (
    <>
      <Card className="gap-2">
        <View className="flex-row justify-between items-center">
          <Pressable onPress={props.onClose} accessibilityRole="button" accessibilityLabel="Voltar" className="bg-slate-100 rounded-lg px-3 py-2">
            <Text className="font-bold text-slate-700">‹</Text>
          </Pressable>
          <Text className="font-semibold text-slate-900 flex-1 text-center" numberOfLines={1}>{props.listName}</Text>
          <Pressable
            onPress={() => props.onGeneratePdf(props.visao)}
            disabled={props.pdfBusy}
            accessibilityRole="button"
            accessibilityState={{ disabled: props.pdfBusy }}
            accessibilityLabel={props.pdfBusy ? 'Gerando PDF' : 'Gerar PDF da lista'}
            className={`rounded-lg px-3 py-2 ${props.pdfBusy ? 'bg-slate-100' : 'bg-emerald-50'}`}
          >
            <Text className={`font-bold ${props.pdfBusy ? 'text-slate-400' : 'text-emerald-700'}`}>
              {props.pdfBusy ? 'Gerando…' : 'PDF'}
            </Text>
          </Pressable>
        </View>
      </Card>

      {props.data.length === 0 ? (
        <EmptyState icon="🛒" title="Lista vazia" hint="Esta lista não tem itens. Crie uma nova lista ou inclua produtos na Lista de Compra." />
      ) : (
        <>
          {/* v47: TOTAL DA LISTA sempre visível, igual nas duas visões */}
          <Card className="!py-3 flex-row justify-between items-center">
            <View className="flex-1">
              {/* v133 (item 30) — o total do topo mistura lojas (melhor preço
                  de cada item), então o rótulo diz isso para não confundir
                  com o total de uma loja só. */}
              <Text className="text-xs text-slate-500">Menor total possível (misturando lojas)</Text>
              <Text className="text-xs text-slate-400">
                {props.data.length} item(ns) · melhor preço de cada um
                {semPreco > 0 ? ` · ${semPreco} sem preço` : ''}
              </Text>
            </View>
            <Text className="text-xl font-bold text-emerald-700">
              {props.formatBRL(Math.round(totalLista * 100) / 100)}
            </Text>
          </Card>
          <View className="flex-row gap-1.5">
            <Pressable
              onPress={() => props.setVisao('CATEGORIA')}
              className={`flex-1 items-center rounded-xl border py-2 ${props.visao === 'CATEGORIA' ? 'bg-slate-800 border-transparent' : 'bg-white border-slate-200'}`}
              accessibilityRole="button"
            >
              <Text className={`text-xs font-semibold ${props.visao === 'CATEGORIA' ? 'text-white' : 'text-slate-600'}`}>Por categoria</Text>
            </Pressable>
            <Pressable
              onPress={() => props.setVisao('LOJA')}
              className={`flex-1 items-center rounded-xl border py-2 ${props.visao === 'LOJA' ? 'bg-slate-800 border-transparent' : 'bg-white border-slate-200'}`}
              accessibilityRole="button"
            >
              <Text className={`text-xs font-semibold ${props.visao === 'LOJA' ? 'text-white' : 'text-slate-600'}`}>Por loja</Text>
            </Pressable>
          </View>

          {props.visao === 'CATEGORIA' ? (
            <>
              {props.porCategoria.map((gCat) => (
                <View key={gCat.cat} className="gap-1.5">
                  <View className="flex-row justify-between items-center mt-1 px-1">
                    <Text className="font-semibold text-slate-900 flex-1">{gCat.cat}</Text>
                    <Text className="text-sm font-bold text-slate-700">
                      {props.formatBRL(Math.round(gCat.totalCents * 100) / 100)}
                    </Text>
                  </View>
                  {gCat.items.map(({ p, melhor, subtotalCents }) => (
                    <PreviewItemCard
                      key={p.productId}
                      p={p}
                      rightLabel={melhor ? props.priceLabel(melhor) : 'sem preço em notas lidas'}
                      rightSubLabel={melhor ? `${melhor.storeName} · ${melhor.date ? ymdToBr(melhor.date) : '—'}` : undefined}
                      subtotalLabel={melhor ? props.formatBRL(Math.round(subtotalCents * 100) / 100) : undefined}
                      priceLabel={props.priceLabel}
                      onRemove={() => props.onRemoveItem(p.productId)}
                      onSetQty={(qty) => props.onSetQty(p.productId, qty)}
                    />
                  ))}
                </View>
              ))}
              {/* v133 (item 31) — rodapé com fórmula removido; o número já fala por si. */}
            </>
          ) : (
            <ListPreviewPorLoja
              data={props.data}
              porLoja={props.porLoja}
              priceLabel={props.priceLabel}
              formatBRL={props.formatBRL}
              onRemoveItem={props.onRemoveItem}
              onSetQty={props.onSetQty}
            />
          )}
        </>
      )}
    </>
  );
}

/** v104 — visão POR LOJA do preview: mesmo agrupamento do v72, mas totais
 *  MULTIPLICAM qty × preço (a regra correta do cálculo). */
function ListPreviewPorLoja(props: {
  data: ListaCompraProduct[];
  porLoja: PorLojaGroup[];
  priceLabel: (offer: ListaCompraOffer) => string;
  formatBRL: (cents: number) => string;
  onRemoveItem: (productId: string) => Promise<void>;
  onSetQty: (productId: string, qtyBase: number) => Promise<void>;
}) {
  return (
    <>
      {props.porLoja.map(({ loja, cats, total, faltam }) => (
        <Card key={loja} className="gap-1.5">
          {/* v47: nome da loja QUEBRA em até 2 linhas (flex-1) e o total fica
              fixo à direita — antes o nome estourava e cortava o total. */}
          <View className="flex-row justify-between items-start gap-2">
            <Text className="flex-1 font-semibold text-slate-900" numberOfLines={2}>{loja}</Text>
            <View className="items-end flex-shrink-0">
              <Text className="text-base font-bold text-emerald-700">{props.formatBRL(Math.round(total * 100) / 100)}</Text>
              <Text className="text-xs text-slate-400">
                {props.data.length - faltam} de {props.data.length} item(ns)
              </Text>
            </View>
          </View>
          {cats.map(([cat, prods]) => (
            <View key={cat} className="pl-2 gap-1">
              <Text className="text-xs font-semibold text-slate-500">{cat}</Text>
              {prods.map(({ p, offer, subtotalCents }) => (
                <PreviewItemCard
                  key={p.productId}
                  p={p}
                  rightLabel={props.priceLabel(offer)}
                  rightSubLabel={offer.date ? `compra em ${ymdToBr(offer.date)}` : undefined}
                  subtotalLabel={props.formatBRL(Math.round(subtotalCents * 100) / 100)}
                  priceLabel={props.priceLabel}
                  onRemove={() => props.onRemoveItem(p.productId)}
                  onSetQty={(qty) => props.onSetQty(p.productId, qty)}
                />
              ))}
            </View>
          ))}
          {faltam > 0 ? (
            <Text className="text-xs text-slate-400 px-1">
              {faltam} item(ns) sem preço nesta loja
            </Text>
          ) : null}
        </Card>
      ))}
      {props.data.filter((p) => p.offers.length === 0).length > 0 ? (
        <Card className="gap-1.5 !py-3 border-slate-200">
          <Text className="text-xs font-semibold text-slate-500">Sem preço em notas lidas</Text>
          {props.data
            .filter((p) => p.offers.length === 0)
            .map((p) => (
              <PreviewItemCard
                key={p.productId}
                p={p}
                rightLabel="sem preço em notas lidas"
                priceLabel={props.priceLabel}
                onRemove={() => props.onRemoveItem(p.productId)}
                onSetQty={(qty) => props.onSetQty(p.productId, qty)}
              />
            ))}
        </Card>
      ) : null}
      {/* v133 (item 31) — fórmula removida; fica só a ordem (da mais barata para a mais cara). */}
      <Text className="text-xs text-slate-400 px-1">
        Da mais barata para a mais cara.
      </Text>
    </>
  );
}

/** v104 — cartão de item dentro do preview: nome, quantidade editável,
 *  preço e botão remover. */
function PreviewItemCard(props: {
  p: ListaCompraProduct;
  rightLabel: string;
  rightSubLabel?: string;
  subtotalLabel?: string;
  priceLabel: (offer: ListaCompraOffer) => string;
  onRemove: () => void | Promise<void>;
  onSetQty: (qtyBase: number) => void | Promise<void>;
}) {
  const baseUnit = props.p.baseUnit ?? props.p.dim;
  const isKg = baseUnit === 'G';
  const step = isKg ? 100 : 1;
  const [qtyText, setQtyText] = React.useState(toQtyText(props.p.qtyBase, isKg));
  React.useEffect(() => { setQtyText(toQtyText(props.p.qtyBase, isKg)); }, [props.p.qtyBase, isKg]);
  // v133 (item 27) — quantidade digitável: tocar no número abre o campo.
  const [editing, setEditing] = React.useState(false);
  const [editText, setEditText] = React.useState('');
  const committedRef = React.useRef(false);
  const startEditing = () => {
    setEditText(toQtyText(props.p.qtyBase, isKg));
    committedRef.current = false;
    setEditing(true);
  };
  const commitQty = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    setEditing(false);
    const target = isKg ? parseKgToGrams(editText) : Number.parseInt(editText.replace(',', '.'), 10);
    if (!Number.isFinite(target) || target <= 0) return;
    props.onSetQty(Math.round(target));
  };
  return (
    <Card className="!py-2 !px-3 border-slate-100">
      {/* v47: nome por inteiro (quebra se precisar) + SUBTOTAL do item à
          direita; preço unitário e loja/data numa linha de detalhe embaixo,
          na largura toda — nada de nome cortado em "ALF…". */}
      <View className="flex-row justify-between items-start gap-2">
        <Text className="flex-1 text-sm font-medium text-slate-800">{displayProductName(props.p.name)}</Text>
        {props.subtotalLabel ? (
          <Text className="text-sm font-bold text-slate-900">{props.subtotalLabel}</Text>
        ) : null}
      </View>
      <Text className={`text-xs mt-0.5 ${props.rightLabel === 'sem preço em notas lidas' ? 'text-slate-400' : 'text-slate-500'}`}>
        {props.rightLabel}
        {props.rightSubLabel ? ` · ${props.rightSubLabel}` : ''}
      </Text>
      <View className="flex-row items-center justify-between mt-2">
        <View className="flex-row items-center gap-1.5">
          <Pressable
            onPress={() => {
              const next = Math.max(step, props.p.qtyBase - step);
              props.onSetQty(next);
            }}
            accessibilityRole="button"
            className="bg-slate-100 rounded-md px-2 py-1"
          >
            <Text className="font-bold text-slate-700">−</Text>
          </Pressable>
          {editing ? (
            <TextInput
              value={editText}
              onChangeText={setEditText}
              keyboardType={isKg ? 'decimal-pad' : 'numeric'}
              returnKeyType="done"
              autoFocus
              onBlur={commitQty}
              onSubmitEditing={commitQty}
              placeholder={isKg ? 'Ex.: 0,5' : 'Ex.: 2'}
              placeholderTextColor="#94a3b8"
              accessibilityLabel="Quantidade na lista"
              style={{ minWidth: 64, fontSize: 14, fontWeight: '600', color: '#0f172a', paddingVertical: 4, textAlign: 'center' }}
            />
          ) : (
            <Pressable
              onPress={startEditing}
              accessibilityRole="button"
              accessibilityLabel="Editar quantidade"
              className="bg-white border border-slate-200 rounded-md px-2 py-1"
            >
              <Text className="text-sm font-semibold text-slate-800">
                {qtyText}{isKg ? ' KG' : baseUnit === 'ML' ? ' ML' : ' UN'}
              </Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => props.onSetQty(props.p.qtyBase + step)}
            accessibilityRole="button"
            className="bg-emerald-50 rounded-md px-2 py-1"
          >
            <Text className="font-bold text-emerald-700">＋</Text>
          </Pressable>
        </View>
        {/* v133 (item 27) — remover maior (alvo mínimo de 44px). */}
        <Pressable
          onPress={props.onRemove}
          accessibilityRole="button"
          accessibilityLabel={`Remover ${props.p.name} da lista`}
          className="bg-rose-50 rounded-md px-4 py-2.5 min-h-[44px] items-center justify-center"
        >
          <Text className="font-bold text-rose-700">remover</Text>
        </Pressable>
      </View>
    </Card>
  );
}

function toQtyText(qtyBase: number, isKg: boolean): string {
  if (isKg) {
    const kg = qtyBase / 1000;
    if (Number.isInteger(kg)) return String(kg);
    return kg.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  }
  return String(qtyBase);
}
