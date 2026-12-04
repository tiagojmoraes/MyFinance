/**
 * Tela ALTERAR CONTA FIXA (v70 — MELHORIA 2.3) — edição em TELA PRÓPRIA.
 *
 * Na tela Recorrências o formulário de alterar a conta fixa abria EMBASSO da
 * lista (mesmo problema do "＋" das Contas). Agora "Alterar" abre ESTA tela.
 * Regra mantida (v21): a alteração vale da competência atual em diante e pede
 * confirmação antes de salvar.
 * v80: editor COMPLETO da regra — descrição, valor, dia, categoria e
 * frequência (Repetir). A edição de ocorrência no Lançamento ficou só com
 * "só este lançamento" e não toca mais na regra.
 * v81: o destino (conta ou cartão) também muda aqui — vale para as previsões;
 * o lançamento já efetivado do mês corrente fica onde está.
 */

import React from 'react';
import { View, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, TextField, Button, Select, Segmented } from '../src/components/ui';
import { MoneyInput } from '../src/components/MoneyInput';
import { CategorySelect, type CategoryOption } from '../src/components/CategorySelect';
import { RepeatButtons, repeatToStep, repeatFromStep, type Repeat } from './lancamento';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { useDataEffect } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { todaySP, monthOf } from '../src/lib/dates';

export default function RecorrenciaAlterarScreen() {
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);
  const params = useLocalSearchParams<{ id?: string }>();
  const ruleId = params.id ? String(params.id) : null;

  const [description, setDescription] = React.useState('');
  const [cents, setCents] = React.useState(0);
  const [day, setDay] = React.useState('1');
  const [categoryId, setCategoryId] = React.useState<string | null>(null);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [ruleType, setRuleType] = React.useState<'INCOME' | 'EXPENSE'>('EXPENSE');
  const [repeat, setRepeat] = React.useState<Repeat>('MENSAL');
  const [origRepeat, setOrigRepeat] = React.useState<Repeat>('MENSAL');
  const [target, setTarget] = React.useState<'ACCOUNT' | 'CARD'>('ACCOUNT');
  const [accountId, setAccountId] = React.useState<string | null>(null);
  const [cardId, setCardId] = React.useState<string | null>(null);
  const [origAccountId, setOrigAccountId] = React.useState<string | null>(null);
  const [origCardId, setOrigCardId] = React.useState<string | null>(null);
  const [accounts, setAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  const [cards, setCards] = React.useState<Array<{ id: string; label: string }>>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  useDataEffect(async (svc) => {
    if (loaded || !ruleId) return;
    const cats = await svc.db.getAllAsync<CategoryOption>(
      'SELECT id, name, parent_id, icon, direction FROM categories WHERE archived_at IS NULL ORDER BY name'
    );
    setCategories(cats);
    const [accs, cds] = await Promise.all([
      svc.db.getAllAsync<{ id: string; name: string }>("SELECT id, name FROM accounts WHERE archived_at IS NULL AND type = 'CHECKING' ORDER BY name"),
      svc.db.getAllAsync<{ id: string; name: string; last_four_digits: string | null }>(
        'SELECT id, name, last_four_digits FROM cards WHERE archived_at IS NULL ORDER BY name'
      ),
    ]);
    setAccounts(accs.map((a) => ({ id: a.id, label: a.name })));
    setCards(cds.map((c) => ({ id: c.id, label: c.last_four_digits ? `${c.name} ••${c.last_four_digits}` : c.name })));
    const rule = await svc.db.getFirstAsync<{
      description: string; amount_cents: number; day_of_month: number; category_id: string | null;
      step_months: number | null; step_days: number | null; type: 'INCOME' | 'EXPENSE';
      account_id: string | null; card_id: string | null;
    }>('SELECT description, amount_cents, day_of_month, category_id, step_months, step_days, type, account_id, card_id FROM recurrence_rules WHERE id = ?', [ruleId]);
    if (rule) {
      setDescription(rule.description);
      setCents(rule.amount_cents);
      setDay(String(rule.day_of_month));
      setCategoryId(rule.category_id);
      setRuleType(rule.type);
      const rp = repeatFromStep(rule.step_months, rule.step_days);
      setRepeat(rp);
      setOrigRepeat(rp);
      setTarget(rule.card_id ? 'CARD' : 'ACCOUNT');
      setAccountId(rule.account_id);
      setCardId(rule.card_id);
      setOrigAccountId(rule.account_id);
      setOrigCardId(rule.card_id);
    } else {
      showToast('Conta fixa não encontrada', 'err');
      router.back();
    }
    setLoaded(true);
  });

  const saveEdit = async () => {
    if (!ruleId) return;
    setSaving(true);
    try {
      const d = parseInt(day, 10);
      if (!Number.isInteger(d) || d < 1 || d > 31) throw new Error('Dia do mês entre 1 e 31');
      // v81 — destino novo precisa estar escolhido (conta ou cartão).
      const newAccountId = target === 'ACCOUNT' ? accountId : null;
      const newCardId = target === 'CARD' ? cardId : null;
      if (target === 'ACCOUNT' && !accountId) throw new Error('Escolha a conta');
      if (target === 'CARD' && !cardId) throw new Error('Escolha o cartão');
      const destChanged = newAccountId !== origAccountId || newCardId !== origCardId;
      // v17 (bug 2): updateRule SINCRONIZA as ocorrências da competência atual
      // em diante — o Fluxo reflete na hora (bump ao voltar).
      await services.recurrences.updateRule(ruleId, {
        amountCents: cents,
        dayOfMonth: d,
        description: description.trim() || 'Conta fixa',
        categoryId,
        ...(destChanged ? { accountId: newAccountId, cardId: newCardId } : {}),
      });
      // v80: frequência nova (mensal ↔ anual ↔ semanal...) deste mês em diante.
      if (repeat !== origRepeat) {
        await services.recurrences.updateCadence(ruleId, repeatToStep(repeat), monthOf(todaySP()));
      }
      showToast('Conta fixa alterada — vale da competência atual em diante');
      setConfirmOpen(false);
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setSaving(false);
    }
  };

  // v81 — o destino mudou? (para o texto da confirmação)
  const destChanged =
    (target === 'ACCOUNT' ? accountId : null) !== origAccountId ||
    (target === 'CARD' ? cardId : null) !== origCardId;

  return (
    <Screen title="Alterar conta fixa" subtitle="Vale da competência atual em diante">
      <Card className="gap-3">
        <TextField label="Descrição" value={description} onChangeText={setDescription} />
        <MoneyInput label="Novo valor" cents={cents} onChangeCents={setCents} />
        <TextField label="Dia do mês" value={day} onChangeText={setDay} keyboardType="numeric" />
        <CategorySelect
          label="Categoria"
          categories={categories}
          value={categoryId}
          onChange={setCategoryId}
          filter={ruleType === 'INCOME' ? 'CREDIT' : 'DEBIT'}
          allowEmpty
          emptyLabel="— sem categoria —"
        />
        <View className="gap-1.5">
          <Text className="text-sm font-medium text-slate-500">Repetir</Text>
          <RepeatButtons value={repeat} onChange={setRepeat} tone={ruleType === 'INCOME' ? 'emerald' : 'rose'} />
        </View>
        <View className="gap-1.5">
          <Text className="text-sm font-medium text-slate-500">Destino</Text>
          <Segmented<'ACCOUNT' | 'CARD'>
            value={target}
            onChange={setTarget}
            options={[
              { value: 'ACCOUNT', label: 'Conta' },
              { value: 'CARD', label: 'Cartão' },
            ]}
          />
          {target === 'ACCOUNT' ? (
            <Select label="Conta" items={accounts} selectedId={accountId} onSelect={setAccountId} />
          ) : (
            <Select label="Cartão" items={cards} selectedId={cardId} onSelect={setCardId} />
          )}
        </View>
        <Text className="text-xs text-slate-500">
          Lançamentos de meses anteriores NÃO são alterados (histórico preservado). A competência do mês atual e as próximas passam a valer o novo valor. A troca de destino vale para as previsões — o lançamento já efetivado deste mês fica onde está.
        </Text>
        <View className="flex-row gap-2 mt-1">
          <View className="flex-1">
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>
          <View className="flex-1">
            {/* v21 (bug 4): salvar pede confirmação */}
            <Button label="Salvar" onPress={() => setConfirmOpen(true)} loading={saving} />
          </View>
        </View>
      </Card>

      <ConfirmDialog
        visible={confirmOpen}
        title="Confirmar alteração da conta fixa?"
        message={`"${description}" muda da competência atual em diante — valor, dia, categoria e frequência (meses anteriores ficam como estão).${destChanged ? ' A troca de destino vale para as previsões — o lançamento já efetivado deste mês fica onde está.' : ''}`}
        buttons={[
          { label: 'Salvar alteração', color: 'green', onPress: saveEdit },
          { label: 'Cancelar', color: 'red', onPress: () => setConfirmOpen(false) },
        ]}
        onClose={() => setConfirmOpen(false)}
      />
    </Screen>
  );
}
