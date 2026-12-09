/**
 * Tela PLANO (v21, bug 1) — edição ESPECÍFICA do parcelamento.
 *
 * O "Alterar" de um lançamento PARCELADO (no Fluxo, na fatura ou dentro do
 * consolidado) abre ESTA tela — não mais a lista genérica de Parcelamentos.
 * Aqui TODOS os campos do lançamento parcelado podem ser alterados, tanto em
 * CONTA quanto em CARTÃO DE CRÉDITO:
 *   · Descrição e categoria;
 *   · Modo de cálculo "Dividir total" / "Parcela fixa" e o valor — valem para
 *     as parcelas EM ABERTO (pagas ficam intocadas);
 *   · Número de parcelas (cria novas ou cancela excedentes em aberto);
 *   · Data da 1ª parcela em aberto (desloca os vencimentos seguintes);
 *   · Destino: conta ⇄ cartão (migra as parcelas em aberto).
 * Regra: a modificação reflete ESTRITAMENTE no campo alterado — nada do que
 * não foi tocado muda, parcelas pagas nunca são afetadas.
 * v21 (bug 4): salvar exige CONFIRMAÇÃO (modal) antes de efetivar.
 */

import { RepeatButtons } from '../lancamento';
import { repeatToStep, repeatFromStep, type Repeat } from '../../src/lib/repeat';
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen, Card, TextField, Select, Button, DateField, Segmented, SectionTitle } from '../../src/components/ui';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { ScopeConfirmDialog } from '../../src/components/ScopeConfirmDialog';
import { InstallmentPreview } from '../../src/components/InstallmentPreview';
import { MoneyInput } from '../../src/components/MoneyInput';
import { CategorySelect, type CategoryOption } from '../../src/components/CategorySelect';
import { useDataEffect } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { showToast } from '../../lib/toast';
import { formatBRL } from '../../src/lib/money';
import { todaySP } from '../../src/lib/dates';
import { ICONS } from '../../src/theme/icons';
import { loadAccounts, loadCards, loadCategories } from '../../src/lib/formOptions';

export default function PlanoEditScreen() {
  const { id, seq } = useLocalSearchParams<{ id: string; seq?: string }>();
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);

  const [loading, setLoading] = React.useState(true);
  const [type, setType] = React.useState<'EXPENSE' | 'INCOME'>('EXPENSE');
  const [description, setDescription] = React.useState('');
  const [categoryId, setCategoryId] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>('DIVIDE_TOTAL');
  const [modeOriginal, setModeOriginal] = React.useState<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>('DIVIDE_TOTAL');
  const [divideTotalCents, setDivideCents] = React.useState(0);
  const [fixedCents, setFixedCents] = React.useState(0);
  const [totalInst, setTotalInst] = React.useState('');
  const [firstPendingDue, setFirstPendingDue] = React.useState<string | null>(null);
  /** v87: valores originais carregados — o Salvar só envia o que o usuário
   *  MUDOU (o restante pode ter mudado em outra tela sem a gente saber). */
  const [divideOriginal, setDivideOriginal] = React.useState(0);
  const [fixedOriginal, setFixedOriginal] = React.useState(0);
  const [destino, setDestino] = React.useState<'ACCOUNT' | 'CARD'>('ACCOUNT');
  const [accountId, setAccountId] = React.useState<string | null>(null);
  const [cardId, setCardId] = React.useState<string | null>(null);

  const [accounts, setAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  const [cards, setCards] = React.useState<Array<{ id: string; label: string }>>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [paidCount, setPaidCount] = React.useState(0);
  const [pendingCount, setPendingCount] = React.useState(0);
  const [firstPendingSeq, setFirstPendingSeq] = React.useState<number | null>(null);
  const [totalInstOriginal, setTotalInstOriginal] = React.useState(0);

  // v56 — PARCELA-ALVO: a parcela aberta a partir do Fluxo (ou a 1ª em aberto).
  // Os campos "Valor" e "Vencimento" desta MESMA tela valem para ela; a confirmação
  // pergunta se a alteração é só nela ou nela e nas próximas (datas recalibradas).
  const seqNum = seq ? parseInt(String(seq), 10) : null;
  const [parcelSeq, setParcelSeq] = React.useState<number | null>(seqNum);
  const [targetDueOrig, setTargetDueOrig] = React.useState<string | null>(null);
  // v63 — frequência do parcelamento (Repetir): agora pode ser mudada numa parcelamento já salvo
  const [repeat, setRepeat] = React.useState<Repeat>('MENSAL');
  const [repeatOrig, setRepeatOrig] = React.useState<Repeat>('MENSAL');

  // v21 (bug 4): confirmação antes de salvar
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  // Administrar parcelas (esboço aprovado): antecipar as últimas em aberto —
  // mesmo serviço e mesmo fluxo da tela Parcelamentos (v65).
  const [antQtd, setAntQtd] = React.useState('1');
  const [antCents, setAntCents] = React.useState(0);
  const [antDate, setAntDate] = React.useState(todaySP());
  const [antAccountId, setAntAccountId] = React.useState<string | null>(null);
  const [antAccounts, setAntAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  const [antConfirmOpen, setAntConfirmOpen] = React.useState(false);
  const [antBusy, setAntBusy] = React.useState(false);
  /** Parcelas em aberto (sequência + valor) — alvo da antecipação. */
  const [pendings, setPendings] = React.useState<Array<{ sequence: number; amountCents: number }>>([]);

  useDataEffect(async (svc) => {
    const data = await svc.installments.getPlanEditData(id);
    if (!data) {
      showToast('Parcelamento não encontrado', 'err');
      router.back();
      return;
    }
    setType(data.anchor?.type === 'INCOME' ? 'INCOME' : 'EXPENSE');
    setDescription(data.anchor?.description ?? '');
    setCategoryId(data.anchor?.categoryId ?? null);
    setMode(data.plan.mode);
    setModeOriginal(data.plan.mode);
    {
      const rp = repeatFromStep(data.plan.step_months, data.plan.step_days);
      setRepeat(rp);
      setRepeatOrig(rp);
    }
    // v87 (BUG ALTA): o campo é "TOTAL RESTANTE" — o total do plano (plan.total_cents)
    // inclui as parcelas JÁ PAGAS. Pré-preencher com ele fazia o Salvar
    // redistribuir o valor INTEIRO entre as parcelas em aberto (as futuras
    // saíam dobradas). Agora o campo abre com o que ainda falta.
    const restante = data.installments
      .filter((i) => i.status === 'PENDING')
      .reduce((a, b) => a + b.amountCents, 0);
    setDivideCents(restante);
    setDivideOriginal(restante);
    setFixedCents(data.plan.fixed_amount_cents ?? 0);
    setFixedOriginal(data.plan.fixed_amount_cents ?? 0);
    // v117 — contagens reais: o serviço já devolve paidCount/pendingCount,
    // mas a tela nunca os carregava (ficava sempre 0). Planos que começam
    // na parcela atual (ex.: 12/46) têm as anteriores ao cadastro como
    // pagas: primeira sequência - 1.
    const firstSeq = data.installments.reduce((m, i) => Math.min(m, i.sequence), Infinity);
    const paidBefore = Number.isFinite(firstSeq) ? firstSeq - 1 : 0;
    setPaidCount(data.paidCount + paidBefore);
    setPendingCount(data.pendingCount);
    // v117 — total é o do plano (46), igual ao Fluxo, não a quantidade de
    // linhas (35): o plano começou na parcela 12.
    setTotalInst(String(data.plan.total_installments));
    setTotalInstOriginal(data.plan.total_installments);
    setFirstPendingDue(data.firstPending?.due_date ?? null);
    setFirstPendingSeq(data.firstPending?.sequence_number ?? null);
    const alvoSeq = seqNum ?? data.firstPending?.sequence_number ?? null;
    const alvo = alvoSeq != null ? data.installments.find((i) => i.sequence === alvoSeq && i.status === 'PENDING') : undefined;
    if (alvo) {
      setParcelSeq(alvo.sequence);
      setFirstPendingDue(alvo.dueDate);
      setTargetDueOrig(alvo.dueDate);
      if (data.plan.mode === 'FIXED_PER_MONTH') {
        setFixedCents(alvo.amountCents);
        setFixedOriginal(alvo.amountCents);
      }
    }
    // v117 — parcela tocada já paga: mostra o valor dela (o da tela), sem
    // virar alvo de edição (paga nunca muda).
    if (!alvo && seqNum != null && data.plan.mode === 'FIXED_PER_MONTH') {
      const tocada = data.installments.find((i) => i.sequence === seqNum);
      if (tocada) {
        setFixedCents(tocada.amountCents);
        setFixedOriginal(tocada.amountCents);
      }
    }
    if (data.plan.card_id) {
      setDestino('CARD');
      setCardId(data.plan.card_id);
    } else {
      setDestino('ACCOUNT');
      setAccountId(data.plan.account_id);
    }
    setPendings(
      data.installments
        .filter((i) => i.status === 'PENDING')
        .map((i) => ({ sequence: i.sequence, amountCents: i.amountCents }))
        .sort((a, b) => a.sequence - b.sequence)
    );
    setAntAccountId(data.plan.account_id ?? null);
    const [accs, cds, cats, antAccs] = await Promise.all([
      loadAccounts(svc.db),
      loadCards(svc.db),
      loadCategories(svc.db),
      // antecipação: só CONTA CORRENTE ativa paga (mesma regra de Parcelamentos)
      loadAccounts(svc.db, { checkingOnly: true }),
    ]);
    setAccounts(accs);
    setCards(cds);
    setCategories(cats);
    setAntAccounts(antAccs);
    setLoading(false);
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

  /** Parcela-alvo existe e está em aberto → a confirmação pergunta o escopo. */
  const temAlvo = parcelSeq != null && targetDueOrig != null && firstPendingSeq != null;

  // ---------- Administrar parcelas: antecipar as últimas em aberto ----------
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

  /** Erro de validação (ou null) antes de abrir a confirmação. */
  const validateAnt = (): string | null => {
    if (antQtdNum < 1) return 'Informe a quantidade de parcelas.';
    if (antQtdNum > pendingCount) return `Só há ${pendingCount} parcela(s) em aberto.`;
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
      // Atualiza só os contadores do plano (o formulário de edição não perde
      // o que o usuário já digitou) — a antecipação só tira parcelas do fim.
      const fresh = await services.installments.getPlanEditData(id);
      if (!fresh) {
        showToast('Plano quitado — sem parcelas em aberto');
        router.back();
        return;
      }
      setPendingCount(fresh.pendingCount);
      setTotalInstOriginal(fresh.plan.total_installments);
      setTotalInst(String(fresh.plan.total_installments));
      setPendings(
        fresh.installments
          .filter((i) => i.status === 'PENDING')
          .map((i) => ({ sequence: i.sequence, amountCents: i.amountCents }))
          .sort((a, b) => a.sequence - b.sequence)
      );
      if (!fresh.firstPending) {
        setFirstPendingDue(null);
        setFirstPendingSeq(null);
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

  const save = async (scope: 'ONE' | 'FROM_HERE' = 'FROM_HERE') => {
    setSaving(true);
    try {
      const n = parseInt(totalInst, 10);
      const patch: Parameters<typeof services.installments.updatePlanFields>[1] = {};
      if (description.trim()) patch.description = description.trim();
      patch.categoryId = categoryId;
      // v69: só envia o modo quando mudou — enviar sempre fazia o serviço
      // redistribuir todas as pendentes e apagar valores pontuais.
      if (mode !== modeOriginal) patch.mode = mode;

      const valueChanged = mode === 'FIXED_PER_MONTH' ? fixedCents !== fixedOriginal : divideTotalCents !== divideOriginal;
      const dueChanged = temAlvo && firstPendingDue != null && firstPendingDue !== targetDueOrig;
      // "Esta e as próximas" a partir da 1ª parcela em aberto = comportamento de sempre
      // (valores e vencimentos vão no mesmo updatePlanFields). Qualquer outra
      // combinação (parcela mais à frente, ou "só esta") é por PARCELA.
      const porParcela = temAlvo && !(scope === 'FROM_HERE' && parcelSeq === firstPendingSeq);
      if (porParcela && valueChanged && mode !== 'FIXED_PER_MONTH') {
        throw new Error('Para alterar o valor só desta parcela (ou a partir de uma parcela mais à frente), use o modo "Parcela fixa".');
      }
      if (!porParcela) {
        // v87: só envia o valor se o usuário MUDOU — assim o restante REAL
        // (que pode ter mudado em outra tela) é preservado.
        if (mode === 'FIXED_PER_MONTH') {
          if (fixedCents !== fixedOriginal) patch.fixedAmountCents = fixedCents;
        } else if (divideTotalCents !== divideOriginal) {
          patch.divideTotalCents = divideTotalCents;
        }
        // v69: só envia a data quando mudou — data igual não move nada.
        if (dueChanged && firstPendingDue) patch.firstPendingDueDate = firstPendingDue;
      }
      if (Number.isInteger(n) && n >= 1 && n !== totalInstOriginal) patch.totalInstallments = n;
      if (destino === 'ACCOUNT') {
        if (!accountId) throw new Error('Selecione a conta');
        patch.accountId = accountId;
        patch.cardId = null;
      } else {
        if (!cardId) throw new Error('Selecione o cartão');
        patch.cardId = cardId;
        patch.accountId = null;
      }
      // v63 — frequência primeiro: ela recalibra os vencimentos; os campos abaixo valem sobre a cadência nova
      if (repeat !== repeatOrig) {
        await services.installments.updateCadence(id, repeatToStep(repeat));
      }
      await services.installments.updatePlanFields(id, patch);
      if (porParcela && (valueChanged || dueChanged)) {
        await services.installments.updateParcel(id, parcelSeq as number, {
          amountCents: valueChanged ? fixedCents : undefined,
          dueDate: dueChanged ? (firstPendingDue as string) : undefined,
          scope,
        });
      }
      bump();
      router.replace('/fluxo');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  };

  const isIncome = type === 'INCOME';

  // Hero verde-escuro do esboço aprovado (mesmo padrão das outras telas).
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
        <Text className="text-2xl font-bold text-white" numberOfLines={1}>Alterar parcelamento</Text>
        <Text className="text-sm text-white/85 mt-0.5" numberOfLines={1}>
          {`${paidCount}/${totalInstOriginal || '?'} pagas · as alterações valem das parcelas em aberto em diante`}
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
          <Card className="gap-2 mb-3">
            <Text className="text-sm font-semibold text-slate-900">Repetir</Text>
            <RepeatButtons value={repeat} onChange={setRepeat} tone={isIncome ? 'emerald' : 'rose'} />
            {repeat !== repeatOrig ? (
              <Text className="text-xs text-slate-500">
                A frequência nova recalibra os vencimentos das parcelas em aberto, a partir da primeira delas.
              </Text>
            ) : null}
          </Card>
          <Card className="gap-3">
            <Segmented<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>
              value={mode}
              onChange={setMode}
              options={[
                { value: 'DIVIDE_TOTAL', label: 'Dividir total' },
                { value: 'FIXED_PER_MONTH', label: 'Parcela fixa' },
              ]}
              activeBg={isIncome ? 'bg-emerald-600' : 'bg-rose-600'}
            />
            <TextField label="Descrição" value={description} onChangeText={setDescription} placeholder="Ex.: Notebook" />
            <CategorySelect
              label="Categoria (opcional)"
              categories={categories}
              value={categoryId}
              onChange={setCategoryId}
              filter={isIncome ? 'CREDIT' : 'DEBIT'}
              allowEmpty
            />
          </Card>

          <Card className="gap-3 mt-3">
            <Text className="text-sm font-semibold text-slate-900">
              {temAlvo ? `Valor da parcela ${parcelSeq}/${totalInstOriginal || '?'}` : 'Valores — valem das parcelas em aberto em diante'}
            </Text>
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
          </Card>

          <Card className="gap-3 mt-3">
            <TextField label="Número de parcelas" value={totalInst} onChangeText={setTotalInst} keyboardType="numeric" placeholder="Ex.: 12" />
            <DateField
              label={temAlvo ? `Vencimento da parcela ${parcelSeq}` : 'Vencimento da 1ª parcela em aberto'}
              value={firstPendingDue ?? ''}
              onChange={(v) => setFirstPendingDue(v)}
            />
            {!temAlvo && !firstPendingSeq ? (
              <Text className="text-xs text-slate-500">Todas as parcelas já foram pagas.</Text>
            ) : null}
          </Card>

          <Card className="gap-3 mt-3">
            <Text className="text-sm font-semibold text-slate-900">Destino das parcelas em aberto</Text>
            <Segmented<'ACCOUNT' | 'CARD'>
              value={destino}
              onChange={setDestino}
              options={[
                { value: 'ACCOUNT', label: 'Conta' },
                { value: 'CARD', label: 'Cartão de crédito' },
              ]}
              activeBg={isIncome ? 'bg-emerald-600' : 'bg-rose-600'}
            />
            {destino === 'ACCOUNT' ? (
              <Select label="Conta" items={accounts} selectedId={accountId} onSelect={setAccountId} />
            ) : (
              <Select label="Cartão de crédito" items={cards} selectedId={cardId} onSelect={setCardId} />
            )}
          </Card>

          {/* Administrar parcelas (esboço aprovado) — antecipar as últimas
              em aberto; o pagamento vira despesa e o desconto fica gravado. */}
          {!isIncome && pendingCount > 0 ? (
            <>
              <SectionTitle large>Administrar parcelas</SectionTitle>
              <Card className="gap-3">
                <Text className="text-sm font-semibold text-slate-900">Antecipar as últimas parcelas</Text>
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
                  </>
                ) : null}
              </Card>
            </>
          ) : null}

          <View className="mt-4 gap-2">
            <Button label="Salvar alterações" onPress={() => setConfirmOpen(true)} loading={saving} bg={isIncome ? 'bg-emerald-600' : 'bg-rose-600'} />
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>

          <View className="mt-3">
            <Card className="gap-1.5">
              <Text className="text-xs font-semibold uppercase text-slate-500">Resumo</Text>
              <Text className="text-xs text-slate-500">
                {paidCount} paga(s) · {pendingCount} em aberto — a edição de valores/data/destino atinge apenas as em aberto; descrição e categoria valem para o parcelamento inteiro.
              </Text>
            </Card>
          </View>
        </>
      )}

      <ScopeConfirmDialog
        visible={confirmOpen}
        title="Confirmar alterações?"
        message={
          temAlvo
            ? `"${description.trim() || 'Parcelamento'}": alterar só a parcela ${parcelSeq} (as demais ficam como estão) ou ela e as próximas?\nParcelas pagas (${paidCount}) ficam intactas.`
            : `"${description.trim() || 'Parcelamento'}" será atualizado com os campos que você mudou.\nParcelas pagas (${paidCount}) ficam intactas.`
        }
        oneLabel={temAlvo ? 'Alterar esta parcela' : undefined}
        fromHereLabel={temAlvo ? 'Alterar esta e as próximas' : undefined}
        confirmLabel={temAlvo ? undefined : 'Salvar alterações'}
        onChoose={temAlvo ? (s) => save(s) : undefined}
        onConfirm={temAlvo ? undefined : () => save()}
        onClose={() => setConfirmOpen(false)}
      />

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
    </Screen>
  );
}
