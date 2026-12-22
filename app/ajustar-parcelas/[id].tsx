/**
 * Tela AJUSTE DE PARCELAS — gerenciar um parcelamento já em execução.
 *
 * O "Ajustar" de um lançamento PARCELADO (no Fluxo, na fatura ou dentro do
 * consolidado) abre ESTA tela. Ela tem duas partes, e só as parcelas EM
 * ABERTO mudam — as pagas nunca são tocadas:
 *   · Decisão de direção no topo (só despesa): dois nortes empilhados —
 *     "Diminuir parcelas" (verde, bom) e "Aumentar parcelas" (vermelho,
 *     ruim). "Diminuir" mostra só a Parte 1; "Aumentar" mostra só a Parte 2
 *     e trava: o novo total tem que ser maior que o atual. Em plano de
 *     receita a decisão não aparece (só existe a Parte 2);
 *   · Antecipar, vincendas ou quitação (só despesa): três botões roxos no topo
 *     com breve descrição embaixo — Antecipar (do final para cá, as últimas
 *     em aberto saem), Vincendas (da atual para frente, as próximas saem e
 *     as que sobram são renumeradas) e Quitação (todas as em aberto saem e
 *     o plano é encerrado). O pagamento vira despesa na conta escolhida;
 *   · Ajustar o parcelamento: o usuário DIGITA o número de parcelas e o
 *     valor (total restante ou valor da parcela, conforme o modo do plano) —
 *     sem recálculo automático; a prévia só mostra a consequência do que
 *     ele digitou.
 * Reaproveita a lógica da tela do plano (app/plano/[id].tsx).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen, Card, TextField, Select, Button, DateField, SectionTitle } from '../../src/components/ui';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { InstallmentPreview } from '../../src/components/InstallmentPreview';
import { MoneyInput } from '../../src/components/MoneyInput';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { showToast } from '../../lib/toast';
import { formatBRL } from '../../src/lib/money';
import { todaySP } from '../../src/lib/dates';
import { ICONS } from '../../src/theme/icons';
import { loadAccounts } from '../../src/lib/formOptions';

interface Componente {
  planId: string;
  description: string;
  mode: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH';
  totalOriginal: number;
  paidCount: number;
  pendingCount: number;
  pendings: Array<{ sequence: number; amountCents: number }>;
  divideCents: number;
  divideOriginal: number;
  fixedCents: number;
  fixedOriginal: number;
}

export default function AjustarParcelasScreen() {
  const { id, grupo, nome } = useLocalSearchParams<{ id: string; grupo?: string; nome?: string }>();
  // v201.1 — PARCELAMENTO PURO: aberto pelo cabeçalho do grupo, o ajuste
  // vale para todos os componentes de despesa de uma vez.
  const isGroup = grupo === '1';
  const [componentes, setComponentes] = React.useState<Componente[]>([]);
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  /** Maior dataVersion gerada por ação DESTA tela (mesmo mecanismo da
   *  Revisão, pluggy-revisao.tsx): a baixa/ajuste já recarrega na mão
   *  (loadData decide toast/volta), então o bump próprio não pode
   *  recarregar esta tela de novo — as outras recarregam ao focar. */
  const selfVersionRef = React.useRef(-1); // -1: carga inicial (versão 0) não é bump próprio
  const bumpSelf = React.useCallback(() => {
    // Sem assinar dataVersion: lê o valor corrente só na hora do bump.
    selfVersionRef.current = Math.max(selfVersionRef.current, useAppStore.getState().dataVersion) + 1;
    bump();
  }, [bump]);

  const [loading, setLoading] = React.useState(true);
  const [type, setType] = React.useState<'EXPENSE' | 'INCOME'>('EXPENSE');
  const [description, setDescription] = React.useState('');
  const [mode, setMode] = React.useState<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>('DIVIDE_TOTAL');
  const [divideTotalCents, setDivideCents] = React.useState(0);
  const [fixedCents, setFixedCents] = React.useState(0);
  const [divideOriginal, setDivideOriginal] = React.useState(0);
  const [fixedOriginal, setFixedOriginal] = React.useState(0);
  const [totalInst, setTotalInst] = React.useState('');
  const [totalInstOriginal, setTotalInstOriginal] = React.useState(0);
  const [paidCount, setPaidCount] = React.useState(0);
  const [pendingCount, setPendingCount] = React.useState(0);
  /** Parcelas em aberto (sequência + valor) — alvo da antecipação. */
  const [pendings, setPendings] = React.useState<Array<{ sequence: number; amountCents: number }>>([]);
  const [antAccounts, setAntAccounts] = React.useState<Array<{ id: string; label: string }>>([]);

  // Direção do ajuste (só despesa): diminuir (bom, verde) ou aumentar (ruim, vermelho).
  const [direcao, setDirecao] = React.useState<'DIMINUIR' | 'AUMENTAR'>('DIMINUIR');

  // Baixa de parcelas: Antecipar (do final), Vincendas (da atual) ou Quitação (todas).
  const [antType, setAntType] = React.useState<'ANTECIPAR' | 'VINCENDAS' | 'QUITACAO'>('ANTECIPAR');
  const [antQtd, setAntQtd] = React.useState('1');
  const [antCents, setAntCents] = React.useState(0);
  const [antDate, setAntDate] = React.useState(todaySP());
  const [antAccountId, setAntAccountId] = React.useState<string | null>(null);
  const [antConfirmOpen, setAntConfirmOpen] = React.useState(false);
  const [antBusy, setAntBusy] = React.useState(false);

  // Ajuste (quantidade e valor digitados pelo usuário).
  const [adjConfirmOpen, setAdjConfirmOpen] = React.useState(false);
  const [adjSaving, setAdjSaving] = React.useState(false);

  /** Carrega (ou recarrega) os dados do plano; retorna null se o plano sumiu. */
  const loadData = React.useCallback(async (svc: typeof services) => {
    if (isGroup) {
      const [plansAll, antAccs] = await Promise.all([
        svc.installments.listPlansByGroup(id),
        loadAccounts(svc.db, { checkingOnly: true }),
      ]);
      const plans = plansAll.filter((p) => p.type !== 'INCOME');
      if (plans.length === 0) return null;
      // Em série: getPlanEditData pode materializar parcelas (transação
      // na conexão única). O ganho aqui é não buscar o 1º plano de novo
      // no fim só pela conta, como era antes.
      const comps: Componente[] = [];
      let firstAccountId: string | null = null;
      for (const p of plans) {
        const d = await svc.installments.getPlanEditData(p.plan_id);
        if (!d) continue;
        if (comps.length === 0) firstAccountId = d.plan.account_id ?? null;
        const restante = d.installments.filter((i) => i.status === 'PENDING').reduce((a, b) => a + b.amountCents, 0);
        const firstSeq = d.installments.reduce((m, i) => Math.min(m, i.sequence), Infinity);
        comps.push({
          planId: p.plan_id,
          description: d.anchor?.description ?? p.description,
          mode: d.plan.mode,
          totalOriginal: d.plan.total_installments,
          paidCount: d.paidCount + (Number.isFinite(firstSeq) ? firstSeq - 1 : 0),
          pendingCount: d.pendingCount,
          pendings: d.installments
            .filter((i) => i.status === 'PENDING')
            .map((i) => ({ sequence: i.sequence, amountCents: i.amountCents }))
            .sort((a, b) => a.sequence - b.sequence),
          divideCents: restante,
          divideOriginal: restante,
          fixedCents: d.plan.fixed_amount_cents ?? 0,
          fixedOriginal: d.plan.fixed_amount_cents ?? 0,
        });
      }
      if (comps.length === 0) return null;
      setComponentes(comps);
      setType('EXPENSE');
      setDescription(nome ?? 'Parcelamento');
      setMode(comps[0].mode);
      setDivideCents(comps.reduce((a, c) => a + c.divideCents, 0));
      setDivideOriginal(comps.reduce((a, c) => a + c.divideOriginal, 0));
      setFixedCents(comps.reduce((a, c) => a + c.fixedCents, 0));
      setFixedOriginal(comps.reduce((a, c) => a + c.fixedOriginal, 0));
      setPaidCount(Math.max(...comps.map((c) => c.paidCount)));
      setPendingCount(Math.min(...comps.map((c) => c.pendingCount)));
      const totalMax = Math.max(...comps.map((c) => c.totalOriginal));
      setTotalInst(String(totalMax));
      setTotalInstOriginal(totalMax);
      setPendings(comps[0].pendings);
      setAntAccountId(firstAccountId);
      setAntAccounts(antAccs);
      setLoading(false);
      return { pendingCount: Math.min(...comps.map((c) => c.pendingCount)) };
    }
    const data = await svc.installments.getPlanEditData(id);
    if (!data) return null;
    const antAccs = await loadAccounts(svc.db, { checkingOnly: true });
    setType(data.anchor?.type === 'INCOME' ? 'INCOME' : 'EXPENSE');
    setDescription(data.anchor?.description ?? '');
    setMode(data.plan.mode);
    // O campo é "TOTAL RESTANTE" — o total do plano inclui as parcelas JÁ
    // PAGAS; aqui vai só o que ainda falta (mesma regra da tela do plano).
    const restante = data.installments
      .filter((i) => i.status === 'PENDING')
      .reduce((a, b) => a + b.amountCents, 0);
    setDivideCents(restante);
    setDivideOriginal(restante);
    setFixedCents(data.plan.fixed_amount_cents ?? 0);
    setFixedOriginal(data.plan.fixed_amount_cents ?? 0);
    // Planos que começam na parcela atual (ex.: 12/46) têm as anteriores ao
    // cadastro como pagas: primeira sequência - 1.
    const firstSeq = data.installments.reduce((m, i) => Math.min(m, i.sequence), Infinity);
    const paidBefore = Number.isFinite(firstSeq) ? firstSeq - 1 : 0;
    setPaidCount(data.paidCount + paidBefore);
    setPendingCount(data.pendingCount);
    setTotalInst(String(data.plan.total_installments));
    setTotalInstOriginal(data.plan.total_installments);
    setPendings(
      data.installments
        .filter((i) => i.status === 'PENDING')
        .map((i) => ({ sequence: i.sequence, amountCents: i.amountCents }))
        .sort((a, b) => a.sequence - b.sequence)
    );
    setAntAccountId(data.plan.account_id ?? null);
    setAntAccounts(antAccs);
    setLoading(false);
    return data;
  }, [id, isGroup, nome]);

  useDataEffect(async (svc, _isCurrent, version) => {
    // Bump gerado por ação desta tela: loadData manual já recarregou.
    if (version <= selfVersionRef.current) return;
    const data = await loadData(svc);
    if (!data) {
      showToast('Parcelamento não encontrado', 'err');
      router.back();
    }
  }, [id], 'ajustar-parcelas', 0);

  /** Quantas parcelas EM ABERTO existirão após o novo total (prévia ao vivo). */
  const pendCountPreview = React.useMemo(() => {
    const n = parseInt(totalInst, 10);
    if (!Number.isInteger(n) || n < 1) return pendingCount;
    if (n >= totalInstOriginal) return pendingCount + (n - totalInstOriginal);
    return Math.max(n - paidCount, 0);
  }, [totalInst, pendingCount, totalInstOriginal, paidCount]);

  /** Prévia do modo Parcela fixa (o Dividir total usa InstallmentPreview). */
  const previewParcelas = React.useMemo(() => {
    const cnt = Math.max(pendCountPreview, 0);
    if (cnt === 0 || mode !== 'FIXED_PER_MONTH') return null;
    return `Serão ${cnt} parcela(s) em aberto de ${formatBRL(fixedCents)} — total ${formatBRL(fixedCents * cnt)}. As ${paidCount} paga(s) ficam intactas.`;
  }, [pendCountPreview, mode, fixedCents, paidCount]);

  // ---------- Baixa de parcelas em aberto ----------
  /** Quantidade digitada (só dígitos). Na quitação é sempre TODAS. */
  const antQtdNum = React.useMemo(
    () => Math.trunc(Number(antQtd.replace(/\D/g, '')) || 0),
    [antQtd]
  );

  /** Alvo: as ÚLTIMAS (antecipar), as PRÓXIMAS (vincendas) ou TODAS (quitação). */
  const antTarget = React.useMemo(() => {
    const n = antType === 'QUITACAO' ? pendings.length : Math.min(Math.max(antQtdNum, 0), pendings.length);
    const targets = n > 0 ? (antType === 'ANTECIPAR' ? pendings.slice(-n) : pendings.slice(0, n)) : [];
    // No grupo, o nominal soma os componentes (mesma quantidade em cada um).
    const nominal = isGroup
      ? componentes.reduce((sum, c) => {
          const t = antType === 'QUITACAO'
            ? c.pendings
            : antType === 'ANTECIPAR'
              ? c.pendings.slice(-Math.min(n, c.pendings.length))
              : c.pendings.slice(0, n);
          return sum + t.reduce((a, b) => a + b.amountCents, 0);
        }, 0)
      : targets.reduce((a, b) => a + b.amountCents, 0);
    return {
      from: targets[0]?.sequence ?? 0,
      to: targets[targets.length - 1]?.sequence ?? 0,
      count: targets.length,
      nominal,
    };
  }, [pendings, antQtdNum, antType, isGroup, componentes]);

  /** Erro de validação (ou null) antes de abrir a confirmação. */
  const validateBaixa = (): string | null => {
    if (antType !== 'QUITACAO') {
      if (antQtdNum < 1) return 'Informe a quantidade de parcelas.';
      if (antQtdNum > pendingCount) return `Só há ${pendingCount} parcela(s) em aberto.`;
    } else if (pendingCount < 1) {
      return 'Não há parcelas em aberto para quitar.';
    }
    // Valor zero: movimento feito antes — só deduz as parcelas, sem lançar pagamento.
    if (antCents > 0 && !antAccountId) return 'Escolha a conta do pagamento.';
    return null;
  };

  /** Confirma a baixa: parcelas saem do plano e o lançamento nasce. */
  const doBaixa = async () => {
    const err = validateBaixa();
    if (err) {
      showToast(err, 'err');
      return;
    }
    setAntBusy(true);
    try {
      if (isGroup) {
        await services.installments.settleGroupPlans(
          componentes.map((c) => c.planId),
          { quantity: antQtdNum, paidCents: antCents, date: antDate, accountId: antAccountId! },
          antType === 'VINCENDAS' ? 'START' : antType === 'QUITACAO' ? 'ALL' : 'END'
        );
      } else if (antType === 'VINCENDAS') {
        await services.installments.amortizeFromStart(id, {
          quantity: antQtdNum,
          paidCents: antCents,
          date: antDate,
          accountId: antAccountId!,
        });
      } else if (antType === 'QUITACAO') {
        await services.installments.settlePlan(id, {
          paidCents: antCents,
          date: antDate,
          accountId: antAccountId!,
        });
      } else {
        await services.installments.anticipateFromEnd(id, {
          quantity: antQtdNum,
          paidCents: antCents,
          date: antDate,
          accountId: antAccountId!,
        });
      }
      setAntConfirmOpen(false);
      if (antType === 'QUITACAO') {
        showToast('Financiamento quitado');
        router.back();
        return;
      }
      const fresh = await loadData(services);
      if (!fresh || fresh.pendingCount === 0) {
        showToast('Plano quitado — sem parcelas em aberto');
        router.back();
        return;
      }
      setAntQtd('1');
      setAntCents(0);
      setAntDate(todaySP());
      bumpSelf();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      setAntBusy(false);
    }
  };

  // ---------- Ajustar o parcelamento: o usuário DIGITA os valores ----------
  // Sem recálculo automático: a prévia só mostra a consequência do que ele
  // digitou (quantidade e valor). Só as em aberto mudam; pagas ficam intactas.
  const adjCount = parseInt(totalInst, 10);
  const adjCountChanged = Number.isInteger(adjCount) && adjCount >= 1 && adjCount !== totalInstOriginal;
  const adjValueChanged = mode === 'FIXED_PER_MONTH' ? fixedCents !== fixedOriginal : divideTotalCents !== divideOriginal;

  /** Erro de validação (ou null) antes de abrir a confirmação. */
  const validateAdjust = (): string | null => {
    if (!Number.isInteger(adjCount) || adjCount < 1) return 'Informe o número de parcelas.';
    if (adjCount <= paidCount) return `O total precisa ser maior que as ${paidCount} parcela(s) já paga(s).`;
    // Trava do norte "Aumentar": o novo total tem que ser maior que o atual.
    if (direcao === 'AUMENTAR' && adjCount <= totalInstOriginal) {
      return `Para aumentar, o novo número de parcelas tem que ser maior que ${totalInstOriginal}.`;
    }
    if (isGroup) {
      for (const c of componentes) {
        if (c.mode === 'FIXED_PER_MONTH' ? c.fixedCents <= 0 : c.divideCents <= 0) {
          return `Informe o valor de "${c.description}".`;
        }
      }
      const algumValor = componentes.some((c) =>
        c.mode === 'FIXED_PER_MONTH' ? c.fixedCents !== c.fixedOriginal : c.divideCents !== c.divideOriginal
      );
      if (!adjCountChanged && !algumValor) return 'Nenhuma alteração para salvar.';
      return null;
    }
    if (mode === 'FIXED_PER_MONTH') {
      if (fixedCents <= 0) return 'Informe o valor da parcela.';
    } else if (divideTotalCents <= 0) {
      return 'Informe o total restante.';
    }
    if (!adjCountChanged && !adjValueChanged) return 'Nenhuma alteração para salvar.';
    return null;
  };

  /** Resumo do que vai mudar (mensagem da confirmação). */
  const adjSummary = React.useMemo(() => {
    const bits: string[] = [];
    if (adjCountChanged) bits.push(`parcelas ${totalInstOriginal} → ${adjCount}`);
    if (mode === 'FIXED_PER_MONTH') bits.push(`valor da parcela ${formatBRL(fixedCents)}`);
    else bits.push(`total restante ${formatBRL(divideTotalCents)}`);
    return bits.join(' · ');
  }, [adjCountChanged, totalInstOriginal, adjCount, mode, fixedCents, divideTotalCents]);

  /** Confirma o ajuste: aplica exatamente o que o usuário digitou. */
  const doAjustar = async () => {
    const err = validateAdjust();
    if (err) {
      showToast(err, 'err');
      return;
    }
    setAdjSaving(true);
    try {
      if (isGroup) {
        for (const c of componentes) {
          const patch: Parameters<typeof services.installments.updatePlanFields>[1] = {};
          if (adjCountChanged) patch.totalInstallments = adjCount;
          if (c.mode === 'FIXED_PER_MONTH') {
            if (c.fixedCents !== c.fixedOriginal || adjCountChanged) patch.fixedAmountCents = c.fixedCents;
          } else if (c.divideCents !== c.divideOriginal || adjCountChanged) {
            patch.divideTotalCents = c.divideCents;
          }
          if (Object.keys(patch).length > 0) {
            await services.installments.updatePlanFields(c.planId, patch);
          }
        }
        setAdjConfirmOpen(false);
        const fresh = await loadData(services);
        if (!fresh) {
          router.back();
          return;
        }
        bumpSelf();
        showToast('Ajuste salvo');
        return;
      }
      const patch: Parameters<typeof services.installments.updatePlanFields>[1] = {};
      if (adjCountChanged) patch.totalInstallments = adjCount;
      // Envia o valor digitado sempre que a quantidade mudou, para o serviço
      // usar o valor explícito e não redistribuir o restante antigo.
      if (mode === 'FIXED_PER_MONTH') {
        if (adjValueChanged || adjCountChanged) patch.fixedAmountCents = fixedCents;
      } else if (adjValueChanged || adjCountChanged) {
        patch.divideTotalCents = divideTotalCents;
      }
      await services.installments.updatePlanFields(id, patch);
      setAdjConfirmOpen(false);
      const fresh = await loadData(services);
      if (!fresh) {
        router.back();
        return;
      }
      bumpSelf();
      showToast('Ajuste salvo');
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      setAdjSaving(false);
    }
  };

  const isIncome = type === 'INCOME';

  // Hero verde-escuro do esboço aprovado (mesmo padrão da tela do plano).
  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <View className="flex-1 min-w-0">
        <Text className="text-2xl font-bold text-white" numberOfLines={1}>Ajuste de parcelas</Text>
        <Text className="text-sm text-white/85 mt-0.5" numberOfLines={1}>
          {`${paidCount}/${totalInstOriginal || '?'} pagas · só as em aberto mudam`}
        </Text>
      </View>
    </View>
  );

  return (
    <Screen hero={hero}>
      {loading ? (
        <Card><Text className="text-slate-500">Carregando...</Text></Card>
      ) : (
        <>
          {isGroup ? (
            <Card className="gap-1">
              <Text className="font-bold text-slate-900">{description}</Text>
              {componentes.map((c) => (
                <View key={c.planId} className="flex-row justify-between">
                  <Text className="text-sm text-slate-600">{c.description}</Text>
                  <Text className="text-sm font-medium text-slate-900">
                    {c.paidCount}/{c.totalOriginal} · {formatBRL(c.pendings[0]?.amountCents ?? 0)}/mês
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}

          {/* Decisão de direção no topo (só despesa): diminuir ou aumentar. */}
          {!isIncome && pendingCount > 0 ? (
            <>
              <SectionTitle large>O que você quer fazer?</SectionTitle>
              <View className="gap-2">
                <Pressable
                  onPress={() => setDirecao('DIMINUIR')}
                  accessibilityRole="button"
                  accessibilityLabel="Diminuir parcelas: antecipar, pagar as próximas ou quitar"
                  className={`items-center rounded-xl px-3 py-3 ${direcao === 'DIMINUIR' ? 'bg-emerald-600' : 'bg-emerald-50'}`}
                >
                  <Text className={`text-base font-bold text-center ${direcao === 'DIMINUIR' ? 'text-white' : 'text-emerald-700'}`}>Diminuir parcelas</Text>
                  <Text className={`text-xs text-center ${direcao === 'DIMINUIR' ? 'text-emerald-100' : 'text-emerald-600'}`}>antecipar, pagar as próximas ou quitar</Text>
                </Pressable>
                <Pressable
                  onPress={() => setDirecao('AUMENTAR')}
                  accessibilityRole="button"
                  accessibilityLabel="Aumentar parcelas: renegociar para mais parcelas"
                  className={`items-center rounded-xl px-3 py-3 ${direcao === 'AUMENTAR' ? 'bg-rose-600' : 'bg-rose-50'}`}
                >
                  <Text className={`text-base font-bold text-center ${direcao === 'AUMENTAR' ? 'text-white' : 'text-rose-700'}`}>Aumentar parcelas</Text>
                  <Text className={`text-xs text-center ${direcao === 'AUMENTAR' ? 'text-rose-100' : 'text-rose-600'}`}>renegociar para mais parcelas</Text>
                </Pressable>
              </View>
            </>
          ) : null}

          {/* Parte 1 — Antecipar, vincendas ou quitação (só despesa, só quando diminuir). */}
          {!isIncome && pendingCount > 0 && direcao === 'DIMINUIR' ? (
            <>
              <SectionTitle large>
                {antType === 'VINCENDAS' ? 'Pagar as próximas parcelas' : antType === 'QUITACAO' ? 'Quitar o financiamento' : 'Antecipar as últimas parcelas'}
              </SectionTitle>
              <Card className="gap-3">
                <View className="flex-row gap-2">
                  <Pressable
                    onPress={() => setAntType('ANTECIPAR')}
                    accessibilityRole="button"
                    accessibilityLabel="Antecipar: do final para cá"
                    className={`flex-1 items-center rounded-xl px-1 py-2.5 ${antType === 'ANTECIPAR' ? 'bg-violet-600' : 'bg-slate-100'}`}
                  >
                    <Text className={`text-sm font-bold text-center ${antType === 'ANTECIPAR' ? 'text-white' : 'text-slate-700'}`}>Antecipar</Text>
                    <Text className={`text-[11px] text-center ${antType === 'ANTECIPAR' ? 'text-violet-100' : 'text-slate-500'}`}>do final para cá</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setAntType('VINCENDAS')}
                    accessibilityRole="button"
                    accessibilityLabel="Vincendas: da atual para frente"
                    className={`flex-1 items-center rounded-xl px-1 py-2.5 ${antType === 'VINCENDAS' ? 'bg-violet-600' : 'bg-slate-100'}`}
                  >
                    <Text className={`text-sm font-bold text-center ${antType === 'VINCENDAS' ? 'text-white' : 'text-slate-700'}`}>Vincendas</Text>
                    <Text className={`text-[11px] text-center ${antType === 'VINCENDAS' ? 'text-violet-100' : 'text-slate-500'}`}>da atual para frente</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setAntType('QUITACAO')}
                    accessibilityRole="button"
                    accessibilityLabel="Quitação: todas de uma vez"
                    className={`flex-1 items-center rounded-xl px-1 py-2.5 ${antType === 'QUITACAO' ? 'bg-violet-600' : 'bg-slate-100'}`}
                  >
                    <Text className={`text-sm font-bold text-center ${antType === 'QUITACAO' ? 'text-white' : 'text-slate-700'}`}>Quitação</Text>
                    <Text className={`text-[11px] text-center ${antType === 'QUITACAO' ? 'text-violet-100' : 'text-slate-500'}`}>todas de uma vez</Text>
                  </Pressable>
                </View>
                {antType === 'QUITACAO' ? (
                  <Text className="text-xs text-slate-500">Vai quitar TODAS as {pendingCount} parcela(s) em aberto.</Text>
                ) : (
                  <TextField
                    label={`Quantidade (máx. ${pendingCount})`}
                    value={antQtd}
                    onChangeText={setAntQtd}
                    placeholder="2"
                    keyboardType="numeric"
                  />
                )}
                <MoneyInput
                  label="Valor que você está pagando (R$)"
                  cents={antCents}
                  onChangeCents={setAntCents}
                />
                <DateField label="Data do pagamento" value={antDate} onChange={setAntDate} />
                <Select
                  label="Conta do pagamento"
                  items={antAccounts}
                  selectedId={antAccountId}
                  onSelect={setAntAccountId}
                />
                {antTarget.count > 0 ? (
                  <>
                    <Text className="text-xs text-slate-500">
                      Sai do plano: {antTarget.count === 1 ? `${antTarget.from}ª` : `${antTarget.from}ª e ${antTarget.to}ª`} ({antTarget.count} parcela(s)) — total {totalInstOriginal} → {totalInstOriginal - antTarget.count}{antType === 'VINCENDAS' ? ' (as que sobram são renumeradas; o prazo final não muda)' : antType === 'QUITACAO' ? ' (o plano será encerrado)' : ''}
                    </Text>
                    <Text
                      className={`text-xs font-semibold rounded-lg px-2.5 py-1.5 ${
                        antCents <= 0 || antTarget.nominal - antCents >= 0
                          ? 'text-emerald-700 bg-emerald-50'
                          : 'text-amber-700 bg-amber-50'
                      }`}
                    >
                      {antCents <= 0
                        ? `Nominal: ${formatBRL(antTarget.nominal)} · valor zero: só deduz as parcelas, sem lançar pagamento`
                        : antTarget.nominal - antCents >= 0
                          ? `Nominal ${formatBRL(antTarget.nominal)} · você paga ${formatBRL(antCents)} · desconto ${formatBRL(antTarget.nominal - antCents)}${antTarget.nominal > 0 ? ` (${Math.round(((antTarget.nominal - antCents) / antTarget.nominal) * 100)}%)` : ''}`
                          : `Nominal ${formatBRL(antTarget.nominal)} · você paga ${formatBRL(antCents)} · ACRÉSCIMO ${formatBRL(antCents - antTarget.nominal)} (juros/multa?)`}
                    </Text>
                    <Button
                      label={antType === 'VINCENDAS' ? 'Vincendas' : antType === 'QUITACAO' ? 'Quitar financiamento' : 'Antecipar'}
                      onPress={() => {
                        const err = validateBaixa();
                        if (err) showToast(err, 'err');
                        else setAntConfirmOpen(true);
                      }}
                      loading={antBusy}
                    />
                  </>
                ) : null}
              </Card>
            </>
          ) : null}

          {/* Parte 2 — Ajustar o parcelamento (só quando aumentar; em receita, sempre). */}
          {pendingCount > 0 && (isIncome || direcao === 'AUMENTAR') ? (
            <>
              <SectionTitle large>Ajustar o parcelamento</SectionTitle>
              <Card className="gap-3">
                <TextField label="Número de parcelas" value={totalInst} onChangeText={setTotalInst} keyboardType="numeric" placeholder="Ex.: 12" />
                {isGroup ? (
                  componentes.map((c) => (
                    <MoneyInput
                      key={c.planId}
                      label={`${c.description} — ${c.mode === 'FIXED_PER_MONTH' ? 'valor da parcela' : 'total restante'} (R$)`}
                      cents={c.mode === 'FIXED_PER_MONTH' ? c.fixedCents : c.divideCents}
                      onChangeCents={(v) =>
                        setComponentes((cur) =>
                          cur.map((x) =>
                            x.planId === c.planId
                              ? { ...x, ...(x.mode === 'FIXED_PER_MONTH' ? { fixedCents: v } : { divideCents: v }) }
                              : x
                          )
                        )
                      }
                    />
                  ))
                ) : mode === 'FIXED_PER_MONTH' ? (
                  <MoneyInput label="Valor da parcela (R$)" cents={fixedCents} onChangeCents={setFixedCents} />
                ) : (
                  <MoneyInput label="Total restante (R$)" cents={divideTotalCents} onChangeCents={setDivideCents} />
                )}
                {isGroup ? (
                  <Text className="text-xs text-violet-700 bg-violet-50 rounded-lg px-2.5 py-1.5">
                    {`Serão ${Math.max(pendCountPreview, 0)} parcela(s) em aberto em cada componente — as pagas ficam intactas.`}
                  </Text>
                ) : mode === 'FIXED_PER_MONTH' ? (
                  previewParcelas ? (
                    <Text className="text-xs text-violet-700 bg-violet-50 rounded-lg px-2.5 py-1.5">{previewParcelas}</Text>
                  ) : null
                ) : (
                  <InstallmentPreview totalCents={divideTotalCents} count={Math.max(pendCountPreview, 0)} shortLast suffix={` — as ${paidCount} paga(s) ficam intactas.`} />
                )}
                <Button
                  label="Salvar ajuste"
                  onPress={() => {
                    const err = validateAdjust();
                    if (err) showToast(err, 'err');
                    else setAdjConfirmOpen(true);
                  }}
                  loading={adjSaving}
                  bg={isIncome ? 'bg-emerald-600' : 'bg-rose-600'}
                />
              </Card>
            </>
          ) : null}

          {pendingCount === 0 ? (
            <Card><Text className="text-xs text-slate-500">Todas as parcelas já foram pagas.</Text></Card>
          ) : null}

          <View className="mt-4 gap-2">
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>
        </>
      )}

      {/* Confirmação da baixa (antecipar, vincendas ou quitação), com a conta inteira antes de efetivar. */}
      <ConfirmDialog
        visible={antConfirmOpen}
        title={antType === 'VINCENDAS' ? 'Pagar estas vincendas?' : antType === 'QUITACAO' ? 'Quitar o financiamento?' : 'Antecipar estas parcelas?'}
        message={
          antTarget.count > 0
            ? `Sai do plano: ${antTarget.count === 1 ? `${antTarget.from}ª` : `${antTarget.from}ª e ${antTarget.to}ª`} (${antTarget.count} parcela(s)) — total ${totalInstOriginal} → ${totalInstOriginal - antTarget.count}${antType === 'VINCENDAS' ? ' (as que sobram são renumeradas; o prazo final não muda)' : antType === 'QUITACAO' ? ' (o plano será encerrado)' : ''}. ${antCents > 0 ? `Nominal ${formatBRL(antTarget.nominal)} · você paga ${formatBRL(antCents)} · ${antTarget.nominal - antCents >= 0 ? 'desconto' : 'acréscimo'} ${formatBRL(Math.abs(antTarget.nominal - antCents))}. O pagamento entra como despesa na conta escolhida.` : `Nominal ${formatBRL(antTarget.nominal)} · valor zero: só deduz as parcelas, sem lançar pagamento.`}`
            : undefined
        }
        buttons={[
          { label: antType === 'VINCENDAS' ? 'Vincendas' : antType === 'QUITACAO' ? 'Quitar' : 'Antecipar', color: 'green', onPress: doBaixa },
          { label: 'Cancelar', color: 'gray', onPress: () => setAntConfirmOpen(false) },
        ]}
        onClose={() => setAntConfirmOpen(false)}
      />

      {/* Confirmação do AJUSTE, com o que vai mudar antes de efetivar. */}
      <ConfirmDialog
        visible={adjConfirmOpen}
        title="Salvar ajuste?"
        message={`"${description.trim() || 'Parcelamento'}": ${adjSummary}. Só as parcelas em aberto mudam; as ${paidCount} paga(s) ficam intactas.`}
        buttons={[
          { label: 'Salvar ajuste', color: 'green', onPress: doAjustar },
          { label: 'Cancelar', color: 'gray', onPress: () => setAdjConfirmOpen(false) },
        ]}
        onClose={() => setAdjConfirmOpen(false)}
      />
    </Screen>
  );
}
