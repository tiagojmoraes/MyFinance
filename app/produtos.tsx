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
import { Ionicons } from '@expo/vector-icons';
import { Screen, Card, EmptyState, Segmented } from '../src/components/ui';
import { useDataEffect } from '../src/components/useDataEffect';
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
}

type Tab = 'PENDENTES' | 'CLASSIFICADOS' | 'INATIVO';

export default function ProdutosScreen() {
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);
  const [products, setProducts] = React.useState<ProductRow[]>([]);
  const [pending, setPending] = React.useState<PendingGroup[]>([]);
  const [categories, setCategories] = React.useState<CategoryRow[]>([]);
  const [ignoredRules, setIgnoredRules] = React.useState<IgnoredRule[]>([]);
  const [search, setSearch] = React.useState('');
  // v103: 3 abas — começa nos Pendentes se houver; senão em Classificados.
  const [tab, setTab] = React.useState<Tab>('PENDENTES');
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

  // useDataEffect provides dataVersion trigger via appStore.bump().
  // We fetch on mount and on data version changes.
  React.useEffect(() => {
    const load = async () => {
      const [plist, clist, pend, rules] = await Promise.all([
        services.products.listProducts(500),
        services.categories.listActive(),
        services.nfce.listPendingItems(),
        services.nfce.listIgnoredRules(),
      ]);
      setProducts(plist as unknown as ProductRow[]);
      setCategories(clist as unknown as CategoryRow[]);
      setPending(pend as unknown as PendingGroup[]);
      setIgnoredRules(rules as unknown as IgnoredRule[]);
      setPendingLoaded(true);
    };
    void load();
  }, [services]);
  // Buscar subscribe to data version
  useDataEffect(async (svc) => {
    const [plist, clist, pend, rules] = await Promise.all([
      svc.products.listProducts(500),
      svc.categories.listActive(),
      svc.nfce.listPendingItems(),
      svc.nfce.listIgnoredRules(),
    ]);
    setProducts(plist as unknown as ProductRow[]);
    setCategories(clist as unknown as CategoryRow[]);
    setPending(pend as unknown as PendingGroup[]);
    setIgnoredRules(rules as unknown as IgnoredRule[]);
    setPendingLoaded(true);
  });

  /** v123 — swipe do card: inativa (ou reativa) o produto. Com saldo > 0
   *  o serviço bloqueia e o erro aparece no aviso. */
  const toggleProductStatus = React.useCallback(async (p: ProductRow) => {
    const inactive = (p.status ?? 'ATIVO') === 'INATIVO';
    try {
      await services.products.setStatus(p.id, inactive ? 'ATIVO' : 'INATIVO');
      bump();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'err');
    }
  }, [services, bump]);

  // Catálogo é só informação do produto — NÃO envolve estoque: Classificados
  // é uma lista única (sem o Com/Sem Estoque da v106); o estoque mora na
  // Despensa e na Lista de Compra.
  const classifiedProdutos = React.useMemo(() => {
    // v128 — busca pela chave: ignora ` • `, acento e maiúscula, então
    // digitar "ovos bco gd 12und" acha "OVOS • BCO GD 12UND".
    const q = productKey(search);
    const match = (p: ProductRow): boolean => (q ? productKey(p.name).includes(q) : true);
    const ativo = (p: ProductRow): boolean => (p.status ?? 'ATIVO') === 'ATIVO';
    const userDecided = (p: ProductRow): boolean => (p.origin ?? 'NFCE') === 'USER';
    return products
      .filter((p) => userDecided(p) && ativo(p) && match(p))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [products, search]);

  const filteredByTab = React.useMemo(() => {
    const q = productKey(search);
    const match = (p: ProductRow): boolean => (q ? productKey(p.name).includes(q) : true);
    return {
      INATIVO: products.filter((p) => ((p.status ?? 'ATIVO') === 'INATIVO') && match(p)),
    };
  }, [products, search]);

  // v102 — regras ignoradas filtradas pela busca (descrição e loja).
  const ignoredFiltered = React.useMemo(() => {
    const q = productKey(search);
    if (!q) return ignoredRules;
    return ignoredRules.filter((r) =>
      r.description_norm.includes(q) || (r.store_name ?? '').toLowerCase().includes(q)
    );
  }, [ignoredRules, search]);

  // v201.1 — agrupa produtos por categoria › subcategoria (produto direto na
  // categoria, sem subcategoria, fica logo abaixo do cabeçalho dela).
  const groupByCategory = React.useCallback((list: ProductRow[]) => {
    type Sub = { key: string; name: string | null; icon: string | null; items: ProductRow[] };
    type Cat = { key: string; name: string; icon: string | null; total: number; subs: Sub[] };
    const cats = new Map<string, Cat>();
    for (const prod of list) {
      const row = prod.category_id ? categories.find((c) => c.id === prod.category_id) : undefined;
      const parent = row?.parent_id ? categories.find((c) => c.id === row.parent_id) : undefined;
      const catName = parent ? parent.name : (row ? row.name : 'Sem categoria');
      const catKey = parent ? parent.id : (row ? row.id : '__sem__');
      const subName = parent && row ? row.name : null;
      const subKey = parent && row ? row.id : '__direto__';
      let cat = cats.get(catKey);
      if (!cat) { cat = { key: catKey, name: catName, icon: (parent ?? row)?.icon ?? null, total: 0, subs: [] }; cats.set(catKey, cat); }
      let sub = cat.subs.find((x) => x.key === subKey);
      if (!sub) { sub = { key: subKey, name: subName, icon: parent && row ? (row.icon ?? parent.icon ?? null) : ((parent ?? row)?.icon ?? null), items: [] }; cat.subs.push(sub); }
      sub.items.push(prod);
      cat.total += 1;
    }
    const byName = (a: { name: string | null }, b: { name: string | null }) =>
      (a.name ?? '').localeCompare(b.name ?? '', 'pt-BR');
    return [...cats.values()].sort(byName).map((cat) => ({
      ...cat,
      subs: cat.subs.sort((a, b) => (a.name === null ? -1 : b.name === null ? 1 : byName(a, b))),
    }));
  }, [categories]);

  const renderGrouped = (list: ProductRow[]) => {
    if (search.trim()) {
      return list.map((prod) => {
        const row = prod.category_id ? categories.find((c) => c.id === prod.category_id) : undefined;
        const parent = row?.parent_id ? categories.find((c) => c.id === row.parent_id) : undefined;
        return (
          <ProductCard key={prod.id} product={prod} icon={row?.icon ?? parent?.icon ?? null} onToggleStatus={toggleProductStatus} />
        );
      });
    }
    return groupByCategory(list).map((cat) => {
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
                        <ProductCard key={prod.id} product={prod} nested icon={sub.icon} onToggleStatus={toggleProductStatus} />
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
                          <ProductCard key={prod.id} product={prod} nested icon={sub.icon} onToggleStatus={toggleProductStatus} />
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

  // Render
  const tabOptions: Array<{ value: Tab; label: string }> = [
    { value: 'PENDENTES', label: `Pendentes (${pending.length})` },
    { value: 'CLASSIFICADOS', label: `Classificados (${classifiedProdutos.length})` },
    { value: 'INATIVO', label: `Inativos (${filteredByTab.INATIVO.length + ignoredFiltered.length})` },
  ];
  // v103: aba inicial — pula para CLASSIFICADOS se NÃO houver pendência
  // (ao abrir com catálogo já todo classificado, sem precisar de 1 toque).
  React.useEffect(() => {
    if (tab === 'PENDENTES' && pendingLoaded && pending.length === 0) {
      setTab('CLASSIFICADOS');
    }
  }, [pendingLoaded, pending.length, tab]);
  // Hero verde-escuro do esboço aprovado (mesmo do redesign da Início):
  // cabeçalho com voltar + título em branco, cantos arredondados embaixo.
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
      headerArea={
        // Abas + busca FIXAS no topo (não rolam): a lista rola embaixo, a pedido de Tiago (vídeo 2026-12-09).
        <>
          {/* v103 — CARROSSEL: 3 abas Segmented. */}
          <Segmented<Tab> options={tabOptions} value={tab} onChange={setTab} activeBg="bg-[#064E3B]" />

          <View className="flex-row items-center gap-2 bg-white border border-slate-200 rounded-2xl px-3 py-2.5">
            <Ionicons name="search-outline" size={20} color="#64748B" />
            <TextInput
              className="flex-1 text-base text-slate-900"
              value={search}
              onChangeText={setSearch}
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
              {pending.map((g) => (
                <PendingRow key={g.groupKey} group={g} onCreateNew={() => router.push(`/produtos/novo?pending=${encodeURIComponent(JSON.stringify({
                  description: g.sampleDescription, cnpj: g.cnpj, storeName: g.storeName, storeProductCode: g.storeProductCode, itemId: g.sampleItemId,
                }))}`)} onIgnore={async () => {
                  try { await services.nfce.ignorePendingBatch({ cnpj: g.cnpj, storeProductCode: g.storeProductCode });bump(); }
                  catch (e) { showToast(e instanceof Error ? e.message : String(e), 'err'); }
                }} />
              ))}
            </View>
          </Card>
        )
      ) : tab === 'INATIVO' ? (
        filteredByTab.INATIVO.length === 0 && ignoredFiltered.length === 0 ? (
          <EmptyState
            icon={ICONS.produtos}
            title="Sem inativos ou excluídos"
            hint="Nenhum produto inativo ou ignorado ainda."
          />
        ) : (
          <>
            {renderGrouped(filteredByTab.INATIVO)}
            {ignoredFiltered.length > 0 ? (
              <Card className="!py-3 border-slate-300 mt-3">
                <Text className={`font-bold ${theme.primaryText}`}>Ignorados da NF (não é produto)</Text>
                <Text className="text-xs text-slate-500 mt-0.5">
                  Toque em "Restaurar" para voltarem a perguntar na próxima nota desta loja.
                </Text>
                <View className="mt-2 gap-2">
                  {ignoredFiltered.map((r) => (
                    <IgnoredRuleRow key={r.id} rule={r} onRestore={async () => {
                      try { await services.nfce.restoreIgnoreRule(r.id);bump(); }
                      catch (e) { showToast(e instanceof Error ? e.message : String(e), 'err'); }
                    }} />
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

const ProductCard = React.memo(function ProductCard({ product, nested, icon, onToggleStatus }: {
  product: ProductRow;
  /** v201.1 — dentro do grupo categoria › subcategoria: linha compacta,
   *  sem cartão próprio e sem a linha de EAN/categoria (a categoria já é o
   *  cabeçalho do grupo; o EAN mora na tela do produto). */
  nested?: boolean;
  /** Pictograma da (sub)categoria do produto (sem a cestinha genérica). */
  icon?: string | null;
  /** v123 — swipe para a esquerda: inativa (ou reativa) o produto.
   *  v155: recebe o produto e usa o callback estável da tela — antes cada
   *  render criava uma função nova e o `React.memo` nunca valia, então
   *  cada tecla da busca redesenhava todos os cartões com o gesto. */
  onToggleStatus: (p: ProductRow) => void;
}) {
  const inactive = (product.status ?? 'ATIVO') === 'INATIVO';
  return (
    <FlowSwipeRow
      actions={[{
        label: inactive ? 'Reativar' : 'Inativar',
        bgClass: inactive ? 'bg-emerald-600' : 'bg-rose-600',
        onPress: () => void onToggleStatus(product),
      }]}
    >
      <Pressable
        onPress={() => router.push(`/produtos/${product.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`Editar ${product.name}`}
      >
        {nested ? (
          <View className={`flex-row items-center gap-2.5 border-t border-slate-100 py-2 pr-1 ${inactive ? 'opacity-60' : ''}`}>
            <View className="w-9 h-9 rounded-lg bg-white items-center justify-center">
              <Text className="text-lg">{icon ?? ICONS.produtos}</Text>
            </View>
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
    </FlowSwipeRow>
  );
});

const PendingRow = React.memo(function PendingRow({ group, onCreateNew, onIgnore }: {
  group: PendingGroup;
  onCreateNew: () => void;
  onIgnore: () => void;
}) {
  const sampleName = displayProductName(group.sampleDescription) || group.sampleDescription || '(sem descrição)';
  // v201.1 — tocar no cartão abre tudo que foi capturado da nota (conferir
  // o EAN antes de classificar); tocar de novo fecha.
  const [open, setOpen] = React.useState(false);
  const eanText = group.ean
    ? (isValidEan(group.ean) ? group.ean : `${group.ean} (não é código de barras válido)`)
    : 'não veio na leitura';
  const rows: Array<[string, string]> = [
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
      primary={{ label: 'Cadastrar', bgClass: 'bg-emerald-600', onPress: onCreateNew }}
      actions={[{ label: 'Não é produto', bgClass: 'bg-rose-600', onPress: onIgnore }]}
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
  onRestore: () => void;
}) {
  const desc = rule.description_norm || '(sem descrição)';
  return (
    <View className="border border-slate-200 rounded-lg p-3 bg-white">
      <Text className="font-medium text-slate-900">{desc}</Text>
      <Text className="text-xs text-slate-500 mt-0.5">
        {rule.store_name ?? 'Loja'}{rule.store_product_code ? ` · código ${rule.store_product_code}` : ''}
      </Text>
      <View className="mt-2 flex-row">
        <Pressable onPress={onRestore} className="bg-emerald-50 px-3 py-2 rounded-lg" accessibilityRole="button">
          <Text className="text-emerald-800 font-medium">Restaurar</Text>
        </Pressable>
      </View>
    </View>
  );
});
