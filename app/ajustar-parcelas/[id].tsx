/**
 * Tela AJUSTE DE PARCELAS — gerenciar um parcelamento já em execução.
 *
 * O "Ajustar" de um lançamento PARCELADO (no Fluxo, na fatura ou dentro do
 * consolidado) abre ESTA tela. Ela tem duas partes, e só as parcelas EM
 * ABERTO mudam — as pagas nunca são tocadas:
 *   · Antecipar as últimas parcelas (só despesa): as últimas em aberto saem
 *     do plano e o pagamento vira despesa na conta escolhida. O botão
 *     "Quitar financiamento" quita TODAS as em aberto de uma vez (amortização
 *     do financiamento inteiro) com o valor digitado;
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
import { useDataEffect } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { showToast } from '../../lib/toast';
import { formatBRL } from '../../src/lib/money';
import { todaySP } from '../../src/lib/dates';
import { ICONS } from '../../src/theme/icons';
import { loadAccounts } from '../../src/lib/formOptions';

export default function AjustarParcelasScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);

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

  // Antecipação (mesma lógica da tela do plano).
  const [antQtd, setAntQtd] = React.useState('1');
  const [antCents, setAntCents] = React.useState(0);
  const [antDate, setAntDate] = React.useState(todaySP());
  const [antAccountId, setAntAccountId] = React.useState<string | null>(null);
  const [antConfirmOpen, setAntConfirmOpen] = React.useState(false);
  const [antBusy, setAntBusy] = React.useState(false);
  const [quitConfirmOpen, setQuitConfirmOpen] = React.useState(false);
  const [quitBusy, setQuitBusy] = React.useState(false);

  // Ajuste (quantidade e valor digitados pelo usuário).
  const [adjConfirmOpen, setAdjConfirmOpen] = React.useState(false);
  const [adjSaving, setAdjSaving] = React.useState(false);

  /** Carrega (ou recarrega) os dados do plano; retorna null se o plano sumiu. */
  const loadData = React.useCallback(async (svc: typeof services) => {
    const data = await svc.installments.getPlanEditData(id);
    if (!data) return null;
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
    const antAccs = await loadAccounts(svc.db, { checkingOnly: true });
    setAntAccounts(antAccs);
    setLoading(false);
    return data;
  }, [id]);

  useDataEffect(async (svc) => {
    const data = await loadData(svc);
    if (!data) {
      showToast('Parcelamento não encontrado', 'err');
      router.back();
    }
  }, [id]);

  /** Quantas parcelas EM ABERTO existirão após o novo total (prévia ao vivo). */
  const pendCountPreview = (() => {
    const n = parseInt(totalInst, 10);
    if (!Number.isInteger(n) || n < 1) return pendingCount;
    if (n >= totalInstOriginal) return pendingCount + (n - totalInstOriginal);
    return Math.max(n - paidCount, 0);
  })();

  /** Prévia do modo Parcela fixa (o Dividir total usa InstallmentPreview). */
  const previewParcelas = (() => {
    const cnt = Math.max(pendCountPreview, 0);
    if (cnt === 0) return null;
    if (mode === 'FIXED_PER_MONTH') {
      return `Serão ${cnt} parcela(s) em aberto de ${formatBRL(fixedCents)} — total ${formatBRL(fixedCents * cnt)}. As ${paidCount} paga(s) ficam intactas.`;
    }
    return null;
  })();

  // ---------- Antecipar as últimas parcelas em aberto ----------
  /** Quantidade digitada (só dígitos). */
  const antQtdNum = Math.trunc(Number(antQtd.replace(/\D/g, '')) || 0);

  /** Alvo da antecipação: as últimas `antQtdNum` parcelas em aberto. */
  const antTarget = React.useMemo(() => {
    const n = Math.min(Math.max(antQtdNum, 0), pendings.length);
    const targets = n > 0 ? pendings.slice(-n) : [];
    return {
      from: targets[0]?.sequence ?? 0,
      to: targets[targets.length - 1]?.sequence ?? 0,
      count: targets.length,
      nominal: targets.reduce((a, b) => a + b.amountCents, 0),
    };
  }, [pendings, antQtdNum]);

  /** Nominal de TODAS as em aberto — alvo da quitação. */
  const allPendingNominal = React.useMemo(
    () => pendings.reduce((a, b) => a + b.amountCents, 0),
    [pendings]
  );

  /** Erro de validação (ou null) antes de abrir a confirmação. */
  const validateAnt = (): string | null => {
    if (antQtdNum < 1) return 'Informe a quantidade de parcelas.';
    if (antQtdNum > pendingCount) return `Só há ${pendingCount} parcela(s) em aberto.`;
    if (antCents <= 0) return 'Informe o valor que você está pagando.';
    if (!antAccountId) return 'Escolha a conta do pagamento.';
    return null;
  };

  /** Erro de validação da quitação (ou null) antes de abrir a confirmação. */
  const validateQuit = (): string | null => {
    if (pendingCount < 1) return 'Não há parcelas em aberto para quitar.';
    if (antCents <= 0) return 'Informe o valor que você está pagando.';
    if (!antAccountId) return 'Escolha a conta do pagamento.';
    return null;
  };

  /** Confirma a antecipação: parcelas saem do plano e o lançamento nasce. */
  const doAntecipar = async () => {
    const err = validateAnt();
    if (err) {
      showToast(err, 'err');
      return;
    }
    setAntBusy(true);
    try {
      await services.installments.anticipateFromEnd(id, {
        quantity: antQtdNum,
        paidCents: antCents,
        date: antDate,
        accountId: antAccountId!,
      });
      setAntConfirmOpen(false);
      const fresh = await loadData(services);
      if (!fresh || fresh.pendingCount === 0) {
        showToast('Plano quitado — sem parcelas em aberto');
        router.back();
        return;
      }
      setAntQtd('1');
      setAntCents(0);
      setAntDate(todaySP());
      bump();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      setAntBusy(false);
    }
  };

  /** Confirma a quitação: TODAS as em aberto saem e o plano é encerrado. */
  const doQuitar = async () => {
    const err = validateQuit();
    if (err) {
      showToast(err, 'err');
      return;
    }
    setQuitBusy(true);
    try {
      await services.installments.settlePlan(id, {
        paidCents: antCents,
        date: antDate,
        accountId: antAccountId!,
      });
      setQuitConfirmOpen(false);
      showToast('Financiamento quitado');
      router.back();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      setQuitBusy(false);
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
    if (mode === 'FIXED_PER_MONTH') {
      if (fixedCents <= 0) return 'Informe o valor da parcela.';
    } else if (divideTotalCents <= 0) {
      return 'Informe o total restante.';
    }
    if (!adjCountChanged && !adjValueChanged) return 'Nenhuma alteração para salvar.';
    return null;
  };

  /** Resumo do que vai mudar (mensagem da confirmação). */
  const adjSummary = (() => {
    const bits: string[] = [];
    if (adjCountChanged) bits.push(`parcelas ${totalInstOriginal} → ${adjCount}`);
    if (mode === 'FIXED_PER_MONTH') bits.push(`valor da parcela ${formatBRL(fixedCents)}`);
    else bits.push(`total restante ${formatBRL(divideTotalCents)}`);
    return bits.join(' · ');
  })();

  /** Confirma o ajuste: aplica exatamente o que o usuário digitou. */
  const doAjustar = async () => {
    const err = validateAdjust();
    if (err) {
      showToast(err, 'err');
      return;
    }
    setAdjSaving(true);
    try {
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
      bump();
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
          {/* Parte 1 — Antecipar as últimas parcelas (só despesa). */}
          {!isIncome && pendingCount > 0 ? (
            <>
              <SectionTitle large>Antecipar as últimas parcelas</SectionTitle>
              <Card className="gap-3">
                <TextField
                  label={`Quantidade (máx. ${pendingCount})`}
                  value={antQtd}
                  onChangeText={setAntQtd}
                  placeholder="2"
                  keyboardType="numeric"
                />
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
                      Sai do plano: {antTarget.count === 1 ? `${antTarget.from}ª` : `${antTarget.from}ª e ${antTarget.to}ª`} ({antTarget.count} parcela(s)) — total {totalInstOriginal} → {totalInstOriginal - antTarget.count}
                    </Text>
                    <Text
                      className={`text-xs font-semibold rounded-lg px-2.5 py-1.5 ${
                        antCents <= 0 || antTarget.nominal - antCents >= 0
                          ? 'text-emerald-700 bg-emerald-50'
                          : 'text-amber-700 bg-amber-50'
                      }`}
                    >
                      {antCents <= 0
                        ? `Nominal: ${formatBRL(antTarget.nominal)}`
                        : antTarget.nominal - antCents >= 0
                          ? `Nominal ${formatBRL(antTarget.nominal)} · você paga ${formatBRL(antCents)} · desconto ${formatBRL(antTarget.nominal - antCents)}${antTarget.nominal > 0 ? ` (${Math.round(((antTarget.nominal - antCents) / antTarget.nominal) * 100)}%)` : ''}`
                          : `Nominal ${formatBRL(antTarget.nominal)} · você paga ${formatBRL(antCents)} · ACRÉSCIMO ${formatBRL(antCents - antTarget.nominal)} (juros/multa?)`}
                    </Text>
                    <Button
                      label="Antecipar"
                      onPress={() => {
                        const err = validateAnt();
                        if (err) showToast(err, 'err');
                        else setAntConfirmOpen(true);
                      }}
                      loading={antBusy}
                    />
                    <Button
                      label="Quitar financiamento"
                      variant="outline"
                      onPress={() => {
                        const err = validateQuit();
                        if (err) showToast(err, 'err');
                        else setQuitConfirmOpen(true);
                      }}
                      loading={quitBusy}
                    />
                  </>
                ) : null}
              </Card>
            </>
          ) : null}

          {/* Parte 2 — Ajustar o parcelamento (valores digitados, sem recálculo). */}
          {pendingCount > 0 ? (
            <>
              <SectionTitle large>Ajustar o parcelamento</SectionTitle>
              <Card className="gap-3">
                <TextField label="Número de parcelas" value={totalInst} onChangeText={setTotalInst} keyboardType="numeric" placeholder="Ex.: 12" />
                {mode === 'FIXED_PER_MONTH' ? (
                  <MoneyInput label="Valor da parcela (R$)" cents={fixedCents} onChangeCents={setFixedCents} />
                ) : (
                  <MoneyInput label="Total restante (R$)" cents={divideTotalCents} onChangeCents={setDivideCents} />
                )}
                {mode === 'FIXED_PER_MONTH' ? (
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

      {/* Confirmação da ANTECIPAÇÃO, com a conta inteira antes de efetivar. */}
      <ConfirmDialog
        visible={antConfirmOpen}
        title="Antecipar estas parcelas?"
        message={
          antTarget.count > 0
            ? `Sai do plano: ${antTarget.count === 1 ? `${antTarget.from}ª` : `${antTarget.from}ª e ${antTarget.to}ª`} (${antTarget.count} parcela(s)) — total ${totalInstOriginal} → ${totalInstOriginal - antTarget.count}. Nominal ${formatBRL(antTarget.nominal)} · você paga ${formatBRL(antCents)} · ${antTarget.nominal - antCents >= 0 ? 'desconto' : 'acréscimo'} ${formatBRL(Math.abs(antTarget.nominal - antCents))}. O pagamento entra como despesa na conta escolhida.`
            : undefined
        }
        buttons={[
          { label: 'Antecipar', color: 'green', onPress: doAntecipar },
          { label: 'Cancelar', color: 'gray', onPress: () => setAntConfirmOpen(false) },
        ]}
        onClose={() => setAntConfirmOpen(false)}
      />

      {/* Confirmação da QUITAÇÃO: todas as em aberto saem de uma vez. */}
      <ConfirmDialog
        visible={quitConfirmOpen}
        title="Quitar o financiamento?"
        message={
          pendingCount > 0
            ? `Vai quitar TODAS as ${pendingCount} parcela(s) em aberto — nominal ${formatBRL(allPendingNominal)} · você paga ${formatBRL(antCents)} · ${allPendingNominal - antCents >= 0 ? 'desconto' : 'acréscimo'} ${formatBRL(Math.abs(allPendingNominal - antCents))}. O pagamento entra como despesa na conta escolhida e o plano é encerrado.`
            : undefined
        }
        buttons={[
          { label: 'Quitar', color: 'green', onPress: doQuitar },
          { label: 'Cancelar', color: 'gray', onPress: () => setQuitConfirmOpen(false) },
        ]}
        onClose={() => setQuitConfirmOpen(false)}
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
