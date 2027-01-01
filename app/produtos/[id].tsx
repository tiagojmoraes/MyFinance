/**
 * ProdutO (v100 — FORMULÁRIO ÚNICO):
 *  · /produtos/novo → cadastra um produto novo (manual OU a partir de um item
 *    de NF pendente via `?pending=...`);
 *  · /produtos/ID → edita (nome manual fica como digitado, sem reinjetar
 *    ` • `), categoria ▸ subcategoria, Com/Sem controle, mínimo,
 *    unidade, status Ativo/Inativo;
 *  · inativar BLOQUEIA com saldo > 0;
 *  · o mesmo formulário serve para NF + manual + edição;
 *  · v8 — na CRIAÇÃO, ao digitar o nome, mostra até 3 produtos semelhantes
 *    do catálogo (só sugestão; tocar usa o existente — com `?pending=`,
 *    vincula o item da NF em vez de criar outro produto).
 */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Ionicons } from '../../src/components/icons';
import { showToast } from '../../src/lib/toast';
import { Screen, Card, TextField, Select, Segmented, Button, CountBadge } from '../../src/components/ui';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { FlowSwipeRow } from '../../src/components/FlowSwipeRow';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { ICONS } from '../../src/theme/icons';
import { theme } from '../../src/theme';
import { displayName, displayProductName, productKey, normalizeForSave } from '../../src/lib/productName';
import { DuplicateProductError } from '../../src/services/ProductService';
import { isValidEan } from '../../src/parsers/nfce';
import { normalizeUnitToken } from '../../src/parsers/nfceText';
import { parseDecimalToMilli, milliToDecimalText } from '../../src/lib/money';
import type { LinkedItem } from '../../src/services/ProductService';

type StockControl = 0 | 1;
type Status = 'ATIVO' | 'INATIVO';
type BaseUnit = 'G' | 'ML' | 'UN';

interface CategoryRow { id: string; name: string; parent_id: string | null; archived_at: string | null; }
interface PendingInput {
  description?: string; cnpj?: string | null; storeName?: string | null;
  storeProductCode?: string | null; itemId?: string;
}
/** v8 — sugestão de produto existente (só na criação). */
interface Suggestion { id: string; name: string; score: number }

export default function ProdutoEditScreen() {
  const params = useLocalSearchParams<{ id?: string; pending?: string }>();
  const isNew = params.id === 'novo';
  const pending: PendingInput | null = React.useMemo(() => {
    if (!params.pending) return null;
    try { return JSON.parse(params.pending); } catch { return null; }
  }, [params.pending]);
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [loaded, setLoaded] = React.useState(isNew);
  const [name, setNameRaw] = React.useState(pending?.description ?? '');
  // Pendente intocado = classificação automática (nome semântico com •).
  // Tocou no campo = nome manual dele, exatamente como digitado.
  const [nameEdited, setNameEdited] = React.useState(false);
  const setName = (v: string) => { setNameEdited(true); setNameRaw(v); };
  const finalName = pending && !nameEdited ? displayName(name) : normalizeForSave(name);
  const [ean, setEan] = React.useState('');
  const [categoryId, setCategoryId] = React.useState<string | null>(null);
  const [subcategoryId, setSubcategoryId] = React.useState<string | null>(null);
  const [baseUnit, setBaseUnit] = React.useState<BaseUnit>('UN');
  // v122 — unidade da nota pela tabela: conhecida já vem setada
  // ("veio da nota"); exceção pinta de vermelho e ele escolhe uma vez.
  const [pendingUnit, setPendingUnit] = React.useState<{
    token: string; qty: number | null; exception: boolean; suggested: BaseUnit | null;
  } | null>(null);
  const [unitChosen, setUnitChosen] = React.useState(false);
  const unitTouched = React.useRef(false);
  const chooseUnit = (v: BaseUnit) => {
    unitTouched.current = true;
    setUnitChosen(true);
    setBaseUnit(v);
  };
  const [stockControl, setStockControl] = React.useState<StockControl>(1);
  const [threshold, setThreshold] = React.useState('');
  const [status, setStatus] = React.useState<Status>('ATIVO');
  const [saving, setSaving] = React.useState(false);
  const [deleteConfirm, setDeleteConfirm] = React.useState(false);
  const [productName, setProductName] = React.useState('');
  const [categories, setCategories] = React.useState<CategoryRow[]>([]);
  // v8 — sugestões por semelhança: SÓ na criação (nunca na edição).
  const [suggestions, setSuggestions] = React.useState<Suggestion[]>([]);
  // v121 — parecidos por trecho do nome ("ovos" acha os ovos): SÓ na criação.
  const [similar, setSimilar] = React.useState<Suggestion[]>([]);
  const suggestionCache = React.useRef(new Map<string, Suggestion[]>());
  // v103: EAN só vem da NF quando o form nasceu de um pendente (o usuário NÃO digita EAN).
  // Pré-preenchido UMA vez na abertura; permanece durante a edição da tela.
  const [pendingEan, setPendingEan] = React.useState<string | null>(null);
  // Vínculos do produto (tabela da verdade): cada loja/código ligado a ele,
  // com o EAN do item da NF — só na edição (produto novo ainda não tem vínculo).
  const [linked, setLinked] = React.useState<LinkedItem[]>([]);
  // v201.1 — desvincular: vínculo aguardando confirmação.
  const [unlinkTarget, setUnlinkTarget] = React.useState<LinkedItem | null>(null);
  // v201.1 — informações + vinculados aglutinados num bloco recolhível
  // (flechinha + contagem), começando fechado: tenha 1 ou 5 vínculos, o
  // espaço na tela é o mesmo e o formulário já aparece (pedido de Tiago).
  const [infoOpen, setInfoOpen] = React.useState(false);
  // v122 — produto ao qual o pendente já foi vinculado por um toque num
  // parecido (o salvar atualiza ele em vez de criar outro).
  const [linkedProductId, setLinkedProductId] = React.useState<string | null>(null);
  const [linkedProductName, setLinkedProductName] = React.useState('');
  // v122 — duplicado achado pela trava na criação (oferece vincular a ele).
  const [duplicate, setDuplicate] = React.useState<{ id: string; name: string } | null>(null);
  // Mescla: o usuário escolhe o destino (ativos, mesma unidade, mais
  // parecidos primeiro); a busca filtra a lista já carregada.
  const [mergeCandidates, setMergeCandidates] = React.useState<Array<{ id: string; name: string }> | null>(null);
  const [mergeSearch, setMergeSearch] = React.useState('');
  const [mergeTarget, setMergeTarget] = React.useState<{ id: string; name: string } | null>(null);

  // Carrega categorias
  React.useEffect(() => {
    services.categories.listActive().then((cats) => setCategories(cats as unknown as CategoryRow[]));
  }, [services]);
  // Carrega o produto (edição)
  useDataEffect(async (svc) => {
    if (isNew) { setLoaded(true); return; }
    // v101: o carregar mora no ProductService / PantryService.
    const row = await svc.products.getProduct(params.id ?? '');
    if (row) {
      const cats = (await svc.categories.listActive()) as unknown as CategoryRow[];
      setCategories(cats);
      const split = (id: string | null): { parent: string | null; sub: string | null } => {
        if (!id) return { parent: null, sub: null };
        const r = cats.find((c) => c.id === id);
        if (!r) return { parent: id, sub: null };
        if (r.parent_id) return { parent: r.parent_id, sub: r.id };
        return { parent: r.id, sub: null };
      };
      const sp = split(row.category_id);
      setNameRaw(displayProductName(row.name ?? ''));
      setProductName(row.name ?? '');
      setEan(row.ean ?? '');
      setCategoryId(sp.parent);
      setSubcategoryId(sp.sub);
      setBaseUnit((row.base_unit as BaseUnit) ?? 'UN');
      setStockControl(((row.stock_control ?? 1) as StockControl));
      setStatus((row.status as Status) ?? 'ATIVO');
      const lowThreshold = await svc.pantry.getLowThreshold(row.id);
      // Kilos/Litros: o mínimo guardado em milésimos volta decimal no campo.
      if (row.base_unit === 'G' || row.base_unit === 'ML') {
        setThreshold(milliToDecimalText(lowThreshold));
      } else {
        setThreshold(lowThreshold != null ? String(lowThreshold) : '');
      }
      // Vínculos: as compras (loja/código/EAN) ligadas a este produto.
      setLinked(await svc.products.listLinkedItems(row.id));
    }
    setLoaded(true);
  });

  // v8 — compara o nome digitado com o catálogo (debounce 250 ms + cache por
  // nome). Sem sugestão acima do limiar: nada aparece (sem aviso).
  // v121 — junto, busca os parecidos por trecho do nome (ex.: "ovos").
  React.useEffect(() => {
    if (!isNew) { setSuggestions([]); setSimilar([]); return; }
    const typed = name.trim();
    if (typed.length < 3) { setSuggestions([]); setSimilar([]); return; }
    const key = productKey(typed);
    const cached = suggestionCache.current.get(key);
    if (cached) { setSuggestions(cached); }
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        let top = cached;
        if (!top) {
          const found = await services.products.suggestTop3(typed, { limit: 3, excludeId: params.id ?? null });
          if (!alive) return;
          top = found.map((s) => ({ id: s.product.id, name: s.product.name, score: s.score }));
          suggestionCache.current.set(key, top);
          setSuggestions(top);
        }
        const near = await services.products.searchByNameSubstring(typed, { limit: 5, excludeIds: top.map((s) => s.id) });
        if (!alive) return;
        setSimilar(near.map((p) => ({ id: p.id, name: p.name, score: 0 })));
      } catch {
        if (alive) { setSuggestions([]); setSimilar([]); }
      }
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [name, isNew, services, params.id]);

  /**
   * v103 — PRÉ-PREENCHIMENTO a partir do item pendente da NF (apenas na
   * CRIAÇÃO, uma única vez na abertura). SEM loop: UMA consulta para o EAN
   * e UMA para a categoria herdada, em paralelo.
   *  · Categoria: (1) transactions.category_id pelo itemId → access_key →
   *    transaction_id; (2) senão, nfce_store_categories pelo cnpj do item.
   *    Se for subcategoria (category pai preenchida), separa pai/filha.
   *  · EAN: lê nfce_items.ean_extracted; se for só dígitos com 8, 12, 13 ou
   *    14 posições E nenhum produto já tiver esse EAN, pré-preenche.
   *  · NÃO sobrescreve escolha do usuário: setCategoryId/setSubcategoryId
   *    só preenchem se o estado ainda for null.
   */
  React.useEffect(() => {
    if (!isNew || !pending) return;
    let alive = true;
    (async () => {
      try {
        // Garante categorias ATIVAS para o split pai/filha.
        let cats = categories;
        if (cats.length === 0) {
          cats = (await services.categories.listActive()) as unknown as CategoryRow[];
          if (cats.length > 0 && alive) setCategories(cats);
        }
        if (!alive) return;

        // v122 — unidade da nota: tabela seta, exceção pergunta.
        if (pending.itemId) {
          const pu = await services.nfce.getPendingUnit(pending.itemId).catch(() => null);
          if (pu && alive) {
            setPendingUnit({ token: pu.token, qty: pu.qty, exception: pu.exception, suggested: pu.suggested });
            if (!unitTouched.current) {
              if (pu.baseUnit) setBaseUnit(pu.baseUnit);
              else if (pu.suggested) setBaseUnit(pu.suggested);
            }
          }
        }

        // EAN do item pendente (nunca vem do TextField — campo foi removido).
        if (pending.itemId) {
          const raw = await services.nfce.getItemEan(pending.itemId);
          if (raw && /^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(raw)) {
            const dup = await services.products.getProductByEan(raw);
            if (!dup && alive) setPendingEan(raw);
          }
        }

        // Categoria herdada.
        let catId: string | null = null;
        if (pending.itemId) {
          const inherited = await services.nfce.getCategoryByNfceItem(pending.itemId);
          if (inherited) catId = inherited;
        }
        if (!catId && pending.cnpj) {
          const remembered = await services.nfce.getRememberedCategoryByCnpj(pending.cnpj);
          if (remembered) catId = remembered;
        }
        if (!alive || !catId) return;
        const c = cats.find((x) => x.id === catId);
        if (!c || c.archived_at) return; // arquivada: vazio (como hoje).
        if (c.parent_id) {
          setCategoryId((cur) => cur ?? c.parent_id);
          setSubcategoryId((cur) => cur ?? catId);
        } else {
          setCategoryId((cur) => cur ?? catId);
        }
      } catch {
        // silencioso: sem categoria herdada continua como hoje.
      }
    })();
    return () => { alive = false; };
  }, [isNew, pending, services]);

  /** v8 — tocar na sugestão: pendente da NF → vincula e volta; criação manual → edita o existente. */
  const applySuggestion = async (productId: string) => {
    if (pending) {
      try {
        await services.nfce.classifyPendingBatch({
          cnpj: pending.cnpj ?? null,
          storeProductCode: pending.storeProductCode ?? null,
          productId,
        });
        showToast('Vinculado ao produto existente');
        bump();
        router.back();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'err');
      }
      return;
    }
    router.replace(`/produtos/${productId}`);
  };

  /** v121 — tocar num parecido: preenche o formulário com os dados dele
   *  (nome, categoria, unidade, controle, mínimo). O usuário ajusta o que
   *  for diferente e salva como produto novo. O EAN nunca é copiado.
   *  v122 — com pendente da NF, o toque TAMBÉM vincula o item a esse produto
   *  na hora (igual à sugestão verde): o salvar atualiza esse produto em vez
   *  de criar outro — é no toque sem vínculo que nascia o duplicado. */
  const applySimilar = async (productId: string) => {
    try {
      const row = await services.products.getProduct(productId);
      if (!row) return;
      let linkedNow = false;
      // v122: classificar = vincular. O toque vincula o lote pendente a esse
      // produto (ou reaponta, se já tinha vinculado a outro parecido).
      if (pending?.itemId && pending?.cnpj && pending?.storeProductCode) {
        await services.nfce.classifyPendingBatch({
          cnpj: pending.cnpj,
          storeProductCode: pending.storeProductCode,
          productId,
          fromProductId: linkedProductId,
          // v201.1 — provisório: o EAN só carimba na decisão final (salvar),
          // senão fica preso neste parecido se o nome mudar para outro produto.
          learnEan: false,
        });
        setLinkedProductId(productId);
        setLinkedProductName(row.name ?? '');
        linkedNow = true;
        bump();
      }
      setName(displayProductName(row.name ?? ''));
      let cats = categories;
      if (cats.length === 0) {
        cats = (await services.categories.listActive()) as unknown as CategoryRow[];
        if (cats.length > 0) setCategories(cats);
      }
      const split = (id: string | null): { parent: string | null; sub: string | null } => {
        if (!id) return { parent: null, sub: null };
        const r = cats.find((c) => c.id === id);
        if (!r) return { parent: id, sub: null };
        if (r.parent_id) return { parent: r.parent_id, sub: r.id };
        return { parent: r.id, sub: null };
      };
      const sp = split(row.category_id ?? null);
      setCategoryId(sp.parent);
      setSubcategoryId(sp.sub);
      setBaseUnit((row.base_unit as BaseUnit) ?? 'UN');
      setStockControl(((row.stock_control ?? 1) as StockControl));
      const lowThreshold = await services.pantry.getLowThreshold(row.id);
      if (row.base_unit === 'G' || row.base_unit === 'ML') {
        setThreshold(milliToDecimalText(lowThreshold));
      } else {
        setThreshold(lowThreshold != null ? String(lowThreshold) : '');
      }
      showToast(linkedNow
        ? 'Vinculado ao produto existente — ajuste o que for diferente e salve'
        : 'Preenchido com o parecido — ajuste o que for diferente e salve');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const save = async () => {
    if (saving) return; // v201.1 — toque duplo não salva duas vezes
    if (!name.trim()) { showToast('Informe o nome do produto', 'err'); return; }
    // v122 — exceção de unidade: sem escolha dele não salva no chute.
    if (pendingUnit?.exception && !unitChosen) {
      showToast(`Confirme a unidade: na nota veio ${pendingUnit.token}`, 'err');
      return;
    }
    setSaving(true);
    try {
      const finalCategoryId = subcategoryId ?? categoryId;
      // Mínimo decimal em Kilos/Litros (base em milésimos); Unidade, inteiro.
      const th = baseUnit === 'UN' ? parseInt(threshold, 10) : parseDecimalToMilli(threshold);
      const thValid = baseUnit === 'UN' ? Number.isInteger(th) : Number.isFinite(th);
      let productId: string;
      if (isNew && linkedProductId) {
        // v122: o pendente já foi vinculado por um toque num parecido.
        if (productKey(name.trim()) === productKey(linkedProductName)) {
          // mesmo produto: atualiza ele (sem tocar no EAN, que já é dele).
          await services.products.updateProduct(linkedProductId, {
            name: finalName,
            baseUnit, categoryId: finalCategoryId, stockControl, status,
          });
          await services.pantry.setLowThreshold(linkedProductId, thValid ? th : null);
          // v201.1 — decisão final: agora sim o EAN carimba (e move, se
          // estava preso em outro produto).
          if (pending?.itemId && pending?.cnpj && pending?.storeProductCode) {
            await services.nfce.classifyPendingBatch({
              cnpj: pending.cnpj, storeProductCode: pending.storeProductCode,
              productId: linkedProductId, fromProductId: linkedProductId,
            });
          }
          productId = linkedProductId;
        } else {
          // mudou o nome: é outro produto — cria e reaponta o lote para ele.
          const created = await services.products.createManualProduct({
            name: finalName,
            // v201.1 — nasce sem EAN: o reapontamento abaixo move o EAN da
            // nota para cá (ele pode estar preso no parecido tocado antes).
            ean: null,
            baseUnit, categoryId: finalCategoryId,
            pantryPolicy: stockControl ? 'ALWAYS' : 'NEVER',
            stockControl,
          });
          productId = created.id;
          if (pending?.itemId && pending?.cnpj && pending?.storeProductCode) {
            // Cria a amarração do item pendente (1 toque depois de criar o produto)
            await services.nfce.classifyPendingBatch({
              cnpj: pending.cnpj, storeProductCode: pending.storeProductCode,
              productId, fromProductId: linkedProductId,
            });
          }
        }
      } else if (isNew) {
        const created = await services.products.createManualProduct({
          name: finalName,
          // v103: EAN do item pendente (pré-preenchido) OU null; o usuário não digita.
          // v124: só se for EAN de verdade (dígito verificador válido).
          ean: pendingEan && isValidEan(pendingEan) ? pendingEan : null,
          baseUnit, categoryId: finalCategoryId,
          pantryPolicy: stockControl ? 'ALWAYS' : 'NEVER',
          stockControl,
        });
        productId = created.id;
        if (pending?.itemId && pending?.cnpj && pending?.storeProductCode) {
          // Cria a amarração do item pendente (1 toque depois de criar o produto)
          await services.nfce.classifyPendingBatch({
            cnpj: pending.cnpj, storeProductCode: pending.storeProductCode, productId,
          });
        }
      } else {
        await services.products.updateProduct(params.id!, {
          name: finalName,
          // v103: edição — preserva o EAN carregado (campo removido da tela);
          // null se o produto original não tinha EAN.
          ean: ean.trim() ? ean.trim() : null,
          baseUnit, categoryId: finalCategoryId, stockControl, status,
        });
        await services.pantry.setLowThreshold(params.id!, thValid ? th : null);
        productId = params.id!;
      }
      if (!isNew) {
        // setLowThreshold pode falhar — aplicado dentro do save() acima para !isNew
      }
      // v122 — a escolha de unidade entra na tabela/exceção: uma vez só.
      if (isNew && pending?.itemId && pendingUnit) {
        await services.nfce.learnUnitChoice(pending.itemId, productId, baseUnit).catch(() => {});
      }
      bump();
      router.back();
    } catch (err) {
      // v122: trava anti-duplicado — oferece vincular ao existente em vez de criar outro.
      if (err instanceof DuplicateProductError) {
        setDuplicate({ id: err.productId, name: err.productName });
      } else {
        showToast(err instanceof Error ? err.message : String(err), 'err');
      }
    } finally {
      setSaving(false);
    }
  };

  /** v122 — "Vincular ao existente" da trava anti-duplicado: o pendente (se
   *  houver) vai para o produto existente; sem pendente, só abre ele. */
  const linkToDuplicate = async () => {
    if (!duplicate) return;
    try {
      if (pending?.itemId && pending?.cnpj && pending?.storeProductCode) {
        await services.nfce.classifyPendingBatch({
          cnpj: pending.cnpj, storeProductCode: pending.storeProductCode,
          productId: duplicate.id, fromProductId: linkedProductId,
        });
        showToast('Vinculado ao produto existente');
      }
      setDuplicate(null);
      bump();
      if (pending?.itemId) router.back();
      else router.replace(`/produtos/${duplicate.id}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** Mescla: abre a escolha do destino (tocar de novo fecha). */
  const loadMergeCandidates = async () => {
    if (mergeCandidates !== null) {
      setMergeCandidates(null);
      setMergeSearch('');
      return;
    }
    try {
      const rows = await services.products.findMergeCandidates(params.id!);
      setMergeCandidates(rows.map((r) => ({ id: r.id, name: r.name })));
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  // Sem busca: os 8 mais parecidos. Buscando: até 20 que contêm as
  // palavras digitadas (a lista já veio inteira, filtrar é local).
  const mergeShown = React.useMemo(() => {
    if (!mergeCandidates) return [];
    const tokens = productKey(mergeSearch).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return mergeCandidates.slice(0, 8);
    return mergeCandidates
      .filter((c) => tokens.every((t) => productKey(c.name).includes(t)))
      .slice(0, 20);
  }, [mergeCandidates, mergeSearch]);

  /** v122 — executa a mescla no produto escolhido e abre ele. */
  const doMerge = async () => {
    if (!mergeTarget) return;
    try {
      await services.products.mergeProducts(params.id!, mergeTarget.id);
      showToast(`"${productName}" mesclado em "${displayProductName(mergeTarget.name)}"`);
      setMergeTarget(null);
      setMergeCandidates(null);
      setMergeSearch('');
      bump();
      router.replace(`/produtos/${mergeTarget.id}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const doDelete = async () => {
    try {
      await services.products.removeCatalogProduct(params.id!);
      showToast(`"${productName}" saiu do catálogo (notas e lançamentos preservados)`);
      setDeleteConfirm(false);
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  // v201.1 — desvincular: solta a ligação loja+código deste produto; os
  // itens voltam para Pendentes e o estoque aplicado é desfeito.
  const doUnlink = async () => {
    if (!unlinkTarget) return;
    try {
      const { unlinkedItems } = await services.products.unlinkAlias(unlinkTarget.id);
      setUnlinkTarget(null);
      setLinked(await services.products.listLinkedItems(params.id!));
      bump();
      showToast(
        unlinkedItems > 0
          ? 'Desvinculado — o item voltou para Pendentes'
          : 'Vínculo removido'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const tryInactivate = async () => {
    if (!isNew) {
      try {
        await services.products.setStatus(params.id!, 'INATIVO');
        setStatus('INATIVO');
        showToast('Produto inativado — não entra em estoque nem na Lista de Compra.');
        bump();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'err');
      }
    }
  };

  const parents = categories.filter((c) => !c.parent_id);
  const subs = categoryId ? categories.filter((c) => c.parent_id === categoryId) : [];

  // Resumo "Informações do produto" (esboço aprovado): nomes da categoria/
  // subcategoria e rótulo da unidade, a partir do estado atual do formulário.
  const categoryName = categoryId ? (categories.find((c) => c.id === categoryId)?.name ?? 'Sem categoria') : 'Sem categoria';
  const subcategoryName = subcategoryId ? (categories.find((c) => c.id === subcategoryId)?.name ?? null) : null;
  const unitLabel = baseUnit === 'G' ? 'Kilos' : baseUnit === 'ML' ? 'Litros' : 'Unidade';
  // Origem × master numa linha só (desenho aprovado): "PC → Unidade" —
  // a sigla como veio na nota e a unidade do catálogo, sem texto extra.
  const nfUnits = [...new Set(linked.map((l) => normalizeUnitToken(l.nfUnit)).filter(Boolean))];

  // Hero verde-escuro do esboço aprovado (mesmo do redesign da Início):
  // voltar + nome do produto em branco.
  const heroTitle = isNew ? (pending ? 'Classificar Produto' : 'Novo produto') : (name.trim() ? displayProductName(name) : 'Editar produto');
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
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>{heroTitle}</Text>
    </View>
  );

  return (
    <Screen
      hero={hero}
      footerArea={
        loaded ? (
          // v134 (item 38) — Salvar fixo no rodapé, sempre visível.
          <Button label={isNew ? 'Cadastrar produto' : 'Salvar alterações'} onPress={save} loading={saving} bg="bg-[#064E3B]" />
        ) : undefined
      }
    >
      {!loaded ? (
        <Card><Text className="text-slate-500">Carregando...</Text></Card>
      ) : (
        <>
        {!isNew ? (
          <Card className="gap-3">
            <Pressable
              onPress={() => setInfoOpen((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={infoOpen ? 'Recolher informações do produto' : 'Expandir informações do produto'}
              className="flex-row items-center gap-3"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <CountBadge count={linked.length} open={infoOpen} />
              <Text className="flex-1 font-bold text-slate-900">Informações do produto</Text>
            </Pressable>
            {infoOpen ? (
              <>
                <View className="gap-1 border-t border-slate-100 pt-3">
                  <Text className="text-sm text-slate-900"><Text className="font-bold">Nome</Text> {displayProductName(name) || '—'}</Text>
                  <Text className="text-sm text-slate-900"><Text className="font-bold">EAN</Text> {ean || 'sem EAN'}</Text>
                  <Text className="text-sm text-slate-900"><Text className="font-bold">Categoria</Text> {categoryName}{subcategoryName ? ` • Subcategoria ${subcategoryName}` : ''}</Text>
                  <Text className="text-sm text-slate-900"><Text className="font-bold">Unidade de medida</Text> {nfUnits.length > 0 ? `${nfUnits.join(', ')} → ${unitLabel}` : unitLabel}</Text>
                  <Text className="text-sm text-slate-900"><Text className="font-bold">Status</Text> {status === 'ATIVO' ? 'Ativo' : 'Inativo'}</Text>
                </View>
                {linked.length > 0 ? (
                  <View className="gap-3">
                    {linked.map((l) => (
                      <FlowSwipeRow
                        key={l.id}
                        actionWidth={92}
                        actions={[{
                          label: 'Desvincular',
                          bgClass: 'bg-rose-600',
                          icon: '↩',
                          onPress: () => setUnlinkTarget(l),
                        }]}
                      >
                        <View className="flex-row items-center gap-3 bg-slate-50 rounded-xl px-3 py-2.5">
                          <View className="w-11 h-11 rounded-xl bg-white items-center justify-center">
                            <Ionicons name="barcode-outline" size={24} color="#475569" />
                          </View>
                          <View className="flex-1 min-w-0">
                            <Text className="font-medium text-slate-900" numberOfLines={2}>
                              {l.alias_text ?? l.nfDescription ?? l.store_product_code ?? '(sem descrição)'}
                            </Text>
                            <Text className="text-xs text-slate-500 mt-0.5">
                              {l.store_name ?? l.nfStoreName ?? 'Loja'}{l.ean && isValidEan(l.ean) ? ` • EAN ${l.ean}` : ''}
                            </Text>
                          </View>
                        </View>
                      </FlowSwipeRow>
                    ))}
                  </View>
                ) : null}
              </>
            ) : null}
          </Card>
        ) : null}

        {!isNew ? (
          <Text className="text-xs text-slate-500">Os campos para alterar o produto ficam nesta mesma tela, abaixo.</Text>
        ) : null}

        <Card className="gap-3">
          <Text className={`font-bold ${theme.primaryText}`}>Nome</Text>
          {pending && (
            <View className="bg-amber-50 p-3 rounded-lg">
              <Text className="text-xs text-amber-800 font-bold">Veio da NF — classificar 1 vez</Text>
            </View>
          )}

          <TextField label="Nome" value={name} onChangeText={setName} placeholder="Ex.: Café" />
          {name.trim() ? (
            <Text className="text-xs text-slate-500">Vai ficar assim: {finalName}</Text>
          ) : null}
          {isNew && (suggestions.length > 0 || similar.length > 0) ? (
            <View className="gap-1">
              <Text className="text-xs text-slate-500">Sugestões — toque para usar o produto ou preencher o formulário:</Text>
              {suggestions.map((s) => (
                <Pressable key={s.id} onPress={() => applySuggestion(s.id)} accessibilityRole="button"
                  accessibilityLabel={`Usar ${s.name}`} className="bg-emerald-50 px-3 py-2 rounded-lg">
                  <Text className="text-emerald-900 font-medium">
                    {displayProductName(s.name)} · {Math.round(s.score * 100)}%
                  </Text>
                </Pressable>
              ))}
              {similar.map((s) => (
                <Pressable key={s.id} onPress={() => applySimilar(s.id)} accessibilityRole="button"
                  accessibilityLabel={`Preencher com ${s.name}`} className="bg-slate-100 px-3 py-2 rounded-lg">
                  <Text className="text-slate-900 font-medium">
                    {displayProductName(s.name)}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {isNew && pendingEan && isValidEan(pendingEan) ? (
            <View className="bg-slate-50 rounded-lg p-2">
              <Text className="text-xs text-slate-500">EAN DA NF</Text>
              <Text className="font-medium text-slate-900">{pendingEan}</Text>
            </View>
          ) : null}
        </Card>

        <Card className="gap-3">
          <Text className={`font-bold ${theme.primaryText}`}>Categoria</Text>
          <Select
            label="Categoria"
            items={parents.map((c) => ({ id: c.id, label: c.name }))}
            selectedId={categoryId}
            onSelect={(id) => { setCategoryId(id); setSubcategoryId(null); }}
            allowEmpty
            emptyLabel="Sem categoria"
          />
          <Select
            label="Subcategoria (opcional)"
            items={subs.map((c) => ({ id: c.id, label: c.name }))}
            selectedId={subcategoryId}
            onSelect={setSubcategoryId}
            allowEmpty
            emptyLabel="Sem subcategoria"
          />
        </Card>

        <Card className="gap-3">
          <Text className={`font-bold ${theme.primaryText}`}>Unidade e estoque</Text>
          <Text className={`text-sm font-medium ${theme.textMuted}`}>Unidade Medida</Text>
          {pendingUnit ? (
            pendingUnit.exception && !unitChosen ? (
              <View className="bg-red-50 border border-red-200 p-3 rounded-lg">
                <Text className="text-sm text-red-800 font-bold">
                  Unidade da nota: {pendingUnit.token} — confirma?
                </Text>
                <Text className="text-xs text-red-700 mt-0.5">
                  Na nota: {pendingUnit.qty != null ? `${String(pendingUnit.qty).replace('.', ',')} ` : ''}{pendingUnit.token}
                  {pendingUnit.suggested ? ` — normalmente vira ${pendingUnit.suggested === 'G' ? 'Kilos' : pendingUnit.suggested === 'ML' ? 'Litros' : 'Unidade'}` : ''}. Escolha uma vez, o app aprende.
                </Text>
              </View>
            ) : (
              <View className="bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-full self-start">
                <Text className="text-sm text-emerald-800 font-bold">
                  {unitLabel} ✓ veio da nota ({pendingUnit.token})
                </Text>
              </View>
            )
          ) : null}
          <Segmented<BaseUnit> options={[
            { value: 'UN', label: 'Unidade' },
            { value: 'G', label: 'Kilos' },
            { value: 'ML', label: 'Litros' },
          ]} value={pendingUnit?.exception && !unitChosen ? ('' as BaseUnit) : baseUnit} onChange={chooseUnit} />
          <Text className={`text-sm font-medium ${theme.textMuted}`}>Controle de estoque</Text>
          <Segmented<'YES' | 'NO'> options={[
            { value: 'YES', label: 'Com controle' },
            { value: 'NO', label: 'Sem controle' },
          ]} value={stockControl === 1 ? 'YES' : 'NO'} onChange={(v) => setStockControl(v === 'YES' ? 1 : 0)} />
          {stockControl === 1 ? (
            <TextField
              label={
                baseUnit === 'G' ? 'Estoque mínimo (kg)'
                : baseUnit === 'ML' ? 'Estoque mínimo (litros)'
                : 'Estoque mínimo (un)'
              }
              value={threshold}
              onChangeText={setThreshold}
              keyboardType={(baseUnit === 'UN' ? 'numeric' : 'decimal-pad') as 'decimal-pad' | 'numeric'}
              placeholder={baseUnit === 'UN' ? 'Ex.: 2' : 'Ex.: 0,5'}
            />
          ) : null}

        </Card>

        {!isNew ? (
          <Card className="gap-3">
            <Text className={`font-bold ${theme.primaryText}`}>Status</Text>
            <Segmented<Status> options={[
              { value: 'ATIVO' as Status, label: 'Ativo' },
              { value: 'INATIVO' as Status, label: 'Inativo' },
            ]} value={status} onChange={(v) => {
              if (v === 'INATIVO') {
                tryInactivate();
              } else {
                setStatus('ATIVO');
              }
            }} />
            <Text className="text-xs text-slate-400">Para inativar com saldo &gt; 0, zere o estoque na Despensa antes (a tela bloqueia).</Text>
            <Button label="Mesclar com outro produto" variant="outline" onPress={loadMergeCandidates} />
            {mergeCandidates !== null ? (
              mergeCandidates.length === 0 ? (
                <Text className="text-xs text-slate-500">Nenhum outro produto ativo com a mesma unidade para mesclar.</Text>
              ) : (
                <View className="gap-2">
                  <Text className="text-xs text-slate-500">Escolha o produto certo para mesclar este nele (vínculos, itens das notas, lista de compra e estoque passam para ele):</Text>
                  <TextField label="Buscar produto" value={mergeSearch} onChangeText={setMergeSearch} placeholder="Ex.: panetone" />
                  {mergeShown.length === 0 ? (
                    <Text className="text-xs text-slate-500">Nenhum produto encontrado com esse nome.</Text>
                  ) : (
                    <View className="gap-1">
                      {mergeShown.map((c) => (
                        <Pressable key={c.id} onPress={() => setMergeTarget(c)} accessibilityRole="button"
                          accessibilityLabel={`Mesclar em ${c.name}`} className="bg-emerald-50 px-3 py-2 rounded-lg">
                          <Text className="text-emerald-900 font-medium">{displayProductName(c.name)}</Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  {!mergeSearch.trim() && mergeCandidates.length > mergeShown.length ? (
                    <Text className="text-xs text-slate-500">Mostrando os mais parecidos — busque pelo nome para achar outro.</Text>
                  ) : null}
                </View>
              )
            ) : null}
            <Button label={`${ICONS.excluir} Excluir do catálogo`} variant="outline" onPress={() => setDeleteConfirm(true)} />
          </Card>
        ) : null}

        <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
        </>
      )}

      <ConfirmDialog
        visible={deleteConfirm}
        title="Excluir do catálogo?"
        message={`"${productName}" sai do catálogo e o estoque dele é zerado. As NOTAS e os LANÇAMENTOS não são apagados — os itens das notas só perdem o vínculo. A próxima nota pode reaprender o produto.`}
        buttons={[
          { label: 'Excluir do catálogo', color: 'red', onPress: doDelete },
          { label: 'Cancelar', color: 'gray', onPress: () => setDeleteConfirm(false) },
        ]}
        onClose={() => setDeleteConfirm(false)}
      />
      <ConfirmDialog
        visible={unlinkTarget !== null}
        title="Desvincular?"
        message={unlinkTarget ? `"${unlinkTarget.alias_text ?? unlinkTarget.nfDescription ?? unlinkTarget.store_product_code ?? 'Este item'}" sai de "${productName}" e volta para Pendentes do Catálogo, para classificar de novo. O estoque que entrou neste produto é desfeito.` : undefined}
        buttons={[
          { label: 'Desvincular', color: 'red', onPress: doUnlink },
          { label: 'Cancelar', color: 'gray', onPress: () => setUnlinkTarget(null) },
        ]}
        onClose={() => setUnlinkTarget(null)}
      />
      <ConfirmDialog
        visible={duplicate !== null}
        title="Produto já existe"
        message={duplicate ? `Já existe "${displayProductName(duplicate.name)}" no catálogo. Vincular a ele em vez de criar outro?` : undefined}
        buttons={[
          { label: 'Vincular ao existente', color: 'green', onPress: linkToDuplicate },
          { label: 'Cancelar', color: 'gray', onPress: () => setDuplicate(null) },
        ]}
        onClose={() => setDuplicate(null)}
      />
      <ConfirmDialog
        visible={mergeTarget !== null}
        title="Mesclar produtos?"
        message={mergeTarget ? `"${productName}" some e tudo dele (vínculos, itens das notas, lista de compra e estoque) passa para "${displayProductName(mergeTarget.name)}".` : undefined}
        buttons={[
          { label: 'Mesclar', color: 'green', onPress: doMerge },
          { label: 'Cancelar', color: 'gray', onPress: () => setMergeTarget(null) },
        ]}
        onClose={() => setMergeTarget(null)}
      />
    </Screen>
  );
}
