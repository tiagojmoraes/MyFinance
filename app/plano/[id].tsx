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
 * "Administrar parcelas" (antecipar) saiu desta tela: agora é a tela
 * "Ajuste de parcelas", aberta pelo botão "Ajuste" (±) na parcela — no
 * Fluxo, na fatura ou dentro do consolidado (só linha parcelada).
 */

import { RepeatButtons } from '../lancamento';
import { repeatToStep, repeatFromStep, type Repeat } from '../../src/lib/repeat';
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen, Card, TextField, Select, Button, DateField, Segmented } from '../../src/components/ui';
import { ScopeConfirmDialog } from '../../src/components/ScopeConfirmDialog';
import { InstallmentPreview } from '../../src/components/InstallmentPreview';
import { MoneyInput } from '../../src/components/MoneyInput';
import { CategorySelect, type CategoryOption } from '../../src/components/CategorySelect';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { showToast } from '../../src/lib/toast';
import { formatBRL } from '../../src/lib/money';
import { ICONS } from '../../src/theme/icons';

export default function PlanoEditScreen() {
  const { id, seq } = useLocalSearchParams<{ id: string; seq?: string }>();
  const services = useServices();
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
  const [repeatYearly, setRepeatYearly] = React.useState(false);
  const [repeatYearlyOrig, setRepeatYearlyOrig] = React.useState(false);

  // v21 (bug 4): confirmação antes de salvar
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [transformando, setTransformando] = React.useState(false);
  const [jaGrupo, setJaGrupo] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  useDataEffect(async (svc) => {
    const data = await svc.installments.getPlanEditData(id);
    if (!data) {
      showToast('Parcelamento não encontrado', 'err');
      router.back();
      return;
    }
    setType(data.anchor?.type === 'INCOME' ? 'INCOME' : 'EXPENSE');
    setJaGrupo(!!data.plan.group_transaction_id);
    setDescription(data.anchor?.description ?? '');
    setCategoryId(data.anchor?.categoryId ?? null);
    setMode(data.plan.mode);
    setModeOriginal(data.plan.mode);
    {
      const rp = repeatFromStep(data.plan.step_months, data.plan.step_days);
      setRepeat(rp);
      setRepeatOrig(rp);
      setRepeatYearly(!!data.plan.repeat_yearly);
      setRepeatYearlyOrig(!!data.plan.repeat_yearly);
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
    const [accs, cds, cats] = await Promise.all([
      svc.form.loadAccounts(),
      svc.form.loadCards(),
      svc.form.loadCategories(),
    ]);
    setAccounts(accs);
    setCards(cds);
    setCategories(cats);
    setLoading(false);
  }, [id], 'plano', 0);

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
      if (repeatYearly !== repeatYearlyOrig) {
        await services.installments.setRepeatYearly(id, repeatYearly);
      }
      if (porParcela && (valueChanged || dueChanged)) {
        await services.installments.updateParcel(id, parcelSeq as number, {
          amountCents: valueChanged ? fixedCents : undefined,
          dueDate: dueChanged ? (firstPendingDue as string) : undefined,
          scope,
        });
      }
      bump();
      router.navigate('/fluxo');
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
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/'); }}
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
          {`Editando: ${description.trim() || 'Parcelamento'} · ${paidCount}/${totalInstOriginal || '?'} pagas`}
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
          {/* Folha única no padrão do Alterar lançamento (aprovado
              2026-12-30): valor protagonista, campos na mesma ordem,
              seleção e salvar em verde-escuro, aviso em bege. Só visual:
              mesmos campos e handlers de antes. */}
          <Card className="gap-3">
            {mode === 'FIXED_PER_MONTH' ? (
              <MoneyInput
                label={temAlvo ? `Valor da parcela ${parcelSeq}/${totalInstOriginal || '?'}` : 'Valor da parcela'}
                cents={fixedCents}
                onChangeCents={setFixedCents}
                accentTextClass={isIncome ? 'text-emerald-600' : 'text-rose-600'}
                large
              />
            ) : (
              <MoneyInput
                label="Total restante — parcelas em aberto"
                cents={divideTotalCents}
                onChangeCents={setDivideCents}
                accentTextClass={isIncome ? 'text-emerald-600' : 'text-rose-600'}
                large
              />
            )}
            <Segmented<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>
              value={mode}
              onChange={setMode}
              options={[
                { value: 'DIVIDE_TOTAL', label: 'Dividir total' },
                { value: 'FIXED_PER_MONTH', label: 'Parcela fixa' },
              ]}
              activeBg="bg-[#064E3B]"
            />
            <TextField label="Descrição" value={description} onChangeText={setDescription} placeholder="Ex.: Notebook" />
            <DateField
              label={temAlvo ? `Vencimento da parcela ${parcelSeq}` : 'Vencimento da 1ª parcela em aberto'}
              value={firstPendingDue ?? ''}
              onChange={(v) => setFirstPendingDue(v)}
              extenso
            />
            {!temAlvo && !firstPendingSeq ? (
              <Text className="text-xs text-slate-500">Todas as parcelas já foram pagas.</Text>
            ) : null}
            <CategorySelect
              label={isIncome ? 'Categoria de receita' : 'Categoria de despesa'}
              categories={categories}
              value={categoryId}
              onChange={setCategoryId}
              filter={isIncome ? 'CREDIT' : 'DEBIT'}
              allowEmpty
            />
            <TextField label="Número de parcelas" value={totalInst} onChangeText={setTotalInst} keyboardType="numeric" placeholder="Ex.: 12" />
            <View className="gap-1.5">
              <Text className="text-sm font-medium text-slate-500">Repetir</Text>
              <RepeatButtons value={repeat} onChange={setRepeat} tone="emerald" />
              <Segmented<'NAO' | 'SIM'>
                value={repeatYearly ? 'SIM' : 'NAO'}
                onChange={(v) => setRepeatYearly(v === 'SIM')}
                options={[
                  { value: 'NAO', label: 'Não repete' },
                  { value: 'SIM', label: 'Repetir o ciclo todo ano' },
                ]}
                activeBg="bg-[#064E3B]"
              />
              {repeat !== repeatOrig ? (
                <Text className="text-xs text-slate-500">
                  A frequência nova recalibra os vencimentos das parcelas em aberto, a partir da primeira delas.
                </Text>
              ) : null}
            </View>
            <View className="gap-1.5">
              <Text className="text-sm font-medium text-slate-500">Destino</Text>
              <Segmented<'ACCOUNT' | 'CARD'>
                value={destino}
                onChange={setDestino}
                options={[
                  { value: 'ACCOUNT', label: 'Conta' },
                  { value: 'CARD', label: 'Cartão de crédito' },
                ]}
                activeBg="bg-[#064E3B]"
              />
            </View>
            {destino === 'ACCOUNT' ? (
              <Select label="Conta" items={accounts} selectedId={accountId} onSelect={setAccountId} />
            ) : (
              <Select label="Cartão de crédito" items={cards} selectedId={cardId} onSelect={setCardId} />
            )}
            {mode === 'FIXED_PER_MONTH' ? (
              previewParcelas ? (
                <Text className="text-[13px] leading-5 text-[#92400E] bg-[#F5EEDD] border border-[#E7DCC3] rounded-xl px-3 py-2.5">{previewParcelas}</Text>
              ) : null
            ) : (
              <InstallmentPreview
                totalCents={divideTotalCents}
                count={Math.max(pendCountPreview, 0)}
                shortLast
                suffix={` — as ${paidCount} paga(s) ficam intactas.`}
                className="text-[13px] leading-5 text-[#92400E] bg-[#F5EEDD] border border-[#E7DCC3] rounded-xl px-3 py-2.5"
              />
            )}
          </Card>

          {destino === 'ACCOUNT' && !jaGrupo && parcelSeq != null ? (
            <View className="mt-4">
              <Button
                label="Transformar em consolidado"
                loading={transformando}
                bg="bg-[#064E3B]"
                onPress={async () => {
                  setTransformando(true);
                  try {
                    const headerId = await services.monthGroup.transformInstallment(id, parcelSeq);
                    bump();
                    router.replace({ pathname: '/grupo-mes/[id]', params: { id: headerId } });
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : String(err), 'err');
                  } finally {
                    setTransformando(false);
                  }
                }}
              />
              <Text className="text-xs text-slate-500 mt-1.5">
                Vale só para a parcela {parcelSeq}/{totalInstOriginal || '?'}: ela vira o card consolidado deste mês e você adiciona juros, multa ou um acordo dentro. Os outros meses continuam unitários.
              </Text>
            </View>
          ) : null}

          <View className="mt-4 gap-2">
            <Button label="Salvar alterações" onPress={() => setConfirmOpen(true)} loading={saving} bg="bg-[#064E3B]" />
            <Button label="Cancelar" variant="outline" onPress={() => router.back()} />
          </View>

          <Text className="text-xs text-slate-500 mt-3">
            Resumo: {paidCount} paga(s) · {pendingCount} em aberto — a edição de valores/data/destino atinge apenas as em aberto; descrição e categoria valem para o parcelamento inteiro.
          </Text>
        </>
      )}

      <ScopeConfirmDialog
        visible={confirmOpen}
        title="Confirmar alterações?"
        tone={isIncome ? 'income' : 'expense'}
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

    </Screen>
  );
}
