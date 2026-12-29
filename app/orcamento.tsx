/**
 * Tela ORÇAMENTO — tela cheia repaginada (aprovada 2026-12-28):
 *  · selo Aberto/Fechado do mês, uma vez só: aberto recebe valor
 *    e a falta de quem está dentro fica segurada no Previsto;
 *    virando o mês passa a régua, libera o saldo que não gastou
 *    e vira Fechado (a liberação já é do livro — mês fechado não
 *    carrega reserva; aqui é só o selo, derivado do mês);
 *  · selo Dentro/Fora em cada orçamento e suborçamento, valendo
 *    também depois de fechado (retroativo recalcula);
 *  · composição visível sem abrir: orçado, gasto, saldo e
 *    percentual — estourou mostra só o quanto passou (+8%,
 *    +52%), nunca 108%/152%;
 *  · "Lista completa" é por suborçamento (Proteína tem a sua,
 *    FVL tem a sua): pílula vermelha se estourou, verde se tem
 *    saldo, bolinha com a quantidade de itens em cima, perto do
 *    "ta". A contagem bate com a lista que abre (mesma junção).
 * Cadastro continua o mesmo: um orçamento por categoria, com
 * vigência do mês visto para frente. "Alterar" do grupo revela o
 * Alterar de cada suborçamento (o grupo em si é soma dos subs,
 * sem teto próprio para editar quando não há orçamento no pai).
 */

import React from 'react';
import { View, Text, Pressable, type ScrollViewInstance } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, Button, SectionTitle, EmptyState, ProgressBar } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { CategorySelect, SubcategorySelect, categoryMatchesFilter, type CategoryOption } from '../src/components/CategorySelect';
import { MoneyInput } from '../src/components/MoneyInput';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { showToast } from '../lib/toast';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthOf } from '../src/lib/dates';
import {
  budgetCategoryGroups, budgetMonthClosed, budgetOver, budgetPctLabel,
  type BudgetCategoryGroup, type BudgetSubRow,
} from '../src/lib/budgetSummaryView';
import type { BudgetRow, BudgetMonthSummary } from '../src/services/BudgetService';

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function Seal({ over }: { over: boolean }) {
  return (
    <View
      className="rounded-full"
      style={{
        paddingHorizontal: 8, paddingVertical: 2,
        backgroundColor: over ? '#FFE4E6' : '#D1FAE5',
      }}
    >
      <Text className="font-extrabold" style={{ fontSize: 11, color: over ? '#9F1239' : '#065F46' }}>
        {over ? 'Fora' : 'Dentro'}
      </Text>
    </View>
  );
}

/** Saldo com sinal explícito: +R$ 208,74 dentro, -R$ 49,98 fora. */
function saldoLabel(cents: number): string {
  return cents > 0 ? `+${formatBRL(cents)}` : formatBRL(cents);
}

/** Mini-card de composição de um suborçamento, com a Lista
 *  completa dele: pílula pela cor do saldo e bolinha da
 *  quantidade em cima, perto do "ta". */
const SubCard = React.memo(function SubCard({
  sub, count, showEdit, onList, onEdit,
}: {
  sub: BudgetSubRow;
  count: number | undefined;
  showEdit: boolean;
  onList: (sub: BudgetSubRow) => void;
  onEdit: (sub: BudgetSubRow) => void;
}) {
  const over = budgetOver(sub.pct);
  return (
    <View
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <View className="flex-row items-center" style={{ gap: 7 }}>
        <Text className="font-bold text-slate-900 flex-1" style={{ fontSize: 15 }} numberOfLines={1}>
          {sub.icon ? `${sub.icon} ` : ''}{sub.name}
        </Text>
        <Seal over={over} />
        <View className="items-end">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>SALDO</Text>
          <Text
            className="font-extrabold tabular-nums"
            style={{ fontSize: 15, color: over ? '#E11D48' : '#047857' }}
          >
            {saldoLabel(sub.remainingCents)}
          </Text>
        </View>
      </View>
      <View className="flex-row" style={{ marginTop: 7 }}>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>ORÇADO</Text>
          <Text className="font-semibold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(sub.budgetCents)}
          </Text>
        </View>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>GASTO</Text>
          <Text className="font-semibold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(sub.spentCents)}
          </Text>
        </View>
        <View className="items-end">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>
            {over ? 'EXTRAPOLOU' : 'USADO'}
          </Text>
          <Text
            className="font-extrabold tabular-nums"
            style={{ fontSize: 13.5, color: over ? '#E11D48' : '#047857' }}
          >
            {budgetPctLabel(sub.pct)}
          </Text>
        </View>
      </View>
      <ProgressBar pct={sub.pct} className="mt-2" />
      <View className="flex-row items-center justify-between" style={{ marginTop: 10 }}>
        <Pressable
          onPress={() => onList(sub)}
          accessibilityRole="button"
          accessibilityLabel={`Lista completa de ${sub.name}${count != null ? `, ${count} itens` : ''}`}
          className="rounded-full"
          style={{
            paddingHorizontal: 14, paddingVertical: 6,
            borderWidth: 1.5,
            borderColor: over ? '#FDA4AF' : '#6EE7B7',
            backgroundColor: over ? '#FFF1F2' : '#ECFDF5',
          }}
        >
          <Text className="font-bold" style={{ fontSize: 12.5, color: over ? '#BE123C' : '#047857' }}>
            Lista completa
          </Text>
          {count != null ? (
            <View
              className="absolute items-center justify-center rounded-full"
              style={{
                top: -9, right: 6, minWidth: 21, height: 21, paddingHorizontal: 5,
                backgroundColor: over ? '#E11D48' : '#047857',
                borderWidth: 2, borderColor: '#FFFFFF',
              }}
            >
              <Text className="font-extrabold text-white" style={{ fontSize: 11 }}>{count}</Text>
            </View>
          ) : null}
        </Pressable>
        {showEdit ? (
          <Pressable
            onPress={() => onEdit(sub)}
            accessibilityRole="button"
            accessibilityLabel={`Alterar orçamento de ${sub.name}`}
            className="bg-sky-50 rounded-lg px-3 min-h-[36px] items-center justify-center"
          >
            <Text className="text-xs font-semibold text-sky-700">Alterar</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

export default function OrcamentoScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);

  const [catRows, setCatRows] = React.useState<CategoryOption[]>([]);
  const [catId, setCatId] = React.useState<string | null>(null);
  const [amount, setAmount] = React.useState(0);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [list, setList] = React.useState<BudgetRow[]>([]);
  const [summary, setSummary] = React.useState<BudgetMonthSummary | null>(null);
  const [counts, setCounts] = React.useState<Record<string, number>>({});
  const [deleting, setDeleting] = React.useState<BudgetRow | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [showForm, setShowForm] = React.useState(false);
  /** Grupo com o Alterar revelado nos suborçamentos. */
  const [editGroup, setEditGroup] = React.useState<string | null>(null);
  const scrollRef = React.useRef<ScrollViewInstance | null>(null);
  const [fieldError, setFieldError] = React.useState<'category' | 'amount' | null>(null);
  const editingBudget = editingId ? list.find((b) => b.id === editingId) ?? null : null;

  // Mês visto no Fluxo é a fonte única desta tela: selo, total,
  // composição, lista e qualquer alteração usam o MESMO mês do
  // card que abriu a tela. Sem parâmetro, cai no mês de hoje.
  const { month: fluxoMonthParam } = useLocalSearchParams<{ month?: string }>();
  const month =
    typeof fluxoMonthParam === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(fluxoMonthParam)
      ? fluxoMonthParam
      : monthOf(todaySP());
  const closed = budgetMonthClosed(month, monthOf(todaySP()));

  const catPaiId = catId ? (catRows.find((c) => c.id === catId)?.parent_id ?? catId) : null;
  const subcats = catPaiId
    ? catRows.filter((c) => c.parent_id === catPaiId && categoryMatchesFilter(c, 'DEBIT'))
    : [];
  const parents = catRows.filter((c) => !c.parent_id && categoryMatchesFilter(c, 'DEBIT'));

  const load = React.useCallback(async (_svc?: unknown, _isCurrent?: unknown, dataVersion?: number) => {
    const [rows, list, summary] = await Promise.all([
      services.categories.listActive(),
      services.budgets.list(month),
      services.budgets.getMonthSummary(month, dataVersion),
    ]);
    setCatRows(rows.map((c: { id: string; name: string; parent_id?: string | null; icon?: string | null; direction?: string | null }) => ({
      id: c.id,
      name: c.name,
      parent_id: c.parent_id ?? null,
      icon: c.icon ?? null,
      direction: c.direction ?? null,
    })));
    setList(list);
    setSummary(summary);
    // Bolinha da Lista completa de cada suborçamento, em lote.
    const groups = budgetCategoryGroups(summary);
    const ids = groups.flatMap((g) =>
      g.subs.length > 0 ? g.subs.map((s) => s.categoryId) : [g.categoryId]
    ).filter(Boolean);
    setCounts(ids.length > 0 ? await services.budgets.countBudgetItems(ids, month) : {});
  }, [services, month]);

  useDataEffect(load);

  const groups = React.useMemo(() => budgetCategoryGroups(summary), [summary]);
  const inactive = list.filter((b) => b.is_active !== 1);

  const startEdit = React.useCallback((b: BudgetRow) => {
    setEditingId(b.id);
    setCatId(b.category_id);
    setAmount(b.amount_cents);
    setFieldError(null);
    setShowForm(true);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, []);

  const resetForm = () => {
    setShowForm(false);
    setEditingId(null);
    setCatId(null);
    setAmount(0);
    setFieldError(null);
  };

  const save = async () => {
    if (!catId) {
      setFieldError('category');
      return;
    }
    if (amount <= 0) {
      setFieldError('amount');
      return;
    }
    setBusy(true);
    try {
      await services.budgets.save(catId, amount, month);
      resetForm();
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (b: BudgetRow) => {
    try {
      await services.budgets.setActive(b.id, b.is_active !== 1, month);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      await services.budgets.removeWithStrategy(deleting.id, 'ONLY_THIS', month);
      if (deleting.id === editingId) resetForm();
      setDeleting(null);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const removeWithSubitems = async () => {
    if (!deleting) return;
    try {
      await services.budgets.removeWithStrategy(deleting.id, 'WITH_SUBITEMS', month);
      if (deleting.id === editingId) resetForm();
      setDeleting(null);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const budgetHasSubBudgets = (b: BudgetRow): boolean => {
    const subCatIds = new Set(catRows.filter((c) => c.parent_id === b.category_id).map((c) => c.id));
    if (subCatIds.size === 0) return false;
    return list.some((o) => o.is_active === 1 && subCatIds.has(o.category_id));
  };

  const subBudgetCount = (b: BudgetRow): number => {
    const subCatIds = new Set(catRows.filter((c) => c.parent_id === b.category_id).map((c) => c.id));
    return list.filter((o) => o.is_active === 1 && subCatIds.has(o.category_id)).length;
  };

  const openList = React.useCallback((sub: BudgetSubRow) => {
    router.push({
      pathname: '/orcamento-detalhe',
      params: { categoryId: sub.categoryId, month, title: sub.name },
    });
  }, [month]);

  const editSub = React.useCallback((sub: BudgetSubRow) => {
    const row = list.find((b) => b.category_id === sub.categoryId && b.is_active === 1)
      ?? list.find((b) => b.category_id === sub.categoryId);
    if (row) startEdit(row);
  }, [list, startEdit]);

  /** Alterar do grupo: sem suborçamento, edita o teto direto; com
   *  subs, revela o Alterar de cada um (grupo é soma, não teto). */
  const alterGroup = (g: BudgetCategoryGroup) => {
    if (g.subs.length === 0) {
      const row = list.find((b) => b.category_id === g.categoryId && b.is_active === 1);
      if (row) startEdit(row);
      return;
    }
    setEditGroup((cur) => (cur === g.name ? null : g.name));
  };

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
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Orçamento</Text>
      <Pressable onPress={() => { resetForm(); setShowForm(true); }} className="bg-white/20 rounded-full w-11 h-11 items-center justify-center">
        <Text className="text-2xl font-bold text-white leading-7">＋</Text>
      </Pressable>
    </View>
  );

  const totalPct = summary && summary.budgetedCents > 0
    ? Math.round((summary.spentCents / summary.budgetedCents) * 100)
    : 0;
  const totalOver = budgetOver(totalPct);

  return (
    <Screen hero={hero} scrollRef={scrollRef}>
      {showForm || editingId ? (<>
      <SectionTitle>{editingId ? 'Alterar orçamento' : 'Novo orçamento'}</SectionTitle>
      <Card className="gap-3">
        <CategorySelect
          label="Categoria"
          categories={catRows}
          value={catPaiId}
          onChange={(id) => { setCatId(id); if (fieldError === 'category') setFieldError(null); }}
          filter="DEBIT"
          onlyParents
          error={fieldError === 'category' ? 'Escolha a categoria' : null}
        />
        {subcats.length > 0 ? (
          <SubcategorySelect
            label="Subcategoria (opcional)"
            parent={catRows.find((c) => c.id === catPaiId) ?? null}
            items={subcats}
            value={catId && catId !== catPaiId ? catId : null}
            onChange={(id) => setCatId(id ?? catPaiId)}
            emptyLabel="A categoria toda"
          />
        ) : null}
        {parents.length === 0 ? (
          <Text className="text-xs text-slate-400">Nenhuma categoria de despesa ativa — crie em Cadastro › Categorias.</Text>
        ) : null}
        <MoneyInput
          label="Valor por mês"
          cents={amount}
          onChangeCents={(v) => { setAmount(v); if (fieldError === 'amount') setFieldError(null); }}
          error={fieldError === 'amount' ? 'Informe o valor mensal do orçamento' : null}
        />
        <View className="flex-row gap-2">
          <View className="flex-1">
            <Button label={editingId ? 'Salvar alterações' : 'Salvar orçamento'} onPress={save} loading={busy} bg="bg-[#064E3B]" />
          </View>
          {editingId ? (
            <View className="flex-1">
              <Button label="Cancelar" variant="outline" onPress={resetForm} />
            </View>
          ) : null}
        </View>
        {editingId && editingBudget ? (
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button
                label={editingBudget.is_active === 1 ? 'Desativar' : 'Ativar'}
                variant="outline"
                onPress={async () => { await toggleActive(editingBudget); resetForm(); }}
              />
            </View>
            <View className="flex-1">
              <Button label="Excluir" variant="danger" onPress={() => setDeleting(editingBudget)} />
            </View>
          </View>
        ) : null}
      </Card>
      </>) : null}

      {/* Mês + selo Aberto/Fechado, uma vez só. */}
      <View className="flex-row items-center" style={{ gap: 8, marginTop: 2 }}>
        <Text className="font-extrabold" style={{ fontSize: 13, letterSpacing: 0.6, color: '#475569' }}>
          {(MONTHS_LONG[parseInt(month.slice(5, 7), 10) - 1] ?? '').toUpperCase()} DE {month.slice(0, 4)}
        </Text>
        <View
          className="rounded-full"
          style={{
            paddingHorizontal: 8, paddingVertical: 2,
            backgroundColor: closed ? '#E2E8F0' : '#FDE68A',
          }}
        >
          <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#64748B' : '#92400E' }}>
            {closed ? '● Fechado' : '● Aberto'}
          </Text>
        </View>
      </View>

      {list.length === 0 ? (
        <EmptyState icon="📊" title="Nenhum orçamento" />
      ) : (
        <>
          {summary && summary.items.length > 0 ? (
            <>
              <View
                className="rounded-3xl"
                style={{ backgroundColor: '#064E3B', paddingHorizontal: 16, paddingVertical: 14 }}
              >
                <View className="flex-row items-center" style={{ gap: 7 }}>
                  <Text className="font-extrabold text-white flex-1" style={{ fontSize: 16 }} numberOfLines={1}>
                    {ICONS.orcamento} Orçamento do mês
                  </Text>
                  <Seal over={totalOver} />
                </View>
                <Text style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.88)', marginTop: 3 }}>
                  Orçado {formatBRL(summary.budgetedCents)} · Gasto {formatBRL(summary.spentCents)}
                  {' · '}
                  <Text className="font-extrabold" style={{ color: totalOver ? '#FDA4AF' : '#FFFFFF' }}>
                    {totalOver ? `${budgetPctLabel(totalPct)} acima` : `${totalPct}% usado`}
                  </Text>
                </Text>
                <View
                  className="rounded-full overflow-hidden"
                  style={{ height: 6, marginTop: 9, backgroundColor: 'rgba(255,255,255,0.25)' }}
                >
                  <View
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(0, Math.min(100, totalPct))}%`,
                      backgroundColor: totalOver ? '#FB7185' : '#34D399',
                    }}
                  />
                </View>
                <View className="flex-row items-end justify-between" style={{ marginTop: 8 }}>
                  <Text style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.85)' }}>Falta</Text>
                  <Text className="font-extrabold text-white tabular-nums" style={{ fontSize: 18 }}>
                    {formatBRL(summary.remainingCents)}
                  </Text>
                </View>
              </View>

              <View
                className="rounded-2xl"
                style={{
                  borderWidth: 1, borderColor: '#FDE68A', backgroundColor: '#FFFBEB',
                  paddingHorizontal: 14, paddingVertical: 10,
                }}
              >
                <Text style={{ fontSize: 12.5, lineHeight: 18, color: '#92400E' }}>
                  {closed ? (
                    <>
                      <Text className="font-extrabold">Mês fechado:</Text>
                      {' régua passada, saldo liberado. Lançamento retroativo recalcula e o selo Dentro/Fora acompanha.'}
                    </>
                  ) : (
                    <>
                      <Text className="font-extrabold">Mês aberto:</Text>
                      {' a falta de quem está '}
                      <Text className="font-extrabold">dentro</Text>
                      {' fica segurada no Previsto. Virando o mês, passa a régua, libera o saldo e vira '}
                      <Text className="font-extrabold">Fechado</Text>
                      {'.'}
                    </>
                  )}
                </Text>
              </View>
            </>
          ) : null}

          {groups.map((g) => {
            const over = budgetOver(g.pct);
            const subs: BudgetSubRow[] = g.subs.length > 0 ? g.subs : [{
              key: g.categoryId,
              categoryId: g.categoryId,
              name: g.name,
              icon: g.icon,
              budgetCents: g.amountCents,
              spentCents: g.spentCents,
              remainingCents: g.remainingCents,
              pct: g.pct,
            }];
            return (
              <Card key={g.name} className="!py-3.5">
                <View className="flex-row items-center" style={{ gap: 7 }}>
                  <Text className="font-extrabold text-slate-900 flex-1" style={{ fontSize: 16 }} numberOfLines={1}>
                    {g.icon ? `${g.icon} ` : ''}{g.name}
                  </Text>
                  <Seal over={over} />
                  <Pressable
                    onPress={() => alterGroup(g)}
                    accessibilityRole="button"
                    accessibilityLabel={`Alterar orçamento de ${g.name}`}
                    className="bg-sky-50 rounded-lg px-3 min-h-[36px] items-center justify-center"
                  >
                    <Text className="text-xs font-semibold text-sky-700">Alterar</Text>
                  </Pressable>
                </View>
                <Text className="text-xs text-slate-500" style={{ marginTop: 3 }}>
                  Orçado {formatBRL(g.amountCents)} · Gasto {formatBRL(g.spentCents)}
                  {' · '}
                  <Text className="font-extrabold" style={{ color: over ? '#E11D48' : '#047857' }}>
                    {over ? `${budgetPctLabel(g.pct)} acima` : `(${g.pct}%)`}
                  </Text>
                </Text>
                <ProgressBar pct={g.pct} className="mt-2" />
                <View style={{ gap: 10, marginTop: 12 }}>
                  {subs.map((sub) => (
                    <SubCard
                      key={sub.key}
                      sub={sub}
                      count={counts[sub.categoryId]}
                      showEdit={editGroup === g.name}
                      onList={openList}
                      onEdit={editSub}
                    />
                  ))}
                </View>
              </Card>
            );
          })}

          {inactive.map((b) => (
            <Card key={b.id} className="!py-3">
              <View className="flex-row justify-between items-center gap-2">
                <View className="flex-1">
                  <Text className="font-semibold text-slate-500" numberOfLines={1}>
                    {b.parent_name ? `${b.parent_name} ▸ ${b.category_name}` : b.category_name} · inativo
                  </Text>
                  <Text className="text-xs text-slate-400">{formatBRL(b.amount_cents)} por mês</Text>
                </View>
                <Pressable
                  onPress={() => startEdit(b)}
                  className="bg-sky-50 rounded-lg px-3 min-h-[44px] items-center justify-center"
                >
                  <Text className="text-xs font-semibold text-sky-700">Alterar</Text>
                </Pressable>
              </View>
            </Card>
          ))}
        </>
      )}

      <ConfirmDialog
        visible={deleting != null}
        title="Excluir orçamento?"
        message={
          deleting
            ? budgetHasSubBudgets(deleting)
              ? `"${deleting.parent_name ? `${deleting.parent_name} ▸ ${deleting.category_name}` : deleting.category_name}" tem ${subBudgetCount(deleting)} subitem(ns) orçado(s). "Excluir" remove só o item e os subitens ficam independentes; para remover tudo junto, use "Excluir item + subitens". Lançamentos nunca são afetados.`
              : `"${deleting.parent_name ? `${deleting.parent_name} ▸ ${deleting.category_name}` : deleting.category_name}" (${formatBRL(deleting.amount_cents)}/mês) sai da lista e do card no Fluxo. Lançamentos não são afetados.`
            : undefined
        }
        buttons={
          deleting && budgetHasSubBudgets(deleting)
            ? [
                { label: 'Excluir', color: 'red', onPress: remove },
                { label: 'Excluir item + subitens', color: 'gray', onPress: removeWithSubitems },
                { label: 'Cancelar', color: 'gray', onPress: () => setDeleting(null) },
              ]
            : [
                { label: 'Excluir', color: 'red', onPress: remove },
                { label: 'Cancelar', color: 'gray', onPress: () => setDeleting(null) },
              ]
        }
        onClose={() => setDeleting(null)}
      />
    </Screen>
  );
}
