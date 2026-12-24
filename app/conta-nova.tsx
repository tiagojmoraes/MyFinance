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
import { Screen, Card, TextField, Button, DateField, ToggleRow } from '../src/components/ui';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { BankBand, BankLogo, BankWalletModal } from '../src/components/BankWallet';
import { MoneyInput } from '../src/components/MoneyInput';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { genId } from '../src/lib/id';
import { todaySP, ymdToBr, addDays, nowIso } from '../src/lib/dates';
import { formatBRL } from '../src/lib/money';
import { BANKS_BY_CODE, bankByName } from '../src/lib/banks';
import { AccountRepo, CardRepo, type CardRow } from '../src/repos/accounts';
import { ICONS } from '../src/theme/icons';

export default function ContaNovaScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const params = useLocalSearchParams<{ edit?: string }>();
  const editId = params.edit ? String(params.edit) : null;

  const [name, setName] = React.useState('');
  // Carteira de bancos (2026-12-24): o banco da conta persiste em
  // accounts.bank_code e aparece com o logo original na faixa.
  const [bankCode, setBankCode] = React.useState<string | null>(null);
  const [walletOpen, setWalletOpen] = React.useState(false);
  // Vínculo da fatura nasce AQUI (conta corrente): cartões que esta conta
  // paga — grava cards.linked_account_id ao salvar.
  const [cards, setCards] = React.useState<CardRow[]>([]);
  const [payCardIds, setPayCardIds] = React.useState<Set<string>>(new Set());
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
  // Ciclo de vida mora no alterar (lista compacta, 2026-12-24): saldo
  // geral, arquivar e excluir — excluir só sem movimentações/saldo/vínculo.
  const [include, setInclude] = React.useState(true);
  const [archived, setArchived] = React.useState(false);
  const [canDelete, setCanDelete] = React.useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);

  // Sem edição não há nada para carregar: fn undefined = nada entra
  // na fila de cargas (useDataEffect pula fn ausente).
  useDataEffect(async (svc) => {
    if (loaded) return;
    const allCards = await new CardRepo(svc.db).listWithArchived();
    const activeCards = allCards.filter((c) => !c.archived_at);
    setCards(activeCards);
    if (editId) {
      setPayCardIds(new Set(activeCards.filter((c) => c.linked_account_id === editId).map((c) => c.id)));
      // v96: o carregar e o salvar moram no AccountRepo.
      const repo = new AccountRepo(svc.db);
      const acc = await repo.getById(editId);
      if (acc) {
        setInclude(acc.include_in_general_balance === 1);
        setArchived(!!(acc as { archived_at?: string | null }).archived_at);
        const stats = await repo.getScreenStats([editId], addDays(todaySP(), 1));
        const st = stats.get(editId) ?? { moves: 0, linkedCard: 0, credits: 0, debits: 0 };
        const anchored = !acc.initial_balance_date || todaySP() >= acc.initial_balance_date;
        const balance = anchored ? acc.initial_balance_cents + st.credits - st.debits : 0;
        setCanDelete(st.moves === 0 && acc.initial_balance_cents === 0 && balance === 0 && st.linkedCard === 0);
        setName(acc.name);
        setBankCode(acc.bank_code ?? bankByName(acc.name)?.code ?? null);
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
  }, [], 'conta-nova', 0);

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
    const includeFlag = type === 'SAVINGS' ? 0 : include ? 1 : 0;
    // v179: a meta só vale para poupança; em branco/zero = sem meta.
    const target = type === 'SAVINGS' && targetCents > 0 ? targetCents : null;
    const bank = bankCode && bankCode !== '000' ? bankCode : null;
    setSaving(true);
    try {
      const newId = genId();
      const accountId = editId ?? newId;
      const repo = new AccountRepo(services.db);
      if (editId) {
        await repo.update(editId, {
          name: name.trim(),
          type: type as 'CHECKING' | 'SAVINGS' | 'CASH',
          initial_balance_cents: initialCents,
          initial_balance_date: initialDate || null,
          include_in_general_balance: includeFlag,
          target_cents: target,
          bank_code: bank,
        });
      } else {
        await repo.insert({
          id: newId,
          name: name.trim(),
          type: type as 'CHECKING' | 'SAVINGS' | 'CASH',
          initial_balance_cents: initialCents,
          initial_balance_date: initialDate || null,
          include_in_general_balance: includeFlag,
          target_cents: target,
          bank_code: bank,
        });
      }
      // O vínculo da fatura mora na conta corrente: liga/desliga os cartões
      // marcados aqui (poupança/dinheiro não pagam fatura).
      if (type === 'CHECKING') {
        const cardRepo = new CardRepo(services.db);
        for (const card of cards) {
          const shouldPay = payCardIds.has(card.id);
          const paysNow = card.linked_account_id === accountId;
          if (shouldPay && !paysNow) await cardRepo.update(card.id, { linked_account_id: accountId });
          else if (!shouldPay && paysNow) await cardRepo.update(card.id, { linked_account_id: null });
        }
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
      await new AccountRepo(services.db).setArchivedAt(editId, archived ? null : nowIso());
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const doDelete = async () => {
    if (!editId) return;
    try {
      await new AccountRepo(services.db).deleteById(editId);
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
        <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>{editId ? 'Alterar conta' : 'Nova conta'}</Text>
      </View>
    )}>
      <Card className="gap-3">
        <Text className="text-sm font-medium text-slate-500">{type === 'SAVINGS' ? 'Banco da poupança' : 'Banco da conta'}</Text>
        <BankBand
          code={bankCode}
          title={type === 'SAVINGS' ? 'Poupança' : type === 'CASH' ? 'Dinheiro' : 'Conta corrente'}
          subtitle={type === 'SAVINGS' || !include ? 'Fora do saldo geral' : 'Entra no saldo geral'}
          onPress={() => setWalletOpen(true)}
        />
        <BankWalletModal visible={walletOpen} selectedCode={bankCode} onSelect={onSelectBank} onClose={() => setWalletOpen(false)} />
        <TextField label="Nome" value={name} onChangeText={setName} placeholder="Ex.: Banco Principal" />
        <Text className="text-sm font-medium text-slate-500">Tipo</Text>
        <View className="flex-row gap-2">
          {([
            { id: 'CHECKING', label: 'Conta corrente' },
            { id: 'SAVINGS', label: 'Poupança' },
            { id: 'CASH', label: 'Dinheiro' },
          ] as const).map((opt) => (
            <Pressable
              key={opt.id}
              onPress={() => setType(opt.id)}
              accessibilityRole="button"
              accessibilityLabel={opt.label}
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              className={`flex-1 rounded-xl border px-2 py-2.5 items-center justify-center min-h-[48px] ${type === opt.id ? 'bg-[#064E3B] border-[#064E3B]' : 'bg-white border-slate-200'}`}
            >
              <Text className={`text-sm font-semibold text-center ${type === opt.id ? 'text-white' : 'text-slate-500'}`}>{opt.label}</Text>
            </Pressable>
          ))}
        </View>
        {type !== 'SAVINGS' ? (
          <ToggleRow
            label="Aparece no saldo do Fluxo"
            description={include ? 'Esta conta soma no saldo geral da tela Início.' : 'Esta conta NÃO soma no saldo geral.'}
            value={include}
            onChange={setInclude}
          />
        ) : null}
        {type === 'CHECKING' && cards.length > 0 ? (
          <View className="rounded-2xl border border-emerald-100 bg-emerald-50/60 px-3 py-2 gap-1">
            <Text className="text-sm font-medium text-slate-500">Fatura de cartão</Text>
            <ToggleRow
              label="Esta conta paga a fatura"
              description="É aqui que o vínculo nasce"
              value={payCardIds.size > 0}
              onChange={(v) => setPayCardIds(v ? new Set(cards.map((c) => c.id)) : new Set())}
            />
            {cards.map((card) => {
              const linked = payCardIds.has(card.id);
              return (
                <Pressable
                  key={card.id}
                  onPress={() => setPayCardIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(card.id)) next.delete(card.id); else next.add(card.id);
                    return next;
                  })}
                  accessibilityRole="button"
                  accessibilityLabel={`Cartão ${card.name}${card.last_four_digits ? ` final ${card.last_four_digits}` : ''} ${linked ? 'vinculado' : 'não vinculado'}`}
                  style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                  className="flex-row items-center gap-3 bg-white rounded-xl border border-slate-100 px-3 py-2"
                >
                  <BankLogo code={card.bank_code ?? bankByName(card.name)?.code ?? null} width={64} />
                  <View className="flex-1">
                    <Text className="font-semibold text-slate-900">{card.last_four_digits ? `••${card.last_four_digits}` : card.name}</Text>
                    <Text className="text-xs text-slate-500">{linked ? 'Cartão vinculado' : 'Toque para vincular'}</Text>
                  </View>
                  {linked ? (
                    <View className="bg-[#064E3B] rounded-full w-6 h-6 items-center justify-center">
                      <Text className="text-white text-xs font-bold">✓</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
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
      {editId ? (
        <Card className="gap-1 mt-3">
          <Pressable
            onPress={doArchive}
            accessibilityRole="button"
            accessibilityLabel={archived ? 'Desarquivar conta' : 'Arquivar conta'}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            className="flex-row items-center gap-2 py-2.5"
          >
            <Text className="text-slate-700 font-semibold">{ICONS.arquivar} {archived ? 'Desarquivar conta' : 'Arquivar conta'}</Text>
          </Pressable>
          <View className="h-px bg-slate-100" />
          <Pressable
            onPress={() => { if (canDelete) setDeleteConfirmOpen(true); }}
            accessibilityRole="button"
            accessibilityLabel="Excluir conta"
            style={({ pressed }) => ({ opacity: !canDelete ? 0.45 : pressed ? 0.6 : 1 })}
            className="flex-row items-center justify-between py-2.5"
          >
            <Text className={`font-semibold ${canDelete ? 'text-rose-600' : 'text-slate-400'}`}>{ICONS.excluir} Excluir conta</Text>
            {!canDelete ? <Text className="text-xs text-slate-400 text-right">só sem movimentações</Text> : null}
          </Pressable>
        </Card>
      ) : null}
      <ConfirmDialog
        visible={deleteConfirmOpen}
        title="Excluir conta?"
        message={`"${name}" sai definitivamente do app (só é possível com conta sem movimentações e saldo zerado).`}
        buttons={[
          { label: 'Excluir conta', color: 'red', onPress: doDelete },
          { label: 'Cancelar', color: 'gray', onPress: () => setDeleteConfirmOpen(false) },
        ]}
        onClose={() => setDeleteConfirmOpen(false)}
      />
    </Screen>
  );
}
