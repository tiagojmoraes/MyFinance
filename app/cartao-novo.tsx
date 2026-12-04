/**
 * Tela NOVO CARTÃO DE CRÉDITO (v70 — MELHORIA 2.3) — cadastro em TELA PRÓPRIA.
 *
 * O botão "＋" da tela Cartões de Crédito abria o formulário EMBASSO da lista
 * (violava o padrão do app). Agora abre esta tela de cadastramento.
 * v70 (MELHORIA 2.4): campos "Dia do fechamento" e "Dia do vencimento"
 * (sem "(1-31)" — a validação continua garantindo 1 a 31).
 */

import React from 'react';
import { View, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, TextField, Select, Button } from '../src/components/ui';
import { MoneyInput } from '../src/components/MoneyInput';
import { useDataEffect } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { genId } from '../src/lib/id';
import { ICONS } from '../src/theme/icons';

export default function CartaoNovoScreen() {
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);
  const params = useLocalSearchParams<{ edit?: string }>();
  const editId = params.edit ? String(params.edit) : null;
  const [name, setName] = React.useState('');
  const [last4, setLast4] = React.useState('');
  const [closingDay, setClosingDay] = React.useState('15');
  const [dueDay, setDueDay] = React.useState('10');
  const [linkedId, setLinkedId] = React.useState<string | null>(null);
  const [limitCents, setLimitCents] = React.useState(0);
  const [accounts, setAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  const [saving, setSaving] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);

  useDataEffect(async (svc) => {
    if (loaded) return;
    const accs = await svc.db.getAllAsync<{ id: string; name: string }>(
      'SELECT id, name FROM accounts WHERE archived_at IS NULL ORDER BY name'
    );
    setAccounts(accs.map((a) => ({ id: a.id, label: a.name })));
    if (editId) {
      const row = await svc.db.getFirstAsync<{
        name: string; last_four_digits: string | null; closing_day: number; due_day: number;
        linked_account_id: string | null; limit_cents: number | null;
      }>('SELECT name, last_four_digits, closing_day, due_day, linked_account_id, limit_cents FROM cards WHERE id = ?', [editId]);
      if (row) {
        setName(row.name);
        setLast4(row.last_four_digits ?? '');
        setClosingDay(String(row.closing_day));
        setDueDay(String(row.due_day));
        setLinkedId(row.linked_account_id);
        setLimitCents(row.limit_cents ?? 0);
      } else {
        showToast('Cartão não encontrado', 'err');
        router.back();
      }
    }
    setLoaded(true);
  });

  const save = async () => {
    try {
      const closing = parseInt(closingDay, 10);
      const due = parseInt(dueDay, 10);
      if (!name.trim()) throw new Error('Informe o nome do cartão');
      if (!Number.isInteger(closing) || closing < 1 || closing > 31) throw new Error('Dia do fechamento entre 1 e 31');
      if (!Number.isInteger(due) || due < 1 || due > 31) throw new Error('Dia do vencimento entre 1 e 31');
      if (editId) {
        await services.db.runAsync(
          'UPDATE cards SET name = ?, last_four_digits = ?, closing_day = ?, due_day = ?, linked_account_id = ?, limit_cents = ? WHERE id = ?',
          [name.trim(), last4.trim() || null, closing, due, linkedId, limitCents > 0 ? limitCents : null, editId]
        );
      } else {
        await services.db.runAsync(
          'INSERT INTO cards (id, name, last_four_digits, closing_day, due_day, linked_account_id, limit_cents, archived_at) VALUES (?,?,?,?,?,?,?,NULL)',
          [genId(), name.trim(), last4.trim() || null, closing, due, linkedId, limitCents > 0 ? limitCents : null]
        );
      }
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  return (
    <Screen title={editId ? 'Alterar cartão' : 'Novo cartão de crédito'} subtitle={editId ? undefined : 'Fechamento, vencimento e conta de pagamento'}>
      <Card className="gap-3">
        <TextField label="Nome" value={name} onChangeText={setName} placeholder="Ex.: Nubank" />
        <TextField label="Últimos 4 dígitos (opcional)" value={last4} onChangeText={setLast4} placeholder="1234" keyboardType="numeric" />
        <View className="flex-row gap-2">
          <View className="flex-1">
            <TextField label="Dia do fechamento" value={closingDay} onChangeText={setClosingDay} keyboardType="numeric" />
          </View>
          <View className="flex-1">
            <TextField label="Dia do vencimento" value={dueDay} onChangeText={setDueDay} keyboardType="numeric" />
          </View>
        </View>
        <Text className="text-xs text-slate-400 leading-4 -mt-1">
          Fechamento = dia em que as compras saem da fatura; vencimento = dia de pagar. Os dois vão de 1 a 31.
        </Text>
        <Select label="Conta de pagamento (opcional)" items={accounts} selectedId={linkedId} onSelect={setLinkedId} allowEmpty />
        <MoneyInput label={`${ICONS.limite} Limite do cartão (opcional)`} cents={limitCents} onChangeCents={setLimitCents} />
        <View className="flex-row gap-2 mt-1">
          <View className="flex-1">
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>
          <View className="flex-1">
            <Button label={editId ? 'Salvar' : 'Criar cartão'} onPress={save} loading={saving} />
          </View>
        </View>
      </Card>
      <Text className="text-xs text-slate-400 text-center px-6">
        {ICONS.cartoes} {editId ? 'O arquivamento fica no detalhe do cartão.' : 'Depois de criar, o arquivamento fica no detalhe do cartão (toque no cartão na lista).'}
      </Text>
    </Screen>
  );
}
