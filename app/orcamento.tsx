/**
 * Tela ORÇAMENTOS (v42) — cadastro do controle mensal de despesas por
 * categoria (item ▸ subitem). O usuário liga o módulo em Ajustes; a ação
 * "Orçamento" da tela inicial vem para cá.
 *
 * Regras (confirmadas com o usuário):
 *  · um orçamento por categoria, com vigência: alterar vale do mês visto
 *    para frente e não reescreve os meses anteriores;
 *  · "gastou" = tudo da categoria no mês (à vista em conta + contas fixas +
 *    parcelas + fatura de cartão) — cálculo no BudgetService;
 *  · abaixo do cadastro, o resumo do mês vigente com a BARRINHA de conclusão
 *    (orçado · gasto · falta) — o mesmo card aparece no Fluxo.
 *  · v67 (BUG 4) — ITEM ▸ SUBITEM: o orçamento do item pode ser COMPOSTO pelos
 *    subitens (pai R$ 100 = 60 + 40): cada subitem salva/edita/exclui o dele e
 *    o item mostra a soma; ao EXCLUIR o item com subitens orçados, o app
 *    PERGUNTA o destino: só o item (subitens ficam independentes) ou item +
 *    subitens juntos. Lançamentos nunca são afetados.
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
import { todaySP, monthOf, monthLabel } from '../src/lib/dates';
import type { BudgetRow, BudgetMonthSummary } from '../src/services/BudgetService';

export default function OrcamentoScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);

  /** v120: categorias completas — o seletor em dois passos (categoria,
   *  depois subcategoria) usa a mesma lista do lançamento. */
  const [catRows, setCatRows] = React.useState<CategoryOption[]>([]);
  const [catId, setCatId] = React.useState<string | null>(null);
  const [amount, setAmount] = React.useState(0);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [list, setList] = React.useState<BudgetRow[]>([]);
  const [summary, setSummary] = React.useState<BudgetMonthSummary | null>(null);
  const [deleting, setDeleting] = React.useState<BudgetRow | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [showForm, setShowForm] = React.useState(false);
  /** v137 (57): ref da rolagem — "Alterar" rola até o formulário no topo. */
  const scrollRef = React.useRef<ScrollViewInstance | null>(null);
  /** v137 (61): campo com erro de validação ('category' | 'amount'). */
  const [fieldError, setFieldError] = React.useState<'category' | 'amount' | null>(null);
  /** v137 (60): orçamento em edição — Desativar/Excluir ficam no formulário. */
  const editingBudget = editingId ? list.find((b) => b.id === editingId) ?? null : null;

  // Mês visto no Fluxo é a fonte única desta tela: título "como está",
  // resumo e detalhe usam o MESMO mês do card que abriu a tela. Antes lia
  // sempre o mês de hoje — vendo jan/2027 no Fluxo, a tela mostrava
  // dez/2026 já preenchido, como se janeiro viesse gasto de dezembro.
  // Sem parâmetro (ou inválido), cai no mês de hoje. Lista, resumo,
  // detalhe e qualquer alteração seguem o mês visto: salvar aqui grava
  // vigência deste mês para frente, sem tocar os anteriores.
  const { month: fluxoMonthParam } = useLocalSearchParams<{ month?: string }>();
  const month =
    typeof fluxoMonthParam === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(fluxoMonthParam)
      ? fluxoMonthParam
      : monthOf(todaySP());

  /** v120 — categoria pai da escolhida (ou ela mesma, se já for pai). */
  const catPaiId = catId ? (catRows.find((c) => c.id === catId)?.parent_id ?? catId) : null;
  /** v120 — subcategorias do pai escolhido (só despesa). */
  const subcats = catPaiId
    ? catRows.filter((c) => c.parent_id === catPaiId && categoryMatchesFilter(c, 'DEBIT'))
    : [];
  /** v120 — categorias pai de despesa (para a mensagem de lista vazia). */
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
  }, [services, month]);

  useDataEffect(load);

  const startEdit = (b: BudgetRow) => {
    setEditingId(b.id);
    setCatId(b.category_id);
    setAmount(b.amount_cents);
    setFieldError(null);
    setShowForm(true);
    // v137 (57): o formulário fica no topo — rola até ele ficar visível.
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const resetForm = () => {
    setShowForm(false);
    setEditingId(null);
    setCatId(null);
    setAmount(0);
    setFieldError(null);
  };

  const save = async () => {
    // v137 (61): erro marcado NO campo, em vez de só um toast que some.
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
      bump(); // recarrega pelo useDataEffect, sem load dobrado
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (b: BudgetRow) => {
    try {
      await services.budgets.setActive(b.id, b.is_active !== 1, month);
      bump(); // recarrega pelo useDataEffect, sem load dobrado
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      // v67 (BUG 4): padrão seguro — exclui SÓ o item; subitens ficam independentes.
      await services.budgets.removeWithStrategy(deleting.id, 'ONLY_THIS', month);
      if (deleting.id === editingId) resetForm();
      setDeleting(null);
      bump(); // recarrega pelo useDataEffect, sem load dobrado
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v67 (BUG 4): excluir o item JUNTO com os orçamentos dos subitens. */
  const removeWithSubitems = async () => {
    if (!deleting) return;
    try {
      await services.budgets.removeWithStrategy(deleting.id, 'WITH_SUBITEMS', month);
      if (deleting.id === editingId) resetForm();
      setDeleting(null);
      bump(); // recarrega pelo useDataEffect, sem load dobrado
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v67 (BUG 4): o orçamento excluído tem SUBITENS orçados? (define o diálogo) */
  const budgetHasSubBudgets = (b: BudgetRow): boolean => {
    const subCatIds = new Set(catRows.filter((c) => c.parent_id === b.category_id).map((c) => c.id));
    if (subCatIds.size === 0) return false;
    return list.some((o) => o.is_active === 1 && subCatIds.has(o.category_id));
  };

  /** v67 (BUG 4): quantos subitens orçados ativos o item tem (texto do diálogo). */
  const subBudgetCount = (b: BudgetRow): number => {
    const subCatIds = new Set(catRows.filter((c) => c.parent_id === b.category_id).map((c) => c.id));
    return list.filter((o) => o.is_active === 1 && subCatIds.has(o.category_id)).length;
  };

  // Hero verde-escuro do esboço aprovado (mesmo padrão das outras telas).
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
        {/* v137 (60): Desativar/Excluir saíram da linha da lista — ficam aqui, na edição. */}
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

      {/* v137 (58): UMA lista só — o resumo do mês ("como está") e "Meus
          orçamentos" eram a mesma lista duas vezes; agora cada card traz a
          barrinha + o botão Alterar. Orçamentos inativos não têm barrinha. */}
      <SectionTitle>{monthLabel(month)} — como está</SectionTitle>
      {list.length === 0 ? (
        <EmptyState icon="📊" title="Nenhum orçamento" />
      ) : (
        <>
          {summary && summary.items.length > 0 ? (
            <Card>
              <Text className="font-semibold text-slate-900">Total dos orçamentos</Text>
              {/* v142: "ainda dá para gastar" na linha de baixo — na mesma linha
                  do título o texto estourava para fora da tela. */}
              <Text className={`font-bold mt-0.5 ${summary.remainingCents < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                {/* v137 (59): "falta R$ X" vira "ainda dá para gastar R$ X" */}
                {summary.remainingCents < 0
                  ? `estourou ${formatBRL(-summary.remainingCents)}`
                  : `ainda dá para gastar ${formatBRL(summary.remainingCents)}`}
              </Text>
              <Text className="text-xs text-slate-500 mt-0.5">
                Orçado {formatBRL(summary.budgetedCents)} · gasto {formatBRL(summary.spentCents)}
              </Text>
              {/* v137 (59): legendinha das cores da barrinha de progresso */}
              <View className="flex-row flex-wrap gap-x-3 gap-y-1 mt-2">
                <View className="flex-row items-center gap-1">
                  <View className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  <Text className="text-xs text-slate-500">até 75%</Text>
                </View>
                <View className="flex-row items-center gap-1">
                  <View className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  <Text className="text-xs text-slate-500">75–100%</Text>
                </View>
                <View className="flex-row items-center gap-1">
                  <View className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  <Text className="text-xs text-slate-500">estourou</Text>
                </View>
              </View>
            </Card>
          ) : null}
          {list.map((b) => {
            const it = summary?.items.find((s) => s.budgetId === b.id);
            return (
              <Card key={b.id} className={`!py-3 ${it?.partOfParent ? 'ml-4 border-dashed' : ''}`}>
                <View className="flex-row justify-between items-center gap-2">
                  <View className="flex-1">
                    <Text className="font-semibold text-slate-900" numberOfLines={1}>
                      {it ? (
                        <>
                          {/* v67 (BUG 4): subitem recua (parte do item); item composto mostra a soma */}
                          {it.partOfParent ? '↳ ' : ''}{it.label}
                          {it.composedFromSubs ? ' (soma dos subitens)' : ''}
                        </>
                      ) : (
                        <>{b.parent_name ? `${b.parent_name} ▸ ${b.category_name}` : b.category_name}</>
                      )}
                      {b.is_active !== 1 ? '  ·  inativo' : ''}
                    </Text>
                    <Text className="text-xs text-slate-500">{formatBRL(b.amount_cents)} por mês</Text>
                  </View>
                  {/* v137 (60): só "Alterar" na linha, com 44 px de altura mínima;
                      Desativar/Excluir ficam dentro da edição. */}
                  <Pressable
                    onPress={() => startEdit(b)}
                    className="bg-sky-50 rounded-lg px-3 min-h-[44px] items-center justify-center"
                  >
                    <Text className="text-xs font-semibold text-sky-700">Alterar</Text>
                  </Pressable>
                </View>
                {it ? (
                  <>
                    <ProgressBar pct={it.pct} className="mt-1.5" />
                    <Text className="text-xs text-slate-500 mt-1">
                      Orçado {formatBRL(it.amountCents)} · gasto {formatBRL(it.spentCents)} ({it.pct}%)
                      {it.partOfParent ? ' · compõe o item' : ''}
                    </Text>
                    {/* v137 (59): o que resta aparece UMA vez por card */}
                    <Text className={`text-xs font-semibold mt-0.5 ${it.remainingCents < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                      {it.remainingCents < 0
                        ? `estourou ${formatBRL(-it.remainingCents)}`
                        : `ainda dá para gastar ${formatBRL(it.remainingCents)}`}
                    </Text>
                    <Pressable onPress={() => router.push({ pathname: '/orcamento-detalhe', params: { categoryId: b.category_id, month, title: it.label } })} className="mt-1">
                      <Text className="text-xs font-semibold text-emerald-800">▸ lista completa dos itens</Text>
                    </Pressable>
                    {b.category_name !== 'Restante' ? it.subBreakdown?.map((sub) => (
                      <Text key={sub.categoryId} className="text-xs text-slate-500 mt-0.5 ml-3">
                        {sub.name}: {formatBRL(sub.spentCents)}
                        {sub.budgetCents ? ` de ${formatBRL(sub.budgetCents)}` : ''}
                      </Text>
                    )) : null}
                  </>
                ) : null}
              </Card>
            );
          })}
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
                // v137 (62): UMA ação vermelha só ("Excluir" — só o item, o padrão
                // seguro); a opção dos subitens e o Cancelar são neutros.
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
