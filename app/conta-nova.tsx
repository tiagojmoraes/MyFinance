/**
 * Tela NOVA CONTA (v70 — MELHORIA 2.3) — cadastro em TELA PRÓPRIA.
 *
 * O botão "＋" da tela Contas abria o formulário EMBASSO da lista (violava o
 * padrão do app). Agora abre esta tela de cadastramento de verdade. A MESMA
 * tela serve para ALTERAR (/conta-nova?edit=ID) — o formulário de edição que
 * ficava inline na lista também saiu daí.
 *
 * Campos: Nome*, Tipo (corrente/poupança/dinheiro), Saldo inicial (MoneyInput
 * pt-BR) e Data âncora (v20 — o valor vale NO INÍCIO do dia escolhido).
 * v179: Meta (R$) opcional, só quando o tipo é Poupança.
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, TextField, Select, Button, DateField } from '../src/components/ui';
import { MoneyInput } from '../src/components/MoneyInput';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { genId } from '../src/lib/id';
import { todaySP, ymdToBr } from '../src/lib/dates';
import { formatBRL } from '../src/lib/money';
import { BANKS_BY_CODE, bankByName } from '../src/lib/banks';
import { AccountRepo } from '../src/repos/accounts';
import { ICONS } from '../src/theme/icons';

export default function ContaNovaScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const params = useLocalSearchParams<{ edit?: string }>();
  const editId = params.edit ? String(params.edit) : null;

  const [name, setName] = React.useState('');
  // v87: banco escolhido no catálogo (BANK_CATALOG) — só sugere o nome;
  // a tabela accounts não tem coluna de banco, então nada é persistido.
  const [bankCode, setBankCode] = React.useState<string | null>(null);
  const onSelectBank = (code: string | null) => {
    setBankCode(code);
    if (code && code !== '000') {
      const bank = BANKS_BY_CODE.get(code);
      if (bank && !name.trim()) setName(bank.name);
    }
  };
  const [type, setType] = React.useState<string | null>('CHECKING');
  const [initialCents, setInitialCents] = React.useState(0);
  // v179: meta da poupança (opcional) — só aparece quando o tipo é Poupança.
  const [targetCents, setTargetCents] = React.useState(0);
  // v20: data âncora do saldo inicial — nova conta nasce com HOJE
  const [initialDate, setInitialDate] = React.useState<string>(todaySP());
  const [saving, setSaving] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);

  // Sem edição não há nada para carregar: fn undefined = nada entra
  // na fila de cargas (useDataEffect pula fn ausente).
  useDataEffect(editId ? async (svc) => {
    if (loaded) return;
    if (editId) {
      // v96: o carregar e o salvar moram no AccountRepo.
      const acc = await new AccountRepo(svc.db).getById(editId);
      if (acc) {
        setName(acc.name);
        setBankCode(bankByName(acc.name)?.code ?? null);
        setType(acc.type);
        setInitialCents(acc.initial_balance_cents);
        setInitialDate(acc.initial_balance_date ?? '');
        // v179: a meta carrega na edição (o saldo inicial, não — é âncora).
        setTargetCents(acc.target_cents ?? 0);
      } else {
        showToast('Conta não encontrada', 'err');
        router.back();
      }
    }
    setLoaded(true);
  } : undefined, [], 'conta-nova', 0);

  const save = async () => {
    if (!name.trim()) {
      showToast('Informe o nome da conta', 'err');
      return;
    }
    if (!type) {
      showToast('Selecione o tipo', 'err');
      return;
    }
    // v94: conta POUPANÇA jamais soma no saldo do Fluxo (é destino de
    // transferência, não parte do escopo). Forçamos include=0 em criar/editar
    // para alinhar com a regra (a migração 58 já normaliza bancos antigos).
    const includeFlag = type === 'SAVINGS' ? 0 : 1;
    // v179: a meta só vale para poupança; em branco/zero = sem meta.
    const target = type === 'SAVINGS' && targetCents > 0 ? targetCents : null;
    setSaving(true);
    try {
      const repo = new AccountRepo(services.db);
      if (editId) {
        await repo.update(editId, {
          name: name.trim(),
          type: type as 'CHECKING' | 'SAVINGS' | 'CASH',
          initial_balance_cents: initialCents,
          initial_balance_date: initialDate || null,
          include_in_general_balance: includeFlag,
          target_cents: target,
        });
      } else {
        await repo.insert({
          id: genId(),
          name: name.trim(),
          type: type as 'CHECKING' | 'SAVINGS' | 'CASH',
          initial_balance_cents: initialCents,
          initial_balance_date: initialDate || null,
          include_in_general_balance: includeFlag,
          target_cents: target,
        });
      }
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setSaving(false);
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
        <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>{editId ? 'Alterar conta' : 'Nova conta'}</Text>
      </View>
    )}>
      <Card className="gap-3">
        <TextField label="Nome" value={name} onChangeText={setName} placeholder="Ex.: Banco Principal" />
        <Select
          label="Banco (opcional)"
          items={[...BANKS_BY_CODE.values()].map((b) => ({ id: b.code, label: b.name }))}
          selectedId={bankCode}
          onSelect={onSelectBank}
          allowEmpty
          emptyLabel="Selecione o banco"
        />
        <Select
          label="Tipo"
          items={[
            { id: 'CHECKING', label: 'Conta corrente' },
            { id: 'SAVINGS', label: 'Poupança' },
            { id: 'CASH', label: 'Dinheiro' },
          ]}
          selectedId={type}
          onSelect={(v) => setType(v)}
        />
        {type === 'SAVINGS' ? (
          <MoneyInput label="Meta (R$)" cents={targetCents} onChangeCents={setTargetCents} />
        ) : null}
        {editId ? (
          <>
            <Text className="text-sm font-medium text-slate-500">Saldo inicial</Text>
            <Text className="text-sm font-semibold text-slate-900">{formatBRL(initialCents)}</Text>
            <Text className="text-sm font-medium text-slate-500">Data do saldo inicial</Text>
            <Text className="text-sm font-semibold text-slate-900">{initialDate ? ymdToBr(initialDate) : 'Desde sempre'}</Text>
          </>
        ) : (
          <>
            <MoneyInput label="Saldo inicial" cents={initialCents} onChangeCents={setInitialCents} />
            <DateField label="Data do saldo inicial" value={initialDate} onChange={setInitialDate} />
          </>
        )}
        <View className="flex-row gap-2 mt-1">
          <View className="flex-1">
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>
          <View className="flex-1">
            <Button label={editId ? 'Salvar' : 'Criar conta'} onPress={save} loading={saving} bg="bg-[#064E3B]" />
          </View>
        </View>
      </Card>
    </Screen>
  );
}
