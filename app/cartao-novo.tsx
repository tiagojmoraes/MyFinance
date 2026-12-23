/**
 * Tela NOVO CARTÃO DE CRÉDITO (v70 — MELHORIA 2.3) — cadastro em TELA PRÓPRIA.
 *
 * O botão "＋" da tela Cartões de Crédito abria o formulário EMBASSO da lista
 * (violava o padrão do app). Agora abre esta tela de cadastramento.
 * v70 (MELHORIA 2.4): campos "Dia do fechamento" e "Dia do vencimento"
 * (sem "(1-31)" — a validação continua garantindo 1 a 31).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, TextField, Select, Button } from '../src/components/ui';
import { MoneyInput } from '../src/components/MoneyInput';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { loadAccounts } from '../src/lib/formOptions';
import { CardRepo } from '../src/repos/accounts';
import { showToast } from '../lib/toast';
import { genId } from '../src/lib/id';
import { ICONS } from '../src/theme/icons';

export default function CartaoNovoScreen() {
  const services = useServices();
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
    const accs = await loadAccounts(svc.db);
    setAccounts(accs);
    if (editId) {
      // v97: o carregar e o salvar moram no CardRepo.
      const row = await new CardRepo(svc.db).getById(editId);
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
  }, [], 'cartao-novo', 0);

  const save = async () => {
    try {
      const closing = parseInt(closingDay, 10);
      const due = parseInt(dueDay, 10);
      if (!name.trim()) throw new Error('Informe o nome do cartão');
      if (!Number.isInteger(closing) || closing < 1 || closing > 31) throw new Error('Dia do fechamento entre 1 e 31');
      if (!Number.isInteger(due) || due < 1 || due > 31) throw new Error('Dia do vencimento entre 1 e 31');
      if (editId) {
        await new CardRepo(services.db).update(editId, {
          name: name.trim(),
          last_four_digits: last4.trim() || null,
          closing_day: closing,
          due_day: due,
          linked_account_id: linkedId,
          limit_cents: limitCents > 0 ? limitCents : null,
        });
      } else {
        await new CardRepo(services.db).insert({
          id: genId(),
          name: name.trim(),
          last_four_digits: last4.trim() || null,
          closing_day: closing,
          due_day: due,
          linked_account_id: linkedId,
          limit_cents: limitCents > 0 ? limitCents : null,
        });
      }
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  return (
    <Screen hero={(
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
        <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>{editId ? 'Alterar cartão' : 'Novo cartão de crédito'}</Text>
      </View>
    )}>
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
        <Select label="Conta de pagamento (opcional)" items={accounts} selectedId={linkedId} onSelect={setLinkedId} allowEmpty />
        <MoneyInput label={`${ICONS.limite} Limite do cartão (opcional)`} cents={limitCents} onChangeCents={setLimitCents} />
        <View className="flex-row gap-2 mt-1">
          <View className="flex-1">
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>
          <View className="flex-1">
            <Button label={editId ? 'Salvar' : 'Criar cartão'} onPress={save} loading={saving} bg="bg-[#064E3B]" />
          </View>
        </View>
      </Card>
    </Screen>
  );
}
