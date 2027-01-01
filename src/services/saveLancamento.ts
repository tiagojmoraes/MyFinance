/**
 * v90 — o `save` do lançamento morava em app/lancamento.tsx (~500 linhas,
 * validação + 4 ramos). Agora a tela fica com os estados do formulário e o
 * JSX, e passa uma "intenção" para cá: `saveLancamento(services, input)`.
 * A validação virou funções pequenas por ramo, que devolvem a primeira
 * mensagem de erro em vez de dar `throw` no meio do fluxo.
 */
import type { Services } from './index';
import type { TxKind } from '../theme';
import { repeatToStep, type Repeat } from '../lib/repeat';
import { todaySP, monthOf, dayInMonth, lastDayNumberOf } from '../lib/dates';

export type Modality = 'AVISTA' | 'FIXO' | 'PARCELADO';

/** v10: linha do consolidado — direção EXPLÍCITA (Débito/Crédito) + modalidade
 *  À vista / Fixo / Parcelado (mesmo comportamento das demais formas) + CATEGORIA
 *  por linha (v10 — vale para débito e para crédito).
 *  À vista = linha do grupo; Fixo = conta fixa; Parcelado = plano (só débito).
 *  v13 (bug 1.C): linhas Fixo/Parcelado escolhem o DESTINO — a CONTA do grupo
 *  ou um CARTÃO DE CRÉDITO (parcelas/ocorrências vão para a FATURA do cartão).
 *  v21 (melhoria 1): linha PARCELADO ganha o seletor de CÁLCULO — "Dividir
 *  total" (reparte o valor entre as parcelas) ou "Parcela fixa" (repete o
 *  valor informado por mês) — igual ao Parcelado do formulário simples.
 *  v69: linha Fixo/Parcelado ganha o PRÓPRIO "Repetir" em BOTÕES (cores da
 *  direção da linha — débito rose / crédito emerald). */
export interface ConsolidatedLine {
  key: number;
  dir: 'DEBIT' | 'CREDIT';
  description: string;
  cents: number;
  modality: 'AVISTA' | 'FIXO' | 'PARCELADO';
  parcelas: string;
  /** v52: "Parcela atual" da linha parcelada (vazio = 1) — parcelamento já em andamento. */
  parcelaAtual?: string;
  categoryId: string | null;
  /** v13: destino da linha Fixo/Parcelado (À vista fica sempre na conta do grupo). */
  target: 'ACCOUNT' | 'CARD';
  cardId: string | null;
  /** v21 (melhoria 1): modo de cálculo da linha parcelada. */
  planMode: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH';
  /** v26: "mês da fatura" escolhido para linha Fixo/Parcelado no CARTÃO (null = sugerido pelo fechamento). */
  invoiceMonth: string | null;
  /** v69: cadência "Repetir" da linha (Fixo/Parcelado). */
  repeat: Repeat;
  repeatYearly?: boolean;
  persistedRepeatYearly?: boolean;
  persistedId?: string;
  persistedKind?: 'AVISTA' | 'FIXO' | 'PARCELADO';
  persistedPlanId?: string;
  persistedAnchorId?: string;
  persistedDir?: 'DEBIT' | 'CREDIT';
  persistedModality?: Modality;
  persistedTarget?: 'ACCOUNT' | 'CARD';
  persistedCardId?: string | null;
  persistedPlanMode?: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH';
  persistedParcelas?: string;
  persistedRepeat?: Repeat;
  persistedCents?: number;
  /** v167: valor da linha NO MÊS VISTO quando a edição abriu (ocorrência da
   *  fixa / parcela do mês) — é o que o campo mostra e a base para saber se
   *  o usuário MUDOU o valor. Sem ele, um valor pontual do mês seria
   *  confundido com o valor do esquema (regra / total do plano). */
  persistedMonthCents?: number;
  pendingInstallments?: number;
  paidCents?: number;
}

/** v52 — parcela inicial da linha parcelada (vazio/inválido = 1). */
export function lineStartSeq(l: { parcelas: string; parcelaAtual?: string }): number {
  const n = parseInt(l.parcelas, 10);
  const a = (l.parcelaAtual ?? '').trim() === '' ? 1 : parseInt(l.parcelaAtual as string, 10);
  return Number.isInteger(a) && a >= 1 && (!Number.isInteger(n) || a <= n) ? a : 1;
}

export function lineStartError(l: { parcelas: string; parcelaAtual?: string }): string | null {
  const n = parseInt(l.parcelas, 10);
  const raw = (l.parcelaAtual ?? '').trim();
  if (raw === '') return null;
  const a = parseInt(raw, 10);
  if (!Number.isInteger(a) || a < 1) return 'A parcela atual precisa ser 1 ou mais';
  if (Number.isInteger(n) && a > n) return 'A parcela atual não pode ser maior que o número de parcelas';
  return null;
}

// ---------------------------------------------------------------------------
// Validação — uma função pura por ramo; devolve a 1ª mensagem de erro ou null.
// `lines` já vem filtrado (só linhas com valor maior que zero).
// ---------------------------------------------------------------------------

export function validateTransfer(cents: number, fromId: string | null, toId: string | null): string | null {
  if (cents <= 0) return 'Informe um valor maior que zero';
  if (!fromId || !toId) return 'Selecione origem e destino';
  if (fromId === toId) return 'Origem e destino devem ser diferentes';
  return null;
}

export function validateGroupEditLines(lines: ConsolidatedLine[], groupDescription: string, accountId: string | null): string | null {
  if (lines.length === 0) return 'Adicione ao menos uma linha com valor maior que zero';
  if (!groupDescription.trim()) return 'Informe a Descrição do Grupo Geral';
  for (const l of lines) {
    if (!l.description.trim()) return 'Informe a descrição de cada linha';
    if (l.modality === 'PARCELADO' && (!Number.isInteger(parseInt(l.parcelas, 10)) || parseInt(l.parcelas, 10) < 2)) {
      return 'Informe o número de parcelas (2 ou mais) nas linhas parceladas';
    }
    if (l.modality === 'PARCELADO' && !l.persistedId) {
      const e = lineStartError(l);
      if (e) return e;
    }
    if (l.modality !== 'AVISTA' && l.target === 'CARD' && !l.cardId) {
      return `A linha "${l.description.trim()}" vai para o CARTÃO — selecione o cartão de crédito`;
    }
    if (l.persistedKind && l.modality !== l.persistedModality) {
      return 'Para mudar o tipo de uma linha existente, exclua-a e adicione uma nova linha.';
    }
    // v63: a FREQUÊNCIA (Repetir) agora pode ser mudada em linha existente.
    if (l.persistedKind === 'FIXO' &&
        (l.dir !== l.persistedDir || l.target !== l.persistedTarget || l.cardId !== l.persistedCardId)) {
      return 'Em uma linha fixa existente, altere descrição, valor, categoria ou frequência. Para mudar o lado (débito/crédito) ou o destino, exclua-a e adicione outra.';
    }
    if (l.persistedKind === 'PARCELADO' && l.dir !== l.persistedDir) {
      return 'Em uma linha parcelada existente, o lado (débito/crédito) não pode ser alterado.';
    }
    if (l.persistedKind === 'PARCELADO' && (l.pendingInstallments ?? 0) === 0 &&
        (l.cents !== l.persistedCents || l.planMode !== l.persistedPlanMode ||
         l.parcelas !== l.persistedParcelas || l.dir !== l.persistedDir ||
         l.target !== l.persistedTarget || l.cardId !== l.persistedCardId)) {
      return 'Este parcelamento não tem parcelas em aberto; só descrição, categoria e data podem ser alteradas.';
    }
    // v167: a checagem "valor total > pagas" saiu — o campo da linha
    // parcelada agora é a PARCELA DO MÊS, não o total do plano (uma parcela
    // de R$ 1.750,00 é menor que R$ 3.500,00 já pagos e nem por isso é
    // inválida). O restante novo (parcela × restantes) é sempre > 0, pois
    // o campo é > 0 e há parcelas em aberto neste ramo.
  }
  const usesAccount = lines.some((l) => l.modality === 'AVISTA' || l.target === 'ACCOUNT');
  if (usesAccount && !accountId) return 'Selecione a conta do grupo';
  return null;
}

export function validateGroupCreateLines(lines: ConsolidatedLine[], groupDescription: string, accountId: string | null): string | null {
  if (lines.length === 0) return 'Adicione ao menos uma linha com valor maior que zero';
  if (!groupDescription.trim()) return 'Informe a Descrição do Grupo Geral';
  for (const l of lines) {
    if (!l.description.trim()) return 'Informe a descrição de cada linha';
    if (l.modality === 'PARCELADO') {
      // v14 (bug 2): PARCELADO vale para DÉBITO (despesa) e para CRÉDITO
      // (receita parcelada). Em conta: parcela como crédito; no cartão:
      // item negativo na fatura (abate o total).
      const n = parseInt(l.parcelas, 10);
      if (!Number.isInteger(n) || n < 2) return 'Informe o número de parcelas (2 ou mais) nas linhas parceladas';
      const e = lineStartError(l);
      if (e) return e;
      if (l.target === 'CARD' && !l.cardId) return `A linha "${l.description.trim()}" vai para o CARTÃO — selecione o cartão de crédito`;
    }
    if (l.modality === 'FIXO' && l.target === 'CARD' && !l.cardId) {
      return `A linha "${l.description.trim()}" vai para o CARTÃO — selecione o cartão de crédito`;
    }
  }
  // v13 (bug 1.C): a CONTA do grupo só é exigida quando alguém de fato
  // usa a conta (linhas À vista e Fixo/Parcelado com destino CONTA).
  // Grupo só com Fixo/Parcelado no CARTÃO DE CRÉDITO salva sem conta.
  const usesAccount = lines.some((l) => l.modality === 'AVISTA' || l.target === 'ACCOUNT');
  if (!accountId && usesAccount) return 'Selecione a conta do grupo';
  return null;
}

export function validateFixedCreate(description: string, target: 'ACCOUNT' | 'CARD', cardId: string | null, accountId: string | null): string | null {
  if (!description.trim()) return 'Informe a descrição';
  if (target === 'CARD' && !cardId) return 'Selecione o cartão';
  if (target !== 'CARD' && !accountId) return 'Selecione a conta';
  return null;
}

export function validateInstallmentCreate(installments: string, atualOk: boolean, description: string, target: 'ACCOUNT' | 'CARD', cardId: string | null, accountId: string | null): string | null {
  const n = parseInt(installments, 10);
  if (!Number.isInteger(n) || n < 2) return 'Informe o número de parcelas (2 ou mais)';
  if (!atualOk) return `A parcela atual deve estar entre 1 e ${n}`;
  if (!description.trim()) return 'Informe a descrição';
  if (target === 'CARD' && !cardId) return 'Selecione o cartão';
  if (target !== 'CARD' && !accountId) return 'Selecione a conta';
  return null;
}

export function validateAvistaCreate(description: string, kind: TxKind, target: 'ACCOUNT' | 'CARD', cardId: string | null, accountId: string | null): string | null {
  if (!description.trim()) return 'Informe a descrição.';
  if (target === 'ACCOUNT' && !accountId) return 'Selecione a conta';
  if (target !== 'ACCOUNT' && !cardId) return 'Selecione o cartão';
  if (target !== 'ACCOUNT' && kind === 'INCOME') return 'Receita não se aplica a cartão';
  return null;
}

// ---------------------------------------------------------------------------
// Persistência
// ---------------------------------------------------------------------------

export interface SaveLancamentoInput {
  kind: TxKind;
  modality: Modality;
  target: 'ACCOUNT' | 'CARD';
  editId: string | null;
  editKind: 'SIMPLE' | 'CONSOLIDATED' | null;
  date: string;
  description: string;
  cents: number;
  categoryId: string | null;
  accountId: string | null;
  cardId: string | null;
  invoiceMonth: string | null;
  repeat: Repeat;
  repeatYearly?: boolean;
  installments: string;
  atualParc: number;
  atualOk: boolean;
  planMode: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH';
  fromId: string | null;
  toId: string | null;
  msgId: string | null;
  wishId: string | null;
  groupDescription: string;
  lines: ConsolidatedLine[];
  deletedGroupLines: ConsolidatedLine[];
  groupScope: 'ONE' | 'FROM_HERE';
  /** v125 — conta fixa simples em edição: id da regra e escopo escolhido na confirmação. */
  editRuleId?: string | null;
  recurrenceScope?: 'ONE' | 'FROM_HERE';
  /** Mês que o Fluxo mostrava ao abrir (params.month) — null = mês do cabeçalho. */
  viewMonth: string | null;
  attachNfceNote: (txId: string) => Promise<void>;
  /** Chamado ao final com sucesso (tela faz bump + volta para o Fluxo). */
  onSaved: () => void;
}

/**
 * v64 — CRONOLOGIA do consolidado: linha NOVA adicionada olhando para um mês posterior
 * ao de origem do grupo só passa a valer a partir DESSE mês (antes nascia na data de
 * origem e "voltava para o passado"). `viewMonth` = mês que o Fluxo mostrava.
 */
async function createGroupLines(
  services: Services,
  form: { date: string; accountId: string | null },
  groupId: string,
  groupLines: ConsolidatedLine[],
  viewMonth?: string
): Promise<void> {
  const { date, accountId } = form;
  const origMonth = date.slice(0, 7);
  const startMonth = viewMonth && viewMonth > origMonth ? viewMonth : origMonth;
  const lineYmd =
    startMonth > origMonth
      ? dayInMonth(startMonth, Math.min(parseInt(date.slice(8, 10), 10), lastDayNumberOf(startMonth)))
      : date;
  const avista = groupLines.filter((l) => l.modality === 'AVISTA');
  const fixas = groupLines.filter((l) => l.modality === 'FIXO');
  const parceladas = groupLines.filter((l) => l.modality === 'PARCELADO');
  const usesAccount = avista.length > 0 || [...fixas, ...parceladas].some((l) => l.target === 'ACCOUNT');
  if (!accountId && usesAccount) throw new Error('Selecione a conta do grupo');

  if (avista.length > 0 && startMonth > origMonth) {
    throw new Error('A linha À vista pertence ao mês de origem do grupo. Neste mês, adicione a linha como Fixa ou Parcelada para valer daqui em diante.');
  }
  if (avista.length > 0) {
    await services.transactions.addAvistaLinesToGroup(groupId, {
      date,
      accountId: accountId!,
      lines: avista.map((l) => ({
        direction: l.dir,
        description: l.description.trim(),
        amountCents: l.cents,
        categoryId: l.categoryId,
      })),
    });
  }

  for (const l of fixas) {
    await services.recurrences.createRule({
      description: l.description.trim(),
      type: l.dir === 'CREDIT' ? 'INCOME' : 'EXPENSE',
      amountCents: l.cents,
      dayOfMonth: parseInt(date.slice(8, 10), 10),
      startDate: lineYmd,
      accountId: l.target === 'CARD' ? null : accountId,
      cardId: l.target === 'CARD' ? l.cardId : null,
      categoryId: l.categoryId,
      groupTransactionId: groupId,
      invoiceMonth: l.target === 'CARD' ? l.invoiceMonth ?? undefined : undefined,
      ...repeatToStep(l.repeat),
    });
  }
  if (fixas.length > 0) {
    await services.recurrences.runDueRecurrences();
    await services.recurrences.runForecast();
  }

  for (const l of parceladas) {
    const count = parseInt(l.parcelas, 10);
    const planBase = l.planMode === 'FIXED_PER_MONTH'
      ? { mode: 'FIXED_PER_MONTH' as const, fixedAmountCents: l.cents, totalInstallments: count }
      : { mode: 'DIVIDE_TOTAL' as const, totalCents: l.cents, totalInstallments: count };
    await services.installments.createPlan({
      description: l.description.trim(),
      ...planBase,
      startSequence: lineStartSeq(l),
      firstDueDate: lineYmd,
      purchaseDate: lineYmd,
      categoryId: l.categoryId,
      accountId: l.target === 'ACCOUNT' ? accountId : null,
      cardId: l.target === 'CARD' ? l.cardId : null,
      type: l.dir === 'CREDIT' ? 'INCOME' : 'EXPENSE',
      groupTransactionId: groupId,
      firstInvoiceMonth: l.invoiceMonth ?? undefined,
      ...repeatToStep(l.repeat),
    });
  }
}

/** Executa o save: valida (1ª mensagem de erro) e persiste. Lança Error. */
export async function saveLancamento(services: Services, input: SaveLancamentoInput): Promise<void> {
  const {
    kind, modality, target, editId, editKind, date, description, cents, categoryId,
    accountId, cardId, invoiceMonth, repeat, repeatYearly, installments, atualParc, atualOk, planMode,
    fromId, toId, msgId, wishId, groupDescription, lines, deletedGroupLines,
    groupScope, viewMonth, attachNfceNote, onSaved,
    editRuleId, recurrenceScope,
  } = input;
  const fail = (msg: string | null): void => {
    if (msg) throw new Error(msg);
  };

  // ---------- v9/v10: ALTERAR — v21 (bug 4): só chega aqui após confirmação ----------
  if (editId) {
    if (editKind === 'CONSOLIDATED') {
      const valid = lines.filter((l) => l.cents > 0);
      fail(validateGroupEditLines(valid, groupDescription, accountId));

      await services.db.transactionAsync(async () => {
        // A tela traduz a data para o mês do cabeçalho (âncora) + dia novo.
        // A LINHA mora no mês visto: usar `date` nela jogava a ocorrência de
        // dez/2026 para dez/2027 e o lançamento sumia do Fluxo.
        const groupMonth = viewMonth && /^\d{4}-\d{2}$/.test(viewMonth) ? viewMonth : date.slice(0, 7);
        const newDay = parseInt(date.slice(8, 10), 10);
        const lineDate = dayInMonth(groupMonth, Math.min(newDay, lastDayNumberOf(groupMonth)));
        const headerAntes = await services.db.getFirstAsync<{ occurred_on: string }>(
          'SELECT occurred_on FROM transactions WHERE id = ?', [editId]);
        const dateChanged = headerAntes != null && parseInt(headerAntes.occurred_on.slice(8, 10), 10) !== newDay;
        await services.transactions.updateGroupHeader(editId, {
          description: groupDescription,
          date,
          // Sem propagação cega: cada linha move pela regra do escopo abaixo.
          propagateDate: false,
        });
        for (const l of valid) {
          if (l.persistedKind === 'AVISTA' && l.persistedId) {
            await services.transactions.updateSimple(l.persistedId, {
              type: l.dir === 'CREDIT' ? 'INCOME' : 'EXPENSE',
              description: l.description,
              amountCents: l.cents,
              // À vista mora no mês de origem: só anda editando esse mês.
              date: dateChanged && groupMonth === date.slice(0, 7) ? lineDate : undefined,
              categoryId: l.categoryId,
              accountId: accountId ?? undefined,
            });
          } else if (l.persistedKind === 'FIXO' && l.persistedId) {
            // v62 — ESCOPO do consolidado (escolhido na confirmação). O mês é o
            // que o Fluxo estava mostrando (antes valia do mês de HOJE em diante).
            // v167 — o campo mostra o valor DO MÊS (ocorrência), não o da regra:
            // sem mudança de valor, o valor NÃO é regravado (só descrição,
            // categoria e dia) — senão "Só este lançamento" apagaria um valor
            // pontual do mês e "Este e os próximos" espalharia esse valor
            // pontual para a regra.
            const valorMudou = l.persistedMonthCents == null || l.cents !== l.persistedMonthCents;
            if (groupScope === 'ONE') {
              await services.recurrences.updateOccurrence(l.persistedId, groupMonth, {
                description: l.description,
                amountCents: valorMudou ? l.cents : undefined,
                categoryId: l.categoryId,
                date: dateChanged ? lineDate : undefined,
              });
            } else {
              await services.recurrences.updateRule(l.persistedId, {
                description: l.description,
                amountCents: valorMudou ? l.cents : undefined,
                dayOfMonth: dateChanged ? newDay : undefined,
                categoryId: l.categoryId,
                fromMonth: groupMonth,
              });
            }
            // v63 — frequência nova (vale deste mês em diante, independente do escopo)
            if (l.repeat !== l.persistedRepeat) {
              await services.recurrences.updateCadence(l.persistedId, repeatToStep(l.repeat), groupMonth);
            }
          } else if (l.persistedKind === 'PARCELADO' && l.persistedPlanId) {
            if ((l.pendingInstallments ?? 0) > 0) {
              const newMode = l.planMode;
              // v62 — "Parcela fixa" mantida: o valor da parcela segue o ESCOPO
              // (só a parcela deste mês, ou ela e as próximas) via updateParcel.
              const porParcela = newMode === 'FIXED_PER_MONTH' && l.persistedPlanMode === 'FIXED_PER_MONTH';
              // v167 — o campo é a PARCELA DO MÊS, não o total do plano: a
              // mudança é medida contra o valor do mês que a tela abriu.
              const valorMudou =
                l.persistedMonthCents == null
                  ? l.cents !== l.persistedCents
                  : l.cents !== l.persistedMonthCents;
              // v167 — "Dividir total": o RESTANTE do plano passa a ser o valor
              // do mês × parcelas restantes (redividido pelas restantes, resto
              // na última — a mesma conta do Fluxo). A contagem de restantes
              // acompanha a mudança no nº de parcelas (pagas nunca mudam).
              const pendingAntes = l.pendingInstallments ?? 0;
              const totalAntes = parseInt(l.persistedParcelas ?? '', 10);
              const totalNovo = parseInt(l.parcelas, 10);
              const restantes =
                Number.isInteger(totalAntes) && Number.isInteger(totalNovo)
                  ? Math.max(pendingAntes + (totalNovo - totalAntes), 0)
                  : pendingAntes;
              await services.installments.updatePlanFields(l.persistedPlanId, {
                description: l.description,
                categoryId: l.categoryId,
                purchaseDate: dateChanged ? date : undefined,
                // v69: só envia modo e nº de parcelas quando mudaram — enviar
                // sempre fazia o serviço redistribuir tudo e apagar valores
                // pontuais da parcela do mês.
                mode: newMode !== l.persistedPlanMode ? newMode : undefined,
                divideTotalCents: newMode === 'DIVIDE_TOTAL' && (newMode !== l.persistedPlanMode || valorMudou) && restantes > 0
                  ? l.cents * restantes
                  : undefined,
                fixedAmountCents: newMode === 'FIXED_PER_MONTH' && !porParcela && (newMode !== l.persistedPlanMode || valorMudou) ? l.cents : undefined,
                totalInstallments: l.parcelas !== l.persistedParcelas ? parseInt(l.parcelas, 10) : undefined,
                accountId: l.target === 'ACCOUNT' ? accountId : null,
                cardId: l.target === 'CARD' ? l.cardId : null,
              });
              if ((porParcela && valorMudou) || dateChanged) {
                const doMes = await services.db.getFirstAsync<{ sequence_number: number }>(
                  "SELECT sequence_number FROM installments WHERE plan_id = ? AND status != 'CANCELED' AND substr(due_date, 1, 7) = ? ORDER BY due_date LIMIT 1",
                  [l.persistedPlanId, groupMonth]
                );
                const seqAlvo = doMes?.sequence_number
                  ?? (porParcela && valorMudou
                    ? (await services.db.getFirstAsync<{ sequence_number: number }>(
                        "SELECT MIN(sequence_number) AS sequence_number FROM installments WHERE plan_id = ? AND status = 'PENDING'",
                        [l.persistedPlanId]
                      ))?.sequence_number
                    : undefined);
                if (seqAlvo != null) {
                  await services.installments.updateParcel(l.persistedPlanId, seqAlvo, {
                    amountCents: porParcela && valorMudou ? l.cents : undefined,
                    dueDate: dateChanged && doMes ? lineDate : undefined,
                    scope: groupScope,
                  });
                }
              }
              if (l.repeat !== l.persistedRepeat) {
                await services.installments.updateCadence(l.persistedPlanId, repeatToStep(l.repeat));
              }
              if (!!l.repeatYearly !== !!l.persistedRepeatYearly) {
                await services.installments.setRepeatYearly(l.persistedPlanId, !!l.repeatYearly);
              }
              if (l.persistedAnchorId) {
                await services.db.runAsync('UPDATE transactions SET category_id = ? WHERE id = ?', [l.categoryId, l.persistedAnchorId]);
              }
            } else {
              if (l.persistedAnchorId) {
                await services.db.runAsync(
                  'UPDATE transactions SET description = ?, category_id = ?, occurred_on = COALESCE(?, occurred_on) WHERE id = ?',
                  [l.description, l.categoryId, dateChanged ? date : null, l.persistedAnchorId]
                );
                // Movimento da âncora acompanha a data (rodada 3: sem
                // isso, só o reparo global realinhava depois). Parcela
                // e pagamento de fatura têm data própria — fora.
                if (dateChanged) {
                  await services.db.runAsync(
                    `UPDATE financial_moves SET effective_date = ?
                      WHERE transaction_id = ? AND installment_id IS NULL AND invoice_payment_id IS NULL`,
                    [date, l.persistedAnchorId]
                  );
                }
              }
            }
          }
        }

        for (const l of deletedGroupLines) {
          if (l.persistedKind === 'AVISTA') {
            await services.transactions.deleteConsolidatedLine(editId, l.persistedId!);
          } else if (l.persistedKind === 'FIXO') {
            // v64 — a linha sai a partir do mês VISTO (antes: de hoje), preservando o passado
            await services.recurrences.excludeFrom(
              l.persistedId!,
              groupMonth >= monthOf(todaySP()) ? dayInMonth(groupMonth, 1) : todaySP()
            );
          } else if (l.persistedKind === 'PARCELADO' && l.persistedPlanId) {
            // v64 — cancela a partir da 1ª parcela em aberto do mês visto em diante
            const desde = groupMonth >= monthOf(todaySP()) ? dayInMonth(groupMonth, 1) : '0000-01-01';
            const firstOpen = await services.db.getFirstAsync<{ sequence_number: number }>(
              "SELECT MIN(sequence_number) AS sequence_number FROM installments WHERE plan_id = ? AND status = 'PENDING' AND due_date >= ?",
              [l.persistedPlanId, desde]
            );
            if (firstOpen?.sequence_number != null) {
              await services.installments.cancelFromSequence(l.persistedPlanId, firstOpen.sequence_number);
            }
            // v64 — só solta o plano do grupo se NÃO sobrou parcela (paga ou anterior ao mês
            // visto): as que ficaram continuam aparecendo no grupo nos meses em que existiram.
            const sobrou = await services.db.getFirstAsync<{ n: number }>(
              "SELECT COUNT(*) AS n FROM installments WHERE plan_id = ? AND status IN ('PENDING', 'PAID')",
              [l.persistedPlanId]
            );
            if (!sobrou || sobrou.n === 0) {
              await services.db.runAsync(
                'UPDATE installment_plans SET group_transaction_id = NULL WHERE id = ?',
                [l.persistedPlanId]
              );
            }
          }
        }

        await createGroupLines(services, { date, accountId }, editId, valid.filter((l) => !l.persistedId), groupMonth);
        // Cabeçalho recalculado do grupo INTEIRO no banco (filhos + regras
        // + planos, inclusive linhas fora da tela deste mês) — nunca da
        // soma das linhas visíveis, que é o valor do mês visto.
        const esquema = await services.db.getFirstAsync<{ debits: number; credits: number }>(
          `SELECT
             (SELECT COALESCE(SUM(amount_cents),0) FROM transactions WHERE parent_transaction_id = ? AND type = 'EXPENSE' AND status != 'VOIDED')
           + (SELECT COALESCE(SUM(amount_cents),0) FROM recurrence_rules WHERE group_transaction_id = ? AND type = 'EXPENSE')
           + (SELECT COALESCE(SUM(CASE WHEN p.mode = 'FIXED_PER_MONTH' THEN COALESCE(p.fixed_amount_cents,0) ELSE COALESCE(p.total_cents,0) END),0)
                FROM installment_plans p LEFT JOIN transactions t ON t.id = p.original_transaction_id
               WHERE p.group_transaction_id = ? AND COALESCE(t.type,'EXPENSE') != 'INCOME') AS debits,
             (SELECT COALESCE(SUM(amount_cents),0) FROM transactions WHERE parent_transaction_id = ? AND type = 'INCOME' AND status != 'VOIDED')
           + (SELECT COALESCE(SUM(amount_cents),0) FROM recurrence_rules WHERE group_transaction_id = ? AND type = 'INCOME')
           + (SELECT COALESCE(SUM(CASE WHEN p.mode = 'FIXED_PER_MONTH' THEN COALESCE(p.fixed_amount_cents,0) ELSE COALESCE(p.total_cents,0) END),0)
                FROM installment_plans p LEFT JOIN transactions t ON t.id = p.original_transaction_id
               WHERE p.group_transaction_id = ? AND COALESCE(t.type,'EXPENSE') = 'INCOME') AS credits`,
          [editId, editId, editId, editId, editId, editId]
        );
        if (esquema && esquema.debits + esquema.credits > 0) {
          await services.db.runAsync(
            'UPDATE transactions SET amount_cents = ?, type = ? WHERE id = ?',
            [esquema.debits + esquema.credits, esquema.debits >= esquema.credits ? 'EXPENSE' : 'INCOME', editId]
          );
        }
      });
    } else if (recurrenceScope === 'FROM_HERE' && editRuleId) {
      // v125 — CONTA FIXA "Este e os próximos": a alteração vale da
      // competência editada em diante (updateRule já sabe trocar o destino;
      // o mês já pago fica onde está).
      const fromMonth = viewMonth && /^\d{4}-\d{2}$/.test(viewMonth) ? viewMonth : date.slice(0, 7);
      const day = parseInt(date.slice(8, 10), 10);
      const ocorrencia = await services.db.getFirstAsync<{ amount_cents: number; occurred_on: string }>(
        'SELECT amount_cents, occurred_on FROM transactions WHERE id = ?', [editId]);
      await services.recurrences.updateRule(editRuleId, {
        // Sem mexer no valor/data da tela, não espalha o pontual para a regra.
        amountCents: ocorrencia && cents === ocorrencia.amount_cents ? undefined : cents,
        dayOfMonth: ocorrencia && date === ocorrencia.occurred_on
          ? undefined
          : Number.isInteger(day) && day >= 1 && day <= 31 ? day : undefined,
        description,
        categoryId,
        ...(target === 'ACCOUNT' && accountId
          ? { accountId, cardId: null }
          : target === 'CARD' && cardId
            ? { accountId: null, cardId }
            : {}),
        fromMonth,
      });
      if (date.slice(0, 7) !== fromMonth) {
        await services.transactions.updateSimple(editId, { date });
        await services.recurrences.reanchorToOccurrence(editRuleId, editId);
      }
    } else {
      // v80 — CONTA FIXA "Só este": a edição da ocorrência vale SÓ para este
      // lançamento (a regra e os meses seguintes NÃO mudam).
      await services.transactions.updateSimple(editId, {
        description,
        amountCents: cents,
        date,
        categoryId,
        // v40 — transferência: a origem editada é fromId (antes ia accountId, vazio)
        accountId: (kind === 'TRANSFER' ? fromId : accountId) ?? undefined,
        toAccountId: toId ?? undefined,
        referenceMonth: target === 'CARD' && kind !== 'TRANSFER' && invoiceMonth ? invoiceMonth : undefined,
      });
    }
    onSaved();
    return;
  }

  if (kind === 'TRANSFER') {
    fail(validateTransfer(cents, fromId, toId));
    await services.transactions.createTransfer({
      description: description.trim() || 'Transferência',
      amountCents: cents,
      date,
      fromAccountId: fromId!,
      toAccountId: toId!,
    });
  } else if (kind === 'CONSOLIDATED') {
    const valid = lines.filter((l) => l.cents > 0);
    fail(validateGroupCreateLines(valid, groupDescription, accountId));

    const avista = valid.filter((l) => l.modality === 'AVISTA');
    const fixo = valid.filter((l) => l.modality === 'FIXO');
    const parceladas = valid.filter((l) => l.modality === 'PARCELADO');
    const usesAccount =
      avista.length > 0 || [...fixo, ...parceladas].some((l) => l.target === 'ACCOUNT');
    // v10: cada linha leva a própria CATEGORIA (débito ou crédito)
    const debitAll = valid.filter((l) => l.dir === 'DEBIT').reduce((a, b) => a + b.cents, 0);
    const creditAll = valid.filter((l) => l.dir === 'CREDIT').reduce((a, b) => a + b.cents, 0);
    // v87 (BUG MÉDIA): grupo + fixas + parcelamentos passam a ser criados
    // numa ÚNICA transação — uma falha no meio não deixa a operação pela
    // metade (e o retry do botão "Salvar" não duplica nada).
    await services.db.transactionAsync(async () => {
      // v10 (Req 4): a exigência de ao menos uma linha À VISTA foi REMOVIDA —
      // o grupo é criado apenas quando existem linhas à vista; linhas Fixo/
      // Parcelado seguem as regras próprias (conta fixa / parcelamento)
      // v12 (bug A): o grupo SEMPRE nasce — mesmo sem linhas à vista (só
      // Fixo/Parcelado), o cabeçalho-âncora garante a consolidação igual ao
      // "À Vista" (as linhas ficam VINCULADAS ao grupo no Fluxo).
      // v11 (bug 3.1): as linhas Fixo/Parcelado ficam VINCULADAS ao grupo —
      // na expansão do consolidado no Fluxo aparece o histórico completo.
      const grupo = await services.transactions.createConsolidatedGroup({
        description: groupDescription.trim(),
        date,
        categoryId: null,
        accountId: usesAccount ? accountId : undefined,
        lines: avista.map((l) => ({
          direction: l.dir,
          description: l.description.trim() || (l.dir === 'DEBIT' ? 'Débito' : 'Crédito'),
          amountCents: l.cents,
          categoryId: l.categoryId,
        })),
        headerAmountCents: debitAll + creditAll,
        headerType: debitAll >= creditAll ? 'EXPENSE' : 'INCOME',
      });
      // v10: linhas FIXAS → conta fixa por linha (com a categoria da linha).
      // v13 (bug 1.C): a fixa pode ir para o CARTÃO DE CRÉDITO escolhido na
      // linha — a ocorrência de todo mês entra na FATURA do cartão.
      for (const l of fixo) {
        const day = parseInt(date.slice(8, 10), 10);
        await services.recurrences.createRule({
          description: l.description.trim(),
          type: l.dir === 'CREDIT' ? 'INCOME' : 'EXPENSE',
          amountCents: l.cents,
          dayOfMonth: day,
          startDate: date,
          accountId: l.target === 'CARD' ? null : accountId,
          cardId: l.target === 'CARD' ? l.cardId : null,
          categoryId: l.categoryId,
          groupTransactionId: grupo?.id ?? null,
          invoiceMonth: l.target === 'CARD' ? l.invoiceMonth ?? undefined : undefined,
          // v69 "Repetir" da linha: cadência Semanal → Anual
          ...repeatToStep(l.repeat),
        });
      }
      if (fixo.length > 0) {
        await services.recurrences.runDueRecurrences();
        await services.recurrences.runForecast();
      }
      // v10: linhas PARCELADAS → plano (com a categoria da linha).
      // v13 (bug 1.C): PARCELADO NO CARTÃO DE CRÉDITO dentro do grupo — as
      // parcelas nascem DIRETO NA FATURA do cartão escolhido (não na conta).
      for (const l of parceladas) {
        const n = parseInt(l.parcelas, 10);
        // v14 (bug 2): a direção da linha define o TIPO do plano — Crédito
        // cria RECEITA PARCELADA (parcelas como crédito em conta ou item
        // negativo na fatura do cartão); Débito continua como despesa.
        const planType = l.dir === 'CREDIT' ? ('INCOME' as const) : ('EXPENSE' as const);
        // v21 (melhoria 1): a linha escolhe o MODO — Dividir total (o valor da
        // linha é o TOTAL repartido) ou Parcela fixa (o valor se repete/mês).
        const planBase =
          l.planMode === 'FIXED_PER_MONTH'
            ? {
                mode: 'FIXED_PER_MONTH' as const,
                fixedAmountCents: l.cents,
                totalInstallments: n,
              }
            : {
                mode: 'DIVIDE_TOTAL' as const,
                totalCents: l.cents,
                totalInstallments: n,
              };
        if (l.target === 'CARD') {
          await services.installments.createPlan({
            description: l.description.trim(),
            ...planBase,
            startSequence: lineStartSeq(l),
            firstDueDate: date,
            purchaseDate: date,
            categoryId: l.categoryId,
            cardId: l.cardId!,
            type: planType,
            groupTransactionId: grupo?.id ?? null,
            repeatYearly: l.repeatYearly,
            firstInvoiceMonth: l.invoiceMonth ?? undefined,
            // v69 "Repetir" da linha: cadência Semanal → Anual
            ...repeatToStep(l.repeat),
          });
        } else {
          await services.installments.createPlan({
            description: l.description.trim(),
            ...planBase,
            startSequence: lineStartSeq(l),
            firstDueDate: date,
            purchaseDate: date,
            accountId,
            categoryId: l.categoryId,
            type: planType,
            groupTransactionId: grupo?.id ?? null,
            repeatYearly: l.repeatYearly,
            // v69 "Repetir" da linha: cadência Semanal → Anual
            ...repeatToStep(l.repeat),
          });
        }
      }
    }); // fim da transação do consolidado (v87)
    onSaved();
    return;
  } else {
    // Despesa / Receita
    if (cents <= 0) throw new Error('Informe um valor maior que zero');

    if (modality === 'FIXO') {
      // Conta fixa: recorrência mensal — em CONTA ou em CARTÃO (v10, Req 5;
      // v12: despesa E receita no cartão — a receita entra como CRÉDITO na fatura)
      fail(validateFixedCreate(description, target, cardId, accountId));
      const day = parseInt(date.slice(8, 10), 10);
      if (target === 'CARD') {
        await services.recurrences.createRule({
          description: description.trim(),
          type: kind === 'INCOME' ? 'INCOME' : 'EXPENSE',
          amountCents: cents,
          dayOfMonth: day,
          startDate: date,
          cardId: cardId!,
          categoryId,
          // v26: "mês da fatura" da 1ª ocorrência (vale p/ todas, via deslocamento)
          invoiceMonth: invoiceMonth ?? undefined,
          // v68 "Repetir": Semanal/Mensal/Bimestral/Trimestral/Semestral/Anual
          ...repeatToStep(repeat),
        });
      } else {
        await services.recurrences.createRule({
          description: description.trim(),
          type: kind === 'INCOME' ? 'INCOME' : 'EXPENSE',
          amountCents: cents,
          dayOfMonth: day,
          startDate: date,
          accountId: accountId!,
          categoryId,
          // v68 "Repetir": cadência escolhida
          ...repeatToStep(repeat),
        });
      }
      // Mês atual (efetivado) + próximos meses (previsão no Fluxo)
      await services.recurrences.runDueRecurrences();
      await services.recurrences.runForecast();
      onSaved();
      return;
    }

    if (modality === 'PARCELADO') {
      // v26: Crédito parcelado liberado — em CONTA as parcelas entram como crédito;
      // no CARTÃO entram negativas na fatura (abatem o total a pagar).
      fail(validateInstallmentCreate(installments, atualOk, description, target, cardId, accountId));
      const n = parseInt(installments, 10);
      // v11 (Req 4): os dois modos migrados da tela Parcelamentos
      const base =
        planMode === 'FIXED_PER_MONTH'
          ? {
              description: description.trim(),
              mode: 'FIXED_PER_MONTH' as const,
              fixedAmountCents: cents,
              totalInstallments: n,
              startSequence: atualParc,
              firstDueDate: date,
              purchaseDate: date,
              categoryId,
              type: kind === 'INCOME' ? ('INCOME' as const) : ('EXPENSE' as const),
            }
          : {
              description: description.trim(),
              mode: 'DIVIDE_TOTAL' as const,
              totalCents: cents,
              totalInstallments: n,
              startSequence: atualParc,
              firstDueDate: date,
              purchaseDate: date,
              categoryId,
              type: kind === 'INCOME' ? ('INCOME' as const) : ('EXPENSE' as const),
            };
      if (target === 'CARD') {
        // v26: "mês da fatura" da 1ª parcela (as demais seguem mês a mês)
        // v68 "Repetir": cadência escolhida (mensal múltiplo salta a fatura N a N)
        await services.installments.createPlan({ ...base, cardId: cardId!, firstInvoiceMonth: invoiceMonth ?? undefined, repeatYearly, ...repeatToStep(repeat) });
      } else {
        await services.installments.createPlan({ ...base, accountId: accountId!, repeatYearly, ...repeatToStep(repeat) });
      }
      onSaved();
      return;
    }

    // À vista (comportamento clássico)
    fail(validateAvistaCreate(description, kind, target, cardId, accountId));
    if (target === 'ACCOUNT') {
      const inputAvista = { description: description.trim(), amountCents: cents, date, categoryId, accountId: accountId! } as const;
      // v41: o lançamento criado recebe a nota lida (vínculo + estoque dos itens marcados)
      const tx = kind === 'EXPENSE'
        ? await services.transactions.createAccountExpense(inputAvista)
        : await services.transactions.createAccountIncome(inputAvista);
      await attachNfceNote(tx.id);
      // v39 — compra vinda da Programação de Compra: baixa o item.
      if (wishId && kind === 'EXPENSE') {
        await services.wishlist.markBought(wishId, tx.id);
      }
      // v69: mensagem bancária lançada — marca na lista e CONCILIA o extrato bancário já
      // importado automaticamente por data + valor (sem duplicar).
      if (msgId) {
        try {
          await services.bankMessages.markLancado(msgId, tx.id, tx.account_id);
        } catch {
          // best-effort — o lançamento já existe
        }
      }
    } else {
      const tx = await services.transactions.createCardExpense({
        description: description.trim(),
        amountCents: cents,
        date,
        categoryId,
        cardId: cardId!,
        // v9: fatura escolhida (sugestão pelo fechamento ou manual até +6 meses)
        referenceMonth: invoiceMonth ?? undefined,
      });
      // v41: nota no cartão também é anexada (o estoque segue os itens marcados)
      await attachNfceNote(tx.id);
      // v69: mensagem no CARTÃO também é marcada (a conciliação com extrato bancário
      // por data + valor fica para a fatura/extrato do banco).
      if (msgId) {
        try {
          await services.bankMessages.markLancado(msgId, tx.id, tx.account_id);
        } catch {
          // best-effort
        }
      }
    }
  }
  // v10: SEM alerta de sucesso — direto para o FLUXO
  onSaved();
}
