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
 *
 * LAYOUT (repaginado aprovado em print 2026-12-29, mesma
 * linguagem e movimentos do Orçamento/Programação): card
 * verde-azulado "Guardado no mês" fixo abaixo do hero — cheio
 * no topo, faixa breve resumida rolando ou com grupo aberto;
 * grupos Mensal/Fechamento recolhidos com bolinha, um aberto
 * por vez, recolhe em 2,5s deslizando tipo cartão. Novo plano
 * pelo ＋ no topo, em telinha à parte.
 * Mês fechado (2027-01-01): mesmo desenho, tudo em cinza e
 * travado — sem ＋, sem Desativar/Ativar/Excluir, só leitura.
 */

import React from 'react';
import { View, Text, Pressable, Modal } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Screen, Card, Button, EmptyState, Segmented, Select, TextField, ProgressBar, CountBadge,
} from '../src/components/ui';
import {
  DinheiroIcon, CardMesMovimento, CardStackCollapse,
} from '../src/components/CardMesMovimento';
import { budgetMonthClosed } from '../src/lib/budgetSummaryView';
import { MoneyInput } from '../src/components/MoneyInput';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { showToast } from '../src/lib/toast';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL } from '../src/lib/money';
import { monthLabel, monthOf, todaySP } from '../src/lib/dates';
import { ICONS } from '../src/theme/icons';
import type {
  SavingsPlanRow, SavingsMode, SavingsMonthOverview,
} from '../src/services/SavingsService';

interface AccOption { id: string; label: string }

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const GROUPS: Array<{ id: SavingsMode; label: string; icon: string }> = [
  { id: 'MONTHLY', label: 'Mensal', icon: '🗓️' },
  { id: 'CLOSING', label: 'Fechamento de mês', icon: '🌙' },
];

export default function PoupancaScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  // Mês por parâmetro quando quem abre passa (mesmo padrão da
  // Programação); sem parâmetro, mês atual — nenhuma fonte nova.
  const { month: monthParam } = useLocalSearchParams<{ month?: string }>();
  const month =
    typeof monthParam === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)
      ? monthParam
      : monthOf(todaySP());

  const closed = budgetMonthClosed(month, monthOf(todaySP()));
  const [formOpen, setFormOpen] = React.useState(false);
  const [mode, setMode] = React.useState<SavingsMode>('MONTHLY');
  const [amount, setAmount] = React.useState(0);
  const [dayText, setDayText] = React.useState('5');
  const [fromId, setFromId] = React.useState<string | null>(null);
  const [toId, setToId] = React.useState<string | null>(null);
  const [accounts, setAccounts] = React.useState<AccOption[]>([]);
  /** v87: só as contas de POUPANÇA podem ser destino do plano. */
  const [savingsAccounts, setSavingsAccounts] = React.useState<AccOption[]>([]);
  const [plans, setPlans] = React.useState<SavingsPlanRow[]>([]);
  const [overview, setOverview] = React.useState<SavingsMonthOverview | null>(null);
  const [deleting, setDeleting] = React.useState<SavingsPlanRow | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Grupo aberto: começa tudo recolhido, um por vez, recolhe
  // sozinho em 2,5s parado (dedo pousado dentro segura).
  const [expandedGroup, setExpandedGroup] = React.useState<string | null>(null);
  const [scrolled, setScrolled] = React.useState(false);
  const expandedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const armExpandedTimer = React.useCallback((group?: string) => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
    expandedTimer.current = setTimeout(
      () => setExpandedGroup((cur) => (group == null || cur === group ? null : cur)),
      2500
    );
  }, []);
  const holdExpandedTimer = React.useCallback(() => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);
  React.useEffect(() => () => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);

  // v94: origem do plano é só CORRENTE — poupança/dinheiro não são origem de
  // transferência programada de poupança (estamos guardando dinheiro, não
  // esvaziando uma caderneta).
  const load = React.useCallback(async (_svc?: unknown, _isCurrent?: unknown, dataVersion?: number) => {
    // v100: as listas moram no carregador central (formOptions).
    // Origem (só CORRENTE) e destino (só POUPANÇA, v87) saem de
    // UMA consulta, em paralelo com os planos e o panorama do
    // mês (a MESMA fonte do card do Fluxo — programado,
    // guardado e estimativa do fechamento, sem conta nova).
    const [{ checking, savings }, plans, overview] = await Promise.all([
      services.form.loadCheckingAndSavingsAccounts(),
      services.savings.listPlans(),
      services.savings.getMonthOverview(month, dataVersion).catch(() => null),
    ]);
    setAccounts(checking);
    setSavingsAccounts(savings);
    setPlans(plans);
    setOverview(overview);
  }, [services, month]);

  useDataEffect(load);

  const resetForm = () => {
    setFormOpen(false);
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

  const renderPlan = (p: SavingsPlanRow) => {
    const view = overview?.plans.find((v) => v.planId === p.id);
    const ativo = p.is_active === 1;
    const guardado = view?.guardadoCents ?? 0;
    const falta = view?.faltaCents ?? 0;
    const pct = guardado + falta > 0 ? Math.round((guardado / (guardado + falta)) * 100) : 0;
    return (
      <View
        key={p.id}
        className="rounded-2xl"
        style={{
          borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: closed ? '#F1F5F9' : '#F8FAFC',
          paddingHorizontal: 14, paddingVertical: 11,
          opacity: ativo ? 1 : 0.65,
        }}
      >
        <View className="flex-row items-center" style={{ gap: 7 }}>
          <Text className={`font-bold flex-1 ${closed ? 'text-slate-600' : 'text-slate-900'}`} style={{ fontSize: 15 }} numberOfLines={1}>
            {p.mode === 'MONTHLY' ? `Mensal · dia ${p.day_of_month ?? '—'}` : '🌙 Fechamento de mês'}
          </Text>
          {p.mode === 'MONTHLY' ? (
            <Text className="font-extrabold tabular-nums" style={{ fontSize: 15, color: closed ? '#475569' : '#0F766E' }}>
              {formatBRL(p.amount_cents ?? 0)}
            </Text>
          ) : null}
          <View
            className="rounded-full"
            style={{
              paddingHorizontal: 8, paddingVertical: 2,
              backgroundColor: closed || !ativo ? '#E2E8F0' : '#D1FAE5',
            }}
          >
            <Text className="font-extrabold" style={{ fontSize: 11, color: closed || !ativo ? '#64748B' : '#065F46' }}>
              {ativo ? '✓ Ativo' : 'Inativo'}
            </Text>
          </View>
        </View>
        <View className="flex-row" style={{ marginTop: 7 }}>
          {p.mode === 'CLOSING' ? (
            <View className="flex-1">
              <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>ESTIMATIVA</Text>
              <Text className="font-extrabold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }} numberOfLines={1}>
                {formatBRL(overview?.closingSuggestion?.amountCents ?? 0)}
              </Text>
            </View>
          ) : (
            <View className="flex-1">
              <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>ORIGEM</Text>
              <Text className="font-extrabold text-slate-700" style={{ fontSize: 13.5 }} numberOfLines={1}>
                {p.source_name ?? '—'}
              </Text>
            </View>
          )}
          <View className="flex-1">
            <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>DESTINO</Text>
            <Text className="font-extrabold text-slate-700" style={{ fontSize: 13.5 }} numberOfLines={1}>
              {p.target_name ?? '—'}
            </Text>
          </View>
        </View>
        {ativo && guardado + falta > 0 ? (
          <ProgressBar pct={pct} kind="meta" grey={closed} leftWord="guardado" className="mt-2" />
        ) : null}
        {!closed ? (
        <View className="flex-row items-center" style={{ gap: 8, marginTop: 10 }}>
          <Pressable
            onPress={() => toggleActive(p)}
            accessibilityRole="button"
            accessibilityLabel={`${ativo ? 'Desativar' : 'Ativar'} plano ${p.mode === 'MONTHLY' ? 'mensal' : 'de fechamento de mês'}`}
            className="rounded-full items-center justify-center"
            style={{ backgroundColor: '#D97706', paddingHorizontal: 18, paddingVertical: 9 }}
          >
            <Text className="font-extrabold text-white" style={{ fontSize: 13 }}>
              {ativo ? 'Desativar' : 'Ativar'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setDeleting(p)}
            accessibilityRole="button"
            accessibilityLabel="Excluir plano de poupança"
            className="rounded-full items-center justify-center"
            style={{
              backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FECDD3',
              paddingHorizontal: 16, paddingVertical: 9,
            }}
          >
            <Text className="font-extrabold" style={{ fontSize: 13, color: '#B91C1C' }}>Excluir</Text>
          </Pressable>
        </View>
        ) : null}
      </View>
    );
  };

  const renderGroup = (g: (typeof GROUPS)[number]) => {
    const groupPlans = plans.filter((p) => p.mode === g.id);
    const expanded = expandedGroup === g.id;
    const views = (overview?.plans ?? []).filter((v) => v.mode === g.id);
    const guardado = views.reduce((a, v) => a + v.guardadoCents, 0);
    const falta = views.reduce((a, v) => a + v.faltaCents, 0);
    const pct = guardado + falta > 0 ? Math.round((guardado / (guardado + falta)) * 100) : 0;
    const subtitle = groupPlans.length === 0
      ? 'Nenhum plano nesta modalidade'
      : g.id === 'MONTHLY'
        ? <>Total{' '}
            <Text className="font-extrabold text-slate-700 tabular-nums">
              {formatBRL(groupPlans.filter((p) => p.is_active === 1).reduce((a, p) => a + (p.amount_cents ?? 0), 0))}
            </Text>
            {falta === 0 && guardado > 0 ? ' · guardado neste mês ✓' : ''}
          </>
        : <>Estimativa{' '}
            <Text className="font-extrabold text-slate-700 tabular-nums">
              {formatBRL(overview?.closingSuggestion?.amountCents ?? 0)}
            </Text>
            {' · você efetiva quando quiser'}
          </>;
    return (
      <Card key={g.id} muted={closed} className="!py-3.5" style={{ overflow: 'hidden' }}>
        <Pressable
          onPress={() => {
            if (expanded) {
              holdExpandedTimer();
              setExpandedGroup(null);
            } else {
              setExpandedGroup(g.id);
              armExpandedTimer(g.id);
            }
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={`${g.label}, ${groupPlans.length} ${groupPlans.length === 1 ? 'plano' : 'planos'}. ${expanded ? 'Recolher' : 'Expandir'}`}
          style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
        >
          <View className="flex-row items-center" style={{ gap: 11 }}>
            <View
              className="items-center justify-center rounded-2xl"
              style={{ width: 48, height: 48, backgroundColor: closed ? '#E2E8F0' : '#CCFBF1' }}
            >
              <Text style={{ fontSize: 24, opacity: closed ? 0.55 : 1 }}>{g.icon}</Text>
              <CountBadge count={groupPlans.length} variant="tile" grey={closed} />
            </View>
            <View className="flex-1">
              <Text className={`font-extrabold ${closed ? 'text-slate-600' : 'text-slate-900'}`} style={{ fontSize: 17 }} numberOfLines={1}>
                {g.label}
              </Text>
              <Text className="text-xs text-slate-500" style={{ marginTop: 3 }} numberOfLines={1}>
                {subtitle}
              </Text>
            </View>
          </View>
          {groupPlans.length > 0 && guardado + falta > 0 ? (
            <ProgressBar pct={pct} kind="meta" grey={closed} leftWord="guardado" className="mt-2" />
          ) : null}
        </Pressable>
        {/* Recolhe tipo cartão: planos entram atrás um do outro
            e a pilha atrás do cabeçalho do grupo. */}
        <CardStackCollapse
          open={expanded}
          fallbackHeights={groupPlans.map(() => 150)}
          onTouchStart={holdExpandedTimer}
          onTouchEnd={() => armExpandedTimer(g.id)}
          items={groupPlans.map(renderPlan)}
        />
      </Card>
    );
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
      <View className="flex-1 min-w-0">
        <Text className="text-2xl font-bold text-white" numberOfLines={1}>Poupança</Text>
        <Text className="text-sm text-white/85 mt-0.5" numberOfLines={1}>{monthLabel(month)}</Text>
      </View>
      {!closed ? (
      <Pressable
        onPress={() => setFormOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Novo plano de poupança"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">＋</Text>
      </Pressable>
      ) : null}
    </View>
  );

  const programado = overview?.programadoCents ?? 0;
  const guardado = overview?.effectedCents ?? 0;
  const pctGuardado = programado > 0 ? Math.round((guardado / programado) * 100) : 0;

  return (
    <Screen
      hero={hero}
      onScroll={(e) => {
        const y = e.nativeEvent.contentOffset.y;
        setScrolled((cur) => (cur ? y > 8 : y > 40));
      }}
      headerArea={plans.length > 0 ? (
        <CardMesMovimento
          bg={closed ? '#475569' : '#0F766E'}
          title="Guardado no mês"
          briefTitle="Guardado"
          icon={<DinheiroIcon />}
          seal={(
            <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: closed ? '#E2E8F0' : '#CCFBF1' }}>
              <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#475569' : '#0F766E' }}>
                {plans.length} {plans.length === 1 ? 'plano' : 'planos'}
              </Text>
            </View>
          )}
          sub={(
            <>
              <Text className="font-extrabold">Programado</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(programado)}</Text>
              {' · '}
              <Text className="font-extrabold">Guardado</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(guardado)}</Text>
            </>
          )}
          pct={pctGuardado}
          leftText={`${pctGuardado}% guardado`}
          rightText={`${Math.max(0, 100 - pctGuardado)}% faltando`}
          footLabel="Falta guardar"
          footLabelExitsBrief
          footValueCents={overview?.remainingCents ?? 0}
          brief={expandedGroup != null || scrolled}
        />
      ) : undefined}
    >
      {/* Mês + selo Aberto/Fechado, uma vez só (padrão Orçamento). */}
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

      {plans.length === 0 ? (
        <EmptyState
          icon="🐷"
          title="Nenhum plano de poupança"
          hint={closed ? undefined : 'Crie um plano mensal ou ative o fechamento de mês pelo ＋ no topo.'}
        />
      ) : (
        GROUPS.map(renderGroup)
      )}

      {/* Novo plano (telinha à parte — mesmos campos de sempre) */}
      <Modal visible={formOpen} transparent animationType="fade" onRequestClose={resetForm}>
        <Pressable className="flex-1 bg-black/40 justify-end" onPress={resetForm}>
          <Pressable className="bg-white rounded-3xl max-h-[85%] p-4 gap-3 mb-[88px]" onPress={() => {}}>
            <Text className="text-lg font-bold text-slate-900">Novo plano de poupança</Text>
            <Segmented<SavingsMode>
              value={mode}
              onChange={setMode}
              activeBg="bg-[#0F766E]"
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
            <Button label="Cancelar" variant="ghost" onPress={resetForm} />
          </Pressable>
        </Pressable>
      </Modal>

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
