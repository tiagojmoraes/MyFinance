/**
 * Catálogo de Produto (v101 — CARROSSEL de 4 abas):
 *  · "Pendentes de classificação" (NF sem decisão do usuário): o que
 *    precisa ser tocado/classificado;
 *  · "Classificado › Com Estoque": stock_control=1 + ativo (decisão do
 *    usuário → vai para a Despensa Estoque);
 *  · "Classificado › Sem Estoque": stock_control=0 + ativo (decisão do
 *    usuário → vai para a Lista de Compra);
 *  · "Inativos e excluídos": status=INATIVO ou removidos do catálogo.
 * AUTO-NFCE só aparece em "Pendentes" — a regra é "só após a definição
 * do Catálogo", então enquanto o usuário não classificar, o produto não
 * entra em Despensa nem em Lista de Compra.
 */
import React from 'react';
import { View, Text, Pressable, TextInput } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '../src/components/icons';
import { Screen, Card, EmptyState, Segmented } from '../src/components/ui';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { ICONS } from '../src/theme/icons';
import { theme } from '../src/theme';
import { displayProductName, productKey } from '../src/lib/productName';
import { FlowSwipeRow } from '../src/components/FlowSwipeRow';
import { showToast } from '../src/lib/toast';
import { isValidEan } from '../src/parsers/nfce';
import { formatBRL } from '../src/lib/money';
import { spDateOfIso, ymdToBr } from '../src/lib/dates';

interface PendingGroup {
  groupKey: string;
  cnpj: string | null;
  storeName: string | null;
  storeProductCode: string | null;
  sampleDescription: string;
  n: number;
  sampleItemId: string;
  /** v201.1 — capturado da nota, para o detalhe ao tocar no cartão. */
  ean: string | null;
  qty: number | null;
  unitOriginal: string | null;
  unitPriceCents: number | null;
  totalCents: number | null;
  discountCents: number | null;
  issuedAt: string | null;
}
interface ProductRow {
  id: string;
  ean: string | null;
  name: string;
  category_id: string | null;
  base_unit: 'G' | 'ML' | 'UN' | null;
  pantry_policy?: 'ALWAYS' | 'ASK' | 'NEVER' | null;
  stock_control?: number | null;
  status?: 'ATIVO' | 'INATIVO' | null;
  /** v101 — origem do produto. 'USER' = decidido pelo usuário (Catálogo/
   *  Revisão). 'NFCE' = AUTO-criado na leitura — NUNCA entra em Despensa/
   *  Lista até o usuário classificar. */
  origin?: 'USER' | 'NFCE' | null;
  /** Chave de busca pronta na carga (não recalculada por tecla). */
  searchKey: string;
}
interface CategoryRow { id: string; name: string; parent_id: string | null; archived_at: string | null; icon?: string | null; }
/** v102 — regra persistida em `nfce_item_ignores` (catálogo Inativos e excluídos). */
interface IgnoredRule {
  id: string;
  cnpj: string | null;
  ean: string | null;
  store_product_code: string | null;
  description_norm: string;
  created_at: string | null;
  store_name: string | null;
  /** Chave de busca da loja pronta na carga. */
  storeKey: string;
}

type Tab = 'PENDENTES' | 'CLASSIFICADOS' | 'INATIVO';

/** Janela crescente de renderização (busca direta, pendentes e ignorados):
 *  monta 50 linhas e soma +50 ao rolar perto do fim. A lista cheia continua
 *  na memória — contagens e ordem são sempre as da lista inteira, sem
 *  LIMIT na consulta e sem virtualizar. O agrupado por categoria (sem
 *  busca) não usa janela: subcategoria recolhida já limita o que monta. */
const PAGE = 50;

export default function ProdutosScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [products, setProducts] = React.useState<ProductRow[]>([]);
  const [pending, setPending] = React.useState<PendingGroup[]>([]);
  const [categories, setCategories] = React.useState<CategoryRow[]>([]);
  const [ignoredRules, setIgnoredRules] = React.useState<IgnoredRule[]>([]);
  const [search, setSearch] = React.useState('');
  // v103: 3 abas — começa nos Pendentes se houver; senão em Classificados.
  const [tab, setTab] = React.useState<Tab>('PENDENTES');
  const [visibleCount, setVisibleCount] = React.useState(PAGE);
  // Guarda da janela: o onScroll dispara dezenas de vezes; o ref segura o
  // tamanho atual para o setState só acontecer ao cruzar o limiar do fim
  // (e nunca além do total da lista ativa).
  const visibleRef = React.useRef(PAGE);
  // Altura do conteúdo no último crescimento: eventos repetidos perto do
  // fim (antes do re-render) têm a mesma altura e não somam outra página.
  const lastGrowHeightRef = React.useRef(0);
  const resetWindow = React.useCallback(() => {
    lastGrowHeightRef.current = 0;
    if (visibleRef.current === PAGE) return;
    visibleRef.current = PAGE;
    setVisibleCount(PAGE);
  }, []);
  // v103: vira true quando a 1ª carga dos pendentes termina — usado para
  // saltarmos direto para "Classificados" se nada estiver pendente.
  const [pendingLoaded, setPendingLoaded] = React.useState(false);
  // v201.1 — catálogo agrupado por categoria › subcategoria, com flechinha
  // e contagem (pedido de Tiago, vídeo 2026-12-12): categoria começa aberta,
  // subcategoria recolhida; buscando pelo nome a lista volta a ser direta.
  const [closedCats, setClosedCats] = React.useState<Set<string>>(new Set());
  const [openSubs, setOpenSubs] = React.useState<Set<string>>(new Set());
  const toggleIn = React.useCallback((set: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) => {
    set((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  }, []);

  // Carga única pelo useDataEffect (antes um useEffect repetia as 4 cargas).
  useDataEffect(async (svc) => {
    const [plist, clist, pend, rules] = await Promise.all([
      svc.products.listProducts(500),
      svc.categories.listActive(),
      svc.nfce.listPendingItems(),
      svc.nfce.listIgnoredRules(),
    ]);
    setProducts((plist as unknown as ProductRow[]).map((p) => ({ ...p, searchKey: productKey(p.name) })));
    setCategories(clist as unknown as CategoryRow[]);
    setPending(pend as unknown as PendingGroup[]);
    setIgnoredRules((rules as unknown as IgnoredRule[]).map((r) => ({
      ...r, storeKey: productKey(r.store_name ?? ''),
    })));
    setPendingLoaded(true);
  });

  // Catálogo é só informação do produto — NÃO envolve estoque: Classificados
  // é uma lista única (sem o Com/Sem Estoque da v106); o estoque mora na
  // Despensa e na Lista de Compra.
  // Uma passagem só separa classificados/inativos já filtrados pela busca
  // (chaves pré-calculadas na carga; por tecla só a consulta é dobrada).
  const { classifiedProdutos, inativos } = React.useMemo(() => {
    const q = productKey(search);
    const classified: ProductRow[] = [];
    const inactive: ProductRow[] = [];
    for (const p of products) {
      if (q && !p.searchKey.includes(q)) continue;
      if ((p.status ?? 'ATIVO') === 'INATIVO') inactive.push(p);
      else if ((p.origin ?? 'NFCE') === 'USER') classified.push(p);
    }
    classified.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return { classifiedProdutos: classified, inativos: inactive };
  }, [products, search]);

  // v102 — regras ignoradas filtradas pela busca (descrição e loja).
  const ignoredFiltered = React.useMemo(() => {
    const q = productKey(search);
    if (!q) return ignoredRules;
    return ignoredRules.filter((r) => r.description_norm.includes(q) || r.storeKey.includes(q));
  }, [ignoredRules, search]);

  // Perto do fim da rolagem, a janela cresce uma página. O total é o da
  // lista ativa inteira (na aba Inativos, inativos buscados e ignorados
  // dividem a mesma janela, então vale o maior dos dois).
  const onScrollNearEnd = (e: { nativeEvent: { contentOffset: { y: number }; layoutMeasurement: { height: number }; contentSize: { height: number } } }) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    if (contentOffset.y + layoutMeasurement.height < contentSize.height - 600) return;
    const total = tab === 'PENDENTES'
      ? pending.length
      : tab === 'CLASSIFICADOS'
        ? (search.trim() ? classifiedProdutos.length : 0)
        : Math.max(search.trim() ? inativos.length : 0, ignoredFiltered.length);
    if (visibleRef.current >= total) return;
    if (contentSize.height === lastGrowHeightRef.current) return;
    lastGrowHeightRef.current = contentSize.height;
    visibleRef.current += PAGE;
    setVisibleCount(visibleRef.current);
  };

  const catById = React.useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  // v201.1 — agrupa produtos por categoria › subcategoria (produto direto na
  // categoria, sem subcategoria, fica logo abaixo do cabeçalho dela).
  const groupByCategory = React.useCallback((list: ProductRow[]) => {
    type Sub = { key: string; name: string | null; icon: string | null; items: ProductRow[] };
    type Cat = { key: string; name: string; icon: string | null; total: number; subs: Sub[] };
    const cats = new Map<string, Cat>();
    const subByCat = new Map<string, Map<string, Sub>>();
    for (const prod of list) {
      const row = prod.category_id ? catById.get(prod.category_id) : undefined;
      const parent = row?.parent_id ? catById.get(row.parent_id) : undefined;
      const catName = parent ? parent.name : (row ? row.name : 'Sem categoria');
      const catKey = parent ? parent.id : (row ? row.id : '__sem__');
      const subName = parent && row ? row.name : null;
      const subKey = parent && row ? row.id : '__direto__';
      let cat = cats.get(catKey);
      if (!cat) { cat = { key: catKey, name: catName, icon: (parent ?? row)?.icon ?? null, total: 0, subs: [] }; cats.set(catKey, cat); subByCat.set(catKey, new Map()); }
      const subs = subByCat.get(catKey)!;
      let sub = subs.get(subKey);
      if (!sub) { sub = { key: subKey, name: subName, icon: parent && row ? (row.icon ?? parent.icon ?? null) : ((parent ?? row)?.icon ?? null), items: [] }; subs.set(subKey, sub); cat.subs.push(sub); }
      sub.items.push(prod);
      cat.total += 1;
    }
    const byName = (a: { name: string | null }, b: { name: string | null }) =>
      (a.name ?? '').localeCompare(b.name ?? '', 'pt-BR');
    return [...cats.values()].sort(byName).map((cat) => ({
      ...cat,
      subs: cat.subs.sort((a, b) => (a.name === null ? -1 : b.name === null ? 1 : byName(a, b))),
    }));
  }, [catById]);

  // Agrupamento memoizado só da aba ativa e sem busca (buscando, a lista é direta).
  const groupedActive = React.useMemo(() => {
    if (search.trim()) return null;
    if (tab === 'CLASSIFICADOS') return groupByCategory(classifiedProdutos);
    if (tab === 'INATIVO') return groupByCategory(inativos);
    return null;
  }, [search, tab, classifiedProdutos, inativos, groupByCategory]);

  const renderGrouped = (list: ProductRow[]) => {
    if (search.trim()) {
      return list.slice(0, visibleCount).map((prod) => {
        const row = prod.category_id ? catById.get(prod.category_id) : undefined;
        const parent = row?.parent_id ? catById.get(row.parent_id) : undefined;
        return (
          <ProductCard key={prod.id} product={prod} icon={row?.icon ?? parent?.icon ?? null} />
        );
      });
    }
    return (groupedActive ?? groupByCategory(list)).map((cat) => {
      const catOpen = !closedCats.has(cat.key);
      return (
        <Card key={cat.key} className="!py-2">
          <Pressable
            onPress={() => toggleIn(setClosedCats, cat.key)}
            accessibilityRole="button"
            accessibilityLabel={`${catOpen ? 'Recolher' : 'Expandir'} ${cat.name}`}
            className="flex-row items-center gap-3 py-2"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <View className="w-8 h-8 rounded-lg bg-[#064E3B] items-center justify-center">
              <Text className="text-sm text-white">{catOpen ? '▾' : '▸'}</Text>
            </View>
            <Text className="flex-1 text-base font-bold text-slate-900">{cat.icon ? `${cat.icon} ` : ''}{cat.name}</Text>
            <Text className="text-sm text-slate-500">{cat.total} produto{cat.total === 1 ? '' : 's'}</Text>
          </Pressable>
          {catOpen ? (
            <View className="ml-3.5 border-l-[3px] border-emerald-200 pl-3 gap-2 pb-1.5">
              {cat.subs.map((sub) => {
                if (sub.name === null) {
                  return (
                    <View key={sub.key} className="bg-slate-50 rounded-2xl px-3 py-1">
                      {sub.items.map((prod) => (
                        <ProductCard key={prod.id} product={prod} nested icon={sub.icon} />
                      ))}
                    </View>
                  );
                }
                const subKey = `${cat.key}:${sub.key}`;
                const subOpen = openSubs.has(subKey);
                return (
                  <View key={sub.key} className="bg-slate-50 rounded-2xl px-3 py-1">
                    <Pressable
                      onPress={() => toggleIn(setOpenSubs, subKey)}
                      accessibilityRole="button"
                      accessibilityLabel={`${subOpen ? 'Recolher' : 'Expandir'} ${sub.name}`}
                      className="flex-row items-center gap-2.5 py-2.5"
                      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                    >
                      <View className="w-7 h-7 rounded-lg bg-slate-200 items-center justify-center">
                        <Text className="text-xs text-slate-600">{subOpen ? '▾' : '▸'}</Text>
                      </View>
                      <Text className="flex-1 font-bold text-slate-800">{sub.icon ? `${sub.icon} ` : ''}{sub.name}</Text>
                      <Text className="text-sm text-slate-500">{sub.items.length}</Text>
                    </Pressable>
                    {subOpen ? (
                      <View className="ml-3 border-l-[3px] border-slate-200 pl-3 pb-2">
                        {sub.items.map((prod) => (
                          <ProductCard key={prod.id} product={prod} nested icon={sub.icon} />
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}
        </Card>
      );
    });
  };

  const createFromPending = React.useCallback((g: PendingGroup) => {
    router.push(`/produtos/novo?pending=${encodeURIComponent(JSON.stringify({
      description: g.sampleDescription, cnpj: g.cnpj, storeName: g.storeName, storeProductCode: g.storeProductCode, itemId: g.sampleItemId,
    }))}`);
  }, []);
  const ignorePending = React.useCallback(async (g: PendingGroup) => {
    try { await services.nfce.ignorePendingBatch({ cnpj: g.cnpj, storeProductCode: g.storeProductCode }); bump(); }
    catch (e) { showToast(e instanceof Error ? e.message : String(e), 'err'); }
  }, [services, bump]);
  const restoreRule = React.useCallback(async (id: string) => {
    try { await services.nfce.restoreIgnoreRule(id); bump(); }
    catch (e) { showToast(e instanceof Error ? e.message : String(e), 'err'); }
  }, [services, bump]);

  // Render
  const tabOptions = React.useMemo<Array<{ value: Tab; label: string }>>(() => [
    { value: 'PENDENTES', label: `Pendentes (${pending.length})` },
    { value: 'CLASSIFICADOS', label: `Classificados (${classifiedProdutos.length})` },
    { value: 'INATIVO', label: `Inativos (${inativos.length + ignoredFiltered.length})` },
  ], [pending.length, classifiedProdutos.length, inativos.length, ignoredFiltered.length]);
  // v103: aba inicial — pula para CLASSIFICADOS se NÃO houver pendência
  // (ao abrir com catálogo já todo classificado, sem precisar de 1 toque).
  React.useEffect(() => {
    if (tab === 'PENDENTES' && pendingLoaded && pending.length === 0) {
      resetWindow();
      setTab('CLASSIFICADOS');
    }
  }, [pendingLoaded, pending.length, tab, resetWindow]);
  // Hero verde-escuro do esboço aprovado (mesmo do redesign da Início):
  // cabeçalho com voltar + título em branco, cantos arredondados embaixo.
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
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Catálogo de Produto</Text>
      {/* ＋ no cabeçalho, no mesmo nível do título (a pedido de Tiago, vídeo 2026-12-09): abre a tela de novo produto sem precisar rolar até o botão do fim da lista. */}
      <Pressable
        onPress={() => router.push('/produtos/novo')}
        accessibilityRole="button"
        accessibilityLabel="Novo produto"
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
      onScroll={onScrollNearEnd}
      headerArea={
        // Abas + busca FIXAS no topo (não rolam): a lista rola embaixo, a pedido de Tiago (vídeo 2026-12-09).
        <>
          {/* v103 — CARROSSEL: 3 abas Segmented. */}
          <Segmented<Tab> options={tabOptions} value={tab} onChange={(t) => { resetWindow(); setTab(t); }} activeBg="bg-[#064E3B]" />

          <View className="flex-row items-center gap-2 bg-white border border-slate-200 rounded-2xl px-3 py-2.5">
            <Ionicons name="search-outline" size={20} color="#64748B" />
            <TextInput
              className="flex-1 text-base text-slate-900"
              value={search}
              onChangeText={(v) => { resetWindow(); setSearch(v); }}
              placeholder="Buscar produto — Ex.: Café • Gourmet • 500G"
              placeholderTextColor="#94a3b8"
            />
          </View>
        </>
      }
    >

      {/* ABA: PENDENTES DE CLASSIFICAÇÃO — itens da NF que o usuário precisa TOCAR. */}
      {tab === 'PENDENTES' ? (
        pending.length === 0 ? (
          <EmptyState icon={ICONS.produtos} title="Nada pendente" hint="Tudo classificado. Os novos itens da NF caem aqui na próxima leitura." />
        ) : (
          <Card className="!py-3 border-amber-300">
            <Text className={`font-bold ${theme.primaryText}`}>Pendentes de classificação ({pending.length})</Text>
            <Text className="text-xs text-slate-500 mt-0.5">
              Arraste para a direita para cadastrar, para a esquerda para dizer que não é produto.
            </Text>
            <View className="mt-2 gap-2">
              {pending.slice(0, visibleCount).map((g) => (
                <PendingRow key={g.groupKey} group={g} onCreateNew={createFromPending} onIgnore={ignorePending} />
              ))}
            </View>
          </Card>
        )
      ) : tab === 'INATIVO' ? (
        inativos.length === 0 && ignoredFiltered.length === 0 ? (
          <EmptyState
            icon={ICONS.produtos}
            title="Sem inativos ou excluídos"
            hint="Nenhum produto inativo ou ignorado ainda."
          />
        ) : (
          <>
            {renderGrouped(inativos)}
            {ignoredFiltered.length > 0 ? (
              <Card className="!py-3 border-slate-300 mt-3">
                <Text className={`font-bold ${theme.primaryText}`}>Ignorados da NF (não é produto)</Text>
                <Text className="text-xs text-slate-500 mt-0.5">
                  Toque em "Restaurar" para voltarem a perguntar na próxima nota desta loja.
                </Text>
                <View className="mt-2 gap-2">
                  {ignoredFiltered.slice(0, visibleCount).map((r) => (
                    <IgnoredRuleRow key={r.id} rule={r} onRestore={restoreRule} />
                  ))}
                </View>
              </Card>
            ) : null}
          </>
        )
      ) : tab === 'CLASSIFICADOS' ? (
        classifiedProdutos.length === 0 ? (
          <EmptyState
            icon={ICONS.produtos}
            title="Nenhum produto classificado"
            hint="Classifique os pendentes ou cadastre um produto novo."
          />
        ) : (
          <>{renderGrouped(classifiedProdutos)}</>
        )
      ) : null}
    </Screen>
  );
}

const ProductCard = React.memo(function ProductCard({ product, nested, icon }: {
  product: ProductRow;
  /** v201.1 — dentro do grupo categoria › subcategoria: linha compacta,
   *  sem cartão próprio e sem a linha de EAN/categoria (a categoria já é o
   *  cabeçalho do grupo; o EAN mora na tela do produto). */
  nested?: boolean;
  /** Pictograma da (sub)categoria do produto (sem a cestinha genérica). */
  icon?: string | null;
  // Sem swipe: inativar/reativar só dentro da tela do produto (Tiago, 2026-12-12).
}) {
  const inactive = (product.status ?? 'ATIVO') === 'INATIVO';
  return (
      <Pressable
        onPress={() => router.push(`/produtos/${product.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`Editar ${product.name}`}
      >
        {nested ? (
          <View className={`flex-row items-center gap-2.5 border-t border-slate-100 py-2.5 pr-1 ${inactive ? 'opacity-60' : ''}`}>
            <Text className="flex-1 min-w-0 font-semibold text-slate-900" numberOfLines={1}>{displayProductName(product.name)}</Text>
            <Text className="text-2xl text-slate-400">›</Text>
          </View>
        ) : (
          <Card className={inactive ? '!py-3 opacity-60' : '!py-3'}>
            <View className="flex-row items-center gap-3">
              <View className="w-12 h-12 rounded-xl bg-emerald-50 items-center justify-center">
                <Text className="text-2xl">{icon ?? ICONS.produtos}</Text>
              </View>
              <Text className="flex-1 min-w-0 font-semibold text-slate-900" numberOfLines={1}>{displayProductName(product.name)}</Text>
              <Text className="text-2xl text-slate-400">›</Text>
            </View>
          </Card>
        )}
      </Pressable>
  );
});

const PendingRow = React.memo(function PendingRow({ group, onCreateNew, onIgnore }: {
  group: PendingGroup;
  onCreateNew: (group: PendingGroup) => void;
  onIgnore: (group: PendingGroup) => void;
}) {
  const sampleName = displayProductName(group.sampleDescription) || group.sampleDescription || '(sem descrição)';
  // v201.1 — tocar no cartão abre tudo que foi capturado da nota (conferir
  // o EAN antes de classificar); tocar de novo fecha.
  const [open, setOpen] = React.useState(false);
  const eanText = group.ean
    ? (isValidEan(group.ean) ? group.ean : `${group.ean} (não é código de barras válido)`)
    : 'não veio na leitura';
  const rows: Array<[string, string]> = !open ? [] : [
    ['Descrição na nota', group.sampleDescription || '—'],
    ['Loja', group.storeName ?? '—'],
    ['CNPJ', group.cnpj ?? '—'],
    ['Código da loja', group.storeProductCode ?? 'não veio na leitura'],
    ['EAN (código de barras)', eanText],
    ['Quantidade', group.qty != null ? `${String(group.qty).replace('.', ',')}${group.unitOriginal ? ` ${group.unitOriginal}` : ''}` : '—'],
    ['Preço unitário', group.unitPriceCents != null ? formatBRL(group.unitPriceCents) : '—'],
    ...(group.discountCents ? [['Desconto', formatBRL(group.discountCents)] as [string, string]] : []),
    ['Total do item', group.totalCents != null ? formatBRL(group.totalCents) : '—'],
    ['Data da nota', group.issuedAt ? ymdToBr(spDateOfIso(group.issuedAt)) : '—'],
  ];
  return (
    <FlowSwipeRow
      primary={{ label: 'Cadastrar', bgClass: 'bg-emerald-600', onPress: () => onCreateNew(group) }}
      actions={[{ label: 'Não é produto', bgClass: 'bg-rose-600', onPress: () => onIgnore(group) }]}
    >
      <Pressable onPress={() => setOpen((v) => !v)} className="border border-slate-200 rounded-lg p-3 bg-white">
        <Text className="font-medium text-slate-900">{sampleName}</Text>
        <Text className="text-xs text-slate-500 mt-0.5">
          {group.storeName ?? 'Loja'}{group.storeProductCode ? ` · código ${group.storeProductCode}` : ''} · {group.n} item(ns) desta nota
        </Text>
        {open ? (
          <View className="mt-2 pt-2 border-t border-slate-100 gap-1">
            {rows.map(([k, v]) => (
              <View key={k} className="flex-row justify-between gap-3">
                <Text className="text-xs text-slate-500">{k}</Text>
                <Text className="text-xs font-medium text-slate-900 flex-1 text-right">{v}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </Pressable>
    </FlowSwipeRow>
  );
});

/** v102 — cartão por regra ignorada (catálogo Inativos e excluídos). */
const IgnoredRuleRow = React.memo(function IgnoredRuleRow({ rule, onRestore }: {
  rule: IgnoredRule;
  onRestore: (id: string) => void;
}) {
  const desc = rule.description_norm || '(sem descrição)';
  return (
    <View className="border border-slate-200 rounded-lg p-3 bg-white">
      <Text className="font-medium text-slate-900">{desc}</Text>
      <Text className="text-xs text-slate-500 mt-0.5">
        {rule.store_name ?? 'Loja'}{rule.store_product_code ? ` · código ${rule.store_product_code}` : ''}
      </Text>
      <View className="mt-2 flex-row">
        <Pressable onPress={() => onRestore(rule.id)} className="bg-emerald-50 px-3 py-2 rounded-lg" accessibilityRole="button">
          <Text className="text-emerald-800 font-medium">Restaurar</Text>
        </Pressable>
      </View>
    </View>
  );
});
