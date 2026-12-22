/**
 * Tela Revisão da sincronização (Open Finance) — v106.
 *
 * Busca as transações dos últimos 30 dias nas contas vinculadas e classifica
 * cada uma no mesmo padrão de conciliação do OFX (DATA+VALOR): já existe,
 * ambígua ou nova. Parcela de cartão que já existe no plano aparece como
 * "parcela encontrada" e não cria nada. O usuário escolhe a categoria de
 * cada item novo e importa — a importação é idempotente (source PLUGGY +
 * id externo), reimportar não duplica.
 *
 * v111: swipe igual ao Fluxo em cada item novo — para a direita importa,
 * para a esquerda ignora (não volta mais na revisão nem no sincronizar);
 * ignorados ficam na seção "Ignorados", de onde podem ser restaurados.
 *
 * v136: card compacto sem o botão "Importar este" (categoria vira um
 * textinho "tocar para trocar"); dica de swipe fixa no topo + demonstração
 * no 1º item; loading só no item tocado; "Buscando…" com spinner; seções
 * zeradas escondidas; "Já existe" recolhido e ambíguo mostra o parecido;
 * "Faturas do cartão" recolhível.
 *
 * v140: "Ignorados" recolhido igual ao "Já existe"; fim do cartão
 * "Tudo em dia — nada para revisar".
 *
 * v159: tela caprichada — cabeçalho de cada seção com cor (pílula de
 * contagem + total em R$); "Já existe" e "Ignorados" numa lista contínua
 * agrupada só por mês/ano (a conta fica na linha de cada item); dica de
 * swipe vira pílula com cor. Só visual, nada de lógica.
 *
 * v163: revisão mais limpa — sem os totais em R$ dos cabeçalhos (só a
 * contagem), sem a seção "Faturas do cartão", cada mês de "Já existe" e
 * "Ignorados" com sua própria setinha e começando recolhido, linha
 * "Nada pendente" quando não há Novos nem Ambíguos, e layout compacto
 * (seção seguida direto pelos meses, meses direto pelos itens).
 *
 * v170: a busca passa pela rotina unificada (syncAll) — abrir a Revisão
 * atualiza também o saldo guardado dos investimentos vinculados; a
 * classificação e a importação não mudam.
 *
 * v176: linha que casa com um lançamento PREVISTO (ou parcela em aberto)
 * aparece em "A efetivar" mostrando qual é — swipe à direita dá baixa
 * no previsto/parcela em vez de criar um lançamento novo; à esquerda
 * não efetiva nada e a linha volta a ser "Novo" para importar por fora.
 *
 * 2026-12-21: importar um a um recarregava a tela inteira ("Buscando…"
 * apagando a lista a cada swipe): o bump() da importação disparava o
 * useDataEffect da própria Revisão, que refazia o syncAll. Agora a ação
 * é otimista (o item muda de seção na hora do swipe, com rollback se
 * falhar), o bump próprio não recarrega esta tela (as outras recarregam
 * ao ganhar foco) e recarga externa mantém a lista visível.
 *
 * 2026-12-21 (depois): abrir a Revisão ficava eternamente em "Buscando…"
 * — a busca era sequencial (banco a banco, conta a conta, teto de 30s
 * por pedido) e a tela só pintava no fim. Agora a última lista buscada
 * pinta na hora e atualiza por trás; sem lista guardada, a espera tem
 * prazo (20s) e vira erro com "Tentar de novo", nunca infinito.
 */

import React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { Screen, Card, Button, EmptyState } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { FlowSwipeRow } from '../src/components/FlowSwipeRow';
import { CategorySelect, type CategoryOption } from '../src/components/CategorySelect';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { formatBRL } from '../src/lib/money';
import { ymdToBr, todaySP, addDays, monthLabel } from '../src/lib/dates';
import { loadCategories } from '../src/lib/formOptions';
import type { PluggyReviewItem } from '../src/services/PluggyService';

/** v126 — agrupa os itens por conta/cartão vinculado, na ordem em que aparecem. */
function groupByLocalLabel(items: PluggyReviewItem[]): Array<{ label: string; items: PluggyReviewItem[] }> {
  const byLabel = new Map<string, PluggyReviewItem[]>();
  for (const item of items) {
    const arr = byLabel.get(item.localLabel) ?? [];
    arr.push(item);
    byLabel.set(item.localLabel, arr);
  }
  return [...byLabel.entries()].map(([label, groupItems]) => ({ label, items: groupItems }));
}

/** v153 — agrupa os itens por ano/mês, do mês mais recente para o mais antigo. */
function groupByMonth(items: PluggyReviewItem[]): Array<{ ym: string; label: string; items: PluggyReviewItem[] }> {
  const byYm = new Map<string, PluggyReviewItem[]>();
  for (const item of items) {
    const ym = item.date.slice(0, 7);
    const arr = byYm.get(ym) ?? [];
    arr.push(item);
    byYm.set(ym, arr);
  }
  return [...byYm.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([ym, groupItems]) => ({ ym, label: monthLabel(ym), items: groupItems }));
}

/** v159 — cores dos cabeçalhos de seção (classes literais, para o NativeWind gerar). */
const TONES = {
  emerald: { dot: 'bg-emerald-600', title: 'text-emerald-700', pillBg: 'bg-emerald-100', pillText: 'text-emerald-700' },
  amber: { dot: 'bg-amber-500', title: 'text-amber-700', pillBg: 'bg-amber-100', pillText: 'text-amber-700' },
  slate: { dot: 'bg-slate-400', title: 'text-slate-700', pillBg: 'bg-slate-100', pillText: 'text-slate-600' },
} as const;

type Tone = keyof typeof TONES;

/** v159 — cabeçalho de seção com cor: bolinha, título, pílula de contagem
 *  e a setinha ▸/▾ quando é recolhível. v163 — sem o total em R$. */
function SectionHead({ tone, title, count, open, onPress }: {
  tone: Tone; title: string; count: number; open?: boolean; onPress?: () => void;
}) {
  const t = TONES[tone];
  const inner = (
    <View className="flex-row items-center gap-2 py-1">
      <View className={`w-2 h-2 rounded-full ${t.dot}`} />
      <Text className={`text-base font-bold ${t.title}`}>{title}</Text>
      <View className={`rounded-full px-2 py-0.5 ${t.pillBg}`}>
        <Text className={`text-xs font-bold ${t.pillText}`}>{count}</Text>
      </View>
      {onPress ? <Text className="text-slate-500 ml-auto">{open ? '▾' : '▸'}</Text> : null}
    </View>
  );
  if (!onPress) return inner;
  return <Pressable onPress={onPress}>{inner}</Pressable>;
}

/** v159 — cabeçalho de mês dentro da lista contínua, no padrão da Fatura
 *  (v157, "24 de junho"): mês em maiúsculas e contagem. v163 — vira
 *  tocável, com sua própria setinha ▸/▾; sem o total do mês em R$. */
function MonthHead({ label, count, open, onPress }: {
  label: string; count: number; open: boolean; onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress}>
      <View className="flex-row items-center gap-2 py-1">
        <Text className="text-xs font-bold uppercase tracking-wide text-slate-500">{label} ({count})</Text>
        <Text className="text-slate-500 ml-auto">{open ? '▾' : '▸'}</Text>
      </View>
    </Pressable>
  );
}

export default function PluggyRevisaoScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  /** Maior dataVersion gerada por ação DESTA tela (importar/efetivar/
   *  ignorar/restaurar): a lista já foi atualizada otimisticamente, então
   *  o useDataEffect não pode recarregar a Revisão por causa dela — era
   *  isso que apagava a lista com "Buscando…" a cada swipe. As outras
   *  telas continuam recarregando ao ganhar foco. */
  const selfVersionRef = React.useRef(0);
  const bumpSelf = React.useCallback(() => {
    // Sem assinar dataVersion: lê o valor corrente só na hora do bump
    // (assinar fazia a tela inteira repintar a cada bump de qualquer tela).
    selfVersionRef.current = Math.max(selfVersionRef.current, useAppStore.getState().dataVersion) + 1;
    bump();
  }, [bump]);
  /** Já pintou a lista uma vez: recarga não apaga a tela com "Buscando…". */
  const hasLoadedRef = React.useRef(false);
  const [items, setItems] = React.useState<PluggyReviewItem[]>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [chosen, setChosen] = React.useState<Record<string, string | null>>({});
  const [loading, setLoading] = React.useState(true);
  /** Atualizando por trás com a lista guardada já na tela. */
  const [refreshing, setRefreshing] = React.useState(false);
  /** Sem lista guardada e a busca estourou o prazo/falhou: erro com retry. */
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const loadSeqRef = React.useRef(0);
  /** Carga já aplicada: o caminho do prazo e o da chegada não aplicam 2×. */
  const appliedSeqRef = React.useRef(0);
  // v201.1 — contas novas sem decisão (bolinha do sincronizar): atalho
  // daqui para Bancos, senão ele clica na bolinha e não sabe do que é.
  const [undecided, setUndecided] = React.useState(0);
  /** v136 — loading só no item tocado ('ALL' = o botão "Importar todos"). */
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  /** v136 — categoria sendo trocada (só um item por vez mostra o seletor). */
  const [editingCategoryKey, setEditingCategoryKey] = React.useState<string | null>(null);
  /** v136 — "Já existe" começa recolhido. */
  const [existentesOpen, setExistentesOpen] = React.useState(false);
  /** v140 — "Ignorados" começa recolhido, igual ao "Já existe". */
  const [ignoradosOpen, setIgnoradosOpen] = React.useState(false);
  /** v163 — meses de "Já existe" e "Ignorados" começam recolhidos, cada um
   *  com sua própria setinha (chave "seção:AAAAMM"). */
  const [openMonths, setOpenMonths] = React.useState<Record<string, boolean>>({});

  const applyReview = React.useCallback((reviewItems: PluggyReviewItem[]) => {
    setItems(reviewItems);
    hasLoadedRef.current = true;
    setLoadError(null);
    // Categoria já escolhida na mão não se perde numa recarga.
    setChosen((prev) => {
      const next: Record<string, string | null> = {};
      for (const item of reviewItems) next[item.key] = item.key in prev ? prev[item.key] : item.suggestedCategoryId;
      return next;
    });
  }, []);

  const load = React.useCallback(async (force = false) => {
    const seq = ++loadSeqRef.current;
    // Lista local primeiro: a última revisão guardada no aparelho pinta
    // na hora (nem a abertura a frio espera a rede); a rede atualiza por
    // trás sem apagar a tela.
    const cached = services.pluggy.getLastReview() ?? (await services.pluggy.getPersistedReview());
    if (seq !== loadSeqRef.current) return;
    if (cached && !hasLoadedRef.current) {
      applyReview(cached.items);
      setLoading(false);
    }
    if (hasLoadedRef.current) setRefreshing(true);
    else setLoading(true);
    try {
      const dateTo = todaySP();
      const dateFrom = addDays(dateTo, -30);
      // Prazo cobre a carga INTEIRA (categorias + sincronização +
      // contagem), não só a rede: qualquer etapa travada vira erro com
      // "Tentar de novo", nunca "Buscando…" eterno.
      const work = (async () => {
        const cats = await loadCategories(services.db);
        if (seq === loadSeqRef.current) setCategories(cats);
        // A tela espera SÓ a revisão (lançamentos). Contas/investimentos
        // do syncAll rodam por trás: esperar o syncAll inteiro somava a
        // rodada mais lenta (contas/investimentos) no "Buscando…" mesmo
        // com os lançamentos já prontos (vídeo 2026-12-21: 9s + erro).
        // Se a Início já sincroniza, fetchReview junta no mesmo voo.
        const reviewPromise = services.pluggy.fetchReview(dateFrom, dateTo, cats, { force });
        void services.pluggy.syncAll(dateFrom, dateTo, cats, { force }).catch(() => {});
        const review = await reviewPromise;
        const undecidedCount = await services.pluggy.countUndecided().catch(() => 0);
        return { synced: { review }, undecidedCount };
      })();
      // Se estourar o prazo, a busca continua por trás e a lista entra
      // quando chegar — a tela é que não fica presa no "Buscando…".
      const applyOnce = (synced: { review: { items: PluggyReviewItem[] } }, undecidedCount: number) => {
        if (seq !== loadSeqRef.current || appliedSeqRef.current === seq) return;
        appliedSeqRef.current = seq;
        setUndecided(undecidedCount);
        applyReview(synced.review.items);
      };
      void work.then(({ synced, undecidedCount }) => applyOnce(synced, undecidedCount)).catch(() => {});
      const { synced, undecidedCount } = await Promise.race([
        work,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('A sincronização demorou demais — confira a internet e tente de novo')), 15000)
        ),
      ]);
      applyOnce(synced, undecidedCount);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const message = err instanceof Error ? err.message : String(err);
      // Com lista na tela, erro vira aviso; sem lista, vira tela de erro
      // com "Tentar de novo" — nunca "Buscando…" eterno.
      if (hasLoadedRef.current) showToast(message, 'err');
      else setLoadError(message);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [services, applyReview]);

  // Lista guardada pinta na montagem, fora da fila global: se outra
  // tela segura a fila, a Revisão não fica em "Buscando…" com a lista
  // já no aparelho.
  React.useEffect(() => {
    let alive = true;
    void services.pluggy.getPersistedReview().then((cached) => {
      if (alive && cached && !hasLoadedRef.current) {
        applyReview(cached.items);
        setLoading(false);
      }
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useDataEffect((_services, _isCurrent, version) => {
    // Bump gerado por ação desta tela: lista já está certa (otimista).
    if (version <= selfVersionRef.current) return;
    return load();
  }, []);

  // Vigia do "Buscando…": só para carga que nem começou (fila global
  // ocupada). 25s > prazo de 15s do load: nunca vira erro com a busca
  // ainda viva chegando logo depois (vídeo 2026-12-21: erro aos 8s,
  // lista aos 9s).
  React.useEffect(() => {
    if (!loading || items.length > 0) return;
    const timer = setTimeout(() => {
      setLoading(false);
      setLoadError('A sincronização demorou demais — confira a internet e tente de novo');
    }, 25000);
    return () => clearTimeout(timer);
  }, [loading, items.length]);

  const importable = (item: PluggyReviewItem) => item.status === 'NEW_TX' || item.status === 'AMBIGUOUS';

  /** Otimista: muda o status na hora (o item sai da seção no swipe) e
   *  devolve o rollback para o caso de a gravação falhar. */
  const optimisticStatus = (keys: Set<string>, status: PluggyReviewItem['status'], reason: string) => {
    const previous = new Map<string, { status: PluggyReviewItem['status']; reason: string }>();
    for (const i of items) if (keys.has(i.key)) previous.set(i.key, { status: i.status, reason: i.reason });
    setItems((prev) => prev.map((i) => (keys.has(i.key) ? { ...i, status, reason } : i)));
    services.pluggy.updateLastReviewStatus(
      new Map([...keys].map((key) => [key, { status, reason }]))
    );
    return () => {
      setItems((prev) => prev.map((i) => {
        const back = previous.get(i.key);
        return back ? { ...i, status: back.status, reason: back.reason } : i;
      }));
      services.pluggy.updateLastReviewStatus(previous);
    };
  };

  const importItems = async (selected: PluggyReviewItem[]) => {
    if (!selected.length) return;
    // v136 — loading só no item tocado (ou no botão, quando importa todos).
    setBusyKey(selected.length > 1 ? 'ALL' : selected[0].key);
    // Otimista: sai dos novos na hora do swipe, sem esperar a gravação.
    const rollback = optimisticStatus(new Set(selected.map((i) => i.key)), 'ALREADY_IMPORTED', 'Importado agora');
    try {
      const res = await services.pluggy.importReviewed(
        selected.map((item) => ({ item, categoryId: chosen[item.key] ?? null }))
      );
      showToast(
        res.errors.length
          ? `${res.created} importado(s) · ${res.errors.length} erro(s): ${res.errors[0]}`
          : `${res.created} lançamento(s) importado(s)${res.skipped ? ` · ${res.skipped} já existiam` : ''}`
      );
      bumpSelf();
      // Com erro parcial não dá para saber qual item falhou: recarrega
      // em silêncio (a lista continua visível) para mostrar o real.
      if (res.errors.length > 0) await load();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  };

  /** v176 — efetiva o previsto/parcela: dá baixa em vez de criar um
   *  lançamento novo. Na tela, o efetivado vira "já existe" na hora. */
  const confirmItem = async (item: PluggyReviewItem) => {
    setBusyKey(item.key);
    const rollback = optimisticStatus(
      new Set([item.key]),
      item.installmentId ? 'INSTALLMENT_MATCHED' : 'MATCHED_AUTO',
      'Efetivado agora'
    );
    try {
      await services.pluggy.confirmPending(item);
      showToast('Efetivado');
      bumpSelf();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  };

  /** v176 — não efetiva nada: a linha volta a ser "Novo" para importar
   *  por fora (a linha do banco tem que ser integrada de um jeito ou de outro). */
  const declineConfirm = (item: PluggyReviewItem) => {
    setItems((prev) => prev.map((i) => (i.key === item.key ? { ...i, status: 'NEW_TX', reason: 'Sem lançamento com esse valor e data' } : i)));
    showToast('Não efetivado — ficou como novo para importar');
  };

  /** v136 — nome da categoria para o textinho ("Categoria: Mercado"),
   *  pré-calculado por id (antes: 2 finds por item a cada render). */
  const categoryLabels = React.useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const labels = new Map<string, string>();
    for (const cat of categories) {
      const parent = cat.parent_id ? byId.get(cat.parent_id) : null;
      labels.set(cat.id, parent ? `${parent.name} › ${cat.name}` : cat.name);
    }
    return labels;
  }, [categories]);
  const categoryLabel = (id: string | null): string | null =>
    id ? categoryLabels.get(id) ?? null : null;

  const renderItem = (item: PluggyReviewItem, withActions: boolean) => {
    const isBusy = busyKey === item.key;
    const card = (
      <Card key={item.key} className="!py-3 mb-1">
        <View className="flex-row justify-between items-center gap-2">
          <View className="flex-1">
            <Text className="font-semibold text-slate-900" numberOfLines={2}>{item.description}</Text>
            <Text className="text-xs text-slate-500">
              {ymdToBr(item.date)} · {item.localLabel}
              {item.installmentLabel ? ` · ${item.installmentLabel}` : ''}
              {item.reason ? ` · ${item.reason}` : ''}
            </Text>
            {item.status === 'AMBIGUOUS' && item.similarTx ? (
              <Text className="text-xs text-amber-700">
                Parece com: {item.similarTx.description} · {ymdToBr(item.similarTx.date).slice(0, 5)} · {formatBRL(item.similarTx.amountCents)}
              </Text>
            ) : null}
            {item.status === 'TO_CONFIRM' ? (
              <Text className="text-xs text-amber-700">
                {item.groupId
                  ? 'Grupo em aberto — deseja efetivar o total do mês?'
                  : item.similarTx
                    ? `Previsto: ${item.similarTx.description} · ${ymdToBr(item.similarTx.date).slice(0, 5)} · ${formatBRL(item.similarTx.amountCents)} — deseja efetivar?`
                    : item.installmentLabel
                      ? `Previsto: ${item.installmentLabel} — deseja efetivar?`
                      : 'Lançamento previsto — deseja efetivar?'}
              </Text>
            ) : null}
          </View>
          <View className="flex-row items-center gap-2">
            {isBusy ? <ActivityIndicator /> : null}
            <Text className={`font-bold ${item.pluggyTx.type === 'CREDIT' ? 'text-emerald-600' : 'text-rose-600'}`}>
              {formatBRL(item.amountCents)}
            </Text>
          </View>
        </View>
        {withActions ? (
          editingCategoryKey === item.key ? (
            <View className="mt-2">
              <CategorySelect
                label="Categoria (opcional)"
                categories={categories}
                value={chosen[item.key] ?? null}
                onChange={(id) => { setChosen((prev) => ({ ...prev, [item.key]: id })); setEditingCategoryKey(null); }}
                filter={item.pluggyTx.type === 'CREDIT' ? 'CREDIT' : 'DEBIT'}
                allowEmpty
              />
            </View>
          ) : (
            <Pressable onPress={() => setEditingCategoryKey(item.key)} className="mt-1">
              <Text className="text-xs text-slate-500">
                Categoria: {categoryLabel(chosen[item.key] ?? null) ?? 'sem categoria'} — tocar para trocar
              </Text>
            </Pressable>
          )
        ) : null}
      </Card>
    );
    // v176 — "a efetivar": direita dá baixa no previsto/parcela, esquerda
    // deixa como novo para importar por fora (não some sem decisão dele).
    if (item.status === 'TO_CONFIRM') {
      return (
        <FlowSwipeRow
          key={item.key}
          primary={{ label: 'Efetivar', bgClass: 'bg-emerald-600', onPress: () => void confirmItem(item) }}
          actions={[{ label: 'Não efetivar', bgClass: 'bg-slate-500', onPress: () => void declineConfirm(item) }]}
        >
          {card}
        </FlowSwipeRow>
      );
    }
    // v111 — swipe igual ao Fluxo: direita importa, esquerda ignora.
    if (!importable(item)) return card;
    return (
      <FlowSwipeRow
        key={item.key}
        primary={{ label: 'Importar', bgClass: 'bg-emerald-600', onPress: () => void importItems([item]) }}
        actions={[{ label: 'Ignorar', bgClass: 'bg-slate-500', onPress: () => void dismissItem(item) }]}
      >
        {card}
      </FlowSwipeRow>
    );
  };

  /** v111 — ignora o lançamento: não volta mais na revisão nem no sincronizar. */
  const dismissItem = async (item: PluggyReviewItem) => {
    setBusyKey(item.key);
    const rollback = optimisticStatus(new Set([item.key]), 'DISMISSED', 'Ignorado na revisão');
    try {
      await services.pluggy.dismissPluggyTx(item.key);
      showToast('Ignorado — não volta mais na revisão');
      bumpSelf();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  };

  const restoreItem = async (item: PluggyReviewItem) => {
    setBusyKey(item.key);
    const rollback = optimisticStatus(new Set([item.key]), 'NEW_TX', '');
    try {
      await services.pluggy.restorePluggyTx(item.key);
      showToast('De volta aos novos');
      bumpSelf();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  };

  // Seções e agrupamentos memoizados: repintar (busy, categoria aberta)
  // não refaz filter/group da lista inteira.
  const { novos, ambiguos, aEfetivar, existentes, ignorados } = React.useMemo(() => {
    const out = {
      novos: [] as PluggyReviewItem[], ambiguos: [] as PluggyReviewItem[],
      aEfetivar: [] as PluggyReviewItem[], existentes: [] as PluggyReviewItem[],
      ignorados: [] as PluggyReviewItem[],
    };
    for (const i of items) {
      if (i.status === 'NEW_TX') out.novos.push(i);
      else if (i.status === 'AMBIGUOUS') out.ambiguos.push(i);
      else if (i.status === 'TO_CONFIRM') out.aEfetivar.push(i);
      else if (i.status === 'DISMISSED') out.ignorados.push(i);
      else out.existentes.push(i);
    }
    return out;
  }, [items]);
  const novosGrouped = React.useMemo(() => groupByLocalLabel(novos), [novos]);
  const aEfetivarGrouped = React.useMemo(() => groupByLocalLabel(aEfetivar), [aEfetivar]);
  const ambiguosGrouped = React.useMemo(() => groupByLocalLabel(ambiguos), [ambiguos]);
  const existentesByMonth = React.useMemo(
    () => (existentesOpen ? groupByMonth(existentes) : []),
    [existentesOpen, existentes]
  );
  const ignoradosByMonth = React.useMemo(
    () => (ignoradosOpen ? groupByMonth(ignorados) : []),
    [ignoradosOpen, ignorados]
  );

  /** v126 — cada seção sai agrupada por conta/cartão vinculado. */
  const renderGrouped = (grouped: Array<{ label: string; items: PluggyReviewItem[] }>, withActions: boolean) => (
    <>
      {grouped.map((g) => (
        <View key={g.label} className="mb-2">
          <Text className="text-sm font-semibold text-slate-900 mb-1">{g.label} ({g.items.length})</Text>
          {g.items.map((item) => renderItem(item, withActions))}
        </View>
      ))}
    </>
  );

  /** v159 — lista contínua agrupada só por mês/ano: o mês vira uma linha
   *  dentro da lista (mesmo padrão da Fatura, v157), sem blocos separados
   *  por conta — a conta já aparece na linha de cada item. v163 — cada mês
   *  tem sua própria setinha e começa recolhido. */
  const renderByMonth = (section: string, grouped: Array<{ ym: string; label: string; items: PluggyReviewItem[] }>, renderFn: (item: PluggyReviewItem) => React.ReactNode) => (
    <>
      {grouped.map((m) => {
        const key = `${section}:${m.ym}`;
        const open = openMonths[key] ?? false;
        return (
          <View key={m.ym}>
            <MonthHead label={m.label} count={m.items.length} open={open} onPress={() => setOpenMonths((prev) => ({ ...prev, [key]: !prev[key] }))} />
            {open ? m.items.map((item) => renderFn(item)) : null}
          </View>
        );
      })}
    </>
  );

  /** v153 — cartão do item ignorado, com o botão Restaurar. */
  const renderIgnoredItem = (item: PluggyReviewItem) => (
    <Card key={item.key} className="!py-3 mb-1">
      <View className="flex-row justify-between items-center gap-2">
        <View className="flex-1">
          <Text className="font-semibold text-slate-900" numberOfLines={2}>{item.description}</Text>
          <Text className="text-xs text-slate-500">
            {ymdToBr(item.date)} · {item.localLabel}
            {item.reason ? ` · ${item.reason}` : ''}
          </Text>
        </View>
        <Text className={`font-bold ${item.pluggyTx.type === 'CREDIT' ? 'text-emerald-600' : 'text-rose-600'}`}>
          {formatBRL(item.amountCents)}
        </Text>
      </View>
      <View className="mt-2">
        <Button label="Restaurar" variant="outline" onPress={() => restoreItem(item)} loading={busyKey === item.key} />
      </View>
    </Card>
  );

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo).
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
      <View className="flex-1">
        <Text className="text-2xl font-bold text-white">Revisão da sincronização</Text>
        <Text className="text-sm text-white/70 mt-0.5">Últimos 30 dias nas contas vinculadas</Text>
      </View>
    </View>
  );

  return (
    <Screen
      hero={hero}
      headerArea={
        <View className="flex-row items-center gap-2">
          <View className="self-start rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1.5">
            <Text className="text-xs font-semibold text-emerald-700">Arraste para a direita: importa · para a esquerda: ignora</Text>
          </View>
          {refreshing ? (
            <View className="flex-row items-center gap-1.5">
              <ActivityIndicator size="small" />
              <Text className="text-xs text-slate-500">Atualizando…</Text>
            </View>
          ) : null}
        </View>
      }
    >
      {loading ? (
        <Card>
          <View className="flex-row items-center gap-2">
            <ActivityIndicator />
            <Text className="text-slate-500 text-sm">Buscando…</Text>
          </View>
        </Card>
      ) : loadError && items.length === 0 ? (
        <Card>
          <Text className="font-semibold text-slate-900">Não consegui buscar agora</Text>
          <Text className="text-sm text-slate-500 mt-1">{loadError}</Text>
          <View className="mt-3">
            <Button label="Tentar de novo" onPress={() => void load(true)} bg="bg-[#064E3B]" />
          </View>
        </Card>
      ) : (
        <>
          {undecided > 0 ? (
            <Pressable
              onPress={() => router.push('/bancos-conectar')}
              accessibilityRole="button"
              accessibilityLabel={`${undecided} conta(s) nova(s) sem decisão — tocar para decidir em Bancos`}
              className="flex-row items-center gap-3 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3"
            >
              <View className="bg-rose-600 rounded-full min-w-[24px] h-6 px-1.5 items-center justify-center">
                <Text className="text-white text-sm font-bold">{undecided}</Text>
              </View>
              <View className="flex-1">
                <Text className="font-bold text-rose-700">
                  {undecided === 1 ? '1 conta nova sem decisão' : `${undecided} contas novas sem decisão`}
                </Text>
                <Text className="text-xs text-rose-600">Toque para vincular ou marcar "Não quero vincular"</Text>
              </View>
              <Text className="text-xl font-bold text-rose-400">›</Text>
            </Pressable>
          ) : null}
          {/* v163 — "Nada pendente" quando não há Novos nem Ambíguos (sem
              voltar o cartão grande "Tudo em dia" que saiu na v140).
              v176 — "a efetivar" também é pendência. */}
          {novos.length === 0 && ambiguos.length === 0 && aEfetivar.length === 0 ? (
            <Text className="text-xs text-slate-500">Nada pendente</Text>
          ) : null}

          {novos.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="emerald" title="Novos lançamentos" count={novos.length} />
              <Button label={`Importar todos os ${novos.length} novos`} onPress={() => importItems(novos)} loading={busyKey === 'ALL'} bg="bg-[#064E3B]" />
              {renderGrouped(novosGrouped, true)}
            </View>
          ) : null}

          {aEfetivar.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="amber" title="A efetivar" count={aEfetivar.length} />
              <View className="self-start rounded-full bg-amber-50 border border-amber-200 px-3 py-1.5">
                <Text className="text-xs font-semibold text-amber-700">Arraste para a direita: efetiva · para a esquerda: deixa como novo</Text>
              </View>
              {renderGrouped(aEfetivarGrouped, false)}
            </View>
          ) : null}

          {ambiguos.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="amber" title="Ambíguos" count={ambiguos.length} />
              <View className="self-start rounded-full bg-amber-50 border border-amber-200 px-3 py-1.5">
                <Text className="text-xs font-semibold text-amber-700">Arraste para a direita: importa · para a esquerda: ignora</Text>
              </View>
              {renderGrouped(ambiguosGrouped, true)}
            </View>
          ) : null}

          {existentes.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="emerald" title="Já existe" count={existentes.length} open={existentesOpen} onPress={() => setExistentesOpen((v) => !v)} />
              {existentesOpen ? renderByMonth('existentes', existentesByMonth, (item) => renderItem(item, false)) : null}
            </View>
          ) : null}

          {ignorados.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="slate" title="Ignorados" count={ignorados.length} open={ignoradosOpen} onPress={() => setIgnoradosOpen((v) => !v)} />
              {ignoradosOpen ? renderByMonth('ignorados', ignoradosByMonth, renderIgnoredItem) : null}
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}
