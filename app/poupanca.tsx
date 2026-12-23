/**
 * Tela POUPANÇA (v42) — cadastro dos planos de poupança. O usuário liga o
 * módulo em Ajustes; a ação "Poupança" da tela inicial vem para cá.
 *
 * DUAS FORMAS DE CRIAR (pedido do usuário):
 *  · MENSAL — cadastra um valor para o mês e ele SE REPETE todo mês (no dia
 *    escolhido): o app gera a PREVISÃO de transferência origem → destino
 *    (mesma mecânica das contas fixas; ao chegar o dia, efetiva sozinho);
 *  · FECHAMENTO DE MÊS — pega o saldo do dia previsto do FIM do mês: quando
 *    positivo, a diferença vira a ESTIMATIVA de poupança, mostrada ao vivo
 *    no card da Poupança do Fluxo (v89: sem botão de confirmar — o usuário
 *    efetiva quando quiser, com uma transferência manual).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router } from 'expo-router';
import {
  Screen, Card, Button, SectionTitle, EmptyState, Segmented, Select, TextField,
} from '../src/components/ui';
import { MoneyInput } from '../src/components/MoneyInput';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { showToast } from '../lib/toast';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL } from '../src/lib/money';
import { loadCheckingAndSavingsAccounts } from '../src/lib/formOptions';
import { ICONS } from '../src/theme/icons';
import type { SavingsPlanRow, SavingsMode } from '../src/services/SavingsService';

interface AccOption { id: string; label: string }

export default function PoupancaScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);

  const [mode, setMode] = React.useState<SavingsMode>('MONTHLY');
  const [amount, setAmount] = React.useState(0);
  const [dayText, setDayText] = React.useState('5');
  const [fromId, setFromId] = React.useState<string | null>(null);
  const [toId, setToId] = React.useState<string | null>(null);
  const [accounts, setAccounts] = React.useState<AccOption[]>([]);
  /** v87: só as contas de POUPANÇA podem ser destino do plano. */
  const [savingsAccounts, setSavingsAccounts] = React.useState<AccOption[]>([]);
  const [plans, setPlans] = React.useState<SavingsPlanRow[]>([]);
  const [deleting, setDeleting] = React.useState<SavingsPlanRow | null>(null);
  const [busy, setBusy] = React.useState(false);

  // v94: origem do plano é só CORRENTE — poupança/dinheiro não são origem de
  // transferência programada de poupança (estamos guardando dinheiro, não
  // esvaziando uma caderneta).
  const load = React.useCallback(async () => {
    // v100: as listas moram no carregador central (formOptions).
    // Auditoria 2026-12-22: origem (só CORRENTE) e destino (só POUPANÇA,
    // v87) saem de UMA consulta, em paralelo com os planos — antes eram
    // 3 esperas em fila.
    const [{ checking, savings }, plans] = await Promise.all([
      loadCheckingAndSavingsAccounts(services.db),
      services.savings.listPlans(),
    ]);
    setAccounts(checking);
    setSavingsAccounts(savings);
    setPlans(plans);
  }, [services]);

  useDataEffect(load);

  const resetForm = () => {
    setAmount(0);
    setDayText('5');
    setFromId(null);
    setToId(null);
  };

  const save = async () => {
    setBusy(true);
    try {
      if (!fromId || !toId) {
        showToast('Escolha a conta de origem e o destino (conta poupança)', 'err');
        return;
      }
      if (mode === 'MONTHLY') {
        const day = parseInt(dayText, 10);
        // v87 (BUG BAIXO): o dia vinha cru do campo (vazio → NaN ia para o
        // serviço). Agora é validado aqui, com mensagem clara.
        if (!Number.isInteger(day) || day < 1 || day > 31) {
          showToast('Escolha o dia do mês (1 a 31)', 'err');
          return;
        }
        await services.savings.createMonthlyPlan({ amountCents: amount, dayOfMonth: day, fromAccountId: fromId, toAccountId: toId });
      } else {
        await services.savings.createClosingPlan({ fromAccountId: fromId, toAccountId: toId });
        showToast('Fechamento de mês ativado — a estimativa aparece no card da Poupança');
      }
      resetForm();
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (p: SavingsPlanRow) => {
    try {
      await services.savings.setActive(p.id, p.is_active !== 1);
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      await services.savings.removePlan(deleting.id);
      setDeleting(null);
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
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
        <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Poupança</Text>
      </View>
    )}>
      {/* v89: o Card "Fechamento de <mês> — Poupar (transferência no fim do
          mês)" SAIU (mesma remoção do card Poupança do Fluxo, aprovada pelo
          usuário). O fechamento virou ESTIMATIVA ao vivo; o usuário efetiva
          a poupança com uma transferência manual quando quiser. */}

      <SectionTitle>Novo plano</SectionTitle>
      <Card className="gap-3">
        <Segmented<SavingsMode>
          value={mode}
          onChange={setMode}
          activeBg="bg-[#064E3B]"
          options={[
            { value: 'MONTHLY', label: 'Mensal' },
            { value: 'CLOSING', label: 'Fechamento de mês' },
          ]}
        />
        {mode === 'MONTHLY' ? (
          <>
            <MoneyInput label="Valor por mês" cents={amount} onChangeCents={setAmount} />
            <TextField
              label="Dia do mês"
              value={dayText}
              onChangeText={(t) => setDayText(t.replace(/\D/g, '').slice(0, 2))}
              placeholder="5"
              keyboardType="numeric"
            />
          </>
        ) : null}
        <Select
          label="Conta de origem (o dinheiro sai daqui)"
          items={accounts}
          selectedId={fromId}
          onSelect={setFromId}
          emptyLabel="Escolha a origem"
        />
        <Select
          label="Destino (conta poupança)"
          items={savingsAccounts}
          selectedId={toId}
          onSelect={setToId}
          emptyLabel={savingsAccounts.length ? 'Escolha o destino' : 'Nenhuma conta poupança cadastrada'}
        />
        <Button
          label={mode === 'MONTHLY' ? 'Criar poupança mensal' : 'Ativar fechamento de mês'}
          onPress={save}
          loading={busy}
          bg="bg-[#064E3B]"
        />
      </Card>

      <SectionTitle>Meus planos ({plans.length})</SectionTitle>
      {plans.length === 0 ? (
        <EmptyState icon="🐷" title="Nenhum plano" hint="Crie um plano mensal ou ative o fechamento de mês acima." />
      ) : (
        plans.map((p) => (
          <Card key={p.id} className="!py-3">
            <View className="flex-row justify-between items-start gap-2">
              <View className="flex-1">
                <Text className="font-semibold text-slate-900" numberOfLines={1}>
                  {p.mode === 'MONTHLY'
                    ? `Mensal · ${formatBRL(p.amount_cents ?? 0)} dia ${p.day_of_month ?? '—'}`
                    : 'Fechamento de mês'}
                  {p.is_active !== 1 ? '  ·  inativo' : ''}
                </Text>
                <Text className="text-xs text-slate-500" numberOfLines={1}>
                  {p.source_name ?? '—'} → {p.target_name ?? '—'}
                </Text>
              </View>
              <Pressable onPress={() => toggleActive(p)} className="bg-slate-100 rounded-lg px-2.5 py-1.5">
                <Text className="text-xs font-semibold text-slate-600">{p.is_active === 1 ? 'Desativar' : 'Ativar'}</Text>
              </Pressable>
              <Pressable onPress={() => setDeleting(p)} className="bg-rose-50 rounded-lg px-2.5 py-1.5">
                <Text className="text-xs font-semibold text-rose-600">Excluir</Text>
              </Pressable>
            </View>
          </Card>
        ))
      )}
      <ConfirmDialog
        visible={deleting != null}
        title="Excluir plano de poupança?"
        message={
          deleting
            ? 'As parcelas ainda não pagas saem do Fluxo. O que já foi transferido continua no histórico — apague lá, se quiser.'
            : undefined
        }
        buttons={[
          { label: 'Excluir', color: 'red', onPress: remove },
          { label: 'Cancelar', color: 'gray', onPress: () => setDeleting(null) },
        ]}
        onClose={() => setDeleting(null)}
      />
    </Screen>
  );
}
