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
import { Screen, Card, TextField, Button } from '../src/components/ui';
import { BankBand, BankLogo, BankWalletModal } from '../src/components/BankWallet';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { MoneyInput } from '../src/components/MoneyInput';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { AccountRepo, CardRepo, type AccountRow } from '../src/repos/accounts';
import { bankByName, BANKS_BY_CODE } from '../src/lib/banks';
import { nowIso } from '../src/lib/dates';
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
  // Banco EMISSOR do cartão (carteira de logos) — separado de quem paga.
  const [bankCode, setBankCode] = React.useState<string | null>(null);
  const [walletOpen, setWalletOpen] = React.useState(false);
  const onSelectBank = (code: string) => {
    setBankCode(code);
    if (code !== '000' && !name.trim()) {
      const bank = BANKS_BY_CODE.get(code);
      if (bank) setName(bank.name);
    }
  };
  // Quem paga a fatura: o vínculo nasce AQUI — o cartão escolhe a conta
  // corrente que paga (correção de Tiago, 2026-12-24). Na conta, só lembrete.
  const [checkingAccounts, setCheckingAccounts] = React.useState<Array<AccountRow & { archived_at: string | null }>>([]);
  const [payerId, setPayerId] = React.useState<string | null>(null);
  const [limitCents, setLimitCents] = React.useState(0);
  const [archived, setArchived] = React.useState(false);
  /** Excluir só sem movimentações; com histórico, resta Arquivar. */
  const [movements, setMovements] = React.useState(true);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
  const [deleteBlockReason, setDeleteBlockReason] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);

  useDataEffect(async (svc) => {
    if (loaded) return;
    const accounts = await new AccountRepo(svc.db).listWithArchived();
    setCheckingAccounts(accounts.filter((a) => a.type === 'CHECKING' && !a.archived_at));
    if (editId) {
      const repo = new CardRepo(svc.db);
      const [row, hasMovements] = await Promise.all([repo.getDetailById(editId), repo.hasMovements(editId)]);
      setMovements(hasMovements);
      if (row) {
        setName(row.name);
        setLast4(row.last_four_digits ?? '');
        setClosingDay(String(row.closing_day));
        setDueDay(String(row.due_day));
        setBankCode(row.bank_code ?? bankByName(row.name)?.code ?? null);
        setLimitCents(row.limit_cents ?? 0);
        setArchived(!!row.archived_at);
        setPayerId(row.linked_account_id);
      } else {
        showToast('Cartão não encontrado', 'err');
        router.back();
      }
    }
    setLoaded(true);
  }, [], 'cartao-novo', 0);

  const save = async () => {
    setSaving(true);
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
          linked_account_id: payerId,
          bank_code: bankCode && bankCode !== '000' ? bankCode : null,
          limit_cents: limitCents > 0 ? limitCents : null,
        });
      } else {
        await new CardRepo(services.db).insert({
          id: genId(),
          name: name.trim(),
          last_four_digits: last4.trim() || null,
          closing_day: closing,
          due_day: due,
          linked_account_id: payerId,
          bank_code: bankCode && bankCode !== '000' ? bankCode : null,
          limit_cents: limitCents > 0 ? limitCents : null,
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

  const doArchive = async () => {
    if (!editId) return;
    try {
      await new CardRepo(services.db).setArchivedAt(editId, archived ? null : nowIso());
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const doDelete = async () => {
    if (!editId) return;
    try {
      const blockers = await new CardRepo(services.db).getDeleteBlockers(editId);
      if (blockers.plans > 0) {
        setDeleteBlockReason(`Este cartão tem ${blockers.plans} parcelamento(s) — apague ou arquive os parcelamentos antes.`);
        return;
      }
      if (blockers.openInvoices > 0) {
        setDeleteBlockReason(`Este cartão tem ${blockers.openInvoices} fatura(s) em aberto — quite-as antes de excluir o cartão.`);
        return;
      }
      await new CardRepo(services.db).deleteById(editId);
      setDeleteConfirmOpen(false);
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
        <Text className="text-sm font-medium text-slate-500">Banco do cartão</Text>
        <BankBand
          code={bankCode}
          title={last4.trim() ? `••${last4.trim()}` : 'Cartão de crédito'}
          subtitle="Banco emissor do cartão"
          onPress={() => setWalletOpen(true)}
        />
        <BankWalletModal visible={walletOpen} selectedCode={bankCode} onSelect={onSelectBank} onClose={() => setWalletOpen(false)} />
        <View className="flex-row gap-2">
          <View className="flex-[1.4]">
            <TextField label="Nome do cartão" value={name} onChangeText={setName} placeholder="Ex.: Nubank" />
          </View>
          <View className="flex-1">
            <TextField label="Últimos 4 dígitos" value={last4} onChangeText={setLast4} placeholder="1234" keyboardType="numeric" />
          </View>
        </View>
        <View className="flex-row gap-2">
          <View className="flex-1">
            <TextField label="Dia do fechamento" value={closingDay} onChangeText={setClosingDay} keyboardType="numeric" />
          </View>
          <View className="flex-1">
            <TextField label="Dia do vencimento" value={dueDay} onChangeText={setDueDay} keyboardType="numeric" />
          </View>
        </View>
        <MoneyInput label={`${ICONS.limite} Limite do cartão (opcional)`} cents={limitCents} onChangeCents={setLimitCents} />
        <Text className="text-sm font-medium text-slate-500">Conta corrente que paga a fatura</Text>
        {checkingAccounts.length > 0 ? checkingAccounts.map((acc) => {
          const selected = payerId === acc.id;
          return (
            <Pressable
              key={acc.id}
              onPress={() => setPayerId(selected ? null : acc.id)}
              accessibilityRole="button"
              accessibilityLabel={`Conta corrente ${acc.name}${selected ? ', paga a fatura deste cartão' : ''}`}
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              className={`flex-row items-center gap-3 rounded-2xl border px-3 py-2.5 ${selected ? 'border-emerald-600 bg-emerald-50/70' : 'border-slate-100 bg-slate-50'}`}
            >
              <BankLogo code={acc.bank_code ?? bankByName(acc.name)?.code ?? null} width={64} />
              <View className="flex-1">
                <Text className="font-semibold text-slate-900">{acc.name}</Text>
                <Text className="text-xs text-slate-500">{selected ? 'Paga a fatura deste cartão' : 'Toque para vincular'}</Text>
              </View>
              {selected ? (
                <View className="bg-[#064E3B] rounded-full w-6 h-6 items-center justify-center">
                  <Text className="text-white text-xs font-bold">✓</Text>
                </View>
              ) : null}
            </Pressable>
          );
        }) : (
          <View className="rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2.5">
            <Text className="text-sm text-slate-500">Nenhuma conta corrente cadastrada.</Text>
          </View>
        )}
        <View className="flex-row gap-2 mt-1">
          <View className="flex-1">
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>
          <View className="flex-1">
            <Button label={editId ? 'Salvar' : 'Criar cartão'} onPress={save} loading={saving} bg="bg-[#064E3B]" />
          </View>
        </View>
      </Card>
      {editId ? (
        <Card className="gap-1 mt-3">
          <Pressable
            onPress={doArchive}
            accessibilityRole="button"
            accessibilityLabel={archived ? 'Desarquivar cartão' : 'Arquivar cartão'}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            className="flex-row items-center gap-2 py-2.5"
          >
            <Text className="text-slate-700 font-semibold">{ICONS.arquivar} {archived ? 'Desarquivar cartão' : 'Arquivar cartão'}</Text>
          </Pressable>
          <View className="h-px bg-slate-100" />
          <Pressable
            onPress={() => { if (!movements) setDeleteConfirmOpen(true); }}
            accessibilityRole="button"
            accessibilityLabel="Excluir cartão"
            style={({ pressed }) => ({ opacity: movements ? 0.45 : pressed ? 0.6 : 1 })}
            className="flex-row items-center justify-between py-2.5"
          >
            <Text className={`font-semibold ${movements ? 'text-slate-400' : 'text-rose-600'}`}>{ICONS.excluir} Excluir cartão</Text>
            {movements ? <Text className="text-xs text-slate-400 text-right">só sem movimentações</Text> : null}
          </Pressable>
        </Card>
      ) : null}
      <ConfirmDialog
        visible={deleteConfirmOpen || deleteBlockReason != null}
        title={deleteBlockReason ? 'Não é possível excluir' : 'Excluir cartão?'}
        message={deleteBlockReason ?? `"${name}" sai definitivamente do app (só é possível sem movimentações).`}
        buttons={[
          ...(deleteBlockReason ? [] : [{ label: 'Excluir cartão', color: 'red' as const, onPress: doDelete }]),
          { label: 'Fechar', color: 'gray' as const, onPress: () => { setDeleteBlockReason(null); setDeleteConfirmOpen(false); } },
        ]}
        onClose={() => { setDeleteBlockReason(null); setDeleteConfirmOpen(false); }}
      />
    </Screen>
  );
}
