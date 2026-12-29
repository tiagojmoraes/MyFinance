/**
 * Tela ALTERAR/NOVO ORÇAMENTO — tela à parte (pedido 2026-12-28):
 * o formulário abria no topo da mesma tela do Orçamento, jogando
 * a lista para baixo e perdendo o lugar de onde a pessoa apertou
 * Alterar. Agora abre ESTA tela, só para selecionar e salvar;
 * salvar, cancelar, desativar ou excluir volta para a lista no
 * mesmo lugar. Params: ?month=YYYY-MM (mês visto, vigência) ·
 * ?edit=ID (alterar; sem ele, novo orçamento).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, Button } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { CategorySelect, SubcategorySelect, categoryMatchesFilter, type CategoryOption } from '../src/components/CategorySelect';
import { MoneyInput } from '../src/components/MoneyInput';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { showToast } from '../lib/toast';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthOf } from '../src/lib/dates';
import type { BudgetRow } from '../src/services/BudgetService';

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export default function OrcamentoEditarScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const params = useLocalSearchParams<{ month?: string; edit?: string }>();
  const month =
    typeof params.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month)
      ? params.month
      : monthOf(todaySP());
  const editId = params.edit ? String(params.edit) : null;

  const [catRows, setCatRows] = React.useState<CategoryOption[]>([]);
  const [list, setList] = React.useState<BudgetRow[]>([]);
  const [catId, setCatId] = React.useState<string | null>(null);
  const [amount, setAmount] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [fieldError, setFieldError] = React.useState<'category' | 'amount' | null>(null);
  const loadedRef = React.useRef(false);

  const editingBudget = editId ? list.find((b) => b.id === editId) ?? null : null;

  const load = React.useCallback(async () => {
    const [rows, budgets] = await Promise.all([
      services.categories.listActive(),
      services.budgets.list(month),
    ]);
    setCatRows(rows.map((c: { id: string; name: string; parent_id?: string | null; icon?: string | null; direction?: string | null }) => ({
      id: c.id,
      name: c.name,
      parent_id: c.parent_id ?? null,
      icon: c.icon ?? null,
      direction: c.direction ?? null,
    })));
    setList(budgets);
    // Preenche uma vez só: recarga por bump não apaga o que a
    // pessoa já digitou nesta tela.
    if (!loadedRef.current) {
      loadedRef.current = true;
      if (editId) {
        const row = budgets.find((b) => b.id === editId);
        if (row) {
          setCatId(row.category_id);
          setAmount(row.amount_cents);
        } else {
          showToast('Orçamento não encontrado', 'err');
          router.back();
        }
      }
    }
  }, [services, month, editId]);

  useDataEffect(load);

  const catPaiId = catId ? (catRows.find((c) => c.id === catId)?.parent_id ?? catId) : null;
  const subcats = catPaiId
    ? catRows.filter((c) => c.parent_id === catPaiId && categoryMatchesFilter(c, 'DEBIT'))
    : [];
  const parents = catRows.filter((c) => !c.parent_id && categoryMatchesFilter(c, 'DEBIT'));

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.navigate({ pathname: '/orcamento', params: { month } });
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
      bump();
      goBack();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async () => {
    if (!editingBudget) return;
    try {
      await services.budgets.setActive(editingBudget.id, editingBudget.is_active !== 1, month);
      bump();
      goBack();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const remove = async (strategy: 'ONLY_THIS' | 'WITH_SUBITEMS') => {
    if (!editingBudget) return;
    try {
      await services.budgets.removeWithStrategy(editingBudget.id, strategy, month);
      setDeleting(false);
      bump();
      goBack();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const budgetHasSubBudgets = editingBudget
    ? (() => {
        const subCatIds = new Set(catRows.filter((c) => c.parent_id === editingBudget.category_id).map((c) => c.id));
        return subCatIds.size > 0 && list.some((o) => o.is_active === 1 && subCatIds.has(o.category_id));
      })()
    : false;
  const subBudgetCount = editingBudget
    ? (() => {
        const subCatIds = new Set(catRows.filter((c) => c.parent_id === editingBudget.category_id).map((c) => c.id));
        return list.filter((o) => o.is_active === 1 && subCatIds.has(o.category_id)).length;
      })()
    : 0;
  const editingName = editingBudget
    ? (editingBudget.parent_name ? `${editingBudget.parent_name} ▸ ${editingBudget.category_name}` : editingBudget.category_name)
    : '';

  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={goBack}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <View className="flex-1">
        <Text className="text-2xl font-bold text-white" numberOfLines={1}>
          {editId ? 'Alterar orçamento' : 'Novo orçamento'}
        </Text>
        <Text style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.85)' }}>
          {MONTHS_LONG[parseInt(month.slice(5, 7), 10) - 1]} de {month.slice(0, 4)}
        </Text>
      </View>
    </View>
  );

  return (
    <Screen hero={hero}>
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
            <Button label={editId ? 'Salvar alterações' : 'Salvar orçamento'} onPress={save} loading={busy} bg="bg-[#064E3B]" />
          </View>
          <View className="flex-1">
            <Button label="Cancelar" variant="outline" onPress={goBack} />
          </View>
        </View>
        {editingBudget ? (
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button
                label={editingBudget.is_active === 1 ? 'Desativar' : 'Ativar'}
                variant="outline"
                onPress={toggleActive}
              />
            </View>
            <View className="flex-1">
              <Button label="Excluir" variant="danger" onPress={() => setDeleting(true)} />
            </View>
          </View>
        ) : null}
      </Card>

      <ConfirmDialog
        visible={deleting && editingBudget != null}
        title="Excluir orçamento?"
        message={
          editingBudget
            ? budgetHasSubBudgets
              ? `"${editingName}" tem ${subBudgetCount} subitem(ns) orçado(s). "Excluir" remove só o item e os subitens ficam independentes; para remover tudo junto, use "Excluir item + subitens". Lançamentos nunca são afetados.`
              : `"${editingName}" (${formatBRL(editingBudget.amount_cents)}/mês) sai da lista e do card no Fluxo. Lançamentos não são afetados.`
            : undefined
        }
        buttons={
          budgetHasSubBudgets
            ? [
                { label: 'Excluir', color: 'red', onPress: () => remove('ONLY_THIS') },
                { label: 'Excluir item + subitens', color: 'gray', onPress: () => remove('WITH_SUBITEMS') },
                { label: 'Cancelar', color: 'gray', onPress: () => setDeleting(false) },
              ]
            : [
                { label: 'Excluir', color: 'red', onPress: () => remove('ONLY_THIS') },
                { label: 'Cancelar', color: 'gray', onPress: () => setDeleting(false) },
              ]
        }
        onClose={() => setDeleting(false)}
      />
    </Screen>
  );
}
