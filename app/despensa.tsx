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
import { View, Text, Pressable, TextInput, Share, type ScrollViewInstance } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { Ionicons } from '../src/components/icons';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { showToast } from '../lib/toast';
import { Screen, Card, EmptyState } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL, formatStockQty, parseDecimalToMilli, milliToDecimalText } from '../src/lib/money';
import { displayProductName, productKey } from '../src/lib/productName';
import { ymdToBr } from '../src/lib/dates';
import type { ListaCompraProduct, ListaCompraOffer } from '../src/services/PantryService';
import type { ShoppingListSummary } from '../src/services/ShoppingListService';
import { escolherCesta, type CestaEscolhida } from '../src/lib/listaCesta';
import { buildListaHtml, listaStorageKey, resumoLista } from '../src/lib/listaHtml';
import { criarLinkLista } from '../src/lib/listaSync';

/** v106 — junta mensagem + códigos de erro do nativo (expo-modules). Usado
 *  no catch do exportar para mostrar a causa completa em vez do cabeçalho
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
  /** Chave de busca e rótulo de quantidade prontos na carga (não por tecla/render). */
  searchKey: string;
  qtyLabel: string;
}

const pantryKeyExtractor = (item: PantryItem) => item.product_id;
const FLASH_CONTENT_STYLE = { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32 } as const;

function fmtQty(item: PantryItem): string {
  if ((item.stock_control ?? 0) !== 1) return 'Sem controle';
  return formatStockQty(item.base_unit, item.quantity_base);
}

function priceLabel(offer: ListaCompraOffer): string {
  if (offer.dim === 'G') return `${formatBRL(Math.round(offer.unitPriceBaseCents * 1000))}/KG`;
  if (offer.dim === 'ML') return `${formatBRL(Math.round(offer.unitPriceBaseCents * 1000))}/L`;
  const u = (offer.unitOriginal ?? '').trim().toUpperCase();
  const isPackaging = !!u && !['UN', 'UND', 'UNIDADE', 'UNIDADES'].includes(u);
  if (isPackaging && offer.notePriceCents > 0) {
    if (Math.abs(offer.unitFactor - 1) < 0.001) {
      return `${formatBRL(Math.round(offer.notePriceCents))}/${u}`;
    }
    return `${formatBRL(Math.round(offer.unitPriceBaseCents * 100) / 100)}/UN · ${formatBRL(Math.round(offer.notePriceCents))}/${u}`;
  }
  return `${formatBRL(Math.round(offer.unitPriceBaseCents * 100) / 100)}/UN`;
}

const fmtListTotal = (c: number) => formatBRL(Math.round(c * 100) / 100);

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
    return items.filter((i) => i.searchKey.includes(q));
  }, [items, search]);
  /** v101 — base da aba Lista de Compra: classificados pelo usuário (USER) com ou
   *  sem controle — independentes de `listPantry` que filtra Com controle. */
  // const [classifiedActive, setClassifiedActive] = React.useState<PantryItem[]>([]);
  // v104: o carrinho único saiu — as listas vêm de shoppingList.listSummaries().
  const [lists, setLists] = React.useState<ShoppingListSummary[]>([]);
  const [listCount, setListCount] = React.useState(0);
  const [previewListId, setPreviewListId] = React.useState<string | null>(null);
  const [previewListData, setPreviewListData] = React.useState<ListaCompraProduct[]>([]);
  const [previewListMeta, setPreviewListMeta] = React.useState<{
    name: string; updatedAt: string;
  } | null>(null);
  /** Anti duplo toque do exportar HTML (gera + compartilha). */
  const [exportBusy, setExportBusy] = React.useState(false);
  const scrollRef = React.useRef<ScrollViewInstance | null>(null);

  // Abrir/fechar uma lista troca o conteúdo da MESMA ScrollView: sem voltar
  // ao topo, o deslocamento da tela anterior empurra o cabeçalho da lista
  // para baixo das abas fixas (sobreposição vista no aparelho).
  React.useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [previewListId]);

  const reloadLists = React.useCallback(async () => {
    const summaries = await services.shoppingList.listSummaries();
    setLists(summaries);
    setListCount(summaries.length);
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

  // Carga POR ABA: Estoque não busca listas/preview e Lista de Compra não
  // busca o estoque. Aba já carregada nesta versão dos dados não recarrega
  // ao voltar para ela; bump (versão nova) recarrega só a aba ativa e a
  // outra atualiza quando for aberta. A contagem da aba vem de um COUNT
  // barato, sem montar os resumos (preços) das listas.
  const loadedTabRef = React.useRef<{ ESTOQUE: number; COMPRA: number }>({ ESTOQUE: -1, COMPRA: -1 });
  const load = React.useCallback(async (_svc: unknown, _isCurrent: unknown, version: number) => {
    if (loadedTabRef.current[listaTab] === version) return;
    if (listaTab === 'ESTOQUE') {
      const [lst, count] = await Promise.all([
        services.pantry.listPantry(),
        services.shoppingList.countLists(),
      ]);
      setItems((lst as unknown as PantryItem[]).map((i) => ({
        ...i, searchKey: productKey(i.name), qtyLabel: fmtQty(i),
      })));
      setListCount(count);
    } else {
      await reloadLists();
      if (previewListId) await reloadPreview(previewListId);
    }
    loadedTabRef.current[listaTab] = version;
  }, [services, listaTab, previewListId, reloadLists, reloadPreview]);

  useDataEffect(load, [listaTab]);

  // v104 — abrir uma lista do menu "Ver lista"
  const openList = React.useCallback(async (listId: string) => {
    setPreviewListId(listId);
    await reloadPreview(listId);
  }, [reloadPreview]);

  // v104 — voltar do preview para a lista de listas (botão dentro do preview)
  const closeList = React.useCallback(() => {
    setPreviewListId(null);
    setPreviewListData([]);
    setPreviewListMeta(null);
  }, []);

  const deleteList = React.useCallback(async (listId: string) => {
    try {
      await services.shoppingList.delete(listId);
      bump();
      if (previewListId === listId) closeList();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump, previewListId, closeList]);

  // v68: handler por id (estável) — as linhas memoizadas não mudam de callbacks.
  // v104: o `deltaUi` aqui é na ESCALA DA UI (±1 = 1 passo visível). Para
  // Kilos/Litros: base em milésimos, passo de "1" = 0,1 (100 na base).
  // Unidade: passo = 1.
  const moveById = React.useCallback(async (productId: string, deltaUi: number, reason: 'CONSUMPTION' | 'WASTE' | 'CORRECTION', baseUnit: PantryItem['base_unit']) => {
    try {
      const step = baseUnit === 'UN' || baseUnit == null ? 1 : 100;
      await services.pantry.registerManualMovement({ productId, deltaBase: deltaUi * step, reason });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump]);

  // v133 (item 24) — quantidade digitada: ajusta o estoque para o valor
  // absoluto (diferença vira movimento de CORRECTION). 0 zera o estoque.
  const setQtyById = React.useCallback(async (productId: string, targetBase: number, currentBase: number) => {
    try {
      const delta = targetBase - currentBase;
      if (delta === 0) return;
      await services.pantry.registerManualMovement({ productId, deltaBase: delta, reason: 'CORRECTION' });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump]);

  // Preview: só a visão ATIVA é agrupada (a outra não é montada); fora do
  // preview (aba Estoque ou lista de listas) nenhum agrupamento roda.
  const previewActive = listaTab === 'COMPRA' && previewListId != null;
  const cesta = React.useMemo<CestaEscolhida | null>(
    () => (previewActive ? escolherCesta(previewListData) : null),
    [previewActive, previewListData]
  );

  // Exportar nos três pontinhos da lista salva (e no preview): link
  // sincronizado da lista editável na linha (arquivo HTML de reserva).
  const exportList = async (listId: string) => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const [meta, items] = await Promise.all([
        services.shoppingList.getList(listId),
        services.shoppingList.getItems(listId),
      ]);
      if (!meta) { showToast('Lista não encontrada', 'err'); return; }
      const data = await services.pantry.getListaCompraData(
        items.map((it) => ({ productId: it.product_id, qtyBase: it.qty_base }))
      );
      // Catálogo inteiro embutido no HTML: incluir item na hora no mercado.
      const catalogo = await services.pantry.listClassifiedActive();
      const catalog = await services.pantry.getListaCompraData(
        catalogo.map((p) => ({ productId: p.product_id, qtyBase: 0 }))
      );
      const cestaExport = escolherCesta(data);
      const html = buildListaHtml({
        listId,
        listName: meta.name,
        updatedAt: meta.updated_at,
        cesta: cestaExport,
        catalog,
      });
      // Link sincronizado: quem abre marca/ajusta e o andamento salva
      // em silêncio no servidor — sair e voltar continua de onde
      // parou. Sem rede ou servidor fora, cai para o arquivo HTML
      // para a exportação nunca ficar morta.
      try {
        const mensagem = await criarLinkLista(html, listaStorageKey(listId), resumoLista(cestaExport));
        await Share.share({ message: mensagem }, { dialogTitle: 'Compartilhar lista' });
        return;
      } catch (err) {
        // Motivo visível: cair para o arquivo sem dizer por quê esconde
        // defeito do servidor atrás da folha de compartilhar.
        const motivo = err instanceof Error ? err.message : String(err);
        showToast(`Sem link agora (${motivo}) — compartilhando o arquivo da lista`, 'err');
      }
      const stamp = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const fileName = `Lista_Compra_${pad(stamp.getDate())}-${pad(stamp.getMonth() + 1)}-${stamp.getFullYear()}_${pad(stamp.getHours())}-${pad(stamp.getMinutes())}.html`;
      const uri = `${FileSystem.cacheDirectory ?? ''}${fileName}`;
      await FileSystem.writeAsStringAsync(uri, html, { encoding: FileSystem.EncodingType.UTF8 });
      if (!(await Sharing.isAvailableAsync())) {
        showToast('HTML gerado — sem app de compartilhamento no aparelho');
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'text/html',
        dialogTitle: 'Compartilhar lista',
        UTI: 'public.html',
      } as Parameters<typeof Sharing.shareAsync>[1]);
    } catch (err) {
      showToast(`Falha ao exportar: ${formatErr(err)}`.slice(0, 320), 'err');
    } finally {
      setExportBusy(false);
    }
  };

  const removePreviewItem = React.useCallback(async (productId: string) => {
    if (!previewListId) return;
    await services.shoppingList.removeItem(previewListId, productId);
    bump(); // recarrega lista e preview pelo useDataEffect
  }, [services, bump, previewListId]);
  const setPreviewQty = React.useCallback(async (productId: string, qtyBase: number) => {
    if (!previewListId) return;
    await services.shoppingList.setItemQty(previewListId, productId, qtyBase);
    bump(); // recarrega lista e preview pelo useDataEffect
  }, [services, bump, previewListId]);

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
          Lista de Compra{listCount > 0 ? ` (${listCount})` : ''}
        </Text>
      </Pressable>
    </View>
  );

  const renderPantryItem = React.useCallback(({ item }: { item: PantryItem }) => (
    <View className="pb-1.5">
      <PantryRow item={item} onMove={moveById} onSetQty={setQtyById} />
    </View>
  ), [moveById, setQtyById]);

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo).
  // ＋ no cabeçalho, no mesmo nível do título — padrão do sistema (decidido por Tiago, 2026-12-09): o botão grande do rodapé saiu. O ＋ abre o que a aba ativa mostra: novo produto (Estoque) ou nova lista (Lista de Compra).
  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/'); }}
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
      scrollRef={scrollRef}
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
            keyExtractor={pantryKeyExtractor}
            renderItem={renderPantryItem}
            contentContainerStyle={FLASH_CONTENT_STYLE}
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
           * remover itens, e exportar HTML. */
          <ListPreview
            listName={previewListMeta?.name ?? 'Lista'}
            updatedAt={previewListMeta?.updatedAt ?? ''}
            data={previewListData}
            cesta={cesta}
            exportBusy={exportBusy}
            onClose={closeList}
            onExport={() => { if (previewListId) void exportList(previewListId); }}
            onRemoveItem={removePreviewItem}
            onSetQty={setPreviewQty}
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
                  onPress={openList}
                  onExport={exportList}
                  exportBusy={exportBusy}
                  onDelete={deleteList}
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

/** v68 — linha MEMOIZADA da despensa (props primitivas + callback estável).
 *  v104 — removeu o botão "=" (era ajuste rápido da v19, sem util).
 *  v133 (item 24) — tocar no número da quantidade abre campo para digitar
 *  (kg com vírgula, ex.: 0,5); confirmar ajusta o estoque para o valor.
 *  v133 (item 26) — tocar no nome abre a edição do produto. */
const PantryRow = React.memo(function PantryRow({ item, onMove, onSetQty }: {
  item: PantryItem;
  onMove: (productId: string, deltaUi: number, reason: 'CONSUMPTION' | 'WASTE' | 'CORRECTION', baseUnit: PantryItem['base_unit']) => void;
  onSetQty: (productId: string, targetBase: number, currentBase: number) => void;
}) {
  const editable = (item.stock_control ?? 0) === 1;
  const isDecimal = item.base_unit === 'G' || item.base_unit === 'ML';
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState('');
  /** Trava o commit (onBlur + onSubmitEditing disparam juntos — sem ela o
   *  ajuste seria registrado duas vezes). */
  const committedRef = React.useRef(false);
  // Texto inicial da edição: quantidade atual na unidade da tela (kg/L/un).
  const startEditing = () => {
    if (!editable) return;
    setText(isDecimal ? milliToDecimalText(item.quantity_base) : String(item.quantity_base));
    committedRef.current = false;
    setEditing(true);
  };
  const commit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    setEditing(false);
    const target = isDecimal ? parseDecimalToMilli(text) : Number.parseInt(text.replace(',', '.'), 10);
    if (!Number.isFinite(target) || target < 0) return;
    onSetQty(item.product_id, Math.round(target), item.quantity_base);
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
              keyboardType={isDecimal ? 'decimal-pad' : 'numeric'}
              returnKeyType="done"
              autoFocus
              onBlur={commit}
              onSubmitEditing={commit}
              placeholder={isDecimal ? 'Ex.: 0,5' : 'Ex.: 2'}
              placeholderTextColor="#94a3b8"
              accessibilityLabel="Quantidade em estoque"
              style={{ fontSize: 14, fontWeight: '700', color: '#065f46', paddingVertical: 2, minWidth: 80 }}
            />
          ) : (
            <Pressable onPress={startEditing} accessibilityRole="button" accessibilityLabel={editable ? 'Editar quantidade' : undefined} disabled={!editable}>
              <Text className={`text-sm font-bold ${item.isLow ? 'text-rose-600' : 'text-emerald-700'}`}>{item.qtyLabel}</Text>
            </Pressable>
          )}
          {item.isLow ? <Text className="text-xs text-rose-500 mt-0.5">⚠ Estoque baixo</Text> : null}
        </View>
        <View className="flex-row gap-1">
          <Pressable onPress={() => onMove(item.product_id, -1, 'CONSUMPTION', item.base_unit)} accessibilityRole="button" className="bg-slate-100 rounded-lg px-3 py-2">
            <Text className="font-bold text-slate-700">−1</Text>
          </Pressable>
          <Pressable onPress={() => onMove(item.product_id, +1, 'CORRECTION', item.base_unit)} accessibilityRole="button" className="bg-emerald-50 rounded-lg px-3 py-2">
            <Text className="font-bold text-emerald-700">+1</Text>
          </Pressable>
        </View>
      </View>
    </Card>
  );
});

/** v104 — linha da lista de listas salvas (nome · data · nº itens · total
 *  estimado · menu ⋮ com Ver lista / Gerar Lista / Excluir). */
const ListRow = React.memo(function ListRow({ list, onPress, onExport, exportBusy, onDelete }: {
  list: ShoppingListSummary;
  onPress: (listId: string) => void;
  onExport: (listId: string) => void | Promise<void>;
  exportBusy: boolean;
  onDelete: (listId: string) => void;
}) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  return (
    <View className="relative">
      <Card className="!py-3">
        <View className="flex-row justify-between items-center">
          <Pressable onPress={() => onPress(list.id)} accessibilityRole="button" className="flex-1" accessibilityLabel={`Abrir ${list.name}`}>
            <Text className="font-semibold text-slate-900" numberOfLines={1}>{list.name}</Text>
            <Text className="text-xs text-slate-500 mt-0.5">
              {ymdToBr(list.updated_at.slice(0, 10))} · {list.itemCount} item(ns) · {fmtListTotal(list.estimatedTotalCents)}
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
            onPress={() => { setMenuOpen(false); onPress(list.id); }}
            accessibilityRole="button"
            className="px-4 py-2 rounded-lg"
          >
            <Text className="text-slate-800 font-medium">Ver lista</Text>
          </Pressable>
          <Pressable
            onPress={() => { setMenuOpen(false); void onExport(list.id); }}
            disabled={exportBusy}
            accessibilityRole="button"
            accessibilityState={{ disabled: exportBusy }}
            className="px-4 py-2 rounded-lg"
          >
            <Text className={`font-medium ${exportBusy ? 'text-slate-400' : 'text-emerald-700'}`}>
              {exportBusy ? 'Exportando…' : 'Exportar'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => { setMenuOpen(false); onDelete(list.id); }}
            accessibilityRole="button"
            className="px-4 py-2 rounded-lg"
          >
            <Text className="text-rose-700 font-medium">Excluir lista</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
});

/** Preview da lista: só o estabelecimento mais barato escolhido e os
 *  itens uma vez só. Item sem preço ali entra pelo menor preço conhecido
 *  em outro lugar. Sem comparação. */
const ListPreview = React.memo(function ListPreview(props: {
  listName: string;
  updatedAt: string;
  data: ListaCompraProduct[];
  cesta: CestaEscolhida | null;
  exportBusy: boolean;
  onClose: () => void;
  onExport: () => void;
  onRemoveItem: (productId: string) => Promise<void>;
  onSetQty: (productId: string, qtyBase: number) => Promise<void>;
}) {
  const cesta = props.cesta;
  const chosen = cesta?.chosen ?? null;
  return (
    <>
      <Card className="gap-2">
        <View className="flex-row justify-between items-center">
          <Pressable onPress={props.onClose} accessibilityRole="button" accessibilityLabel="Voltar" className="bg-slate-100 rounded-lg px-3 py-2">
            <Text className="font-bold text-slate-700">‹</Text>
          </Pressable>
          <Text className="font-semibold text-slate-900 flex-1 text-center" numberOfLines={1}>{props.listName}</Text>
          <Pressable
            onPress={props.onExport}
            disabled={props.exportBusy}
            accessibilityRole="button"
            accessibilityState={{ disabled: props.exportBusy }}
            accessibilityLabel={props.exportBusy ? 'Exportando lista' : 'Exportar lista em HTML'}
            className={`rounded-lg px-3 py-2 ${props.exportBusy ? 'bg-slate-100' : 'bg-emerald-50'}`}
          >
            <Text className={`font-bold ${props.exportBusy ? 'text-slate-400' : 'text-emerald-700'}`}>
              {props.exportBusy ? 'Exportando…' : 'Exportar'}
            </Text>
          </Pressable>
        </View>
      </Card>

      {props.data.length === 0 ? (
        <EmptyState icon="🛒" title="Lista vazia" hint="Esta lista não tem itens. Crie uma nova lista ou inclua produtos na Lista de Compra." />
      ) : (
        <>
          <Card className="!py-3 flex-row justify-between items-center">
            <View className="flex-1 pr-2">
              <Text className="text-sm font-semibold text-slate-700">
                {chosen ? `Comprar no ${chosen.storeName}` : 'Sem preço em notas lidas'}
              </Text>
            </View>
            <Text className="text-xl font-bold text-emerald-700">
              {fmtListTotal(Math.round((cesta?.totalCents ?? 0) * 100) / 100)}
            </Text>
          </Card>

          {(chosen?.items ?? cesta?.missing ?? []).map(({ product: p, offer, reference, subtotalCents }) => {
            const priced = offer ?? reference;
            return (
              <PreviewItemCard
                key={p.productId}
                p={p}
                rightLabel={priced ? priceLabel(priced) : 'preencher o preço de hoje'}
                rightSubLabel={offer
                  ? (offer.date ? `última compra aqui · ${ymdToBr(offer.date)}` : 'última compra aqui')
                  : reference
                    ? `última no ${reference.storeName}${reference.date ? ` · ${ymdToBr(reference.date)}` : ''}`
                    : undefined}
                subtotalLabel={priced ? fmtListTotal(Math.round(subtotalCents * 100) / 100) : undefined}
                onRemove={props.onRemoveItem}
                onSetQty={props.onSetQty}
              />
            );
          })}
        </>
      )}
    </>
  );
});

/** v104 — cartão de item dentro do preview: nome, quantidade editável,
 *  preço e botão remover. */
const PreviewItemCard = React.memo(function PreviewItemCard(props: {
  p: ListaCompraProduct;
  rightLabel: string;
  rightSubLabel?: string;
  subtotalLabel?: string;
  onRemove: (productId: string) => void | Promise<void>;
  onSetQty: (productId: string, qtyBase: number) => void | Promise<void>;
}) {
  const baseUnit = props.p.baseUnit ?? props.p.dim;
  const isDecimal = baseUnit === 'G' || baseUnit === 'ML';
  const step = isDecimal ? 100 : 1;
  const [qtyText, setQtyText] = React.useState(toQtyText(props.p.qtyBase, isDecimal));
  React.useEffect(() => { setQtyText(toQtyText(props.p.qtyBase, isDecimal)); }, [props.p.qtyBase, isDecimal]);
  // v133 (item 27) — quantidade digitável: tocar no número abre o campo.
  const [editing, setEditing] = React.useState(false);
  const [editText, setEditText] = React.useState('');
  const committedRef = React.useRef(false);
  const startEditing = () => {
    setEditText(toQtyText(props.p.qtyBase, isDecimal));
    committedRef.current = false;
    setEditing(true);
  };
  const commitQty = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    setEditing(false);
    const target = isDecimal ? parseDecimalToMilli(editText) : Number.parseInt(editText.replace(',', '.'), 10);
    if (!Number.isFinite(target) || target <= 0) return;
    props.onSetQty(props.p.productId, Math.round(target));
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
              props.onSetQty(props.p.productId, next);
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
              keyboardType={isDecimal ? 'decimal-pad' : 'numeric'}
              returnKeyType="done"
              autoFocus
              onBlur={commitQty}
              onSubmitEditing={commitQty}
              placeholder={isDecimal ? 'Ex.: 0,5' : 'Ex.: 2'}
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
                {qtyText}{baseUnit === 'G' ? ' KG' : baseUnit === 'ML' ? ' L' : ' UN'}
              </Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => props.onSetQty(props.p.productId, props.p.qtyBase + step)}
            accessibilityRole="button"
            className="bg-emerald-50 rounded-md px-2 py-1"
          >
            <Text className="font-bold text-emerald-700">＋</Text>
          </Pressable>
        </View>
        {/* v133 (item 27) — remover maior (alvo mínimo de 44px). */}
        <Pressable
          onPress={() => props.onRemove(props.p.productId)}
          accessibilityRole="button"
          accessibilityLabel={`Remover ${props.p.name} da lista`}
          className="bg-rose-50 rounded-md px-4 py-2.5 min-h-[44px] items-center justify-center"
        >
          <Text className="font-bold text-rose-700">remover</Text>
        </Pressable>
      </View>
    </Card>
  );
});

function toQtyText(qtyBase: number, isDecimal: boolean): string {
  return isDecimal ? milliToDecimalText(qtyBase) : String(qtyBase);
}
